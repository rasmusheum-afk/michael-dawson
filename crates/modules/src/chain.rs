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

/// The EQ's 24 points (the Graph EQ artifact sets none; owner's notes, 2026-12-10), plus one for
/// the Sweep's imagined cut (design chat p. 110).
pub const MAX_BANDS: usize = 25;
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
    /// A cut's slope after the Graph EQ artifact (12, 24 or 48 dB per octave, as that many
    /// Butterworth sections over 12), or 0: one section at the band's own Q, as before.
    pub slope: u32,
    /// The band's frequency and Q as set.
    pub freq: f64,
    pub q: f64,
    /// The sections after the first (`coeffs` is the first) and how many sections there are
    /// (1 to 4). Private: the render path's loops rely on `sections` staying within `more`.
    more: [Coeffs; 3],
    sections: usize,
    /// While a new slope comes in, the cascade it had (`old_n` sections) fades out over `fade`
    /// more samples of `fade_len`, so a slope change never clicks (RAMP_MS).
    old: [Coeffs; 4],
    old_n: usize,
    fade: usize,
    fade_len: usize,
    /// A slope asked for while another still fades in: it fades in once that fade ends, so two
    /// quick changes never cut a fade short.
    pending: Option<u32>,
    /// Whether the band has run since its filters were last cleared: a band that has not has
    /// nothing to fade from.
    live: bool,
    /// Whether the band is at rest and has not run since (new, renewed, switched off and out, or
    /// reset): it has no gain or level to glide from, so its settings are taken at once. A new
    /// place clears its filters but not this: its gain and detector go on.
    rested: bool,
    /// The Graph EQ artifact's dynamics, when `ratio` is above 0: the band's level (peak or RMS,
    /// with its own attack and release, from its own frequency or another one) moves the gain by
    /// a ratio over the threshold with a soft knee, as far as the Range, worked out every 32
    /// samples at 48 kHz. Ratio 0 keeps the older switch (the whole Range on or off, gliding).
    pub ratio: f64,
    pub knee: f64,
    pub listen_hz: f64,
    pub rms: bool,
    a_att: f64,
    a_rel: f64,
    /// The artifact's detector filter (its own field, so pushing the same settings again never
    /// restarts it), its state for the second side, and its level (amplitude, and power for RMS).
    adet: Coeffs,
    det_st2: State,
    amp: f64,
    pw: f64,
    /// The artifact's gain moves from `g_from` to the block's target `g_to` sample by sample over
    /// the block (`g_i` samples in so far), so it never steps (rule 6).
    g_from: f64,
    g_to: f64,
    g_i: usize,
    /// After the band comes into the artifact's dynamics, or one of their settings changes, its
    /// target glides from `g_set` (where the gain stood or was heading) to what the detector asks
    /// over `enter` more samples of RAMP_MS.
    g_set: f64,
    enter: usize,
    /// When the band stops moving, or moves another way, its gain glides from where it stood
    /// (`s_from`) to where it goes now over `s_left` more samples of RAMP_MS. A new resting gain
    /// on a still band, or on one moving by the older switch, is taken at once, as before.
    s_from: f64,
    s_left: usize,
    /// Switched on or off while heard (Solo, Mute), the band fades in or out: how much of it is
    /// heard goes from `w_from` to all of it (on) or none (off) over `w_left` more samples of
    /// RAMP_MS. Switched off, it plays on until it is out.
    w_from: f64,
    w_left: usize,
}

/// What the artifact's gain follows: whether the band moves by the artifact's dynamics (`art`) or
/// by the older switch (`older`), and the settings its target is worked out from.
#[derive(Clone, Copy, PartialEq)]
struct Law {
    art: bool,
    older: bool,
    gain_db: f64,
    threshold_db: f64,
    range_db: f64,
    ratio: f64,
    knee: f64,
    dynamic: Dynamic,
}

impl Band {
    fn flat(rate: f64) -> Band {
        let shape = Shape::new(Kind::Peaking, 1_000.0, 1.0, rate);
        let flat = Coeffs { b0: 1.0, b1: 0.0, b2: 0.0, a1: 0.0, a2: 0.0 };
        Band {
            on: false,
            coeffs: flat,
            comp: flat,
            shape,
            kind: Kind::Peaking,
            gain_db: 0.0,
            place: Place::Stereo,
            dynamic: Dynamic::Static,
            threshold_db: -30.0,
            range_db: 0.0,
            det: flat,
            det_st: State::default(),
            env: 0.0,
            glide: 0.0,
            gain_now: 0.0,
            slope: 0,
            freq: 1_000.0,
            q: 1.0,
            more: [flat; 3],
            sections: 1,
            old: [flat; 4],
            old_n: 1,
            fade: 0,
            fade_len: 1,
            pending: None,
            live: false,
            rested: true,
            ratio: 0.0,
            knee: 6.0,
            listen_hz: 0.0,
            rms: false,
            a_att: 0.0,
            a_rel: 0.0,
            adet: flat,
            det_st2: State::default(),
            amp: 0.0,
            pw: 0.0,
            g_from: 0.0,
            g_to: 0.0,
            g_i: usize::MAX,
            g_set: 0.0,
            enter: 0,
            s_from: 0.0,
            s_left: 0,
            w_from: 0.0,
            w_left: 0,
        }
    }

    /// The band's filters from its shape, its slope and the gain it runs at now: a cut with a
    /// slope is that many Butterworth sections (section k of m at Q = 1 / (2 sin((2k + 1)π / 4m))),
    /// anything else one section at its own Q, and the opposite gain for a pair's other half.
    fn build(&mut self, rate: f64) {
        self.sections = 1;
        if matches!(self.kind, Kind::HighPass | Kind::LowPass) && self.slope > 0 {
            let m = ((self.slope / 12) as usize).clamp(1, 4);
            for k in 0..m {
                let q = 1.0 / (2.0 * libm::sin(((2 * k + 1) as f64) * core::f64::consts::PI / (4.0 * m as f64)));
                let c = Coeffs::new(Params { kind: self.kind, freq: self.freq, q, gain_db: 0.0 }, rate);
                if k == 0 {
                    self.coeffs = c;
                    self.comp = c;
                } else {
                    self.more[k - 1] = c;
                }
            }
            self.sections = m;
        } else {
            self.coeffs = self.shape.coeffs(self.gain_now);
            self.comp = self.shape.coeffs(-self.gain_now);
        }
    }

    /// Hold the artifact's gain where it stands: the next block moves it on from here.
    fn hold(&mut self) {
        self.g_from = self.gain_now;
        self.g_to = self.gain_now;
        self.g_i = usize::MAX;
    }

    fn law(&self) -> Law {
        let m = self.moves();
        Law {
            art: m && self.ratio > 0.0,
            older: m && self.ratio <= 0.0,
            gain_db: self.gain_db,
            threshold_db: self.threshold_db,
            range_db: self.range_db,
            ratio: self.ratio,
            knee: self.knee,
            dynamic: self.dynamic,
        }
    }

    /// After a setter, from how the band moved before (`before`): the gain and the detectors go
    /// on from where they stand. Into the artifact's dynamics, the detector starts from the older
    /// one's level (none from rest) and the gain from where it stands; out of them, the older
    /// switch takes over from there; at rest, everything that moves it is cleared. Once the EQ
    /// has been heard (`ran`), a new target of the artifact's dynamics glides in over `ramp`
    /// samples (RAMP_MS), and so does the gain of a band that stops moving or moves another way.
    /// Before that the band stands at its resting gain, as in a new chain. The same settings
    /// again change nothing.
    fn settle(&mut self, before: Law, ramp: usize, ran: bool, rate: f64) {
        let now = self.law();
        let stood = self.gain_now;
        if now.art {
            if !before.art {
                self.det_st = State::default();
                self.det_st2 = State::default();
                self.amp = libm::sqrt(self.env);
                self.pw = self.env;
                self.hold();
                self.g_set = self.gain_now;
                self.enter = if ran { ramp } else { 0 };
            } else if now != before {
                self.g_set = self.g_to;
                self.enter = if ran { ramp } else { 0 };
            }
            if !ran {
                self.gain_now = self.gain_db;
                self.hold();
            }
            // The artifact's own ramp carries the gain on from here.
            self.s_left = 0;
        } else {
            if before.art {
                if ran && now.older && libm::fabs(self.range_db) > 1e-9 {
                    self.glide = ((self.gain_now - self.gain_db) / self.range_db).clamp(0.0, 1.0);
                    self.env = self.amp * self.amp;
                }
                self.det_st = State::default();
                self.enter = 0;
            }
            if !now.older {
                self.glide = 0.0;
                self.env = 0.0;
                self.det_st = State::default();
            }
            self.amp = 0.0;
            self.pw = 0.0;
            self.det_st2 = State::default();
            let to = self.gain_db + if now.older { self.range_db * self.glide } else { 0.0 };
            let path = before.art != now.art || before.older != now.older;
            if ran && path && self.has_gain() && libm::fabs(stood - to) > 1e-9 {
                self.s_from = stood;
                self.s_left = ramp;
                self.gain_now = stood;
            } else if self.s_left == 0 || !self.has_gain() || !ran {
                self.s_left = 0;
                self.gain_now = to;
            }
            // Otherwise a glide under way goes on, to the new resting gain.
        }
        self.build(rate);
    }

    /// How far the Graph EQ artifact's dynamics move the band at `level` dB, 0 to 1 of its Range:
    /// the excess over the threshold (under it, for a band that reacts when quiet) through a soft
    /// knee, times 1 − 1/ratio, over the Range.
    fn activity(&self, level: f64) -> f64 {
        let kn = if self.knee > 0.01 { self.knee } else { 0.01 };
        let over = if self.dynamic == Dynamic::Quieter { self.threshold_db - level } else { level - self.threshold_db };
        let y = if over <= -kn / 2.0 {
            0.0
        } else if over >= kn / 2.0 {
            over
        } else {
            (over + kn / 2.0) * (over + kn / 2.0) / (2.0 * kn)
        };
        let ratio = if self.ratio > 1.0 { self.ratio } else { 1.0 };
        let range = libm::fabs(self.range_db);
        let a = y * (1.0 - 1.0 / ratio) / (if range > 0.1 { range } else { 0.1 });
        a.clamp(0.0, 1.0)
    }

    /// The gain the artifact's dynamics give now, from the detector's envelope.
    fn artifact_gain(&self) -> f64 {
        self.gain_db + self.range_db * self.activity(20.0 * libm::log10(self.amp + 1e-9))
    }

    fn has_gain(&self) -> bool {
        matches!(self.kind, Kind::Peaking | Kind::LowShelf | Kind::HighShelf)
    }

    /// How much of the band is heard, 0 to 1: all of it on, none off, and in between while it
    /// fades in or out after a switch (`w_left` more samples of `ramp`, RAMP_MS).
    fn wet(&self, ramp: usize) -> f64 {
        let to = if self.on { 1.0 } else { 0.0 };
        if self.w_left == 0 {
            to
        } else {
            to + (self.w_from - to) * (self.w_left as f64 / ramp as f64)
        }
    }

    fn moves(&self) -> bool {
        self.dynamic != Dynamic::Static && self.has_gain()
    }
}

pub struct Eq {
    pub bands: [Band; MAX_BANDS],
    pub n: usize,
    states: [[State; MAX_BANDS]; 2],
    /// A cut's sections after the first, per side.
    more_states: [[[State; 3]; MAX_BANDS]; 2],
    /// The cascade a band is fading out of after a slope change, per side.
    old_states: [[[State; 4]; MAX_BANDS]; 2],
    /// RAMP_MS in samples: how long a slope change crossfades, and a new dynamic target glides.
    fade_len: usize,
    rate: f64,
    /// Whether the EQ has played since it was made or reset: before that a new setting has
    /// nothing to glide from.
    ran: bool,
    /// Whether its slot has played since it was made or reset, bypassed or not: before that a
    /// bypass switch has nothing to glide from.
    played: bool,
    /// Whether the EQ is in (not bypassed), and the glide there after a switch: from `e_from`
    /// of its output (the rest its input) to all of it, or none, over `e_left` more samples of
    /// RAMP_MS.
    engaged: bool,
    e_from: f64,
    e_left: usize,
    /// The artifact's RMS detector (20 ms) and its gain block (32 samples at 48 kHz).
    a_pow: f64,
    blk: usize,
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
    /// Boxed: an EQ holds 25 bands, and every slot is as large as its largest kind.
    Eq { eq: alloc::boxed::Box<Eq>, bypass: bool },
    Comp { comp: Comp, bypass: bool },
    /// Saturation (draft pp. 50–52). It keeps running when bypassed and passes its input on late
    /// by its latency, so bypass neither moves the timing nor clicks back in.
    Sat { sat: alloc::boxed::Box<Saturation>, bypass: bool, old: Option<alloc::boxed::Box<Saturation>>, fade: usize },
    /// The Compressor after the owner's LUFS compressor and gate artifact (`loom_comp`). Late by
    /// its longest lookahead whatever the setting, bypassed or not, so neither a new lookahead
    /// nor switching moves the timing; it glides in and out.
    Loom { comp: alloc::boxed::Box<Loom>, bypass: bool },
    /// Smart-rider (owner's description, 2026-12-23): gains per band read at the song's position.
    Smart { rider: alloc::boxed::Box<crate::smart::Slot> },
    /// The fitted Smart-rider: its strip and its gain read at the song's position.
    Fitted { rider: alloc::boxed::Box<crate::fitted::Slot> },
}

pub struct Chain {
    pub rate: f64,
    pub slots: Vec<Slot>,
    /// Auto-gain after each slot, where it is switched on (owner's notes, 2026-12-10).
    pub gains: Vec<Option<AutoGain>>,
    /// The song sample the next block's input starts at, for a slot that reads the time line.
    pub at: i64,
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
            more_states: [[[State::default(); 3]; MAX_BANDS]; 2],
            old_states: [[[State::default(); 4]; MAX_BANDS]; 2],
            fade_len: (libm::round(RAMP_MS * 1e-3 * rate) as usize).max(1),
            rate,
            ran: false,
            played: false,
            engaged: true,
            e_from: 1.0,
            e_left: 0,
            a_pow: 1.0 - libm::exp(-1.0 / (0.020 * rate)),
            blk: (libm::round(0.000_666_666_666_666_7 * rate) as usize).max(1),
            att: 1.0 - libm::exp(-1.0 / (0.010 * rate)),
            rel: 1.0 - libm::exp(-1.0 / (0.120 * rate)),
            glide: 1.0 - libm::exp(-1.0 / (0.020 * rate)),
            step: (libm::round(0.000_333 * rate) as usize).max(1),
            tick: 0,
        }
    }

    /// Band `b`'s filters and detectors back to silence, with no fade under way (a slope that was
    /// waiting for one is the band's slope from here, and a switch is over) and no glide.
    fn clear_band(&mut self, b: usize) {
        for side in 0..2 {
            self.states[side][b] = State::default();
            self.more_states[side][b] = [State::default(); 3];
            self.old_states[side][b] = [State::default(); 4];
        }
        let x = &mut self.bands[b];
        x.det_st = State::default();
        x.det_st2 = State::default();
        x.env = 0.0;
        x.glide = 0.0;
        x.amp = 0.0;
        x.pw = 0.0;
        x.fade = 0;
        if let Some(p) = x.pending.take() {
            x.slope = p;
        }
        x.enter = 0;
        x.s_left = 0;
        x.w_left = 0;
        x.live = false;
        x.rested = true;
    }

    /// Band `b` back to silence and at rest, as in a new chain: so it comes in again after a
    /// switch off, or a reset, as a new band does.
    fn rest_band(&mut self, b: usize) {
        self.clear_band(b);
        let rate = self.rate;
        let x = &mut self.bands[b];
        x.gain_now = x.gain_db;
        x.hold();
        x.build(rate);
    }

    /// Band `b` taken up by a new band (the Sweep's, or a point added after one was removed):
    /// from silence and at rest, since what its slot held belonged to another band, and off
    /// until its own setting switches it on (fading in, once the EQ has been heard). Its
    /// settings follow.
    fn renew_band(&mut self, b: usize) {
        let x = &mut self.bands[b];
        x.on = false;
        x.dynamic = Dynamic::Static;
        x.ratio = 0.0;
        self.rest_band(b);
    }

    /// Band `b` switched on or off (Solo and Mute do this while the mix plays). While the EQ is
    /// heard, a band switched off plays on and fades out over RAMP_MS, then stops and goes back
    /// to silence and rest; a band switched on fades in over RAMP_MS from there, or from as far
    /// as its fade out had got. When nothing of it is heard (the EQ has not played since it was
    /// made or reset, it is bypassed, or the band has not run), it is out, or in, at once. The
    /// same switch again changes nothing (rule 6).
    fn switch_band(&mut self, b: usize, on: bool, heard: bool) {
        let ramp = self.fade_len;
        let x = &mut self.bands[b];
        if x.on == on {
            return;
        }
        let (w, running) = (x.wet(ramp), x.on || x.w_left > 0);
        x.on = on;
        if heard && (on || (running && x.live)) {
            x.w_from = w;
            x.w_left = ramp;
        } else {
            x.w_left = 0;
            if !on {
                self.rest_band(b);
            }
        }
    }

    /// Every band back to silence and at rest, from the start of its gain blocks, as in a new
    /// EQ: after a reset, and when it comes back in after it was bypassed and out (what its
    /// filters held is from before).
    fn restart(&mut self) {
        self.tick = 0;
        self.ran = false;
        for b in 0..MAX_BANDS {
            self.rest_band(b);
        }
    }

    /// How much of the EQ's output is heard now (the rest is its input): 1 in, 0 bypassed, and
    /// in between while it glides after a switch (`e_left` more samples of RAMP_MS).
    fn engaged_wet(&self) -> f64 {
        let to = if self.engaged { 1.0 } else { 0.0 };
        if self.e_left == 0 {
            to
        } else {
            to + (self.e_from - to) * (self.e_left as f64 / self.fade_len as f64)
        }
    }

    /// Whether anything the EQ makes is heard: it is in, or still gliding out.
    fn heard(&self) -> bool {
        self.engaged || self.e_left > 0
    }

    /// The EQ switched in (`on`) or bypassed: Bypass, and B and X while they are held. Once its
    /// slot has played, it glides from its input to its output, or back, over RAMP_MS, from as
    /// far as a glide under way had got (rule 6). Bypassed and out, it stops: its input passes
    /// untouched (bit-exact). Back in after that, it starts again from silence and at rest, as a
    /// new EQ does, and fades in. Before its slot has played there is nothing to glide from: it
    /// is in, or out, at once. The same switch again changes nothing.
    fn engage(&mut self, on: bool) {
        if self.engaged == on {
            return;
        }
        let (w, gliding) = (self.engaged_wet(), self.e_left > 0);
        self.engaged = on;
        if !self.played {
            self.e_left = 0;
            return;
        }
        if on && !gliding {
            self.restart();
        }
        self.e_from = w;
        self.e_left = self.fade_len;
    }

    /// Fade band `b` into `slope` over RAMP_MS from the cascade it has now: the sections both
    /// have play on from their states, the ones it did not have start from silence.
    fn start_fade(&mut self, b: usize, slope: u32) {
        let x = &mut self.bands[b];
        x.old = [x.coeffs, x.more[0], x.more[1], x.more[2]];
        x.old_n = x.sections.clamp(1, 4);
        x.fade_len = self.fade_len;
        x.fade = self.fade_len;
        x.pending = None;
        for side in 0..2 {
            let m = self.more_states[side][b];
            self.old_states[side][b] = [self.states[side][b], m[0], m[1], m[2]];
            for k in x.old_n - 1..3 {
                self.more_states[side][b][k] = State::default();
            }
        }
        x.slope = slope;
        x.build(self.rate);
    }

    /// The dynamic move of band `b` now, in dB (0 for a static band).
    pub fn moved(&self, b: usize) -> f64 {
        self.bands.get(b).map_or(0.0, |x| if x.moves() { x.gain_now - x.gain_db } else { 0.0 })
    }

    fn process(&mut self, l: &mut [f32], r: Option<&mut [f32]>) {
        if l.is_empty() {
            return;
        }
        self.played = true;
        if !self.heard() {
            return; // bypassed and out: the input passes untouched (bit-exact)
        }
        self.ran = true;
        let plain = self.e_left == 0 && self.bands[..self.n].iter().all(|b| b.w_left == 0 && (!b.on || (b.place == Place::Stereo && !b.moves() && b.fade == 0 && b.s_left == 0)));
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
            for k in 0..self.bands[b].sections.saturating_sub(1).min(3) {
                let c = self.bands[b].more[k];
                self.more_states[0][b][k].process(&c, l);
            }
        }
        if let Some(r) = r {
            for b in 0..self.n {
                if !self.bands[b].on {
                    continue;
                }
                let c = self.bands[b].coeffs;
                self.states[1][b].process(&c, r);
                for k in 0..self.bands[b].sections.saturating_sub(1).min(3) {
                    let c = self.bands[b].more[k];
                    self.more_states[1][b][k].process(&c, r);
                }
            }
        }
        for b in self.bands[..self.n].iter_mut() {
            b.live |= b.on;
            b.rested &= !b.on;
        }
    }
}

/// Between `dry` and `wet` by `w`, landing exactly on either end.
#[inline]
fn mix(dry: f64, wet: f64, w: f64) -> f64 {
    if w <= 0.0 {
        dry
    } else if w >= 1.0 {
        wet
    } else {
        dry + (wet - dry) * w
    }
}

/// One sample through a band's first section and the rest of its cut's sections; while a new
/// slope comes in, faded from the cascade it had.
#[inline]
fn cascade(first: &mut State, rest: &mut [State; 3], old: &mut [State; 4], band: &Band, x: f64) -> f64 {
    let mut y = first.step(&band.coeffs, x);
    for k in 0..band.sections.saturating_sub(1).min(3) {
        y = rest[k].step(&band.more[k], y);
    }
    if band.fade == 0 {
        return y;
    }
    let mut z = x;
    for k in 0..band.old_n.min(4) {
        z = old[k].step(&band.old[k], z);
    }
    let t = 1.0 - band.fade as f64 / band.fade_len as f64;
    z + (y - z) * t
}

/// The Graph EQ artifact's detector input for a band, as power: Stereo reads both sides (the
/// mean of their powers), Mid and Side their image ((L ± R) / √2), Left and Right their side. A
/// mono signal is read as dual mono (its Side is silent).
#[inline]
fn detector_power(band: &mut Band, stereo: bool, a: f64, b: f64) -> f64 {
    let sq = core::f64::consts::FRAC_1_SQRT_2;
    let det = band.adet;
    if !stereo {
        return match band.place {
            Place::Side => 0.0,
            Place::Mid => {
                let y = band.det_st.step(&det, 2.0 * a * sq);
                y * y
            }
            _ => {
                let y = band.det_st.step(&det, a);
                y * y
            }
        };
    }
    match band.place {
        Place::Stereo => {
            let y0 = band.det_st.step(&det, a);
            let y1 = band.det_st2.step(&det, b);
            (y0 * y0 + y1 * y1) * 0.5
        }
        Place::Mid | Place::Side => {
            let x = if band.place == Place::Mid { (a + b) * sq } else { (a - b) * sq };
            let y = band.det_st.step(&det, x);
            y * y
        }
        Place::Left | Place::Right => {
            let y = band.det_st.step(&det, if band.place == Place::Left { a } else { b });
            y * y
        }
    }
}

/// The detector's envelope after one sample: peak (the amplitude) or RMS (power over 20 ms),
/// with the band's attack and release.
#[inline]
fn detector_step(band: &mut Band, pw: f64, a_pow: f64) {
    let v = if band.rms {
        band.pw += (pw - band.pw) * a_pow;
        if band.pw < 1e-30 {
            band.pw = 0.0;
        }
        libm::sqrt(band.pw)
    } else {
        libm::sqrt(pw)
    };
    band.amp += (v - band.amp) * (if v > band.amp { band.a_att } else { band.a_rel });
    if band.amp < 1e-15 {
        band.amp = 0.0; // never left to fall into denormals in silence
    }
}

impl Eq {
    /// Sample by sample, each point in its own image: a Mid or Side point splits the signal into
    /// Mid = (L + R) / 2 and Side = (L − R) / 2 and puts it back, exactly, so pairs of both kinds
    /// can be mixed in any order. A mono signal is all Mid: a Side point gives it the Mid half of
    /// its pair, and Left, Right and Side cuts leave it alone.
    fn process_pairs(&mut self, l: &mut [f32], mut r: Option<&mut [f32]>) {
        let stereo = r.is_some();
        let ramp = self.fade_len;
        for i in 0..l.len() {
            let mut a = l[i] as f64;
            let mut b = r.as_deref().map_or(a, |rr| rr[i] as f64);
            let (in_a, in_b) = (a, b);
            let update = self.tick % self.step == 0;
            let block = self.tick % self.blk == 0;
            let blk = self.blk;
            self.tick = self.tick.wrapping_add(1);
            for k in 0..self.n {
                let band = &mut self.bands[k];
                if !band.on && band.w_left == 0 {
                    continue;
                }
                // What comes into the band, for it to fade from while it is switched on or off.
                let (pa, pb) = (a, b);
                if band.moves() && band.ratio > 0.0 {
                    // The Graph EQ artifact's dynamics: the gain follows the level through the
                    // ratio and knee, worked out once per block; after a new setting the target
                    // glides in from where it was over RAMP_MS.
                    let pw = detector_power(band, stereo, in_a, in_b);
                    detector_step(band, pw, self.a_pow);
                    if block {
                        let law = band.artifact_gain();
                        band.g_from = band.gain_now;
                        band.g_to = if band.enter > 0 { band.g_set + (law - band.g_set) * (1.0 - band.enter as f64 / ramp as f64) } else { law };
                        band.g_i = 0;
                    }
                    if band.enter > 0 {
                        band.enter -= 1;
                    }
                    // Over the block the gain moves to its target a sample at a time, never in
                    // one step (the artifact steps once per block). A Stereo band has no other
                    // half, so its opposite filter waits for the next setting.
                    if band.g_i < blk {
                        band.g_i += 1;
                        let g = band.g_from + (band.g_to - band.g_from) * (band.g_i as f64 / blk as f64);
                        if libm::fabs(g - band.gain_now) > 1e-6 {
                            band.gain_now = g;
                            band.coeffs = band.shape.coeffs(g);
                            if band.place != Place::Stereo {
                                band.comp = band.shape.coeffs(-g);
                            }
                        }
                    }
                } else if band.moves() {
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
                    if update && band.s_left == 0 {
                        let g = band.gain_db + band.range_db * band.glide;
                        if libm::fabs(g - band.gain_now) > 1e-3 {
                            band.gain_now = g;
                            band.coeffs = band.shape.coeffs(g);
                            band.comp = band.shape.coeffs(-g);
                        }
                    }
                }
                if band.s_left > 0 {
                    // Stopped moving, or moving another way: from where it stood to where it goes
                    // now, a sample at a time, landing exactly on it.
                    band.s_left -= 1;
                    let to = band.gain_db + if band.moves() { band.range_db * band.glide } else { 0.0 };
                    let g = if band.s_left == 0 { to } else { to + (band.s_from - to) * (band.s_left as f64 / ramp as f64) };
                    if band.s_left == 0 || libm::fabs(g - band.gain_now) > 1e-6 {
                        band.gain_now = g;
                        band.coeffs = band.shape.coeffs(g);
                        if band.place != Place::Stereo {
                            band.comp = band.shape.coeffs(-g);
                        }
                    }
                }
                let band = &self.bands[k];
                let pair = band.has_gain();
                let [s0, s1] = &mut self.states;
                let (st0, st1) = (&mut s0[k], &mut s1[k]);
                let [m0, m1] = &mut self.more_states;
                let (mo0, mo1) = (&mut m0[k], &mut m1[k]);
                let [o0, o1] = &mut self.old_states;
                let (ol0, ol1) = (&mut o0[k], &mut o1[k]);
                if !stereo {
                    match band.place {
                        Place::Stereo | Place::Mid => a = cascade(st0, mo0, ol0, band, a),
                        Place::Side if pair => a = st0.step(&band.comp, a),
                        _ => {}
                    }
                } else {
                    match band.place {
                        Place::Stereo => {
                            a = cascade(st0, mo0, ol0, band, a);
                            b = cascade(st1, mo1, ol1, band, b);
                        }
                        Place::Mid | Place::Side => {
                            let (mut m, mut s) = ((a + b) * 0.5, (a - b) * 0.5);
                            let (lead, other) = if band.place == Place::Mid { (&mut m, &mut s) } else { (&mut s, &mut m) };
                            *lead = cascade(st0, mo0, ol0, band, *lead);
                            if pair {
                                *other = st1.step(&band.comp, *other);
                            }
                            a = m + s;
                            b = m - s;
                        }
                        Place::Left | Place::Right => {
                            let (lead, other) = if band.place == Place::Left { (&mut a, &mut b) } else { (&mut b, &mut a) };
                            *lead = cascade(st0, mo0, ol0, band, *lead);
                            if pair {
                                *other = st1.step(&band.comp, *other);
                            }
                        }
                    }
                }
                let band = &mut self.bands[k];
                if band.w_left > 0 {
                    // Switched on or off: between what came in and what the band makes, a
                    // sample at a time, landing exactly on one of them.
                    band.w_left -= 1;
                    let w = band.wet(ramp);
                    a = mix(pa, a, w);
                    b = mix(pb, b, w);
                }
                band.live = true;
                band.rested = false;
                if band.fade > 0 {
                    band.fade -= 1;
                    // A slope asked for during the fade comes in now.
                    if band.fade == 0 {
                        if let Some(s) = band.pending {
                            self.start_fade(k, s);
                        }
                    }
                }
                if !self.bands[k].on && self.bands[k].w_left == 0 {
                    // Faded out: it stops here, back to silence and rest.
                    self.rest_band(k);
                }
            }
            if self.e_left > 0 {
                // Bypass switched: between the EQ's input and its output, a sample at a time,
                // landing exactly on one of them.
                self.e_left -= 1;
                let w = self.engaged_wet();
                a = mix(in_a, a, w);
                b = mix(in_b, b, w);
            }
            l[i] = a as f32;
            if let Some(rr) = r.as_deref_mut() {
                rr[i] = b as f32;
            }
            if !self.heard() {
                // Glided out: it stops here, and the rest of the block is its input, untouched.
                return;
            }
        }
    }
}

impl Default for Eq {
    fn default() -> Self {
        Eq::new()
    }
}

/// The level the Graph EQ artifact's detector reads for one band over a whole signal, once per
/// block (32 samples at 48 kHz), in dB, into `out`; returns how many blocks were written. The
/// artifact's automatic threshold is its 75th percentile, and the band's meter spans it. The
/// detector is the one the chain runs (`set_eq_band_extra`). Analysis, never the render path:
/// it makes a chain of its own.
#[allow(clippy::too_many_arguments)]
pub fn eq_band_levels(l: &[f32], r: Option<&[f32]>, rate: f64, place: Place, kind: Kind, freq: f64, q: f64, listen_hz: f64, attack_ms: f64, release_ms: f64, rms: bool, out: &mut [f32]) -> usize {
    let mut c = Chain::new(rate);
    c.set_eq(0, false);
    c.set_eq_band(0, 0, 1, kind, freq, q, 0.0, true);
    c.set_eq_band_more(0, 0, place, Dynamic::Louder, -40.0, -1.0);
    c.set_eq_band_extra(0, 0, 0, 2.0, 6.0, attack_ms, release_ms, rms, listen_hz);
    let Some(Slot::Eq { eq, .. }) = c.slots.get_mut(0) else { return 0 };
    let (a_pow, blk) = (eq.a_pow, eq.blk);
    let band = &mut eq.bands[0];
    let stereo = r.is_some();
    let n = match r {
        Some(r) if r.len() < l.len() => r.len(),
        _ => l.len(),
    };
    let mut k = 0;
    for i in 0..n {
        let a = l[i] as f64;
        let b = r.map_or(a, |r| r[i] as f64);
        let pw = detector_power(band, stereo, a, b);
        detector_step(band, pw, a_pow);
        if (i + 1) % blk == 0 {
            if k >= out.len() {
                break;
            }
            out[k] = (20.0 * libm::log10(band.amp + 1e-9)) as f32;
            k += 1;
        }
    }
    k
}

/// The Graph EQ artifact's stereo readouts, per window of 500 ms every 250 ms (at the signal's
/// rate): the correlation of Left and Right, the same below 150 Hz (both sides through two
/// 150 Hz low-passes at Q 0.71), and the Side's share of the power, Side / (Mid + Side), with
/// Mid = L + R and Side = L − R. A window that is all silence reads 0. Writes up to the shortest
/// output's length and returns how many windows it wrote. Analysis for the EQ's window, never
/// the render path; nothing is allocated.
pub fn corr_series(l: &[f32], r: &[f32], rate: f64, rho: &mut [f32], low: &mut [f32], side: &mut [f32]) -> usize {
    let n = l.len().min(r.len());
    let hop = (libm::round(rate * 0.25) as usize).max(1);
    let win = 2 * hop;
    let count = if n >= win { (n - win) / hop + 1 } else { 1 };
    let cap = count.min(rho.len()).min(low.len()).min(side.len());
    let c = Coeffs::new(Params { kind: Kind::LowPass, freq: 150.0, q: 0.71, gain_db: 0.0 }, rate);
    let (mut l1, mut l2, mut r1, mut r2) = (State::default(), State::default(), State::default(), State::default());
    // The sums of one hop: ll, rr, lr, and the same below 150 Hz, then Mid and Side power.
    let mut prev = [0f64; 8];
    let mut cur = [0f64; 8];
    let mut written = 0;
    let write = |w: usize, a: &[f64; 8], b: &[f64; 8], rho: &mut [f32], low: &mut [f32], side: &mut [f32]| {
        let s = |k: usize| a[k] + b[k];
        rho[w] = (s(2) / libm::sqrt(s(0) * s(1) + 1e-20)) as f32;
        low[w] = (s(5) / libm::sqrt(s(3) * s(4) + 1e-20)) as f32;
        side[w] = (s(7) / (s(6) + s(7) + 1e-20)) as f32;
    };
    for i in 0..n {
        let (x, y) = (l[i] as f64, r[i] as f64);
        let p = l2.step(&c, l1.step(&c, x));
        let q = r2.step(&c, r1.step(&c, y));
        let (m, d) = (x + y, x - y);
        cur[0] += x * x;
        cur[1] += y * y;
        cur[2] += x * y;
        cur[3] += p * p;
        cur[4] += q * q;
        cur[5] += p * q;
        cur[6] += m * m;
        cur[7] += d * d;
        if (i + 1) % hop == 0 {
            // Hop k ended: window k − 1 is hops k − 1 and k.
            let k = (i + 1) / hop - 1;
            if k >= 1 && k - 1 < cap {
                write(k - 1, &prev, &cur, rho, low, side);
                written = k;
            }
            prev = cur;
            cur = [0.0; 8];
        }
    }
    // A signal shorter than a window is read as one window.
    if written == 0 && cap > 0 {
        write(0, &prev, &cur, rho, low, side);
        written = 1;
    }
    written.min(cap)
}

impl Chain {
    pub fn new(rate: f64) -> Chain {
        Chain { rate, slots: Vec::new(), gains: Vec::new(), at: 0 }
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

    /// The EQ in slot `i`, bypassed or not. Switched while it plays, it glides in or out over
    /// RAMP_MS; bypassed and out, its input passes bit-exact.
    pub fn set_eq(&mut self, i: usize, bypass: bool) {
        if let Some(Slot::Eq { eq, bypass: b }) = self.slots.get_mut(i) {
            *b = bypass;
            eq.engage(!bypass);
            return;
        }
        let mut eq = alloc::boxed::Box::new(Eq::at_rate(self.rate));
        eq.engaged = !bypass;
        self.place(i, Slot::Eq { eq, bypass });
    }

    /// Set band `b` of the EQ in slot `i`; bands from `n` on are switched off. The band stays
    /// where it acts and keeps its detector; `set_eq_band_more` sets those. Switched on or off
    /// while the EQ is heard, the band fades in or out over RAMP_MS.
    pub fn set_eq_band(&mut self, i: usize, b: usize, n: usize, kind: Kind, freq: f64, q: f64, gain_db: f64, on: bool) {
        let rate = self.rate;
        if let Some(Slot::Eq { eq, .. }) = self.slots.get_mut(i) {
            let n = n.min(MAX_BANDS);
            if b < MAX_BANDS {
                // Bands coming in (the Sweep's, or a point added after one was removed; the first
                // band's call sees the count grow) start from silence and at rest.
                for k in eq.n..n.max(b + 1) {
                    eq.renew_band(k);
                }
                let (ramp, ran) = (eq.fade_len, eq.ran);
                let x = &mut eq.bands[b];
                let before = x.law();
                x.kind = kind;
                x.gain_db = gain_db;
                x.shape = Shape::new(kind, freq, q, rate);
                x.freq = freq;
                x.q = q;
                let det_kind = match kind {
                    Kind::LowShelf => Kind::LowPass,
                    Kind::HighShelf => Kind::HighPass,
                    _ => Kind::BandPass,
                };
                let det_q = if det_kind == Kind::BandPass { q } else { core::f64::consts::FRAC_1_SQRT_2 };
                x.det = Shape::new(det_kind, freq, det_q, rate).coeffs(0.0);
                // A band moving by the older switch starts its move again from where its glide
                // stands; one moving by the artifact's dynamics keeps the gain it has (a new
                // resting gain glides in), so an edit never jumps it; a still band rests. A band
                // that has not played since it was last at rest (new, or switched off and out)
                // has nothing to glide from and takes its settings at once.
                let from = ran && !x.rested;
                x.settle(before, ramp, from, rate);
                let heard = ran && eq.heard();
                eq.switch_band(b, on, heard);
            }
            eq.n = n;
        }
    }

    /// Where band `b` of the EQ in slot `i` acts, and whether it moves. A new place starts the
    /// band's filters from silence (their state belonged to another image).
    pub fn set_eq_band_more(&mut self, i: usize, b: usize, place: Place, dynamic: Dynamic, threshold_db: f64, range_db: f64) {
        let rate = self.rate;
        if let Some(Slot::Eq { eq, .. }) = self.slots.get_mut(i) {
            if b < MAX_BANDS {
                if eq.bands[b].place != place {
                    // Every section, and any fade, belonged to another image (a slope waiting
                    // for the fade is the band's from here), and so did the detector's second side.
                    for side in 0..2 {
                        eq.states[side][b] = State::default();
                        eq.more_states[side][b] = [State::default(); 3];
                        eq.old_states[side][b] = [State::default(); 4];
                    }
                    let x = &mut eq.bands[b];
                    x.fade = 0;
                    if let Some(p) = x.pending.take() {
                        x.slope = p;
                    }
                    x.det_st2 = State::default();
                    x.live = false;
                }
                let (ramp, ran) = (eq.fade_len, eq.ran);
                let x = &mut eq.bands[b];
                let before = x.law();
                // A new place starts the band's filters from silence, but its gain and detector
                // go on unless it was at rest.
                let from = ran && !x.rested;
                x.place = place;
                x.dynamic = dynamic;
                x.threshold_db = threshold_db;
                x.range_db = range_db;
                x.settle(before, ramp, from, rate);
            }
        }
    }

    /// What band `b` of the EQ in slot `i` takes after the Graph EQ artifact (owner's notes,
    /// 2026-12-10), set after `set_eq_band` and `set_eq_band_more`: a cut's slope (12, 24 or 48
    /// dB per octave; 0 keeps one section at the band's own Q), and, with `ratio` above 0, the
    /// artifact's dynamics (ratio, knee in dB, the detector's attack and release in ms, RMS or
    /// peak, and the frequency it listens to, 0 for the band's own). A new slope fades in over
    /// RAMP_MS from the cascade the band had. Moving into the artifact's dynamics keeps the gain
    /// where it stands and its detector starts from the older one's level; moving out, the older
    /// glide takes over from where the gain stands. The same settings again change nothing.
    #[allow(clippy::too_many_arguments)]
    pub fn set_eq_band_extra(&mut self, i: usize, b: usize, slope: u32, ratio: f64, knee: f64, attack_ms: f64, release_ms: f64, rms: bool, listen_hz: f64) {
        let rate = self.rate;
        if let Some(Slot::Eq { eq, .. }) = self.slots.get_mut(i) {
            if b >= MAX_BANDS {
                return;
            }
            let cut = matches!(eq.bands[b].kind, Kind::HighPass | Kind::LowPass);
            let slope = if cut && matches!(slope, 12 | 24 | 48) { slope } else { 0 };
            let x = &eq.bands[b];
            // The slope the band is on its way to: the one waiting for a fade, or its own.
            if slope != x.pending.unwrap_or(x.slope) {
                if !(x.live && (x.on || x.w_left > 0) && eq.heard()) {
                    // Nothing of the band is heard: the new slope is in at once, its extra
                    // sections from silence, and any fade is over.
                    for side in 0..2 {
                        eq.more_states[side][b] = [State::default(); 3];
                        eq.old_states[side][b] = [State::default(); 4];
                    }
                    let x = &mut eq.bands[b];
                    x.fade = 0;
                    x.pending = None;
                    x.slope = slope;
                    x.build(rate);
                } else if x.fade == 0 {
                    eq.start_fade(b, slope);
                } else if slope == x.slope {
                    // Back to the slope fading in: nothing waits any more.
                    eq.bands[b].pending = None;
                } else {
                    eq.bands[b].pending = Some(slope);
                }
            }
            let (ramp, ran) = (eq.fade_len, eq.ran);
            let x = &mut eq.bands[b];
            let before = x.law();
            let artifact = ratio > 0.0 && ratio.is_finite();
            x.ratio = if artifact { ratio.clamp(1.0, 100.0) } else { 0.0 };
            if artifact {
                x.knee = if knee.is_finite() { knee.clamp(0.0, 24.0) } else { 6.0 };
                let att = if attack_ms.is_finite() && attack_ms > 0.1 { attack_ms } else { 0.1 };
                let rel = if release_ms.is_finite() && release_ms > 1.0 { release_ms } else { 1.0 };
                x.a_att = 1.0 - libm::exp(-1.0 / (att * 1e-3 * rate));
                x.a_rel = 1.0 - libm::exp(-1.0 / (rel * 1e-3 * rate));
                x.rms = rms;
                // The detector after the artifact: a band-pass at the band's frequency (or the one
                // it listens to) with the bell's Q held to 0.5..10, under a low shelf a low-pass
                // and over a high shelf a high-pass at Q 0.71. Its state plays on through a new
                // frequency, Q or kind, as the band's own filters do.
                let listen = listen_hz.is_finite() && listen_hz > 0.0;
                let fd = if listen { listen_hz.max(10.0).min(rate * 0.45) } else { x.freq };
                let (dk, dq) = match x.kind {
                    Kind::LowShelf => (Kind::LowPass, 0.71),
                    Kind::HighShelf => (Kind::HighPass, 0.71),
                    _ => (Kind::BandPass, x.q.max(0.5).min(10.0)),
                };
                x.adet = Shape::new(dk, fd, dq, rate).coeffs(0.0);
                x.listen_hz = if listen { listen_hz } else { 0.0 };
            }
            let from = ran && !x.rested;
            x.settle(before, ramp, from, rate);
        }
    }

    /// The level band `b` of the EQ in slot `i` reads now, in dB (the artifact's detector).
    pub fn eq_level(&self, i: usize, b: usize) -> f64 {
        match self.slots.get(i) {
            Some(Slot::Eq { eq, .. }) => eq.bands.get(b).map_or(-200.0, |x| if x.ratio > 0.0 { 20.0 * libm::log10(x.amp + 1e-9) } else { if x.env > 1e-20 { 10.0 * libm::log10(x.env) } else { -200.0 } }),
            _ => -200.0,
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

    /// Smart-rider in slot `i`, playing `table` (none: bypassed, or not analysed yet).
    pub fn set_smart(&mut self, i: usize, table: Option<alloc::rc::Rc<crate::smart::Table>>) {
        if let Some(Slot::Smart { rider }) = self.slots.get_mut(i) {
            rider.set(table);
            return;
        }
        let ramp = libm::round(crate::binaural::SWITCH_MS / 1000.0 * self.rate) as usize;
        let mut rider = alloc::boxed::Box::new(crate::smart::Slot::new(self.rate, ramp));
        rider.set(table);
        self.place(i, Slot::Smart { rider });
    }

    /// The fitted Smart-rider in slot `i`, playing `table` (none: bypassed, or not analysed yet).
    pub fn set_fitted(&mut self, i: usize, table: Option<alloc::rc::Rc<crate::fitted::Table>>) {
        if let Some(Slot::Fitted { rider }) = self.slots.get_mut(i) {
            rider.set(table);
            return;
        }
        let ramp = libm::round(crate::binaural::SWITCH_MS / 1000.0 * self.rate) as usize;
        let mut rider = alloc::boxed::Box::new(crate::fitted::Slot::new(ramp));
        rider.set(table);
        self.place(i, Slot::Fitted { rider });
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
                    eq.restart();
                    eq.played = false;
                    eq.e_left = 0;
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
                Slot::Smart { rider } => rider.reset(),
                Slot::Fitted { rider } => rider.reset(),
            }
        }
    }

    /// Run the chain in place over a mono buffer, or a left and right pair.
    pub fn process(&mut self, l: &mut [f32], mut r: Option<&mut [f32]>) {
        let rate = self.rate;
        let ramp = (libm::round(RAMP_MS / 1000.0 * rate) as usize).max(1);
        // Each slot hears the song as late as the slots before it make it.
        let mut at = self.at;
        for (i, s) in self.slots.iter_mut().enumerate() {
            if let Slot::Smart { rider } = s {
                rider.process(at, l, r.as_deref_mut());
                continue;
            }
            if let Slot::Fitted { rider } = s {
                rider.process(at, l, r.as_deref_mut());
                continue;
            }
            at -= slot_latency(s) as i64;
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
        // Bypassed, it glides out and then leaves its input alone.
        Slot::Eq { eq, .. } => eq.process(l, r.as_deref_mut()),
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
        // Run by the chain itself, which knows the time.
        Slot::Smart { .. } | Slot::Fitted { .. } => {}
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
        // Bypassed while it plays, it glides out over RAMP_MS and is bit-exact from there.
        c.set_eq(0, true);
        let mut d = src.clone();
        c.process(&mut d, None);
        let ramp = libm::round(RAMP_MS / 1000.0 * RATE) as usize;
        assert!(d[..ramp - 1] != src[..ramp - 1], "bypassed while playing, it was out at once");
        assert_eq!(d[ramp..], src[ramp..]);
        // Bypassed before it plays, it is bit-exact from the first sample.
        let mut c = Chain::new(RATE);
        c.set_eq(0, true);
        c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 6.0, true);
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

    #[test]
    fn a_cut_falls_by_its_slope_an_octave_past_its_frequency_at_both_rates() {
        // A digital Butterworth low cut of order n (12 dB per octave is order 2) is the analog one
        // through the bilinear transform, warped to meet it at its frequency: at f it is down
        // 10·log10(1 + (tan(π·fc/rate) / tan(π·f/rate))^2n) dB. An octave below 1 kHz that is
        // 12.3, 24.1 and 48.2 dB (48.25 at 44.1 kHz, where the warp is larger); at its own
        // frequency 3.01 dB for every slope.
        for rate in [44_100.0, 48_000.0] {
            for slope in [12u32, 24, 48] {
                for f in [500.0, 1_000.0] {
                    let w = libm::tan(core::f64::consts::PI * 1_000.0 / rate) / libm::tan(core::f64::consts::PI * f / rate);
                    let want = 10.0 * libm::log10(1.0 + libm::pow(w, (slope / 3) as f64));
                    let mut c = Chain::new(rate);
                    c.set_eq(0, false);
                    c.set_eq_band(0, 0, 1, Kind::HighPass, 1_000.0, 0.3, 0.0, true);
                    c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -30.0, 0.0);
                    c.set_eq_band_extra(0, 0, slope, 0.0, 6.0, 10.0, 120.0, false, 0.0);
                    let n = rate as usize;
                    let src = tone(rate, f, 0.5, n);
                    let mut b = src.clone();
                    c.process(&mut b, None);
                    let got = db(rms(&b[n / 2..]), rms(&src[n / 2..]));
                    assert!((got + want).abs() < 0.02, "{slope} dB/oct at {f} Hz, {rate} Hz: {got:.3} dB, want -{want:.3}");
                }
            }
        }
    }

    #[test]
    fn a_band_without_the_artifacts_settings_plays_exactly_as_before() {
        // The setter with slope 0 and ratio 0 leaves a band (a cut at its own Q, a dynamic point
        // switching its Range) bit for bit as a chain that never heard of it.
        let src = tone(RATE, 700.0, 0.4, 24_000);
        let make = |extra: bool| {
            let mut c = Chain::new(RATE);
            c.set_eq(0, false);
            c.set_eq_band(0, 0, 2, Kind::HighPass, 120.0, 0.9, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -30.0, 0.0);
            c.set_eq_band(0, 1, 2, Kind::Peaking, 700.0, 1.0, 3.0, true);
            c.set_eq_band_more(0, 1, Place::Mid, Dynamic::Louder, -30.0, -6.0);
            if extra {
                c.set_eq_band_extra(0, 0, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
                c.set_eq_band_extra(0, 1, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            }
            let (mut l, mut r) = (src.clone(), src.clone());
            c.process(&mut l, Some(&mut r));
            (l, r)
        };
        assert_eq!(make(true), make(false));
    }

    #[test]
    fn an_edit_never_jumps_a_dynamic_points_move_back_to_rest() {
        // Mid-move, setting the band again (any edit to the EQ) keeps the gain where the
        // detector has it, as the artifact's offline render would.
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        let set = |c: &mut Chain| {
            c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
            c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
        };
        set(&mut c);
        let mut b = tone(RATE, 1_000.0, 0.3, 24_000);
        c.process(&mut b, None);
        let before = c.eq_moved(0, 0);
        assert!(before < -2.0, "moved {before}");
        set(&mut c);
        assert!((c.eq_moved(0, 0) - before).abs() < 1e-9);
    }

    #[test]
    fn the_band_levels_follow_the_chains_own_detector() {
        // A 0.3 sine at the band's centre, once settled. RMS reads its RMS, 20·log10(0.3/√2) =
        // −13.47 dB. Peak follows the rectified wave with a 10 ms attack and a 120 ms release, so
        // it settles where twelve times the climb above it balances the fall below it: at 0.886
        // of the peak, −11.5 dB, between the RMS and the peak (−10.46 dB).
        let src = tone(RATE, 1_000.0, 0.3, 9_600);
        let read = |rms: bool| {
            let mut out = [0f32; 400];
            let n = eq_band_levels(&src, Some(&src), RATE, Place::Stereo, Kind::Peaking, 1_000.0, 1.0, 0.0, 10.0, 120.0, rms, &mut out);
            assert_eq!(n, 300); // 32-sample blocks at 48 kHz
            out[n - 1] as f64
        };
        let rms = read(true);
        assert!((rms - 20.0 * libm::log10(0.3 * core::f64::consts::FRAC_1_SQRT_2)).abs() < 0.1, "RMS read {rms}");
        let peak = read(false);
        assert!((peak - 20.0 * libm::log10(0.3 * 0.886)).abs() < 0.1, "peak read {peak}");
        assert!(rms < peak && peak < 20.0 * libm::log10(0.3));
    }

    #[test]
    fn the_stereo_readouts_follow_the_artifacts_windows_at_both_rates() {
        for rate in [44_100.0, 48_000.0] {
            let n = (3.0 * rate) as usize;
            let a = tone(rate, 80.0, 0.3, n);
            let b = tone(rate, 1_000.0, 0.3, n);
            let mix: V<f32> = a.iter().zip(&b).map(|(x, y)| x + y).collect();
            let neg: V<f32> = mix.iter().map(|x| -x).collect();
            let (mut rho, mut low, mut side) = ([0f32; 32], [0f32; 32], [0f32; 32]);
            // 500 ms windows every 250 ms: 11 in 3 s at either rate.
            assert_eq!(corr_series(&mix, &mix, rate, &mut rho, &mut low, &mut side), 11);
            for w in 0..11 {
                assert!((rho[w] - 1.0).abs() < 1e-6 && (low[w] - 1.0).abs() < 1e-6 && side[w].abs() < 1e-9, "{rate} same: {} {} {}", rho[w], low[w], side[w]);
            }
            assert_eq!(corr_series(&mix, &neg, rate, &mut rho, &mut low, &mut side), 11);
            assert!((rho[5] + 1.0).abs() < 1e-6 && (low[5] + 1.0).abs() < 1e-6 && (side[5] - 1.0).abs() < 1e-9);
            // The low end hears the bass only: the 80 Hz tone the same on both sides and the
            // 1 kHz one opposite read +1 below 150 Hz and about 0 over all.
            let bneg: V<f32> = b.iter().map(|x| -x).collect();
            let l: V<f32> = a.iter().zip(&b).map(|(x, y)| x + y).collect();
            let r: V<f32> = a.iter().zip(&bneg).map(|(x, y)| x + y).collect();
            corr_series(&l, &r, rate, &mut rho, &mut low, &mut side);
            assert!(rho[5].abs() < 0.01, "{rate}: correlation {}", rho[5]);
            assert!(low[5] > 0.95, "{rate}: low end {}", low[5]);
            assert!((side[5] - 0.5).abs() < 0.01, "{rate}: side {}", side[5]);
        }
        // Shorter than a window: one window over what there is; silence reads 0.
        let (mut rho, mut low, mut side) = ([9f32; 2], [9f32; 2], [9f32; 2]);
        let z = [0f32; 1_000];
        assert_eq!(corr_series(&z, &z, 48_000.0, &mut rho, &mut low, &mut side), 1);
        assert_eq!((rho[0], low[0], side[0]), (0.0, 0.0, 0.0));
    }

    /// Two tones under a 4 kHz cut (or over a 100 Hz one): what the slope tests play.
    fn two_tones(rate: f64, n: usize) -> V<f32> {
        let a = tone(rate, 1_000.0, 0.4, n);
        let b = tone(rate, 60.0, 0.4, n);
        a.iter().zip(&b).map(|(x, y)| x + y).collect()
    }

    /// The largest step from one sample to the next.
    fn largest_step(x: &[f32]) -> f32 {
        x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max)
    }

    fn cut(c: &mut Chain, kind: Kind, freq: f64, slope: u32) {
        c.set_eq_band(0, 0, 1, kind, freq, 0.71, 0.0, true);
        c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -30.0, 0.0);
        c.set_eq_band_extra(0, 0, slope, 0.0, 6.0, 10.0, 120.0, false, 0.0);
    }

    #[test]
    fn a_slope_change_while_playing_fades_in_without_a_click() {
        for rate in [44_100.0, 48_000.0] {
            for (kind, freq) in [(Kind::LowPass, 4_000.0), (Kind::HighPass, 100.0)] {
                let n = rate as usize;
                let src = two_tones(rate, n);
                let mut c = Chain::new(rate);
                c.set_eq(0, false);
                cut(&mut c, kind, freq, 12);
                let mut out = src.clone();
                // 128-frame blocks; the slope goes 12, 24, 48, 12 at 0.2, 0.4 and 0.6 s, the
                // settings pushed again as the mix pushes them.
                let switches = [(rate as usize / 5, 24), (2 * rate as usize / 5, 48), (3 * rate as usize / 5, 12)];
                let mut at = 0;
                while at < n {
                    for &(when, slope) in &switches {
                        if when >= at && when < at + 128 {
                            cut(&mut c, kind, freq, slope);
                        }
                    }
                    let e = (at + 128).min(n);
                    c.process(&mut out[at..e], None);
                    at = e;
                }
                // Each steady part's own largest step, against the largest step around a switch.
                let steady = largest_step(&out[rate as usize / 10..rate as usize / 5 - 256]);
                for &(when, _) in &switches {
                    let near = largest_step(&out[when - 256..when + 1_024]);
                    assert!(near <= steady * 1.25 + 1e-3, "{rate} Hz, {kind:?}: a step of {near} at a slope change, {steady} when steady");
                }
                // After the fade it is the new slope alone: 12 dB per octave again, as a fresh chain.
                let mut fresh = Chain::new(rate);
                fresh.set_eq(0, false);
                cut(&mut fresh, kind, freq, 12);
                let mut f = src.clone();
                fresh.process(&mut f, None);
                let tail = 4 * rate as usize / 5;
                assert!(db(rms(&out[tail..]), rms(&f[tail..])).abs() < 0.01);
            }
        }
    }

    #[test]
    fn a_reset_plays_a_sloped_cut_and_a_dynamic_point_as_a_fresh_chain_does() {
        let setup = |c: &mut Chain| {
            c.set_eq(0, false);
            c.set_eq_band(0, 0, 2, Kind::HighPass, 100.0, 0.71, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Mid, Dynamic::Static, -30.0, 0.0);
            c.set_eq_band_extra(0, 0, 48, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            c.set_eq_band(0, 1, 2, Kind::LowShelf, 300.0, 0.71, 2.0, true);
            c.set_eq_band_more(0, 1, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
            c.set_eq_band_extra(0, 1, 0, 3.0, 6.0, 10.0, 120.0, true, 0.0);
        };
        let a = two_tones(RATE, 24_000);
        let b = tone(RATE, 220.0, 0.5, 24_000);
        let mut used = Chain::new(RATE);
        setup(&mut used);
        let (mut l, mut r) = (a.clone(), a.clone());
        used.process(&mut l, Some(&mut r));
        used.reset();
        let mut fresh = Chain::new(RATE);
        setup(&mut fresh);
        let (mut l1, mut r1, mut l2, mut r2) = (b.clone(), b.clone(), b.clone(), b.clone());
        used.process(&mut l1, Some(&mut r1));
        fresh.process(&mut l2, Some(&mut r2));
        assert_eq!((l1, r1), (l2, r2));
        // A new place starts every section from silence too: the cut moved to Side plays as a
        // fresh Side cut.
        let mut moved = Chain::new(RATE);
        setup(&mut moved);
        let (mut l, mut r) = (a.clone(), b.clone());
        moved.process(&mut l, Some(&mut r));
        let side = |c: &mut Chain| {
            c.set_eq_band(0, 0, 1, Kind::HighPass, 100.0, 0.71, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Side, Dynamic::Static, -30.0, 0.0);
            c.set_eq_band_extra(0, 0, 48, 0.0, 6.0, 10.0, 120.0, false, 0.0);
        };
        side(&mut moved);
        let mut fresh = Chain::new(RATE);
        fresh.set_eq(0, false);
        side(&mut fresh);
        let (mut l1, mut r1, mut l2, mut r2) = (a.clone(), b.clone(), a.clone(), b.clone());
        moved.process(&mut l1, Some(&mut r1));
        fresh.process(&mut l2, Some(&mut r2));
        assert_eq!((l1, r1), (l2, r2));
    }

    /// A tone that steps from −40 to −6 dBFS halfway, and a dynamic bell on it.
    fn stepping(c: &mut Chain, attack_ms: f64) -> V<f32> {
        c.set_eq(0, false);
        c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
        c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -12.0);
        c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, attack_ms, 120.0, false, 0.0);
        let mut x = tone(RATE, 1_000.0, 0.01, 19_200);
        for (i, v) in x.iter_mut().enumerate().skip(9_600) {
            *v *= 50.0 * if i < 9_600 + 48 { (i - 9_600) as f32 / 48.0 } else { 1.0 };
        }
        x
    }

    #[test]
    fn the_artifacts_dynamic_gain_glides_inside_each_block() {
        // The artifact works the gain out once per 32-sample block; here it moves a sample at a
        // time toward that target, so even the fastest attack never steps by a block's worth.
        for (attack, most) in [(10.0, 0.07), (0.1, 0.4)] {
            let mut c = Chain::new(RATE);
            let x = stepping(&mut c, attack);
            let mut last = 0.0;
            let mut largest: f64 = 0.0;
            let mut moved_by: f64 = 0.0;
            for i in 0..x.len() {
                let mut s = [x[i]];
                c.process(&mut s, None);
                let m = c.eq_moved(0, 0);
                largest = largest.max((m - last).abs());
                moved_by = moved_by.min(m);
                last = m;
            }
            assert!(moved_by < -6.0, "attack {attack} ms: moved {moved_by}");
            assert!(largest <= most, "attack {attack} ms: a step of {largest} dB in one sample");
        }
    }

    #[test]
    fn moving_into_or_out_of_the_artifacts_dynamics_keeps_the_gain_where_it_stands() {
        let mut c = Chain::new(RATE);
        let set = |c: &mut Chain, ratio: f64| {
            c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
            c.set_eq_band_extra(0, 0, 0, ratio, 6.0, 10.0, 120.0, false, 0.0);
        };
        c.set_eq(0, false);
        set(&mut c, 0.0);
        let x = tone(RATE, 1_000.0, 0.3, 24_000);
        let mut b = x.clone();
        c.process(&mut b, None);
        let before = c.eq_moved(0, 0);
        assert!(before < -5.9, "the older switch moved {before}");
        for ratio in [3.0, 0.0, 3.0] {
            // Within the older switch's own step (it works its gain out again only once it has
            // moved by 0.001 dB).
            let was = c.eq_moved(0, 0);
            set(&mut c, ratio);
            assert!((c.eq_moved(0, 0) - was).abs() < 2e-3, "ratio {ratio}: {} after {was}", c.eq_moved(0, 0));
            // And from there it moves on smoothly, never by more than a little a sample.
            let mut last = c.eq_moved(0, 0);
            for i in 0..2_400 {
                let mut s = [x[i]];
                c.process(&mut s, None);
                assert!((c.eq_moved(0, 0) - last).abs() < 0.05);
                last = c.eq_moved(0, 0);
            }
        }
    }

    #[test]
    fn pushing_the_same_settings_again_leaves_the_detector_alone() {
        // Every edit on a strip pushes all of its bands again, and an audition pushes them every
        // block: a shelf, a bell listening to another frequency, a very narrow bell and a sloped
        // cut then play on bit for bit, at either rate (at 44.1 kHz the artifact's 29-sample
        // block never divides 128, so most pushes land inside one).
        for rate in [44_100.0, 48_000.0] {
            let set = |c: &mut Chain| {
                c.set_eq(0, false);
                c.set_eq_band(0, 0, 4, Kind::LowShelf, 200.0, 0.71, 2.0, true);
                c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
                c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
                c.set_eq_band(0, 1, 4, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
                c.set_eq_band_more(0, 1, Place::Mid, Dynamic::Louder, -30.0, -6.0);
                c.set_eq_band_extra(0, 1, 0, 3.0, 6.0, 10.0, 120.0, true, 3_000.0);
                c.set_eq_band(0, 2, 4, Kind::Peaking, 2_000.0, 14.0, 0.0, true);
                c.set_eq_band_more(0, 2, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
                c.set_eq_band_extra(0, 2, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
                c.set_eq_band(0, 3, 4, Kind::HighPass, 40.0, 0.71, 0.0, true);
                c.set_eq_band_more(0, 3, Place::Side, Dynamic::Static, -30.0, 0.0);
                c.set_eq_band_extra(0, 3, 48, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            };
            let x = two_tones(rate, 24_000);
            let y = tone(rate, 330.0, 0.5, 24_000);
            let (mut a, mut b) = (Chain::new(rate), Chain::new(rate));
            set(&mut a);
            set(&mut b);
            let (mut la, mut ra, mut lb, mut rb) = (x.clone(), y.clone(), x.clone(), y.clone());
            for at in (0..x.len()).step_by(128) {
                let e = (at + 128).min(x.len());
                set(&mut b);
                a.process(&mut la[at..e], Some(&mut ra[at..e]));
                b.process(&mut lb[at..e], Some(&mut rb[at..e]));
            }
            assert!(a.eq_moved(0, 1) < -1.0, "{rate}: the bell moved {}", a.eq_moved(0, 1));
            assert!(la == lb && ra == rb, "{rate} Hz: pushing again changed the output");
        }
    }

    /// An older recipe (the EQ before the Graph EQ artifact: no slope, no ratio) on a test signal
    /// that goes silent, mono then stereo: in one buffer, and in 128-frame blocks with the same
    /// settings pushed again every block and a reset at 0.6 s.
    fn older_recipe(recipe: usize, rate: f64, extra: bool) -> V<f32> {
        let s = Dynamic::Static;
        let bands: V<(Kind, f64, f64, f64, Place, Dynamic, f64, f64)> = match recipe {
            0 => vec![(Kind::HighPass, 80.0, 0.9, 0.0, Place::Stereo, s, -30.0, 0.0), (Kind::Peaking, 1_000.0, 1.2, 4.0, Place::Stereo, s, -30.0, 0.0), (Kind::HighShelf, 8_000.0, 0.7, -3.0, Place::Stereo, s, -30.0, 0.0)],
            1 => vec![(Kind::Peaking, 300.0, 1.0, 3.0, Place::Mid, s, -30.0, 0.0), (Kind::LowShelf, 200.0, 0.7, -6.0, Place::Side, s, -30.0, 0.0), (Kind::Peaking, 2_000.0, 2.0, -2.0, Place::Left, s, -30.0, 0.0), (Kind::HighShelf, 5_000.0, 0.7, 2.5, Place::Right, s, -30.0, 0.0)],
            2 => vec![(Kind::Peaking, 1_000.0, 1.0, 0.0, Place::Stereo, Dynamic::Louder, -30.0, -6.0), (Kind::HighShelf, 6_000.0, 0.7, 1.0, Place::Mid, Dynamic::Quieter, -40.0, 4.0), (Kind::LowShelf, 150.0, 0.7, 0.0, Place::Side, Dynamic::Louder, -35.0, -3.0)],
            _ => vec![(Kind::LowPass, 12_000.0, 0.7, 0.0, Place::Side, s, -30.0, 0.0), (Kind::HighPass, 150.0, 0.8, 0.0, Place::Mid, s, -30.0, 0.0), (Kind::HighPass, 60.0, 0.7, 0.0, Place::Left, s, -30.0, 0.0), (Kind::Peaking, 700.0, 4.0, 5.0, Place::Stereo, s, -30.0, 0.0)],
        };
        let set = |c: &mut Chain| {
            c.set_eq(0, false);
            for (k, b) in bands.iter().enumerate() {
                c.set_eq_band(0, k, bands.len(), b.0, b.1, b.2, b.3, true);
                c.set_eq_band_more(0, k, b.4, b.5, b.6, b.7);
                if extra {
                    c.set_eq_band_extra(0, k, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
                }
            }
        };
        let (n, sound) = (3 * rate as usize / 2, rate as usize / 2);
        let mut out = V::new();
        for stereo in [false, true] {
            for blocks in [false, true] {
                let (mut l, mut r) = (vec![0f32; n], vec![0f32; n]);
                dsp_core::signal::test_signal(&mut l[..sound], rate, 7);
                dsp_core::signal::test_signal(&mut r[..sound], rate, 11);
                let mut c = Chain::new(rate);
                set(&mut c);
                let step = if blocks { 128 } else { n };
                let reset = (6 * rate as usize / 10) / 128 * 128;
                for at in (0..n).step_by(step) {
                    let e = (at + step).min(n);
                    if blocks {
                        set(&mut c);
                        if at == reset {
                            c.reset();
                        }
                    }
                    if stereo {
                        c.process(&mut l[at..e], Some(&mut r[at..e]));
                    } else {
                        c.process(&mut l[at..e], None);
                    }
                }
                out.extend_from_slice(&l);
                if stereo {
                    out.extend_from_slice(&r);
                }
            }
        }
        out
    }

    #[test]
    fn older_recipes_render_bit_for_bit_as_engine_version_1_did() {
        // The hashes of commit 624ee4d (ENGINE_VERSION 1, before the Graph EQ artifact's slopes
        // and dynamics), the silent tails' signs of zero included. They may change only with a
        // new engine version, whose golden renders the owner approves. The setter the mix now
        // calls for every band, with an older band's settings, changes nothing.
        let pins: [[u64; 2]; 4] = [
            [0xb83de688be14fe64, 0xfa28aed113acd548],
            [0x2c48a7aebbda4c0f, 0xa110e0fcca85af8b],
            [0x5f624b6158d5ffc3, 0x0337d854869a514e],
            [0x21d2176784d1066e, 0x250cf78b1465abdc],
        ];
        for (recipe, by_rate) in pins.iter().enumerate() {
            for (k, rate) in [44_100.0, 48_000.0].into_iter().enumerate() {
                let plain = dsp_core::hash::fnv1a_f32(&older_recipe(recipe, rate, false));
                let with_extra = dsp_core::hash::fnv1a_f32(&older_recipe(recipe, rate, true));
                assert_eq!(plain, by_rate[k], "recipe {recipe} at {rate} Hz: {plain:#018x}");
                assert_eq!(with_extra, by_rate[k], "recipe {recipe} at {rate} Hz with the new setter: {with_extra:#018x}");
            }
        }
    }

    /// A dynamic bell at 1 kHz (Range −12 dB) by the older switch (ratio 0) or the artifact's
    /// dynamics.
    fn bell(c: &mut Chain, ratio: f64, threshold_db: f64) {
        c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
        c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, threshold_db, -12.0);
        c.set_eq_band_extra(0, 0, 0, ratio, 6.0, 10.0, 120.0, false, 0.0);
    }

    /// Play `x[at..at + n]` through `c` a sample at a time: the largest change of band 0's move
    /// from one sample to the next.
    fn largest_move(c: &mut Chain, x: &[f32], at: usize, n: usize) -> f64 {
        let mut last = c.eq_moved(0, 0);
        let mut most: f64 = 0.0;
        for i in at..at + n {
            let mut s = [x[i]];
            c.process(&mut s, None);
            let m = c.eq_moved(0, 0);
            most = most.max((m - last).abs());
            last = m;
        }
        most
    }

    #[test]
    fn a_band_coming_into_the_artifacts_dynamics_or_given_a_new_threshold_glides_there() {
        // The older switch holds the bell at its whole Range on a 0.08 tone; the artifact's law
        // asks for −4.7 dB there (23 dB in at −30, 7 dB over through ratio 3, of 12). Its own
        // attack moves it by about 0.006 dB a sample; the way over glides in over RAMP_MS, 7.3 dB
        // in 480 samples, not within a block (it moved 0.22 dB a sample). A threshold typed
        // far above the level lets it go back to rest the same way.
        let x = tone(RATE, 1_000.0, 0.08, 48_000);
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        bell(&mut c, 0.0, -30.0);
        let mut warm = x[..24_000].to_vec();
        c.process(&mut warm, None);
        assert!(c.eq_moved(0, 0) < -11.9, "the older switch moved {}", c.eq_moved(0, 0));
        bell(&mut c, 3.0, -30.0);
        let most = largest_move(&mut c, &x, 24_000, 4_800);
        assert!(most < 0.03, "a step of {most} dB in one sample coming in");
        let now = c.eq_moved(0, 0);
        assert!((now + 4.7).abs() < 0.3, "it came to {now}");
        bell(&mut c, 3.0, 0.0);
        let most = largest_move(&mut c, &x, 28_800, 4_800);
        assert!(most < 0.03, "a step of {most} dB in one sample from a new threshold");
        assert!(c.eq_moved(0, 0).abs() < 0.05, "it rests at {}", c.eq_moved(0, 0));
    }

    #[test]
    fn a_reset_chain_given_new_settings_plays_as_a_fresh_chain_given_them() {
        // A dynamic bell played, reset, then given new settings before it plays again (a new
        // resting gain, a new kind, the artifact's dynamics off, made still, a new place): it
        // plays as a fresh chain given the same settings, as the difference auditions need. Set
        // twice before it plays, a fresh chain plays as one set once.
        let first = |c: &mut Chain| {
            c.set_eq(0, false);
            c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
            c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
        };
        type Set = fn(&mut Chain);
        let changes: [Set; 5] = [
            |c| {
                c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 6.0, true);
                c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
                c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
            },
            |c| {
                c.set_eq_band(0, 0, 1, Kind::LowShelf, 300.0, 0.71, 3.0, true);
                c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
                c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 4.0, 300.0, true, 0.0);
            },
            |c| {
                c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 4.0, true);
                c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
                c.set_eq_band_extra(0, 0, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            },
            |c| {
                c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, -2.0, true);
                c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -30.0, -6.0);
                c.set_eq_band_extra(0, 0, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            },
            |c| {
                c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 5.0, true);
                c.set_eq_band_more(0, 0, Place::Mid, Dynamic::Louder, -30.0, -6.0);
                c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
            },
        ];
        let loud = tone(RATE, 1_000.0, 0.5, 24_000);
        let x = two_tones(RATE, 12_000);
        let run = |c: &mut Chain| {
            let (mut l, mut r) = (x.clone(), x.clone());
            c.process(&mut l, Some(&mut r));
            (l, r)
        };
        for (k, change) in changes.iter().enumerate() {
            let mut used = Chain::new(RATE);
            first(&mut used);
            let (mut l, mut r) = (loud.clone(), loud.clone());
            used.process(&mut l, Some(&mut r));
            used.reset();
            change(&mut used);
            let mut fresh = Chain::new(RATE);
            fresh.set_eq(0, false);
            change(&mut fresh);
            let mut twice = Chain::new(RATE);
            first(&mut twice);
            change(&mut twice);
            let want = run(&mut fresh);
            assert!(run(&mut used) == want, "change {k}: after a reset");
            assert!(run(&mut twice) == want, "change {k}: set twice before playing");
        }
    }

    /// The gain band 0 of the EQ in slot 0 runs at now.
    fn gain_now(c: &Chain) -> f64 {
        match c.slots.first() {
            Some(Slot::Eq { eq, .. }) => eq.bands[0].gain_now,
            _ => f64::NAN,
        }
    }

    #[test]
    fn a_band_that_stops_moving_or_moves_another_way_glides_there() {
        // A bell at its whole Range (−12 dB), by the artifact's dynamics or the older switch,
        // made still: its gain goes back to rest over RAMP_MS, 12 dB in 480 samples (it went in
        // one push), and lands exactly on a still band's filter.
        let x = tone(RATE, 1_000.0, 0.5, 48_000);
        for ratio in [20.0, 0.0] {
            let mut c = Chain::new(RATE);
            c.set_eq(0, false);
            c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -40.0, -12.0);
            c.set_eq_band_extra(0, 0, 0, ratio, 6.0, 10.0, 120.0, false, 0.0);
            let mut warm = x[..24_000].to_vec();
            c.process(&mut warm, None);
            assert!(gain_now(&c) < -11.9, "ratio {ratio}: moved to {}", gain_now(&c));
            c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -40.0, -12.0);
            c.set_eq_band_extra(0, 0, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            assert!(gain_now(&c) < -11.9, "ratio {ratio}: made still, it jumped to {}", gain_now(&c));
            let mut last = gain_now(&c);
            let mut most: f64 = 0.0;
            for i in 24_000..24_960 {
                let mut s = [x[i]];
                c.process(&mut s, None);
                most = most.max((gain_now(&c) - last).abs());
                last = gain_now(&c);
            }
            assert!(most < 0.03, "ratio {ratio}: a step of {most} dB in one sample");
            assert_eq!(gain_now(&c), 0.0);
            let Some(Slot::Eq { eq, .. }) = c.slots.first() else { panic!() };
            assert!(eq.bands[0].coeffs == eq.bands[0].shape.coeffs(0.0), "ratio {ratio}: not a still band's filter");
        }
        // A new resting gain (+12 dB) and, 3 ms into its glide, the artifact's dynamics off: the
        // older switch takes over from where the gain stands (it jumped 7 dB).
        let quiet = tone(RATE, 1_000.0, 0.08, 48_000);
        let set = |c: &mut Chain, gain: f64, ratio: f64| {
            c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, gain, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -12.0);
            c.set_eq_band_extra(0, 0, 0, ratio, 6.0, 10.0, 120.0, false, 0.0);
        };
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        set(&mut c, 0.0, 3.0);
        let mut warm = quiet[..24_000].to_vec();
        c.process(&mut warm, None);
        set(&mut c, 12.0, 3.0);
        let mut last = gain_now(&c);
        let mut most: f64 = 0.0;
        for i in 24_000..28_800 {
            if i == 24_144 {
                set(&mut c, 12.0, 0.0);
                most = most.max((gain_now(&c) - last).abs());
            }
            let mut s = [quiet[i]];
            c.process(&mut s, None);
            most = most.max((gain_now(&c) - last).abs());
            last = gain_now(&c);
        }
        assert!(most < 0.03, "a step of {most} dB in one sample");
        assert!(c.eq_moved(0, 0) < -11.9, "the older switch holds it down: {}", c.eq_moved(0, 0));
    }

    #[test]
    fn pushing_the_same_settings_again_during_a_glide_changes_nothing() {
        // A moved bell made still, by the artifact's dynamics or the older switch, at either rate:
        // pushing the still settings again every block while it glides back plays bit for bit as
        // pushing them once.
        for rate in [44_100.0, 48_000.0] {
            for ratio in [3.0, 0.0] {
                let x = tone(rate, 1_000.0, 0.5, 24_000);
                let set = |c: &mut Chain, dynamic: Dynamic| {
                    c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 2.0, true);
                    c.set_eq_band_more(0, 0, Place::Mid, dynamic, -40.0, -12.0);
                    c.set_eq_band_extra(0, 0, 0, if dynamic == Dynamic::Static { 0.0 } else { ratio }, 6.0, 10.0, 120.0, false, 0.0);
                };
                let (mut a, mut b) = (Chain::new(rate), Chain::new(rate));
                for c in [&mut a, &mut b] {
                    c.set_eq(0, false);
                    set(c, Dynamic::Louder);
                }
                let (mut la, mut ra, mut lb, mut rb) = (x.clone(), x.clone(), x.clone(), x.clone());
                for at in (0..x.len()).step_by(128) {
                    let e = (at + 128).min(x.len());
                    if at == 12_032 {
                        set(&mut a, Dynamic::Static);
                    }
                    if at >= 12_032 {
                        set(&mut b, Dynamic::Static);
                    }
                    a.process(&mut la[at..e], Some(&mut ra[at..e]));
                    b.process(&mut lb[at..e], Some(&mut rb[at..e]));
                }
                assert!(la == lb && ra == rb, "{rate} Hz, ratio {ratio}: pushing again changed the glide");
                assert_eq!(gain_now(&a), 2.0);
            }
        }
    }

    #[test]
    fn a_dynamic_band_keeps_its_hold_while_its_frequency_is_dragged() {
        // A narrow bell on a steady 60 Hz tone, just at its whole Range (18.5 dB over the
        // threshold through ratio 3), dragged back and forth by 0.1 % every 16 ms for 1.5 s. Its
        // detector plays on through each new frequency, as the band's own filters do, so the
        // band holds (started again from silence each time, its level sagged and so did the move).
        let set = |c: &mut Chain, f: f64| {
            c.set_eq_band(0, 0, 1, Kind::Peaking, f, 4.0, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -12.0);
            c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
        };
        let x = tone(RATE, 60.0, 0.3, 96_000);
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        set(&mut c, 60.0);
        let (mut l, mut r) = (x[..24_000].to_vec(), x[..24_000].to_vec());
        c.process(&mut l, Some(&mut r));
        assert!(c.eq_moved(0, 0) < -11.9, "moved {}", c.eq_moved(0, 0));
        let mut held = f64::MIN;
        for (k, at) in (24_000..95_000).step_by(768).enumerate() {
            set(&mut c, if k % 2 == 0 { 60.06 } else { 60.0 });
            for j in (at..at + 768).step_by(32) {
                let (mut l, mut r) = (x[j..j + 32].to_vec(), x[j..j + 32].to_vec());
                c.process(&mut l, Some(&mut r));
                held = held.max(c.eq_moved(0, 0));
            }
        }
        assert!(held < -11.8, "it let go to {held} dB");
    }

    /// Play `x` through `c` in 128-frame blocks, also split at each sample in `at`; `push(c, i)`
    /// before each piece starting at `i`, as the mix pushes every setting.
    fn play(c: &mut Chain, x: &mut [f32], at: &[usize], mut push: impl FnMut(&mut Chain, usize)) {
        let mut i = 0;
        while i < x.len() {
            let mut e = (i / 128 + 1) * 128;
            for &w in at {
                if w > i && w < e {
                    e = w;
                }
            }
            let e = e.min(x.len());
            push(c, i);
            c.process(&mut x[i..e], None);
            i = e;
        }
    }

    #[test]
    fn two_slope_changes_inside_one_fade_never_click() {
        // 12 → 24 then 48, 12 → 48 and back to 12, or 12 → 24 → 12, the second change 5 or 9 ms
        // after the first: it waits for the first fade to end and then fades in its turn (cut
        // short, the first fade stepped by 9 to 12 times the steady step).
        for rate in [44_100.0, 48_000.0] {
            for (s1, s2) in [(24u32, 48u32), (48, 12), (24, 12)] {
                for gap_ms in [5.0, 9.0] {
                    let n = rate as usize;
                    let t0 = n / 5;
                    let t1 = t0 + libm::round(gap_ms * 1e-3 * rate) as usize;
                    let mut out = two_tones(rate, n);
                    let mut c = Chain::new(rate);
                    c.set_eq(0, false);
                    play(&mut c, &mut out, &[t0, t1], |c, i| cut(c, Kind::HighPass, 100.0, if i >= t1 { s2 } else if i >= t0 { s1 } else { 12 }));
                    let steady = largest_step(&out[n / 10..t0 - 256]);
                    let near = largest_step(&out[t0 - 256..t0 + 2_048]);
                    assert!(near <= steady * 1.25 + 1e-3, "{rate} Hz, 12 → {s1} → {s2} {gap_ms} ms apart: a step of {near}, {steady} when steady");
                    // Then the last slope alone, as a fresh chain plays it.
                    let mut fresh = Chain::new(rate);
                    fresh.set_eq(0, false);
                    cut(&mut fresh, Kind::HighPass, 100.0, s2);
                    let mut f = two_tones(rate, n);
                    fresh.process(&mut f, None);
                    let tail = 4 * n / 5;
                    assert!(db(rms(&out[tail..]), rms(&f[tail..])).abs() < 0.01, "{rate} Hz, 12 → {s1} → {s2}: not {s2} at the end");
                }
            }
        }
    }

    /// One band switched on or off, as Solo and Mute switch it.
    type Switch = fn(&mut Chain, bool);

    /// The EQ played from silence over a second of two tones in 128-frame blocks, also cut at
    /// each of `at`, with `push(chain, sample)` before every block, as the mix pushes settings;
    /// stereo with the right at half the left, so a Mid point has a Side to give the other half
    /// of its pair to. With the EQ's tick at each of `at`, after the push.
    fn played(rate: f64, stereo: bool, at: &[usize], mut push: impl FnMut(&mut Chain, usize)) -> (V<f32>, V<f32>, V<usize>) {
        let n = rate as usize;
        let mut l = two_tones(rate, n);
        let mut r: V<f32> = l.iter().map(|x| x * 0.5).collect();
        let mut c = Chain::new(rate);
        c.set_eq(0, false);
        let mut ticks = vec![0; at.len()];
        let mut i = 0;
        while i < n {
            let mut e = (i / 128 + 1) * 128;
            for &w in at {
                if w > i && w < e {
                    e = w;
                }
            }
            let e = e.min(n);
            push(&mut c, i);
            let Some(Slot::Eq { eq, .. }) = c.slots.get(0) else { panic!() };
            for (k, &w) in at.iter().enumerate() {
                if w == i {
                    ticks[k] = eq.tick;
                }
            }
            c.process(&mut l[i..e], if stereo { Some(&mut r[i..e]) } else { None });
            i = e;
        }
        (l, r, ticks)
    }

    /// The same source from sample `from` on through a new EQ given `set`, its gain blocks lined
    /// up with a tick of `tick` by silence first (which leaves it at rest).
    fn fresh_from(set: Switch, rate: f64, stereo: bool, from: usize, tick: usize) -> (V<f32>, V<f32>) {
        let l0 = two_tones(rate, rate as usize);
        let lead = || core::iter::repeat(0f32).take(tick);
        let mut l: V<f32> = lead().chain(l0[from..].iter().copied()).collect();
        let mut r: V<f32> = lead().chain(l0[from..].iter().map(|x| x * 0.5)).collect();
        let mut c = Chain::new(rate);
        c.set_eq(0, false);
        let mut i = 0;
        while i < l.len() {
            let e = (i + 128).min(l.len());
            set(&mut c, true);
            c.process(&mut l[i..e], if stereo { Some(&mut r[i..e]) } else { None });
            i = e;
        }
        (l[tick..].to_vec(), r[tick..].to_vec())
    }

    /// How far `out` is, over `a..b`, from `src` faded into `to` (which starts at sample `to_at`)
    /// by `w(t)`.
    fn miss(out: &[f32], src: &[f32], to: &[f32], to_at: usize, a: usize, b: usize, w: impl Fn(usize) -> f64) -> f64 {
        (a..b)
            .map(|t| {
                let (s, x) = (src[t] as f64, to[t - to_at] as f64);
                libm::fabs(out[t] as f64 - (s + w(t) * (x - s)))
            })
            .fold(0.0, f64::max)
    }

    #[test]
    fn a_band_or_the_eq_switched_while_playing_crossfades_over_ramp_ms() {
        // A +12 dB bell, a 48 dB cut, a Mid bell and a moving bell, each switched off at 0.2 s and
        // on at 0.4 s inside a block as a press lands, and the whole EQ bypassed and back the same
        // way (Bypass, B and X): going out, the output is the EQ that kept playing faded into the
        // input sample by sample over RAMP_MS, and then the input itself, untouched; coming back,
        // the input faded into the band (or the EQ) started there from silence. Switched back
        // midway, the fade turns where it stood. A point added while playing fades in the same
        // way. (Switched at once, the output jumped by the band's whole effect and came back from
        // what its filters held, rule 6.) The cut's four sections round to f32 between them on
        // the plain path, so it is held to 1e-5; the rest to 1e-6.
        let cases: [(&str, Switch, f64); 4] = [
            ("a bell", |c, on| {
                c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 12.0, on);
                c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -30.0, 0.0);
                c.set_eq_band_extra(0, 0, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            }, 1e-6),
            ("a cut", |c, on| {
                c.set_eq_band(0, 0, 1, Kind::HighPass, 100.0, 0.71, 0.0, on);
                c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -30.0, 0.0);
                c.set_eq_band_extra(0, 0, 48, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            }, 1e-5),
            ("a Mid bell", |c, on| {
                c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, -12.0, on);
                c.set_eq_band_more(0, 0, Place::Mid, Dynamic::Static, -30.0, 0.0);
                c.set_eq_band_extra(0, 0, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            }, 1e-6),
            ("a moving bell", |c, on| {
                c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, on);
                c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -12.0);
                c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
            }, 1e-6),
        ];
        for rate in [44_100.0, 48_000.0] {
            let n = rate as usize;
            let ramp = libm::round(RAMP_MS / 1000.0 * rate) as usize;
            let rf = ramp as f64;
            let (off, on) = (n / 5 + 37, 2 * n / 5 + 53);
            let turn = off + ramp / 2 + 3;
            let l0 = two_tones(rate, n);
            let r0: V<f32> = l0.iter().map(|x| x * 0.5).collect();
            // How much of the band, or the EQ, is heard: out from `off`, in from `on`, and out
            // from `off` but back from `turn`.
            let going = move |t: usize| if t < off { 1.0 } else if t < off + ramp { (ramp - 1 - (t - off)) as f64 / rf } else { 0.0 };
            let coming = move |t: usize| if t < on + ramp { (t + 1 - on) as f64 / rf } else { 1.0 };
            let w0 = (ramp - (turn - off)) as f64 / rf;
            let turned = move |t: usize| if t < turn { going(t) } else if t < turn + ramp { 1.0 + (w0 - 1.0) * (ramp - 1 - (t - turn)) as f64 / rf } else { 1.0 };
            for (name, set, tol) in cases {
                for stereo in [false, true] {
                    let (wl, wr, _) = played(rate, stereo, &[off, on, turn], |c, _| set(c, true));
                    let band = played(rate, stereo, &[off, on], |c, i| set(c, !(off..on).contains(&i)));
                    let whole = played(rate, stereo, &[off, on], |c, i| {
                        c.set_eq(0, (off..on).contains(&i));
                        set(c, true);
                    });
                    assert_eq!(whole.2[1], 0, "{rate} Hz, {name}: back in, the EQ starts again as a new one");
                    let band_turned = played(rate, stereo, &[off, turn], |c, i| set(c, !(off..turn).contains(&i)));
                    let whole_turned = played(rate, stereo, &[off, turn], |c, i| {
                        c.set_eq(0, (off..turn).contains(&i));
                        set(c, true);
                    });
                    // The point added at 0.4 s to an EQ that had none (the mix holds one switched-
                    // off band then).
                    let added = played(rate, stereo, &[on], |c, i| {
                        if i < on {
                            c.set_eq_band(0, 0, 0, Kind::Peaking, 1_000.0, 1.0, 0.0, false);
                        } else {
                            set(c, true);
                        }
                    });
                    for (what, (ol, or_, ticks)) in [("the band", &band), ("the EQ", &whole)] {
                        let (fl, fr) = fresh_from(set, rate, stereo, on, ticks[1]);
                        let sides: V<(&[f32], &[f32], &[f32], &[f32])> = if stereo { vec![(ol, &l0, &wl, &fl), (or_, &r0, &wr, &fr)] } else { vec![(ol, &l0, &wl, &fl)] };
                        for (k, (out, src, warm, fresh)) in sides.into_iter().enumerate() {
                            assert!(out[..off] == warm[..off], "{rate} Hz, {name}, {what}, side {k}: touched before the switch");
                            let m = miss(out, src, warm, 0, off, off + ramp, going);
                            assert!(m < tol, "{rate} Hz, {name}, {what}, side {k}: going out, {m} from the crossfade");
                            assert!(out[off + ramp..on] == src[off + ramp..on], "{rate} Hz, {name}, {what}, side {k}: out, yet the signal is touched");
                            let m = miss(out, src, fresh, on, on, n, coming);
                            assert!(m < tol, "{rate} Hz, {name}, {what}, side {k}: coming in, {m} from the crossfade into a fresh start");
                        }
                    }
                    for (what, (ol, or_, _)) in [("the band", &band_turned), ("the EQ", &whole_turned)] {
                        let sides: V<(&[f32], &[f32], &[f32])> = if stereo { vec![(ol, &l0, &wl), (or_, &r0, &wr)] } else { vec![(ol, &l0, &wl)] };
                        for (k, (out, src, warm)) in sides.into_iter().enumerate() {
                            let m = miss(out, src, warm, 0, off, n, turned);
                            assert!(m < tol, "{rate} Hz, {name}, {what} turned midway, side {k}: {m} from the crossfade");
                        }
                    }
                    let (al, ar, ticks) = &added;
                    let (fl, fr) = fresh_from(set, rate, stereo, on, ticks[0]);
                    let sides: V<(&[f32], &[f32], &[f32])> = if stereo { vec![(al, &l0, &fl), (ar, &r0, &fr)] } else { vec![(al, &l0, &fl)] };
                    for (k, (out, src, fresh)) in sides.into_iter().enumerate() {
                        assert!(out[..on] == src[..on], "{rate} Hz, {name}, side {k}: no points, yet the signal is touched");
                        let m = miss(out, src, fresh, on, on, n, coming);
                        assert!(m < tol, "{rate} Hz, {name}, added, side {k}: {m} from the crossfade into a fresh start");
                    }
                }
            }
        }
    }

    #[test]
    fn a_point_moved_to_another_place_while_playing_keeps_its_gain_where_it_stands() {
        // The engine review (2026-12-11): a point that moves (ratio 4) moved Mid to Stereo or
        // Stereo to Left while it ducks, pushed as the mix pushes a point (place and dynamics,
        // then the artifact's settings), once or twice before the next block, keeps the gain it
        // has: only its filters start again in the new place. So does a point gliding back to
        // rest after it stopped moving.
        for rate in [44_100.0, 48_000.0] {
            let n = rate as usize / 2;
            let loud = tone(rate, 1_000.0, 0.5, n);
            let play = |c: &mut Chain, len: usize| {
                let (mut l, mut r) = (loud[..len].to_vec(), loud[..len].to_vec());
                for k in (0..len).step_by(128) {
                    let e = (k + 128).min(len);
                    c.process(&mut l[k..e], Some(&mut r[k..e]));
                }
            };
            for (from, to) in [(Place::Mid, Place::Stereo), (Place::Stereo, Place::Left)] {
                let push = |c: &mut Chain, place: Place| {
                    c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
                    c.set_eq_band_more(0, 0, place, Dynamic::Louder, -30.0, -12.0);
                    c.set_eq_band_extra(0, 0, 0, 4.0, 6.0, 10.0, 120.0, false, 0.0);
                };
                let mut c = Chain::new(rate);
                c.set_eq(0, false);
                push(&mut c, from);
                play(&mut c, n);
                let stood = c.eq_moved(0, 0);
                assert!(stood < -6.0, "{rate} Hz, {from:?}: moved only {stood} dB");
                push(&mut c, to);
                assert_eq!(c.eq_moved(0, 0), stood, "{rate} Hz, {from:?} → {to:?}: the gain snapped");
                push(&mut c, to);
                assert_eq!(c.eq_moved(0, 0), stood, "{rate} Hz, {from:?} → {to:?}, pushed twice: the gain snapped");
            }
            // The older switch: moving, then still (a glide back to rest), then a new place.
            let push = |c: &mut Chain, place: Place, dynamic: Dynamic| {
                c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
                c.set_eq_band_more(0, 0, place, dynamic, -30.0, -12.0);
                c.set_eq_band_extra(0, 0, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            };
            let mut c = Chain::new(rate);
            c.set_eq(0, false);
            push(&mut c, Place::Stereo, Dynamic::Louder);
            play(&mut c, n);
            push(&mut c, Place::Stereo, Dynamic::Static);
            play(&mut c, 128);
            let Some(Slot::Eq { eq, .. }) = c.slots.get(0) else { panic!() };
            let (gain, left) = (eq.bands[0].gain_now, eq.bands[0].s_left);
            assert!(gain < -3.0 && left > 0, "{rate} Hz: not gliding back ({gain} dB, {left} left)");
            push(&mut c, Place::Mid, Dynamic::Static);
            let Some(Slot::Eq { eq, .. }) = c.slots.get(0) else { panic!() };
            assert_eq!((eq.bands[0].gain_now, eq.bands[0].s_left), (gain, left), "{rate} Hz: a new place cut the glide short");
        }
    }

    #[test]
    fn what_a_render_sets_before_it_plays_never_fades() {
        // A render sets the chain before it plays, so none of the switch fades reach it: an EQ
        // with no points (the mix holds one switched-off band) and one bypassed before it plays
        // pass their input bit for bit, a muted band leaves the chain as if it were not there,
        // and a bypass switched and back before play is no switch at all.
        let mid = |c: &mut Chain| {
            c.set_eq_band(0, 0, 2, Kind::Peaking, 1_000.0, 1.0, -12.0, true);
            c.set_eq_band_more(0, 0, Place::Mid, Dynamic::Static, -30.0, 0.0);
        };
        let loud = |c: &mut Chain, n: usize, on: bool| {
            c.set_eq_band(0, 1, n, Kind::Peaking, 200.0, 1.0, 12.0, on);
            c.set_eq_band_more(0, 1, Place::Stereo, Dynamic::Static, -30.0, 0.0);
        };
        for rate in [44_100.0, 48_000.0] {
            for stereo in [false, true] {
                let n = rate as usize / 2;
                let src = two_tones(rate, n);
                let src_r: V<f32> = src.iter().map(|x| x * 0.5).collect();
                let run = |c: &mut Chain| {
                    let (mut l, mut r) = (src.clone(), src_r.clone());
                    for k in (0..n).step_by(128) {
                        let e = (k + 128).min(n);
                        c.process(&mut l[k..e], if stereo { Some(&mut r[k..e]) } else { None });
                    }
                    if stereo { (l, r) } else { (l, V::new()) }
                };
                let input = if stereo { (src.clone(), src_r.clone()) } else { (src.clone(), V::new()) };
                let mut c = Chain::new(rate);
                c.set_eq(0, false);
                c.set_eq_band(0, 0, 0, Kind::Peaking, 1_000.0, 1.0, 0.0, false);
                assert!(run(&mut c) == input, "{rate} Hz: no points, yet the input is touched");
                let mut c = Chain::new(rate);
                c.set_eq(0, true);
                mid(&mut c);
                loud(&mut c, 2, true);
                assert!(run(&mut c) == input, "{rate} Hz: bypassed before play, yet the input is touched");
                let mut alone = Chain::new(rate);
                alone.set_eq(0, false);
                alone.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, -12.0, true);
                alone.set_eq_band_more(0, 0, Place::Mid, Dynamic::Static, -30.0, 0.0);
                let want = run(&mut alone);
                let mut c = Chain::new(rate);
                c.set_eq(0, false);
                mid(&mut c);
                loud(&mut c, 2, false);
                assert!(run(&mut c) == want, "{rate} Hz: a muted band is heard");
                let mut c = Chain::new(rate);
                c.set_eq(0, false);
                mid(&mut c);
                loud(&mut c, 2, false);
                c.set_eq(0, true);
                c.set_eq(0, false);
                assert!(run(&mut c) == want, "{rate} Hz: bypassed and back before play, yet it fades");
            }
        }
    }

    #[test]
    fn a_band_switched_on_or_off_before_it_is_heard_is_in_or_out_at_once() {
        // Before the EQ has played, or while it is bypassed, nothing is heard: a switch takes
        // effect at once, and a band switched off goes back to silence and rest.
        let bell = |c: &mut Chain, on: bool| {
            c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 12.0, on);
            c.set_eq_band_more(0, 0, Place::Mid, Dynamic::Static, -30.0, 0.0);
        };
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        bell(&mut c, true);
        bell(&mut c, false);
        bell(&mut c, true);
        let mut a = two_tones(RATE, 4_800);
        let mut fresh = Chain::new(RATE);
        fresh.set_eq(0, false);
        bell(&mut fresh, true);
        let mut b = a.clone();
        c.process(&mut a, None);
        fresh.process(&mut b, None);
        assert!(a == b, "switched before it played, it plays as a fresh band");
        // Bypassed, it is heard while it glides out: a band switched off then fades out.
        c.set_eq(0, true);
        bell(&mut c, false);
        let Some(Slot::Eq { eq, .. }) = c.slots.get(0) else { panic!() };
        assert!(eq.bands[0].live && eq.bands[0].w_left > 0, "gliding out, yet the band was out at once");
        // Bypassed and out: off at once and back to silence, so it comes in again from there.
        bell(&mut c, true);
        let mut x = two_tones(RATE, 1_024);
        c.process(&mut x, None);
        bell(&mut c, false);
        let Some(Slot::Eq { eq, .. }) = c.slots.get(0) else { panic!() };
        assert!(!eq.bands[0].live && eq.bands[0].w_left == 0);
        let rest = std::format!("{:?}", State::default());
        assert!(eq.states.iter().all(|s| std::format!("{:?}", s[0]) == rest), "out, yet its filters hold sound");
        // And a slope change during a fade out is heard: it fades in as it does while on.
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        cut(&mut c, Kind::HighPass, 100.0, 12);
        let mut x = two_tones(RATE, 4_800);
        c.process(&mut x, None);
        c.set_eq_band(0, 0, 1, Kind::HighPass, 100.0, 0.71, 0.0, false);
        let mut x = two_tones(RATE, 96);
        c.process(&mut x, None);
        c.set_eq_band_extra(0, 0, 48, 0.0, 6.0, 10.0, 120.0, false, 0.0);
        let Some(Slot::Eq { eq, .. }) = c.slots.get(0) else { panic!() };
        assert!(eq.bands[0].fade > 0 && eq.bands[0].w_left > 0, "a fading band's slope change is heard");
    }

    #[test]
    fn a_slope_change_while_the_band_is_not_heard_ends_any_fade() {
        // 12 → 48 while playing, the band off 2 ms later and out 10 ms after that, 24 while it
        // is out: the fade that was under way is over and its old cascade cleared, so when the
        // band comes back only the 24 dB cut plays (the fade used to sit frozen and play on later
        // from what it held).
        let n = RATE as usize;
        let ramp = libm::round(RAMP_MS / 1000.0 * RATE) as usize;
        let (t0, off, on) = (n / 5, n / 5 + 96, n / 5 + 1_440);
        let change = off + ramp + 96;
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        let mut out = two_tones(RATE, n);
        let mut seen = false;
        play(&mut c, &mut out, &[t0, off, change, on], |c, i| {
            let slope = if i >= change { 24 } else if i >= t0 { 48 } else { 12 };
            c.set_eq_band(0, 0, 1, Kind::HighPass, 100.0, 0.71, 0.0, !(off..on).contains(&i));
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -30.0, 0.0);
            c.set_eq_band_extra(0, 0, slope, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            let Some(Slot::Eq { eq, .. }) = c.slots.get(0) else { panic!() };
            let x = &eq.bands[0];
            if i == t0 {
                assert!(x.fade > 0, "a change while heard fades");
            }
            if i == change {
                seen = true;
                assert_eq!((x.fade, x.pending, x.slope, x.sections), (0, None, 24, 2));
                let rest = std::format!("{:?}", [State::default(); 4]);
                assert!(eq.old_states.iter().all(|s| std::format!("{:?}", s[0]) == rest), "the old cascade still holds sound");
            }
        });
        assert!(seen);
        // A bypassed EQ is not heard either, once it has glided out: a slope change there starts
        // no fade.
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        cut(&mut c, Kind::HighPass, 100.0, 12);
        let mut x = two_tones(RATE, 4_800);
        c.process(&mut x, None);
        c.set_eq(0, true);
        let mut x = two_tones(RATE, 1_024);
        c.process(&mut x, None);
        cut(&mut c, Kind::HighPass, 100.0, 48);
        let Some(Slot::Eq { eq, .. }) = c.slots.get(0) else { panic!() };
        assert_eq!((eq.bands[0].fade, eq.bands[0].slope, eq.bands[0].sections), (0, 48, 4));
    }

    #[test]
    fn a_band_set_still_and_moving_again_starts_its_detector_afresh() {
        // Still while keeping its ratio (only a direct call does that; the mix sends ratio 0),
        // then moving again on a quiet tone: it stays at rest, as a new band would, instead of
        // ducking by what it heard before.
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
        c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -12.0);
        c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
        let loud = tone(RATE, 1_000.0, 0.5, 24_000);
        let (mut l, mut r) = (loud.clone(), loud.clone());
        c.process(&mut l, Some(&mut r));
        assert!(c.eq_moved(0, 0) < -11.0, "moved {}", c.eq_moved(0, 0));
        c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -30.0, -12.0);
        let quiet = tone(RATE, 1_000.0, 0.001, 9_600);
        let (mut l, mut r) = (quiet.clone(), quiet.clone());
        c.process(&mut l[..4_800], Some(&mut r[..4_800]));
        c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -12.0);
        let mut most: f64 = 0.0;
        for k in (4_800..9_600).step_by(32) {
            c.process(&mut l[k..k + 32], Some(&mut r[k..k + 32]));
            most = most.min(c.eq_moved(0, 0));
        }
        assert!(most > -0.01, "it ducked by {most} dB");
    }

    #[test]
    fn a_band_added_where_one_was_removed_starts_from_silence_and_at_rest() {
        // The second of two bells moved to its whole Range by a loud tone, then taken out, and a
        // new dynamic bell added in its place on a quiet tone: it starts at rest, as a new band
        // does, not at the old band's gain.
        let set = |c: &mut Chain, n: usize| {
            c.set_eq_band(0, 0, n, Kind::Peaking, 200.0, 1.0, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Static, -30.0, 0.0);
            c.set_eq_band_extra(0, 0, 0, 0.0, 6.0, 10.0, 120.0, false, 0.0);
            if n > 1 {
                c.set_eq_band(0, 1, n, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
                c.set_eq_band_more(0, 1, Place::Stereo, Dynamic::Louder, -30.0, -12.0);
                c.set_eq_band_extra(0, 1, 0, 3.0, 6.0, 10.0, 120.0, false, 0.0);
            }
        };
        let mut c = Chain::new(RATE);
        c.set_eq(0, false);
        set(&mut c, 2);
        let mut loud = tone(RATE, 1_000.0, 0.5, 24_000);
        c.process(&mut loud, None);
        assert!(c.eq_moved(0, 1) < -11.0);
        set(&mut c, 1);
        let mut q = tone(RATE, 1_000.0, 0.001, 9_600);
        c.process(&mut q[..4_800], None);
        set(&mut c, 2);
        assert_eq!(c.eq_moved(0, 1), 0.0);
        let mut most: f64 = 0.0;
        for k in (4_800..9_600).step_by(32) {
            c.process(&mut q[k..k + 32], None);
            most = most.min(c.eq_moved(0, 1));
        }
        assert!(most > -0.01, "the new band moved {most} dB");
    }

    #[test]
    fn an_odd_rate_never_panics_the_setter() {
        for rate in [10.0, f64::NAN, 0.0] {
            let mut c = Chain::new(rate);
            c.set_eq(0, false);
            c.set_eq_band(0, 0, 1, Kind::Peaking, 1_000.0, 1.0, 0.0, true);
            c.set_eq_band_more(0, 0, Place::Stereo, Dynamic::Louder, -30.0, -6.0);
            c.set_eq_band_extra(0, 0, 0, 3.0, 6.0, 10.0, 120.0, false, 5_000.0);
        }
    }
}
