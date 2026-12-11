//! The browser's own maths, for the ports that must make an artifact's samples bit for bit: the
//! functions of V8's `base::ieee754` (V8 12.4, `src/base/ieee754.cc`, the fdlibm code Chrome and
//! Node run on every platform) where Rust's `libm` gives another last bit. Checked against
//! V8's results on 1.4 million inputs before they were written down here (the cases in the tests
//! below are kept from that check):
//! - `log` and `log10`: V8's are fdlibm's `e_log.c` and `e_log10.c`; `libm`'s `log` is a later
//!   rewrite, so a `log10` built on it differs in about one input in fifty.
//! - `pow`: V8's is fdlibm's `e_pow.c` with one bracket moved in its last step
//!   (`r = z·t1 / ((t1 − 2) − (w + z·w))`), so it differs from fdlibm's (and `libm`'s) in about
//!   one input in fifty; it is kept as V8 has it.
//! - `tanh`: V8's is fdlibm's `s_tanh.c` on `expm1` (`libm`'s `expm1` is the same code);
//!   `libm`'s `tanh` is another algorithm.
//! - `exp`: `libm`'s is fdlibm's `e_exp.c`, as V8's, and agreed on every input.
//! - `round`: JavaScript's `Math.round`, halves up.

/// The high word of a double, as fdlibm's `GET_HIGH_WORD`.
#[inline]
fn hi(x: f64) -> i32 {
    (x.to_bits() >> 32) as u32 as i32
}

/// The low word of a double.
#[inline]
fn lo(x: f64) -> u32 {
    x.to_bits() as u32
}

/// `x` with its high word replaced.
#[inline]
fn with_hi(x: f64, h: i32) -> f64 {
    f64::from_bits(((h as u32 as u64) << 32) | (x.to_bits() & 0xffff_ffff))
}

/// `x` with its low word replaced.
#[inline]
fn with_lo(x: f64, l: u32) -> f64 {
    f64::from_bits((x.to_bits() & 0xffff_ffff_0000_0000) | l as u64)
}

/// JavaScript's `Math.round`: the nearest whole number, halves toward +∞ (exact for every
/// finite double, where `floor(x + 0.5)` can be one off just under a half).
pub fn round(x: f64) -> f64 {
    let r = libm::floor(x);
    if x - r >= 0.5 {
        r + 1.0
    } else {
        r
    }
}

/// V8's `Math.exp` (fdlibm's `e_exp.c`, which `libm` ports unchanged).
#[inline]
pub fn exp(x: f64) -> f64 {
    libm::exp(x)
}

/// V8's `Math.log` (fdlibm's `e_log.c`).
pub fn log(x: f64) -> f64 {
    let ln2_hi = 6.93147180369123816490e-01;
    let ln2_lo = 1.90821492927058770002e-10;
    let two54 = 1.80143985094819840000e+16;
    let lg1 = 6.666666666666735130e-01;
    let lg2 = 3.999999999940941908e-01;
    let lg3 = 2.857142874366239149e-01;
    let lg4 = 2.222219843214978396e-01;
    let lg5 = 1.818357216161805012e-01;
    let lg6 = 1.531383769920937332e-01;
    let lg7 = 1.479819860511658591e-01;
    let mut x = x;
    let mut hx = hi(x);
    let lx = lo(x);
    let mut k: i32 = 0;
    if hx < 0x0010_0000 {
        if ((hx & 0x7fff_ffff) as u32 | lx) == 0 {
            return f64::NEG_INFINITY;
        }
        if hx < 0 {
            return f64::NAN;
        }
        k -= 54;
        x *= two54;
        hx = hi(x);
    }
    if hx >= 0x7ff0_0000 {
        return x + x;
    }
    k += (hx >> 20) - 1023;
    hx &= 0x000f_ffff;
    let i = (hx + 0x95f64) & 0x10_0000;
    x = with_hi(x, hx | (i ^ 0x3ff0_0000));
    k += i >> 20;
    let f = x - 1.0;
    if (0x000f_ffff & (2 + hx)) < 3 {
        if f == 0.0 {
            if k == 0 {
                return 0.0;
            }
            let dk = k as f64;
            return dk * ln2_hi + dk * ln2_lo;
        }
        let r = f * f * (0.5 - 0.333_333_333_333_333_33 * f);
        if k == 0 {
            return f - r;
        }
        let dk = k as f64;
        return dk * ln2_hi - ((r - dk * ln2_lo) - f);
    }
    let s = f / (2.0 + f);
    let dk = k as f64;
    let z = s * s;
    let mut i = hx - 0x6147a;
    let w = z * z;
    let j = 0x6b851 - hx;
    let t1 = w * (lg2 + w * (lg4 + w * lg6));
    let t2 = z * (lg1 + w * (lg3 + w * (lg5 + w * lg7)));
    i |= j;
    let r = t2 + t1;
    if i > 0 {
        let hfsq = 0.5 * f * f;
        if k == 0 {
            return f - (hfsq - s * (hfsq + r));
        }
        return dk * ln2_hi - ((hfsq - (s * (hfsq + r) + dk * ln2_lo)) - f);
    }
    if k == 0 {
        return f - s * (f - r);
    }
    dk * ln2_hi - ((s * (f - r) - dk * ln2_lo) - f)
}

/// V8's `Math.log10` (fdlibm's `e_log10.c` on its `log`).
pub fn log10(x: f64) -> f64 {
    let two54 = f64::from_bits(0x4350_0000_0000_0000);
    let ivln10 = f64::from_bits(0x3FDB_CB7B_1526_E50E);
    let log10_2hi = f64::from_bits(0x3FD3_4413_509F_6000);
    let log10_2lo = f64::from_bits(0x3D59_FEF3_11F1_2B36);
    let mut x = x;
    let mut hx = hi(x);
    let lx = lo(x);
    let mut k: i32 = 0;
    if hx < 0x0010_0000 {
        if ((hx & 0x7fff_ffff) as u32 | lx) == 0 {
            return f64::NEG_INFINITY;
        }
        if hx < 0 {
            return f64::NAN;
        }
        k -= 54;
        x *= two54;
        hx = hi(x);
    }
    if hx >= 0x7ff0_0000 {
        return x + x;
    }
    if hx == 0x3ff0_0000 && lo(x) == 0 {
        return 0.0;
    }
    k += (hx >> 20) - 1023;
    let i = ((k as u32) & 0x8000_0000) >> 31;
    hx = (hx & 0x000f_ffff) | ((0x3ff - i as i32) << 20);
    let y = (k + i as i32) as f64;
    x = with_hi(x, hx);
    let z = y * log10_2lo + ivln10 * log(x);
    z + y * log10_2hi
}

/// V8's `Math.tanh` (fdlibm's `s_tanh.c`).
pub fn tanh(x: f64) -> f64 {
    let (one, two, huge, tiny) = (1.0f64, 2.0f64, 1.0e300f64, 1.0e-300f64);
    let jx = hi(x);
    let ix = jx & 0x7fff_ffff;
    if ix >= 0x7ff0_0000 {
        return if jx >= 0 { one / x + one } else { one / x - one };
    }
    let z = if ix < 0x4036_0000 {
        if ix < 0x3E30_0000 && huge + x > one {
            return x;
        }
        if ix >= 0x3FF0_0000 {
            let t = libm::expm1(two * libm::fabs(x));
            one - two / (t + two)
        } else {
            let t = libm::expm1(-two * libm::fabs(x));
            -t / (t + two)
        }
    } else {
        one - tiny
    };
    if jx >= 0 {
        z
    } else {
        -z
    }
}

/// V8's `Math.pow` (its `base::ieee754::pow`: fdlibm's `e_pow.c` as V8 has it).
pub fn pow(x: f64, y: f64) -> f64 {
    let bp = [1.0, 1.5];
    let dp_h = [0.0, 5.84962487220764160156e-01];
    let dp_l = [0.0, 1.35003920212974897128e-08];
    let (zero, one, two) = (0.0f64, 1.0f64, 2.0f64);
    let two53 = 9007199254740992.0;
    let (huge, tiny) = (1.0e300f64, 1.0e-300f64);
    let l1 = 5.99999999999994648725e-01;
    let l2 = 4.28571428578550184252e-01;
    let l3 = 3.33333329818377432918e-01;
    let l4 = 2.72728123808534006489e-01;
    let l5 = 2.30660745775561754067e-01;
    let l6 = 2.06975017800338417784e-01;
    let p1 = 1.66666666666666019037e-01;
    let p2 = -2.77777777770155933842e-03;
    let p3 = 6.61375632143793436117e-05;
    let p4 = -1.65339022054652515390e-06;
    let p5 = 4.13813679705723846039e-08;
    let lg2 = 6.93147180559945286227e-01;
    let lg2_h = 6.93147182464599609375e-01;
    let lg2_l = -1.90465429995776804525e-09;
    let ovt = 8.0085662595372944372e-17;
    let cp = 9.61796693925975554329e-01;
    let cp_h = 9.61796700954437255859e-01;
    let cp_l = -7.02846165095275826516e-09;
    let ivln2 = 1.44269504088896338700e+00;
    let ivln2_h = 1.44269502162933349609e+00;
    let ivln2_l = 1.92596299112661746887e-08;

    let (hx, lx, hy, ly) = (hi(x), lo(x), hi(y), lo(y));
    let mut ix = hx & 0x7fff_ffff;
    let iy = hy & 0x7fff_ffff;
    if (iy as u32 | ly) == 0 {
        return one;
    }
    if ix > 0x7ff0_0000 || (ix == 0x7ff0_0000 && lx != 0) || iy > 0x7ff0_0000 || (iy == 0x7ff0_0000 && ly != 0) {
        return x + y;
    }
    // Whether y is an odd (1) or even (2) whole number, when x < 0.
    let mut yisint = 0;
    if hx < 0 {
        if iy >= 0x4340_0000 {
            yisint = 2;
        } else if iy >= 0x3ff0_0000 {
            let k = (iy >> 20) - 0x3ff;
            if k > 20 {
                let j = ly >> (52 - k);
                if (j << (52 - k)) == ly {
                    yisint = 2 - (j & 1) as i32;
                }
            } else if ly == 0 {
                let j = iy >> (20 - k);
                if (j << (20 - k)) == iy {
                    yisint = 2 - (j & 1);
                }
            }
        }
    }
    if ly == 0 {
        if iy == 0x7ff0_0000 {
            if ((ix - 0x3ff0_0000) as u32 | lx) == 0 {
                return y - y;
            }
            if ix >= 0x3ff0_0000 {
                return if hy >= 0 { y } else { zero };
            }
            return if hy < 0 { -y } else { zero };
        }
        if iy == 0x3ff0_0000 {
            return if hy < 0 { one / x } else { x };
        }
        if hy == 0x4000_0000 {
            return x * x;
        }
        if hy == 0x3fe0_0000 && hx >= 0 {
            return libm::sqrt(x);
        }
    }
    let mut ax = libm::fabs(x);
    if lx == 0 && (ix == 0x7ff0_0000 || ix == 0 || ix == 0x3ff0_0000) {
        let mut z = ax;
        if hy < 0 {
            z = one / z;
        }
        if hx < 0 {
            if ((ix - 0x3ff0_0000) | yisint) == 0 {
                z = f64::NAN;
            } else if yisint == 1 {
                z = -z;
            }
        }
        return z;
    }
    let mut n: i32 = (hx >> 31) + 1;
    if (n | yisint) == 0 {
        return f64::NAN;
    }
    let s = if (n | (yisint - 1)) == 0 { -one } else { one };
    let (t1, t2);
    if iy > 0x41e0_0000 {
        if iy > 0x43f0_0000 {
            if ix <= 0x3fef_ffff {
                return if hy < 0 { huge * huge } else { tiny * tiny };
            }
            if ix >= 0x3ff0_0000 {
                return if hy > 0 { huge * huge } else { tiny * tiny };
            }
        }
        if ix < 0x3fef_ffff {
            return if hy < 0 { s * huge * huge } else { s * tiny * tiny };
        }
        if ix > 0x3ff0_0000 {
            return if hy > 0 { s * huge * huge } else { s * tiny * tiny };
        }
        let t = ax - one;
        let w = (t * t) * (0.5 - t * (0.333_333_333_333_333_33 - t * 0.25));
        let u = ivln2_h * t;
        let v = t * ivln2_l - w * ivln2;
        t1 = with_lo(u + v, 0);
        t2 = v - (t1 - u);
    } else {
        n = 0;
        if ix < 0x0010_0000 {
            ax *= two53;
            n -= 53;
            ix = hi(ax);
        }
        n += (ix >> 20) - 0x3ff;
        let j = ix & 0x000f_ffff;
        ix = j | 0x3ff0_0000;
        let k: usize = if j <= 0x3988E {
            0
        } else if j < 0xBB67A {
            1
        } else {
            n += 1;
            ix -= 0x0010_0000;
            0
        };
        ax = with_hi(ax, ix);
        let u = ax - bp[k];
        let v = one / (ax + bp[k]);
        let ss = u * v;
        let s_h = with_lo(ss, 0);
        let t_h = with_hi(zero, ((ix >> 1) | 0x2000_0000) + 0x0008_0000 + ((k as i32) << 18));
        let t_l = ax - (t_h - bp[k]);
        let s_l = v * ((u - s_h * t_h) - s_h * t_l);
        let mut s2 = ss * ss;
        let mut r = s2 * s2 * (l1 + s2 * (l2 + s2 * (l3 + s2 * (l4 + s2 * (l5 + s2 * l6)))));
        r += s_l * (s_h + ss);
        s2 = s_h * s_h;
        let t_h = with_lo(3.0 + s2 + r, 0);
        let t_l = r - ((t_h - 3.0) - s2);
        let u = s_h * t_h;
        let v = s_l * t_h + t_l * ss;
        let p_h = with_lo(u + v, 0);
        let p_l = v - (p_h - u);
        let z_h = cp_h * p_h;
        let z_l = cp_l * p_h + p_l * cp + dp_l[k];
        let t = n as f64;
        t1 = with_lo(((z_h + z_l) + dp_h[k]) + t, 0);
        t2 = z_l - (((t1 - t) - dp_h[k]) - z_h);
    }
    // (y1 + y2)·(t1 + t2), with y1 the high part of y.
    let y1 = with_lo(y, 0);
    let p_l = (y - y1) * t1 + y * t2;
    let mut p_h = y1 * t1;
    let mut z = p_l + p_h;
    let j = hi(z);
    let i = lo(z);
    if j >= 0x4090_0000 {
        if ((j - 0x4090_0000) as u32 | i) != 0 || p_l + ovt > z - p_h {
            return s * huge * huge;
        }
    } else if (j & 0x7fff_ffff) >= 0x4090_cc00 && (((j as u32).wrapping_sub(0xc090_cc00) | i) != 0 || p_l <= z - p_h) {
        return s * tiny * tiny;
    }
    // 2^(p_h + p_l).
    let i = j & 0x7fff_ffff;
    let mut k = (i >> 20) - 0x3ff;
    let mut n = 0i32;
    if i > 0x3fe0_0000 {
        n = j + (0x0010_0000 >> (k + 1));
        k = ((n & 0x7fff_ffff) >> 20) - 0x3ff;
        let t = with_hi(zero, n & !(0x000f_ffff >> k));
        n = ((n & 0x000f_ffff) | 0x0010_0000) >> (20 - k);
        if j < 0 {
            n = -n;
        }
        p_h -= t;
    }
    let t = with_lo(p_l + p_h, 0);
    let u = t * lg2_h;
    let v = (p_l - (t - p_h)) * lg2 + t * lg2_l;
    z = u + v;
    let w = v - (z - u);
    let t = z * z;
    let t1 = z - t * (p1 + t * (p2 + t * (p3 + t * (p4 + t * p5))));
    // V8's bracket (fdlibm has z·t1/(t1 − 2) − (w + z·w)).
    let r = (z * t1) / ((t1 - two) - (w + z * w));
    z = one - (r - z);
    let j = hi(z).wrapping_add(((n as u32) << 20) as i32);
    z = if (j >> 20) <= 0 { libm::scalbn(z, n) } else { with_hi(z, j) };
    s * z
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Inputs and V8's results by their bits (Node 22, V8 12.4), from the check this module was
    /// written after: the first of each kind is one where `libm` gives another last bit.
    const POW10: [(u64, u64); 6] = [
        (0x3FFA_5B5A_A800_0000, 0x4046_3228_2BD5_7F55),
        (0x4010_6AD5_A000_0000, 0x40C8_D5B5_1F58_81DA),
        (0x4004_7A95_4000_0000, 0x4076_AF4F_36AA_68C4),
        (0xBFF0_0000_0000_0000, 0x3FB9_9999_9999_999A),
        (0x3FE0_0000_0000_0000, 0x4009_4C58_3ADA_5B53),
        (0xC000_6666_6666_6666, 0x3F82_40B8_C28B_8BB7),
    ];

    #[test]
    fn pow_of_ten_is_v8s_to_the_last_bit() {
        for (x, want) in POW10 {
            let got = pow(10.0, f64::from_bits(x));
            assert_eq!(got.to_bits(), want, "10^{}: {got:e} against {:e}", f64::from_bits(x), f64::from_bits(want));
        }
    }

    #[test]
    fn the_rest_against_recorded_v8_results() {
        // log10 where a log10 on libm's log differs, then tanh where libm's tanh differs.
        assert_eq!(log10(f64::from_bits(0x3FE3_F083_C000_0000)).to_bits(), 0xBFCA_4BB5_C9BD_0ED6);
        assert_eq!(log10(f64::from_bits(0x3FE4_5DA9_0000_0000)).to_bits(), 0xBFC9_1EA1_09E0_AE98);
        assert_eq!(tanh(f64::from_bits(0xBFE9_3516_D100_0000)).to_bits(), 0xBFE5_0723_AF80_E477);
        assert_eq!(tanh(f64::from_bits(0xBFDA_951C_0000_0000)).to_bits(), 0xBFD9_2705_3703_6CE2);
        assert_eq!(exp(-1.0 / (0.1 * 48_000.0)).to_bits(), 0x3FEF_FE4B_238B_1A37);
    }

    #[test]
    fn round_is_javascripts() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(-2.6), -3.0);
        assert_eq!(round(0.499_999_999_999_999_94), 0.0);
        assert_eq!(round(4799.5), 4800.0);
    }
}
