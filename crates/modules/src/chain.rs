//! A channel's live chain (docs/spec/rooms/desk.md): Utility first, then the added modules in
//! the order the user set (owner's decision, no fixed order). Phase 3 modules: Utility, EQ and
//! Compressor. Every buffer is made when a slot is set up; `process` allocates nothing.
//!
//! Slots keep their state when their settings change and their kind stays the same, so turning
//! a knob while playing never resets a filter or an envelope (engine rule 6).

extern crate alloc;
use alloc::vec::Vec;

use dsp_core::biquad::{Coeffs, Kind, Params, State};
use dsp_core::gain::db_to_lin;
use dsp_core::loudness::{k_filters, lufs, KState};

use crate::saturation::{Params as SatParams, Saturation};

pub const MAX_BANDS: usize = 8;
pub const MAX_NODES: usize = 8;
/// How long a gain change takes to arrive, so it never clicks (rescaled by rate).
pub const RAMP_MS: f64 = 10.0;

#[derive(Clone, Copy, Debug)]
pub struct Band {
    pub on: bool,
    pub coeffs: Coeffs,
}

pub struct Eq {
    pub bands: [Band; MAX_BANDS],
    pub n: usize,
    states: [[State; MAX_BANDS]; 2],
}

/// The compressor (draft pp. 48–50): one curve of nodes (input level → output level, in dB
/// relative to full scale and read as LUFS), a loudness detector over a sliding window
/// (momentary: 400 ms), and attack and release on the gain change.
pub struct Comp {
    pub nodes: [(f64, f64); MAX_NODES],
    pub n_nodes: usize,
    pub attack: f64,
    pub release: f64,
    pub out_gain_db: f64,
    k: (Coeffs, Coeffs),
    kstate: [KState; 2],
    window: Vec<f64>,
    at: usize,
    sum: f64,
    gain_db: f64,
    /// The last input loudness the detector read, for the window's operating point.
    pub last_in: f64,
    /// The last gain change applied, in dB.
    pub last_gain: f64,
}

pub enum Slot {
    /// `gain` is the target; `now` moves to it in a straight line over `left` samples, so a
    /// change never clicks. At rest on unity nothing is touched (bit-exact).
    Utility { gain: f64, now: f64, step: f64, left: usize, bypass: bool },
    Eq { eq: Eq, bypass: bool },
    Comp { comp: Comp, bypass: bool },
    /// Saturation (draft pp. 50–52). It keeps running when bypassed and passes its input on late
    /// by its latency, so bypass neither moves the timing nor clicks back in.
    Sat { sat: alloc::boxed::Box<Saturation>, bypass: bool, old: Option<alloc::boxed::Box<Saturation>>, fade: usize },
}

pub struct Chain {
    pub rate: f64,
    pub slots: Vec<Slot>,
}

fn coef(ms: f64, rate: f64) -> f64 {
    if ms <= 0.0 {
        0.0
    } else {
        libm::exp(-1.0 / (ms / 1000.0 * rate))
    }
}

impl Comp {
    pub fn new(rate: f64, window_ms: f64) -> Comp {
        let len = libm::round(window_ms / 1000.0 * rate) as usize;
        let mut window = Vec::new();
        window.resize(len.max(1), 0.0);
        Comp {
            nodes: [(0.0, 0.0); MAX_NODES],
            n_nodes: 0,
            attack: 0.0,
            release: 0.0,
            out_gain_db: 0.0,
            k: k_filters(rate),
            kstate: [KState::default(); 2],
            window,
            at: 0,
            sum: 0.0,
            gain_db: 0.0,
            last_in: -120.0,
            last_gain: 0.0,
        }
    }

    pub fn set_timing(&mut self, rate: f64, attack_ms: f64, release_ms: f64) {
        self.attack = coef(attack_ms, rate);
        self.release = coef(release_ms, rate);
    }

    /// The curve: straight lines between nodes (sorted by input), the diagonal outside them.
    pub fn curve(&self, x: f64) -> f64 {
        let n = self.n_nodes;
        if n == 0 {
            return x;
        }
        let first = self.nodes[0];
        if x <= first.0 {
            return x + (first.1 - first.0);
        }
        for i in 1..n {
            let (a, b) = (self.nodes[i - 1], self.nodes[i]);
            if x <= b.0 {
                let u = if b.0 > a.0 { (x - a.0) / (b.0 - a.0) } else { 1.0 };
                return a.1 + u * (b.1 - a.1);
            }
        }
        let last = self.nodes[n - 1];
        // Past the last node the last segment's slope continues.
        if n >= 2 {
            let prev = self.nodes[n - 2];
            let slope = if last.0 > prev.0 { (last.1 - prev.1) / (last.0 - prev.0) } else { 1.0 };
            last.1 + (x - last.0) * slope
        } else {
            x + (last.1 - last.0)
        }
    }

    fn process(&mut self, l: &mut [f32], r: Option<&mut [f32]>) {
        let len = self.window.len();
        let mut r = r;
        for i in 0..l.len() {
            // Detector: K-weighted power, channel powers summed (BS.1770), over the window.
            let xl = l[i] as f64;
            let kl = self.kstate[0].step(&self.k, xl);
            let mut p = kl * kl;
            if let Some(rr) = r.as_deref() {
                let kr = self.kstate[1].step(&self.k, rr[i] as f64);
                p += kr * kr;
            }
            self.sum += p - self.window[self.at];
            self.window[self.at] = p;
            self.at = if self.at + 1 == len { 0 } else { self.at + 1 };
            if self.at == 0 {
                // Once per window, sum again in index order, so rounding never builds up.
                let mut exact = 0.0;
                for w in self.window.iter() {
                    exact += *w;
                }
                self.sum = exact;
            }
            let ms = if self.sum > 0.0 { self.sum / len as f64 } else { 0.0 };
            let level = lufs(ms);
            let target = self.curve(level) - level;
            let c = if target < self.gain_db { self.attack } else { self.release };
            self.gain_db = target + (self.gain_db - target) * c;
            let g = db_to_lin(self.gain_db + self.out_gain_db);
            l[i] = (xl * g) as f32;
            if let Some(rr) = r.as_deref_mut() {
                rr[i] = (rr[i] as f64 * g) as f32;
            }
            self.last_in = level;
        }
        self.last_gain = self.gain_db;
    }
}

impl Eq {
    pub fn new() -> Eq {
        let flat = Coeffs { b0: 1.0, b1: 0.0, b2: 0.0, a1: 0.0, a2: 0.0 };
        Eq { bands: [Band { on: false, coeffs: flat }; MAX_BANDS], n: 0, states: [[State::default(); MAX_BANDS]; 2] }
    }

    fn process(&mut self, l: &mut [f32], r: Option<&mut [f32]>) {
        for b in 0..self.n {
            if !self.bands[b].on {
                continue;
            }
            let c = self.bands[b].coeffs;
            self.states[0][b].process(&c, l);
        }
        if let Some(r) = r {
            for b in 0..self.n {
                if !self.bands[b].on {
                    continue;
                }
                let c = self.bands[b].coeffs;
                self.states[1][b].process(&c, r);
            }
        }
    }
}

impl Default for Eq {
    fn default() -> Self {
        Eq::new()
    }
}

impl Chain {
    pub fn new(rate: f64) -> Chain {
        Chain { rate, slots: Vec::new() }
    }

    /// Keep the first `n` slots.
    pub fn truncate(&mut self, n: usize) {
        self.slots.truncate(n);
    }

    pub fn set_utility(&mut self, i: usize, gain_db: f64, bypass: bool) {
        let gain = db_to_lin(gain_db);
        let ramp = (libm::round(RAMP_MS / 1000.0 * self.rate) as usize).max(1);
        if let Some(Slot::Utility { gain: g, now, step, left, bypass: b }) = self.slots.get_mut(i) {
            if *g != gain {
                *g = gain;
                *left = ramp;
                *step = (gain - *now) / ramp as f64;
            }
            *b = bypass;
            return;
        }
        self.place(i, Slot::Utility { gain, now: gain, step: 0.0, left: 0, bypass });
    }

    pub fn set_eq(&mut self, i: usize, bypass: bool) {
        if let Some(Slot::Eq { bypass: b, .. }) = self.slots.get_mut(i) {
            *b = bypass;
            return;
        }
        self.place(i, Slot::Eq { eq: Eq::new(), bypass });
    }

    /// Set band `b` of the EQ in slot `i`; bands from `n` on are switched off.
    pub fn set_eq_band(&mut self, i: usize, b: usize, n: usize, kind: Kind, freq: f64, q: f64, gain_db: f64, on: bool) {
        let rate = self.rate;
        if let Some(Slot::Eq { eq, .. }) = self.slots.get_mut(i) {
            if b < MAX_BANDS {
                eq.bands[b] = Band { on, coeffs: Coeffs::new(Params { kind, freq, q, gain_db }, rate) };
            }
            eq.n = n.min(MAX_BANDS);
        }
    }

    pub fn set_comp(&mut self, i: usize, bypass: bool, attack_ms: f64, release_ms: f64, out_gain_db: f64, window_ms: f64) {
        let rate = self.rate;
        let fresh = !matches!(self.slots.get(i), Some(Slot::Comp { comp, .. }) if comp.window.len() == (libm::round(window_ms / 1000.0 * rate) as usize).max(1));
        if fresh {
            // A new measure window starts empty, but the gain change carries over so the
            // level does not jump mid-play.
            let carried = match self.slots.get(i) {
                Some(Slot::Comp { comp, .. }) => comp.gain_db,
                _ => 0.0,
            };
            let mut comp = Comp::new(rate, window_ms);
            comp.gain_db = carried;
            self.place(i, Slot::Comp { comp, bypass });
        }
        if let Some(Slot::Comp { comp, bypass: b }) = self.slots.get_mut(i) {
            *b = bypass;
            comp.set_timing(rate, attack_ms, release_ms);
            comp.out_gain_db = out_gain_db;
        }
    }

    pub fn set_comp_node(&mut self, i: usize, k: usize, n: usize, in_db: f64, out_db: f64) {
        if let Some(Slot::Comp { comp, .. }) = self.slots.get_mut(i) {
            if k < MAX_NODES {
                comp.nodes[k] = (in_db, out_db);
            }
            comp.n_nodes = n.min(MAX_NODES);
        }
    }

    /// Set the Saturation in slot `i`. A new quality builds a new one (its filters and latency
    /// change), which takes over the old one's histories and crossfades from it over 10 ms; any
    /// other change glides over 10 ms. This works out the curve and may allocate: call it from
    /// the page when the project changes, never from the AudioWorklet.
    pub fn set_sat(&mut self, i: usize, p: SatParams, bypass: bool) {
        let rate = self.rate;
        let ramp = (libm::round(RAMP_MS / 1000.0 * rate) as usize).max(1);
        if let Some(Slot::Sat { sat, bypass: b, old, fade }) = self.slots.get_mut(i) {
            if sat.same_quality(&p) {
                sat.set(p);
                *b = bypass;
                return;
            }
            let mut next = alloc::boxed::Box::new(Saturation::new(rate, p));
            next.take_history(sat);
            *old = Some(core::mem::replace(sat, next));
            *fade = ramp;
            *b = bypass;
            return;
        }
        let mut sat = alloc::boxed::Box::new(Saturation::new(rate, p));
        sat.start_bypassed(bypass);
        self.place(i, Slot::Sat { sat, bypass, old: None, fade: 0 });
    }

    /// How many samples late the chain's output is (Saturation's oversampling, bypassed or not).
    pub fn latency(&self) -> usize {
        self.slots.iter().map(|s| if let Slot::Sat { sat, .. } = s { sat.latency() } else { 0 }).sum()
    }

    fn place(&mut self, i: usize, s: Slot) {
        if i < self.slots.len() {
            self.slots[i] = s;
        } else {
            self.slots.push(s);
        }
    }

    /// Clear every filter and envelope, as at the start of a render.
    pub fn reset(&mut self) {
        for i in 0..self.slots.len() {
            self.reset_slot(i);
        }
    }

    /// Clear one slot's filters and envelope (a different module now sits there).
    pub fn reset_slot(&mut self, i: usize) {
        if let Some(s) = self.slots.get_mut(i) {
            match s {
                Slot::Utility { gain, now, left, .. } => {
                    *now = *gain;
                    *left = 0;
                }
                Slot::Eq { eq, .. } => eq.states = [[State::default(); MAX_BANDS]; 2],
                Slot::Comp { comp, .. } => {
                    comp.kstate = [KState::default(); 2];
                    for w in comp.window.iter_mut() {
                        *w = 0.0;
                    }
                    comp.at = 0;
                    comp.sum = 0.0;
                    comp.gain_db = 0.0;
                }
                Slot::Sat { sat, old, fade, .. } => {
                    sat.reset();
                    *old = None;
                    *fade = 0;
                }
            }
        }
    }

    /// Run the chain in place over a mono buffer, or a left and right pair.
    pub fn process(&mut self, l: &mut [f32], mut r: Option<&mut [f32]>) {
        for s in self.slots.iter_mut() {
            match s {
                Slot::Utility { gain, now, step, left, bypass } => {
                    if *bypass || (*left == 0 && *gain == 1.0) {
                        continue; // unity at rest is bit-exact: nothing is touched
                    }
                    for i in 0..l.len() {
                        if *left > 0 {
                            *left -= 1;
                            *now = if *left == 0 { *gain } else { *now + *step };
                        }
                        l[i] = (l[i] as f64 * *now) as f32;
                        if let Some(rr) = r.as_deref_mut() {
                            rr[i] = (rr[i] as f64 * *now) as f32;
                        }
                    }
                }
                Slot::Eq { eq, bypass } => {
                    if !*bypass {
                        eq.process(l, r.as_deref_mut());
                    }
                }
                Slot::Comp { comp, bypass } => {
                    if !*bypass {
                        comp.process(l, r.as_deref_mut());
                    }
                }
                Slot::Sat { sat, bypass, old, fade } => match old {
                    // The old one is dropped by the next setting or reset, never here.
                    Some(o) if *fade > 0 => {
                        // A new quality fades in over the old one, sample by sample.
                        sat.set_bypass(*bypass);
                        o.set_bypass(*bypass);
                        let n = (libm::round(RAMP_MS / 1000.0 * self.rate) as usize).max(1);
                        for i in 0..l.len() {
                            let xr = r.as_deref().map(|rr| rr[i]);
                            let (al, ar) = o.tick(l[i], xr);
                            let (bl, br) = sat.tick(l[i], xr);
                            let t = if *fade > 0 { *fade -= 1; 1.0 - *fade as f64 / n as f64 } else { 1.0 };
                            l[i] = (al as f64 + t * (bl as f64 - al as f64)) as f32;
                            if let Some(rr) = r.as_deref_mut() {
                                rr[i] = (ar as f64 + t * (br as f64 - ar as f64)) as f32;
                            }
                        }
                    }
                    _ => sat.process_as(l, r.as_deref_mut(), *bypass),
                },
            }
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;
    use std::vec::Vec as V;

    const RATE: f64 = 48_000.0;

    fn sine(freq: f64, amp: f64, n: usize) -> V<f32> {
        (0..n).map(|i| (amp * libm::sin(2.0 * core::f64::consts::PI * freq * i as f64 / RATE)) as f32).collect()
    }

    fn loudness(b: &[f32]) -> f64 {
        let k = k_filters(RATE);
        let mut s = KState::default();
        let w: V<f64> = b.iter().map(|x| s.step(&k, *x as f64)).collect();
        let tail = &w[w.len() / 2..];
        lufs(tail.iter().map(|x| x * x).sum::<f64>() / tail.len() as f64)
    }

    #[test]
    fn utility_at_unity_is_bit_exact_and_six_db_is_six_db() {
        let src = sine(440.0, 0.3, 4_800);
        let mut a = src.clone();
        let mut c = Chain::new(RATE);
        c.set_utility(0, 0.0, false);
        c.process(&mut a, None);
        assert_eq!(a.iter().map(|x| x.to_bits()).collect::<V<_>>(), src.iter().map(|x| x.to_bits()).collect::<V<_>>());
        c.set_utility(0, 6.0, false);
        let mut b = src.clone();
        c.process(&mut b, None);
        let ratio = b[1_000] / src[1_000];
        assert!((20.0f64 * libm::log10(ratio as f64) - 6.0).abs() < 1e-5);
    }

    #[test]
    fn a_utility_change_ramps_without_a_step_and_lands_exactly() {
        let mut c = Chain::new(RATE);
        c.set_utility(0, 0.0, false);
        let mut a = vec![0.5f32; 4_800];
        c.process(&mut a, None);
        c.set_utility(0, -12.0, false);
        let mut b = vec![0.5f32; 4_800];
        c.process(&mut b, None);
        let biggest = b.windows(2).fold(0f32, |m, w| m.max((w[1] - w[0]).abs()));
        assert!(biggest < 0.001, "step of {biggest}");
        assert_eq!(b[4_799], (0.5f64 * db_to_lin(-12.0)) as f32);
    }

    #[test]
    fn eq_bands_match_their_analytic_magnitude_and_bypass_is_bit_exact() {
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 6.0, true);
        let src = sine(1_000.0, 0.25, 48_000);
        let mut b = src.clone();
        c.process(&mut b, None);
        let peak = b[24_000..].iter().fold(0f32, |m, x| m.max(x.abs())) as f64;
        assert!((20.0f64 * libm::log10(peak / 0.25) - 6.0).abs() < 0.05);
        c.set_eq(0, true);
        let mut d = src.clone();
        c.process(&mut d, None);
        assert_eq!(d, src);
    }

    #[test]
    fn the_loudness_input_reads_a_reference_tone() {
        // A 1 kHz sine at −20 dBFS peak in one channel reads about −23 LUFS.
        let b = sine(1_000.0, 0.1, 96_000);
        assert!((loudness(&b) + 23.0).abs() < 0.15, "read {}", loudness(&b));
    }

    #[test]
    fn a_steady_tone_settles_at_the_level_the_curve_implies() {
        // 3:1 above −20: a tone at −11 LUFS should come out at −20 + 9/3 = −17 LUFS.
        let mut c = Chain::new(RATE);
        c.set_comp(0, false, 10.0, 100.0, 0.0, 400.0);
        c.set_comp_node(0, 0, 3, -60.0, -60.0);
        c.set_comp_node(0, 1, 3, -20.0, -20.0);
        c.set_comp_node(0, 2, 3, 0.0, -20.0 + 20.0 / 3.0);
        let amp = 0.1 * libm::pow(10.0, 12.0 / 20.0); // −23 + 12 = −11 LUFS
        let mut b = sine(1_000.0, amp, 48_000 * 3);
        c.process(&mut b, None);
        let out = loudness(&b[48_000..]);
        assert!((out + 17.0).abs() < 0.2, "settled at {out}");
    }

    #[test]
    fn a_bypassed_saturation_passes_its_input_on_late_by_its_latency_bit_exact() {
        let mut c = Chain::new(RATE);
        let p = crate::saturation::Params { amount: 80.0, quality: 2, ..crate::saturation::DEFAULTS };
        c.set_sat(0, p, true);
        let lat = c.latency();
        assert_eq!(lat, crate::saturation::latency(2));
        let src = sine(330.0, 0.4, 4_800);
        let mut a = src.clone();
        c.process(&mut a, None);
        assert!(a[..lat].iter().all(|x| *x == 0.0));
        assert_eq!(&a[lat..], &src[..src.len() - lat]);
        // Another quality is a new module, with its own latency; Eco has none.
        c.set_sat(0, crate::saturation::Params { quality: 0, ..p }, false);
        assert_eq!(c.latency(), 0);
    }

    #[test]
    fn a_new_quality_while_playing_fades_in_without_a_gap() {
        let p = crate::saturation::Params { amount: 50.0, quality: 1, ..crate::saturation::DEFAULTS };
        let mut c = Chain::new(RATE);
        c.set_sat(0, p, false);
        let mut a = sine(220.0, 0.25, 4_800);
        c.process(&mut a, None);
        c.set_sat(0, crate::saturation::Params { quality: 3, ..p }, false);
        let mut b = sine(220.0, 0.25, 9_600)[4_800..].to_vec();
        c.process(&mut b, None);
        let joined: V<f32> = a.iter().chain(b.iter()).copied().collect();
        let worst = joined[1_000..].windows(2).fold(0f32, |m, w| m.max((w[1] - w[0]).abs()));
        // A 220 Hz sine at 0.25 moves about 0.0072 a sample; a dropout or a restart would be ~0.25.
        assert!(worst < 0.02, "step of {worst}");
        let quiet = b[..64].iter().fold(0f32, |m, x| m.max(x.abs()));
        assert!(quiet > 0.1, "a gap after the change: {quiet}");
    }

    #[test]
    fn switching_bypass_glides() {
        let p = crate::saturation::Params { amount: 95.0, hardness: 1.0, quality: 1, ..crate::saturation::DEFAULTS };
        let mut c = Chain::new(RATE);
        c.set_sat(0, p, false);
        let mut a = sine(110.0, 0.5, 4_800);
        c.process(&mut a, None);
        c.set_sat(0, p, true);
        let mut b = sine(110.0, 0.5, 9_600)[4_800..].to_vec();
        c.process(&mut b, None);
        let joined: V<f32> = a.iter().chain(b.iter()).copied().collect();
        let worst = joined[1_000..].windows(2).fold(0f32, |m, w| m.max((w[1] - w[0]).abs()));
        assert!(worst < 0.05, "step of {worst}");
    }
}
