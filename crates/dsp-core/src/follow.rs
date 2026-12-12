//! Follow the music (draft pp. 24–25): find the beats a band played on one channel, so the grid
//! can follow them. The channel arrives already rendered through resolve; analysis runs on its
//! mono sum (engine rule 7). Every time the draft gives in seconds is rescaled from the rate, so
//! every rate finds the same beats. This is analysis, not the render path, so it may allocate.
extern crate alloc;
use alloc::vec::Vec;

use crate::biquad::{Coeffs, Kind, Params, State};
use crate::onsets::{audible_end, onsets, Onset};

/// Onsets in each band must rise by 7 dB (p. 25, step 3).
pub const BAND_RISE_DB: f64 = 7.0;
/// The list is completed to at least this many beats (step 9).
pub const MIN_BEATS: usize = 60;

/// What Follow the music found.
#[derive(Clone, Debug, PartialEq)]
pub struct Followed {
    /// Beat times in whole samples from the start of the analysed buffer, rising.
    pub beats: Vec<i64>,
    /// The tracker's confidence for each found beat, 0 to 1 (the completed tail has none).
    pub conf: Vec<f64>,
    /// Indices of the doubtful beats (step 7).
    pub doubt: Vec<usize>,
    /// Swing, 0.50 to 0.75 in steps of 0.005 (0.5 is straight).
    pub swing: f64,
    /// The swing of each beat's interval, read over the nine intervals around it (owner's notes,
    /// 2026-12-10: "swing will largely be interpolated by the Grid to beat function"); the whole
    /// song's swing where fewer than three of them have a hat to read. One per beat.
    pub swings: Vec<f64>,
}

/// Intervals each side of a beat that its own swing is read over.
pub const SWING_REACH: usize = 4;
/// Fewest hats in that reach for a swing of its own.
pub const SWING_MIN_HATS: usize = 3;

#[derive(Clone, Copy)]
struct Event {
    t: f64,
    s: f64,
}

fn secs(s: f64, rate: f64) -> f64 {
    s * rate
}

fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    if x < lo {
        lo
    } else if x > hi {
        hi
    } else {
        x
    }
}

/// One band of the mono sum: each filter is a second-order RBJ section with Q 0.7, run in turn
/// from silence (step 2).
fn band(l: &[f32], r: Option<&[f32]>, n: usize, rate: f64, filters: &[(Kind, f64)], buf: &mut Vec<f32>) {
    buf.clear();
    for i in 0..n {
        let x = match r {
            Some(r) => (l[i] as f64 + r[i] as f64) * 0.5,
            None => l[i] as f64,
        };
        buf.push(x as f32);
    }
    for &(kind, freq) in filters {
        let c = Coeffs::new(Params { kind, freq, q: 0.7, gain_db: 0.0 }, rate);
        let mut s = State::default();
        s.process(&c, buf);
    }
}

fn scaled(o: &[Onset]) -> Vec<Event> {
    // Scaled by the strongest in the band; never by less than 1 dB.
    let mut m = 1.0;
    for p in o {
        if p.rise > m {
            m = p.rise;
        }
    }
    o.iter().map(|p| Event { t: p.at as f64, s: p.rise / m }).collect()
}

/// Upper median, as the draft's demo takes it.
fn median(v: &mut [f64]) -> f64 {
    if v.is_empty() {
        return 0.0;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    v[v.len() / 2]
}

/// The slowest and fastest tempo the starting guess considers.
pub const TEMPO_MIN_BPM: f64 = 60.0;
pub const TEMPO_MAX_BPM: f64 = 200.0;
/// The tempo a band most often plays at; it breaks ties between a tempo and its half or double.
const TEMPO_PRIOR_BPM: f64 = 120.0;
/// How far from it, in octaves, the preference falls to about 61 %.
const TEMPO_PRIOR_OCT: f64 = 1.0;

/// The tempo the hits repeat at: the autocorrelation of the hits' strengths, read at each
/// candidate period and its first four multiples, with a gentle preference for 120 bpm between a
/// tempo and its half or double. Times are binned at 5 ms, so every rate finds the same tempo.
/// None when there are too few hits to say.
pub fn estimate_bpm_from(times: &[f64], strengths: &[f64], rate: f64) -> Option<f64> {
    if times.len() < 8 || strengths.len() != times.len() || times.windows(2).any(|w| w[1] < w[0]) {
        return None;
    }
    let bin = 0.005 * rate;
    let max_lag = libm::ceil(4.0 * 60.0 / TEMPO_MIN_BPM / 0.005) as usize + 2;
    let mut ac = alloc::vec![0.0f64; max_lag + 1];
    for i in 0..times.len() {
        for j in i + 1..times.len() {
            let d = (times[j] - times[i]) / bin;
            if d > max_lag as f64 {
                break;
            }
            let k = libm::round(d) as usize;
            ac[k] += strengths[i] * strengths[j];
        }
    }
    // A three-bin smoothing, so a few ms of human timing still lands in one peak.
    let mut sm = alloc::vec![0.0f64; max_lag + 1];
    for k in 1..max_lag {
        sm[k] = 0.25 * ac[k - 1] + 0.5 * ac[k] + 0.25 * ac[k + 1];
    }
    let read = |lag: f64| -> f64 {
        let i = libm::floor(lag) as usize;
        if i + 1 >= sm.len() {
            return 0.0;
        }
        let f = lag - i as f64;
        sm[i] * (1.0 - f) + sm[i + 1] * f
    };
    let mut best = 0.0;
    let mut best_bpm = 0.0;
    let mut bpm = TEMPO_MIN_BPM;
    while bpm <= TEMPO_MAX_BPM {
        let lag = 60.0 / bpm / 0.005;
        let mut sc = 0.0;
        for m in 1..=4 {
            sc += read(lag * m as f64);
        }
        let o = libm::log2(bpm / TEMPO_PRIOR_BPM) / TEMPO_PRIOR_OCT;
        sc *= libm::exp(-0.5 * o * o);
        if sc > best {
            best = sc;
            best_bpm = bpm;
        }
        bpm += 0.25;
    }
    if best > 0.0 {
        Some(best_bpm)
    } else {
        None
    }
}



/// The onset curve's frame: 5 ms, rescaled from the rate.
const HOP_S: f64 = 0.005;
/// How strictly the beat chain keeps to the local tempo (Ellis's tightness, for a curve
/// normalised to unit spread).
const TIGHTNESS: f64 = 60.0;

/// Energy of one band over the 20 ms ending with each frame, so a tremolo or two notes beating
/// against each other does not read as a string of hits.
fn frame_energy(x: &[f32], hop: usize) -> Vec<f64> {
    let frames = x.len() / hop;
    let mut e = Vec::with_capacity(frames);
    for k in 0..frames {
        let mut s = 0.0;
        for v in &x[k * hop..(k + 1) * hop] {
            let v = *v as f64;
            s += v * v;
        }
        e.push(s);
    }
    let mut w = alloc::vec![0.0f64; frames];
    for k in 0..frames {
        let a = k.saturating_sub(3);
        let mut s = 0.0;
        for v in &e[a..=k] {
            s += *v;
        }
        w[k] = s;
    }
    w
}

/// How much a band's compressed energy rises each frame, scaled to unit spread.
fn band_flux(e: &[f64]) -> Vec<f64> {
    let n = e.len();
    let mut mean = 0.0;
    for v in e {
        mean += *v;
    }
    mean /= if n > 0 { n as f64 } else { 1.0 };
    let reference = if mean > 1e-20 { mean } else { 1e-20 };
    let c: Vec<f64> = e.iter().map(|v| libm::log(1.0 + 100.0 * v / reference)).collect();
    let mut f = alloc::vec![0.0f64; n];
    // Before the channel there is silence, so a hit on its very first sample still rises.
    if n > 0 {
        f[0] = c[0];
    }
    for k in 1..n {
        let d = c[k] - c[k - 1];
        f[k] = if d > 0.0 { d } else { 0.0 };
    }
    let mut m = 0.0;
    let mut q = 0.0;
    for v in &f {
        m += *v;
        q += *v * *v;
    }
    let nn = if n > 0 { n as f64 } else { 1.0 };
    m /= nn;
    let sd = libm::sqrt((q / nn - m * m).max(0.0));
    if sd > 1e-12 {
        for v in f.iter_mut() {
            *v /= sd;
        }
    }
    f
}

/// The onset curve: low, mid, high and full-band flux summed, less its local mean over 0.4 s,
/// never below zero, scaled to unit spread.
fn onset_curve(l: &[f32], r: Option<&[f32]>, n: usize, rate: f64, hop: usize) -> Vec<f64> {
    let mut buf: Vec<f32> = Vec::with_capacity(n);
    let mut sum: Vec<f64> = Vec::new();
    let bands: [(&[(Kind, f64)], f64); 4] = [
        (&[(Kind::LowPass, 150.0), (Kind::LowPass, 150.0)], 1.0),
        (&[(Kind::HighPass, 250.0), (Kind::LowPass, 3500.0)], 1.0),
        (&[(Kind::HighPass, 6000.0), (Kind::HighPass, 6000.0)], 0.5),
        (&[], 0.5),
    ];
    for (filters, w) in bands {
        band(l, r, n, rate, filters, &mut buf);
        let f = band_flux(&frame_energy(&buf, hop));
        if sum.is_empty() {
            sum = alloc::vec![0.0; f.len()];
        }
        for (s, v) in sum.iter_mut().zip(f.iter()) {
            *s += w * v;
        }
    }
    let frames = sum.len();
    let half = core::cmp::max(1, libm::round(0.2 / HOP_S) as usize);
    let mut prefix = alloc::vec![0.0f64; frames + 1];
    for k in 0..frames {
        prefix[k + 1] = prefix[k] + sum[k];
    }
    let mut o = alloc::vec![0.0f64; frames];
    for k in 0..frames {
        let a = k.saturating_sub(half);
        let b = core::cmp::min(frames, k + half + 1);
        let local = (prefix[b] - prefix[a]) / (b - a) as f64;
        let d = sum[k] - local;
        o[k] = if d > 0.0 { d } else { 0.0 };
    }
    let mut m = 0.0;
    let mut q = 0.0;
    for v in &o {
        m += *v;
        q += *v * *v;
    }
    let nn = if frames > 0 { frames as f64 } else { 1.0 };
    m /= nn;
    let sd = libm::sqrt((q / nn - m * m).max(0.0));
    if sd > 1e-12 {
        for v in o.iter_mut() {
            *v /= sd;
        }
    }
    o
}

/// Autocorrelation of the curve over frames [a, b) at whole lags up to `max_lag`.
fn autocorr(o: &[f64], a: usize, b: usize, max_lag: usize) -> Vec<f64> {
    let mut ac = alloc::vec![0.0f64; max_lag + 2];
    for lag in 1..=max_lag + 1 {
        let mut s = 0.0;
        let mut k = a;
        while k + lag < b {
            s += o[k] * o[k + lag];
            k += 1;
        }
        ac[lag] = s;
    }
    ac
}

fn read_lin(ac: &[f64], lag: f64) -> f64 {
    let i = libm::floor(lag) as usize;
    if i + 1 >= ac.len() {
        return 0.0;
    }
    let f = lag - i as f64;
    ac[i] * (1.0 - f) + ac[i + 1] * f
}

/// The beat period, in frames, the whole curve repeats at: each tempo from 60 to 200 bpm scored
/// by the autocorrelation at its period and three multiples, with the gentle preference for
/// 120 bpm between a tempo and its half or double.
fn global_period(o: &[f64], frame_s: f64) -> Option<f64> {
    let max_lag = libm::ceil(4.0 * 60.0 / TEMPO_MIN_BPM / frame_s) as usize + 2;
    let ac = autocorr(o, 0, o.len(), max_lag);
    let mut best = 0.0;
    let mut best_bpm = 0.0;
    let mut bpm = TEMPO_MIN_BPM;
    while bpm <= TEMPO_MAX_BPM + 1e-9 {
        let lag = 60.0 / bpm / frame_s;
        let mut sc = 0.0;
        for m in 1..=4 {
            sc += read_lin(&ac, lag * m as f64) / m as f64;
        }
        let oct = libm::log2(bpm / TEMPO_PRIOR_BPM) / TEMPO_PRIOR_OCT;
        sc *= libm::exp(-0.5 * oct * oct);
        if sc > best {
            best = sc;
            best_bpm = bpm;
        }
        bpm += 0.1;
    }
    if best > 0.0 {
        Some(60.0 / best_bpm / frame_s)
    } else {
        None
    }
}

/// The beat period at every frame: each 4 s window's own period within 30 % of the whole
/// channel's, refined to a twentieth of a frame, steadied by a median of five windows and
/// joined linearly between window centres.
fn local_periods(o: &[f64], global: f64) -> Vec<f64> {
    let frames = o.len();
    let win = libm::round(4.0 / HOP_S) as usize;
    let step = libm::round(0.5 / HOP_S) as usize;
    let lo = global * 0.7;
    let hi = global * 1.3;
    let max_lag = libm::ceil(2.0 * hi) as usize + 2;
    let mut centres: Vec<f64> = Vec::new();
    let mut periods: Vec<f64> = Vec::new();
    let mut a = 0usize;
    loop {
        let b = core::cmp::min(frames, a + win);
        if b - a > libm::ceil(2.5 * hi) as usize {
            let ac = autocorr(o, a, b, max_lag);
            let mut best = 0.0;
            let mut bl = global;
            let mut lag = lo;
            while lag <= hi {
                let dev = libm::log(lag / global);
                let sc = (read_lin(&ac, lag) + 0.5 * read_lin(&ac, 2.0 * lag)) * libm::exp(-dev * dev / (2.0 * 0.15 * 0.15));
                if sc > best {
                    best = sc;
                    bl = lag;
                }
                lag += 0.05;
            }
            centres.push((a + b) as f64 / 2.0);
            periods.push(if best > 0.0 { bl } else { global });
        }
        if b >= frames {
            break;
        }
        a += step;
    }
    if periods.is_empty() {
        return alloc::vec![global; frames];
    }
    let m = periods.len();
    let steady: Vec<f64> = (0..m)
        .map(|i| {
            let a = i.saturating_sub(2);
            let b = core::cmp::min(m, i + 3);
            let mut v: Vec<f64> = periods[a..b].to_vec();
            v.sort_by(|x, y| x.total_cmp(y));
            v[v.len() / 2]
        })
        .collect();
    let mut tau = alloc::vec![global; frames];
    let mut j = 0usize;
    for (k, t) in tau.iter_mut().enumerate() {
        let x = k as f64;
        while j + 1 < m && centres[j + 1] <= x {
            j += 1;
        }
        *t = if x <= centres[0] {
            steady[0]
        } else if j + 1 >= m {
            steady[m - 1]
        } else {
            let f = (x - centres[j]) / (centres[j + 1] - centres[j]);
            steady[j] + f * (steady[j + 1] - steady[j])
        };
    }
    tau
}

/// The chain of beat frames that best fits the onset curve and the local period (dynamic
/// programming: each beat adds its onset strength and pays for straying from the period).
fn beat_chain(o: &[f64], tau: &[f64]) -> Vec<usize> {
    let frames = o.len();
    let mut score = alloc::vec![0.0f64; frames];
    let mut back = alloc::vec![usize::MAX; frames];
    for t in 0..frames {
        let p = tau[t];
        let a = libm::round(t as f64 - 1.5 * p);
        let b = libm::round(t as f64 - 0.67 * p);
        let mut best = 0.0;
        let mut bi = usize::MAX;
        if b >= 0.0 {
            let a = if a < 0.0 { 0usize } else { a as usize };
            let b = b as usize;
            for q in a..=b {
                let d = libm::log((t - q) as f64 / p);
                let sc = score[q] - TIGHTNESS * d * d;
                if sc > best {
                    best = sc;
                    bi = q;
                }
            }
        }
        score[t] = o[t] + best;
        back[t] = bi;
    }
    // End on the best score in the last period of the curve that has sound.
    let mut last = frames;
    while last > 0 && o[last - 1] <= 0.0 {
        last -= 1;
    }
    if last == 0 {
        return Vec::new();
    }
    let span = libm::ceil(tau[last - 1] * 1.2) as usize;
    let from = last.saturating_sub(span);
    let mut end = from;
    for k in from..last {
        if score[k] > score[end] {
            end = k;
        }
    }
    let mut chain = Vec::new();
    let mut k = end;
    loop {
        chain.push(k);
        if back[k] == usize::MAX {
            break;
        }
        k = back[k];
    }
    chain.reverse();
    chain
}

/// The curve's highest value within `w` frames of k.
fn peak_near(o: &[f64], k: usize, w: usize) -> f64 {
    let a = k.saturating_sub(w);
    let b = core::cmp::min(o.len(), k + w + 1);
    let mut m = 0.0;
    for v in &o[a..b] {
        if *v > m {
            m = *v;
        }
    }
    m
}

/// Follow the beats of a channel (pp. 24–25, steps 2 to 9). `bpm0` is the starting tempo;
/// `hint` is the grid's current beat list in samples when it already has a shape (an earlier
/// run), so a second run starts from that shape. Returns None when the channel has no strong
/// hit to start from.
pub fn follow(l: &[f32], r: Option<&[f32]>, rate: f64, bpm0: f64, hint: Option<&[f64]>) -> Option<Followed> {
    if !(bpm0.is_finite() && bpm0 > 0.0 && rate.is_finite() && rate > 0.0) {
        return None;
    }
    let n = match r {
        Some(r) if r.len() < l.len() => r.len(),
        _ => l.len(),
    };
    // Steps 2 and 3: three bands, onsets in each.
    let mut buf: Vec<f32> = Vec::with_capacity(n);
    band(l, r, n, rate, &[(Kind::LowPass, 150.0), (Kind::LowPass, 150.0)], &mut buf);
    let low = onsets(&buf, None, rate, BAND_RISE_DB);
    band(l, r, n, rate, &[(Kind::HighPass, 250.0), (Kind::LowPass, 3500.0)], &mut buf);
    let mid = onsets(&buf, None, rate, BAND_RISE_DB);
    band(l, r, n, rate, &[(Kind::HighPass, 6000.0), (Kind::HighPass, 6000.0)], &mut buf);
    let high = onsets(&buf, None, rate, BAND_RISE_DB);
    drop(buf);

    // Step 4: low and mid, each scaled by its strongest, merged; closer than 30 ms keeps the
    // stronger. The sort is stable, so low comes before mid at the same sample. These exact
    // onsets are where the beats settle in the end.
    let mut all = scaled(&low);
    all.extend(scaled(&mid));
    all.sort_by(|a, b| a.t.total_cmp(&b.t));
    let near = secs(0.030, rate);
    let mut st: Vec<Event> = Vec::new();
    for p in all {
        match st.last_mut() {
            Some(last) if p.t - last.t < near => {
                if p.s > last.s {
                    *last = p;
                }
            }
            _ => st.push(p),
        }
    }
    if st.is_empty() {
        return None;
    }

    // Step 5 (owner's notes, 2026-12-09: the draft's predict-and-match tracker lost a full mix):
    // an onset curve every 5 ms from four bands, the tempo it repeats at over the whole channel
    // and over each few seconds, then the chain of beats that best fits both, found by dynamic
    // programming. The tempo may move from beat to beat, so a band that drifts from 83 to 85 bpm
    // is followed along the way.
    let hop = core::cmp::max(1, libm::round(HOP_S * rate) as usize);
    let o = onset_curve(l, r, n, rate, hop);
    let frames = o.len();
    if frames < 8 || o.iter().all(|v| *v <= 0.0) {
        return None;
    }
    let hint_bpm = hint.and_then(|h| if h.len() >= 3 { Some(60.0 * rate * (h.len() - 1) as f64 / (h[h.len() - 1] - h[0])) } else { None });
    // A frame is a whole number of samples, so its length in seconds depends on the rate.
    let frame_s = hop as f64 / rate;
    // A hint outside the tempos the tracker reads is ignored, not followed.
    let global = match hint_bpm {
        Some(b) if b.is_finite() && (TEMPO_MIN_BPM..=TEMPO_MAX_BPM).contains(&b) => 60.0 / b / frame_s,
        _ => global_period(&o, frame_s).unwrap_or(60.0 / bpm0 / frame_s),
    };
    let tau = local_periods(&o, global);
    let mut chain = beat_chain(&o, &tau);
    // The chain may coast through a quiet intro; the grid starts at the first real hit.
    {
        let mut v: Vec<f64> = chain.iter().map(|&k| peak_near(&o, k, 2)).collect();
        let med = median(&mut v).max(1e-9);
        let first = chain.iter().position(|&k| peak_near(&o, k, 2) >= 0.5 * med).unwrap_or(0);
        chain.drain(..first);
    }
    if chain.len() < 2 {
        return None;
    }
    let per0 = global * hop as f64;
    // Each beat settles on an exact onset within 25 ms, or sits at its frame.
    let reach = secs(0.025, rate);
    let mut vals: Vec<f64> = chain.iter().map(|&k| peak_near(&o, k, 2)).collect();
    let mut sorted = vals.clone();
    let med = median(&mut sorted).max(1e-9);
    let mut sm: Vec<f64> = Vec::with_capacity(chain.len());
    let mut conf: Vec<f64> = Vec::with_capacity(chain.len());
    for (i, &k) in chain.iter().enumerate() {
        let at = (k * hop) as f64;
        let from = st.partition_point(|c| c.t < at - reach);
        let mut best: Option<f64> = None;
        let mut bd = reach;
        for c in &st[from..] {
            if c.t > at + reach {
                break;
            }
            let d = libm::fabs(c.t - at);
            if c.s > 0.05 && d <= bd {
                bd = d;
                best = Some(c.t);
            }
        }
        let t = best.unwrap_or(at);
        // Never out of order: a settled beat keeps at least a third of a period after the last.
        let t = match sm.last() {
            Some(&prev) if t <= prev + per0 / 3.0 => at.max(prev + per0 / 3.0),
            _ => t,
        };
        sm.push(t);
        vals[i] /= med;
        conf.push(if vals[i] > 1.0 { 1.0 } else { vals[i] });
    }
    let len = sm.len();

    // Step 7: doubts, up to 0.3 s before the channel's sound ends (the coasting tail after the
    // band stops is not a doubt).
    let end = audible_end(l, r, rate) as f64 - secs(0.3, rate);
    let mut doubt = Vec::new();
    for i in 0..len {
        if conf[i] < 0.3 && sm[i] < end {
            doubt.push(i);
        }
    }

    // Step 8: swing from the first hat between 40 % and 80 % of each interval.
    let mut fr: Vec<f64> = Vec::new();
    // Each interval's own hat, where it has one, for the swing beat by beat.
    let mut each: Vec<Option<f64>> = Vec::with_capacity(len);
    for i in 0..len.saturating_sub(1) {
        let (a, d) = (sm[i], sm[i + 1] - sm[i]);
        let mut found = None;
        for h in &high {
            let f = (h.at as f64 - a) / d;
            if f > 0.4 && f < 0.8 {
                fr.push(f);
                found = Some(f);
                break;
            }
        }
        each.push(found);
    }
    let swing = clamp(libm::round(median(&mut fr) * 200.0) / 200.0, 0.5, 0.75);
    // The swing beat by beat: the median of the hats in the nine intervals around each one.
    let mut swings: Vec<f64> = Vec::with_capacity(len.max(MIN_BEATS));
    let mut near: Vec<f64> = Vec::with_capacity(2 * SWING_REACH + 1);
    for i in 0..len {
        near.clear();
        let lo = i.saturating_sub(SWING_REACH);
        let hi = (i + SWING_REACH + 1).min(each.len());
        for x in each.iter().take(hi).skip(lo).flatten() {
            near.push(*x);
        }
        swings.push(if near.len() >= SWING_MIN_HATS { clamp(libm::round(median(&mut near) * 200.0) / 200.0, 0.5, 0.75) } else { swing });
    }

    // Step 9: complete the list by repeating the last interval.
    while sm.len() < MIN_BEATS {
        let k = sm.len();
        let last = if k >= 2 { sm[k - 1] - sm[k - 2] } else { per0 };
        let next = sm[k - 1] + last;
        sm.push(next);
    }
    // The completed tail keeps the last swing read.
    let tail = swings.last().copied().unwrap_or(swing);
    while swings.len() < sm.len() {
        swings.push(tail);
    }
    let beats = sm.iter().map(|&v| libm::round(v) as i64).collect();
    Some(Followed { beats, conf, doubt, swing, swings })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A seeded generator (xorshift), so the fixture is the same on every run.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> f64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 11) as f64 / (1u64 << 53) as f64
        }
        /// About normal, mean 0 and spread 1 (sum of twelve uniforms).
        fn gauss(&mut self) -> f64 {
            let mut s = 0.0;
            for _ in 0..12 {
                s += self.next();
            }
            s - 6.0
        }
    }

    /// The draft's band (p. 24): 100 drifting to 104 bpm, back to 102, then slowing to 78 over
    /// the last bars, as the Deck demo plays it.
    fn tempo_at(b: f64) -> f64 {
        if b < 12.0 {
            return 100.0 + 4.0 * b / 12.0;
        }
        if b < 26.0 {
            return 104.0 - 2.0 * (b - 12.0) / 14.0;
        }
        let u = clamp((b - 26.0) / 6.0, 0.0, 1.0);
        102.0 - 24.0 * libm::pow(u, 1.6)
    }

    const NB: usize = 32;

    /// Seconds of each beat 0..=NB, starting at 0.06 s.
    fn perf() -> Vec<f64> {
        let r = 64;
        let mut t = Vec::from([0.06]);
        for i in 1..=NB * r {
            let last = t[t.len() - 1];
            t.push(last + 60.0 / tempo_at((i as f64 - 0.5) / r as f64) / r as f64);
        }
        (0..=NB).map(|b| t[b * r]).collect()
    }

    fn t_of(p: &[f64], b: f64) -> f64 {
        let i = libm::floor(b) as usize;
        if i + 1 >= p.len() {
            return p[p.len() - 1];
        }
        p[i] + (b - i as f64) * (p[i + 1] - p[i])
    }

    fn add(x: &mut [f32], at: f64, rate: f64, f: &dyn Fn(f64, &mut Rng) -> f64, len: f64, g: f64, rng: &mut Rng) {
        let i0 = libm::round(at * rate) as usize;
        let n = (len * rate) as usize;
        for k in 0..n {
            if i0 + k >= x.len() {
                break;
            }
            x[i0 + k] += (g * f(k as f64 / rate, rng)) as f32;
        }
    }

    /// The demo's drum part (kick, snare, swung hats, toms in the last bar) with a few ms of
    /// human timing, and the snare and hats dropping out around beat 23.
    fn drums(rate: f64) -> (Vec<f32>, Vec<f64>) {
        let p = perf();
        let mut rng = Rng(0x5eed_1234_9876_abcd);
        let n = libm::ceil((p[NB] + 2.2) * rate) as usize;
        let mut x = alloc::vec![0.0f32; n];
        let tau = 2.0 * core::f64::consts::PI;
        let kick = |t: f64, _: &mut Rng| libm::sin(tau * (50.0 * t + 60.0 * (1.0 - libm::exp(-t * 30.0)) / 30.0)) * libm::exp(-t * 9.0);
        let snare = |t: f64, r: &mut Rng| (0.6 * (r.next() * 2.0 - 1.0) + 0.4 * libm::sin(tau * 190.0 * t)) * libm::exp(-t * 22.0);
        let hat = |t: f64, r: &mut Rng| {
            // Noise above about 6 kHz: the difference of successive noise samples.
            let a = r.next() - r.next();
            a * libm::exp(-t * 70.0)
        };
        for bar in 0..8 {
            let t0 = (bar * 4) as f64;
            for bt in [0.0, 2.0, 2.5] {
                add(&mut x, t_of(&p, t0 + bt) + rng.gauss() * 0.004, rate, &kick, 0.35, 0.75, &mut rng);
            }
            for bt in [1.0, 3.0] {
                let b = t0 + bt;
                if b == 23.0 || (bar == 7 && bt == 3.0) {
                    continue;
                }
                add(&mut x, t_of(&p, b) + rng.gauss() * 0.004, rate, &snare, 0.25, 0.62, &mut rng);
            }
            for k in 0..8 {
                let b = t0 + (k / 2) as f64 + if k % 2 == 1 { 0.58 } else { 0.0 };
                if (22.9..24.0).contains(&b) {
                    continue;
                }
                add(&mut x, t_of(&p, b) + rng.gauss() * 0.005, rate, &hat, 0.06, if k % 2 == 1 { 0.7 } else { 1.0 }, &mut rng);
            }
            if bar == 7 {
                for (bt, f) in [(3.0, 150.0), (3.25, 125.0), (3.5, 100.0), (3.75, 80.0)] {
                    let tom = move |t: f64, _: &mut Rng| libm::sin(tau * f * t) * libm::exp(-t * 12.0);
                    add(&mut x, t_of(&p, t0 + bt) + rng.gauss() * 0.003, rate, &tom, 0.3, 0.9, &mut rng);
                }
            }
        }
        (x, p)
    }

    fn check(rate: f64) {
        let (x, p) = drums(rate);
        let f = follow(&x, None, rate, 100.0, None).expect("the drums have hits");
        // 90 % of the played beats within 15 ms (verification table).
        let mut close = 0;
        for b in 0..NB {
            let truth = p[b] * rate;
            if libm::fabs(f.beats[b] as f64 - truth) <= 0.015 * rate {
                close += 1;
            }
        }
        assert!(close * 10 >= NB * 9, "{close} of {NB} beats within 15 ms at {rate}");
        // The dropout around beat 23 is marked doubtful.
        assert!(f.doubt.iter().any(|&i| (22..=24).contains(&i)), "doubts {:?}", f.doubt);
        assert!(f.beats.len() >= MIN_BEATS);
        assert!(f.beats.windows(2).all(|w| w[1] > w[0]));
        // The hats sit at 58 % of the beat.
        assert!((0.55..=0.61).contains(&f.swing), "swing {}", f.swing);
    }

    /// A straight rock groove at a steady tempo for `secs` seconds: kick on 1 and 3, snare on 2
    /// and 4, hats on every eighth, with a few ms of human timing. Returns the audio and the beat
    /// times in seconds.
    fn straight(rate: f64, bpm: f64, secs_long: f64) -> (Vec<f32>, Vec<f64>) {
        let mut rng = Rng(0x0123_4567_89ab_cdef);
        let n = (secs_long * rate) as usize;
        let mut x = alloc::vec![0.0f32; n];
        let tau = 2.0 * core::f64::consts::PI;
        let kick = |t: f64, _: &mut Rng| libm::sin(tau * (50.0 * t + 60.0 * (1.0 - libm::exp(-t * 30.0)) / 30.0)) * libm::exp(-t * 9.0);
        let snare = |t: f64, r: &mut Rng| (0.6 * (r.next() * 2.0 - 1.0) + 0.4 * libm::sin(tau * 190.0 * t)) * libm::exp(-t * 22.0);
        let hat = |t: f64, r: &mut Rng| (r.next() - r.next()) * libm::exp(-t * 70.0);
        let beat = 60.0 / bpm;
        let t0 = 0.1;
        let count = libm::floor((secs_long - 1.0 - t0) / beat) as usize;
        let mut beats = Vec::new();
        for b in 0..count {
            let t = t0 + b as f64 * beat;
            beats.push(t);
            if b % 2 == 0 {
                add(&mut x, t + rng.gauss() * 0.003, rate, &kick, 0.35, 0.75, &mut rng);
            } else {
                add(&mut x, t + rng.gauss() * 0.003, rate, &snare, 0.25, 0.62, &mut rng);
            }
            for half in [0.0, 0.5] {
                add(&mut x, t + half * beat + rng.gauss() * 0.003, rate, &hat, 0.06, if half > 0.0 { 0.7 } else { 1.0 }, &mut rng);
            }
        }
        (x, beats)
    }

    fn check_straight(rate: f64, bpm: f64) {
        let (x, truth) = straight(rate, bpm, 240.0);
        // The grid starts at its default 100 bpm, as in the app.
        let f = follow(&x, None, rate, 100.0, None).expect("the groove has hits");
        let nb = truth.len();
        let close = (0..nb).filter(|&i| i < f.beats.len() && libm::fabs(f.beats[i] as f64 - truth[i] * rate) <= 0.015 * rate).count();
        assert!(close * 100 >= nb * 95, "{close} of {nb} beats within 15 ms at {bpm} bpm, {rate} Hz");
        assert!(f.swing <= 0.51, "swing {} on a straight groove", f.swing);
        assert!(f.doubt.len() * 100 <= nb * 2, "{} doubtful beats of {nb}", f.doubt.len());
    }

    /// A groove whose hats sit at `first` of the beat for the first half and at `second` after:
    /// the swing read beat by beat follows the change; the whole song's swing is one number.
    #[test]
    fn reads_the_swing_beat_by_beat() {
        for rate in [48_000.0, 44_100.0] {
            let mut rng = Rng(0x0bad_cafe_f00d_1234);
            let secs_long = 64.0;
            let n = (secs_long * rate) as usize;
            let mut x = alloc::vec![0.0f32; n];
            let tau = 2.0 * core::f64::consts::PI;
            let kick = |t: f64, _: &mut Rng| libm::sin(tau * (50.0 * t + 60.0 * (1.0 - libm::exp(-t * 30.0)) / 30.0)) * libm::exp(-t * 9.0);
            let snare = |t: f64, r: &mut Rng| (0.6 * (r.next() * 2.0 - 1.0) + 0.4 * libm::sin(tau * 190.0 * t)) * libm::exp(-t * 22.0);
            let hat = |t: f64, r: &mut Rng| (r.next() - r.next()) * libm::exp(-t * 70.0);
            let beat = 0.5;
            let t0 = 0.1;
            let count = libm::floor((secs_long - 1.0 - t0) / beat) as usize;
            let mut beats = Vec::new();
            for b in 0..count {
                let t = t0 + b as f64 * beat;
                beats.push(t);
                if b % 2 == 0 {
                    add(&mut x, t + rng.gauss() * 0.002, rate, &kick, 0.35, 0.75, &mut rng);
                } else {
                    add(&mut x, t + rng.gauss() * 0.002, rate, &snare, 0.25, 0.62, &mut rng);
                }
                let off = if b < count / 2 { 0.5 } else { 0.66 };
                add(&mut x, t + rng.gauss() * 0.002, rate, &hat, 0.06, 1.0, &mut rng);
                add(&mut x, t + off * beat + rng.gauss() * 0.002, rate, &hat, 0.06, 0.7, &mut rng);
            }
            let f = follow(&x, None, rate, 100.0, None).expect("the groove has hits");
            assert_eq!(f.swings.len(), f.beats.len());
            // Beats well inside each half: the straight half reads straight, the swung half 66 %.
            let nb = beats.len();
            for i in 6..nb / 2 - 6 {
                assert!(f.swings[i] <= 0.52, "beat {i}: swing {} in the straight half at {rate}", f.swings[i]);
            }
            for i in nb / 2 + 6..nb - 6 {
                assert!((0.63..=0.69).contains(&f.swings[i]), "beat {i}: swing {} in the swung half at {rate}", f.swings[i]);
            }
            assert!(f.swings.iter().all(|s| (0.5..=0.75).contains(s)));
        }
    }

    #[test]
    fn follows_a_straight_four_minute_groove_at_120() {
        check_straight(48_000.0, 120.0);
        check_straight(44_100.0, 120.0);
    }

    #[test]
    fn follows_straight_grooves_far_from_the_grid() {
        for bpm in [90.0, 105.0, 140.0, 160.0] {
            check_straight(48_000.0, bpm);
        }
    }

    #[test]
    fn a_slow_or_fast_groove_is_read_at_its_tempo_its_half_or_its_double() {
        // At 72 bpm the hats tick at 144, and at 180 the kick repeats at 90: both readings are
        // fair; never anything else.
        for played in [72.0, 180.0] {
            let (x, _) = straight(48_000.0, played, 60.0);
            let f = follow(&x, None, 48_000.0, 100.0, None).unwrap();
            let per = (f.beats[20] - f.beats[10]) as f64 / 10.0 / 48_000.0;
            let bpm = 60.0 / per;
            assert!(libm::fabs(bpm - played) < 1.0 || libm::fabs(bpm - 2.0 * played) < 2.0 || libm::fabs(bpm - played / 2.0) < 1.0, "{played} read as {bpm}");
        }
    }

    #[test]
    fn follows_the_drifting_band_at_48k() {
        check(48_000.0);
    }

    #[test]
    fn follows_the_drifting_band_at_44k1() {
        check(44_100.0);
    }

    #[test]
    fn the_first_beat_holds_the_first_hit() {
        let (x, p) = drums(48_000.0);
        let f = follow(&x, None, 48_000.0, 100.0, None).unwrap();
        let d = (f.beats[0] as f64 - p[0] * 48_000.0) / 48.0;
        // The played hit is up to about 12 ms off its nominal time (human timing).
        assert!(libm::fabs(d) < 15.0, "{d} ms, doubts {:?}, beats {:?}", f.doubt, &f.beats[..34]);
    }

    #[test]
    fn silence_has_nothing_to_follow() {
        let x = alloc::vec![0.0f32; 48_000];
        assert_eq!(follow(&x, None, 48_000.0, 100.0, None), None);
        // A starting tempo or rate that is not a positive number is refused, not trapped on.
        let (d, _) = drums(48_000.0);
        for bad in [0.0, -100.0, f64::NAN, f64::INFINITY] {
            assert_eq!(follow(&d, None, 48_000.0, bad, None), None);
            assert_eq!(follow(&d, None, bad, 100.0, None), None);
        }
    }

    #[test]
    fn a_second_run_from_the_first_shape_still_follows() {
        let (x, p) = drums(48_000.0);
        let a = follow(&x, None, 48_000.0, 100.0, None).unwrap();
        let hint: Vec<f64> = a.beats.iter().map(|&b| b as f64).collect();
        let b = follow(&x, None, 48_000.0, 100.0, Some(&hint)).unwrap();
        let close = (0..NB).filter(|&i| libm::fabs(b.beats[i] as f64 - p[i] * 48_000.0) <= 0.015 * 48_000.0).count();
        assert!(close * 10 >= NB * 9, "{close}");
    }

    #[test]
    fn the_same_input_gives_the_same_beats() {
        let (x, _) = drums(48_000.0);
        assert_eq!(follow(&x, None, 48_000.0, 100.0, None), follow(&x, None, 48_000.0, 100.0, None));
    }
}
