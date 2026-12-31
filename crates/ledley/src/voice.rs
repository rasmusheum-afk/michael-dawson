//! Is this singer a machine? Two small networks listen: NISQA's for synthetic speech (Gabriel Mittag,
//! TU Berlin) and DNSMOS P.808 (Microsoft), both taught further on sung recordings, real ones and
//! ones made by machines (`voice/README.md`: how, how often they are right, and their licences). What they
//! say raises a flag and nothing else.
use crate::{fft::Fft, resample::resample};
use core::f64::consts::PI;

const RATE: f64 = 16_000.0;
const HOP: usize = 160;
const FRAMES: usize = 400;
/// Samples of one look: four seconds.
const LOOK: usize = HOP * (FRAMES - 1) + 321;
const LOOKS: usize = 4;
/// Channels a convolution works out at a time.
const LANES: usize = 16;
static WEIGHTS: &[u8] = include_bytes!("../voice/voice.bin");
const _: () = assert!(WEIGHTS.len() == 2 * 357_494);

/// How sure each network is, NISQA's and DNSMOS's, that a machine sings: above zero for yes, below
/// for no. They hear the loudest looks, four at most; `None`: there is nothing to hear.
pub fn machine(x: &[f32], rate: f64) -> Option<(f64, f64)> {
    if x.is_empty() {
        return None;
    }
    let half = libm::round(0.5 * rate) as usize;
    let long = libm::ceil(LOOK as f64 * rate / RATE) as usize + 1;
    // Shorter sound goes round.
    let round: Vec<f32> = if x.len() < long { x.iter().copied().cycle().take(long.next_multiple_of(x.len())).collect() } else { Vec::new() };
    let x = if round.is_empty() { x } else { &round };
    let power: Vec<f64> = x.chunks(half).map(|c| c.iter().map(|v| *v as f64 * *v as f64).sum()).collect();
    let mut at: Vec<(f64, usize)> = (0..=x.len() - long).step_by(half).map(|i| (power[i / half..][..8].iter().sum(), i)).collect();
    at.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    let least = at[0].0 * 0.01;
    let mut looks: Vec<usize> = Vec::new();
    for (e, i) in at {
        if looks.len() < LOOKS && e > least && looks.iter().all(|j| i.abs_diff(*j) >= long) {
            looks.push(i);
        }
    }
    if looks.is_empty() {
        return None;
    }
    let (ear, nets) = (Ear::new(), Nets::read(WEIGHTS));
    let (mut a, mut b) = (0.0, 0.0);
    // A little more on each side, for the change of rate.
    let more = libm::round(0.02 * rate) as usize;
    for i in &looks {
        let from = i.saturating_sub(more);
        let y = resample(&x[from..(i + long + more).min(x.len())], rate, RATE);
        let (p, q) = ear.hear(&y[libm::round((i - from) as f64 * RATE / rate) as usize..][..LOOK]);
        a += nets.nisqa(&p) as f64;
        b += nets.dnsmos(&q) as f64;
    }
    Some((a / looks.len() as f64, b / looks.len() as f64))
}

/// What each network is shown: how loud each band of the voice is, 100 times a second.
struct Ear {
    fft: Fft,
    /// Of 320 samples and of 321.
    windows: [Vec<f64>; 2],
    turn: Vec<(f64, f64)>,
    banks: [Vec<(usize, Vec<f64>)>; 2],
}

impl Ear {
    fn new() -> Ear {
        let hann = |n: usize| (0..n).map(|i| 0.5 - 0.5 * libm::cos(2.0 * PI * i as f64 / n as f64)).collect();
        let turn = (0..321).map(|i| 2.0 * PI * i as f64 / 321.0).map(|a| (libm::cos(a), libm::sin(a))).collect();
        Ear { fft: Fft::new(4096), windows: [hann(320), hann(321)], turn, banks: [bank(4096, 48), bank(321, 120)] }
    }

    /// 48 bands by 400 moments (dB, the voice at −26), and 400 moments by 120 bands (dB below the
    /// loudest, brought to about 0 to 1).
    fn hear(&self, x: &[f32]) -> (Vec<f32>, Vec<f32>) {
        let (mut p, mut q) = (vec![0.0f64; 48 * FRAMES], vec![0.0f64; FRAMES * 120]);
        let mut loud = vec![0.0f64; FRAMES];
        for t in 0..FRAMES {
            let f = &x[t * HOP..t * HOP + 321];
            loud[t] = f[..320].iter().map(|v| *v as f64 * *v as f64).sum::<f64>() / 320.0;
            let (mut re, mut im) = (vec![0.0; 4096], vec![0.0; 4096]);
            for (r, (v, w)) in re.iter_mut().zip(f.iter().zip(&self.windows[0])) {
                *r = *v as f64 * w;
            }
            self.fft.run(&mut re, &mut im);
            for (k, (from, w)) in self.banks[0].iter().enumerate() {
                let s: f64 = w.iter().enumerate().map(|(i, w)| w * libm::sqrt(re[from + i] * re[from + i] + im[from + i] * im[from + i])).sum();
                p[k * FRAMES + t] = 20.0 * libm::log10(s + 1e-12);
            }
            let f: Vec<f64> = f.iter().zip(&self.windows[1]).map(|(v, w)| *v as f64 * w).collect();
            let power: Vec<f64> = (0..161)
                .map(|k| {
                    let (mut c, mut s, mut i) = (0.0, 0.0, 0);
                    for v in &f {
                        c += v * self.turn[i].0;
                        s += v * self.turn[i].1;
                        i += k;
                        if i >= 321 {
                            i -= 321;
                        }
                    }
                    c * c + s * s
                })
                .collect();
            for (k, (from, w)) in self.banks[1].iter().enumerate() {
                let s: f64 = w.iter().zip(&power[*from..]).map(|(w, v)| w * v).sum();
                q[t * 120 + k] = 10.0 * libm::log10(s + 1e-20);
            }
        }
        let most = |v: &[f64]| v.iter().fold(f64::MIN, |a, b| a.max(*b));
        let least = most(&loud) * 1e-4;
        let sung: Vec<f64> = loud.iter().copied().filter(|v| *v >= least).collect();
        let up = -26.0 - 10.0 * libm::log10(sung.iter().sum::<f64>() / sung.len() as f64 + 1e-20);
        let (floor, top) = ((most(&p) + up).max(-80.0) - 80.0, most(&q));
        (p.iter().map(|v| (v + up).max(-80.0).max(floor) as f32).collect(), q.iter().map(|v| (((v - top).max(-80.0) + 40.0) / 40.0) as f32).collect())
    }
}

/// `n` triangles from 0 to 8 kHz on Slaney's mel scale, straight to 1 kHz and logarithmic above, over
/// the bins of an FFT of `size`: where each starts, and its weights.
fn bank(size: usize, n: usize) -> Vec<(usize, Vec<f64>)> {
    let step = libm::log(6.4) / 27.0;
    let top = 15.0 + libm::log(8.0) / step;
    let hz: Vec<f64> = (0..n + 2)
        .map(|i| top * i as f64 / (n + 1) as f64)
        .map(|m| if m < 15.0 { m * 200.0 / 3.0 } else { 1000.0 * libm::exp((m - 15.0) * step) })
        .collect();
    hz.windows(3)
        .map(|h| {
            let w = |k: usize| {
                let f = k as f64 * RATE / size as f64;
                ((f - h[0]) / (h[1] - h[0])).min((h[2] - f) / (h[2] - h[1])).max(0.0) * 2.0 / (h[2] - h[0])
            };
            let on: Vec<usize> = (0..=size / 2).filter(|k| w(*k) > 0.0).collect();
            (on.first().copied().unwrap_or(0), on.iter().map(|k| w(*k)).collect())
        })
        .collect()
}

/// A 3 × 3 convolution, nothing round the picture's edge, and what falls below zero left out.
struct Conv {
    from: usize,
    to: usize,
    w: Vec<f32>,
    bias: Vec<f32>,
}

impl Conv {
    /// A picture lies row by row, pixel by pixel, channel by channel.
    #[cfg_attr(target_arch = "wasm32", target_feature(enable = "simd128"))]
    fn run(&self, x: &[f32], wide: usize) -> Vec<f32> {
        let row = wide * self.from;
        let high = x.len() / row;
        let mut out = vec![0.0f32; high * wide * self.to];
        for (b, w) in self.w.chunks_exact(9 * self.from * LANES).enumerate() {
            for y in 0..high {
                for p in 0..wide {
                    let mut sum = [0.0f32; LANES];
                    sum.copy_from_slice(&self.bias[b * LANES..][..LANES]);
                    let (a, z) = ((p == 0) as usize, 3 - (p + 1 == wide) as usize);
                    for d in (y == 0) as usize..3 - (y + 1 == high) as usize {
                        let at = (y + d - 1) * row + (p + a - 1) * self.from;
                        let near = &x[at..at + (z - a) * self.from];
                        for (v, w) in near.iter().zip(w[(d * 3 + a) * self.from * LANES..].chunks_exact(LANES)) {
                            // After the first layer much is zero.
                            if *v != 0.0 {
                                for (s, w) in sum.iter_mut().zip(w) {
                                    *s += v * w;
                                }
                            }
                        }
                    }
                    for (o, s) in out[(y * wide + p) * self.to + b * LANES..][..LANES].iter_mut().zip(sum) {
                        *o = s.max(0.0);
                    }
                }
            }
        }
        out
    }
}

/// The largest of every 2 × 2 pixels of `c` channels, `before` empty columns first; and how wide that is.
fn halve(x: &[f32], wide: usize, c: usize, before: usize) -> (Vec<f32>, usize) {
    let (high, half) = (x.len() / (wide * c) / 2, (wide + 2 * before) / 2);
    let mut out = vec![f32::MIN; high * half * c];
    for y in 0..high * 2 {
        for p in 0..wide {
            let q = (p + before) / 2;
            if q < half {
                for (o, v) in out[(y / 2 * half + q) * c..][..c].iter_mut().zip(&x[(y * wide + p) * c..][..c]) {
                    *o = o.max(*v);
                }
            }
        }
    }
    (out, half)
}

/// Every value to every value; `w` lies by what goes in.
struct Dense {
    w: Vec<f32>,
    bias: Vec<f32>,
}

impl Dense {
    #[cfg_attr(target_arch = "wasm32", target_feature(enable = "simd128"))]
    fn run(&self, x: impl Iterator<Item = f32>) -> Vec<f32> {
        let mut out = self.bias.clone();
        for (v, w) in x.zip(self.w.chunks_exact(self.bias.len())) {
            for (o, w) in out.iter_mut().zip(w) {
                *o += v * w;
            }
        }
        out
    }
}

struct Nets {
    see: Vec<Conv>,
    note: Dense,
    /// Forward and back: a memory of 128 values, its four gates worked out together.
    recall: [Dense; 2],
    judge: Dense,
    look: Vec<Conv>,
    think: Vec<Dense>,
}

impl Nets {
    fn read(bytes: &[u8]) -> Nets {
        let mut values = bytes.chunks_exact(2).map(|b| half(u16::from_le_bytes([b[0], b[1]])));
        let mut take = |n: usize| -> Vec<f32> { values.by_ref().take(n).collect() };
        let mut conv = |from: usize, to: usize| Conv { from, to, w: take(9 * from * to), bias: take(to) };
        let see = [(1, 16), (16, 32), (32, 64), (64, 64), (64, 64), (64, 64)].map(|(a, b)| conv(a, b)).into();
        let look = [(1, 32), (32, 32), (32, 32), (32, 32), (32, 64)].map(|(a, b)| conv(a, b)).into();
        let mut dense = |from: usize, to: usize| Dense { w: take(from * to), bias: take(to) };
        Nets { see, look, note: dense(768, 20), recall: [dense(148, 512), dense(148, 512)], judge: dense(512, 1), think: vec![dense(64, 64), dense(64, 64), dense(64, 1)] }
    }

    /// 48 bands by 400 moments: 97 pictures of 150 ms, one each 40 ms, each noted in 20 values and
    /// remembered forward and back; the mean and spread of the memory decide.
    fn nisqa(&self, x: &[f32]) -> f32 {
        let notes: Vec<Vec<f32>> = (0..=FRAMES - 15)
            .step_by(4)
            .map(|t| {
                let p: Vec<f32> = x.chunks_exact(FRAMES).flat_map(|r| r[t..t + 15].iter().copied()).collect();
                let (p, w) = halve(&self.see[0].run(&p, 15), 15, 16, 1);
                let (p, w) = halve(&self.see[1].run(&p, w), w, 32, 0);
                let (p, w) = halve(&self.see[3].run(&self.see[2].run(&p, w), w), w, 64, 0);
                self.note.run(self.see[5].run(&self.see[4].run(&p, w), w).into_iter())
            })
            .collect();
        let n = notes.len() as f32;
        let mut felt = vec![0.0f32; 512];
        for (side, gates) in self.recall.iter().enumerate() {
            let (mut h, mut c) = (vec![0.0f32; 128], vec![0.0f32; 128]);
            let (mut sum, mut square) = (vec![0.0f32; 128], vec![0.0f32; 128]);
            for i in 0..notes.len() {
                let note = &notes[if side == 0 { i } else { notes.len() - 1 - i }];
                let g = gates.run(note.iter().chain(&h).copied());
                for k in 0..128 {
                    c[k] = open(g[128 + k]) * c[k] + open(g[k]) * libm::tanhf(g[256 + k]);
                    h[k] = open(g[384 + k]) * libm::tanhf(c[k]);
                    sum[k] += h[k];
                    square[k] += h[k] * h[k];
                }
            }
            for k in 0..128 {
                let mean = sum[k] / n;
                felt[side * 128 + k] = mean;
                felt[256 + side * 128 + k] = libm::sqrtf((square[k] / n - mean * mean).max(0.0));
            }
        }
        self.judge.run(felt.into_iter())[0]
    }

    /// 400 moments by 120 bands, as one picture; the most each of 64 channels ever sees decides.
    fn dnsmos(&self, x: &[f32]) -> f32 {
        let (p, w) = halve(&self.look[0].run(x, 120), 120, 32, 0);
        let (p, w) = halve(&self.look[1].run(&p, w), w, 32, 0);
        let (p, w) = halve(&self.look[3].run(&self.look[2].run(&p, w), w), w, 32, 0);
        let mut most = vec![0.0f32; 64];
        for v in self.look[4].run(&p, w).chunks_exact(64) {
            for (m, v) in most.iter_mut().zip(v) {
                *m = m.max(*v);
            }
        }
        let a = self.think[0].run(most.into_iter());
        let b = self.think[1].run(a.into_iter().map(|v| v.max(0.0)));
        self.think[2].run(b.into_iter().map(|v| v.max(0.0)))[0]
    }
}

/// How far a gate is open, 0 to 1.
fn open(v: f32) -> f32 {
    1.0 / (1.0 + libm::expf(-v))
}

/// The value of a float kept in 16 bits.
fn half(h: u16) -> f32 {
    let (e, m) = ((h >> 10 & 31) as u32, (h & 1023) as f32);
    let v = if e == 0 { m / 16_777_216.0 } else { (1024.0 + m) * f32::from_bits((e + 102) << 23) };
    if h >> 15 == 1 { -v } else { v }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Five seconds at 48 kHz: a buzz with a singer's vibrato, and one that climbs from 100 Hz.
    fn made() -> [Vec<f32>; 2] {
        let sum = |phase: f64, n: usize| (1..=n).map(|k| libm::sin(k as f64 * phase) / k as f64).sum::<f64>();
        let sung = |t: f64| 0.1 * (0.6 + 0.4 * libm::sin(2.0 * PI * 1.3 * t)) * sum(2.0 * PI * 220.0 * t + 0.9 * libm::sin(2.0 * PI * 5.5 * t), 20);
        let climbs = |t: f64| 0.2 * sum(2.0 * PI * (100.0 * t + 590.0 * t * t), 3);
        let all = |f: &dyn Fn(f64) -> f64| (0..240_000).map(|i| f(i as f64 / 48_000.0) as f32).collect();
        [all(&sung), all(&climbs)]
    }
    fn near(a: Option<(f64, f64)>, b: Option<(f64, f64)>, by: f64) {
        let ((a, b), (c, d)) = (a.unwrap(), b.unwrap());
        assert!((a - c).abs() < by && (b - d).abs() < by, "{a} {b}, {c} {d}");
    }

    #[test]
    fn the_networks_say_what_they_said_where_they_were_taught() {
        // Worked out in PyTorch with the same weights, before they were rounded to 16 bits.
        for (x, said) in made().iter().zip([(3.051, 1.562), (7.143, 3.419)]) {
            near(machine(x, 48_000.0), Some(said), 0.02);
        }
    }

    #[test]
    fn neither_level_nor_rate_nor_silence_changes_what_is_heard() {
        // One look long, so that it is heard from its start each time.
        let [x, _] = made();
        let x = &x[..200_000];
        let said = machine(x, 48_000.0);
        near(machine(&x.iter().map(|v| 0.01 * v).collect::<Vec<f32>>(), 48_000.0), said, 0.001);
        near(machine(&resample(x, 48_000.0, 44_100.0), 44_100.0), said, 0.1);
        let mut long = vec![0.0f32; 480_000];
        long.extend_from_slice(x);
        long.resize(2_000_000, 0.0);
        near(machine(&long, 48_000.0), said, 0.001);
    }

    #[test]
    fn a_short_sound_is_heard_and_silence_is_not() {
        let [x, _] = made();
        assert!(machine(&x[..9_000], 48_000.0).is_some_and(|(a, b)| a.is_finite() && b.is_finite()));
        assert_eq!(machine(&[], 48_000.0), None);
        assert_eq!(machine(&[0.0; 300_000], 48_000.0), None);
    }
}
