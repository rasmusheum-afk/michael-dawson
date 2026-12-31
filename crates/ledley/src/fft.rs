//! A radix-2 FFT with its twiddles worked out once.
use core::f64::consts::PI;

pub struct Fft {
    pub n: usize,
    cos: Vec<f64>,
    sin: Vec<f64>,
}

impl Fft {
    /// `n` is a power of two.
    pub fn new(n: usize) -> Fft {
        let n = n.next_power_of_two().max(2);
        let a = |i: usize| 2.0 * PI * i as f64 / n as f64;
        Fft { n, cos: (0..n / 2).map(|i| libm::cos(a(i))).collect(), sin: (0..n / 2).map(|i| -libm::sin(a(i))).collect() }
    }

    /// Forward, in place. `re` and `im` hold `n` values.
    pub fn run(&self, re: &mut [f64], im: &mut [f64]) {
        let n = self.n;
        let (re, im) = (&mut re[..n], &mut im[..n]);
        let mut j = 0;
        for i in 1..n {
            let mut bit = n >> 1;
            while j & bit != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j |= bit;
            if i < j {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let mut len = 2;
        while len <= n {
            let half = len / 2;
            let step = n / len;
            for (r, m) in re.chunks_exact_mut(len).zip(im.chunks_exact_mut(len)) {
                let (ra, rb) = r.split_at_mut(half);
                let (ia, ib) = m.split_at_mut(half);
                for k in 0..half {
                    let (c, s) = (self.cos[k * step], self.sin[k * step]);
                    let (x, y) = (rb[k] * c - ib[k] * s, rb[k] * s + ib[k] * c);
                    rb[k] = ra[k] - x;
                    ib[k] = ia[k] - y;
                    ra[k] += x;
                    ia[k] += y;
                }
            }
            len *= 2;
        }
    }
}

/// Reads windows of a signal as power spectra.
pub struct Spectra {
    fft: Fft,
    win: Vec<f64>,
    re: Vec<f64>,
    im: Vec<f64>,
    pub power: Vec<f64>,
}

impl Spectra {
    /// A Hann window of `len` samples, padded with zeros to a power of two.
    pub fn new(len: usize) -> Spectra {
        Spectra::padded(len, 1)
    }
    /// The same with `more` times as many bins.
    pub fn padded(len: usize, more: usize) -> Spectra {
        Spectra::through(len, more, |a| 0.5 - 0.5 * libm::cos(a))
    }
    /// Through Blackman and Harris's window, in which a tone spreads twice as wide at its foot and
    /// beyond that lies 92 dB under its peak: for what is between loud tones.
    pub fn deep(len: usize) -> Spectra {
        Spectra::through(len, 1, |a| 0.35875 - 0.48829 * libm::cos(a) + 0.14128 * libm::cos(2.0 * a) - 0.01168 * libm::cos(3.0 * a))
    }
    fn through(len: usize, more: usize, shape: impl Fn(f64) -> f64) -> Spectra {
        let fft = Fft::new(len.next_power_of_two() * more);
        let n = fft.n;
        let win: Vec<f64> = (0..len).map(|i| shape(2.0 * PI * (i as f64 + 0.5) / len as f64)).collect();
        let sum: f64 = win.iter().sum();
        Spectra { win: win.iter().map(|w| 2.0 * w / sum).collect(), re: vec![0.0; n], im: vec![0.0; n], power: vec![0.0; n / 2 + 1], fft }
    }
    pub fn size(&self) -> usize {
        self.fft.n
    }
    /// The power of each bin with the window's middle on sample `centre`; a full-scale sine reads 1.
    pub fn at(&mut self, x: &[f32], centre: i64) -> &[f64] {
        let from = centre - self.win.len() as i64 / 2;
        self.im.fill(0.0);
        self.re.fill(0.0);
        for (i, w) in self.win.iter().enumerate() {
            let j = from + i as i64;
            if j >= 0 && (j as usize) < x.len() {
                self.re[i] = x[j as usize] as f64 * w;
            }
        }
        self.fft.run(&mut self.re, &mut self.im);
        for (k, p) in self.power.iter_mut().enumerate() {
            *p = self.re[k] * self.re[k] + self.im[k] * self.im[k];
        }
        &self.power
    }
}
