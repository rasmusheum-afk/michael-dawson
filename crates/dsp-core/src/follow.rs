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
}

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

fn estimate_bpm(st: &[Event], rate: f64) -> Option<f64> {
    let t: Vec<f64> = st.iter().map(|e| e.t).collect();
    let s: Vec<f64> = st.iter().map(|e| e.s).collect();
    estimate_bpm_from(&t, &s, rate)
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
    // stronger. The sort is stable, so low comes before mid at the same sample.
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

    // Step 5: track, from the tempo the hits themselves repeat at (the draft starts from the
    // grid's tempo, which loses a band far from it; docs/spec/gaps.md). A second run with a
    // hint keeps the starting tempo it was given.
    let start_bpm = match hint {
        Some(_) => bpm0,
        None => estimate_bpm(&st, rate).unwrap_or(bpm0),
    };
    let per0 = secs(60.0 / start_bpm, rate);
    let t_end = n as f64;
    let mut t = st[0].t;
    let mut p = per0;
    let mut beats: Vec<f64> = Vec::from([t]);
    let mut conf: Vec<f64> = Vec::from([1.0]);
    let mut raw: Vec<f64> = Vec::from([t]);
    while t < t_end + per0 {
        let i = beats.len();
        let ratio = match hint {
            Some(h) if i + 1 < h.len() => {
                let (a, b) = (h[i + 1] - h[i], h[i] - h[i - 1]);
                if b > 0.0 {
                    clamp(a / b, 0.85, 1.18)
                } else {
                    1.0
                }
            }
            _ => 1.0,
        };
        let pred = t + p * ratio;
        let w = 0.3 * p;
        let from = st.partition_point(|c| c.t < pred - w);
        let mut best: Option<Event> = None;
        let mut bs = 0.0;
        for c in &st[from..] {
            if c.t > pred + w {
                break;
            }
            let z = (c.t - pred) / (0.4 * w);
            let sc = c.s * libm::exp(-(z * z));
            if sc > bs {
                bs = sc;
                best = Some(*c);
            }
        }
        let (nt, cf, found) = match best {
            Some(b) if bs > 0.12 => (pred + 0.7 * (b.t - pred), if bs * 1.4 < 1.0 { bs * 1.4 } else { 1.0 }, b.t),
            _ => (pred, 0.05, pred),
        };
        p = clamp(0.55 * p + 0.45 * (nt - t), per0 * 0.6, per0 * 1.7);
        t = nt;
        beats.push(t);
        conf.push(cf);
        raw.push(found);
    }

    // Step 6: settle on a strong hit within 45 ms, then smooth.
    let reach = secs(0.045, rate);
    let sn: Vec<f64> = beats
        .iter()
        .map(|&b| {
            let mut bd = reach;
            let mut bt: Option<f64> = None;
            for c in &st {
                let d = libm::fabs(c.t - b);
                if c.s > 0.25 && d < bd {
                    bd = d;
                    bt = Some(c.t);
                }
            }
            match bt {
                Some(h) => b + 0.85 * (h - b),
                None => b,
            }
        })
        .collect();
    let len = sn.len();
    let mut sm: Vec<f64> = Vec::with_capacity(len);
    for i in 0..len {
        let v = if i < 2 || i + 3 > len {
            if i > 0 && i + 1 < len {
                (sn[i - 1] + 2.0 * sn[i] + sn[i + 1]) / 4.0
            } else {
                sn[i]
            }
        } else {
            (-3.0 * sn[i - 2] + 12.0 * sn[i - 1] + 17.0 * sn[i] + 12.0 * sn[i + 1] - 3.0 * sn[i + 2]) / 35.0
        };
        sm.push(v);
    }
    // The first beat is held on the first hit (p. 25, step 6).
    sm[0] = beats[0];

    // Step 7: doubts, up to 0.3 s before the channel's sound ends (the coasting tail after the
    // band stops is not a doubt).
    let end = audible_end(l, r, rate) as f64 - secs(0.3, rate);
    let moved = secs(0.022, rate);
    let mut doubt = Vec::new();
    for i in 0..len {
        if (conf[i] < 0.3 || libm::fabs(sm[i] - raw[i]) > moved) && sm[i] < end {
            doubt.push(i);
        }
    }

    // Step 8: swing from the first hat between 40 % and 80 % of each interval.
    let mut fr: Vec<f64> = Vec::new();
    for i in 0..len.saturating_sub(1) {
        let (a, d) = (sm[i], sm[i + 1] - sm[i]);
        for h in &high {
            let f = (h.at as f64 - a) / d;
            if f > 0.4 && f < 0.8 {
                fr.push(f);
                break;
            }
        }
    }
    let swing = clamp(libm::round(median(&mut fr) * 200.0) / 200.0, 0.5, 0.75);

    // Step 9: complete the list by repeating the last interval.
    while sm.len() < MIN_BEATS {
        let k = sm.len();
        let last = if k >= 2 { sm[k - 1] - sm[k - 2] } else { per0 };
        let next = sm[k - 1] + last;
        sm.push(next);
    }
    let beats = sm.iter().map(|&v| libm::round(v) as i64).collect();
    Some(Followed { beats, conf, doubt, swing })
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
