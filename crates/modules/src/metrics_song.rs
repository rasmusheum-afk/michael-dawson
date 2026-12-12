//! Master Metrics after the owner's Master Metrics artifact (owner's notes, 2026-12-10: "All FX
//! should closely match their corresponding artifacts both in processing and interface";
//! `reference/demos/master-metrics.html`, its `METDSP.analyse`; docs/spec/modules/metering.md).
//! A read-only reading of the whole song, which the window turns into its table, tiles, stereo
//! panel, frequency stack and timeline for any scope:
//! - per 100 ms segment: the K-weighted power of left, right, mid and side; the plain power of
//!   left and right and their product; the K-weighted power of the vocal feed and of the rest,
//!   and of both between 1 and 4 kHz; the sample peak; the true peak (8× oversampled) and the
//!   overs above −1 dBTP that start in it;
//! - per band (Sub to Air, eight bands of Butterworth sections) and segment: its peak, its mean
//!   power and the stereo sums for its correlation;
//! - long spectrum frames (about 0.68 s, half overlapped, Hann): the energy per third octave of
//!   each frame, and the power per bin averaged over blocks of frames for the resonances;
//! - the clipped samples and the DC of each side.
//!
//! The artifact's steps and numbers, with its 32-bit stores between filter sections. Departures,
//! logged in docs/spec/gaps.md ("Master Metrics after the Metrics artifact, the measures"): the
//! artifact reads a loop that wraps; a song is read from silence and into silence (its filters
//! start at rest, nothing wraps, the spectrum frames run past its end into silence). Segment k
//! starts at round(k × 100 ms × rate), so joins touch exactly and the segments stay on the
//! clock at any rate; the last runs past the song and reads as if silence filled it. The
//! spectrum window is the power of two nearest the artifact's 32768 samples at 48 kHz rescaled to
//! the rate. A song whose frames would hold more than 256 frames' worth of bins keeps the mean of
//! each run of frames (a block) for the resonances. Without a vocal feed the vocal is the draft's
//! estimate (p. 77): the mid channel in the vocal range (300 Hz to 3.4 kHz, the artifact's
//! filters), the rest everything else. A low-pass at or above 49% of the rate passes the signal;
//! a band whose high-pass is there is silent. The spectrum, the bands' power and the 1–4 kHz
//! reading sum the channels' powers, as the artifact does, where the engine rules ask for a mono
//! sum (rule 7): a mono sum would hide what is out of phase.

// The artifact writes its Q as 0.7071, not as 1/√2.
#![allow(clippy::too_many_arguments, clippy::needless_range_loop, clippy::approx_constant)]

extern crate alloc;
use crate::maximizer_lufs::{kw_of, scan, tp_at, tp_tables, Kw, KwState, TpWork, TPT};
use crate::noise::{built, filled, Fft};
use alloc::vec::Vec;

/// The longest song Metrics reads, in seconds (version one's cap).
pub const MAX_SECONDS: f64 = 1800.0;
/// The eight bands' edges, Hz (the artifact's BANDS).
pub const BANDS: [f64; 9] = [20.0, 60.0, 150.0, 300.0, 600.0, 1200.0, 2500.0, 6000.0, 20000.0];
pub const NBAND: usize = 8;
/// Third-octave bands of the tonal balance (the artifact's T3), 20 Hz to 20 kHz.
pub const T3: usize = 31;
/// Rows per segment, in this order: pKL, pKR, pKM, pKS, pUL, pUR, cLR, pV, pRest, pVb, pRb, spk,
/// tpSeg, ovr1 (the artifact's names).
pub const SEG_ROWS: usize = 14;
/// Rows per band, in this order: pk, pw, LL, RR, LR; each band's five rows follow the last's.
pub const BAND_ROWS: usize = 5;
/// The most spectrum cells kept for the resonances: 256 frames of the 48 kHz window.
pub const MAX_CELLS: usize = 256 * 16385;
/// The vocal range of the estimate, Hz: the telephone speech band.
pub const VOCAL_BAND: (f64, f64) = (300.0, 3400.0);
/// The second vocal reading's band, Hz (the artifact's 1 to 4 kHz).
pub const MID_BAND: (f64, f64) = (1000.0, 4000.0);
/// The artifact's skip level of the true-peak pass: in-between values are worked out only where
/// the samples around reach it.
const TP_SKIP: f64 = 0.03;

/// Centre of third-octave band `j`, Hz (the artifact's `t3f`).
pub fn t3f(j: usize) -> f64 {
    1000.0 * libm::pow(2.0, (j as f64 - 17.0) / 3.0)
}

/// How a song of `n` samples is cut up at `rate`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Dims {
    /// Samples in a segment (100 ms, to the nearest sample; segment k starts at
    /// round(k × rate / 10), so some are a sample longer at rates that are not a multiple of
    /// 10 Hz) and segments.
    pub seg: usize,
    pub nseg: usize,
    /// The spectrum window and its hop, in samples; frames; bins per frame (window / 2 + 1).
    pub sn: usize,
    pub hop: usize,
    pub nfr: usize,
    pub nb: usize,
    /// Frames per block of the resonances' spectrum, and blocks.
    pub group: usize,
    pub nblk: usize,
}

/// The spectrum window at a rate: the power of two nearest (in octaves) to 32768 samples at
/// 48 kHz rescaled.
pub fn spec_size(rate: f64) -> usize {
    let want = 32768.0 * rate / 48_000.0;
    let mut n = 1024usize;
    while (n as f64) * core::f64::consts::SQRT_2 < want && n < 1 << 20 {
        n <<= 1;
    }
    n
}

/// Where segment `k` starts, in samples: round(k × 100 ms × rate), so joins touch exactly.
pub fn seg_start(k: usize, rate: f64) -> usize {
    libm::round(k as f64 * rate / 10.0) as usize
}

pub fn dims(n: usize, rate: f64) -> Dims {
    let seg = (libm::round(rate / 10.0) as usize).max(1);
    // The fewest segments that cover the song.
    let mut nseg = (libm::ceil(n as f64 * 10.0 / rate) as usize).max(1);
    while nseg > 1 && seg_start(nseg - 1, rate) >= n {
        nseg -= 1;
    }
    while seg_start(nseg, rate) < n {
        nseg += 1;
    }
    let sn = spec_size(rate);
    let hop = sn / 2;
    let nfr = if n > sn { (n - sn).div_ceil(hop) + 1 } else { 1 };
    let nb = sn / 2 + 1;
    let group = nfr.div_ceil((MAX_CELLS / nb).max(1)).max(1);
    Dims { seg, nseg, sn, hop, nfr, nb, group, nblk: nfr.div_ceil(group) }
}

/// The reading of a song.
#[derive(Clone, Debug, PartialEq)]
pub struct Song {
    pub dims: Dims,
    /// SEG_ROWS rows of `nseg` (see SEG_ROWS).
    pub seg_rows: Vec<f64>,
    /// NBAND × BAND_ROWS rows of `nseg` (see BAND_ROWS).
    pub band_rows: Vec<f64>,
    /// `nfr` × T3 third-octave energies, frame-major.
    pub band_e: Vec<f32>,
    /// `nblk` × `nb` powers per bin, block-major: the mean of the block's frames.
    pub spec: Vec<f32>,
    /// Samples at or above 0.9999 on either side.
    pub clips: f64,
    /// The mean of each side.
    pub dc: [f64; 2],
    /// The vocal was the estimate (no feed).
    pub estimate: bool,
}

/// The artifact's `biquad` for a low- or high-pass (RBJ, Q 0.7071), or None at or above 49% of
/// the rate (it passes the signal).
fn pass(lp: bool, fc: f64, rate: f64) -> Option<[f64; 5]> {
    if fc >= 0.49 * rate {
        return None;
    }
    let w = 2.0 * core::f64::consts::PI * fc / rate;
    let (cw, sw) = (libm::cos(w), libm::sin(w));
    let al = sw / (2.0 * 0.7071);
    let (b0, b1) = if lp { ((1.0 - cw) / 2.0, 1.0 - cw) } else { ((1.0 + cw) / 2.0, -(1.0 + cw)) };
    let a0 = 1.0 + al;
    Some([b0 / a0, b1 / a0, b0 / a0, -2.0 * cw / a0, (1.0 - al) / a0])
}

/// Sections run in order, each from rest, each output stored as 32 bits (the artifact's
/// `runCirc` over a Float32Array, without its wrap). A chain whose high-pass is above the rate's
/// reach is silent: nothing of the signal is in its band.
#[derive(Clone, Copy)]
struct Chain {
    c: [[f64; 5]; 4],
    s: [[f64; 4]; 4],
    len: usize,
    silent: bool,
}

impl Chain {
    /// High-passes at `hp` and low-passes at `lp`, Hz, in that order; a low-pass above the rate's
    /// reach passes, a high-pass there silences the chain.
    fn new(hp: &[f64], lp: &[f64], rate: f64) -> Chain {
        let mut ch = Chain { c: [[0.0; 5]; 4], s: [[0.0; 4]; 4], len: 0, silent: false };
        for (&f, low) in hp.iter().map(|f| (f, false)).chain(lp.iter().map(|f| (f, true))) {
            match pass(low, f, rate) {
                Some(c) => {
                    ch.c[ch.len] = c;
                    ch.len += 1;
                }
                None => ch.silent |= !low,
            }
        }
        ch
    }

    #[inline]
    fn step(&mut self, x: f32) -> f32 {
        if self.silent {
            return 0.0;
        }
        let mut v = x;
        for k in 0..self.len {
            let (c, s) = (&self.c[k], &mut self.s[k]);
            let xi = v as f64;
            let y = c[0] * xi + c[1] * s[0] + c[2] * s[1] - c[3] * s[2] - c[4] * s[3];
            s[1] = s[0];
            s[0] = xi;
            s[3] = s[2];
            s[2] = y;
            v = y as f32;
        }
        v
    }
}

/// The band's sections (the artifact's): Sub a high-pass at 20 Hz; the others two high-passes at
/// their lower edge; all but Air two low-passes at their upper edge.
fn band_chain(b: usize, rate: f64) -> Chain {
    let hp: &[f64] = if b == 0 { &[20.0] } else { &[BANDS[b], BANDS[b]] };
    let lp: &[f64] = if b < NBAND - 1 { &[BANDS[b + 1], BANDS[b + 1]] } else { &[] };
    Chain::new(hp, lp, rate)
}

fn band_of(edges: (f64, f64), rate: f64) -> Chain {
    Chain::new(&[edges.0], &[edges.1], rate)
}

/// The vocal and the rest, sample by sample (the artifact's pV, pRest, pVb and pRb sums): the
/// K-weighted power of the feed and of the mix less it, and both between 1 and 4 kHz unweighted.
/// One reading for `analyse` and `vocal_rows`, so the two give the same numbers.
struct Vocal {
    kvl: KwState,
    kvr: KwState,
    bvl: Chain,
    bvr: Chain,
    brl: Chain,
    brr: Chain,
    /// The estimate: the same feed on both sides, filtered once.
    same: bool,
}

impl Vocal {
    fn new(rate: f64, same: bool) -> Vocal {
        Vocal { kvl: KwState::default(), kvr: KwState::default(), bvl: band_of(MID_BAND, rate), bvr: band_of(MID_BAND, rate), brl: band_of(MID_BAND, rate), brr: band_of(MID_BAND, rate), same }
    }

    /// One sample: `x` and `y` are the mix's K-weighted sides, `xl` and `xr` its samples, `fvl`
    /// and `fvr` the feed's. Adds to `acc` = [vocal, rest, vocal 1–4 kHz, rest 1–4 kHz].
    #[inline]
    fn step(&mut self, kw: &Kw, x: f64, y: f64, xl: f32, xr: f32, fvl: f32, fvr: f32, acc: &mut [f64; 4]) {
        let vx = self.kvl.step(kw, fvl as f64) as f64;
        let vy = if self.same { vx } else { self.kvr.step(kw, fvr as f64) as f64 };
        acc[0] += vx * vx + vy * vy;
        let (rx, ry) = (x - vx, y - vy);
        acc[1] += rx * rx + ry * ry;
        let wl = self.bvl.step(fvl) as f64;
        let wr = if self.same { wl } else { self.bvr.step(fvr) as f64 };
        acc[2] += wl * wl + wr * wr;
        let ql = self.brl.step((xl as f64 - fvl as f64) as f32) as f64;
        let qr = self.brr.step((xr as f64 - fvr as f64) as f32) as f64;
        acc[3] += ql * ql + qr * qr;
    }
}

/// Read a song (`l` and `r`, `n` samples each; a mono bounce gives the same samples twice) and
/// its vocal feed, or the estimate without one. None when the memory cannot be had. Nothing is
/// written to the inputs.
pub fn analyse(l: &[f32], r: &[f32], feed: Option<(&[f32], &[f32])>, rate: f64) -> Option<Song> {
    let n = l.len().min(r.len());
    let (l, r) = (&l[..n], &r[..n]);
    let d = dims(n, rate);
    let ns = d.nseg;
    // Each segment's first sample; the last runs past the song, into silence.
    let starts = built(ns + 1, |k| seg_start(k, rate))?;
    let mut rows = filled(SEG_ROWS * ns, 0f64)?;

    // The vocal feed, or the estimate: the mid channel in the vocal range, on both sides.
    let est: Option<Vec<f32>> = if feed.is_none() {
        let mut ch = band_of(VOCAL_BAND, rate);
        Some(built(n, |i| ch.step(((l[i] as f64 + r[i] as f64) * 0.5) as f32))?)
    } else {
        None
    };
    let at = |v: &[f32], i: usize| if i < v.len() { v[i] } else { 0.0 };
    let (vl, vr): (&[f32], &[f32]) = match (feed, est.as_deref()) {
        (Some((a, b)), _) => (a, b),
        (None, Some(e)) => (e, e),
        (None, None) => return None,
    };

    // K-weighted powers, plain powers, the peak; the vocal and the rest, full band and 1 to 4 kHz.
    let kw = kw_of(rate);
    let (mut kl, mut kr) = (KwState::default(), KwState::default());
    let mut voc = Vocal::new(rate, est.is_some());
    let mut clips = 0f64;
    let (mut dcl, mut dcr) = (0f64, 0f64);
    for k in 0..ns {
        let (i0, i1) = (starts[k], starts[k + 1].min(n));
        let (mut a, mut b, mut m, mut s, mut ul, mut ur, mut lr, mut pk) = (0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 0f32);
        let mut acc = [0f64; 4];
        for i in i0..i1 {
            let (xl, xr) = (l[i], r[i]);
            let x = kl.step(&kw, xl as f64) as f64;
            let y = kr.step(&kw, xr as f64) as f64;
            let (mm, sd) = ((x + y) * 0.5, (x - y) * 0.5);
            a += x * x;
            b += y * y;
            m += mm * mm;
            s += sd * sd;
            let (fl, fr) = (xl as f64, xr as f64);
            ul += fl * fl;
            ur += fr * fr;
            lr += fl * fr;
            dcl += fl;
            dcr += fr;
            let (al, ar) = (libm::fabsf(xl), libm::fabsf(xr));
            if al > pk {
                pk = al;
            }
            if ar > pk {
                pk = ar;
            }
            if al as f64 >= 0.9999 || ar as f64 >= 0.9999 {
                clips += 1.0;
            }
            voc.step(&kw, x, y, xl, xr, at(vl, i), at(vr, i), &mut acc);
        }
        let g = (starts[k + 1] - starts[k]) as f64;
        let [v, rr, vb, rb] = acc;
        for (row, val) in [a / g, b / g, m / g, s / g, ul / g, ur / g, lr / g, v / g, rr / g, vb / g, rb / g, pk as f64].into_iter().enumerate() {
            rows[row * ns + k] = val;
        }
    }

    // True peak per segment (the largest in-between value where the samples around reach the
    // skip level), and the overs: runs at or above −0.95 dBTP after 10 ms below it.
    {
        let tp = tp_tables();
        let mut wk = TpWork::new()?;
        let thr = libm::pow(10.0, -0.95 / 20.0);
        // The largest 32-bit value under the threshold: a value at or under it can never round up
        // to an over, so where none can pass it nothing need be worked out.
        let below = {
            let t = thr as f32;
            (if t as f64 >= thr { f32::from_bits(t.to_bits() - 1) } else { t }) as f64
        };
        let mut over = filled(n.div_ceil(64), 0u64)?;
        let nt = n + TPT;
        let (tps, rest) = rows.split_at_mut(13 * ns);
        let tpseg = &mut tps[12 * ns..13 * ns];
        for ch in [l, r] {
            let TpWork { ext, runs } = &mut wk;
            let mut k = 0usize;
            scan(nt, &|j| if j < n { ch[j] } else { 0.0 }, ext, runs, &mut |i, t, big| {
                if i >= n {
                    return;
                }
                while i >= starts[k + 1] {
                    k += 1;
                }
                let floor = if tpseg[k] < below { tpseg[k] } else { below };
                let v = tp_at(&tp, t, TP_SKIP, floor, big) as f32 as f64;
                if v > tpseg[k] {
                    tpseg[k] = v;
                }
                if v >= thr {
                    over[i / 64] |= 1 << (i % 64);
                }
            });
        }
        let ovr = &mut rest[..ns];
        let gap_min = libm::round(0.01 * rate) as usize;
        let mut gap = usize::MAX / 2;
        for k in 0..ns {
            for i in starts[k]..starts[k + 1].min(n) {
                if over[i / 64] >> (i % 64) & 1 == 1 {
                    if gap > gap_min {
                        ovr[k] += 1.0;
                    }
                    gap = 0;
                } else {
                    gap += 1;
                }
            }
        }
    }

    // Eight bands: peak and power per segment, and the stereo sums for correlation.
    let mut bands = filled(NBAND * BAND_ROWS * ns, 0f64)?;
    {
        let mut cl: [Chain; NBAND] = core::array::from_fn(|b| band_chain(b, rate));
        let mut cr = cl;
        for k in 0..ns {
            let (i0, i1) = (starts[k], starts[k + 1].min(n));
            let mut acc = [[0f64; 4]; NBAND];
            for i in i0..i1 {
                for b in 0..NBAND {
                    let x = cl[b].step(l[i]);
                    let y = cr[b].step(r[i]);
                    let (al, ar) = (libm::fabsf(x) as f64, libm::fabsf(y) as f64);
                    let q = &mut acc[b];
                    if al > q[0] {
                        q[0] = al;
                    }
                    if ar > q[0] {
                        q[0] = ar;
                    }
                    let (x, y) = (x as f64, y as f64);
                    q[1] += x * x;
                    q[2] += y * y;
                    q[3] += x * y;
                }
            }
            let g = (starts[k + 1] - starts[k]) as f64;
            for b in 0..NBAND {
                let q = acc[b];
                let o = b * BAND_ROWS * ns;
                bands[o + k] = q[0];
                bands[o + ns + k] = (q[1] + q[2]) / 2.0 / g;
                bands[o + 2 * ns + k] = q[1] / g;
                bands[o + 3 * ns + k] = q[2] / g;
                bands[o + 4 * ns + k] = q[3] / g;
            }
        }
    }

    // Long spectrum frames: the power of left plus right per bin (one complex transform of
    // L + iR), each frame's third-octave energies, and the blocks' mean power per bin.
    let (sn, nb) = (d.sn, d.nb);
    let fft = Fft::try_new(sn)?;
    let win = built(sn, |i| 0.5 - 0.5 * libm::cos(2.0 * core::f64::consts::PI * i as f64 / sn as f64))?;
    let (mut re, mut im) = (filled(sn, 0f64)?, filled(sn, 0f64)?);
    let mut p = filled(nb, 0f32)?;
    let mut acc = filled(nb, 0f64)?;
    let mut band_e = filled(d.nfr * T3, 0f32)?;
    let mut spec = filled(d.nblk * nb, 0f32)?;
    let df = rate / sn as f64;
    let edges: [(f64, f64); T3] = core::array::from_fn(|j| {
        let fc = t3f(j);
        (fc * libm::pow(2.0, -1.0 / 6.0) / df, fc * libm::pow(2.0, 1.0 / 6.0) / df)
    });
    let mut in_blk = 0usize;
    for f in 0..d.nfr {
        let i0 = f * d.hop;
        for i in 0..sn {
            let j = i0 + i;
            let (x, y) = if j < n { (l[j] as f64, r[j] as f64) } else { (0.0, 0.0) };
            re[i] = x * win[i];
            im[i] = y * win[i];
        }
        fft.run(&mut re, &mut im, false);
        for k in 0..nb {
            let k2 = (sn - k) % sn;
            p[k] = ((re[k] * re[k] + im[k] * im[k] + re[k2] * re[k2] + im[k2] * im[k2]) / 2.0) as f32;
            acc[k] += p[k] as f64;
        }
        for (j, &(lo, hi)) in edges.iter().enumerate() {
            let a = (libm::floor(lo) as i64 - 1).max(0) as usize;
            let b = ((libm::ceil(hi) as i64 + 1).max(0) as usize).min(nb - 1);
            let mut s = 0f64;
            for i in a..=b {
                let top = if i as f64 + 0.5 < hi { i as f64 + 0.5 } else { hi };
                let bot = if i as f64 - 0.5 > lo { i as f64 - 0.5 } else { lo };
                let w = top - bot;
                if w > 0.0 {
                    s += p[i] as f64 * w;
                }
            }
            band_e[f * T3 + j] = s as f32;
        }
        in_blk += 1;
        if in_blk == d.group || f == d.nfr - 1 {
            let o = (f / d.group) * nb;
            for k in 0..nb {
                spec[o + k] = (acc[k] / in_blk as f64) as f32;
                acc[k] = 0.0;
            }
            in_blk = 0;
        }
    }

    let nn = if n == 0 { 1.0 } else { n as f64 };
    Some(Song { dims: d, seg_rows: rows, band_rows: bands, band_e, spec, clips, dc: [dcl / nn, dcr / nn], estimate: feed.is_none() })
}

/// The Vocal − rest rows alone (pV, pRest, pVb and pRb, `4 × nseg`, in that order) for a vocal
/// feed (`vl`, `vr`) against the mix it is part of (`ml`, `mr`), as `analyse` reads them with that
/// feed. The window reads them from the mix before the master's modules, where the feed is still
/// a part of it, and the rest of the reading from the master's output. None when the memory cannot
/// be had. A feed shorter than the mix reads as silence past its end.
pub fn vocal_rows(vl: &[f32], vr: &[f32], ml: &[f32], mr: &[f32], rate: f64) -> Option<Vec<f64>> {
    let n = ml.len().min(mr.len());
    let ns = dims(n, rate).nseg;
    let starts = built(ns + 1, |k| seg_start(k, rate))?;
    let mut rows = filled(4 * ns, 0f64)?;
    let at = |v: &[f32], i: usize| if i < v.len() { v[i] } else { 0.0 };
    let kw = kw_of(rate);
    let (mut kl, mut kr) = (KwState::default(), KwState::default());
    let mut voc = Vocal::new(rate, false);
    for k in 0..ns {
        let (i0, i1) = (starts[k], starts[k + 1].min(n));
        let mut acc = [0f64; 4];
        for i in i0..i1 {
            let (xl, xr) = (ml[i], mr[i]);
            let x = kl.step(&kw, xl as f64) as f64;
            let y = kr.step(&kw, xr as f64) as f64;
            voc.step(&kw, x, y, xl, xr, at(vl, i), at(vr, i), &mut acc);
        }
        let g = (starts[k + 1] - starts[k]) as f64;
        for (row, val) in acc.into_iter().enumerate() {
            rows[row * ns + k] = val / g;
        }
    }
    Some(rows)
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use alloc::vec;

    const RATE: f64 = 48_000.0;

    fn sine(f: f64, db: f64, n: usize) -> Vec<f32> {
        let a = libm::pow(10.0, db / 20.0);
        (0..n).map(|i| (a * libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / RATE)) as f32).collect()
    }
    fn row(s: &Song, r: usize) -> &[f64] {
        let ns = s.dims.nseg;
        &s.seg_rows[r * ns..(r + 1) * ns]
    }
    fn lufs(p: f64) -> f64 {
        -0.691 + 10.0 * libm::log10(p + 1e-12)
    }

    #[test]
    fn a_reference_tone_reads_its_known_values() {
        // 997 Hz at −20 dBFS on both sides: −20 LUFS per segment once the filter settles, −20
        // dBTP and dBFS, plain power 0.005 per side, no side, no overs, no clips.
        let n = (RATE * 4.0) as usize;
        let t = sine(997.0, -20.0, n);
        let s = analyse(&t, &t, None, RATE).unwrap();
        assert_eq!(s.dims.seg, 4800);
        assert_eq!(s.dims.nseg, 40);
        for k in 5..40 {
            let g = lufs(row(&s, 0)[k] + row(&s, 1)[k]);
            assert!((g + 20.0).abs() < 0.05, "segment {k}: {g}");
            assert!((row(&s, 4)[k] - 0.005).abs() < 1e-5);
            assert!((row(&s, 6)[k] - 0.005).abs() < 1e-5);
            assert!(row(&s, 3)[k] < 1e-20, "no side");
            assert!((20.0 * libm::log10(row(&s, 12)[k]) + 20.0).abs() < 0.05);
            assert!((20.0 * libm::log10(row(&s, 11)[k]) + 20.0).abs() < 0.02);
        }
        assert_eq!(row(&s, 13).iter().sum::<f64>(), 0.0);
        assert_eq!(s.clips, 0.0);
        assert!(s.dc[0].abs() < 1e-4 && s.estimate);
    }

    #[test]
    fn overs_count_runs_and_clips_count_samples() {
        // Two runs of a sine at −0.5 dBFS (1 s each, 1 s apart): two overs; full-scale samples clip.
        let n = (RATE * 3.0) as usize;
        let mut t = sine(997.0, -0.5, n);
        for v in t[48_000..96_000].iter_mut() {
            *v = 0.0;
        }
        let s = analyse(&t, &t, None, RATE).unwrap();
        assert_eq!(row(&s, 13).iter().sum::<f64>(), 2.0);
        assert_eq!(row(&s, 13)[0], 1.0);
        assert_eq!(row(&s, 13)[20], 1.0);
        let mut c = vec![0.25f32; 9600];
        c[100] = 1.0;
        c[200] = -1.0;
        assert_eq!(analyse(&c, &c, None, RATE).unwrap().clips, 2.0);
    }

    #[test]
    fn bands_split_the_spectrum() {
        let n = (RATE * 2.0) as usize;
        for (f, want) in [(100.0, 1usize), (440.0, 3), (4000.0, 6), (10_000.0, 7)] {
            let t = sine(f, -12.0, n);
            let s = analyse(&t, &t, None, RATE).unwrap();
            let ns = s.dims.nseg;
            let pw = |b: usize| s.band_rows[b * BAND_ROWS * ns + ns + 10];
            let best = (0..NBAND).max_by(|a, b| pw(*a).total_cmp(&pw(*b))).unwrap();
            assert_eq!(best, want, "{f} Hz");
        }
    }

    #[test]
    fn the_spectrum_peaks_where_the_tone_is() {
        let n = (RATE * 3.0) as usize;
        let t = sine(1000.0, -12.0, n);
        let s = analyse(&t, &t, None, RATE).unwrap();
        let d = s.dims;
        assert_eq!((d.sn, d.hop, d.nb, d.group), (32768, 16384, 16385, 1));
        assert_eq!(d.nfr, (n - 32768).div_ceil(16384) + 1);
        let f = 2;
        let e = &s.band_e[f * T3..(f + 1) * T3];
        let j = (0..T3).max_by(|a, b| e[*a].total_cmp(&e[*b])).unwrap();
        assert_eq!(j, 17);
        let p = &s.spec[f * d.nb..(f + 1) * d.nb];
        let k = (0..d.nb).max_by(|a, b| p[*a].total_cmp(&p[*b])).unwrap();
        assert!(((k as f64) * RATE / d.sn as f64 - 1000.0).abs() < 2.0);
    }

    #[test]
    fn the_vocal_feed_and_the_estimate() {
        let n = (RATE * 2.0) as usize;
        let t = sine(1000.0, -12.0, n);
        let z = vec![0f32; n];
        // The whole mix as the feed: nothing is left; no feed: nothing is vocal.
        let all = analyse(&t, &t, Some((&t, &t)), RATE).unwrap();
        assert!(!all.estimate);
        assert!(row(&all, 8)[10] < 1e-12 && row(&all, 7)[10] > 1e-3);
        assert!(row(&all, 10)[10] < 1e-12 && row(&all, 9)[10] > 1e-3);
        let none = analyse(&t, &t, Some((&z, &z)), RATE).unwrap();
        assert!(row(&none, 7)[10] == 0.0 && row(&none, 8)[10] > 1e-3);
        // The estimate takes a centred tone in the vocal range as vocal and a bass tone as the rest.
        let mid = analyse(&t, &t, None, RATE).unwrap();
        assert!(lufs(row(&mid, 7)[10]) - lufs(row(&mid, 8)[10]) > 6.0);
        let b = sine(60.0, -12.0, n);
        let low = analyse(&b, &b, None, RATE).unwrap();
        assert!(lufs(row(&low, 7)[10]) - lufs(row(&low, 8)[10]) < -20.0);
    }

    #[test]
    fn vocal_rows_read_what_analyse_reads_with_that_feed() {
        for rate in [44_100.0, 48_000.0, 11_025.0] {
            let n = (rate * 2.3) as usize;
            let v: Vec<f32> = (0..n).map(|i| (0.2 * libm::sin(2.0 * core::f64::consts::PI * 1500.0 * i as f64 / rate)) as f32).collect();
            let b: Vec<f32> = (0..n).map(|i| (0.3 * libm::sin(2.0 * core::f64::consts::PI * 80.0 * i as f64 / rate)) as f32).collect();
            let ml: Vec<f32> = (0..n).map(|i| v[i] + b[i]).collect();
            let mr: Vec<f32> = (0..n).map(|i| 0.5 * v[i] + b[i]).collect();
            let vr: Vec<f32> = v.iter().map(|x| 0.5 * x).collect();
            let s = analyse(&ml, &mr, Some((&v, &vr)), rate).unwrap();
            let rows = vocal_rows(&v, &vr, &ml, &mr, rate).unwrap();
            let ns = s.dims.nseg;
            assert_eq!(rows.len(), 4 * ns);
            for r in 0..4 {
                assert_eq!(&rows[r * ns..(r + 1) * ns], row(&s, 7 + r), "row {} at {rate}", 7 + r);
            }
        }
        // A feed that ends early reads as silence past its end.
        let n = (RATE * 1.0) as usize;
        let t = sine(1000.0, -12.0, n);
        let short = vocal_rows(&t[..n / 2], &t[..n / 2], &t, &t, RATE).unwrap();
        let ns = dims(n, RATE).nseg;
        assert!(short[2] > 1e-3 && short[ns - 1] < 1e-12 && short[2 * ns - 1] > 1e-3);
    }

    #[test]
    fn any_rate_reads_the_same_numbers_and_twice_the_same() {
        let n = (44_100.0 * 2.0) as usize;
        let a = 0.1f64;
        let t: Vec<f32> = (0..n).map(|i| (a * libm::sin(2.0 * core::f64::consts::PI * 997.0 * i as f64 / 44_100.0)) as f32).collect();
        let s = analyse(&t, &t, None, 44_100.0).unwrap();
        assert_eq!((s.dims.seg, s.dims.sn), (4410, 32768));
        let g = lufs(row(&s, 0)[10] + row(&s, 1)[10]);
        assert!((g + 20.0).abs() < 0.05, "{g}");
        assert_eq!(s, analyse(&t, &t, None, 44_100.0).unwrap());
        // A short last segment reads as if silence filled it.
        let short = analyse(&t[..4410 + 100], &t[..4410 + 100], None, 44_100.0).unwrap();
        assert_eq!(short.dims.nseg, 2);
        assert_eq!(spec_size(96_000.0), 65536);
        assert_eq!(spec_size(8_000.0), 4096);
    }

    #[test]
    fn low_rates_and_odd_rates() {
        // At 8 kHz Air (from 6 kHz) is out of reach: silent, not the whole signal.
        let n = 16_000;
        let t: Vec<f32> = (0..n).map(|i| (0.25 * libm::sin(2.0 * core::f64::consts::PI * 100.0 * i as f64 / 8_000.0)) as f32).collect();
        let s = analyse(&t, &t, None, 8_000.0).unwrap();
        let ns = s.dims.nseg;
        let pw = |b: usize| s.band_rows[b * BAND_ROWS * ns + ns + 10];
        assert_eq!(pw(7), 0.0);
        assert!(pw(1) > 1e-3);
        // At 11.025 kHz the segments start at round(k × 1102.5): 0, 1103, 2205, 3308…, ten in a second.
        assert_eq!((0..5).map(|k| seg_start(k, 11_025.0)).collect::<Vec<_>>(), vec![0, 1103, 2205, 3308, 4410]);
        assert_eq!(dims(11_025, 11_025.0).nseg, 10);
        assert_eq!(dims(11_026, 11_025.0).nseg, 11);
        assert_eq!(dims(1, 48_000.0).nseg, 1);
        // A clip is at or above 0.9999 in double precision, as the artifact compares.
        let mut c = vec![0.999_9f32; 4800];
        c[7] = 1.0;
        assert_eq!(analyse(&c, &c, None, RATE).unwrap().clips, 1.0);
    }

    #[test]
    fn a_long_song_keeps_blocks_of_frames() {
        let d = dims((RATE * 180.0) as usize, RATE);
        assert_eq!(d.nfr, 527);
        assert_eq!((d.group, d.nblk), (3, 176));
        assert!(d.nblk * d.nb <= MAX_CELLS);
        let d96 = dims((96_000.0 * 60.0) as usize, 96_000.0);
        assert!(d96.nblk * d96.nb <= MAX_CELLS);
    }
}
