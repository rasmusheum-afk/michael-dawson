//! Reverb, the Hall engine (draft pp. 63–67; docs/spec/modules/reverb.md). Phase 3 builds one
//! of the four engines: the late tail. Its core is a feedback delay network with an orthogonal
//! feedback matrix (16 lines, Hadamard) and mutually prime delay lengths (distinct primes), as
//! p. 64 says. All processing is 64-bit; the delay lengths and input signs come from the seed in
//! the recipe, so the same recipe renders the same bits. It runs on the rendered path: a render
//! covers the input plus a tail of up to 20 s that ends on a smooth fade (p. 67).

extern crate alloc;
use alloc::vec::Vec;
use dsp_core::signal::Rng;

pub const LINES: usize = 16;
/// The longest tail the graph must carry (p. 67).
pub const MAX_TAIL_S: f64 = 20.0;
/// Hall's Decay dial range in seconds (p. 64).
pub const MIN_DECAY_S: f64 = 0.3;
pub const MAX_DECAY_S: f64 = 20.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hall {
    /// RT60, the time the tail takes to fall by 60 dB.
    pub decay_s: f64,
    /// Echo density, 0 to 1: how much the input is diffused before the network.
    pub density: f64,
    /// 0 to 500 ms.
    pub predelay_ms: f64,
    /// Wet share, 0 (dry) to 1 (wet only).
    pub mix: f64,
    pub seed: u64,
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo { lo } else if v > hi { hi } else { v }
}

impl Hall {
    /// The settings held to their ranges, so no value can ask for a huge buffer.
    pub fn clamped(&self) -> Hall {
        Hall {
            decay_s: clamp(self.decay_s, MIN_DECAY_S, MAX_DECAY_S),
            density: clamp(self.density, 0.0, 1.0),
            predelay_ms: clamp(self.predelay_ms, 0.0, 500.0),
            mix: clamp(self.mix, 0.0, 1.0),
            seed: self.seed,
        }
    }
}

/// How many samples the tail adds after the input: one and a half decays plus the pre-delay,
/// never more than 20 s.
pub fn tail_len(h: &Hall, rate: f64) -> usize {
    let h = h.clamped();
    let s = h.decay_s * 1.5 + h.predelay_ms / 1000.0;
    libm::round((if s < MAX_TAIL_S { s } else { MAX_TAIL_S }) * rate) as usize
}

fn is_prime(n: usize) -> bool {
    if n < 2 {
        return false;
    }
    let mut d = 2;
    while d * d <= n {
        if n % d == 0 {
            return false;
        }
        d += 1;
    }
    true
}

/// Sixteen distinct primes spread from about 29 to 97 ms, jittered by the seed.
fn delay_lengths(rate: f64, rng: &mut Rng) -> [usize; LINES] {
    let mut out = [0usize; LINES];
    for i in 0..LINES {
        let u = i as f64 / (LINES - 1) as f64;
        let ms = 29.0 + 68.0 * u + 2.0 * rng.next_f64();
        let mut n = libm::round(ms / 1000.0 * rate) as usize;
        while !is_prime(n) || out[..i].contains(&n) {
            n += 1;
        }
        out[i] = n;
    }
    out
}

/// In-place fast Walsh–Hadamard transform, scaled to be orthogonal.
fn hadamard(v: &mut [f64; LINES]) {
    let mut h = 1;
    while h < LINES {
        let mut i = 0;
        while i < LINES {
            for j in i..i + h {
                let (a, b) = (v[j], v[j + h]);
                v[j] = a + b;
                v[j + h] = a - b;
            }
            i += h * 2;
        }
        h *= 2;
    }
    for x in v.iter_mut() {
        *x *= 0.25; // 1 / sqrt(16)
    }
}

struct Allpass {
    buf: Vec<f64>,
    at: usize,
    g: f64,
}

impl Allpass {
    fn new(len: usize, g: f64) -> Allpass {
        let mut buf = Vec::new();
        buf.resize(len.max(1), 0.0);
        Allpass { buf, at: 0, g }
    }
    fn step(&mut self, x: f64) -> f64 {
        let d = self.buf[self.at];
        let v = x + self.g * d;
        self.buf[self.at] = v;
        self.at = if self.at + 1 == self.buf.len() { 0 } else { self.at + 1 };
        d - self.g * v
    }
}

/// Render `inp` (mono, or left and right) through the Hall into `out`, which must be
/// `inp.len() + tail_len` long (one or two channels to match). Returns false and writes nothing
/// when the lengths do not fit.
pub fn render(h: &Hall, rate: f64, in_l: &[f32], in_r: Option<&[f32]>, out_l: &mut [f32], out_r: Option<&mut [f32]>) -> bool {
    let h = &h.clamped();
    let n_in = in_l.len();
    let n = n_in + tail_len(h, rate);
    if out_l.len() != n || in_r.map_or(false, |r| r.len() != n_in) || out_r.as_ref().map_or(false, |r| r.len() != n) {
        return false;
    }
    let mut rng = Rng::new(h.seed);
    let lens = delay_lengths(rate, &mut rng);
    let mut lines: Vec<Vec<f64>> = Vec::new();
    let mut at = [0usize; LINES];
    let mut gain = [0f64; LINES];
    let mut sign = [0f64; LINES];
    for i in 0..LINES {
        let mut b = Vec::new();
        b.resize(lens[i], 0.0);
        lines.push(b);
        gain[i] = libm::pow(10.0, -3.0 * lens[i] as f64 / (h.decay_s * rate));
        sign[i] = if rng.next_f64() < 0.0 { -1.0 } else { 1.0 };
    }
    // Gentle damping inside the loop: a one-pole low-pass near 7 kHz, rescaled by rate.
    let damp = libm::exp(-2.0 * core::f64::consts::PI * 7_000.0 / rate);
    let mut lp = [0f64; LINES];
    // Input diffusion: four allpasses per side, 1 to 12 ms, gain set by Density.
    let g = 0.7 * h.density;
    let mut diff: Vec<Allpass> = Vec::new();
    for _ in 0..8 {
        let ms = 1.0 + 11.0 * (0.5 + 0.5 * rng.next_f64());
        diff.push(Allpass::new(libm::round(ms / 1000.0 * rate) as usize, g));
    }
    let pd = libm::round(h.predelay_ms / 1000.0 * rate) as usize;
    let mut pre_l: Vec<f64> = Vec::new();
    let mut pre_r: Vec<f64> = Vec::new();
    pre_l.resize(pd + 1, 0.0);
    pre_r.resize(pd + 1, 0.0);
    let mut pat = 0usize;
    // Wet level: the network's output sums eight lines per side.
    let wet = h.mix * 0.35;
    let dry = 1.0 - h.mix;
    let stereo = out_r.is_some();
    let mut out_r = out_r;
    let fade = {
        let f = libm::round(rate) as usize; // up to one second
        let t = n - n_in;
        if f < t / 4 { f } else { t / 4 }
    };
    let mut v = [0f64; LINES];
    for k in 0..n {
        let xl = if k < n_in { in_l[k] as f64 } else { 0.0 };
        let xr = if k < n_in { in_r.map_or(xl, |r| r[k] as f64) } else { 0.0 };
        pre_l[pat] = xl;
        pre_r[pat] = xr;
        pat = if pat + 1 == pre_l.len() { 0 } else { pat + 1 };
        let (mut dl, mut dr) = (pre_l[pat], pre_r[pat]);
        for j in 0..4 {
            dl = diff[j].step(dl);
            dr = diff[j + 4].step(dr);
        }
        let mut yl = 0.0;
        let mut yr = 0.0;
        for i in 0..LINES {
            let y = lines[i][at[i]];
            if i % 2 == 0 {
                yl += sign[i] * y;
            } else {
                yr += sign[i] * y;
            }
            lp[i] = y + (lp[i] - y) * damp;
            v[i] = lp[i] * gain[i];
        }
        hadamard(&mut v);
        for i in 0..LINES {
            let input = if i % 2 == 0 { dl } else { dr };
            lines[i][at[i]] = v[i] + sign[i] * input;
            at[i] = if at[i] + 1 == lens[i] { 0 } else { at[i] + 1 };
        }
        // The tail ends on a raised-cosine fade over its last second (or quarter), never a cut.
        let left = n - k;
        let env = if left <= fade { 0.5 - 0.5 * libm::cos(core::f64::consts::PI * (left - 1) as f64 / fade as f64) } else { 1.0 };
        let (ol, or) = if stereo { (dry * xl + wet * yl, dry * xr + wet * yr) } else { (dry * xl + wet * 0.5 * (yl + yr), 0.0) };
        out_l[k] = (ol * env) as f32;
        if let Some(r) = out_r.as_deref_mut() {
            r[k] = (or * env) as f32;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;

    fn hall(decay: f64) -> Hall {
        Hall { decay_s: decay, density: 0.7, predelay_ms: 0.0, mix: 1.0, seed: 7 }
    }

    fn impulse(rate: f64, h: &Hall) -> (vec::Vec<f32>, vec::Vec<f32>) {
        let mut x = vec![0f32; 4_800];
        x[0] = 1.0;
        let n = x.len() + tail_len(h, rate);
        let (mut l, mut r) = (vec![0f32; n], vec![0f32; n]);
        assert!(render(h, rate, &x, Some(&x), &mut l, Some(&mut r)));
        (l, r)
    }

    fn energy_db(a: &[f32]) -> f64 {
        10.0 * libm::log10(a.iter().map(|x| (*x as f64) * (*x as f64)).sum::<f64>() / a.len() as f64 + 1e-30)
    }

    #[test]
    fn the_tail_decays_at_the_set_rate_at_both_rates() {
        for rate in [44_100.0, 48_000.0] {
            let (l, _) = impulse(rate, &hall(2.0));
            // Compare 100 ms windows half a second apart: 60 dB per 2 s is 15 dB per 0.5 s.
            let w = (rate * 0.1) as usize;
            let a = energy_db(&l[(rate * 0.5) as usize..][..w]);
            let b = energy_db(&l[(rate * 1.0) as usize..][..w]);
            assert!(((a - b) - 15.0).abs() < 3.0, "fell {} dB at {rate}", a - b);
        }
    }

    #[test]
    fn the_tail_never_passes_20_s_and_ends_without_a_click() {
        let h = hall(20.0);
        assert_eq!(tail_len(&h, 48_000.0), 20 * 48_000);
        let (l, r) = impulse(8_000.0, &h);
        assert_eq!(l.len(), 4_800 + 20 * 8_000);
        assert_eq!(*l.last().unwrap(), 0.0);
        let tail = &l[l.len() - 8_000..];
        let step = tail.windows(2).fold(0f32, |m, w| m.max((w[1] - w[0]).abs()));
        let peak = l.iter().fold(0f32, |m, x| m.max(x.abs()));
        assert!(step < peak * 0.05, "step {step} against peak {peak}");
        assert_eq!(*r.last().unwrap(), 0.0);
    }

    #[test]
    fn the_same_recipe_renders_the_same_bits_and_the_seed_changes_them() {
        let (a, _) = impulse(48_000.0, &hall(1.0));
        let (b, _) = impulse(48_000.0, &hall(1.0));
        assert_eq!(a, b);
        let other = Hall { seed: 8, ..hall(1.0) };
        let (c, _) = impulse(48_000.0, &other);
        assert_ne!(a, c);
    }

    #[test]
    fn left_and_right_are_decorrelated_and_mismatched_lengths_are_refused() {
        let (l, r) = impulse(48_000.0, &hall(1.5));
        let (mut lr, mut ll, mut rr) = (0.0, 0.0, 0.0);
        for i in 4_800..48_000 {
            lr += l[i] as f64 * r[i] as f64;
            ll += l[i] as f64 * l[i] as f64;
            rr += r[i] as f64 * r[i] as f64;
        }
        assert!((lr / libm::sqrt(ll * rr)).abs() < 0.3);
        let mut out = vec![0f32; 10];
        assert!(!render(&hall(1.0), 48_000.0, &[0.0; 4], None, &mut out, None));
        assert!(out.iter().all(|x| *x == 0.0));
    }
}
