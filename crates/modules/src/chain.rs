//! A channel's live chain (docs/spec/rooms/desk.md): Utility first, then the added modules in
//! the order the user set (owner's decision, no fixed order). Phase 3 modules: Utility, EQ and
//! Compressor. Every buffer is made when a slot is set up; `process` allocates nothing.
//!
//! Slots keep their state when their settings change and their kind stays the same, so turning
//! a knob while playing never resets a filter or an envelope (engine rule 6).

extern crate alloc;
use alloc::vec::Vec;

use dsp_core::biquad::{Coeffs, Kind, Params, Shape, State};
use dsp_core::gain::db_to_lin;
use dsp_core::loudness::{k_filters, lufs, KState};

use crate::loom_comp::{Loom, Params as LoomParams};
use crate::saturation::{Params as SatParams, Saturation};

/// The EQ's eight points, plus one for the Sweep's imagined cut (design chat p. 110).
pub const MAX_BANDS: usize = 9;
pub const MAX_NODES: usize = 8;
/// How long a gain change takes to arrive, so it never clicks (rescaled by rate).
pub const RAMP_MS: f64 = 10.0;

/// Where an EQ point acts (design chat p. 109, owner): on both sides alike, or as a strictly
/// complementary pair. A Mid point moves the Mid by its gain and the Side by the opposite gain,
/// with the same shape, frequency and width; Side, Left and Right likewise. A low or high cut
/// has no gain to mirror, so it acts on its one image only.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Place {
    Stereo,
    Mid,
    Side,
    Left,
    Right,
}

/// A dynamic point (chat p. 109): it moves from its resting gain by its Range while the sound
/// of its own band, in its own image, is louder (or quieter) than its Threshold.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Dynamic {
    Static,
    Louder,
    Quieter,
}

#[derive(Clone, Copy, Debug)]
pub struct Band {
    pub on: bool,
    pub coeffs: Coeffs,
    /// The opposite gain, for the other half of a pair.
    pub comp: Coeffs,
    pub shape: Shape,
    pub kind: Kind,
    pub gain_db: f64,
    pub place: Place,
    pub dynamic: Dynamic,
    pub threshold_db: f64,
    pub range_db: f64,
    det: Coeffs,
    det_st: State,
    env: f64,
    glide: f64,
    /// The gain the band runs at now (its resting gain plus the dynamic move).
    pub gain_now: f64,
}

impl Band {
    fn flat(rate: f64) -> Band {
        let shape = Shape::new(Kind::Peaking, 1_000.0, 1.0, rate);
        let flat = Coeffs { b0: 1.0, b1: 0.0, b2: 0.0, a1: 0.0, a2: 0.0 };
        Band { on: false, coeffs: flat, comp: flat, shape, kind: Kind::Peaking, gain_db: 0.0, place: Place::Stereo, dynamic: Dynamic::Static, threshold_db: -30.0, range_db: 0.0, det: flat, det_st: State::default(), env: 0.0, glide: 0.0, gain_now: 0.0 }
    }

    fn has_gain(&self) -> bool {
        matches!(self.kind, Kind::Peaking | Kind::LowShelf | Kind::HighShelf)
    }

    fn moves(&self) -> bool {
        self.dynamic != Dynamic::Static && self.has_gain()
    }
}

pub struct Eq {
    pub bands: [Band; MAX_BANDS],
    pub n: usize,
    states: [[State; MAX_BANDS]; 2],
    /// Detector timing (10 ms attack and 120 ms release, the Graph EQ demo's; a 20 ms glide) and how often
    /// a moving band's coefficients are worked out again (about 0.33 ms), at the chain's rate.
    att: f64,
    rel: f64,
    glide: f64,
    step: usize,
    tick: usize,
}

/// What the compressor's detector reads (owner's notes, 2026-12-09): loudness (K-weighted power,
/// channel powers summed, BS.1770), RMS (plain power, the mean of the channels' powers) or peak
/// (the largest sample of either channel), each over its sliding window.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Detector {
    Loudness,
    Rms,
    Peak,
}

impl Detector {
    pub fn from_code(c: u32) -> Option<Detector> {
        match c {
            0 => Some(Detector::Loudness),
            1 => Some(Detector::Rms),
            2 => Some(Detector::Peak),
            _ => None,
        }
    }
}

/// The compressor (draft pp. 48–50): one curve of nodes (input level → output level, in dB
/// relative to full scale: LUFS for loudness, dBFS for RMS and peak), a detector over a sliding
/// window, and attack and release on the gain change.
pub struct Comp {
    pub detector: Detector,
    /// Peak: a falling run of (value, sample number) whose front is the window's largest sample,
    /// kept in a ring as long as the window, so it never allocates while playing.
    qv: Vec<f64>,
    qi: Vec<u64>,
    qhead: usize,
    qlen: usize,
    n: u64,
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
    /// The Compressor after the owner's LUFS compressor and gate artifact (`loom_comp`). Late by
    /// its longest lookahead whatever the setting, bypassed or not, so neither a new lookahead
    /// nor switching moves the timing; it glides in and out.
    Loom { comp: alloc::boxed::Box<Loom>, bypass: bool },
}

pub struct Chain {
    pub rate: f64,
    pub slots: Vec<Slot>,
    /// Auto-gain after each slot, where it is switched on (owner's notes, 2026-12-10).
    pub gains: Vec<Option<AutoGain>>,
}

/// How long auto-gain takes to follow a new level: a one-pole glide with this time constant.
pub const AUTO_GAIN_GLIDE_S: f64 = 0.4;
/// Switched off, it goes back to unity faster, but still without a jump.
const AG_LEAVE_S: f64 = 0.05;
/// The momentary window (BS.1770): 400 ms, measured every 100 ms.
const AG_HOPS: usize = 4;
const AG_HOP_S: f64 = 0.1;
/// The module runs in pieces of at most this many samples, so the input measured ahead of the
/// output never needs more room than `AG_PENDING` hops.
const AG_CHUNK: usize = 2_048;
const AG_PENDING: usize = 64;
/// Auto-gain never moves the level by more than this (the same bound as on rendered effects).
const AG_MAX_DB: f64 = dsp_core::loudness::MATCH_MAX_DB;
/// After a reset or a change of setting, this many blocks (1 s) are matched one by one while the
/// module settles; only the blocks after them are summed into the one gain.
const AG_SETTLE: usize = 10;

/// Auto-gain after a live module (owner's notes, 2026-12-10): the module's output is held as
/// loud as its input, by one gain per setting, as in the owner's LUFS compressor artifact:
/// sqrt(ΣE_in / ΣE_out) over the whole song, E being the K-weighted power (channel powers summed).
/// The module's own movement (a compressor's leveling) is kept and only its average level is
/// matched. That gain is measured offline over the whole song (`measured`, read after a render
/// that started from a reset) and given back with `set_value(.., fixed)`; playback and every
/// render then use it as it is. Until it is known for the current setting, a stand-in follows the
/// song as it plays: momentary blocks (400 ms every 100 ms) whose input is above the absolute
/// gate (−70 LUFS), matched one by one for the first second after a reset or a change of setting
/// (`AG_SETTLE`), then summed. The gain glides to each new value (`AUTO_GAIN_GLIDE_S`), never
/// jumps, and glides back to unity before it is switched off, so a change of setting is heard as
/// a change of sound, never only as a change of level, and nothing clicks. Every buffer is made
/// here; `measure_in` and `apply` allocate nothing.
pub struct AutoGain {
    k: (Coeffs, Coeffs),
    kin: [KState; 2],
    kout: [KState; 2],
    hop: usize,
    acc_in: f64,
    n_in: usize,
    acc_out: f64,
    n_out: usize,
    pending: [f64; AG_PENDING],
    p_head: usize,
    p_len: usize,
    ring_in: [f64; AG_HOPS],
    ring_out: [f64; AG_HOPS],
    ring_at: usize,
    filled: usize,
    /// The gated blocks' mean energies since the last change of setting, in and out.
    sum_in: f64,
    sum_out: f64,
    blocks: usize,
    /// Blocks still to be matched one by one before summing starts.
    settle: usize,
    /// Every sample's K-weighted power since the last reset, in and out (before the gain): the
    /// whole-song measure.
    all_in: f64,
    all_out: f64,
    /// The target was given (the measured value), so the stand-in does not move it.
    fixed: bool,
    /// Switched off: gliding back to unity, then gone.
    pub leaving: bool,
    target: f64,
    now: f64,
    glide: f64,
    leave_glide: f64,
    /// Nothing has played since the last reset, so a value given now is where the gain starts.
    fresh: bool,
    /// Samples the module's output is late by (its latency), and how many it has put out since
    /// the last reset: its first `late` samples came from before its input began, so they are not
    /// measured, and each block of output is measured against the block of input it came from.
    pub late: usize,
    out_n: usize,
    /// The module is bypassed: nothing is measured and the gain glides out with the module's
    /// own bypass glide (`b` from 1 to 0 over `b_left` more samples), and back in when it returns.
    pub bypassed: bool,
    b: f64,
    b_step: f64,
    b_left: usize,
}

impl AutoGain {
    pub fn new(rate: f64) -> AutoGain {
        AutoGain {
            k: k_filters(rate),
            kin: [KState::default(); 2],
            kout: [KState::default(); 2],
            hop: (libm::round(AG_HOP_S * rate) as usize).max(1),
            acc_in: 0.0,
            n_in: 0,
            acc_out: 0.0,
            n_out: 0,
            pending: [0.0; AG_PENDING],
            p_head: 0,
            p_len: 0,
            ring_in: [0.0; AG_HOPS],
            ring_out: [0.0; AG_HOPS],
            ring_at: 0,
            filled: 0,
            sum_in: 0.0,
            sum_out: 0.0,
            blocks: 0,
            settle: AG_SETTLE,
            all_in: 0.0,
            all_out: 0.0,
            fixed: false,
            leaving: false,
            target: 1.0,
            now: 1.0,
            glide: coef(AUTO_GAIN_GLIDE_S * 1000.0, rate),
            leave_glide: coef(AG_LEAVE_S * 1000.0, rate),
            fresh: true,
            late: 0,
            out_n: 0,
            bypassed: false,
            b: 1.0,
            b_step: 0.0,
            b_left: 0,
        }
    }

    /// Start over, as at the start of a render or after a jump.
    pub fn reset(&mut self) {
        self.kin = [KState::default(); 2];
        self.kout = [KState::default(); 2];
        self.acc_in = 0.0;
        self.n_in = 0;
        self.acc_out = 0.0;
        self.n_out = 0;
        self.p_head = 0;
        self.p_len = 0;
        self.ring_in = [0.0; AG_HOPS];
        self.ring_out = [0.0; AG_HOPS];
        self.ring_at = 0;
        self.filled = 0;
        self.sum_in = 0.0;
        self.sum_out = 0.0;
        self.blocks = 0;
        self.settle = AG_SETTLE;
        self.all_in = 0.0;
        self.all_out = 0.0;
        self.out_n = 0;
        self.b = if self.bypassed { 0.0 } else { 1.0 };
        self.b_left = 0;
        // A given value is kept (the same setting is still there); a stand-in starts over.
        if !self.fixed {
            self.target = 1.0;
            self.now = 1.0;
        } else {
            self.now = self.target;
        }
        self.fresh = true;
    }

    /// The gain for this setting, linear. `fixed`: the measured value, used as it is from now
    /// on. Otherwise a starting point for the stand-in, used only if nothing has played since
    /// the last reset (a value from before the setting changed is closer than unity).
    pub fn set_value(&mut self, lin: f64, fixed: bool) {
        let lim = db_to_lin(AG_MAX_DB);
        let g = if lin.is_finite() && lin > 0.0 { lin.clamp(1.0 / lim, lim) } else { 1.0 };
        if self.leaving {
            return;
        }
        self.fixed = fixed;
        if fixed || self.fresh {
            self.target = g;
        }
        if self.fresh {
            self.now = g;
        }
    }

    /// Glide back to unity, then the slot is left alone (see `Chain::set_auto_gain`).
    pub fn leave(&mut self) {
        self.leaving = true;
        self.fixed = true;
        self.target = 1.0;
    }

    /// The gain this module needs, in dB, from everything measured since the last reset; NaN
    /// when nothing was heard.
    pub fn measured(&self) -> f64 {
        if self.all_in > 1e-20 && self.all_out > 1e-20 {
            let db = 10.0 * libm::log10(self.all_in / self.all_out);
            db.clamp(-AG_MAX_DB, AG_MAX_DB)
        } else {
            f64::NAN
        }
    }

    /// The module's settings changed: until its measured value comes, the stand-in matches from
    /// here on, gliding from the gain heard now.
    pub fn restart(&mut self) {
        self.sum_in = 0.0;
        self.sum_out = 0.0;
        self.blocks = 0;
        self.settle = AG_SETTLE;
        if !self.leaving {
            self.fixed = false;
        }
    }

    /// The gain applied now, in dB (0 at rest), for the module's window.
    pub fn db(&self) -> f64 {
        20.0 * libm::log10(self.now)
    }

    /// The module was bypassed or brought back: the gain glides out or in over `ramp` samples,
    /// with the module's own bypass glide, from where it is. Back in, the measure starts again in
    /// step with the module's lateness: what it heard before the bypass is not matched against
    /// what comes out now.
    pub fn follow_bypass(&mut self, bypassed: bool, ramp: usize) {
        if bypassed == self.bypassed {
            return;
        }
        self.bypassed = bypassed;
        let to = if bypassed { 0.0 } else { 1.0 };
        if self.fresh {
            // Nothing has played since the last reset: there is nothing to glide from.
            self.b = to;
            self.b_left = 0;
        } else {
            let ramp = ramp.max(1);
            self.b_step = (to - self.b) / ramp as f64;
            self.b_left = ramp;
        }
        if !bypassed {
            self.kin = [KState::default(); 2];
            self.kout = [KState::default(); 2];
            self.acc_in = 0.0;
            self.n_in = 0;
            self.acc_out = 0.0;
            self.n_out = 0;
            self.p_head = 0;
            self.p_len = 0;
            self.out_n = 0;
        }
    }

    /// One sample's glide: `now` toward the target, the bypass glide on; the gain to apply.
    #[inline]
    fn step_gain(&mut self) -> f64 {
        // Glide, never jump; within a millionth is exactly there, so unity is reached and left.
        let k = if self.leaving { self.leave_glide } else { self.glide };
        self.now = self.target + k * (self.now - self.target);
        if libm::fabs(self.now - self.target) < 1e-6 {
            self.now = self.target;
        }
        if self.b_left > 0 {
            self.b_left -= 1;
            self.b = if self.b_left == 0 { if self.bypassed { 0.0 } else { 1.0 } } else { self.b + self.b_step };
        }
        if self.b == 1.0 {
            self.now
        } else {
            1.0 + self.b * (self.now - 1.0)
        }
    }

    /// While the module is bypassed: nothing is measured, and the gain glides out; once it is
    /// out, the output is not touched (bit-exact). It has played, so bringing the module back
    /// glides the gain in.
    pub fn hold(&mut self, l: &mut [f32], mut r: Option<&mut [f32]>) {
        for i in 0..l.len() {
            self.fresh = false;
            let g = self.step_gain();
            if g != 1.0 {
                l[i] = (l[i] as f64 * g) as f32;
                if let Some(rr) = r.as_deref_mut() {
                    rr[i] = (rr[i] as f64 * g) as f32;
                }
            }
        }
    }

    /// Measure the module's input, before it runs.
    pub fn measure_in(&mut self, l: &[f32], r: Option<&[f32]>) {
        for i in 0..l.len() {
            let a = self.kin[0].step(&self.k, l[i] as f64);
            let mut e = a * a;
            if let Some(rr) = r {
                let b = self.kin[1].step(&self.k, rr[i] as f64);
                e += b * b;
            }
            self.acc_in += e;
            self.all_in += e;
            self.n_in += 1;
            if self.n_in == self.hop {
                if self.p_len < AG_PENDING {
                    let at = (self.p_head + self.p_len) % AG_PENDING;
                    self.pending[at] = self.acc_in;
                    self.p_len += 1;
                }
                self.acc_in = 0.0;
                self.n_in = 0;
            }
        }
    }

    /// Measure the module's output and hold it as loud as its input, in place.
    pub fn apply(&mut self, l: &mut [f32], mut r: Option<&mut [f32]>) {
        for i in 0..l.len() {
            if self.out_n < self.late {
                // From before the module's input began (its latency): not measured.
                self.out_n += 1;
            } else {
                let a = self.kout[0].step(&self.k, l[i] as f64);
                let mut e = a * a;
                if let Some(rr) = r.as_deref() {
                    let b = self.kout[1].step(&self.k, rr[i] as f64);
                    e += b * b;
                }
                self.acc_out += e;
                self.all_out += e;
                self.n_out += 1;
                if self.n_out == self.hop {
                    let hop_in = if self.p_len > 0 {
                        let v = self.pending[self.p_head];
                        self.p_head = (self.p_head + 1) % AG_PENDING;
                        self.p_len -= 1;
                        v
                    } else {
                        0.0
                    };
                    self.ring_in[self.ring_at] = hop_in;
                    self.ring_out[self.ring_at] = self.acc_out;
                    self.ring_at = (self.ring_at + 1) % AG_HOPS;
                    if self.filled < AG_HOPS {
                        self.filled += 1;
                    }
                    self.acc_out = 0.0;
                    self.n_out = 0;
                    // In a fixed order: the window's hops, oldest first.
                    let (mut si, mut so) = (0.0, 0.0);
                    for k in 0..AG_HOPS {
                        let j = (self.ring_at + k) % AG_HOPS;
                        si += self.ring_in[j];
                        so += self.ring_out[j];
                    }
                    let n = (self.filled * self.hop) as f64;
                    let (bi, bo) = (si / n, so / n);
                    // A block whose input is below the gate counts for nothing; an output held below
                    // it (a module that silenced it) is not made up.
                    let mut to = None;
                    if !self.fixed && lufs(bi) > -70.0 {
                        if self.settle > 0 {
                            self.settle -= 1;
                            if lufs(bo) > -70.0 {
                                to = Some(libm::sqrt(bi / bo));
                            }
                        } else {
                            self.sum_in += bi;
                            self.sum_out += bo;
                            self.blocks += 1;
                            if lufs(self.sum_out / self.blocks as f64) > -70.0 {
                                to = Some(libm::sqrt(self.sum_in / self.sum_out));
                            }
                        }
                    }
                    if let Some(t) = to {
                        let lim = db_to_lin(AG_MAX_DB);
                        self.target = t.clamp(1.0 / lim, lim);
                    }
                }
            }
            self.fresh = false;
            let g = self.step_gain();
            l[i] = (l[i] as f64 * g) as f32;
            if let Some(rr) = r.as_deref_mut() {
                rr[i] = (rr[i] as f64 * g) as f32;
            }
        }
    }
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
        Comp::with_detector(rate, window_ms, Detector::Loudness)
    }

    pub fn with_detector(rate: f64, window_ms: f64, detector: Detector) -> Comp {
        let len = libm::round(window_ms / 1000.0 * rate) as usize;
        let mut window = Vec::new();
        window.resize(len.max(1), 0.0);
        let (mut qv, mut qi) = (Vec::new(), Vec::new());
        if detector == Detector::Peak {
            qv.resize(len.max(1), 0.0);
            qi.resize(len.max(1), 0);
        }
        Comp {
            detector,
            qv,
            qi,
            qhead: 0,
            qlen: 0,
            n: 0,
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

    /// The peak detector: push this sample's size, drop what left the window, read the largest.
    fn peak(&mut self, x: f64) -> f64 {
        let cap = self.qv.len();
        let len = self.window.len() as u64;
        // The front leaves the window first, so the ring never holds more than `len` entries.
        if self.qlen > 0 && self.n >= len && self.qi[self.qhead] <= self.n - len {
            self.qhead = (self.qhead + 1) % cap;
            self.qlen -= 1;
        }
        // Smaller values behind the new one can never be the largest again.
        while self.qlen > 0 {
            let back = (self.qhead + self.qlen - 1) % cap;
            if self.qv[back] > x {
                break;
            }
            self.qlen -= 1;
        }
        let at = (self.qhead + self.qlen) % cap;
        self.qv[at] = x;
        self.qi[at] = self.n;
        self.qlen += 1;
        self.n += 1;
        self.qv[self.qhead]
    }

    fn process(&mut self, l: &mut [f32], r: Option<&mut [f32]>) {
        let len = self.window.len();
        let mut r = r;
        for i in 0..l.len() {
            let xl = l[i] as f64;
            if self.detector == Detector::Peak {
                let mut a = if xl < 0.0 { -xl } else { xl };
                if let Some(rr) = r.as_deref() {
                    let b = rr[i] as f64;
                    let b = if b < 0.0 { -b } else { b };
                    if b > a {
                        a = b;
                    }
                }
                let pk = self.peak(a);
                let level = if pk > 0.0 { 20.0 * libm::log10(pk) } else { -120.0 };
                let level = if level < -120.0 { -120.0 } else { level };
                self.apply(level, l, r.as_deref_mut(), i);
                continue;
            }
            // Loudness: K-weighted power, channel powers summed (BS.1770). RMS: plain power, the
            // mean of the channels' powers, so a mono sound reads the same on two channels.
            let mut p;
            if self.detector == Detector::Loudness {
                let kl = self.kstate[0].step(&self.k, xl);
                p = kl * kl;
                if let Some(rr) = r.as_deref() {
                    let kr = self.kstate[1].step(&self.k, rr[i] as f64);
                    p += kr * kr;
                }
            } else {
                p = xl * xl;
                if let Some(rr) = r.as_deref() {
                    let b = rr[i] as f64;
                    p = (p + b * b) * 0.5;
                }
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
            let level = if self.detector == Detector::Loudness {
                lufs(ms)
            } else if ms > 1e-12 {
                10.0 * libm::log10(ms)
            } else {
                -120.0
            };
            self.apply(level, l, r.as_deref_mut(), i);
        }
        self.last_gain = self.gain_db;
    }

    /// The gain change for a detector reading, through attack and release, on sample `i`.
    fn apply(&mut self, level: f64, l: &mut [f32], r: Option<&mut [f32]>, i: usize) {
        let target = self.curve(level) - level;
        let c = if target < self.gain_db { self.attack } else { self.release };
        self.gain_db = target + (self.gain_db - target) * c;
        let g = db_to_lin(self.gain_db + self.out_gain_db);
        l[i] = (l[i] as f64 * g) as f32;
        if let Some(rr) = r {
            rr[i] = (rr[i] as f64 * g) as f32;
        }
        self.last_in = level;
    }
}

impl Eq {
    pub fn new() -> Eq {
        Eq::at_rate(48_000.0)
    }

    pub fn at_rate(rate: f64) -> Eq {
        Eq {
            bands: [Band::flat(rate); MAX_BANDS],
            n: 0,
            states: [[State::default(); MAX_BANDS]; 2],
            att: 1.0 - libm::exp(-1.0 / (0.010 * rate)),
            rel: 1.0 - libm::exp(-1.0 / (0.120 * rate)),
            glide: 1.0 - libm::exp(-1.0 / (0.020 * rate)),
            step: (libm::round(0.000_333 * rate) as usize).max(1),
            tick: 0,
        }
    }

    /// The dynamic move of band `b` now, in dB (0 for a static band).
    pub fn moved(&self, b: usize) -> f64 {
        self.bands.get(b).map_or(0.0, |x| if x.moves() { x.gain_now - x.gain_db } else { 0.0 })
    }

    fn process(&mut self, l: &mut [f32], r: Option<&mut [f32]>) {
        let plain = self.bands[..self.n].iter().all(|b| !b.on || (b.place == Place::Stereo && !b.moves()));
        if !plain {
            self.process_pairs(l, r);
            return;
        }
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

impl Eq {
    /// Sample by sample, each point in its own image: a Mid or Side point splits the signal into
    /// Mid = (L + R) / 2 and Side = (L − R) / 2 and puts it back, exactly, so pairs of both kinds
    /// can be mixed in any order. A mono signal is all Mid: a Side point gives it the Mid half of
    /// its pair, and Left, Right and Side cuts leave it alone.
    fn process_pairs(&mut self, l: &mut [f32], mut r: Option<&mut [f32]>) {
        let stereo = r.is_some();
        for i in 0..l.len() {
            let mut a = l[i] as f64;
            let mut b = r.as_deref().map_or(a, |rr| rr[i] as f64);
            let (in_a, in_b) = (a, b);
            let update = self.tick % self.step == 0;
            self.tick = self.tick.wrapping_add(1);
            for k in 0..self.n {
                let band = &mut self.bands[k];
                if !band.on {
                    continue;
                }
                if band.moves() {
                    let src = match band.place {
                        // Mono is all Mid: a Side point's own image is silent there, as it is
                        // for the same sound as dual-mono stereo.
                        Place::Side if !stereo => 0.0,
                        _ if !stereo => in_a,
                        Place::Stereo | Place::Mid => (in_a + in_b) * 0.5,
                        Place::Side => (in_a - in_b) * 0.5,
                        Place::Left => in_a,
                        Place::Right => in_b,
                    };
                    let y = band.det_st.step(&band.det, src);
                    let p = y * y;
                    band.env += (if p > band.env { self.att } else { self.rel }) * (p - band.env);
                    if band.env < 1e-20 {
                        band.env = 0.0; // never left to fall into denormals in silence
                    }
                    let lvl = if band.env > 1e-20 { 10.0 * libm::log10(band.env) } else { -200.0 };
                    let on = if band.dynamic == Dynamic::Louder { lvl > band.threshold_db } else { lvl < band.threshold_db };
                    band.glide += self.glide * ((if on { 1.0 } else { 0.0 }) - band.glide);
                    if band.glide < 1e-9 {
                        band.glide = 0.0;
                    } else if band.glide > 1.0 - 1e-9 {
                        band.glide = 1.0;
                    }
                    if update {
                        let g = band.gain_db + band.range_db * band.glide;
                        if libm::fabs(g - band.gain_now) > 1e-3 {
                            band.gain_now = g;
                            band.coeffs = band.shape.coeffs(g);
                            band.comp = band.shape.coeffs(-g);
                        }
                    }
                }
                let pair = band.has_gain();
                let [s0, s1] = &mut self.states;
                let (st0, st1) = (&mut s0[k], &mut s1[k]);
                if !stereo {
                    match band.place {
                        Place::Stereo | Place::Mid => a = st0.step(&band.coeffs, a),
                        Place::Side if pair => a = st0.step(&band.comp, a),
                        _ => {}
                    }
                    continue;
                }
                match band.place {
                    Place::Stereo => {
                        a = st0.step(&band.coeffs, a);
                        b = st1.step(&band.coeffs, b);
                    }
                    Place::Mid | Place::Side => {
                        let (mut m, mut s) = ((a + b) * 0.5, (a - b) * 0.5);
                        let (lead, other) = if band.place == Place::Mid { (&mut m, &mut s) } else { (&mut s, &mut m) };
                        *lead = st0.step(&band.coeffs, *lead);
                        if pair {
                            *other = st1.step(&band.comp, *other);
                        }
                        a = m + s;
                        b = m - s;
                    }
                    Place::Left | Place::Right => {
                        let (lead, other) = if band.place == Place::Left { (&mut a, &mut b) } else { (&mut b, &mut a) };
                        *lead = st0.step(&band.coeffs, *lead);
                        if pair {
                            *other = st1.step(&band.comp, *other);
                        }
                    }
                }
            }
            l[i] = a as f32;
            if let Some(rr) = r.as_deref_mut() {
                rr[i] = b as f32;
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
        Chain { rate, slots: Vec::new(), gains: Vec::new() }
    }

    /// Keep the first `n` slots.
    pub fn truncate(&mut self, n: usize) {
        self.slots.truncate(n);
        self.gains.truncate(n);
    }

    /// Move the slots into a new order, each with its state and auto-gain: new slot `k` is old
    /// slot `order[k]`, or, where that is −1 (or out of range, or already taken), an empty one (a
    /// Utility at unity, which touches nothing) for a new module to be set into. A module that
    /// moves (one added or taken out before it, or dragged elsewhere) plays on without a gap:
    /// its delay line, filters and envelopes go with it. This allocates: call it from the page.
    pub fn reorder(&mut self, order: &[i64]) {
        let mut old: Vec<Option<Slot>> = core::mem::take(&mut self.slots).into_iter().map(Some).collect();
        let mut old_g = core::mem::take(&mut self.gains);
        while old_g.len() < old.len() {
            old_g.push(None);
        }
        let mut slots = Vec::with_capacity(order.len());
        let mut gains = Vec::with_capacity(order.len());
        for &o in order {
            let at = if o >= 0 && (o as usize) < old.len() { Some(o as usize) } else { None };
            match at.and_then(|j| old[j].take().map(|s| (j, s))) {
                Some((j, s)) => {
                    slots.push(s);
                    gains.push(old_g[j].take());
                }
                None => {
                    slots.push(Slot::Utility { gain: 1.0, now: 1.0, step: 0.0, left: 0, bypass: false });
                    gains.push(None);
                }
            }
        }
        self.slots = slots;
        self.gains = gains;
    }

    /// Switch auto-gain on or off after slot `i` (owner's notes, 2026-12-10). Switched on, it
    /// starts from rest; off, it glides back to unity and is then gone, so the slot's output is
    /// not touched (bit-exact). A slot that is not there is left alone.
    pub fn set_auto_gain(&mut self, i: usize, on: bool) {
        if i >= self.slots.len() {
            return;
        }
        while self.gains.len() <= i {
            self.gains.push(None);
        }
        match (on, &mut self.gains[i]) {
            (true, None) => self.gains[i] = Some(AutoGain::new(self.rate)),
            (true, Some(g)) if g.leaving => {
                g.leaving = false;
                g.fixed = false;
            }
            (false, Some(g)) => {
                if g.now == 1.0 {
                    self.gains[i] = None;
                } else {
                    g.leave();
                }
            }
            _ => {}
        }
    }

    /// The gain for slot `i`'s setting, in dB: the measured value (`fixed`), or a starting point
    /// for the stand-in (see `AutoGain::set_value`).
    pub fn set_auto_gain_value(&mut self, i: usize, db: f64, fixed: bool) {
        if let Some(Some(g)) = self.gains.get_mut(i) {
            g.set_value(db_to_lin(db), fixed);
        }
    }

    /// What slot `i`'s auto-gain measured since the last reset, in dB (NaN when off or silent).
    pub fn auto_gain_measured(&self, i: usize) -> f64 {
        match self.gains.get(i) {
            Some(Some(g)) if !g.leaving => g.measured(),
            _ => f64::NAN,
        }
    }

    /// The settings of slot `i` changed: its auto-gain matches from here on (see `AutoGain`).
    pub fn restart_auto_gain(&mut self, i: usize) {
        if let Some(Some(g)) = self.gains.get_mut(i) {
            g.restart();
        }
    }

    /// The gain auto-gain applies after slot `i` now, in dB (0 when it is off).
    pub fn auto_gain_db(&self, i: usize) -> f64 {
        match self.gains.get(i) {
            Some(Some(g)) => g.db(),
            _ => 0.0,
        }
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
        self.place(i, Slot::Eq { eq: Eq::at_rate(self.rate), bypass });
    }

    /// Set band `b` of the EQ in slot `i`; bands from `n` on are switched off. The band stays
    /// where it acts and keeps its detector; `set_eq_band_more` sets those.
    pub fn set_eq_band(&mut self, i: usize, b: usize, n: usize, kind: Kind, freq: f64, q: f64, gain_db: f64, on: bool) {
        let rate = self.rate;
        if let Some(Slot::Eq { eq, .. }) = self.slots.get_mut(i) {
            if b < MAX_BANDS {
                // A band coming back (the Sweep's, or a point after a removal) starts from silence.
                if b >= eq.n {
                    eq.states[0][b] = State::default();
                    eq.states[1][b] = State::default();
                    let x = &mut eq.bands[b];
                    x.det_st = State::default();
                    x.env = 0.0;
                    x.glide = 0.0;
                }
                let x = &mut eq.bands[b];
                x.on = on;
                x.kind = kind;
                x.gain_db = gain_db;
                x.shape = Shape::new(kind, freq, q, rate);
                x.coeffs = Coeffs::new(Params { kind, freq, q, gain_db }, rate);
                x.comp = Coeffs::new(Params { kind, freq, q, gain_db: -gain_db }, rate);
                x.gain_now = gain_db;
                let det_kind = match kind {
                    Kind::LowShelf => Kind::LowPass,
                    Kind::HighShelf => Kind::HighPass,
                    _ => Kind::BandPass,
                };
                let det_q = if det_kind == Kind::BandPass { q } else { core::f64::consts::FRAC_1_SQRT_2 };
                x.det = Shape::new(det_kind, freq, det_q, rate).coeffs(0.0);
                // A moving band starts its move again from where its glide stands.
                if x.moves() {
                    x.gain_now = gain_db + x.range_db * x.glide;
                    x.coeffs = x.shape.coeffs(x.gain_now);
                    x.comp = x.shape.coeffs(-x.gain_now);
                }
            }
            eq.n = n.min(MAX_BANDS);
        }
    }

    /// Where band `b` of the EQ in slot `i` acts, and whether it moves. A new place starts the
    /// band's filters from silence (their state belonged to another image).
    pub fn set_eq_band_more(&mut self, i: usize, b: usize, place: Place, dynamic: Dynamic, threshold_db: f64, range_db: f64) {
        if let Some(Slot::Eq { eq, .. }) = self.slots.get_mut(i) {
            if b < MAX_BANDS {
                let x = &mut eq.bands[b];
                if x.place != place {
                    eq.states[0][b] = State::default();
                    eq.states[1][b] = State::default();
                }
                x.place = place;
                x.dynamic = dynamic;
                x.threshold_db = threshold_db;
                x.range_db = range_db;
                if !x.moves() {
                    x.glide = 0.0;
                    x.env = 0.0;
                    x.det_st = State::default();
                }
                x.gain_now = x.gain_db + if x.moves() { x.range_db * x.glide } else { 0.0 };
                x.coeffs = x.shape.coeffs(x.gain_now);
                x.comp = x.shape.coeffs(-x.gain_now);
            }
        }
    }

    /// The dynamic move of band `b` of the EQ in slot `i` now, in dB.
    pub fn eq_moved(&self, i: usize, b: usize) -> f64 {
        match self.slots.get(i) {
            Some(Slot::Eq { eq, .. }) => eq.moved(b),
            _ => 0.0,
        }
    }

    pub fn set_comp(&mut self, i: usize, bypass: bool, attack_ms: f64, release_ms: f64, out_gain_db: f64, window_ms: f64) {
        self.set_comp_detector(i, bypass, attack_ms, release_ms, out_gain_db, window_ms, Detector::Loudness);
    }

    pub fn set_comp_detector(&mut self, i: usize, bypass: bool, attack_ms: f64, release_ms: f64, out_gain_db: f64, window_ms: f64, detector: Detector) {
        let rate = self.rate;
        let fresh = !matches!(self.slots.get(i), Some(Slot::Comp { comp, .. }) if comp.detector == detector && comp.window.len() == (libm::round(window_ms / 1000.0 * rate) as usize).max(1));
        if fresh {
            // A new measure window starts empty, but the gain change carries over so the
            // level does not jump mid-play.
            let carried = match self.slots.get(i) {
                Some(Slot::Comp { comp, .. }) => comp.gain_db,
                _ => 0.0,
            };
            let mut comp = Comp::with_detector(rate, window_ms, detector);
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

    /// Set the Compressor after the LUFS compressor and gate artifact in slot `i`. `early` runs it
    /// on time without lookahead (a group bus, whose lateness is not made up). Every setting is
    /// taken in place (a new lookahead and dry/wet glide over 10 ms) and the chain's latency
    /// stays; only switching `early` builds a new one. This may allocate: call it from the page,
    /// never the AudioWorklet.
    pub fn set_comp_loom(&mut self, i: usize, p: LoomParams, bypass: bool, early: bool) {
        let rate = self.rate;
        if let Some(Slot::Loom { comp, bypass: b }) = self.slots.get_mut(i) {
            if comp.fits(&p, early) {
                comp.set(p, bypass);
                *b = bypass;
                return;
            }
        }
        self.place(i, Slot::Loom { comp: alloc::boxed::Box::new(Loom::new(rate, p, early, bypass)), bypass });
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
        self.slots.iter().map(slot_latency).sum()
    }

    fn place(&mut self, i: usize, s: Slot) {
        if i < self.slots.len() {
            self.slots[i] = s;
        } else {
            self.slots.push(s);
        }
    }

    /// Clear every filter and envelope, as at the start of a render or after a jump. The same
    /// modules are still there, so a measured auto-gain is kept and starts where it is.
    pub fn reset(&mut self) {
        for i in 0..self.slots.len() {
            if let Some(Some(g)) = self.gains.get_mut(i) {
                g.reset();
            }
            self.clear_slot(i);
        }
    }

    /// Clear one slot's filters and envelope: a different module now sits there, so its
    /// auto-gain starts from rest too.
    pub fn reset_slot(&mut self, i: usize) {
        let rate = self.rate;
        if let Some(a) = self.gains.get_mut(i) {
            // On stays on, from rest; one already switched off is gone at once, as the slot is
            // starting over anyway.
            *a = match a {
                Some(g) if !g.leaving => Some(AutoGain::new(rate)),
                _ => None,
            };
        }
        self.clear_slot(i);
    }

    fn clear_slot(&mut self, i: usize) {
        if let Some(s) = self.slots.get_mut(i) {
            match s {
                Slot::Utility { gain, now, left, .. } => {
                    *now = *gain;
                    *left = 0;
                }
                Slot::Eq { eq, .. } => {
                    eq.states = [[State::default(); MAX_BANDS]; 2];
                    eq.tick = 0;
                    for b in eq.bands.iter_mut() {
                        b.det_st = State::default();
                        b.env = 0.0;
                        b.glide = 0.0;
                        b.gain_now = b.gain_db;
                        b.coeffs = b.shape.coeffs(b.gain_db);
                        b.comp = b.shape.coeffs(-b.gain_db);
                    }
                }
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
                Slot::Loom { comp, .. } => comp.reset(),
            }
        }
    }

    /// Run the chain in place over a mono buffer, or a left and right pair.
    pub fn process(&mut self, l: &mut [f32], mut r: Option<&mut [f32]>) {
        let rate = self.rate;
        let ramp = (libm::round(RAMP_MS / 1000.0 * rate) as usize).max(1);
        for (i, s) in self.slots.iter_mut().enumerate() {
            let bypassed = matches!(s, Slot::Utility { .. }) || matches!(s, Slot::Eq { bypass: true, .. } | Slot::Comp { bypass: true, .. } | Slot::Sat { bypass: true, .. } | Slot::Loom { bypass: true, .. });
            let mut gone = false;
            match self.gains.get_mut(i) {
                Some(Some(g)) => {
                    // Measured before and after the module, piece by piece, in step: the output
                    // as late as the module makes it. Bypassed, it glides out with the module and
                    // measures nothing.
                    g.late = slot_latency(s);
                    g.follow_bypass(bypassed, ramp);
                    let n = l.len();
                    let mut a = 0;
                    while a < n {
                        let b = if a + AG_CHUNK < n { a + AG_CHUNK } else { n };
                        if bypassed {
                            run_slot(s, rate, &mut l[a..b], r.as_deref_mut().map(|x| &mut x[a..b]));
                            g.hold(&mut l[a..b], r.as_deref_mut().map(|x| &mut x[a..b]));
                        } else {
                            g.measure_in(&l[a..b], r.as_deref().map(|x| &x[a..b]));
                            run_slot(s, rate, &mut l[a..b], r.as_deref_mut().map(|x| &mut x[a..b]));
                            g.apply(&mut l[a..b], r.as_deref_mut().map(|x| &mut x[a..b]));
                        }
                        a = b;
                    }
                    gone = g.leaving && g.now == 1.0;
                }
                _ => run_slot(s, rate, l, r.as_deref_mut()),
            }
            if gone {
                // Back at unity: from here on the slot's output is not touched.
                self.gains[i] = None;
            }
        }
    }
}

/// How many samples late one slot's output is (Saturation's oversampling, the Compressor's
/// lookahead), bypassed or not.
fn slot_latency(s: &Slot) -> usize {
    match s {
        Slot::Sat { sat, .. } => sat.latency(),
        Slot::Loom { comp, .. } => comp.latency(),
        _ => 0,
    }
}

/// Run one slot in place.
fn run_slot(s: &mut Slot, rate: f64, l: &mut [f32], mut r: Option<&mut [f32]>) {
    match s {
        Slot::Utility { gain, now, step, left, bypass } => {
            if *bypass || (*left == 0 && *gain == 1.0) {
                return; // unity at rest is bit-exact: nothing is touched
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
                let n = (libm::round(RAMP_MS / 1000.0 * rate) as usize).max(1);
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
        // It reads its input bypassed too, and glides in and out by itself.
        Slot::Loom { comp, .. } => comp.process(l, r.as_deref_mut()),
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
    fn the_lufs_compressor_sits_in_the_chain_late_by_the_longest_lookahead() {
        use crate::loom_comp::{latency, Params as P};
        let mut c = Chain::new(RATE);
        c.set_utility(0, 0.0, false);
        c.set_comp_loom(1, P::DEFAULT, false, false);
        assert_eq!(c.latency(), latency(RATE, false));
        assert_eq!(c.latency(), 102 * 48 + 1);
        // Every setting is taken in place, a new lookahead too: the timing never moves.
        c.set_comp_loom(1, P { threshold: -30.0, ..P::DEFAULT }, false, false);
        assert_eq!(c.latency(), 102 * 48 + 1);
        c.set_comp_loom(1, P { lookahead_ms: 50, ..P::DEFAULT }, false, false);
        assert_eq!(c.latency(), 102 * 48 + 1);
        // On a group bus it runs on time.
        c.set_comp_loom(1, P::DEFAULT, false, true);
        assert_eq!(c.latency(), 0);
        // A loud tone is turned down, and the strip can read how far.
        let mut b = sine(1_000.0, 0.5, 96_000);
        c.process(&mut b, None);
        let g = match &c.slots[1] {
            Slot::Loom { comp, .. } => comp.last_gain,
            _ => 0.0,
        };
        assert!(g < -3.0, "gain {g}");
        assert!(loudness(&b) < loudness(&sine(1_000.0, 0.5, 96_000)) - 3.0);
        // Bypassed, it passes the tone through untouched (on time early, so sample for sample).
        let src = sine(1_000.0, 0.5, 9_600);
        let mut d = Chain::new(RATE);
        d.set_comp_loom(0, P::DEFAULT, true, true);
        let mut b = src.clone();
        d.process(&mut b, None);
        assert_eq!(b, src);
    }

    #[test]
    fn auto_gain_measures_a_late_module_against_the_input_it_came_from() {
        use crate::loom_comp::Params as P;
        // A dry Compressor (0% wet) changes nothing but the timing, so its auto-gain, measuring
        // each block of output against the block of input it came from, stays at unity: the
        // output is the input, late by the lookahead, bit for bit, in any block size.
        let src = sine(220.0, 0.4, 96_000);
        for block in [128usize, 1_000, 96_000] {
            let mut c = Chain::new(RATE);
            c.set_comp_loom(0, P { mix: 0.0, ..P::DEFAULT }, false, false);
            c.set_auto_gain(0, true);
            let lat = c.latency();
            let mut b = src.clone();
            b.resize(96_000 + lat, 0.0);
            for piece in b.chunks_mut(block) {
                c.process(piece, None);
            }
            let differ = b[lat..].iter().zip(src.iter()).filter(|(a, s)| a.to_bits() != s.to_bits()).count();
            assert_eq!(differ, 0, "block {block}: {differ} samples differ");
            assert_eq!(c.auto_gain_db(0), 0.0);
            // And after a reset, as at the start of a render, again.
            c.reset();
            let mut b = src.clone();
            b.resize(96_000 + lat, 0.0);
            c.process(&mut b, None);
            let differ = b[lat..].iter().zip(src.iter()).filter(|(a, s)| a.to_bits() != s.to_bits()).count();
            assert_eq!(differ, 0, "after a reset, block {block}: {differ} samples differ");
        }
    }

    #[test]
    fn auto_gain_glides_out_and_back_in_with_the_modules_bypass() {
        use crate::loom_comp::Params as P;
        // A dry Compressor with a given auto-gain of +6 dB: the output is the input, late, at
        // twice the level. Bypassed, the gain glides to unity over the module's 10 ms and the
        // output is then the input exactly; brought back, it glides up again.
        let n = 48_000;
        let src = sine(220.0, 0.2, n);
        let dry = P { mix: 0.0, ..P::DEFAULT };
        let mut c = Chain::new(RATE);
        c.set_comp_loom(0, dry, false, false);
        c.set_auto_gain(0, true);
        c.set_auto_gain_value(0, 20.0 * libm::log10(2.0), true);
        let lat = c.latency();
        let ramp = 480;
        let mut b = src.clone();
        b.resize(n + lat, 0.0);
        let (off, on) = (12_800usize, 25_600usize);
        for (k, piece) in b.chunks_mut(128).enumerate() {
            if k * 128 == off {
                c.set_comp_loom(0, dry, true, false);
            }
            if k * 128 == on {
                c.set_comp_loom(0, dry, false, false);
            }
            c.process(piece, None);
        }
        // Each sample's gain, where the input is loud enough to read it.
        let gain = |i: usize, b: &[f32]| b[i] as f64 / src[i - lat] as f64;
        let want = |i: usize| {
            if i < off {
                2.0
            } else if i < off + ramp {
                1.0 + (1.0 - (i - off + 1) as f64 / ramp as f64)
            } else if i < on {
                1.0
            } else if i < on + ramp {
                1.0 + (i - on + 1) as f64 / ramp as f64
            } else {
                2.0
            }
        };
        for i in lat + 100..n {
            if (src[i - lat] as f64).abs() > 0.02 {
                assert!((gain(i, &b) - want(i)).abs() < 1e-5, "sample {i}: gain {} want {}", gain(i, &b), want(i));
            }
        }
        // Out, the input exactly.
        for i in off + ramp..on {
            assert_eq!(b[i].to_bits(), src[i - lat].to_bits(), "sample {i}");
        }
        // Bypassed from the start (as on one side of a difference), nothing glides: the input
        // exactly from the first sample, and after a reset too. Brought back after playing
        // bypassed from a reset, it glides in: no step.
        let mut c = Chain::new(RATE);
        c.set_comp_loom(0, dry, true, false);
        c.set_auto_gain(0, true);
        c.set_auto_gain_value(0, 20.0 * libm::log10(2.0), true);
        for round in 0..2 {
            let mut b = src.clone();
            b.resize(n + lat, 0.0);
            for (k, piece) in b.chunks_mut(128).enumerate() {
                if round == 1 && k * 128 == on {
                    c.set_comp_loom(0, dry, false, false);
                }
                c.process(piece, None);
            }
            if round == 0 {
                assert!((lat..n + lat).all(|i| b[i].to_bits() == src[i - lat].to_bits()));
            } else {
                for i in lat + 100..n {
                    if (src[i - lat] as f64).abs() > 0.02 {
                        let w = if i < on { 1.0 } else if i < on + ramp { 1.0 + (i - on + 1) as f64 / ramp as f64 } else { 2.0 };
                        assert!((gain(i, &b) - w).abs() < 1e-5, "after a reset, sample {i}: gain {} want {w}", gain(i, &b));
                    }
                }
            }
            c.reset();
            c.set_comp_loom(0, dry, true, false);
        }
    }

    #[test]
    fn auto_gain_measures_in_step_again_after_a_bypass() {
        use crate::loom_comp::Params as P;
        // The dry Compressor's stand-in auto-gain stays at unity through a bypass and back: the
        // measure starts again in step with the lateness, so the output is the input, late, bit
        // for bit throughout.
        let n = 144_000;
        let src = sine(220.0, 0.4, n);
        let dry = P { mix: 0.0, ..P::DEFAULT };
        for block in [128usize, 1_000] {
            let mut c = Chain::new(RATE);
            c.set_comp_loom(0, dry, false, false);
            c.set_auto_gain(0, true);
            let lat = c.latency();
            let mut b = src.clone();
            b.resize(n + lat, 0.0);
            let mut at = 0;
            for piece in b.chunks_mut(block) {
                if at <= 40_000 && 40_000 < at + block {
                    c.set_comp_loom(0, dry, true, false);
                }
                if at <= 70_000 && 70_000 < at + block {
                    c.set_comp_loom(0, dry, false, false);
                }
                c.process(piece, None);
                at += block;
            }
            let differ = b[lat..].iter().zip(src.iter()).filter(|(a, s)| a.to_bits() != s.to_bits()).count();
            assert_eq!(differ, 0, "block {block}: {differ} samples differ");
            assert_eq!(c.auto_gain_db(0), 0.0);
        }
    }

    #[test]
    fn a_module_moved_to_another_slot_plays_on_without_a_gap() {
        use crate::loom_comp::Params as P;
        // A dry Compressor plays the input late by its latency. An EQ put in before it mid-play
        // moves it one slot down with its delay line: the output carries straight on, the same
        // samples, with no silence. (Built afresh in its new slot, it would start silent.)
        let n = 48_000;
        let src = sine(220.0, 0.3, n);
        let dry = P { mix: 0.0, ..P::DEFAULT };
        for moved in [true, false] {
            let mut c = Chain::new(RATE);
            c.set_utility(0, 0.0, false);
            c.set_comp_loom(1, dry, false, false);
            let lat = c.latency();
            let mut b = src.clone();
            b.resize(n + lat, 0.0);
            let cut = 24_000;
            c.process(&mut b[..cut], None);
            if moved {
                c.reorder(&[0, -1, 1]);
            } else {
                c.truncate(1);
            }
            c.set_eq(1, false);
            c.set_comp_loom(2, dry, false, false);
            assert_eq!(c.latency(), lat);
            c.process(&mut b[cut..], None);
            let differ = (lat..n + lat).filter(|&i| b[i].to_bits() != src[i - lat].to_bits()).count();
            if moved {
                assert_eq!(differ, 0, "{differ} samples differ");
            } else {
                assert!(differ > lat / 2, "built afresh it starts silent ({differ})");
            }
        }
        // Taking it out again and putting slots back in any order keeps each one's state and
        // auto-gain; out-of-range and repeated places get an empty slot that touches nothing.
        let mut c = Chain::new(RATE);
        c.set_utility(0, 0.0, false);
        c.set_comp_loom(1, dry, false, false);
        c.set_auto_gain(1, true);
        c.set_eq(2, false);
        c.reorder(&[0, 2, 1, 7, 1]);
        assert!(matches!(c.slots[1], Slot::Eq { .. }));
        assert!(matches!(c.slots[2], Slot::Loom { .. }));
        assert!(c.gains[2].is_some() && c.gains[1].is_none());
        assert!(matches!(c.slots[3], Slot::Utility { gain, .. } if gain == 1.0));
        assert!(matches!(c.slots[4], Slot::Utility { gain, .. } if gain == 1.0));
        let mut a = sine(440.0, 0.3, 2_000);
        let want = a.clone();
        let mut u = Chain::new(RATE);
        u.reorder(&[-1, -1]);
        u.process(&mut a, None);
        assert_eq!(a, want);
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

    /// The level the compressor reads at the end of a steady sine, with a flat curve.
    fn reads(det: Detector, window_ms: f64, amp: f64) -> f64 {
        let mut c = Chain::new(RATE);
        c.set_comp_detector(0, false, 10.0, 100.0, 0.0, window_ms, det);
        let mut a = sine(1_000.0, amp, 48_000);
        c.process(&mut a, None);
        match &c.slots[0] {
            Slot::Comp { comp, .. } => comp.last_in,
            _ => unreachable!(),
        }
    }

    #[test]
    fn the_rms_and_peak_detectors_read_a_sine_as_they_should_over_each_window() {
        // A 0.5 sine: peak −6.02 dBFS, RMS 3.01 dB below that.
        for w in [10.0, 50.0, 300.0] {
            assert!((reads(Detector::Rms, w, 0.5) - (-9.03)).abs() < 0.05, "rms {w} ms");
        }
        for w in [1.0, 10.0, 100.0] {
            let r = reads(Detector::Peak, w, 0.5);
            assert!((r - (-6.02)).abs() < 0.01, "peak {w} ms: {r}");
        }
        // Loudness keeps its reading: the K-weighting lifts 1 kHz a little (−0.691 dB offset).
        assert!((reads(Detector::Loudness, 400.0, 0.5) - (-9.03 - 0.691 + 0.69)).abs() < 0.3);
    }

    #[test]
    fn the_peak_detector_matches_a_plain_sliding_maximum_on_decays_and_noise() {
        for len in [1usize, 2, 48, 480] {
            let ms = len as f64 / RATE * 1000.0;
            let mut c = Comp::with_detector(RATE, ms, Detector::Peak);
            assert_eq!(c.window.len(), len);
            // A decay, a jump, seeded noise, another decay.
            let mut x = V::new();
            let mut seed = 12_345u32;
            for i in 0..3_000 {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let noise = (seed >> 8) as f64 / (1u32 << 24) as f64;
                x.push(if i < 1_000 { 1.0 - i as f64 / 1_000.0 } else if i < 2_000 { noise } else { 0.9 * libm::exp(-(i as f64 - 2_000.0) / 200.0) });
            }
            for (i, &v) in x.iter().enumerate() {
                let got = c.peak(v);
                let from = (i + 1).saturating_sub(len);
                let want = x[from..=i].iter().fold(0f64, |m, y| m.max(*y));
                assert_eq!(got, want, "window {len}, sample {i}");
                assert!(c.qlen <= len);
            }
        }
    }

    #[test]
    fn a_peak_detector_holds_a_click_for_its_window_and_then_lets_go() {
        let mut c = Chain::new(RATE);
        c.set_comp_detector(0, false, 0.0, 0.0, 0.0, 10.0, Detector::Peak);
        // −40 dB above −20 dBFS: a 2:1 slope above it, so a loud click pulls the gain down.
        c.set_comp_node(0, 0, 3, -120.0, -120.0);
        c.set_comp_node(0, 1, 3, -20.0, -20.0);
        c.set_comp_node(0, 2, 3, 0.0, -10.0);
        let mut a = vec![0.01f32; 4_800];
        a[100] = 1.0;
        c.process(&mut a, None);
        // 5 ms after the click the gain is still down (−10 dB), 15 ms after it is back to unity.
        assert!((a[100 + 240] / 0.01 - db_to_lin(-10.0) as f32).abs() < 1e-3);
        assert!((a[100 + 720] / 0.01 - 1.0).abs() < 1e-4);
        // A stereo pair reads its louder side.
        let mut c2 = Chain::new(RATE);
        c2.set_comp_detector(0, false, 10.0, 100.0, 0.0, 10.0, Detector::Peak);
        let mut l = vec![0.1f32; 4_800];
        let mut r = vec![0.4f32; 4_800];
        c2.process(&mut l, Some(&mut r));
        match &c2.slots[0] {
            Slot::Comp { comp, .. } => assert!((comp.last_in - 20.0 * libm::log10(0.4)).abs() < 1e-6),
            _ => unreachable!(),
        }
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

    /// Momentary-style loudness of the last `secs` seconds of a buffer, K-weighted.
    fn loud_tail(b: &[f32], rate: f64, secs: f64) -> f64 {
        let k = k_filters(rate);
        let mut s = KState::default();
        let w: V<f64> = b.iter().map(|x| s.step(&k, *x as f64)).collect();
        let n = (secs * rate) as usize;
        let tail = &w[w.len() - n..];
        lufs(tail.iter().map(|x| x * x).sum::<f64>() / n as f64)
    }

    fn boosted(rate: f64, ag: bool) -> Chain {
        let mut c = Chain::new(rate);
        c.set_eq(0, false);
        c.set_eq_band(0, 0, 1, Kind::Peaking, 440.0, 1.0, 12.0, true);
        c.set_auto_gain(0, ag);
        c
    }

    fn tone(rate: f64, f: f64, amp: f64, n: usize) -> V<f32> {
        (0..n).map(|i| (amp * libm::sin(2.0 * core::f64::consts::PI * f * i as f64 / rate)) as f32).collect()
    }

    #[test]
    fn auto_gain_holds_a_boosted_eq_at_its_input_loudness_at_both_rates() {
        for rate in [44_100.0, 48_000.0] {
            let src = tone(rate, 440.0, 0.1, (rate * 6.0) as usize);
            let mut a = src.clone();
            boosted(rate, true).process(&mut a, None);
            let mut b = src.clone();
            boosted(rate, false).process(&mut b, None);
            let (lin, lon, loff) = (loud_tail(&src, rate, 1.0), loud_tail(&a, rate, 1.0), loud_tail(&b, rate, 1.0));
            // Off, the boost is heard as +12 LU; on, the output is as loud as the input.
            assert!((loff - lin - 12.0).abs() < 0.5, "off: {loff} vs {lin}");
            assert!((lon - lin).abs() < 0.2, "on: {lon} vs {lin} at {rate}");
            // The window reads it back.
            let mut c = boosted(rate, true);
            let mut d = src.clone();
            c.process(&mut d, None);
            assert!((c.auto_gain_db(0) + 12.0).abs() < 0.5, "reads {}", c.auto_gain_db(0));
        }
    }

    #[test]
    fn auto_gain_is_the_same_in_any_block_size_and_off_is_bit_exact() {
        let src = tone(RATE, 440.0, 0.1, 48_000 * 3);
        let whole = {
            let mut x = src.clone();
            boosted(RATE, true).process(&mut x, None);
            x
        };
        for block in [128usize, 1_000, 5_000] {
            let mut c = boosted(RATE, true);
            let mut x = src.clone();
            for part in x.chunks_mut(block) {
                c.process(part, None);
            }
            assert_eq!(x.iter().map(|v| v.to_bits()).collect::<V<_>>(), whole.iter().map(|v| v.to_bits()).collect::<V<_>>(), "block {block}");
        }
        // Switched off again, nothing is touched after the module.
        let mut c = boosted(RATE, true);
        c.set_auto_gain(0, false);
        let mut x = src.clone();
        c.process(&mut x, None);
        let mut y = src.clone();
        boosted(RATE, false).process(&mut y, None);
        assert_eq!(x, y);
    }

    #[test]
    fn auto_gain_holds_through_silence_and_follows_a_compressor_in_stereo() {
        // Silence first: no measure, no change, nothing undefined.
        let mut c = boosted(RATE, true);
        let mut z = vec![0f32; 48_000];
        c.process(&mut z, None);
        assert!(z.iter().all(|v| *v == 0.0));
        assert_eq!(c.auto_gain_db(0), 0.0);
        // A 3:1 compressor above −20 LUFS on a −11 LUFS tone, left and right.
        let mut k = Chain::new(RATE);
        k.set_comp(0, false, 10.0, 100.0, 0.0, 400.0);
        k.set_comp_node(0, 0, 3, -60.0, -60.0);
        k.set_comp_node(0, 1, 3, -20.0, -20.0);
        k.set_comp_node(0, 2, 3, 0.0, -20.0 + 20.0 / 3.0);
        k.set_auto_gain(0, true);
        let amp = 0.1 * libm::pow(10.0, 12.0 / 20.0);
        let src = tone(RATE, 1_000.0, amp, 48_000 * 6);
        let (mut l, mut r) = (src.clone(), src.clone());
        k.process(&mut l, Some(&mut r));
        let (lin, lout) = (loud_tail(&src, RATE, 1.0), loud_tail(&l, RATE, 1.0));
        assert!((lout - lin).abs() < 0.3, "compressed {lout} vs {lin}");
        assert_eq!(l, r);
        assert!(k.auto_gain_db(0) > 3.0, "made up {}", k.auto_gain_db(0));
    }

    /// The compressor above, with auto-gain on or off.
    fn squeeze(ag: bool) -> Chain {
        let mut k = Chain::new(RATE);
        k.set_comp(0, false, 10.0, 100.0, 0.0, 400.0);
        k.set_comp_node(0, 0, 3, -60.0, -60.0);
        k.set_comp_node(0, 1, 3, -20.0, -20.0);
        k.set_comp_node(0, 2, 3, 0.0, -20.0 + 20.0 / 3.0);
        k.set_auto_gain(0, ag);
        k
    }

    #[test]
    fn auto_gain_keeps_the_compressors_leveling_and_matches_again_after_a_change() {
        // A loud passage (−11 LUFS, squeezed by 6 dB) then a quiet one (−31 LUFS, untouched), 4 s
        // each: the compressor brings them 6 dB closer, and auto-gain must not take that back.
        let loud = 0.1 * libm::pow(10.0, 12.0 / 20.0);
        let n = 48_000 * 4;
        let src: V<f32> = tone(RATE, 1_000.0, loud, n).into_iter().chain(tone(RATE, 1_000.0, loud / 100.0, n)).collect();
        let gap = |b: &[f32]| loud_tail(&b[..n], RATE, 1.0) - loud_tail(b, RATE, 1.0);
        let mut on = src.clone();
        squeeze(true).process(&mut on, None);
        let mut off = src.clone();
        squeeze(false).process(&mut off, None);
        assert!((gap(&src) - 40.0).abs() < 0.3, "the source's own gap {}", gap(&src));
        assert!((gap(&off) - 34.0).abs() < 0.5, "compressed gap {}", gap(&off));
        assert!((gap(&on) - gap(&off)).abs() < 0.5, "auto-gain kept {} of the compressed {}", gap(&on), gap(&off));
        // The loud passage, where the energy is, comes out as loud as it went in.
        assert!((loud_tail(&on[..n], RATE, 1.0) - loud_tail(&src[..n], RATE, 1.0)).abs() < 0.3);
        // A change of setting (the output 6 dB up) is matched again within about two seconds.
        let mut k = squeeze(true);
        let steady = tone(RATE, 1_000.0, loud, 48_000 * 8);
        let (a, b) = steady.split_at(48_000 * 4);
        let mut first = a.to_vec();
        k.process(&mut first, None);
        k.set_comp(0, false, 10.0, 100.0, 6.0, 400.0);
        k.restart_auto_gain(0);
        let mut then = b.to_vec();
        k.process(&mut then, None);
        let (lin, lout) = (loud_tail(b, RATE, 1.0), loud_tail(&then, RATE, 1.0));
        assert!((lout - lin).abs() < 0.3, "after the change {lout} vs {lin}");
    }

    /// ΣE over a signal: K-weighted power, channel powers summed, every sample in order.
    fn k_sum(l: &[f32], r: Option<&[f32]>) -> f64 {
        let k = k_filters(RATE);
        let (mut a, mut b) = (KState::default(), KState::default());
        let mut e = 0.0;
        for i in 0..l.len() {
            let x = a.step(&k, l[i] as f64);
            e += x * x;
            if let Some(rr) = r {
                let y = b.step(&k, rr[i] as f64);
                e += y * y;
            }
        }
        e
    }

    /// Loud for 4 s (squeezed), then quiet for 4 s (untouched).
    fn loud_then_quiet() -> V<f32> {
        let loud = 0.1 * libm::pow(10.0, 12.0 / 20.0);
        tone(RATE, 1_000.0, loud, 48_000 * 4).into_iter().chain(tone(RATE, 1_000.0, loud / 100.0, 48_000 * 4)).collect()
    }

    #[test]
    fn auto_gain_measures_the_owners_formula_over_the_whole_song() {
        // The LUFS compressor artifact: one gain, sqrt(ΣE_in / ΣE_out), over the whole file.
        let src = loud_then_quiet();
        let mut bare = src.clone();
        squeeze(false).process(&mut bare, None);
        let want = 10.0 * libm::log10(k_sum(&src, None) / k_sum(&bare, None));
        let mut k = squeeze(true);
        let mut x = src.clone();
        for part in x.chunks_mut(1_000) {
            k.process(part, None);
        }
        assert!((k.auto_gain_measured(0) - want).abs() < 1e-9, "{} vs {want}", k.auto_gain_measured(0));
        assert!(want > 3.0, "the squeeze is made up: {want}");
        // Silence measures nothing.
        let mut z = squeeze(true);
        z.process(&mut vec![0f32; 4_800], None);
        assert!(z.auto_gain_measured(0).is_nan());
        // A slot that is not there is left alone.
        let mut c = Chain::new(RATE);
        c.set_auto_gain(5, true);
        assert!(c.gains.is_empty());
    }

    #[test]
    fn a_measured_gain_is_used_as_it_is_from_the_first_sample_wherever_play_starts() {
        let src = loud_then_quiet();
        let mut k = squeeze(true);
        let mut x = src.clone();
        k.process(&mut x, None);
        let db = k.auto_gain_measured(0);
        let g = db_to_lin(db);
        let mut bare = src.clone();
        squeeze(false).process(&mut bare, None);
        // From the start: the module's output times the one gain, from the first sample on.
        let mut a = squeeze(true);
        a.set_auto_gain_value(0, db, true);
        let mut y = src.clone();
        a.process(&mut y, None);
        for i in [0usize, 1, 100, 48_000, 48_000 * 6] {
            assert_eq!(y[i], (bare[i] as f64 * g) as f32, "sample {i}");
        }
        // Play pressed inside the quiet passage: the same gain, so the same level there.
        a.reset();
        let from = 48_000 * 5;
        let mut z = src[from..].to_vec();
        a.process(&mut z, None);
        let mut b = squeeze(false);
        let mut zb = src[from..].to_vec();
        b.process(&mut zb, None);
        assert_eq!(z[0], (zb[0] as f64 * g) as f32);
        assert!((loud_tail(&z, RATE, 1.0) - loud_tail(&y, RATE, 1.0)).abs() < 0.01);
    }

    #[test]
    fn switched_off_it_glides_back_to_unity_and_then_leaves_the_slot_alone() {
        let src = tone(RATE, 1_000.0, 0.1, 48_000 * 3);
        let mut c = boosted(RATE, true);
        c.set_auto_gain_value(0, -12.0, true);
        let mut a = src[..48_000].to_vec();
        c.process(&mut a, None);
        c.set_auto_gain(0, false);
        let mut b = src[48_000..].to_vec();
        c.process(&mut b, None);
        // The boosted EQ alone, in step, to read the gain sample by sample.
        let mut e = boosted(RATE, false);
        let mut bare = src.clone();
        e.process(&mut bare, None);
        let gains: V<f64> = (0..b.len()).filter(|i| bare[48_000 + i].abs() > 0.05).map(|i| b[i] as f64 / bare[48_000 + i] as f64).collect();
        assert!(gains[0] < 0.3, "it starts where it was: {}", gains[0]);
        let step = gains.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f64::max);
        assert!(step < 0.01, "no jump (a jump would be 0.75): {step}");
        // Within a second it is gone and the slot's output is the module's own, bit for bit.
        assert!(c.gains[0].is_none());
        let tail = 48_000;
        assert_eq!(b[tail..], bare[48_000 + tail..]);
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

    fn rms(x: &[f32]) -> f64 {
        libm::sqrt(x.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / x.len() as f64)
    }

    fn db(a: f64, b: f64) -> f64 {
        20.0 * libm::log10(a / b)
    }

    /// A chain holding one EQ with one bell at 1 kHz, Q 1.
    fn eq_chain(rate: f64, place: Place, gain: f64, kind: Kind) -> Chain {
        let mut c = Chain::new(rate);
        c.set_eq(0, false);
        c.set_eq_band(0, 0, 1, kind, 1_000.0, 1.0, gain, true);
        c.set_eq_band_more(0, 0, place, Dynamic::Static, -30.0, 0.0);
        c
    }

    fn mid_side(l: &[f32], r: &[f32]) -> (V<f32>, V<f32>) {
        (l.iter().zip(r).map(|(a, b)| (a + b) * 0.5).collect(), l.iter().zip(r).map(|(a, b)| (a - b) * 0.5).collect())
    }

    #[test]
    fn a_mid_point_is_a_strictly_complementary_pair_and_so_is_left() {
        for rate in [44_100.0, 48_000.0] {
            let n = rate as usize;
            let tone = |amp: f64| (0..n).map(|i| (amp * libm::sin(2.0 * core::f64::consts::PI * 1_000.0 * i as f64 / rate)) as f32).collect::<V<f32>>();
            let (mid, side) = (tone(0.3), tone(0.1));
            let l0: V<f32> = mid.iter().zip(&side).map(|(m, s)| m + s).collect();
            let r0: V<f32> = mid.iter().zip(&side).map(|(m, s)| m - s).collect();
            let tail = n / 2..n;
            // Mid +6 dB: the Side gets −6 dB at the same frequency and width.
            let (mut l, mut r) = (l0.clone(), r0.clone());
            eq_chain(rate, Place::Mid, 6.0, Kind::Peaking).process(&mut l, Some(&mut r));
            let (m1, s1) = mid_side(&l, &r);
            assert!((db(rms(&m1[tail.clone()]), rms(&mid[tail.clone()])) - 6.0).abs() < 0.05);
            assert!((db(rms(&s1[tail.clone()]), rms(&side[tail.clone()])) + 6.0).abs() < 0.05);
            // Side +4 dB: Mid −4 dB.
            let (mut l, mut r) = (l0.clone(), r0.clone());
            eq_chain(rate, Place::Side, 4.0, Kind::Peaking).process(&mut l, Some(&mut r));
            let (m1, s1) = mid_side(&l, &r);
            assert!((db(rms(&m1[tail.clone()]), rms(&mid[tail.clone()])) + 4.0).abs() < 0.05);
            assert!((db(rms(&s1[tail.clone()]), rms(&side[tail.clone()])) - 4.0).abs() < 0.05);
            // Left +6 dB: Right −6 dB.
            let (mut l, mut r) = (l0.clone(), r0.clone());
            eq_chain(rate, Place::Left, 6.0, Kind::Peaking).process(&mut l, Some(&mut r));
            assert!((db(rms(&l[tail.clone()]), rms(&l0[tail.clone()])) - 6.0).abs() < 0.05);
            assert!((db(rms(&r[tail.clone()]), rms(&r0[tail.clone()])) + 6.0).abs() < 0.05);
        }
    }

    #[test]
    fn a_cut_on_one_image_leaves_the_other_alone_and_mono_hears_the_mid_half() {
        let n = 48_000;
        let lows = sine(40.0, 0.3, n);
        // Low end in the Side only (anti-phase), and in the Mid.
        let l0: V<f32> = lows.iter().map(|x| x * 1.5).collect();
        let r0: V<f32> = lows.iter().map(|x| x * 0.5).collect();
        let (m0, s0) = mid_side(&l0, &r0);
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        c.set_eq_band(0, 0, 1, Kind::HighPass, 120.0, core::f64::consts::FRAC_1_SQRT_2, 0.0, true);
        c.set_eq_band_more(0, 0, Place::Side, Dynamic::Static, -30.0, 0.0);
        let (mut l, mut r) = (l0.clone(), r0.clone());
        c.process(&mut l, Some(&mut r));
        let (m1, s1) = mid_side(&l, &r);
        let tail = n / 2..n;
        assert!(db(rms(&m1[tail.clone()]), rms(&m0[tail.clone()])).abs() < 1e-4, "the Mid is untouched");
        assert!(db(rms(&s1[tail.clone()]), rms(&s0[tail.clone()])) < -12.0, "the Side's low end is cut");
        // On a mono channel a Side bell gives the Mid half of its pair; a Left bell does nothing.
        let x = sine(1_000.0, 0.3, n);
        let mut y = x.clone();
        eq_chain(RATE, Place::Side, 6.0, Kind::Peaking).process(&mut y, None);
        assert!((db(rms(&y[tail.clone()]), rms(&x[tail.clone()])) + 6.0).abs() < 0.05);
        let mut z = x.clone();
        eq_chain(RATE, Place::Left, 6.0, Kind::Peaking).process(&mut z, None);
        assert_eq!(z, x);
    }

    #[test]
    fn a_dynamic_pair_moves_only_while_its_band_is_loud_and_says_how_far() {
        let n = 96_000;
        let src: V<f32> = (0..n).map(|i| {
            let amp = if i < n / 2 { 0.316 } else { 0.01 };
            (amp * libm::sin(2.0 * core::f64::consts::PI * 1_000.0 * i as f64 / RATE)) as f32
        }).collect();
        let mut c = eq_chain(RATE, Place::Stereo, 0.0, Kind::Peaking);
        c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -25.0, -6.0);
        let (mut l, mut r) = (src.clone(), src.clone());
        c.process(&mut l[..n / 2], Some(&mut r[..n / 2]));
        assert!((c.eq_moved(0, 0) + 6.0).abs() < 0.05, "moved {} dB while loud", c.eq_moved(0, 0));
        c.process(&mut l[n / 2..], Some(&mut r[n / 2..]));
        assert!(c.eq_moved(0, 0).abs() < 0.05, "back at rest when quiet: {}", c.eq_moved(0, 0));
        let loud = db(rms(&l[24_000..48_000]), rms(&src[24_000..48_000]));
        let quiet = db(rms(&l[72_000..96_000]), rms(&src[72_000..96_000]));
        assert!((loud + 6.0).abs() < 0.1, "loud half moved {loud} dB");
        assert!(quiet.abs() < 0.05, "quiet half moved {quiet} dB");
    }

    #[test]
    fn pairs_and_dynamics_do_not_depend_on_the_block_size_and_render_identical_bits() {
        let n = 30_000;
        let a: V<f32> = (0..n).map(|i| (0.3 * libm::sin(i as f64 * 0.05) + 0.1 * libm::sin(i as f64 * 0.31)) as f32).collect();
        let b: V<f32> = a.iter().enumerate().map(|(i, x)| x * 0.5 + (0.05 * libm::sin(i as f64 * 0.7)) as f32).collect();
        let make = || {
            let mut c = Chain::new(RATE);
            c.set_eq(0, false);
            c.set_eq_band(0, 0, 3, Kind::Peaking, 800.0, 1.5, -3.0, true);
            c.set_eq_band_more(0, 0, Place::Mid, Dynamic::Louder, -30.0, -4.0);
            c.set_eq_band(0, 1, 3, Kind::HighShelf, 6_000.0, 0.7, 2.0, true);
            c.set_eq_band_more(0, 1, Place::Right, Dynamic::Static, -30.0, 0.0);
            c.set_eq_band(0, 2, 3, Kind::Peaking, 200.0, 1.0, 1.5, true);
            c
        };
        let (mut l1, mut r1) = (a.clone(), b.clone());
        make().process(&mut l1, Some(&mut r1));
        let (mut l2, mut r2) = (a.clone(), b.clone());
        let mut c = make();
        let mut at = 0;
        for (k, len) in [128usize, 7, 2400, 1000].iter().cycle().enumerate() {
            if at >= n || k > 10_000 {
                break;
            }
            let e = (at + len).min(n);
            c.process(&mut l2[at..e], Some(&mut r2[at..e]));
            at = e;
        }
        assert_eq!(l1, l2);
        assert_eq!(r1, r2);
    }

    #[test]
    fn stereo_static_points_keep_the_plain_path_bit_exact() {
        let x = sine(700.0, 0.4, 10_000);
        let mut y = x.clone();
        let mut z = x.clone();
        eq_chain(RATE, Place::Stereo, 4.0, Kind::Peaking).process(&mut y, None);
        let c = Coeffs::new(Params { kind: Kind::Peaking, freq: 1_000.0, q: 1.0, gain_db: 4.0 }, RATE);
        State::default().process(&c, &mut z);
        assert_eq!(y, z);
    }
}
