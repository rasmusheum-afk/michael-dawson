//! The Maximizer after the owner's Maximizer artifact (owner's notes, 2026-12-10: "All FX should
//! closely match their corresponding artifacts both in processing and interface";
//! `reference/demos/maximizer.html`, its `MAXDSP`; docs/spec/modules/maximizer.md). Three stages
//! on the master sum, over the whole song:
//! - Lift raises quiet passages and Squeeze lowers loud ones, by a static curve in the loudness
//!   domain: the K-weighted level over a sliding window (the Feel: 200 ms, 400 ms or 1 s, read a
//!   quarter of it ahead) every 20 ms, through a 6 dB knee, Lift's boost capped softly at 12 dB
//!   and faded out below its floor; the gain glides in dB between frames.
//! - Limit: a gain in front (Push, or the one that reaches a Target loudness, solved by a secant
//!   search and checked once on the real output), then a look-ahead limiter on true peaks (8×
//!   oversampled) under a ceiling through a soft knee: the gain each sample needs, its minimum
//!   over a window, three box averages (so it never rises above what is needed) and an
//!   exponential release.
//! - The measures of the result: loudness, true peak, loudness range, the level per frame and
//!   the reduction per frame, which the window draws.
//!
//! Every step is the artifact's, with its numbers and its 32-bit stores (its Float32Array
//! buffers), and the browser's own maths (`jsmath`), so a loop at 48 kHz renders the artifact's
//! samples bit for bit (apps/web/src/session/max-parity.test.ts). Departures, logged in
//! docs/spec/gaps.md ("The Maximizer after the Maximizer artifact, the sound"): the artifact
//! works on a loop that wraps; a song is rendered as that loop with five seconds of silence
//! before it and at least five after it (so its filters start from rest, nothing wraps and the
//! song's own samples are what the artifact would make of the song with silence around it); its
//! loudness range, and the limiter's largest and average reduction, are read over the song's own
//! windows, frames and samples. Windows, hops and times are rescaled by rate (the 20 ms frame and
//! 100 ms segment in whole samples), and away from 48 kHz the K filter is designed for the rate.
//! The final quality only (the artifact's draft previews it).

#![allow(clippy::too_many_arguments, clippy::needless_range_loop, clippy::excessive_precision)]

extern crate alloc;
use crate::jsmath::{exp, log10, pow, round, tanh};
use crate::noise::{built, filled};
use alloc::vec::Vec;
use dsp_core::loudness;

/// The longest song the Maximizer takes, in seconds (the cap version one has).
pub const MAX_SECONDS: f64 = 1800.0;
/// The knee of Lift and Squeeze, dB (the artifact's KNEE).
pub const KNEE: f64 = 6.0;
/// The most Lift adds, dB (the artifact's LIFTMAX).
pub const LIFT_MAX: f64 = 12.0;
/// The K filter at 48 kHz exactly as the artifact writes it: the shelf, then the high-pass.
const KW1_48: [f64; 5] = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585];
const KW2_48: [f64; 5] = [1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621];
/// Taps of the true-peak interpolator on each side of a sample (the artifact's TPH), and its
/// in-between phases (TPO − 1).
pub(crate) const TPH: usize = 24;
pub(crate) const TPT: usize = 2 * TPH;
const PHASES: usize = 7;
/// Samples the true-peak pass reads at a time.
const BLK: usize = 4096;

/// The artifact's interpolation table (`TPW`), seven phases of 48 taps, by their bits as V8
/// computes the artifact's expression (a Hann-windowed sinc, each phase divided by its sum).
/// V8's `Math.sin` and `Math.cos` are glibc's, a last bit away from `libm`'s on 8 of the 336
/// arguments, so the table is written down rather than worked out; the test below checks it is
/// that expression to within rounding.
const TPW_BITS: [[u64; TPT]; PHASES] = [
    [
        0xBEF21864B50FEC44, 0x3F15A05AF235CCE8, 0xBF2A723998C8868F, 0x3F38F8F519E79E1F,
        0xBF448936E3A47653, 0x3F4EFCBCE8F98A40, 0xBF560BC6616D7C43, 0x3F5E11BE1DF93179,
        0xBF63DDF0867D1E86, 0x3F699FB584F26D12, 0xBF7037E33EFEBD3D, 0x3F743CFC2ED1B203,
        0xBF78FCB22557F30C, 0x3F7EA036734EEC74, 0xBF82B1827B6A97E7, 0x3F86CF38BED76993,
        0xBF8BEF76652082D5, 0x3F914386A505BDE5, 0xBF95B3894F1CA4E8, 0x3F9C167721D09166,
        0xBFA32262323E4BDC, 0x3FACC90DDB52EF38, 0xBFBB91A3CA72EE23, 0x3FEF2E833F530099,
        0x3FC1C2CBDF2C2FB9, 0xBFB061D3C4D4F4CD, 0x3FA4EF1A1BA50A1B, 0xBF9E29C8038E2048,
        0x3F9711AD9ABE1BD5, 0xBF923E79621F1A49, 0x3F8D6C18F591B664, 0xBF87FB81A82E754C,
        0x3F83A516D8D2D21C, 0xBF80198F515ABDCC, 0x3F7A4E460F585A73, 0xBF755A0C063B6DD5,
        0x3F7129700C99EE3E, 0xBF6B38E1098A8C28, 0x3F653704BBE0AA72, 0xBF60297FCC28CBED,
        0x3F57E864D488C4F1, 0xBF5100878B54F21D, 0x3F46EA11A97DE933, 0xBF3C92932E7CB55E,
        0x3F2F8D476F4C73F7, 0xBF1C0E22F070581F, 0x3EFE37CB162FFDD2, 0xBE96EAAF956EA19A,
    ],
    [
        0xBEF8709E89621C5C, 0x3F21517BE0546515, 0xBF363ED441917C6A, 0x3F4580C2B1DA0265,
        0xBF51ED1C6870E1BD, 0x3F5B4AD8E4236A90, 0xBF638A26C65002DE, 0x3F6AC6380AAEEEA9,
        0xBF71C081AE9EAC6A, 0x3F76F5355CFA5DA7, 0xBF7D1F4ED7E0CFB9, 0x3F8232F3EC0B7463,
        0xBF867EC0851D1429, 0x3F8B977E01E65006, 0xBF90D8C70DADF98E, 0x3F948D98F83B5389,
        0xBF9927571DEF82D6, 0x3F9F0AEADB71CF57, 0xBFA3758AB64BF237, 0x3FA9121C8A9716BE,
        0xBFB0F0636CEA4B09, 0x3FB90EB52196E3D2, 0xBFC6E4DD57924790, 0x3FECCD5C7E600533,
        0x3FD3290D6A01CC0D, 0xBFC03F6E1C13D119, 0x3FB447FBEAE4412C, 0xBFACEA8F83DEF3F3,
        0x3FA5FD9F4DE2FA7D, 0xBFA155ADEDAEEE66, 0x3F9BE73AA92E290B, 0xBF96B8C7F735C6FE,
        0x3F929B0EC2B98120, 0xBF8E803B607B1CFA, 0x3F88EEB19016F628, 0xBF8441CDE154134B,
        0x3F804E124C0CA226, 0xBF79E964973A1BF3, 0x3F743E3C4A9676F7, 0xBF6EF104DC466E8A,
        0x3F66FAF8582421AA, 0xBF606F13B3671E2F, 0x3F565257F8B72F8B, 0xBF4C28150287DBCB,
        0x3F3FAEAFEC8273AA, 0xBF2D33E4DB5BC809, 0x3F1152074A6E6263, 0xBEC5483EC1F1902D,
    ],
    [
        0xBEF60FDA92EE1689, 0x3F2369BB04AA0AD5, 0xBF3A5A681E4D8D6F, 0x3F4A206389DC9736,
        0xBF56195ADA01EBB9, 0x3F60FB3F7770F1D4, 0xBF68799E158A36FB, 0x3F70D95F7CA30EA2,
        0xBF766C7C47061ADF, 0x3F7D149DEA7A6AF6, 0xBF827BF43049FF8F, 0x3F8723DB035BAD5F,
        0xBF8CA3031CE234A3, 0x3F919384E407604B, 0xBF95789A7E83644B, 0x3F9A31449CAAA3ED,
        0xBFA0046C62B289ED, 0x3FA3BD602253C01B, 0xBFA8AFB6C78660D1, 0x3FAFAB79C2C080C5,
        0xBFB53C4465105B70, 0x3FBEF0462B51DD41, 0xBFCB279BE1657964, 0x3FE91453C7D3D9A4,
        0x3FDE1024A9E30EF8, 0xBFC6E733AE159359, 0x3FBBD75949565098, 0xBFB39EE0D22A0D4B,
        0x3FADA979DDDB1F4D, 0xBFA74CE9BBE522FC, 0x3FA2B71C5F8013C0, 0xBF9E726CA3ECCFE5,
        0x3F98EBC0A5EE9423, 0xBF946DBDE5F97B81, 0x3F90B5372DAB2361, 0xBF8B2CD13A636EED,
        0x3F85E72A125BAB58, 0xBF816F89794D0477, 0x3F7B4EAFD5E85127, 0xBF74EF096252F7D9,
        0x3F6F385AC0A9449B, 0xBF66724CF80D5706, 0x3F5EB759B05674F5, 0xBF5395F7BED7E481,
        0x3F466DC4F7EDFAAC, 0xBF355C7E4BD5135E, 0x3F1B85548B2E919D, 0xBEDF71B85E241D33,
    ],
    [
        0xBEEE68D0449DF9CB, 0x3F21D087E072AD57, 0xBF39BEE1607971F5, 0x3F4A3C32A23ADC53,
        0xBF5689399B32B546, 0x3F617D2D4F77593E, 0xBF6961199CA18BE6, 0x3F718F08F34153D5,
        0xBF7774B4530DB857, 0x3F7E81B3C3AAFE7B, 0xBF836F0C4133D5A0, 0x3F885EC23E1EE0AE,
        0xBF8E325D7CFD6BCF, 0x3F928C98D7E37465, 0xBF96AB557754DFC0, 0x3F9BA73FA0218745,
        0xBFA0E6A7A4C49428, 0x3FA4CD5759900F3B, 0xBFA9F465B561499E, 0x3FB0950885360512,
        0xBFB614CE395BBF11, 0x3FBFBAC5960DBC63, 0xBFCAE6AEA40A7FF9, 0x3FE459883AF28981,
        0x3FE459883AF28981, 0xBFCAE6AEA40A7FF9, 0x3FBFBAC5960DBC63, 0xBFB614CE395BBF11,
        0x3FB0950885360512, 0xBFA9F465B561499E, 0x3FA4CD5759900F3B, 0xBFA0E6A7A4C49428,
        0x3F9BA73FA0218745, 0xBF96AB557754DFC0, 0x3F928C98D7E37465, 0xBF8E325D7CFD6BCF,
        0x3F885EC23E1EE0AE, 0xBF836F0C4133D5A0, 0x3F7E81B3C3AAFE7B, 0xBF7774B4530DB857,
        0x3F718F08F34153D5, 0xBF6961199CA18BE6, 0x3F617D2D4F77593E, 0xBF5689399B32B546,
        0x3F4A3C32A23ADC53, 0xBF39BEE1607971F5, 0x3F21D087E072AD57, 0xBEEE68D0449DF9CB,
    ],
    [
        0xBEDF71B85E241D35, 0x3F1B85548B2E919E, 0xBF355C7E4BD5135F, 0x3F466DC4F7EDFAAE,
        0xBF5395F7BED7E482, 0x3F5EB759B05674F7, 0xBF66724CF80D5707, 0x3F6F385AC0A9449C,
        0xBF74EF096252F7DA, 0x3F7B4EAFD5E85129, 0xBF816F89794D0478, 0x3F85E72A125BAB59,
        0xBF8B2CD13A636EEE, 0x3F90B5372DAB2362, 0xBF946DBDE5F97B83, 0x3F98EBC0A5EE9425,
        0xBF9E726CA3ECCFE7, 0x3FA2B71C5F8013C1, 0xBFA74CE9BBE522FE, 0x3FADA979DDDB1F4F,
        0xBFB39EE0D22A0D4C, 0x3FBBD7594956509A, 0xBFC6E733AE15935B, 0x3FDE1024A9E30EFA,
        0x3FE91453C7D3D9A6, 0xBFCB279BE1657966, 0x3FBEF0462B51DD43, 0xBFB53C4465105B72,
        0x3FAFAB79C2C080C7, 0xBFA8AFB6C78660D3, 0x3FA3BD602253C01C, 0xBFA0046C62B289EE,
        0x3F9A31449CAAA3EF, 0xBF95789A7E83644C, 0x3F919384E407604C, 0xBF8CA3031CE234A5,
        0x3F8723DB035BAD61, 0xBF827BF43049FF90, 0x3F7D149DEA7A6AF8, 0xBF766C7C47061AE1,
        0x3F70D95F7CA30EA3, 0xBF68799E158A36FC, 0x3F60FB3F7770F1D5, 0xBF56195ADA01EBBB,
        0x3F4A206389DC9738, 0xBF3A5A681E4D8D70, 0x3F2369BB04AA0AD7, 0xBEF60FDA92EE168B,
    ],
    [
        0xBEC5483EC1F1902D, 0x3F1152074A6E6263, 0xBF2D33E4DB5BC809, 0x3F3FAEAFEC8273AA,
        0xBF4C28150287DBCB, 0x3F565257F8B72F8B, 0xBF606F13B3671E2F, 0x3F66FAF8582421AA,
        0xBF6EF104DC466E8A, 0x3F743E3C4A9676F7, 0xBF79E964973A1BF3, 0x3F804E124C0CA226,
        0xBF8441CDE154134B, 0x3F88EEB19016F628, 0xBF8E803B607B1CFA, 0x3F929B0EC2B98120,
        0xBF96B8C7F735C6FE, 0x3F9BE73AA92E290B, 0xBFA155ADEDAEEE66, 0x3FA5FD9F4DE2FA7D,
        0xBFACEA8F83DEF3F3, 0x3FB447FBEAE4412C, 0xBFC03F6E1C13D119, 0x3FD3290D6A01CC0D,
        0x3FECCD5C7E600533, 0xBFC6E4DD57924790, 0x3FB90EB52196E3D2, 0xBFB0F0636CEA4B09,
        0x3FA9121C8A9716BE, 0xBFA3758AB64BF237, 0x3F9F0AEADB71CF57, 0xBF9927571DEF82D6,
        0x3F948D98F83B5389, 0xBF90D8C70DADF98E, 0x3F8B977E01E65006, 0xBF867EC0851D1429,
        0x3F8232F3EC0B7463, 0xBF7D1F4ED7E0CFB9, 0x3F76F5355CFA5DA7, 0xBF71C081AE9EAC6A,
        0x3F6AC6380AAEEEA9, 0xBF638A26C65002DE, 0x3F5B4AD8E4236A90, 0xBF51ED1C6870E1BD,
        0x3F4580C2B1DA0265, 0xBF363ED441917C6A, 0x3F21517BE0546515, 0xBEF8709E89621C5C,
    ],
    [
        0xBE96EAAF956EA199, 0x3EFE37CB162FFDD1, 0xBF1C0E22F070581E, 0x3F2F8D476F4C73F5,
        0xBF3C92932E7CB55C, 0x3F46EA11A97DE932, 0xBF5100878B54F21C, 0x3F57E864D488C4F0,
        0xBF60297FCC28CBEC, 0x3F653704BBE0AA71, 0xBF6B38E1098A8C27, 0x3F7129700C99EE3D,
        0xBF755A0C063B6DD4, 0x3F7A4E460F585A71, 0xBF80198F515ABDCB, 0x3F83A516D8D2D21B,
        0xBF87FB81A82E754B, 0x3F8D6C18F591B662, 0xBF923E79621F1A48, 0x3F9711AD9ABE1BD3,
        0xBF9E29C8038E2046, 0x3FA4EF1A1BA50A1A, 0xBFB061D3C4D4F4CC, 0x3FC1C2CBDF2C2FB8,
        0x3FEF2E833F530097, 0xBFBB91A3CA72EE21, 0x3FACC90DDB52EF36, 0xBFA32262323E4BDB,
        0x3F9C167721D09164, 0xBF95B3894F1CA4E6, 0x3F914386A505BDE4, 0xBF8BEF76652082D3,
        0x3F86CF38BED76991, 0xBF82B1827B6A97E6, 0x3F7EA036734EEC72, 0xBF78FCB22557F30B,
        0x3F743CFC2ED1B202, 0xBF7037E33EFEBD3C, 0x3F699FB584F26D11, 0xBF63DDF0867D1E85,
        0x3F5E11BE1DF93177, 0xBF560BC6616D7C42, 0x3F4EFCBCE8F98A3E, 0xBF448936E3A47652,
        0x3F38F8F519E79E1D, 0xBF2A723998C8868D, 0x3F15A05AF235CCE7, 0xBEF21864B50FEC43,
    ],
];

/// Feel: the level window and the limiter's release (the artifact's FEEL).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Feel {
    Tight,
    Natural,
    Slow,
}

/// The three feels, in the order the report keeps their input levels.
pub const FEELS: [Feel; 3] = [Feel::Tight, Feel::Natural, Feel::Slow];

impl Feel {
    /// The level window and the limiter's release, in seconds.
    pub fn times(self) -> (f64, f64) {
        match self {
            Feel::Tight => (0.2, 0.04),
            Feel::Natural => (0.4, 0.1),
            Feel::Slow => (1.0, 0.25),
        }
    }

    fn index(self) -> usize {
        match self {
            Feel::Tight => 0,
            Feel::Natural => 1,
            Feel::Slow => 2,
        }
    }
}

/// Lift: upward compression of what is quieter than its threshold, down to its floor.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lift {
    pub on: bool,
    /// 0 to 1.
    pub amt: f64,
    pub thr: f64,
    pub floor: f64,
}

/// Squeeze: downward compression of what is louder than its threshold.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Squeeze {
    pub on: bool,
    /// 0 to 1.
    pub amt: f64,
    pub thr: f64,
}

/// How the gain in front of the limiter is set.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Push,
    Target,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Limit {
    pub on: bool,
    pub mode: Mode,
    /// The gain in front, dB (Push).
    pub push: f64,
    /// The loudness to reach, LUFS (Target).
    pub target: f64,
    /// The ceiling, dBTP.
    pub ceil: f64,
    /// 0 (firm) to 1 (soft): the knee is ten times this wide, in dB.
    pub soft: f64,
}

/// The artifact's settings (its `newSet` shape).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
    pub feel: Feel,
    pub lift: Lift,
    pub sq: Squeeze,
    pub lim: Limit,
}

/// The sizes the artifact uses, at a rate: the frame hop (20 ms), the segment (100 ms, five
/// hops), the K filter's warm-up (0.5 s) and, for a song, the silence before it (250 hops).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sizes {
    pub hop: usize,
    pub seg: usize,
    pub warm: usize,
    pub pad: usize,
}

pub fn sizes(rate: f64) -> Sizes {
    let hop = round(0.02 * rate) as usize;
    Sizes { hop, seg: 5 * hop, warm: round(0.5 * rate) as usize, pad: 250 * hop }
}

/// The loop a render works on: `nt` samples, the song's first at `lead`. A loop is itself; a
/// song has `pad` samples of silence before it and at least as many after, to a whole segment.
fn layout(n: usize, s: &Sizes, looped: bool) -> (usize, usize) {
    if looped {
        (n, 0)
    } else {
        (2 * s.pad + n.div_ceil(s.seg) * s.seg, s.pad)
    }
}

/// Frames and segments the report holds for `n` samples: those of a loop, or those that cover
/// a song.
pub fn dims(n: usize, rate: f64, looped: bool) -> (usize, usize) {
    let s = sizes(rate);
    if s.hop == 0 {
        return (0, 0);
    }
    if looped {
        (n / s.hop, n / s.seg)
    } else {
        (n.div_ceil(s.hop), n.div_ceil(s.seg))
    }
}

/// What a render reports, over the song (or the loop).
#[derive(Clone, Debug, PartialEq)]
pub struct Report {
    /// The gain in front of the limiter it used, dB (0 with the limiter off).
    pub push: f64,
    /// Whether the Target was reached (always with Push).
    pub reached: bool,
    pub integ_in: f64,
    pub lra_in: f64,
    pub tp_in: f64,
    /// The highest sample peak per segment of the input, dB.
    pub pk_max_in: f64,
    pub integ_out: f64,
    pub lra_out: f64,
    pub tp_out: f64,
    /// The largest and the average reduction of the limiter, dB.
    pub lim_max: f64,
    pub lim_avg: f64,
    /// The input's level per frame for each feel (Tight, Natural, Slow), dB.
    pub lev_in: [Vec<f32>; 3],
    /// The input's mean K-weighted power per segment.
    pub seg_in: Vec<f64>,
    /// The input's sample peak per segment, dB.
    pub pk_in: Vec<f32>,
    /// The output's level per frame at the render's feel, dB.
    pub out_lev: Vec<f32>,
    /// The output's mean K-weighted power per segment.
    pub seg_out: Vec<f32>,
    /// The limiter's mean reduction per frame, dB (zeros when it reduced nothing).
    pub glim: Vec<f32>,
    /// The true peak going into the limiter per segment, dB (empty with the limiter off).
    pub pk_lim: Vec<f32>,
    /// The output's true peak per segment, dB.
    pub pk_out: Vec<f32>,
}

#[inline]
fn clamp(v: f64, a: f64, b: f64) -> f64 {
    if v < a {
        a
    } else if v > b {
        b
    } else {
        v
    }
}

/// Loudness of a mean power (the artifact's `dbOf`).
#[inline]
fn db_of(p: f64) -> f64 {
    -0.691 + 10.0 * log10(p + 1e-12)
}

/// A linear value in dB (the page's `dbOfLin`).
#[inline]
fn db_lin(v: f64) -> f64 {
    20.0 * log10(v + 1e-9)
}

/// Smoothstep on 0 to 1 (the artifact's `ss`).
#[inline]
fn ss(t: f64) -> f64 {
    let t = clamp(t, 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Quadratic knee: 0 at or below −K/2, u at or above K/2 (the artifact's `kneeUp`).
#[inline]
pub fn knee_up(u: f64, k: f64) -> f64 {
    if u <= -k / 2.0 {
        0.0
    } else if u >= k / 2.0 {
        u
    } else {
        (u + k / 2.0) * (u + k / 2.0) / (2.0 * k)
    }
}

/// Linear to 60% of the cap, then a tanh approach to it (the artifact's `softcap`).
#[inline]
pub fn softcap(x: f64, m_top: f64) -> f64 {
    let m = 0.6 * m_top;
    if x <= m {
        x
    } else {
        m + (m_top - m) * tanh((x - m) / (m_top - m))
    }
}

/// Lift's gain at a level, dB (the artifact's `liftAt`).
pub fn lift_at(l: f64, p: &Lift) -> f64 {
    if !p.on || p.amt <= 0.0 {
        return 0.0;
    }
    softcap(0.75 * p.amt * knee_up(p.thr - l, KNEE), LIFT_MAX) * ss((l - (p.floor - 6.0)) / 6.0)
}

/// Squeeze's gain at a level, dB (the artifact's `squeezeAt`).
pub fn squeeze_at(l: f64, p: &Squeeze) -> f64 {
    if !p.on || p.amt <= 0.0 {
        return 0.0;
    }
    -0.75 * p.amt * knee_up(l - p.thr, KNEE)
}

/// The reduction for a peak, dB, through a knee of width K centred on the ceiling (the
/// artifact's `limRed`).
#[inline]
fn lim_red(pk: f64, c: f64, k: f64) -> f64 {
    if k < 0.05 {
        let o = pk - c;
        return if o > 0.0 { o } else { 0.0 };
    }
    let o = pk - (c - k / 2.0);
    if o <= 0.0 {
        0.0
    } else if o < k {
        o * o / (2.0 * k)
    } else {
        o - k / 2.0
    }
}

/// The K filter as the artifact runs it: the shelf, then the high-pass.
#[derive(Clone, Copy)]
pub(crate) struct Kw {
    a: [f64; 5],
    b: [f64; 5],
}

pub(crate) fn kw_of(rate: f64) -> Kw {
    if rate == 48_000.0 {
        Kw { a: KW1_48, b: KW2_48 }
    } else {
        let (hp, sh) = loudness::k_filters(rate);
        Kw { a: [sh.b0, sh.b1, sh.b2, sh.a1, sh.a2], b: [hp.b0, hp.b1, hp.b2, hp.a1, hp.a2] }
    }
}

#[derive(Clone, Copy, Default)]
pub(crate) struct KwState {
    x1: f64,
    x2: f64,
    y1: f64,
    y2: f64,
    u1: f64,
    u2: f64,
    z1: f64,
    z2: f64,
}

impl KwState {
    /// One sample through both sections, in the artifact's order of operations; its output is
    /// stored as 32 bits.
    #[inline]
    pub(crate) fn step(&mut self, k: &Kw, v: f64) -> f32 {
        let s = k.a[0] * v + k.a[1] * self.x1 + k.a[2] * self.x2 - k.a[3] * self.y1 - k.a[4] * self.y2;
        self.x2 = self.x1;
        self.x1 = v;
        self.y2 = self.y1;
        self.y1 = s;
        let o = k.b[0] * s + k.b[1] * self.u1 + k.b[2] * self.u2 - k.b[3] * self.z1 - k.b[4] * self.z2;
        self.u2 = self.u1;
        self.u1 = s;
        self.z2 = self.z1;
        self.z1 = o;
        o as f32
    }
}

/// The artifact's `powK` over a loop of `nt` samples, in order: each channel is K-weighted after
/// a warm-up on the loop's last `warm` samples (its `kwCirc`), and `f(i, power)` receives each
/// sample's channel powers summed (twice the one channel's in mono).
fn power(kw: &Kw, nt: usize, warm: usize, mono: bool, src: &impl Fn(usize) -> (f32, f32), f: &mut impl FnMut(usize, f64)) {
    let mut a = KwState::default();
    let mut b = KwState::default();
    for i in nt.saturating_sub(warm)..nt {
        let (x, y) = src(i);
        a.step(kw, x as f64);
        if !mono {
            b.step(kw, y as f64);
        }
    }
    for i in 0..nt {
        let (x, y) = src(i);
        let p = a.step(kw, x as f64) as f64;
        let pw = if mono {
            2.0 * p * p
        } else {
            let q = b.step(kw, y as f64) as f64;
            p * p + q * q
        };
        f(i, pw);
    }
}

/// The running sum of the power at the indices the artifact's `levOf` reads, without keeping the
/// sum at every sample: `at` holds (index, slot) by index, `val` the sum before that index.
struct Taps {
    at: Vec<(usize, u32)>,
    val: Vec<f64>,
    offs: Vec<i64>,
    nf: usize,
}

impl Taps {
    /// The indices k·hop + off around the loop of `nt`, for each offset and every frame k.
    fn new(nf: usize, hop: usize, nt: usize, offs: &[i64]) -> Option<Taps> {
        let mut at = built(offs.len() * nf, |q| {
            let (o, k) = (q / nf.max(1), q % nf.max(1));
            let i = (k * hop) as i64 + offs[o];
            (i.rem_euclid(nt as i64) as usize, q as u32)
        })?;
        at.sort_unstable();
        let val = filled(offs.len() * nf, 0.0)?;
        let mut keep = Vec::new();
        keep.try_reserve_exact(offs.len()).ok()?;
        keep.extend_from_slice(offs);
        Some(Taps { at, val, offs: keep, nf })
    }

    /// The level per frame from offsets `oa` (ahead) and `ob` (behind): the mean power over the
    /// window between them, in dB, stored as 32 bits.
    fn levels(&self, oa: usize, ob: usize, hop: usize, nt: usize, win: usize, total: f64, out: &mut [f32]) {
        let ps = |slot: usize, o: usize, k: usize| -> f64 {
            let i = (k * hop) as i64 + self.offs[o];
            let q = i.div_euclid(nt as i64);
            q as f64 * total + self.val[slot]
        };
        for (k, v) in out.iter_mut().enumerate().take(self.nf) {
            let a = ps(oa * self.nf + k, oa, k);
            let b = ps(ob * self.nf + k, ob, k);
            *v = db_of((a - b) / win as f64) as f32;
        }
    }
}

/// The artifact's gated integrated loudness over circular 400 ms blocks (its `integ`); `z` holds
/// the blocks.
fn integ(seg: &[f64], z: &mut [f64]) -> f64 {
    let n = seg.len();
    if n == 0 {
        return -70.0;
    }
    for k in 0..n {
        z[k] = (seg[k] + seg[(k + 1) % n] + seg[(k + 2) % n] + seg[(k + 3) % n]) / 4.0;
    }
    let (mut s, mut c) = (0.0, 0usize);
    for &v in &z[..n] {
        if db_of(v) > -70.0 {
            s += v;
            c += 1;
        }
    }
    if c == 0 {
        return -70.0;
    }
    let thr = db_of(s / c as f64) - 10.0;
    let (mut s2, mut c2) = (0.0, 0usize);
    for &v in &z[..n] {
        if db_of(v) > thr {
            s2 += v;
            c2 += 1;
        }
    }
    if c2 > 0 {
        db_of(s2 / c2 as f64)
    } else {
        -70.0
    }
}

/// The artifact's loudness range (its `lra`, EBU 3342): 3 s windows, a −20 LU gate, the 95th
/// minus the 10th percentile. Around the loop (`wrap`), or over the windows inside a song.
/// `z` and `a` hold the windows and the gated levels.
fn lra(seg: &[f64], wrap: bool, z: &mut [f64], a: &mut [f64]) -> f64 {
    let n = seg.len();
    let w = 30;
    let nz = if wrap {
        n
    } else if n >= w {
        n - w + 1
    } else {
        0
    };
    for k in 0..nz {
        let mut t = 0.0;
        for j in 0..w {
            t += seg[if wrap { (k + j) % n } else { k + j }];
        }
        z[k] = t / w as f64;
    }
    let (mut s, mut c) = (0.0, 0usize);
    for &v in &z[..nz] {
        if db_of(v) > -70.0 {
            s += v;
            c += 1;
        }
    }
    if c < 2 {
        return 0.0;
    }
    let thr = db_of(s / c as f64) - 20.0;
    let mut na = 0;
    for &v in &z[..nz] {
        let d = db_of(v);
        if d > thr {
            a[na] = d;
            na += 1;
        }
    }
    if na < 2 {
        return 0.0;
    }
    let a = &mut a[..na];
    a.sort_unstable_by(|p, q| p.total_cmp(q));
    let at = |q: f64| -> f64 {
        let i = q * (na - 1) as f64;
        let j = libm::floor(i) as usize;
        let f = i - j as f64;
        a[j] * (1.0 - f) + a[(j + 1).min(na - 1)] * f
    };
    at(0.95) - at(0.1)
}

/// The true-peak table, by tap then phase, and a bound on any phase's output for a given
/// largest tap (the largest sum of a phase's tap magnitudes, with room for rounding).
pub(crate) struct Tp {
    w: [[f64; PHASES]; TPT],
    bound: f64,
}

pub(crate) fn tp_tables() -> Tp {
    let mut w = [[0.0; PHASES]; TPT];
    let mut bound: f64 = 0.0;
    for p in 0..PHASES {
        let mut s = 0.0;
        for j in 0..TPT {
            let v = f64::from_bits(TPW_BITS[p][j]);
            w[j][p] = v;
            s += libm::fabs(v);
        }
        bound = bound.max(s);
    }
    Tp { w, bound: bound * (1.0 + 1e-9) }
}

/// One sample's true peak (the artifact's `tpAccum`): `t` holds its 48 taps, the sample itself at
/// 23. Its magnitude, or the largest in-between value where the six samples around it reach
/// `skip`. `big` is at least the largest tap; with a `floor` at or above 0, the in-between values
/// are not worked out when none of them can pass it (the magnitude is returned then, which is at
/// most the true value).
#[inline]
pub(crate) fn tp_at(tp: &Tp, t: &[f32], skip: f64, floor: f64, big: f32) -> f64 {
    let m0 = libm::fabs(t[TPH - 1] as f64);
    let h = libm::fabs(t[TPH - 3] as f64)
        .max(libm::fabs(t[TPH - 2] as f64))
        .max(m0)
        .max(libm::fabs(t[TPH] as f64))
        .max(libm::fabs(t[TPH + 1] as f64))
        .max(libm::fabs(t[TPH + 2] as f64));
    if h < skip || (floor >= 0.0 && tp.bound * big as f64 <= floor) {
        return m0;
    }
    let mut acc = [0.0f64; PHASES];
    for (j, &x) in t[..TPT].iter().enumerate() {
        let v = x as f64;
        let w = &tp.w[j];
        for p in 0..PHASES {
            acc[p] += w[p] * v;
        }
    }
    let mut m = m0;
    for &a in &acc {
        let a = libm::fabs(a);
        if a > m {
            m = a;
        }
    }
    m
}

/// Samples per run of the bound on a sample's taps.
const RUN: usize = 16;

/// Every sample of one channel of a loop, with its 48 taps around the loop and a bound on their
/// magnitudes (the largest of the 16-sample runs they touch): `visit(i, taps, big)`.
pub(crate) fn scan(nt: usize, x: &impl Fn(usize) -> f32, ext: &mut [f32], runs: &mut [f32], visit: &mut impl FnMut(usize, &[f32], f32)) {
    let mut b0 = 0;
    while b0 < nt {
        let len = BLK.min(nt - b0);
        let mut j = (b0 + nt - (TPH - 1) % nt) % nt;
        for e in ext[..len + TPT - 1].iter_mut() {
            *e = x(j);
            j += 1;
            if j == nt {
                j = 0;
            }
        }
        let nr = (len + TPT - 1).div_ceil(RUN);
        for (c, m) in runs[..nr].iter_mut().enumerate() {
            let mut v: f32 = 0.0;
            for &e in &ext[c * RUN..((c + 1) * RUN).min(len + TPT - 1)] {
                let a = libm::fabsf(e);
                if a > v {
                    v = a;
                }
            }
            *m = v;
        }
        for q in 0..len {
            let (c0, c1) = (q / RUN, (q + TPT - 1) / RUN);
            let mut big = runs[c0];
            for &v in &runs[c0 + 1..=c1] {
                if v > big {
                    big = v;
                }
            }
            visit(b0 + q, &ext[q..q + TPT], big);
        }
        b0 += len;
    }
}

/// Room for one block of taps and its runs.
pub(crate) struct TpWork {
    pub(crate) ext: Vec<f32>,
    pub(crate) runs: Vec<f32>,
}

impl TpWork {
    pub(crate) fn new() -> Option<TpWork> {
        Some(TpWork { ext: filled(BLK + TPT, 0f32)?, runs: filled((BLK + TPT).div_ceil(RUN) + 1, 0f32)? })
    }
}

/// The artifact's `tpSeries` at one sample: its true peak over both channels, as 32 bits.
fn tp_one(tp: &Tp, nt: usize, mono: bool, src: &impl Fn(usize) -> (f32, f32), i: usize) -> f32 {
    let (mut a, mut b) = ([0f32; TPT], [0f32; TPT]);
    let mut j = (i + nt - (TPH - 1) % nt) % nt;
    for k in 0..TPT {
        let (x, y) = src(j);
        a[k] = x;
        b[k] = y;
        j += 1;
        if j == nt {
            j = 0;
        }
    }
    let m = tp_at(tp, &a, 0.01, -1.0, 0.0) as f32;
    if mono {
        return m;
    }
    let r = tp_at(tp, &b, 0.01, -1.0, 0.0);
    if r > m as f64 {
        r as f32
    } else {
        m
    }
}

/// In place of the artifact's `tpSeries` until its values are needed: for each sample, the
/// negative of a bound on its true peak over both channels (rounded up, so the bound holds in 32
/// bits). `tp_one` replaces a bound with the value wherever the value could matter.
fn tp_bounds(tp: &Tp, nt: usize, mono: bool, src: &impl Fn(usize) -> (f32, f32), wk: &mut TpWork, out: &mut [f32]) {
    let TpWork { ext, runs } = wk;
    let up = |big: f32| -((tp.bound * big as f64 * (1.0 + 1e-6)) as f32);
    scan(nt, &|i| src(i).0, ext, runs, &mut |i, _, big| out[i] = up(big));
    if !mono {
        scan(nt, &|i| src(i).1, ext, runs, &mut |i, _, big| {
            let b = up(big);
            if b < out[i] {
                out[i] = b;
            }
        });
    }
}

/// The largest of the artifact's `tpSeries` in each run of `len` samples (only whole runs), as
/// the page reads it: the in-between values are worked out only where they could raise it.
fn tp_runs(tp: &Tp, nt: usize, len: usize, mono: bool, src: &impl Fn(usize) -> (f32, f32), skip: f64, wk: &mut TpWork, out: &mut [f64]) {
    let n_runs = nt / len;
    // Each run's largest sample to begin with: no sample's true peak is under its own magnitude,
    // so the in-between values are worked out only where they could pass it.
    for (k, v) in out[..n_runs].iter_mut().enumerate() {
        let mut m: f32 = 0.0;
        for i in k * len..(k + 1) * len {
            let (a, b) = src(i);
            m = m.max(libm::fabsf(a));
            if !mono {
                m = m.max(libm::fabsf(b));
            }
        }
        *v = m as f64;
    }
    let TpWork { ext, runs } = wk;
    for ch in 0..if mono { 1 } else { 2 } {
        scan(nt, &|i| if ch == 0 { src(i).0 } else { src(i).1 }, ext, runs, &mut |i, t, big| {
            let k = i / len;
            if k < n_runs {
                let m = tp_at(tp, t, skip, out[k], big) as f32 as f64;
                if m > out[k] {
                    out[k] = m;
                }
            }
        });
    }
}

/// The limiter's settings at a rate (the artifact's `limParams`): ceiling, knee, box radius and
/// release coefficient.
#[derive(Clone, Copy)]
struct LimP {
    c: f64,
    k: f64,
    r: usize,
    rc: f64,
}

fn lim_params(lim: &Limit, feel: Feel, rate: f64) -> LimP {
    let soft = clamp(lim.soft, 0.0, 1.0);
    let w = round((0.0015 + 0.0085 * soft) * rate);
    LimP { c: lim.ceil, k: 10.0 * soft, r: libm::floor(w / 3.0) as usize, rc: 1.0 - exp(-1.0 / (feel.times().1 * rate)) }
}

/// What the limiter keeps between its runs: the gain per sample and the rings its windows use.
struct LimWork {
    gg: Vec<f64>,
    dq: Vec<(usize, f64)>,
    ring: Vec<f64>,
    head: Vec<f64>,
}

/// The artifact's `limGain` into `gg`: false when no sample reaches the knee (its null). `pk` is
/// the true peak per sample before the gain `gp` in front, or a bound on it (`tp_bounds`), which
/// `exact` turns into the value where it is needed.
fn lim_gain(pk: &mut [f32], gp: f64, lp: &LimP, wk: &mut LimWork, exact: &impl Fn(usize) -> f32) -> bool {
    let n = pk.len();
    let thr = pow(10.0, (if lp.k < 0.05 { lp.c } else { lp.c - lp.k / 2.0 }) / 20.0);
    // The true peak wherever it could pass the knee at this gain; elsewhere the bound shows it
    // cannot, so the sample needs nothing.
    for (i, v) in pk.iter_mut().enumerate() {
        if v.is_sign_negative() && -(*v) as f64 * gp > thr {
            *v = exact(i);
        }
    }
    let pk: &[f32] = pk;
    let red_at = |i: usize| -> f64 {
        if pk[i].is_sign_negative() {
            return 0.0;
        }
        let v = pk[i] as f64 * gp;
        if v > thr {
            lim_red(20.0 * log10(v), lp.c, lp.k)
        } else {
            0.0
        }
    };
    if !(0..n).any(|i| red_at(i) > 0.0) {
        return false;
    }
    let req = |i: usize| -> f64 {
        let red = red_at(i);
        if red > 0.0 {
            pow(10.0, -red / 20.0)
        } else {
            1.0
        }
    };
    // The minimum over ±3r around the loop (`slidingMin`), by a queue of rising values.
    let w = 3 * lp.r;
    let cap = wk.dq.len();
    let (mut h, mut len) = (0usize, 0usize);
    for j in 0..n + 2 * w {
        let v = req(((j as i64) - w as i64).rem_euclid(n as i64) as usize);
        while len > 0 && wk.dq[(h + len - 1) % cap].1 >= v {
            len -= 1;
        }
        wk.dq[(h + len) % cap] = (j, v);
        len += 1;
        if wk.dq[h].0 + 2 * w < j {
            h = (h + 1) % cap;
            len -= 1;
        }
        if j >= 2 * w {
            wk.gg[j - 2 * w] = wk.dq[h].1;
        }
    }
    for _ in 0..3 {
        box_circ(&mut wk.gg, lp.r, &mut wk.ring, &mut wk.head);
    }
    release(&mut wk.gg, lp.rc);
    true
}

/// The artifact's `boxCirc` in place: the mean over ±r around the loop, by a running sum.
fn box_circ(a: &mut [f64], r: usize, ring: &mut [f64], head: &mut [f64]) {
    let n = a.len();
    let w = (2 * r + 1) as f64;
    let mut s = 0.0;
    for k in 0..2 * r + 1 {
        s += a[(k + n - r) % n];
    }
    head[..=r].copy_from_slice(&a[..=r]);
    let rl = ring.len();
    for i in 0..n {
        ring[i % rl] = a[i];
        a[i] = s / w;
        let ahead = i + r + 1;
        let add = if ahead < n { a[ahead] } else { head[ahead - n] };
        let sub = if i >= r { ring[(i - r) % rl] } else { a[i + n - r] };
        s += add - sub;
    }
}

/// The artifact's `release` in place: the gain recovers toward 1 no faster than `rc` a sample;
/// two passes around the loop settle the state.
fn release(g: &mut [f64], rc: f64) {
    let mut prev = 1.0;
    for p in 0..2 {
        for v in g.iter_mut() {
            let mut x = *v;
            let r = prev + (1.0 - prev) * rc;
            if r < x {
                x = r;
            }
            prev = x;
            if p == 1 {
                *v = x;
            }
        }
    }
}

/// The Maximizer over a whole song (or, `looped`, a loop as the artifact renders its own), in
/// place: `r` None is the mono bounce (one signal). None when the memory cannot be had (nothing
/// is changed then).
pub fn render(l: &mut [f32], r: Option<&mut [f32]>, rate: f64, p: &Params, looped: bool) -> Option<Report> {
    let n = l.len();
    let mono = r.is_none();
    let mut rr = r;
    let s = sizes(rate);
    let (nt, lead) = layout(n, &s, looped);
    let (frames, segs) = dims(n, rate, looped);
    let (f0, s0) = (lead / s.hop.max(1), lead / s.seg.max(1));
    let nf = nt / s.hop.max(1);
    let ns = nt / s.seg.max(1);
    let kw = kw_of(rate);
    let tp = tp_tables();
    let fi = p.feel.index();
    let wins = FEELS.map(|f| round(f.times().0 * rate) as usize);
    let aheads = wins.map(|w| (round(w as f64 * 0.25) as usize).min(s.seg));
    let lp = lim_params(&p.lim, p.feel, rate);

    // Every buffer first, so a render that cannot have its memory changes nothing.
    let mut offs = [0i64; 6];
    for f in 0..3 {
        offs[2 * f] = aheads[f] as i64;
        offs[2 * f + 1] = -((wins[f] - aheads[f]) as i64);
    }
    let mut taps_in = Taps::new(nf, s.hop, nt, &offs)?;
    let mut taps_out = Taps::new(nf, s.hop, nt, &offs[2 * fi..2 * fi + 2])?;
    let mut lev_all = [filled(nf, 0f32)?, filled(nf, 0f32)?, filled(nf, 0f32)?];
    let mut out_lev_all = filled(nf, 0f32)?;
    let mut tot = filled(nf, 0f32)?;
    let mut seg_in = filled(ns, 0f64)?;
    let mut seg = filled(ns, 0f64)?;
    let mut z = filled(ns, 0f64)?;
    let mut za = filled(ns, 0f64)?;
    let mut pk_in = filled(ns, 0f32)?;
    let mut pk_seg = filled(ns, 0f64)?;
    let mut glim = filled(nf, 0f32)?;
    let mut tw = TpWork::new()?;
    let mut one = [0f64; 1];
    let mut pkt = filled(if p.lim.on { nt } else { 0 }, 0f32)?;
    let w3 = 3 * lp.r;
    let mut wk = LimWork {
        gg: filled(if p.lim.on { nt } else { 0 }, 0f64)?,
        dq: filled(if p.lim.on { 2 * w3 + 3 } else { 0 }, (0usize, 0f64))?,
        ring: filled(if p.lim.on { 2 * lp.r + 2 } else { 0 }, 0f64)?,
        head: filled(if p.lim.on { lp.r + 1 } else { 0 }, 0f64)?,
    };
    let mut rep = Report {
        push: 0.0,
        reached: true,
        integ_in: -70.0,
        lra_in: 0.0,
        tp_in: db_lin(0.0),
        pk_max_in: db_lin(0.0),
        integ_out: -70.0,
        lra_out: 0.0,
        tp_out: db_lin(0.0),
        lim_max: 0.0,
        lim_avg: 0.0,
        lev_in: [filled(frames, 0f32)?, filled(frames, 0f32)?, filled(frames, 0f32)?],
        seg_in: filled(segs, 0f64)?,
        pk_in: filled(segs, 0f32)?,
        out_lev: filled(frames, 0f32)?,
        seg_out: filled(segs, 0f32)?,
        glim: filled(frames, 0f32)?,
        pk_lim: filled(if p.lim.on { segs } else { 0 }, 0f32)?,
        pk_out: filled(segs, 0f32)?,
    };
    if n == 0 || nf == 0 {
        return Some(rep);
    }

    // The input: K-weighted power, the level taps for every feel, power per segment.
    {
        let lb: &[f32] = l;
        let rb: &[f32] = match &rr {
            Some(x) => x,
            None => lb,
        };
        let src = |i: usize| -> (f32, f32) {
            if i >= lead && i - lead < n {
                (lb[i - lead], rb[i - lead])
            } else {
                (0.0, 0.0)
            }
        };
        let (mut acc, mut t, mut cur) = (0.0f64, 0.0f64, 0usize);
        power(&kw, nt, s.warm, mono, &src, &mut |i, pw| {
            while cur < taps_in.at.len() && taps_in.at[cur].0 == i {
                taps_in.val[taps_in.at[cur].1 as usize] = acc;
                cur += 1;
            }
            acc += pw;
            t += pw;
            if (i + 1) % s.seg == 0 {
                if let Some(v) = seg_in.get_mut(i / s.seg) {
                    *v = t / s.seg as f64;
                }
                t = 0.0;
            }
        });
        for f in 0..3 {
            taps_in.levels(2 * f, 2 * f + 1, s.hop, nt, wins[f], acc, &mut lev_all[f]);
        }
        for (k, v) in pk_in.iter_mut().enumerate() {
            let mut m: f32 = 0.0;
            for i in k * s.seg..(k + 1) * s.seg {
                let (a, b) = src(i);
                m = m.max(libm::fabsf(a));
                if !mono {
                    m = m.max(libm::fabsf(b));
                }
            }
            *v = db_lin(m as f64) as f32;
        }
        tp_runs(&tp, nt, nt, mono, &src, 0.01, &mut tw, &mut one);
        rep.tp_in = db_lin(one[0]);
    }
    rep.integ_in = integ(&seg_in, &mut z);
    rep.lra_in = if looped { lra(&seg_in, true, &mut z, &mut za) } else { lra(&seg_in[s0..s0 + segs], false, &mut z, &mut za) };
    rep.pk_max_in = pk_in.iter().fold(f64::NEG_INFINITY, |m, &v| m.max(v as f64));

    // Lift and Squeeze: the gain per frame from the input's level at this feel, then applied
    // with a glide in dB between frames (the artifact's `applyGain`), in place.
    for (k, g) in tot.iter_mut().enumerate() {
        let lv = lev_all[fi][k] as f64;
        let gl = lift_at(lv, &p.lift) as f32;
        let gs = squeeze_at(lv, &p.sq) as f32;
        *g = (gl as f64 + gs as f64) as f32;
    }
    {
        let apply = |buf: &mut [f32]| {
            for k in 0..nf {
                let (a, b) = (k * s.hop, (k * s.hop + s.hop).min(nt));
                if b <= lead || a >= lead + n {
                    continue;
                }
                let g0 = tot[k] as f64;
                let g1 = tot[(k + 1) % nf] as f64;
                let mut g = pow(10.0, g0 / 20.0);
                let r = pow(10.0, (g1 - g0) / 20.0 / s.hop as f64);
                for i in a..b {
                    if i >= lead && i - lead < n {
                        let j = i - lead;
                        buf[j] = (buf[j] as f64 * g) as f32;
                    }
                    g *= r;
                }
            }
            // Past the last whole frame of a loop the artifact writes nothing.
            if looped {
                for v in buf[nf * s.hop..].iter_mut() {
                    *v = 0.0;
                }
            }
        };
        apply(l);
        if let Some(x) = rr.as_deref_mut() {
            apply(x);
        }
    }

    // The limiter.
    if p.lim.on {
        let lb: &[f32] = l;
        let rb: &[f32] = match &rr {
            Some(x) => x,
            None => lb,
        };
        let ysrc = |i: usize| -> (f32, f32) {
            if i >= lead && i - lead < n {
                (lb[i - lead], rb[i - lead])
            } else {
                (0.0, 0.0)
            }
        };
        tp_bounds(&tp, nt, mono, &ysrc, &mut tw, &mut pkt);
        let exact = |i: usize| tp_one(&tp, nt, mono, &ysrc, i);
        // The loudness of the limited output without filtering it again: the K-weighted power
        // of y times the squared gain, per segment (the artifact's `ev`).
        let seg_sum = |wk: &LimWork, has: bool, gp: f64, seg: &mut [f64]| {
            let mut t = 0.0;
            power(&kw, nt, s.warm, mono, &ysrc, &mut |i, pw| {
                t += if has { pw * wk.gg[i] * wk.gg[i] } else { pw };
                if (i + 1) % s.seg == 0 {
                    if let Some(v) = seg.get_mut(i / s.seg) {
                        *v = t / s.seg as f64 * gp * gp;
                    }
                    t = 0.0;
                }
            });
        };
        let ev = |pu: f64, pkt: &mut [f32], wk: &mut LimWork, seg: &mut [f64], z: &mut [f64]| -> (bool, f64) {
            let gp = pow(10.0, pu / 20.0);
            let has = lim_gain(pkt, gp, &lp, wk, &exact);
            seg_sum(wk, has, gp, seg);
            (has, integ(seg, z))
        };
        let (mut cur_p, mut cur_g);
        if p.lim.mode == Mode::Target {
            let tg = p.lim.target;
            // The loudness of y alone (`segOf`): the same sums, the gain of 1 changing nothing.
            seg_sum(&wk, false, 1.0, &mut seg);
            let base = integ(&seg, &mut z);
            let (tol, max_it) = (0.04, 7);
            let mut pa = clamp(tg - base, -12.0, 24.0);
            let (has, lv) = ev(pa, &mut pkt, &mut wk, &mut seg, &mut z);
            let mut fa = lv - tg;
            let (mut pb, mut fb, mut it) = (pa, fa, 0);
            cur_p = pa;
            cur_g = has;
            while it < max_it && libm::fabs(fa) > tol {
                let d = fa - fb;
                let mut pn = if libm::fabs(d) > 1e-4 && pa != pb { pa - fa * (pa - pb) / d } else { pa - fa / 0.8 };
                pn = clamp(pn, -12.0, 24.0);
                if pn == pa {
                    break;
                }
                pb = pa;
                fb = fa;
                pa = pn;
                let (has, lv) = ev(pa, &mut pkt, &mut wk, &mut seg, &mut z);
                fa = lv - tg;
                cur_p = pa;
                cur_g = has;
                it += 1;
            }
            rep.reached = libm::fabs(fa) <= 0.1;
        } else {
            cur_p = clamp(p.lim.push, -12.0, 24.0);
            cur_g = lim_gain(&mut pkt, pow(10.0, cur_p / 20.0), &lp, &mut wk, &exact);
        }
        // The exact check of the Target on the real output, and one correction.
        if p.lim.mode == Mode::Target {
            let out_integ = |wk: &LimWork, has: bool, pu: f64, seg: &mut [f64], z: &mut [f64]| -> f64 {
                let gp = pow(10.0, pu / 20.0);
                let osrc = |i: usize| -> (f32, f32) {
                    let (a, b) = ysrc(i);
                    let k = if has { gp * wk.gg[i] } else { gp };
                    ((a as f64 * k) as f32, (b as f64 * k) as f32)
                };
                let mut t = 0.0;
                power(&kw, nt, s.warm, mono, &osrc, &mut |i, pw| {
                    t += pw;
                    if (i + 1) % s.seg == 0 {
                        if let Some(v) = seg.get_mut(i / s.seg) {
                            *v = t / s.seg as f64;
                        }
                        t = 0.0;
                    }
                });
                integ(seg, z)
            };
            let e = out_integ(&wk, cur_g, cur_p, &mut seg, &mut z) - p.lim.target;
            if libm::fabs(e) > 0.05 {
                let pn = clamp(cur_p - e / 0.8, -12.0, 24.0);
                if pn != cur_p {
                    cur_g = lim_gain(&mut pkt, pow(10.0, pn / 20.0), &lp, &mut wk, &exact);
                    cur_p = pn;
                    let e2 = out_integ(&wk, cur_g, cur_p, &mut seg, &mut z) - p.lim.target;
                    rep.reached = libm::fabs(e2) <= 0.15;
                }
            }
        }
        rep.push = cur_p;
        // Traces: the mean reduction per frame, the largest, the average; the peak going in per
        // segment. The largest and the average are the song's own: its frames and samples, not
        // the look-ahead before it or the release into the silence after it (for a loop, every
        // frame and sample, in the artifact's order).
        if cur_g {
            let mut sum = 0.0;
            for (k, gk) in glim.iter_mut().enumerate() {
                let a = k * s.hop;
                let (mut t, mut ts) = (0.0, 0.0);
                for (j, &v) in wk.gg[a..a + s.hop].iter().enumerate() {
                    if v < 1.0 {
                        let d = 20.0 * log10(v);
                        t += d;
                        if a + j >= lead && a + j - lead < n {
                            ts += d;
                        }
                    }
                }
                *gk = (t / s.hop as f64) as f32;
                sum += ts;
                if k >= f0 && k - f0 < frames && -(*gk as f64) > rep.lim_max {
                    rep.lim_max = -(*gk as f64);
                }
            }
            rep.lim_avg = -sum / n as f64;
            let mut mn = 1.0;
            for &v in &wk.gg[lead..lead + n] {
                if v < mn {
                    mn = v;
                }
            }
            let v = -20.0 * log10(mn);
            if v > rep.lim_max {
                rep.lim_max = v;
            }
        }
        let gp = pow(10.0, rep.push / 20.0);
        for (k, v) in rep.pk_lim.iter_mut().enumerate() {
            // The largest true peak in the segment: the values worked out, then any sample whose
            // bound could pass them.
            let (a, b) = ((s0 + k) * s.seg, (s0 + k + 1) * s.seg);
            let mut mx: f32 = 0.0;
            for &x in &pkt[a..b] {
                if !x.is_sign_negative() && x > mx {
                    mx = x;
                }
            }
            for i in a..b {
                if pkt[i].is_sign_negative() && -pkt[i] > mx {
                    pkt[i] = exact(i);
                    if pkt[i] > mx {
                        mx = pkt[i];
                    }
                }
            }
            *v = db_lin(mx as f64 * gp) as f32;
        }
        // The output, written over y.
        let gpw = gp;
        let gg = &wk.gg;
        let write = |buf: &mut [f32]| {
            for (j, v) in buf.iter_mut().enumerate() {
                let k = if cur_g { gpw * gg[lead + j] } else { gpw };
                *v = (*v as f64 * k) as f32;
            }
        };
        write(l);
        if let Some(x) = rr.as_deref_mut() {
            write(x);
        }
    }

    // The measures of the output.
    {
        let lb: &[f32] = l;
        let rb: &[f32] = match &rr {
            Some(x) => x,
            None => lb,
        };
        let osrc = |i: usize| -> (f32, f32) {
            if i >= lead && i - lead < n {
                (lb[i - lead], rb[i - lead])
            } else {
                (0.0, 0.0)
            }
        };
        let (mut acc, mut t, mut cur) = (0.0f64, 0.0f64, 0usize);
        power(&kw, nt, s.warm, mono, &osrc, &mut |i, pw| {
            while cur < taps_out.at.len() && taps_out.at[cur].0 == i {
                taps_out.val[taps_out.at[cur].1 as usize] = acc;
                cur += 1;
            }
            acc += pw;
            t += pw;
            if (i + 1) % s.seg == 0 {
                if let Some(v) = seg.get_mut(i / s.seg) {
                    *v = t / s.seg as f64;
                }
                t = 0.0;
            }
        });
        taps_out.levels(0, 1, s.hop, nt, wins[fi], acc, &mut out_lev_all);
        let skip = if p.lim.on { 0.3 * pow(10.0, p.lim.ceil / 20.0) } else { 0.01 };
        tp_runs(&tp, nt, s.seg, mono, &osrc, skip, &mut tw, &mut pk_seg);
    }
    rep.integ_out = integ(&seg, &mut z);
    let mut tpo = 0.0;
    for &mx in &pk_seg {
        if mx > tpo {
            tpo = mx;
        }
    }
    rep.tp_out = db_lin(tpo);
    // The page reads the output's range from the segments as it keeps them, in 32 bits.
    for v in seg.iter_mut() {
        *v = *v as f32 as f64;
    }
    rep.lra_out = if looped { lra(&seg, true, &mut z, &mut za) } else { lra(&seg[s0..s0 + segs], false, &mut z, &mut za) };

    // The report covers the song.
    for f in 0..3 {
        rep.lev_in[f].copy_from_slice(&lev_all[f][f0..f0 + frames]);
    }
    rep.out_lev.copy_from_slice(&out_lev_all[f0..f0 + frames]);
    rep.glim.copy_from_slice(&glim[f0..f0 + frames]);
    rep.seg_in.copy_from_slice(&seg_in[s0..s0 + segs]);
    rep.pk_in.copy_from_slice(&pk_in[s0..s0 + segs]);
    for k in 0..segs {
        rep.seg_out[k] = seg[s0 + k] as f32;
        rep.pk_out[k] = db_lin(pk_seg[s0 + k]) as f32;
    }
    Some(rep)
}

#[cfg(test)]
mod tests {
    use super::*;
    extern crate std;
    use std::vec::Vec;

    /// A small mix: a bass on the beat and a chord, hats, and a bar where everything drops by
    /// 18 dB, so Lift and Squeeze both have work.
    fn mix(rate: f64, secs: f64, seed: u32) -> (Vec<f32>, Vec<f32>) {
        let n = (secs * rate) as usize;
        let (mut l, mut r) = (Vec::with_capacity(n), Vec::with_capacity(n));
        let mut s = seed;
        let tau = 2.0 * core::f64::consts::PI;
        for i in 0..n {
            s = s.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            let noise = (s >> 8) as f64 / (1u32 << 24) as f64 * 2.0 - 1.0;
            let t = i as f64 / rate;
            let beat = (t * 2.0) % 1.0;
            let quiet = if t % 2.0 > 1.4 { 0.125 } else { 1.0 };
            let bass = 0.35 * libm::sin(tau * 55.0 * t) * libm::exp(-beat * 3.0);
            let chord = 0.1 * (libm::sin(tau * 220.0 * t) + libm::sin(tau * 277.2 * t) + libm::sin(tau * 329.6 * t));
            let hat = noise * 0.08 * libm::exp(-((t * 4.0) % 1.0) * 30.0);
            l.push((quiet * (bass + chord + hat)) as f32);
            r.push((quiet * (bass + 0.9 * chord - 0.6 * hat)) as f32);
        }
        (l, r)
    }

    fn params(mode: Mode) -> Params {
        Params {
            feel: Feel::Natural,
            lift: Lift { on: true, amt: 0.5, thr: -26.0, floor: -42.0 },
            sq: Squeeze { on: true, amt: 0.5, thr: -20.0 },
            lim: Limit { on: true, mode, push: 6.0, target: -14.0, ceil: -1.0, soft: 0.4 },
        }
    }

    #[test]
    fn the_true_peak_table_is_the_artifacts_expression() {
        for p in 0..PHASES {
            let f = (p + 1) as f64 / 8.0;
            let mut a = [0.0; TPT];
            let mut s = 0.0;
            for j in 0..TPT {
                let t = (j as f64 - (TPH as f64 - 1.0)) - f;
                let pi = core::f64::consts::PI;
                let sc = if libm::fabs(t) < 1e-9 { 1.0 } else { libm::sin(pi * t) / (pi * t) };
                a[j] = sc * (0.5 + 0.5 * libm::cos(pi * t / TPH as f64));
                s += a[j];
            }
            let mut sum = 0.0;
            for j in 0..TPT {
                let v = f64::from_bits(TPW_BITS[p][j]);
                assert!(libm::fabs(v - a[j] / s) <= 4e-16, "phase {p} tap {j}");
                sum += v;
            }
            assert!(libm::fabs(sum - 1.0) < 1e-14);
        }
    }

    #[test]
    fn a_song_is_the_loop_with_silence_around_it() {
        for (rate, mode) in [(48_000.0, Mode::Target), (44_100.0, Mode::Push)] {
            let (l0, r0) = mix(rate, 3.3, 7);
            let n = l0.len();
            let s = sizes(rate);
            let (nt, lead) = layout(n, &s, false);
            let mut lp = std::vec![0f32; nt];
            let mut rp = std::vec![0f32; nt];
            lp[lead..lead + n].copy_from_slice(&l0);
            rp[lead..lead + n].copy_from_slice(&r0);
            let p = params(mode);
            let (mut l, mut r) = (l0.clone(), r0.clone());
            let song = render(&mut l, Some(&mut r), rate, &p, false).unwrap();
            let lp_rep = render(&mut lp, Some(&mut rp), rate, &p, true).unwrap();
            assert!(l.iter().zip(&lp[lead..lead + n]).all(|(a, b)| a.to_bits() == b.to_bits()));
            assert!(r.iter().zip(&rp[lead..lead + n]).all(|(a, b)| a.to_bits() == b.to_bits()));
            assert!(lp[..lead].iter().chain(&lp[lead + n..]).all(|&v| v == 0.0));
            assert_eq!((song.push, song.reached, song.integ_in, song.integ_out, song.tp_out), (lp_rep.push, lp_rep.reached, lp_rep.integ_in, lp_rep.integ_out, lp_rep.tp_out));
            let (f0, s0) = (lead / s.hop, lead / s.seg);
            assert_eq!(&song.out_lev[..], &lp_rep.out_lev[f0..f0 + song.out_lev.len()]);
            assert_eq!(&song.lev_in[1][..], &lp_rep.lev_in[1][f0..f0 + song.out_lev.len()]);
            assert_eq!(&song.pk_out[..], &lp_rep.pk_out[s0..s0 + song.pk_out.len()]);
            assert_eq!(&song.glim[..], &lp_rep.glim[f0..f0 + song.glim.len()]);
        }
    }

    #[test]
    fn the_limiters_readouts_are_the_songs_own() {
        // A hit at the very end, Slow and pushed hard: the release runs on into the silence after
        // the song, and the look-ahead before the first hit reaches back before it.
        for rate in [48_000.0, 44_100.0] {
            let s = sizes(rate);
            let n = 150 * s.hop;
            let (mut l, _) = mix(rate, n as f64 / rate, 11);
            l.truncate(n);
            for v in &mut l[..s.hop] {
                *v *= 3.0;
            }
            for v in &mut l[n - s.hop..] {
                *v = 0.9;
            }
            let l0 = l.clone();
            let mut r = l.clone();
            let mut p = params(Mode::Push);
            p.feel = Feel::Slow;
            p.lim.push = 12.0;
            let rep = render(&mut l, Some(&mut r), rate, &p, false).unwrap();
            let db = |g: &[f32]| -> f64 { g.iter().map(|&v| v as f64 * s.hop as f64).sum() };
            assert!(libm::fabs(rep.lim_avg + db(&rep.glim) / n as f64) < 1e-4, "{rate}: {} {}", rep.lim_avg, -db(&rep.glim) / n as f64);
            let most = rep.glim.iter().fold(0.0f64, |m, &g| m.max(-(g as f64)));
            assert!(rep.lim_max >= most && most > 0.0);
            // The padded loop as a whole reduces well beyond the song: what it would have said.
            let (nt, lead) = layout(n, &s, false);
            let (mut lp, mut rp) = (std::vec![0f32; nt], std::vec![0f32; nt]);
            lp[lead..lead + n].copy_from_slice(&l0);
            rp[lead..lead + n].copy_from_slice(&l0);
            let whole = render(&mut lp, Some(&mut rp), rate, &p, true).unwrap();
            assert!(-db(&whole.glim) / n as f64 > rep.lim_avg + 0.05, "{rate}: {} {}", -db(&whole.glim) / n as f64, rep.lim_avg);
        }
    }

    #[test]
    fn the_mono_bounce_is_dual_mono() {
        let (l0, _) = mix(48_000.0, 2.2, 3);
        let p = params(Mode::Target);
        let mut m = l0.clone();
        let mono = render(&mut m, None, 48_000.0, &p, false).unwrap();
        let (mut l, mut r) = (l0.clone(), l0.clone());
        let dual = render(&mut l, Some(&mut r), 48_000.0, &p, false).unwrap();
        assert!(m.iter().zip(&l).all(|(a, b)| a.to_bits() == b.to_bits()));
        assert_eq!(mono, dual);
    }

    #[test]
    fn with_every_stage_off_the_song_passes_unchanged() {
        let (l0, r0) = mix(48_000.0, 1.7, 5);
        let mut p = params(Mode::Push);
        p.lift.on = false;
        p.sq.on = false;
        p.lim.on = false;
        let (mut l, mut r) = (l0.clone(), r0.clone());
        let rep = render(&mut l, Some(&mut r), 48_000.0, &p, false).unwrap();
        assert!(l.iter().zip(&l0).all(|(a, b)| a.to_bits() == b.to_bits()));
        assert!(r.iter().zip(&r0).all(|(a, b)| a.to_bits() == b.to_bits()));
        assert_eq!(rep.integ_in, rep.integ_out);
        assert!(rep.pk_lim.is_empty() && rep.glim.iter().all(|&v| v == 0.0));
    }

    #[test]
    fn the_same_recipe_renders_the_same_bits() {
        let (l0, r0) = mix(48_000.0, 2.0, 11);
        let p = params(Mode::Target);
        let (mut a, mut b) = (l0.clone(), r0.clone());
        let (mut c, mut d) = (l0.clone(), r0.clone());
        let x = render(&mut a, Some(&mut b), 48_000.0, &p, false).unwrap();
        let y = render(&mut c, Some(&mut d), 48_000.0, &p, false).unwrap();
        assert!(a.iter().zip(&c).all(|(u, v)| u.to_bits() == v.to_bits()));
        assert!(b.iter().zip(&d).all(|(u, v)| u.to_bits() == v.to_bits()));
        assert_eq!(x, y);
    }

    #[test]
    fn the_target_is_reached_under_the_ceiling_at_44k1_and_48k() {
        for rate in [44_100.0, 48_000.0] {
            let (mut l, mut r) = mix(rate, 4.0, 9);
            for v in l.iter_mut().chain(r.iter_mut()) {
                *v *= 0.25;
            }
            let p = params(Mode::Target);
            let rep = render(&mut l, Some(&mut r), rate, &p, false).unwrap();
            assert!(rep.reached, "{rate}: {}", rep.integ_out);
            assert!(libm::fabs(rep.integ_out - p.lim.target) <= 0.15, "{rate}: {}", rep.integ_out);
            assert!(rep.tp_out <= p.lim.ceil + 0.1, "{rate}: {}", rep.tp_out);
            assert!(rep.lim_max > 0.0 && rep.lim_avg > 0.0 && rep.push > 0.0);
            assert_eq!(rep.out_lev.len(), (l.len()).div_ceil(sizes(rate).hop));
        }
    }

    #[test]
    fn lift_raises_the_quiet_bar_and_squeeze_lowers_the_loud_ones() {
        let rate = 48_000.0;
        let (l0, r0) = mix(rate, 4.0, 13);
        let mut p = params(Mode::Push);
        p.lim.on = false;
        p.lift = Lift { on: true, amt: 1.0, thr: -26.0, floor: -60.0 };
        p.sq = Squeeze { on: true, amt: 1.0, thr: -20.0 };
        let (mut l, mut r) = (l0.clone(), r0.clone());
        let rep = render(&mut l, Some(&mut r), rate, &p, false).unwrap();
        let hop = sizes(rate).hop;
        // Frames in the middle of a loud stretch and of a quiet bar (1.4 s to 2 s).
        let (loud, quiet) = (rate as usize / 2 / hop, (17 * rate as usize / 10) / hop);
        let lev = &rep.lev_in[1];
        assert!(lev[loud] > -20.0 && lev[quiet] < -26.0, "{} {}", lev[loud], lev[quiet]);
        assert!(rep.out_lev[loud] < lev[loud] - 0.5, "squeeze: {} → {}", lev[loud], rep.out_lev[loud]);
        assert!(rep.out_lev[quiet] > lev[quiet] + 0.5, "lift: {} → {}", lev[quiet], rep.out_lev[quiet]);
    }
}
