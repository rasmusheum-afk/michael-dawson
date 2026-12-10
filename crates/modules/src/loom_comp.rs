//! The Compressor after the owner's LUFS compressor and gate artifact (owner's notes,
//! 2026-12-10: "All FX should closely match their corresponding artifacts both in processing and
//! interface"; docs/spec/modules/compressor.md). A compressor and a gate that listen in momentary
//! loudness measured every millisecond: K-weighted energy (BS.1770, channel powers summed) in
//! 1 ms bins, the loudness over the last `window_ms` bins, one static curve for each (the
//! compressor's knee is a power curve of shape Q, the gate's a smoothstep across its knee),
//! one-pole smoothing per millisecond in dB with attack and release, a lookahead in whole
//! milliseconds, and the gain applied to every sample along straight lines between the
//! milliseconds. Dry/wet mixes the gain, not the signal. The artifact keeps its filter outputs,
//! loudness, gains and per-millisecond gains as 32-bit floats; so does this, so both give the
//! same numbers.
//!
//! `levels`, `gains`, `lins` and `apply` are the artifact's render, offline over a whole signal,
//! for the window's lanes and figures (`view`). `Loom` is the same arithmetic run live, a sample
//! at a time, in a channel's chain: it is late by `latency()` samples (the longest lookahead and
//! the two milliseconds the straight lines between milliseconds reach ahead, whatever the
//! lookahead is set to), which the mixer makes up; a new lookahead or dry/wet glides over 10 ms
//! and never moves the timing. On a group bus, where lateness is not made up yet, it runs
//! `early`: without lookahead and two milliseconds behind instead. Every buffer is made in `new`;
//! `set` and `process` allocate nothing.
//!
//! Beside loudness, the detector can read RMS (plain power, the channels' mean) or peak (the
//! larger sample of either channel) over the same window, in dBFS (owner's notes, 2026-12-09).

extern crate alloc;
use alloc::vec;
use alloc::vec::Vec;

use dsp_core::biquad::{Coeffs, State};
use dsp_core::loudness::k_filters;

/// What the detector reads.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Detector {
    Loudness,
    Rms,
    Peak,
}

impl Detector {
    pub fn from_code(c: f64) -> Option<Detector> {
        if c == 0.0 {
            Some(Detector::Loudness)
        } else if c == 1.0 {
            Some(Detector::Rms)
        } else if c == 2.0 {
            Some(Detector::Peak)
        } else {
            None
        }
    }
}

/// The artifact's controls, in its units (LUFS, or dBFS for RMS and peak; dB, ms, 0–1).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    pub threshold: f64,
    pub ratio: f64,
    /// Knee level (width), LU.
    pub knee: f64,
    /// Knee Q (curve shape).
    pub knee_q: f64,
    pub attack_ms: f64,
    pub release_ms: f64,
    pub lookahead_ms: usize,
    pub gate_threshold: f64,
    pub gate_range: f64,
    pub gate_knee: f64,
    pub gate_attack_ms: f64,
    pub gate_release_ms: f64,
    pub window_ms: usize,
    /// Dry/wet, 0 to 1.
    pub mix: f64,
    /// Manual makeup, dB (used when auto-gain is off).
    pub makeup_db: f64,
    pub detector: Detector,
}

impl Params {
    /// The artifact's defaults.
    pub const DEFAULT: Params = Params {
        threshold: -24.0,
        ratio: 3.0,
        knee: 8.0,
        knee_q: 2.0,
        attack_ms: 30.0,
        release_ms: 250.0,
        lookahead_ms: 20,
        gate_threshold: -50.0,
        gate_range: 30.0,
        gate_knee: 3.0,
        gate_attack_ms: 10.0,
        gate_release_ms: 300.0,
        window_ms: 200,
        mix: 1.0,
        makeup_db: 0.0,
        detector: Detector::Loudness,
    };

    /// Every value inside the artifact's ranges (RMS and peak windows reach down to 1 ms).
    pub fn valid(&self) -> bool {
        let r = |v: f64, lo: f64, hi: f64| v.is_finite() && v >= lo && v <= hi;
        let w_lo = if self.detector == Detector::Loudness { 50 } else { 1 };
        r(self.threshold, -60.0, 0.0)
            && r(self.ratio, 1.0, 20.0)
            && r(self.knee, 0.0, 24.0)
            && r(self.knee_q, 1.0, 4.0)
            && r(self.attack_ms, 0.0, 300.0)
            && r(self.release_ms, 5.0, 1500.0)
            && self.lookahead_ms <= 100
            && r(self.gate_threshold, -80.0, -20.0)
            && r(self.gate_range, 0.0, 80.0)
            && r(self.gate_knee, 0.0, 12.0)
            && r(self.gate_attack_ms, 0.0, 200.0)
            && r(self.gate_release_ms, 5.0, 2000.0)
            && self.window_ms >= w_lo
            && self.window_ms <= 400
            && r(self.mix, 0.0, 1.0)
            && r(self.makeup_db, -12.0, 18.0)
    }
}

/// The compressor's static curve: the gain in dB at input level `x` (the artifact's `gC`).
pub fn comp_curve(x: f64, p: &Params) -> f64 {
    let k = 1.0 / p.ratio - 1.0;
    let w = if p.knee > 1e-6 { p.knee } else { 1e-6 };
    let a = p.threshold - p.knee / 2.0;
    let u = (x - a) / w;
    if u <= 0.0 {
        0.0
    } else if u < 1.0 {
        k * w / p.knee_q * libm::pow(u, p.knee_q)
    } else {
        k * (w / p.knee_q + (x - a - w))
    }
}

/// The gate's static curve: the gain in dB at input level `x` (the artifact's `gG`).
pub fn gate_curve(x: f64, p: &Params) -> f64 {
    let w = if p.gate_knee > 1e-6 { p.gate_knee } else { 1e-6 };
    let u = (p.gate_threshold + p.gate_knee / 2.0 - x) / w;
    let u = if u < 0.0 { 0.0 } else if u > 1.0 { 1.0 } else { u };
    -p.gate_range * u * u * (3.0 - 2.0 * u)
}

/// A one-pole coefficient per millisecond for a time in ms.
fn kc(t: f64) -> f64 {
    if t <= 0.0 {
        0.0
    } else {
        libm::exp(-1.0 / t)
    }
}

/// The linear gain for a gain in dB at a dry/wet mix.
fn lin_of(g: f32, mix: f64) -> f32 {
    ((1.0 - mix) + mix * libm::pow(10.0, g as f64 / 20.0)) as f32
}

/// The level of a window's sums: loudness (LUFS) or RMS (dBFS, the channels' mean); `nch` is the
/// number of channels summed.
fn level_of(s: f64, c: f64, det: Detector, nch: usize) -> f32 {
    match det {
        Detector::Loudness => (-0.691 + 10.0 * libm::log10(s / c + 1e-12)) as f32,
        Detector::Rms => {
            if c > 0.0 {
                (10.0 * libm::log10(s / (c * nch as f64) + 1e-12)) as f32
            } else {
                -120.0
            }
        }
        Detector::Peak => (10.0 * libm::log10(s * s + 1e-12)) as f32,
    }
}

/// The two smoothers, per millisecond, in dB.
#[derive(Clone, Copy, Debug)]
struct Smooth {
    sc: f64,
    sg: f64,
    ca: f64,
    cr: f64,
    ga: f64,
    gl: f64,
}

impl Smooth {
    fn new(p: &Params) -> Smooth {
        let mut s = Smooth { sc: 0.0, sg: 0.0, ca: 0.0, cr: 0.0, ga: 0.0, gl: 0.0 };
        s.set(p);
        s
    }

    fn set(&mut self, p: &Params) {
        self.ca = kc(p.attack_ms);
        self.cr = kc(p.release_ms);
        self.ga = kc(p.gate_attack_ms);
        self.gl = kc(p.gate_release_ms);
    }

    /// The gain for one millisecond's level (the artifact's render loop).
    fn step(&mut self, x: f32, p: &Params) -> f32 {
        let x = x as f64;
        let tc = comp_curve(x, p);
        let tg = gate_curve(x, p);
        let k1 = if tc < self.sc { self.ca } else { self.cr };
        let k2 = if tg > self.sg { self.ga } else { self.gl };
        self.sc = k1 * self.sc + (1.0 - k1) * tc;
        self.sg = k2 * self.sg + (1.0 - k2) * tg;
        (self.sc + self.sg) as f32
    }
}

/// How many 1 ms bins `n` samples fill.
pub fn bins(n: usize, rate: f64) -> usize {
    libm::ceil(n as f64 * 1000.0 / rate) as usize
}

/// The bin of sample `i` (the artifact's `(i/k)|0`).
#[inline]
fn bin_of(i: u64, k: f64) -> u64 {
    (i as f64 / k) as u64
}

/// Each millisecond's energy and sample count (the artifact's `energy`): K-weighted power with
/// the channels' powers summed (loudness), plain power summed (RMS), or the largest sample
/// (peak). Channels are summed one after the other, in the artifact's order.
pub fn energy(chs: &[&[f32]], rate: f64, det: Detector) -> (Vec<f64>, Vec<f64>) {
    let nn = chs.first().map_or(0, |c| c.len());
    let n = bins(nn, rate);
    let k = rate / 1000.0;
    let mut e = vec![0.0; n];
    let mut c = vec![0.0; n];
    if n == 0 {
        return (e, c);
    }
    let at = |i: usize| {
        let j = bin_of(i as u64, k) as usize;
        if j < n {
            j
        } else {
            n - 1
        }
    };
    let kf = k_filters(rate);
    for x in chs {
        let (mut sh, mut hp) = (State::default(), State::default());
        for i in 0..nn.min(x.len()) {
            let j = at(i);
            match det {
                Detector::Loudness => {
                    // The artifact filters with the shelf first, then the high-pass, keeping
                    // each stage's output as a 32-bit float.
                    let a = sh.step(&kf.1, x[i] as f64) as f32;
                    let y = hp.step(&kf.0, a as f64) as f32;
                    e[j] += y as f64 * y as f64;
                }
                Detector::Rms => {
                    let v = x[i] as f64;
                    e[j] += v * v;
                }
                Detector::Peak => {
                    let v = x[i] as f64;
                    let v = if v < 0.0 { -v } else { v };
                    if v > e[j] {
                        e[j] = v;
                    }
                }
            }
        }
    }
    for i in 0..nn {
        c[at(i)] += 1.0;
    }
    (e, c)
}

/// The level every millisecond over the last `window` bins (the artifact's `lufs`): a running
/// sum for loudness and RMS, the window's largest sample for peak.
pub fn levels(e: &[f64], c: &[f64], window: usize, det: Detector, nch: usize) -> Vec<f32> {
    let n = e.len();
    let w = window.max(1);
    let mut out = vec![0.0f32; n];
    if det == Detector::Peak {
        for i in 0..n {
            let lo = if i + 1 >= w { i + 1 - w } else { 0 };
            let mut m = 0.0;
            for v in e[lo..=i].iter() {
                if *v > m {
                    m = *v;
                }
            }
            out[i] = level_of(m, 1.0, det, nch);
        }
        return out;
    }
    let (mut s, mut cc) = (0.0, 0.0);
    for i in 0..n {
        s += e[i];
        cc += c[i];
        if i >= w {
            s -= e[i - w];
            cc -= c[i - w];
        }
        out[i] = level_of(s, cc, det, nch);
    }
    out
}

/// The smoothed gain in dB every millisecond, compressor and gate together.
pub fn gains(l0: &[f32], p: &Params) -> Vec<f32> {
    let mut sm = Smooth::new(p);
    l0.iter().map(|x| sm.step(*x, p)).collect()
}

/// The linear gain at every millisecond's start, one more than there are milliseconds: each
/// reads the gain `lookahead_ms` later (the last one held at the end), mixed dry/wet.
pub fn lins(g: &[f32], p: &Params) -> Vec<f32> {
    let n = g.len();
    if n == 0 {
        return vec![1.0];
    }
    (0..=n).map(|i| lin_of(g[(i + p.lookahead_ms).min(n - 1)], p.mix)).collect()
}

/// The gain at sample `i`: a straight line between the milliseconds either side.
#[inline]
fn gain_at(i: u64, k: f64, lin: impl Fn(u64) -> f32) -> f64 {
    let t = i as f64 / k;
    let j = t as u64;
    let f = t - j as f64;
    lin(j) as f64 * (1.0 - f) + lin(j + 1) as f64 * f
}

/// Every sample times its gain (the artifact's `apply`).
pub fn apply(chs: &[&[f32]], rate: f64, lin: &[f32]) -> Vec<Vec<f32>> {
    let k = rate / 1000.0;
    let last = lin.len().saturating_sub(1);
    let at = |j: u64| lin[(j as usize).min(last)];
    let nn = chs.first().map_or(0, |c| c.len());
    let mut out: Vec<Vec<f32>> = chs.iter().map(|c| vec![0.0; c.len()]).collect();
    for i in 0..nn {
        let g = gain_at(i as u64, k, at);
        for (c, x) in chs.iter().enumerate() {
            if i < x.len() {
                out[c][i] = (x[i] as f64 * g) as f32;
            }
        }
    }
    out
}

/// What the window shows: the lanes every millisecond and the figures under them.
pub struct View {
    /// Input level per millisecond (LUFS, or dBFS for RMS and peak).
    pub l0: Vec<f32>,
    /// Output level per millisecond, gain-match included.
    pub l2: Vec<f32>,
    /// The gain applied per millisecond in dB, gain-match included (one more than `l0`).
    pub s: Vec<f32>,
    /// Channel 1's lowest and highest sample per millisecond, before and after.
    pub in_lo: Vec<f32>,
    pub in_hi: Vec<f32>,
    pub out_lo: Vec<f32>,
    pub out_hi: Vec<f32>,
    /// Mean level and average deviation over the gated milliseconds (above −70), in and out.
    pub mean: f64,
    pub mad: f64,
    pub mean_out: f64,
    pub mad_out: f64,
    /// The gain-match in dB: measured (auto-gain on, within ±`match_max`) or the manual makeup.
    pub match_db: f64,
    /// The deepest reduction before gain-match, dB (0 or less).
    pub reduction_db: f64,
    /// The output's largest sample, dBFS, gain-match included.
    pub peak_db: f64,
    /// The largest |gain| in dB, for the gain lane's scale.
    pub gain_max: f64,
}

/// The mean of the gated values, or of their distance from `mu` (the artifact's `mm`).
fn gated_mean(l: &[f32], mask: &[f32], mu: Option<f64>) -> f64 {
    let (mut s, mut c) = (0.0, 0.0);
    for i in 0..l.len() {
        if mask[i] > -70.0 {
            let v = l[i] as f64;
            s += match mu {
                Some(m) => {
                    let d = v - m;
                    if d < 0.0 {
                        -d
                    } else {
                        d
                    }
                }
                None => v,
            };
            c += 1.0;
        }
    }
    if c > 0.0 {
        s / c
    } else {
        0.0
    }
}

/// The lowest and highest sample of each millisecond.
fn envelope(x: &[f32], rate: f64, n: usize) -> (Vec<f32>, Vec<f32>) {
    let k = rate / 1000.0;
    let (mut lo, mut hi) = (vec![0.0f32; n], vec![0.0f32; n]);
    for (i, v) in x.iter().enumerate() {
        let j = (bin_of(i as u64, k) as usize).min(n.saturating_sub(1));
        if *v < lo[j] {
            lo[j] = *v;
        }
        if *v > hi[j] {
            hi[j] = *v;
        }
    }
    (lo, hi)
}

/// The artifact's render over a whole input for the window, from that input's energies (`e`,
/// `c` for the detector, as `energy` gives them). `auto` matches the output's loudness to the
/// input's (one gain, sqrt(ΣE_in / ΣE_out) over every millisecond, K-weighted, within
/// ±`match_max` dB); otherwise the manual makeup applies. The artifact's peak guard is not
/// applied: on a channel the output goes on into the mix, so only its peak is reported.
pub fn view(chs: &[&[f32]], rate: f64, p: &Params, e: &[f64], c: &[f64], auto: bool, match_max: f64) -> View {
    let n = e.len();
    let nch = chs.len().max(1);
    let l0 = levels(e, c, p.window_ms, p.detector, nch);
    let g = gains(&l0, p);
    let lin = lins(&g, p);
    let out = apply(chs, rate, &lin);
    let outs: Vec<&[f32]> = out.iter().map(|x| x.as_slice()).collect();
    let (e2, c2) = energy(&outs, rate, p.detector);
    let match_db = if auto {
        // The match is always in loudness (K-weighted), as auto-gain measures it.
        let (ki, ko) = if p.detector == Detector::Loudness { (None, energy(&outs, rate, Detector::Loudness).0) } else { (Some(energy(chs, rate, Detector::Loudness).0), energy(&outs, rate, Detector::Loudness).0) };
        let ein = ki.as_deref().unwrap_or(e);
        let (mut s0, mut s1) = (0.0, 0.0);
        for i in 0..n {
            s0 += ein[i];
            s1 += ko[i];
        }
        let d = 10.0 * libm::log10((s0 + 1e-12) / (s1 + 1e-12));
        if d > match_max {
            match_max
        } else if d < -match_max {
            -match_max
        } else {
            d
        }
    } else {
        p.makeup_db
    };
    let l2: Vec<f32> = levels(&e2, &c2, p.window_ms, p.detector, nch).iter().map(|v| (*v as f64 + match_db) as f32).collect();
    let (mut reduction, mut gain_max) = (0.0f64, 0.0f64);
    let s: Vec<f32> = lin
        .iter()
        .map(|v| {
            let d = 20.0 * libm::log10(*v as f64);
            if d < reduction {
                reduction = d;
            }
            let x = (d + match_db) as f32;
            let a = if x < 0.0 { -(x as f64) } else { x as f64 };
            if a > gain_max {
                gain_max = a;
            }
            x
        })
        .collect();
    let mut pk = 0.0f64;
    for ch in out.iter() {
        for v in ch.iter() {
            let a = if *v < 0.0 { -(*v as f64) } else { *v as f64 };
            if a > pk {
                pk = a;
            }
        }
    }
    let peak_db = if pk > 0.0 { 20.0 * libm::log10(pk) + match_db } else { -120.0 };
    let mean = gated_mean(&l0, &l0, None);
    let mad = gated_mean(&l0, &l0, Some(mean));
    let mean_out = gated_mean(&l2, &l0, None);
    let mad_out = gated_mean(&l2, &l0, Some(mean_out));
    let empty: &[f32] = &[];
    let (in_lo, in_hi) = envelope(chs.first().copied().unwrap_or(empty), rate, n);
    let (out_lo, out_hi) = envelope(outs.first().copied().unwrap_or(empty), rate, n);
    View { l0, l2, s, in_lo, in_hi, out_lo, out_hi, mean, mad, mean_out, mad_out, match_db, reduction_db: reduction, peak_db, gain_max }
}

/// The longest lookahead (the artifact's 100 ms).
pub const MAX_LOOKAHEAD_MS: usize = 100;
/// The longest window (the artifact's 400 ms).
pub const MAX_WINDOW_MS: usize = 400;
/// How many milliseconds of gain are kept: the longest lookahead, the two the straight lines
/// read ahead and a margin, as a power of two.
const G_RING: usize = 128;
/// The bypass, makeup, lookahead and dry/wet glide (engine rule 6).
pub const RAMP_MS: f64 = 10.0;

/// Samples the live compressor is late by: the longest lookahead and the two milliseconds the
/// straight lines between milliseconds read ahead, plus one sample of margin for the bins'
/// rounding, whatever the lookahead is set to, so a new lookahead never moves the channel's
/// timing; none when it runs early (a group bus).
pub fn latency(rate: f64, early: bool) -> usize {
    if early {
        0
    } else {
        libm::ceil((MAX_LOOKAHEAD_MS + 2) as f64 * rate / 1000.0) as usize + 1
    }
}

/// The compressor and gate in a live chain. It reads each sample as it comes and plays each one
/// `latency()` samples later with the artifact's gain, read `lookahead` milliseconds ahead of
/// it; bypassed, it keeps reading and plays the input as it came, just as late, so switching
/// never moves the timing. Bypass, makeup, lookahead and dry/wet glide over 10 ms; held at
/// their settings, it plays exactly what the artifact's render does.
pub struct Loom {
    p: Params,
    k: f64,
    early: bool,
    delay: usize,
    kf: (Coeffs, Coeffs),
    /// Per channel: the shelf, then the high-pass.
    st: [(State, State); 2],
    /// Samples read since the last reset.
    n_in: u64,
    /// The millisecond being filled, and what it holds so far: channel 1's sum, channel 2's
    /// powers in order (added after channel 1's, as the artifact sums them), the count, the peak.
    bin: u64,
    e0: f64,
    e1: Vec<f64>,
    e1_len: usize,
    cnt: f64,
    pk: f64,
    nch: usize,
    /// The window: the last `w` milliseconds' energies and counts (room for the longest window
    /// is made once), and their running sums.
    ring_e: Vec<f64>,
    ring_c: Vec<f64>,
    w: usize,
    closed: u64,
    s: f64,
    c: f64,
    sm: Smooth,
    /// Each measured millisecond's gain in dB (the artifact's G), the last `G_RING` of them.
    gr: [f32; G_RING],
    /// The last millisecond measured, or −1.
    g_hi: i64,
    /// Gains read before they were measured: always 0 (the latency covers them).
    pub missed: u64,
    /// The gain is read `la` milliseconds ahead (−2 early: two behind). A new lookahead glides
    /// there from `from_la` over `gl_left` more samples; one asked for meanwhile (`want_la`)
    /// starts when that glide ends, so every glide runs whole.
    la: i64,
    from_la: i64,
    want_la: i64,
    gl_left: usize,
    /// Dry/wet: the setting, and where its ramp is now.
    mix: f64,
    mix_now: f64,
    mix_step: f64,
    mix_left: usize,
    /// The output millisecond `cj` and the next one: their gains as amplitudes (`wb` at the
    /// lookahead, `wa` at the one it glides from) and the artifact's lin values for them (`lb`).
    cj: i64,
    c_ok: bool,
    wb: [f64; 2],
    wa: [f64; 2],
    lb: [f32; 2],
    dl: [Vec<f32>; 2],
    dl_at: usize,
    ramp: usize,
    mk: f64,
    mk_now: f64,
    mk_step: f64,
    mk_left: usize,
    wet_now: f64,
    wet_step: f64,
    wet_left: usize,
    bypass: bool,
    /// The last input level read and the last gain change in dB, for the strip and window.
    pub last_in: f64,
    pub last_gain: f64,
}

impl Loom {
    pub fn new(rate: f64, p: Params, early: bool, bypass: bool) -> Loom {
        let delay = latency(rate, early);
        let k = rate / 1000.0;
        let mk = libm::pow(10.0, p.makeup_db / 20.0);
        let la = if early { -2 } else { p.lookahead_ms.min(MAX_LOOKAHEAD_MS) as i64 };
        let mut x = Loom {
            p,
            k,
            early,
            delay,
            kf: k_filters(rate),
            st: [(State::default(), State::default()); 2],
            n_in: 0,
            bin: 0,
            e0: 0.0,
            e1: vec![0.0; libm::ceil(k) as usize + 2],
            e1_len: 0,
            cnt: 0.0,
            pk: 0.0,
            nch: 1,
            ring_e: vec![0.0; MAX_WINDOW_MS],
            ring_c: vec![0.0; MAX_WINDOW_MS],
            w: p.window_ms.clamp(1, MAX_WINDOW_MS),
            closed: 0,
            s: 0.0,
            c: 0.0,
            sm: Smooth::new(&p),
            gr: [0.0; G_RING],
            g_hi: -1,
            missed: 0,
            la,
            from_la: la,
            want_la: la,
            gl_left: 0,
            mix: p.mix,
            mix_now: p.mix,
            mix_step: 0.0,
            mix_left: 0,
            cj: -1,
            c_ok: false,
            wb: [1.0; 2],
            wa: [1.0; 2],
            lb: [1.0; 2],
            dl: [vec![0.0; delay.max(1)], vec![0.0; delay.max(1)]],
            dl_at: 0,
            ramp: (libm::round(RAMP_MS / 1000.0 * rate) as usize).max(1),
            mk,
            mk_now: mk,
            mk_step: 0.0,
            mk_left: 0,
            wet_now: if bypass { 0.0 } else { 1.0 },
            wet_step: 0.0,
            wet_left: 0,
            bypass,
            last_in: -120.0,
            last_gain: 0.0,
        };
        x.reset();
        x
    }

    pub fn latency(&self) -> usize {
        self.delay
    }

    /// The length of the bypass glide in samples, for whatever follows it (the chain's auto-gain).
    pub fn ramp(&self) -> usize {
        self.ramp
    }

    /// Whether these settings can be taken in place: the same mode (a group bus runs it early).
    /// Every setting can; only the mode changes the lateness.
    pub fn fits(&self, _p: &Params, early: bool) -> bool {
        self.early == early
    }

    /// New settings in place (`fits` must hold). A new detector or window starts its measure
    /// afresh where it is; a new lookahead or dry/wet glides over 10 ms; everything else carries
    /// on, the gain gliding through its smoothing. Nothing is allocated.
    pub fn set(&mut self, p: Params, bypass: bool) {
        let fresh = p.detector != self.p.detector || p.window_ms != self.p.window_ms;
        if !self.early {
            self.want_la = p.lookahead_ms.min(MAX_LOOKAHEAD_MS) as i64;
            if self.gl_left == 0 && self.want_la != self.la {
                self.glide_la();
            }
        }
        if p.mix != self.mix {
            self.mix = p.mix;
            self.mix_step = (p.mix - self.mix_now) / self.ramp as f64;
            self.mix_left = self.ramp;
            self.c_ok = false;
        }
        self.p = p;
        self.sm.set(&p);
        if fresh {
            self.w = p.window_ms.clamp(1, MAX_WINDOW_MS);
            for v in self.ring_e.iter_mut() {
                *v = 0.0;
            }
            for v in self.ring_c.iter_mut() {
                *v = 0.0;
            }
            self.st = [(State::default(), State::default()); 2];
            self.closed = 0;
            self.s = 0.0;
            self.c = 0.0;
            self.e0 = 0.0;
            self.e1_len = 0;
            self.cnt = 0.0;
            self.pk = 0.0;
        }
        let mk = libm::pow(10.0, p.makeup_db / 20.0);
        if mk != self.mk {
            self.mk = mk;
            self.mk_step = (mk - self.mk_now) / self.ramp as f64;
            self.mk_left = self.ramp;
        }
        if bypass != self.bypass {
            self.bypass = bypass;
            let to = if bypass { 0.0 } else { 1.0 };
            self.wet_step = (to - self.wet_now) / self.ramp as f64;
            self.wet_left = self.ramp;
        }
    }

    /// Start gliding from the lookahead heard now to the one asked for.
    fn glide_la(&mut self) {
        self.from_la = self.la;
        self.la = self.want_la;
        self.gl_left = self.ramp;
        self.c_ok = false;
    }

    /// Back to silence, as at the start of a render or after a jump.
    pub fn reset(&mut self) {
        self.st = [(State::default(), State::default()); 2];
        self.n_in = 0;
        self.bin = 0;
        self.e0 = 0.0;
        self.e1_len = 0;
        self.cnt = 0.0;
        self.pk = 0.0;
        for v in self.ring_e.iter_mut() {
            *v = 0.0;
        }
        for v in self.ring_c.iter_mut() {
            *v = 0.0;
        }
        self.closed = 0;
        self.s = 0.0;
        self.c = 0.0;
        self.sm.sc = 0.0;
        self.sm.sg = 0.0;
        self.gr = [0.0; G_RING];
        self.g_hi = -1;
        self.la = self.want_la;
        self.from_la = self.la;
        self.gl_left = 0;
        self.mix_now = self.mix;
        self.mix_left = 0;
        self.cj = -1;
        self.c_ok = false;
        for d in self.dl.iter_mut() {
            for v in d.iter_mut() {
                *v = 0.0;
            }
        }
        self.dl_at = 0;
        self.mk_now = self.mk;
        self.mk_left = 0;
        self.wet_now = if self.bypass { 0.0 } else { 1.0 };
        self.wet_left = 0;
        self.last_in = -120.0;
        self.last_gain = 0.0;
    }

    /// Read one input sample into the detector; a millisecond that ends here is measured.
    #[inline]
    fn feed(&mut self, xl: f32, xr: Option<f32>) {
        match self.p.detector {
            Detector::Loudness => {
                let a = self.st[0].0.step(&self.kf.1, xl as f64) as f32;
                let y = self.st[0].1.step(&self.kf.0, a as f64) as f32;
                self.e0 += y as f64 * y as f64;
                if let Some(r) = xr {
                    let a = self.st[1].0.step(&self.kf.1, r as f64) as f32;
                    let y = self.st[1].1.step(&self.kf.0, a as f64) as f32;
                    self.push1(y as f64 * y as f64);
                }
            }
            Detector::Rms => {
                self.e0 += xl as f64 * xl as f64;
                if let Some(r) = xr {
                    self.push1(r as f64 * r as f64);
                }
            }
            Detector::Peak => {
                let a = xl as f64;
                let a = if a < 0.0 { -a } else { a };
                if a > self.pk {
                    self.pk = a;
                }
                if let Some(r) = xr {
                    let b = r as f64;
                    let b = if b < 0.0 { -b } else { b };
                    if b > self.pk {
                        self.pk = b;
                    }
                }
            }
        }
        self.cnt += 1.0;
        self.n_in += 1;
        if bin_of(self.n_in, self.k) != self.bin {
            self.close();
        }
    }

    #[inline]
    fn push1(&mut self, v: f64) {
        if self.e1_len < self.e1.len() {
            self.e1[self.e1_len] = v;
            self.e1_len += 1;
        }
    }

    /// The millisecond just filled: its level over the window and the gain.
    fn close(&mut self) {
        let w = self.w;
        let slot = (self.closed % w as u64) as usize;
        let level = if self.p.detector == Detector::Peak {
            self.ring_e[slot] = self.pk;
            self.ring_c[slot] = self.cnt;
            let mut m = 0.0;
            for v in self.ring_e[..w].iter() {
                if *v > m {
                    m = *v;
                }
            }
            level_of(m, 1.0, Detector::Peak, self.nch)
        } else {
            let mut e = self.e0;
            for v in self.e1[..self.e1_len].iter() {
                e += *v;
            }
            let (old_e, old_c) = (self.ring_e[slot], self.ring_c[slot]);
            self.s += e;
            self.c += self.cnt;
            if self.closed >= w as u64 {
                self.s -= old_e;
                self.c -= old_c;
            }
            self.ring_e[slot] = e;
            self.ring_c[slot] = self.cnt;
            level_of(self.s, self.c, self.p.detector, self.nch)
        };
        self.closed += 1;
        let g = self.sm.step(level, &self.p);
        self.last_in = level as f64;
        self.last_gain = g as f64;
        self.gr[(self.bin as usize) % G_RING] = g;
        self.g_hi = self.bin as i64;
        self.bin += 1;
        self.e0 = 0.0;
        self.e1_len = 0;
        self.cnt = 0.0;
        self.pk = 0.0;
    }

    /// Millisecond `m`'s gain as an amplitude; before the start, 0 dB.
    #[inline]
    fn amp(&mut self, m: i64) -> f64 {
        if m < 0 {
            return 1.0;
        }
        let m = if m > self.g_hi || self.g_hi - m >= G_RING as i64 {
            self.missed += 1;
            self.g_hi
        } else {
            m
        };
        if m < 0 {
            1.0
        } else {
            libm::pow(10.0, self.gr[(m as usize) % G_RING] as f64 / 20.0)
        }
    }

    /// The gains for output millisecond `j` and the next: the artifact's lin values, and while
    /// the lookahead glides, the amplitudes at both ends.
    fn fill(&mut self, j: i64) {
        if self.c_ok && j == self.cj + 1 && self.gl_left == 0 && self.mix_left == 0 {
            // Steady: the next millisecond's start is this one's end.
            self.wb[0] = self.wb[1];
            self.lb[0] = self.lb[1];
            self.wb[1] = self.amp(j + 1 + self.la);
            self.lb[1] = ((1.0 - self.mix) + self.mix * self.wb[1]) as f32;
        } else {
            for q in 0..2 {
                self.wb[q] = self.amp(j + q as i64 + self.la);
                self.lb[q] = ((1.0 - self.mix) + self.mix * self.wb[q]) as f32;
                self.wa[q] = if self.gl_left > 0 { self.amp(j + q as i64 + self.from_la) } else { self.wb[q] };
            }
        }
        self.cj = j;
        self.c_ok = true;
    }

    /// The gain at fraction `f` of the output millisecond while the lookahead or dry/wet glides,
    /// moving both glides on by a sample.
    #[inline]
    fn gliding(&mut self, f: f64) -> f64 {
        let to = self.wb[0] * (1.0 - f) + self.wb[1] * f;
        let a = if self.gl_left > 0 {
            let from = self.wa[0] * (1.0 - f) + self.wa[1] * f;
            let w = 1.0 - self.gl_left as f64 / self.ramp as f64;
            from + w * (to - from)
        } else {
            to
        };
        let g = (1.0 - self.mix_now) + self.mix_now * a;
        if self.mix_left > 0 {
            self.mix_left -= 1;
            self.mix_now = if self.mix_left == 0 { self.mix } else { self.mix_now + self.mix_step };
        }
        if self.gl_left > 0 {
            self.gl_left -= 1;
            if self.gl_left == 0 && self.want_la != self.la {
                self.glide_la();
            }
        }
        if self.mix_left == 0 && self.gl_left == 0 {
            // Held from here: the next sample reads the artifact's lin values afresh.
            self.c_ok = false;
        }
        g
    }

    /// Run in place over a mono buffer, or a left and right pair.
    pub fn process(&mut self, l: &mut [f32], r: Option<&mut [f32]>) {
        let mut r = r;
        self.nch = if r.is_some() { 2 } else { 1 };
        let d = self.delay;
        for i in 0..l.len() {
            let xl = l[i];
            let xr = r.as_deref().map(|x| x[i]);
            self.feed(xl, xr);
            // The sample `delay` behind: out of the delay line, in goes the new one.
            let (yl, yr) = if d == 0 {
                (xl, xr.unwrap_or(0.0))
            } else {
                let a = self.dl[0][self.dl_at];
                self.dl[0][self.dl_at] = xl;
                let b = self.dl[1][self.dl_at];
                // Mono, the right line carries the left, so a channel that turns stereo while
                // playing has its right side from the first sample, not after a silence.
                self.dl[1][self.dl_at] = xr.unwrap_or(xl);
                self.dl_at = if self.dl_at + 1 == d { 0 } else { self.dl_at + 1 };
                (a, b)
            };
            let o = self.n_in - 1;
            let (mut ol, mut or) = (yl, yr);
            if o >= d as u64 {
                let o = o - d as u64;
                // The artifact's straight line between milliseconds.
                let t = o as f64 / self.k;
                let j = t as u64;
                let f = t - j as f64;
                if j as i64 != self.cj || !self.c_ok {
                    self.fill(j as i64);
                }
                let g = if self.gl_left == 0 && self.mix_left == 0 { self.lb[0] as f64 * (1.0 - f) + self.lb[1] as f64 * f } else { self.gliding(f) };
                ol = (yl as f64 * g) as f32;
                or = (yr as f64 * g) as f32;
                if self.mk_left > 0 || self.mk_now != 1.0 {
                    if self.mk_left > 0 {
                        self.mk_left -= 1;
                        self.mk_now = if self.mk_left == 0 { self.mk } else { self.mk_now + self.mk_step };
                    }
                    ol = (ol as f64 * self.mk_now) as f32;
                    or = (or as f64 * self.mk_now) as f32;
                }
            }
            if self.wet_left > 0 || self.wet_now != 1.0 {
                if self.wet_left > 0 {
                    self.wet_left -= 1;
                    self.wet_now = if self.wet_left == 0 { if self.bypass { 0.0 } else { 1.0 } } else { self.wet_now + self.wet_step };
                }
                if self.wet_now == 0.0 {
                    ol = yl;
                    or = yr;
                } else {
                    let w = self.wet_now;
                    ol = (yl as f64 + w * (ol as f64 - yl as f64)) as f32;
                    or = (yr as f64 + w * (or as f64 - yr as f64)) as f32;
                }
            }
            l[i] = ol;
            if let Some(rr) = r.as_deref_mut() {
                rr[i] = or;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec::Vec as V;

    /// A test voice: tones that rise and fall in level, with a quiet stretch, left and right a
    /// little different.
    fn voice(rate: f64, secs: f64, stereo: bool) -> V<V<f32>> {
        let n = (secs * rate) as usize;
        let mut chs = V::new();
        for c in 0..(if stereo { 2 } else { 1 }) {
            let mut x = V::with_capacity(n);
            let mut seed = 12_345u32 + c as u32;
            for i in 0..n {
                let t = i as f64 / rate;
                // Loud, then quiet, then loud again, then near silence: the gate's turn.
                let env = if t < 0.4 { 0.5 } else if t < 0.7 { 0.05 } else if t < 1.1 { 0.35 + 0.3 * libm::sin(t * 9.0) } else { 0.0008 };
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let noise = (seed >> 8) as f64 / (1u32 << 24) as f64 - 0.5;
                let v = env * (0.7 * libm::sin(2.0 * core::f64::consts::PI * (220.0 + 30.0 * c as f64) * t) + 0.2 * libm::sin(2.0 * core::f64::consts::PI * 1_330.0 * t) + 0.1 * noise);
                x.push(v as f32);
            }
            chs.push(x);
        }
        chs
    }

    fn offline(chs: &[V<f32>], rate: f64, p: &Params) -> V<V<f32>> {
        let refs: V<&[f32]> = chs.iter().map(|x| x.as_slice()).collect();
        let (e, c) = energy(&refs, rate, p.detector);
        let l0 = levels(&e, &c, p.window_ms, p.detector, refs.len());
        let g = gains(&l0, p);
        let lin = lins(&g, p);
        apply(&refs, rate, &lin)
    }

    /// The live compressor over `chs` in blocks of `block`, fed `latency` zeros after the end so
    /// every sample comes out; its output from `latency` on.
    fn live(chs: &[V<f32>], rate: f64, p: &Params, block: usize) -> (V<V<f32>>, u64) {
        let mut x = Loom::new(rate, *p, false, false);
        let d = x.latency();
        let n = chs[0].len();
        let mut l: V<f32> = chs[0].clone();
        l.resize(n + d, 0.0);
        let mut r: Option<V<f32>> = chs.get(1).map(|v| {
            let mut v = v.clone();
            v.resize(n + d, 0.0);
            v
        });
        let mut a = 0;
        while a < n + d {
            let b = (a + block).min(n + d);
            x.process(&mut l[a..b], r.as_mut().map(|v| &mut v[a..b]));
            a = b;
        }
        let mut out = V::new();
        out.push(l[d..].to_vec());
        if let Some(r) = r {
            out.push(r[d..].to_vec());
        }
        (out, x.missed)
    }

    #[test]
    fn the_static_curves_are_the_artifacts() {
        let p = Params::DEFAULT;
        // Below the knee nothing; across it a power curve; above it the ratio's slope.
        assert_eq!(comp_curve(-40.0, &p), 0.0);
        assert!((comp_curve(-24.0, &p) - (-2.0 / 3.0) * 8.0 / 2.0 * 0.25).abs() < 1e-12);
        assert!((comp_curve(-10.0, &p) - (-2.0 / 3.0) * (4.0 + 10.0)).abs() < 1e-12);
        // The gate: full range below its knee, none above, smoothstep between.
        assert!((gate_curve(-60.0, &p) + 30.0).abs() < 1e-12);
        assert_eq!(gate_curve(-40.0, &p), 0.0);
        assert!((gate_curve(-50.0, &p) + 15.0).abs() < 1e-12);
        // A hard knee (0 LU) is the plain ratio above the threshold.
        let hard = Params { knee: 0.0, ..p };
        assert!((comp_curve(-12.0, &hard) - (-2.0 / 3.0) * 12.0).abs() < 1e-4);
    }

    #[test]
    fn the_live_path_plays_the_offline_render_sample_for_sample() {
        for &rate in &[48_000.0, 44_100.0] {
            for &(la, w, det) in &[(20usize, 200usize, Detector::Loudness), (0, 50, Detector::Loudness), (100, 400, Detector::Loudness), (7, 10, Detector::Rms), (3, 1, Detector::Peak)] {
                for &stereo in &[false, true] {
                    let p = Params { lookahead_ms: la, window_ms: w, detector: det, attack_ms: 5.0, release_ms: 120.0, threshold: -30.0, ratio: 4.0, mix: 0.8, ..Params::DEFAULT };
                    let chs = voice(rate, 1.6, stereo);
                    let want = offline(&chs, rate, &p);
                    // The offline render holds the last gain at the end; live hears the silence
                    // after it, so the last lookahead and two milliseconds are left out.
                    let tail = ((la + 3) as f64 * rate / 1000.0) as usize;
                    for &block in &[1usize, 128, 1_000] {
                        let (got, missed) = live(&chs, rate, &p, block);
                        assert_eq!(missed, 0, "a gain was read before it was known");
                        for c in 0..chs.len() {
                            let n = chs[c].len() - tail;
                            for i in 0..n {
                                assert_eq!(got[c][i].to_bits(), want[c][i].to_bits(), "rate {rate} la {la} w {w} {det:?} stereo {stereo} block {block} ch {c} sample {i}");
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_steady_tone_settles_where_the_curves_say() {
        let rate = 48_000.0;
        // A 1 kHz sine at 0.1 reads about −23 LUFS: inside the default knee.
        let n = (3.0 * rate) as usize;
        let tone: V<f32> = (0..n).map(|i| (0.1 * libm::sin(2.0 * core::f64::consts::PI * 1_000.0 * i as f64 / rate)) as f32).collect();
        let mut x = Loom::new(rate, Params::DEFAULT, false, false);
        let mut b = tone.clone();
        x.process(&mut b, None);
        let want = comp_curve(x.last_in, &Params::DEFAULT) + gate_curve(x.last_in, &Params::DEFAULT);
        assert!((x.last_in + 23.0).abs() < 0.1, "reads {}", x.last_in);
        assert!((x.last_gain - want).abs() < 1e-3, "gain {} want {want}", x.last_gain);
        // A quiet tone well under the gate is held down by its range.
        let quiet: V<f32> = tone.iter().map(|v| v * 0.001).collect();
        let mut x = Loom::new(rate, Params::DEFAULT, false, false);
        let mut b = quiet.clone();
        x.process(&mut b, None);
        // The gate closes at its release (300 ms): after 3 s it is within 0.01 dB of its range.
        assert!((x.last_gain + 30.0).abs() < 1e-2, "gated {}", x.last_gain);
    }

    #[test]
    fn its_lateness_is_the_longest_lookahead_and_two_milliseconds_and_none_early() {
        assert_eq!(latency(48_000.0, false), 102 * 48 + 1);
        assert_eq!(latency(44_100.0, false), 4_499 + 1);
        assert_eq!(latency(48_000.0, true), 0);
        // Whatever the lookahead, the same lateness.
        for la in [0usize, 20, 100] {
            assert_eq!(Loom::new(48_000.0, Params { lookahead_ms: la, ..Params::DEFAULT }, false, false).latency(), 4_897);
        }
    }

    /// The output of a live compressor over `chs` that takes `p2` at sample `at` (counted in its
    /// output, which is `latency` late), fed in blocks of 128.
    fn switched(chs: &[V<f32>], rate: f64, p1: &Params, p2: &Params, at: usize) -> (V<V<f32>>, u64) {
        let mut x = Loom::new(rate, *p1, false, false);
        let d = x.latency();
        let n = chs[0].len();
        let mut bufs: V<V<f32>> = chs
            .iter()
            .map(|c| {
                let mut v = c.clone();
                v.resize(n + d, 0.0);
                v
            })
            .collect();
        let cut = at + d;
        let mut a = 0;
        while a < n + d {
            let b = if a < cut { (a + 128).min(cut) } else { (a + 128).min(n + d) };
            if a == cut {
                x.set(*p2, false);
                assert_eq!(x.latency(), d, "a new setting never moves the timing");
            }
            let (l, r) = bufs.split_at_mut(1);
            x.process(&mut l[0][a..b], r.first_mut().map(|v| &mut v[a..b]));
            a = b;
        }
        (bufs.iter().map(|v| v[d..].to_vec()).collect(), x.missed)
    }

    #[test]
    fn a_new_lookahead_or_dry_wet_glides_then_plays_the_artifacts_render_exactly() {
        for &rate in &[48_000.0, 44_100.0] {
            let chs = voice(rate, 1.6, true);
            let p1 = Params { lookahead_ms: 10, threshold: -36.0, ratio: 8.0, attack_ms: 2.0, release_ms: 60.0, mix: 0.9, ..Params::DEFAULT };
            for p2 in [Params { lookahead_ms: 100, ..p1 }, Params { mix: 0.2, ..p1 }, Params { lookahead_ms: 0, mix: 0.5, ..p1 }] {
                let a = offline(&chs, rate, &p1);
                let b = offline(&chs, rate, &p2);
                let tail = ((p1.lookahead_ms.max(p2.lookahead_ms) + 3) as f64 * rate / 1000.0) as usize;
                let n = chs[0].len() - tail;
                // Switch where the two renders differ most, so a jump would show.
                let lo = (0.2 * rate) as usize;
                let at = (lo..n - (0.1 * rate) as usize).max_by(|&i, &j| (a[0][i] - b[0][i]).abs().total_cmp(&(a[0][j] - b[0][j]).abs())).unwrap();
                let (got, missed) = switched(&chs, rate, &p1, &p2, at);
                assert_eq!(missed, 0);
                let ramp = libm::round(RAMP_MS / 1000.0 * rate) as usize;
                // A millisecond after the glide (the straight line it ends on), the artifact's
                // render at the new settings, bit for bit; before the switch, at the old ones.
                let k = libm::ceil(rate / 1000.0) as usize;
                for c in 0..2 {
                    for i in 0..at {
                        assert_eq!(got[c][i].to_bits(), a[c][i].to_bits(), "{rate} {p2:?} ch {c} sample {i} before");
                    }
                    for i in at + ramp + k..n {
                        assert_eq!(got[c][i].to_bits(), b[c][i].to_bits(), "{rate} {p2:?} ch {c} sample {i} after");
                    }
                }
                // Through the glide no step is bigger than either render's own steps there, plus
                // the glide's share of the gap between them: a hard switch would jump the gap.
                let step = |v: &[f32], i: usize| (v[i + 1] - v[i]).abs();
                let span = at - 2..at + ramp + k;
                let own = span.clone().map(|i| step(&a[0], i).max(step(&b[0], i))).fold(0.0f32, f32::max);
                let gap = span.clone().map(|i| (a[0][i] - b[0][i]).abs()).fold(0.0f32, f32::max);
                let bound = own + 2.0 * gap / ramp as f32 + 1e-6;
                let worst = span.clone().map(|i| step(&got[0], i)).fold(0.0f32, f32::max);
                assert!(worst <= bound, "{rate} {p2:?}: a step of {worst} through the glide, bound {bound}");
                assert!((a[0][at] - b[0][at]).abs() > bound, "{rate} {p2:?}: the switch must be one a hard cut would hear ({} vs {bound})", (a[0][at] - b[0][at]).abs());
            }
        }
    }

    #[test]
    fn lookaheads_asked_for_mid_glide_follow_one_whole_glide_after_another() {
        let rate = 48_000.0;
        let chs = voice(rate, 1.2, false);
        let p = Params { threshold: -36.0, ratio: 8.0, attack_ms: 2.0, release_ms: 60.0, ..Params::DEFAULT };
        let mut x = Loom::new(rate, p, false, false);
        let d = x.latency();
        let mut l = chs[0].clone();
        // A drag: a new lookahead every 64 samples, 20 → 100 ms and back to 40.
        let mut la = 20usize;
        let mut prev = 0.0f32;
        let mut worst = 0.0f32;
        for (b, blk) in l.chunks_mut(64).enumerate() {
            if b > 120 && b < 300 {
                la = if b < 200 { (la + 1).min(100) } else { la.saturating_sub(1).max(40) };
                x.set(Params { lookahead_ms: la, ..p }, false);
            }
            x.process(blk, None);
            for v in blk.iter() {
                worst = worst.max((v - prev).abs());
                prev = *v;
            }
        }
        assert_eq!(x.missed, 0);
        assert_eq!(x.latency(), d);
        // No step bigger than the input's own.
        let own = chs[0].windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
        assert!(worst <= own * 1.01, "step {worst}, input's {own}");
        // Once it has caught up, it plays the render at the last lookahead exactly.
        let want = offline(&chs, rate, &Params { lookahead_ms: la, ..p });
        let from = 300 * 64 + 2 * 480 + 48;
        for i in from..l.len() - (la + 3) * 48 {
            assert_eq!(l[i].to_bits(), if i >= d { want[0][i - d].to_bits() } else { 0 }, "sample {i}");
        }
    }

    #[test]
    fn early_it_is_on_time_and_two_milliseconds_behind() {
        let rate = 48_000.0;
        let chs = voice(rate, 1.2, true);
        let p = Params { lookahead_ms: 0, ..Params::DEFAULT };
        // The offline render with every gain read two milliseconds earlier (0 dB before the start).
        let refs: V<&[f32]> = chs.iter().map(|x| x.as_slice()).collect();
        let (e, c) = energy(&refs, rate, p.detector);
        let g = gains(&levels(&e, &c, p.window_ms, p.detector, 2), &p);
        let n = g.len();
        let lin: V<f32> = (0..=n).map(|i| if i < 2 { 1.0 } else { lin_of(g[(i - 2).min(n - 1)], p.mix) }).collect();
        let want = apply(&refs, rate, &lin);
        let mut x = Loom::new(rate, p, true, false);
        assert_eq!(x.latency(), 0);
        let (mut l, mut r) = (chs[0].clone(), chs[1].clone());
        for a in (0..l.len()).step_by(128) {
            let b = (a + 128).min(l.len());
            x.process(&mut l[a..b], Some(&mut r[a..b]));
        }
        assert_eq!(x.missed, 0);
        for i in 0..l.len() {
            assert_eq!(l[i].to_bits(), want[0][i].to_bits(), "sample {i}");
            assert_eq!(r[i].to_bits(), want[1][i].to_bits(), "sample {i}");
        }
    }

    #[test]
    fn bypassed_it_plays_the_input_as_late_and_switching_glides() {
        let rate = 48_000.0;
        let chs = voice(rate, 0.8, false);
        let p = Params { threshold: -40.0, ratio: 10.0, ..Params::DEFAULT };
        let mut x = Loom::new(rate, p, false, true);
        let d = x.latency();
        let mut b = chs[0].clone();
        x.process(&mut b, None);
        for i in d..b.len() {
            assert_eq!(b[i].to_bits(), chs[0][i - d].to_bits(), "sample {i}");
        }
        // Switching on mid-stream glides over 10 ms: no step bigger than the signal's own.
        let mut x = Loom::new(rate, p, false, true);
        let mut b = chs[0].clone();
        let half = b.len() / 2;
        x.process(&mut b[..half], None);
        x.set(p, false);
        x.process(&mut b[half..], None);
        let biggest = |v: &[f32]| v.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
        assert!(biggest(&b[half - 10..half + 600]) <= biggest(&chs[0][half - d - 10..half - d + 600]) * 1.05 + 1e-4);
    }

    #[test]
    fn a_channel_that_turns_stereo_while_playing_has_its_right_side_at_once() {
        let rate = 48_000.0;
        let chs = voice(rate, 0.6, true);
        let p = Params { mix: 0.0, ..Params::DEFAULT };
        let mut x = Loom::new(rate, p, false, false);
        let d = x.latency();
        let mut l = chs[0].clone();
        let mut r = chs[0].clone();
        let half = 14_336;
        x.process(&mut l[..half], None);
        x.process(&mut l[half..], Some(&mut r[half..]));
        // Dry, it plays the input late: the right side carries the left until the stereo input
        // comes through, never silence.
        for i in half..l.len() {
            assert_eq!(r[i].to_bits(), chs[0][i - d].to_bits(), "sample {i}");
        }
    }

    #[test]
    fn the_same_input_gives_the_same_output_and_settings_carry_on() {
        let rate = 44_100.0;
        let chs = voice(rate, 1.0, true);
        let p = Params::DEFAULT;
        let (a, _) = live(&chs, rate, &p, 128);
        let (b, _) = live(&chs, rate, &p, 128);
        assert_eq!(a, b);
        // A new threshold mid-play keeps the timing and the measure.
        let mut x = Loom::new(rate, p, false, false);
        assert!(x.fits(&Params { threshold: -10.0, ..p }, false));
        assert!(x.fits(&Params { lookahead_ms: 30, mix: 0.5, ..p }, false));
        assert!(!x.fits(&p, true));
        let mut l = chs[0].clone();
        x.process(&mut l[..1_000], None);
        x.set(Params { threshold: -10.0, ..p }, false);
        x.process(&mut l[1_000..2_000], None);
        assert_eq!(x.missed, 0);
    }

    #[test]
    fn the_view_reports_the_artifacts_figures() {
        let rate = 48_000.0;
        let chs = voice(rate, 1.4, true);
        let refs: V<&[f32]> = chs.iter().map(|x| x.as_slice()).collect();
        let p = Params::DEFAULT;
        let (e, c) = energy(&refs, rate, p.detector);
        // The gate is left open here: it would push the quiet end further down.
        let p = Params { gate_range: 0.0, ..p };
        let v = view(&refs, rate, &p, &e, &c, true, 24.0);
        assert_eq!(v.l0.len(), bins(chs[0].len(), rate));
        assert_eq!(v.s.len(), v.l0.len() + 1);
        assert!(v.reduction_db < -3.0, "reduction {}", v.reduction_db);
        // Compression brings the levels closer together, and auto-gain brings the mean back up.
        assert!(v.mad_out < v.mad, "deviation {} → {}", v.mad, v.mad_out);
        assert!(v.match_db > 0.0);
        let manual = view(&refs, rate, &Params { makeup_db: 3.0, ..p }, &e, &c, false, 24.0);
        assert_eq!(manual.match_db, 3.0);
        assert!(manual.in_hi.iter().zip(manual.in_lo.iter()).all(|(h, l)| h >= l));
    }
}
