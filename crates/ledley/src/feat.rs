//! What a recording and a MIDI part are compared on: which semitones sound every 40 ms, and how
//! sharply the level rises in three bands every 10 ms.
use crate::fft::Spectra;
use crate::part::{band_of, Kind, Part};

/// MIDI keys 24 to 107.
pub const LOW_KEY: usize = 24;
pub const KEYS: usize = 84;
pub const TONE_MS: f64 = 40.0;
pub const HIT_MS: f64 = 10.0;
pub const BANDS: usize = 3;
/// Kick, snare and toms, cymbals.
pub const HIT_BANDS: [(f64, f64); BANDS] = [(30.0, 150.0), (200.0, 4_000.0), (5_000.0, 16_000.0)];

pub fn tone_hop(rate: f64) -> f64 {
    libm::round(TONE_MS / 1000.0 * rate)
}
pub fn hit_hop(rate: f64) -> f64 {
    libm::round(HIT_MS / 1000.0 * rate)
}

pub struct Feat {
    /// `frames × KEYS`: how strongly each key stands out, its frame's length 1 and quiet frames 0.
    pub tones: Vec<f32>,
    pub frames: usize,
    /// `hits × BANDS`: the rise of each band's level, 0 to 1.
    pub rises: Vec<f32>,
    pub hits: usize,
    /// 0 for noise and drums, 1 for clear notes.
    pub tonal: f64,
}

/// Every fourth sample at 48 kHz, after a short low-pass.
fn decimate(x: &[f32], by: usize) -> Vec<f32> {
    if by == 1 {
        return x.to_vec();
    }
    let taps = 8 * by + 1;
    let mid = (taps / 2) as f64;
    let k: Vec<f64> = (0..taps)
        .map(|i| {
            let t = i as f64 - mid;
            let c = 0.8 / by as f64;
            let s = if t == 0.0 { c } else { libm::sin(core::f64::consts::PI * t * c) / (core::f64::consts::PI * t) };
            s * (0.5 + 0.5 * libm::cos(core::f64::consts::PI * t / (mid + 1.0)))
        })
        .collect();
    (0..x.len() / by)
        .map(|i| {
            let c = (i * by) as i64 - taps as i64 / 2;
            let mut s = 0.0;
            for (j, w) in k.iter().enumerate() {
                let p = c + j as i64;
                if p >= 0 && (p as usize) < x.len() {
                    s += x[p as usize] as f64 * w;
                }
            }
            s as f32
        })
        .collect()
}

pub fn of_audio(x: &[f32], rate: f64) -> Feat {
    // Semitones, on a copy near 12 kHz read through 170 ms.
    let by = (libm::round(rate / 12_000.0) as usize).max(1);
    let y = decimate(x, by);
    let dr = rate / by as f64;
    let mut sp = Spectra::padded(libm::round(0.17 * dr) as usize, 2);
    let bin = dr / sp.size() as f64;
    let hop = tone_hop(rate);
    let frames = libm::ceil(x.len() as f64 / hop) as usize;
    let mut tones = vec![0f32; frames * KEYS];
    let mut level = vec![0f64; frames];
    let mut clear = vec![0f64; frames];
    let first = (30.0 / bin) as usize;
    for f in 0..frames {
        let p = sp.at(&y, libm::round((f as f64 + 0.5) * hop / by as f64) as i64);
        let last = (libm::round(4_300.0 / bin) as usize).min(p.len() - 2);
        let max = p[first..last].iter().fold(0.0f64, |m, v| m.max(*v));
        level[f] = p[first..last].iter().sum();
        let mut out = [0f64; KEYS];
        for i in first + 1..last {
            if p[i] < 1e-4 * max || p[i] < p[i - 1] || p[i] <= p[i + 1] {
                continue;
            }
            // A peak, read between bins, and how far it stands over what lies around it.
            let (a, m, c) = (crate::db(p[i - 1]), crate::db(p[i]), crate::db(p[i + 1]));
            let den = a - 2.0 * m + c;
            let hz = (i as f64 + if den < 0.0 { 0.5 * (a - c) / den } else { 0.0 }) * bin;
            let key = libm::round(69.0 + 12.0 * libm::log2(hz / 440.0)) as i64 - LOW_KEY as i64;
            if key < 0 || key >= KEYS as i64 {
                continue;
            }
            let own = ((0.03 * i as f64) as usize).max(4);
            let (lo, hi) = (i.saturating_sub(3 * own), (i + 3 * own).min(p.len() - 1));
            let (mut s, mut n) = (0.0, 0.0);
            for (j, v) in p.iter().enumerate().take(hi + 1).skip(lo) {
                if j + own < i || j > i + own {
                    s += v;
                    n += 1.0;
                }
            }
            let over = (crate::db(p[i] / (s / f64::max(n, 1.0) + 1e-20)) / 30.0).clamp(0.0, 1.0);
            clear[f] = f64::max(clear[f], if p[i] > 0.05 * max { over } else { 0.0 });
            let v = over * libm::sqrt(libm::sqrt(p[i] / (max + 1e-20)));
            out[key as usize] = out[key as usize].max(v);
        }
        let norm = libm::sqrt(out.iter().map(|v| v * v).sum::<f64>());
        if norm > 0.0 {
            for k in 0..KEYS {
                tones[f * KEYS + k] = (out[k] / norm) as f32;
            }
        }
    }
    let loud = crate::quantile(&mut level.clone(), 0.95, 0.0);
    for f in 0..frames {
        if level[f] < loud * 1e-4 || level[f] < 1e-12 {
            tones[f * KEYS..(f + 1) * KEYS].fill(0.0);
            clear[f] = 0.0;
        }
    }
    // Notes are held: above a kick drum's own tone, a frame looks like the one before it. Hits and
    // noise do not.
    const OVER: usize = 45 - LOW_KEY;
    let (mut c, mut m) = (0.0, 0.0);
    for f in 1..frames {
        if level[f] >= loud * 1e-3 && level[f] > 1e-12 {
            let same: f64 = (OVER..KEYS).map(|k| tones[f * KEYS + k] as f64 * tones[(f - 1) * KEYS + k] as f64).sum();
            c += same * clear[f];
            m += 1.0;
        }
    }
    let tonal = if m > 0.0 { ((c / m - 0.15) / 0.35).clamp(0.0, 1.0) } else { 0.0 };

    // Rises, from 21 ms windows.
    let hop = hit_hop(rate);
    let hits = libm::ceil(x.len() as f64 / hop) as usize;
    let mut sp = Spectra::new(libm::round(0.0213 * rate) as usize);
    let mut lv = vec![0f64; hits * BANDS];
    for f in 0..hits {
        let bin = rate / sp.size() as f64;
        let p = sp.at(x, libm::round((f as f64 + 0.5) * hop) as i64);
        for (b, (lo, hi)) in HIT_BANDS.iter().enumerate() {
            let (i0, i1) = ((libm::floor(lo / bin) as usize).max(1), (libm::ceil(hi / bin) as usize).min(p.len() - 1));
            lv[f * BANDS + b] = p[i0..=i1].iter().sum::<f64>();
        }
    }
    let mut rises = vec![0f32; hits * BANDS];
    for b in 0..BANDS {
        let mut col: Vec<f64> = (0..hits).map(|f| lv[f * BANDS + b]).collect();
        let top = crate::db(crate::quantile(&mut col, 0.98, 0.0));
        if top < -90.0 {
            continue;
        }
        for f in 2..hits {
            let now = crate::db(lv[f * BANDS + b]).max(top - 40.0);
            let was = crate::db(lv[(f - 2) * BANDS + b]).max(top - 40.0);
            rises[f * BANDS + b] = ((now - was - 3.0) / 20.0).clamp(0.0, 1.0) as f32;
        }
    }
    Feat { tones, frames, rises, hits, tonal }
}

/// The same picture drawn from a MIDI part: each note with its first harmonics, or each hit in the
/// bands it sounds in.
pub fn of_part(p: &Part, rate: f64) -> Feat {
    let end = p.end();
    if p.kind == Kind::Percussion {
        let hop = hit_hop(rate);
        let hits = libm::ceil(end / hop) as usize + 4;
        let mut rises = vec![0f32; hits * BANDS];
        for n in &p.notes {
            let (lo, hi) = band_of(n.class);
            let c = n.start / hop;
            for (b, (l, h)) in HIT_BANDS.iter().enumerate() {
                let share = (libm::log2(hi.min(*h) / lo.max(*l)) / libm::log2(h / l)).clamp(0.0, 1.0);
                if share < 0.2 {
                    continue;
                }
                for f in (c - 2.0).max(0.0) as usize..=(c + 3.0) as usize {
                    if f < hits {
                        let d = (f as f64 - c - 0.5) / 1.3;
                        let v = (libm::sqrt(share) * libm::exp(-0.5 * d * d)) as f32;
                        rises[f * BANDS + b] = rises[f * BANDS + b].max(v);
                    }
                }
            }
        }
        return Feat { tones: Vec::new(), frames: 0, rises, hits, tonal: 0.0 };
    }
    const HARMONICS: [(f64, f32); 5] = [(0.0, 1.0), (12.0, 0.7), (19.02, 0.5), (24.0, 0.4), (27.86, 0.3)];
    let hop = tone_hop(rate);
    let frames = libm::ceil(end / hop) as usize + 1;
    let mut tones = vec![0f32; frames * KEYS];
    for n in &p.notes {
        let (a, b) = (libm::floor(n.start / hop).max(0.0) as usize, (libm::ceil((n.start + n.len) / hop) as usize).min(frames));
        for (up, w) in HARMONICS {
            let k = libm::round(n.cents / 100.0 + up) as i64 - LOW_KEY as i64;
            if k < 0 || k >= KEYS as i64 {
                continue;
            }
            for f in a..b {
                let t = &mut tones[f * KEYS + k as usize];
                *t = t.max(w);
            }
        }
    }
    for row in tones.chunks_exact_mut(KEYS) {
        let s = libm::sqrt(row.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>());
        if s > 0.0 {
            row.iter_mut().for_each(|v| *v = (*v as f64 / s) as f32);
        }
    }
    Feat { tones, frames, rises: Vec::new(), hits: 0, tonal: 1.0 }
}
