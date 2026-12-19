//! Magic crossfade (draft pp. 28–30): join two takes of the same sustained part into one
//! continuous sound. The analysis listens to each side's chord and measures the detune; the
//! render glides both takes onto one pitch along an S-curve, slides the second into phase and
//! blends them with weights that always add up to one. Read paths, the phase offset and the blend
//! are the same on every channel; the analysis and the phase search run on the mono sum (engine
//! rule 7). Windows given at 44.1 kHz in the draft are rescaled to the rate. This renders a cache
//! from a recipe, off the audio thread, so it may allocate.
extern crate alloc;
use alloc::vec::Vec;
use core::f64::consts::PI;

/// The draft's windows at 44.1 kHz: the chord FFT, the frequency refinement and its hop.
const CHORD_N: f64 = 16_384.0;
const REFINE_N: f64 = 8_192.0;
const REFINE_HOP: f64 = 2_048.0;

/// Samples at 44.1 kHz rescaled to `rate`.
fn at_rate(n: f64, rate: f64) -> usize {
    libm::round(n * rate / 44_100.0) as usize
}

/// One channel or a stereo pair, read on its mono sum.
#[derive(Clone, Copy)]
pub struct Audio<'a> {
    pub l: &'a [f32],
    pub r: Option<&'a [f32]>,
}

impl<'a> Audio<'a> {
    fn len(&self) -> usize {
        match self.r {
            Some(r) if r.len() < self.l.len() => r.len(),
            _ => self.l.len(),
        }
    }
    /// The mono sum at `i`, silence outside the audio.
    fn mono(&self, i: i64) -> f64 {
        if i < 0 || i as usize >= self.len() {
            return 0.0;
        }
        let i = i as usize;
        match self.r {
            Some(r) => (self.l[i] as f64 + r[i] as f64) * 0.5,
            None => self.l[i] as f64,
        }
    }
    /// Channel `ch` (0 left, 1 right; a mono source gives its one channel to both).
    fn side(&self, ch: usize) -> &'a [f32] {
        match (ch, self.r) {
            (1, Some(r)) => r,
            _ => self.l,
        }
    }
}

/// An in-place radix-2 FFT of a power-of-two length.
fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * PI / len as f64;
        for start in (0..n).step_by(len) {
            for k in 0..len / 2 {
                let (wr, wi) = (libm::cos(ang * k as f64), libm::sin(ang * k as f64));
                let (a, b) = (start + k, start + k + len / 2);
                let (xr, xi) = (re[b] * wr - im[b] * wi, re[b] * wi + im[b] * wr);
                re[b] = re[a] - xr;
                im[b] = im[a] - xi;
                re[a] += xr;
                im[a] += xi;
            }
        }
        len <<= 1;
    }
}

/// One partial of a chord: its frequency in Hz and its magnitude relative to the strongest.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Partial {
    pub f: f64,
    pub mag: f64,
}

/// The single-frequency DFT of a Hann-windowed stretch of `n` samples centred on `c`.
fn project(x: &Audio, c: i64, f: f64, n: usize, rate: f64) -> (f64, f64) {
    let a = c - (n as i64 >> 1);
    let w = 2.0 * PI * f / rate;
    let (mut re, mut im) = (0.0, 0.0);
    for i in 0..n {
        let j = a + i as i64;
        let v = x.mono(j) * (0.5 - 0.5 * libm::cos(2.0 * PI * i as f64 / n as f64));
        let ph = w * j as f64;
        re += v * libm::cos(ph);
        im -= v * libm::sin(ph);
    }
    (re, im)
}

/// Refine a frequency by the phase advance between two windows a hop apart (p. 29, step 2).
fn refine_freq(x: &Audio, c: i64, f0: f64, rate: f64) -> f64 {
    let n = at_rate(REFINE_N, rate);
    let h = at_rate(REFINE_HOP, rate);
    let a = project(x, c, f0, n, rate);
    let b = project(x, c + h as i64, f0, n, rate);
    let d = libm::atan2(b.1 * a.0 - b.0 * a.1, b.0 * a.0 + b.1 * a.1);
    f0 + d * rate / (2.0 * PI * h as f64)
}

/// The six strongest steady partials between 40 Hz and 2.2 kHz of the chord around sample `c`
/// (p. 29, step 2), strongest first, magnitudes relative to the strongest.
pub fn chord(x: &Audio, c: i64, rate: f64) -> Vec<Partial> {
    let win = at_rate(CHORD_N, rate);
    let mut size = 1;
    while size < win {
        size <<= 1;
    }
    let mut re = alloc::vec![0.0; size];
    let mut im = alloc::vec![0.0; size];
    let a = c - (win as i64 >> 1);
    for (i, v) in re.iter_mut().take(win).enumerate() {
        *v = x.mono(a + i as i64) * (0.5 - 0.5 * libm::cos(2.0 * PI * i as f64 / win as f64));
    }
    fft(&mut re, &mut im);
    let bin = rate / size as f64;
    let k0 = libm::floor(40.0 / bin) as usize;
    let k1 = libm::floor(2_200.0 / bin) as usize;
    if k0 < 1 || k1 + 2 >= size / 2 {
        return Vec::new();
    }
    let mag: Vec<f64> = (0..=k1 + 1).map(|k| libm::sqrt(re[k] * re[k] + im[k] * im[k])).collect();
    let mut m0 = 0.0;
    for &m in &mag[k0..=k1 + 1] {
        if m > m0 {
            m0 = m;
        }
    }
    if m0 <= 0.0 {
        return Vec::new();
    }
    let mut peaks: Vec<(f64, f64)> = Vec::new();
    for k in k0 + 1..=k1 {
        if mag[k] > mag[k - 1] && mag[k] >= mag[k + 1] && mag[k] > m0 * 0.04 {
            let (la, lb, lc) = (libm::log(mag[k - 1] + 1e-12), libm::log(mag[k] + 1e-12), libm::log(mag[k + 1] + 1e-12));
            let d = la - 2.0 * lb + lc;
            let off = if d < 0.0 { 0.5 * (la - lc) / d } else { 0.0 };
            peaks.push(((k as f64 + off) * bin, mag[k]));
        }
    }
    // Strongest first; equal magnitudes keep their frequency order (a stable sort).
    peaks.sort_by(|p, q| q.1.total_cmp(&p.1));
    peaks.truncate(6);
    peaks.iter().map(|&(f, m)| Partial { f: refine_freq(x, c, f, rate), mag: m / m0 }).collect()
}

fn cents(a: f64, b: f64) -> f64 {
    1200.0 * libm::log2(b / a)
}

/// Whether two chords share a note, and the detune (p. 29, steps 3 and 4).
#[derive(Clone, Debug, PartialEq)]
pub struct Matched {
    pub shared: bool,
    /// The second take against the first, in cents (sharp is positive), within ±60.
    pub cents: f64,
    /// The lowest frequency among the detune's partials; 0 when no pair lies below 1.3 kHz.
    pub reference: f64,
    pub a: Vec<Partial>,
    pub b: Vec<Partial>,
}

/// Match the partials of two chords: every pair within 100 cents weighted by the product of
/// their magnitudes, chosen greedily, strongest first, each partial once. They share a note with
/// two pairs both above 20 %, or one pair above 0.3. The detune is the median of the three
/// strongest pairs below 1.3 kHz.
pub fn match_chords(a: Vec<Partial>, b: Vec<Partial>) -> Matched {
    let mut cand: Vec<(usize, usize, f64, f64)> = Vec::new();
    for (i, pa) in a.iter().enumerate() {
        for (j, pb) in b.iter().enumerate() {
            let c = cents(pa.f, pb.f);
            if libm::fabs(c) < 100.0 {
                cand.push((i, j, c, pa.mag * pb.mag));
            }
        }
    }
    cand.sort_by(|p, q| q.3.total_cmp(&p.3));
    let (mut ua, mut ub) = (alloc::vec![false; a.len()], alloc::vec![false; b.len()]);
    let mut sel: Vec<(usize, usize, f64, f64)> = Vec::new();
    for p in cand {
        if ua[p.0] || ub[p.1] {
            continue;
        }
        ua[p.0] = true;
        ub[p.1] = true;
        sel.push(p);
    }
    let strong = sel.iter().filter(|p| a[p.0].mag > 0.2 && b[p.1].mag > 0.2).count();
    let shared = strong >= 2 || sel.first().map(|p| p.3 > 0.3).unwrap_or(false);
    let low: Vec<&(usize, usize, f64, f64)> = sel.iter().filter(|p| a[p.0].f < 1_300.0).take(3).collect();
    let (mut c, mut reference) = (0.0, 0.0);
    if !low.is_empty() {
        let mut cs: Vec<f64> = low.iter().map(|p| p.2).collect();
        cs.sort_by(|x, y| x.total_cmp(y));
        c = cs[cs.len() / 2];
        reference = low.iter().map(|p| a[p.0].f).fold(f64::INFINITY, |m, f| if f < m { f } else { m });
    }
    Matched { shared, cents: c.clamp(-60.0, 60.0), reference, a, b }
}

/// The S-curve of the pitch glide: a logistic rescaled to run exactly from 0 to 1 (p. 29).
fn s_curve(u: f64) -> f64 {
    let g = |u: f64| 1.0 / (1.0 + libm::exp(-8.0 * (u - 0.5)));
    let (a, b) = (g(0.0), g(1.0));
    (g(u.clamp(0.0, 1.0)) - a) / (b - a)
}

/// The resampling kernel: 16 taps of a sinc cut by a raised cosine of half-width 8.5 taps, at
/// 2048 sub-sample phases, each phase summing to one (p. 29, "Resampling").
pub struct Kernel {
    k: Vec<f64>,
}

const PHASES: usize = 2_048;
const TAPS: usize = 16;

impl Kernel {
    pub fn new() -> Kernel {
        let mut k = alloc::vec![0.0; PHASES * TAPS];
        for p in 0..PHASES {
            let f = p as f64 / PHASES as f64;
            let mut s = 0.0;
            for t in 0..TAPS {
                let x = t as f64 - 7.0 - f;
                // Exact at whole positions: 1 at the centre, 0 at every other whole tap, so a read at a
                // whole sample returns that sample untouched.
                let sinc = if libm::fabs(x) < 1e-9 {
                    1.0
                } else if x == libm::floor(x) {
                    0.0
                } else {
                    libm::sin(PI * x) / (PI * x)
                };
                let v = if libm::fabs(x) < 8.5 { sinc * (0.5 + 0.5 * libm::cos(PI * x / 8.5)) } else { 0.0 };
                k[p * TAPS + t] = v;
                s += v;
            }
            for t in 0..TAPS {
                k[p * TAPS + t] /= s;
            }
        }
        Kernel { k }
    }

    /// One sample of `x` read at the fractional position `p`; silence outside the audio.
    pub fn read(&self, x: &[f32], p: f64) -> f64 {
        let mut i = libm::floor(p) as i64;
        let mut ph = libm::round((p - i as f64) * PHASES as f64) as usize;
        if ph == PHASES {
            i += 1;
            ph = 0;
        }
        let o = ph * TAPS;
        let mut s = 0.0;
        for t in 0..TAPS {
            let j = i - 7 + t as i64;
            if j >= 0 && (j as usize) < x.len() {
                s += x[j as usize] as f64 * self.k[o + t];
            }
        }
        s
    }
}

impl Default for Kernel {
    fn default() -> Self {
        Kernel::new()
    }
}

/// A linear read of the mono sum, used only for the phase search.
fn linear(x: &Audio, p: f64) -> f64 {
    let i = libm::floor(p);
    let f = p - i;
    x.mono(i as i64) * (1.0 - f) + x.mono(i as i64 + 1) * f
}

/// Which steps a render takes (the steps card's switches).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Steps {
    pub pitch: bool,
    pub phase: bool,
    pub blend: bool,
}

/// What the render found (the owner's MXF notes, 2026-12-18, "Show it" and "Verify").
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rendered {
    /// How far the second take's audio was slid, in whole samples: positive reads further into it,
    /// so it plays earlier.
    pub shift: i64,
    /// How alike the two waves are in the lock region after the slide (normalised, 0 to 1).
    pub coherence: f64,
    /// The lock region inside the area, in samples from its start: [l0, l1).
    pub l0: usize,
    pub l1: usize,
    /// The detune used, after the re-measure's correction (cents, latter against former).
    pub detune: f64,
    /// The lead partials' difference re-measured in the lock region, in cents.
    pub residual_cents: f64,
    /// The lead partial's phase error left after the slide, in degrees.
    pub phase_deg: f64,
    /// Whether the best slide sits at the cap.
    pub hit_cap: bool,
    /// False when a note starts inside every place the lock region could go: nothing rendered.
    pub locked: bool,
}

/// The notes' figures: the lock region is eight periods of the lead partial, at least 60 ms and at
/// most half the area; the glides are logistic with steepness 8; pitch is proved to 0.5 cent.
pub const LOCK_PERIODS: f64 = 8.0;
pub const LOCK_MIN_MS: f64 = 60.0;
pub const PITCH_TOLERANCE_CENTS: f64 = 0.5;
/// Onsets rising this much count as a note starting (the draft's onset finder).
const ONSET_RISE_DB: f64 = 12.0;

/// Where the lock region goes: centred on the join, slid sideways only as far as it needs to stay
/// inside the area and clear of note onsets in either take (`onsets`, as area indices). None when
/// there is no clear stretch.
pub fn lock_region(n: usize, join: usize, reference: f64, rate: f64, onsets: &[usize]) -> Option<(usize, usize)> {
    if n < 4 {
        return None;
    }
    let periods = if reference > 0.0 { LOCK_PERIODS / reference } else { 0.0 };
    let want = libm::round(rate * if periods * 1000.0 > LOCK_MIN_MS { periods } else { LOCK_MIN_MS / 1000.0 }) as usize;
    let len = want.min(n / 2).max(2);
    let fits = |l0: usize| !onsets.iter().any(|&o| o >= l0 && o < l0 + len);
    let centre = join.min(n).saturating_sub(len / 2).min(n - len);
    if fits(centre) {
        return Some((centre, centre + len));
    }
    // The nearest clear place, either side, in steps of a sixteenth of the region.
    let step = (len / 16).max(1);
    let mut k = step;
    while k <= n {
        let left = centre.checked_sub(k);
        let right = if centre + k + len <= n { Some(centre + k) } else { None };
        if left.is_none() && right.is_none() {
            break;
        }
        for c in [left, right].into_iter().flatten() {
            if c >= 1 && c + len < n && fits(c) {
                return Some((c, c + len));
            }
        }
        k += step;
    }
    None
}

/// The two read paths (the notes' zones): the former take glides from its own pitch to +D/2 by
/// the lock region and holds it; the latter holds −D/2 through the lock region and glides back to
/// its own pitch by the area's end. The former is its own at the start, the latter at the end.
fn paths(n: usize, a_at: i64, b_at: i64, d: f64, l0: usize, l1: usize) -> (Vec<f64>, Vec<f64>) {
    let mut pa = alloc::vec![0.0; n];
    let mut pb = alloc::vec![0.0; n];
    let half = d / 2.0;
    let mut p = a_at as f64;
    for (i, slot) in pa.iter_mut().enumerate() {
        *slot = p;
        let s = if i >= l0 || l0 == 0 { half } else { half * s_curve((i as f64 + 0.5) / l0 as f64) };
        p += libm::exp2(s / 1200.0);
    }
    let tail = n.saturating_sub(l1);
    let mut p = b_at as f64;
    for i in (0..n).rev() {
        let s = if i < l1 || tail == 0 { -half } else { -half * (1.0 - s_curve((i - l1) as f64 / tail as f64 + 0.5 / tail as f64)) };
        p -= libm::exp2(s / 1200.0);
        pb[i] = p;
    }
    (pa, pb)
}

/// The lead partial in a stretch of a read path: its complex projection under a Hann window, and
/// the frequency the phase moves at between the stretch's two halves.
fn lead(x: &Audio, path: &[f64], shift: f64, l0: usize, l1: usize, f: f64, rate: f64) -> ((f64, f64), f64) {
    let len = l1 - l0;
    let mid = l0 + len / 2;
    let part = |from: usize, to: usize| {
        let span = (to - from).max(1) as f64;
        let (mut re, mut im) = (0.0, 0.0);
        for i in from..to {
            let w = 0.5 - 0.5 * libm::cos(2.0 * PI * (i - from) as f64 / span);
            let v = linear(x, path[i] + shift) * w;
            let ph = 2.0 * PI * f * (i as f64) / rate;
            re += v * libm::cos(ph);
            im -= v * libm::sin(ph);
        }
        (re, im)
    };
    let whole = part(l0, l1);
    let (a, b) = (part(l0, mid), part(mid, l1));
    let dphi = wrap(libm::atan2(b.1, b.0) - libm::atan2(a.1, a.0));
    let dt = (len as f64 / 2.0) / rate;
    (whole, f + dphi / (2.0 * PI * dt))
}

/// An angle wrapped to (−π, π].
fn wrap(a: f64) -> f64 {
    let mut a = a % (2.0 * PI);
    if a > PI {
        a -= 2.0 * PI;
    }
    if a <= -PI {
        a += 2.0 * PI;
    }
    a
}

/// Render the area (the owner's MXF notes, "Order of operations"). `a_at` is the former take's
/// source sample at the area's start and `b_at` the latter's at its end; `out` holds one or two
/// channels of the area's length. `detune` (D) is in cents, positive when the latter is sharp;
/// `cap` is the slide's reach in samples; `join` is J's index inside the area; `reference` is the
/// lead partial in Hz. 1 Analyse (done by the caller), 2 place the lock region, 3 pitch, 4 phase,
/// 5 fade, 6 verify (re-render once when the pitch is off by more than 0.5 cent).
#[allow(clippy::too_many_arguments)]
pub fn render(a: &Audio, a_at: i64, b: &Audio, b_at: i64, detune: f64, cap: i64, steps: Steps, join: usize, reference: f64, rate: f64, gains: (f64, f64), out: &mut [&mut [f32]]) -> Rendered {
    let n = out.iter().map(|o| o.len()).min().unwrap_or(0);
    let none = Rendered { shift: 0, coherence: 0.0, l0: 0, l1: 0, detune: 0.0, residual_cents: 0.0, phase_deg: 0.0, hit_cap: false, locked: false };
    if n < 4 {
        for o in out.iter_mut() {
            o.fill(0.0);
        }
        return none;
    }
    let join = join.clamp(1, n - 1);
    // 2. The lock region, clear of onsets in either take over the area.
    let take = |x: &Audio, from: i64| -> Vec<f32> { (0..n).map(|i| x.mono(from + i as i64) as f32).collect() };
    let mut onset_at: Vec<usize> = Vec::new();
    for (x, from) in [(a, a_at), (b, b_at - n as i64)] {
        for o in crate::onsets::onsets(&take(x, from), None, rate, ONSET_RISE_DB) {
            onset_at.push(o.at);
        }
    }
    let Some((l0, l1)) = lock_region(n, join, reference, rate, &onset_at) else {
        for o in out.iter_mut() {
            o.fill(0.0);
        }
        return none;
    };
    let f_ref = if reference > 0.0 { reference } else { 110.0 };
    let mut d = if steps.pitch { detune } else { 0.0 };
    let mut tries = 0;
    loop {
        // 3. Pitch.
        let (pa, pb) = paths(n, a_at, b_at, d, l0, l1);
        // 4. Phase: the slide that makes the two most alike inside the lock region.
        let span = (l1 - l0).max(1) as f64;
        let win = |i: usize| 0.5 - 0.5 * libm::cos(2.0 * PI * (i - l0) as f64 / span);
        let a0: Vec<f64> = (l0..l1).map(|i| linear(a, pa[i]) * win(i)).collect();
        let corr = |s: i64| {
            let (mut c, mut ea, mut eb) = (0.0, 0.0, 0.0);
            for (k, i) in (l0..l1).enumerate() {
                let x = a0[k];
                let y = linear(b, pb[i] + s as f64) * win(i);
                c += x * y;
                ea += x * x;
                eb += y * y;
            }
            c / libm::sqrt(ea * eb + 1e-20)
        };
        // Solve on the lead partial: δ = −Δφ / (2π f), wrapped to the nearest cycle, so within half
        // a period. When that lies past the cap, the best normalised match within the cap.
        let f_lock = f_ref * libm::exp2(d / 2400.0);
        let (mut shift, mut best, mut capped) = (0i64, f64::NEG_INFINITY, false);
        if steps.phase {
            let (ja, _) = lead(a, &pa, 0.0, l0, l1, f_lock, rate);
            let (jb, _) = lead(b, &pb, 0.0, l0, l1, f_lock, rate);
            let dphi = wrap(libm::atan2(jb.1, jb.0) - libm::atan2(ja.1, ja.0));
            let s0 = libm::round(-dphi * rate / (2.0 * PI * f_lock)) as i64;
            // Every slide that puts the lead partial in step lies a whole period from s0; for a
            // chord the one whose partials match best (normalised correlation), then the best
            // match within 8° of it (the lead partial may keep 10°).
            let period = rate / f_lock;
            let reach = libm::floor(rate * 8.0 / 360.0 / f_lock) as i64;
            let mut cands: Vec<i64> = Vec::new();
            let mut k = -libm::ceil((cap as f64 + s0.abs() as f64) / period) as i64 - 1;
            while (k as f64) * period <= (cap + s0.abs()) as f64 + period {
                let c = s0 + libm::round(k as f64 * period) as i64;
                if c.abs() <= cap {
                    cands.push(c);
                }
                k += 1;
            }
            if !cands.is_empty() {
                let mut centre = cands[0];
                let mut cb = f64::NEG_INFINITY;
                for &c in &cands {
                    let v = corr(c);
                    if v > cb {
                        cb = v;
                        centre = c;
                    }
                }
                for s in (centre - reach).max(-cap)..=(centre + reach).min(cap) {
                    let c = corr(s);
                    if c > best {
                        best = c;
                        shift = s;
                    }
                }
            } else {
                capped = cap > 0;
                for s in -cap..=cap {
                    let c = corr(s);
                    if c > best {
                        best = c;
                        shift = s;
                    }
                }
            }
        } else {
            best = corr(0);
        }
        // 6. Verify: the lead partial on both, in the lock region.
        let (pja, fa) = lead(a, &pa, 0.0, l0, l1, f_lock, rate);
        let (pjb, fb) = lead(b, &pb, shift as f64, l0, l1, f_lock, rate);
        let residual = if fa > 0.0 && fb > 0.0 { cents(fa, fb) } else { 0.0 };
        if steps.pitch && tries == 0 && libm::fabs(residual) > PITCH_TOLERANCE_CENTS && libm::fabs(residual) < 30.0 {
            d = (d + residual).clamp(-60.0, 60.0);
            tries += 1;
            continue;
        }
        let phase = wrap(libm::atan2(pjb.1, pjb.0) - libm::atan2(pja.1, pja.0)) * 180.0 / PI;
        // 5. Fade: a raised cosine inside the lock region, gains adding to one; a hard cut at the
        // join with the step off.
        let kernel = Kernel::new();
        for (ch, o) in out.iter_mut().enumerate() {
            let (xa, xb) = (a.side(ch), b.side(ch));
            for i in 0..n {
                let w = if steps.blend {
                    if i < l0 {
                        0.0
                    } else if i >= l1 {
                        1.0
                    } else {
                        0.5 - 0.5 * libm::cos(PI * (i - l0) as f64 / span)
                    }
                } else if i < join {
                    0.0
                } else {
                    1.0
                };
                let va = if w < 1.0 { kernel.read(xa, pa[i]) * gains.0 } else { 0.0 };
                let vb = if w > 0.0 { kernel.read(xb, pb[i] + shift as f64) * gains.1 } else { 0.0 };
                o[i] = (va * (1.0 - w) + vb * w) as f32;
            }
        }
        return Rendered {
            shift,
            coherence: if best > 0.0 { best } else { 0.0 },
            l0,
            l1,
            detune: d,
            residual_cents: residual,
            phase_deg: phase,
            hit_cap: capped,
            locked: true,
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A sustained chord of sines (Hz, level) for `secs`, with a slow seeded-free phase start.
    fn chord_wave(rate: f64, secs: f64, notes: &[(f64, f64)], cents_off: f64, phase: f64) -> Vec<f32> {
        let n = (secs * rate) as usize;
        let k = libm::exp2(cents_off / 1200.0);
        (0..n)
            .map(|i| {
                let t = i as f64 / rate;
                let mut v = 0.0;
                for &(f, g) in notes {
                    // The phase is a time shift: each partial turns by it in proportion to its frequency.
                    v += g * libm::sin(2.0 * PI * f * k * t + phase * f / notes[0].0);
                }
                (v * 0.3) as f32
            })
            .collect()
    }

    const A2: f64 = 110.0;
    const E3: f64 = 164.813_778;

    #[test]
    fn hears_the_shared_note_and_the_detune() {
        for rate in [44_100.0, 48_000.0] {
            let a = chord_wave(rate, 2.0, &[(A2, 1.0), (E3, 0.6), (2.0 * A2, 0.4)], 0.0, 0.0);
            let b = chord_wave(rate, 2.0, &[(A2, 1.0), (E3, 0.6), (2.0 * A2, 0.4)], 16.0, 1.0);
            let c = (rate as i64) / 2 * 2;
            let pa = chord(&Audio { l: &a, r: None }, c / 2, rate);
            let pb = chord(&Audio { l: &b, r: None }, c / 2, rate);
            assert!(libm::fabs(pa[0].f - A2) < 0.05, "{} at {rate}", pa[0].f);
            let m = match_chords(pa, pb);
            assert!(m.shared);
            // The pitch is heard within 0.1 cent (verification table).
            assert!(libm::fabs(m.cents - 16.0) < 0.1, "{} cents at {rate}", m.cents);
            assert!(libm::fabs(m.reference - A2) < 0.05);
        }
    }

    #[test]
    fn different_chords_share_no_note() {
        let rate = 48_000.0;
        let a = chord_wave(rate, 2.0, &[(A2, 1.0), (E3, 0.6)], 0.0, 0.0);
        let b = chord_wave(rate, 2.0, &[(87.307, 1.0), (130.813, 0.6)], 0.0, 0.0);
        let m = match_chords(chord(&Audio { l: &a, r: None }, 48_000, rate), chord(&Audio { l: &b, r: None }, 48_000, rate));
        assert!(!m.shared);
    }

    #[test]
    fn kernel_phases_sum_to_one_and_whole_positions_read_the_sample() {
        let k = Kernel::new();
        for p in 0..PHASES {
            let s: f64 = k.k[p * TAPS..(p + 1) * TAPS].iter().sum();
            assert!(libm::fabs(s - 1.0) < 1e-12);
        }
        let x: Vec<f32> = (0..64).map(|i| libm::sin(i as f64 * 0.3) as f32).collect();
        for i in 0..64 {
            assert_eq!(k.read(&x, i as f64), x[i] as f64);
        }
    }

    #[test]
    fn the_edges_are_each_takes_own_and_the_paths_meet_in_pitch() {
        let rate = 48_000.0;
        let a = chord_wave(rate, 3.0, &[(A2, 1.0), (E3, 0.6)], 0.0, 0.0);
        let b = chord_wave(rate, 3.0, &[(A2, 1.0), (E3, 0.6)], 16.0, 2.0);
        let (s, e) = (48_000i64, 72_000i64);
        let n = (e - s) as usize;
        let mut out = alloc::vec![0.0f32; n];
        let r = render(&Audio { l: &a, r: None }, s, &Audio { l: &b, r: None }, e, 16.0, 240, Steps { pitch: true, phase: true, blend: true }, n / 2, A2, rate, (1.0, 1.0), &mut [&mut out[..]]);
        assert!(r.shift.abs() <= 240);
        // The first sample is the first take's own; the last the second take's own (displaced).
        assert!(libm::fabs(out[0] as f64 - a[s as usize] as f64) < 1e-4, "{} {}", out[0], a[s as usize]);
        let last = (e - 1 + r.shift) as usize;
        assert!(libm::fabs(out[n - 1] as f64 - b[last] as f64) < 2e-3, "{} {}", out[n - 1], b[last]);
        assert!(r.coherence > 0.9, "coherence {}", r.coherence);
        // No dip: the level in the middle stays within 1.5 dB of the takes' own.
        let rms = |x: &[f32]| libm::sqrt(x.iter().map(|&v| (v as f64) * (v as f64)).sum::<f64>() / x.len() as f64);
        let mid = rms(&out[n / 2 - 2_400..n / 2 + 2_400]);
        let own = rms(&a[48_000..52_800]);
        assert!(libm::fabs(20.0 * libm::log10(mid / own)) < 1.5, "{mid} vs {own}");
    }

    #[test]
    fn without_the_blend_it_switches_at_the_join() {
        let rate = 48_000.0;
        let a = alloc::vec![0.5f32; 96_000];
        let b = alloc::vec![-0.5f32; 96_000];
        let mut out = alloc::vec![0.0f32; 4_800];
        render(&Audio { l: &a, r: None }, 20_000, &Audio { l: &b, r: None }, 60_000, 0.0, 0, Steps { pitch: false, phase: false, blend: false }, 2_400, 440.0, rate, (1.0, 1.0), &mut [&mut out[..]]);
        assert!(libm::fabs(out[2_399] as f64 - 0.5) < 1e-6 && libm::fabs(out[2_400] as f64 + 0.5) < 1e-6);
    }

    /// The notes' acceptance tests: pitch within 0.5 cent and phase within 10° in the lock region,
    /// a steady level through the fade, the slide within the cap, the lock region's size.
    #[test]
    fn the_lock_region_holds_one_pitch_one_phase_and_a_steady_level() {
        let rate = 48_000.0;
        let a = chord_wave(rate, 3.0, &[(A2, 1.0), (2.0 * A2, 0.4)], 0.0, 0.0);
        let b = chord_wave(rate, 3.0, &[(A2, 1.0), (2.0 * A2, 0.4)], 16.0, 2.0);
        let (s, e) = (48_000i64, 72_000i64);
        let n = (e - s) as usize;
        let mut out = alloc::vec![0.0f32; n];
        let cap = 240;
        let r = render(&Audio { l: &a, r: None }, s, &Audio { l: &b, r: None }, e, 16.0, cap, Steps { pitch: true, phase: true, blend: true }, n / 2, A2, rate, (1.0, 1.0), &mut [&mut out[..]]);
        assert!(r.locked);
        // Eight periods of A2 is 72.7 ms, more than 60 ms and under half the area; centred on J.
        let len = r.l1 - r.l0;
        assert!((len as i64 - libm::round(8.0 / A2 * rate) as i64).abs() <= 1, "{len}");
        assert!(((r.l0 + r.l1) / 2) as i64 - (n / 2) as i64 <= 1);
        assert!(libm::fabs(r.residual_cents) <= PITCH_TOLERANCE_CENTS, "pitch {}", r.residual_cents);
        assert!(libm::fabs(r.phase_deg) <= 10.0, "phase {}", r.phase_deg);
        assert!(r.shift.abs() <= cap);
        // The level: lowest to highest RMS over 5 ms windows through the fade at least 0.85.
        let rms = |x: &[f32]| libm::sqrt(x.iter().map(|&v| (v as f64) * (v as f64)).sum::<f64>() / x.len() as f64);
        // Windows of two periods of the note, so a sine's own swing is not counted.
        let w = libm::round(2.0 * rate / A2) as usize;
        let (mut lo, mut hi) = (f64::INFINITY, 0.0f64);
        let mut i = r.l0.saturating_sub(w / 2);
        while i + w <= r.l1 + w / 2 {
            let v = rms(&out[i..i + w]);
            lo = lo.min(v);
            hi = hi.max(v);
            i += w / 8;
        }
        assert!(lo / hi >= 0.85, "level ratio {}", lo / hi);
        let peak_in = a.iter().chain(b.iter()).fold(0.0f64, |m, &v| m.max(libm::fabs(v as f64)));
        let peak_out = out.iter().fold(0.0f64, |m, &v| m.max(libm::fabs(v as f64)));
        assert!(peak_out <= peak_in * 1.001);
    }

    #[test]
    fn a_flat_latter_take_is_raised_and_the_former_lowered_by_half_each() {
        // D negative: the former path reads slower than real time in the lock region (lowered),
        // the latter faster (raised), by half of D each.
        let (pa, pb) = paths(4_000, 0, 4_000, -20.0, 1_500, 2_500);
        let ra = pa[2_001] - pa[2_000];
        let rb = pb[2_001] - pb[2_000];
        assert!(libm::fabs(ra - libm::exp2(-10.0 / 1200.0)) < 1e-12);
        assert!(libm::fabs(rb - libm::exp2(10.0 / 1200.0)) < 1e-12);
        // Each is its own at its own edge: the former starts at rate 1, the latter ends at rate 1.
        assert!(libm::fabs((pa[1] - pa[0]) - 1.0) < 1e-4);
        assert!(libm::fabs((pb[3_999] - pb[3_998]) - 1.0) < 1e-4);
    }

    #[test]
    fn a_low_note_reaches_the_cap_and_an_onset_moves_or_refuses_the_lock() {
        let rate = 48_000.0;
        let a = chord_wave(rate, 3.0, &[(55.0, 1.0)], 0.0, 0.0);
        let b = chord_wave(rate, 3.0, &[(55.0, 1.0)], 0.0, 2.6);
        let mut out = alloc::vec![0.0f32; 24_000];
        let r = render(&Audio { l: &a, r: None }, 48_000, &Audio { l: &b, r: None }, 72_000, 0.0, 48, Steps { pitch: true, phase: true, blend: true }, 12_000, 55.0, rate, (1.0, 1.0), &mut [&mut out[..]]);
        assert!(r.hit_cap, "shift {}", r.shift);
        // An onset at the join moves the region off it; onsets everywhere refuse.
        let moved = lock_region(24_000, 12_000, 110.0, rate, &[12_000]).unwrap();
        assert!(moved.0 > 12_000 || moved.1 <= 12_000);
        let every: Vec<usize> = (0..24_000).step_by(500).collect();
        assert!(lock_region(24_000, 12_000, 110.0, rate, &every).is_none());
    }
}
