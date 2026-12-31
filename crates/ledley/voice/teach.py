"""Teaches the two networks behind "Potential AI voice" and writes voice.bin. README.md, beside this file,
tells what they were taught on and how often they are right.

    python teach.py CLIPS NISQA_TTS.TAR MODEL_V8.ONNX voice.bin [--without CORPUS,CORPUS]

CLIPS holds <corpus>/<real or ai>/<singer or system>/*.wav, voices alone. With --without, those corpora are
kept out of the teaching, and what the networks say of singers and systems they never met is printed;
voice.bin is not written then. Needs numpy, scipy, soundfile, torch and onnx.
"""
import argparse, glob, io, os, zlib
from multiprocessing import Pool
import numpy as np, onnx, soundfile as sf, torch, torch.nn.functional as F
from onnx import numpy_helper
from scipy.signal import fftconvolve, resample_poly, sosfilt
from torch import nn

FRAMES, HOP, WINDOW = 400, 160, 321
LOOK = HOP * (FRAMES - 1) + WINDOW


# ---- What the networks are shown: crates/ledley/src/voice.rs, `Ear`. ----

def down(x, rate):
    """To 16 kHz through the engine's own window (crates/ledley/src/resample.rs)."""
    if rate == 16000:
        return x
    g = np.gcd(rate, 16000)
    up, by, cut = 16000 // g, rate // g, min(1, 16000 / rate) * 0.96
    half = int(np.ceil(32 / cut))
    t = np.arange(-half * up, half * up + 1) / up
    u = np.pi * t / half
    return resample_poly(x, up, by, window=cut * np.sinc(t * cut) * (0.42 + 0.5 * np.cos(u) + 0.08 * np.cos(2 * u)) / up)


def bank(size, n):
    step = np.log(6.4) / 27
    m = np.linspace(0, 15 + np.log(8) / step, n + 2)
    h = np.where(m < 15, m * 200 / 3, 1000 * np.exp((m - 15) * step))
    f = np.arange(size // 2 + 1) * 16000 / size
    return np.array([np.clip(np.minimum((f - a) / (b - a), (c - f) / (c - b)), 0, None) * 2 / (c - a) for a, b, c in zip(h, h[1:], h[2:])])


BANKS = bank(4096, 48).T, bank(WINDOW, 120).T
HANN = [0.5 - 0.5 * np.cos(2 * np.pi * np.arange(n) / n) for n in (320, 321)]


def pictures(x):
    """48 bands for NISQA and 120 for DNSMOS, dB, and the power, 100 times a second."""
    f = np.lib.stride_tricks.sliding_window_view(x, WINDOW)[::HOP]
    a = np.abs(np.fft.rfft(f[:, :320] * HANN[0], 4096)) @ BANKS[0]
    b = np.abs(np.fft.rfft(f * HANN[1], WINDOW)) ** 2 @ BANKS[1]
    return (20 * np.log10(a + 1e-12)).astype("f2"), (10 * np.log10(b + 1e-20)).astype("f2"), (f[:, :320] ** 2).mean(1)


def crop(clip, k):
    a, b, e = (v[k:k + FRAMES].astype("f8") for v in clip["seen"])
    a = np.maximum(a - 26 - 10 * np.log10(e[e >= e.max() * 1e-4].mean() + 1e-20), -80)
    return torch.tensor(np.maximum(a, a.max() - 80).T, dtype=torch.float32), torch.tensor((np.maximum(b - b.max(), -80) + 40) / 40, dtype=torch.float32)


# ---- The clips, each plain and through three made-up productions. ----

def shelf(x, rate, freq, db, high):
    a, w, k = 10 ** (db / 40), 2 * np.pi * freq / rate, -1 if high else 1
    c, q = np.cos(w), np.sqrt(2 * a) * np.sin(w)
    b = [a * (a + 1 - k * (a - 1) * c + q), 2 * k * a * (a - 1 - k * (a + 1) * c), a * (a + 1 - k * (a - 1) * c - q)]
    d = [a + 1 + k * (a - 1) * c + q, -2 * k * (a - 1 + k * (a + 1) * c), a + 1 + k * (a - 1) * c - q]
    return sosfilt([np.array(b + d) / d[0]], x)


def produce(y, rate, r):
    """An equalizer, a compressor, a room and an MP3, as a voice in a song has them: no network may take those for the singer."""
    y = y / max(1e-6, np.abs(y).max()) * 0.7
    y = shelf(y, rate, r.uniform(100, 400), r.uniform(-6, 6), False)
    y = shelf(y, rate, r.uniform(2500, 7000), r.uniform(-6, 8), True)
    if r.random() < 0.7:
        n = int(0.02 * rate)
        e = np.sqrt(np.convolve(y ** 2, np.ones(n) / n, "same") + 1e-9)
        y = y * np.minimum(1, (e / (np.quantile(e, 0.9) * 10 ** (-r.uniform(3, 18) / 20))) ** (1 / r.uniform(2, 8) - 1))
    if r.random() < 0.75:
        n = int(r.uniform(0.3, 2.5) * rate)
        h = shelf(r.standard_normal(n) * 10 ** (-3 * np.arange(n) / n), rate, r.uniform(2000, 8000), -r.uniform(3, 18), True)
        wet = np.concatenate([np.zeros(int(r.uniform(0, 0.04) * rate)), fftconvolve(y, h / np.sqrt((h ** 2).sum()))])[:len(y)]
        y = y + 10 ** (-r.uniform(6, 24) / 20) * wet
    if r.random() < 0.5 and rate in (32000, 44100, 48000):
        b = io.BytesIO()
        sf.write(b, y / max(1, np.abs(y).max() / 0.95), rate, format="MP3", bitrate_mode="CONSTANT", compression_level=r.uniform(0.3, 0.8))
        b.seek(0)
        y = sf.read(b)[0]
    return y


def clip(path):
    """The loudest 14 seconds of a file, plain and three times produced."""
    corpus, kind, singer = path.split(os.sep)[-4:-1]
    x, rate = sf.read(path, always_2d=True)
    x, n, out = x.mean(1), 14 * rate, []
    if len(x) > n:
        c = np.concatenate([[0], np.cumsum(x ** 2)])
        at = np.arange(0, len(x) - n, rate // 2)
        at = at[np.argmax(c[at + n] - c[at])]
        x = x[at:at + n]
    for way in range(4):
        y = down(produce(x, rate, np.random.default_rng([zlib.crc32(os.path.basename(path).encode()), way])) if way else x, rate)
        y = np.tile(y, -(-LOOK // len(y)))
        out.append(dict(corpus=corpus, ai=kind == "ai", singer=singer, way=way, path=path, seen=pictures(y / max(1e-9, np.abs(y).max()) * 0.5)))
    return out


def clips(folder):
    with Pool() as p:
        return sum(p.map(clip, sorted(glob.glob(os.path.join(folder, "*", "*", "*", "*.wav")))), [])


def weigh(c):
    """Real and machine count alike; in each, every corpus (less, where it is small) and every singer in it."""
    w = np.zeros(len(c))
    for ai in (False, True):
        for corpus in {k["corpus"] for k in c if k["ai"] == ai}:
            its = [i for i, k in enumerate(c) if k["ai"] == ai and k["corpus"] == corpus]
            singers = {c[i]["singer"] for i in its}
            for s in singers:
                one = [i for i in its if c[i]["singer"] == s]
                w[one] = min(1, len(one) / 4 * len(singers) / 25) / len(singers) / len(one)
        mine = [i for i, k in enumerate(c) if k["ai"] == ai]
        w[mine] /= w[mine].sum()
    return w / w.sum()


# ---- The networks, with what they had learned from speech. ----

class Nisqa(nn.Module):
    """NISQA-TTS (nisqa_tts.tar): as made, but for its judge, which now takes the mean and spread of the memory."""

    def __init__(self, tar):
        super().__init__()
        c = [1, 16, 32, 64, 64, 64, 64]
        self.conv = nn.ModuleList(nn.Conv2d(a, b, 3, padding=1) for a, b in zip(c, c[1:]))
        self.bn = nn.ModuleList(nn.BatchNorm2d(b) for b in c[1:])
        self.fc, self.lstm, self.head, self.drop = nn.Linear(768, 20), nn.LSTM(20, 128, batch_first=True, bidirectional=True), nn.Linear(512, 1), nn.Dropout2d(0.2)
        had, new = torch.load(tar, map_location="cpu", weights_only=True)["model_state_dict"], {}
        for k, v in had.items():
            for i in range(6):
                for name in ("conv", "bn"):
                    if k.startswith(f"cnn.model.{name}{i + 1}."):
                        new[f"{name}.{i}.{k.split('.')[-1]}"] = v
            if k.startswith("cnn.model.fc_out."):
                new["fc." + k.split(".")[-1]] = v
            if ".lstm." in k:
                new["lstm." + k.split(".lstm.")[1]] = v
        assert set(self.load_state_dict(new, strict=False).missing_keys) == {"head.weight", "head.bias"}

    def felt(self, x):
        x = x.unfold(2, 15, 4).permute(0, 2, 1, 3)
        n, t = x.shape[:2]
        x, see = x.reshape(-1, 1, 48, 15), lambda i, x: F.relu(self.bn[i](self.conv[i](x)))
        x = F.max_pool2d(see(1, F.max_pool2d(see(0, x), 2, 2, (0, 1))), 2)
        x = F.max_pool2d(see(3, self.drop(see(2, self.drop(x)))), 2)
        x = see(5, self.drop(see(4, self.drop(x))))
        x = self.lstm(self.fc(x.reshape(-1, 768)).reshape(n, t, 20))[0]
        return torch.cat([x.mean(1), x.std(1, unbiased=False)], 1)

    def forward(self, x):
        return self.head(self.felt(x))[:, 0]

    def train(self, on=True):
        super().train(on)
        self.bn.eval()
        return self


class Dnsmos(nn.Module):
    """DNSMOS P.808 (model_v8.onnx), its last layer new."""

    def __init__(self, path):
        super().__init__()
        c = [1, 32, 32, 32, 32, 64]
        self.conv = nn.ModuleList(nn.Conv2d(a, b, 3, padding=1) for a, b in zip(c, c[1:]))
        self.fc, self.drop = nn.ModuleList([nn.Linear(64, 64), nn.Linear(64, 64), nn.Linear(64, 1)]), nn.Dropout(0.2)
        w = {i.name: torch.tensor(numpy_helper.to_array(i).copy()) for i in onnx.load(path).graph.initializer}
        with torch.no_grad():
            for i, l in enumerate(self.conv):
                l.weight.copy_(w[f"conv2d_{i + 5}/kernel:0"])
                l.bias.copy_(w[f"conv2d_{i + 5}/bias:0"])
            for i, l in enumerate(self.fc[:2]):
                l.weight.copy_(w[f"mos_estimator_small_1/dense_{i + 3}/MatMul/ReadVariableOp/resource:0"].T)
                l.bias.copy_(w[f"mos_estimator_small_1/dense_{i + 3}/BiasAdd/ReadVariableOp/resource:0"])
            nn.init.normal_(self.fc[2].weight, 0, 0.01)
            nn.init.zeros_(self.fc[2].bias)

    def forward(self, x):
        x, see = x[:, None], lambda i, x: F.relu(self.conv[i](x))
        x = F.max_pool2d(see(1, F.max_pool2d(see(0, x), 2)), 2)
        x = see(4, F.max_pool2d(see(3, see(2, x)), 2)).amax((2, 3))
        for l in self.fc[:2]:
            x = self.drop(F.relu(l(x)))
        return self.fc[2](x)[:, 0]


# ---- Teaching. ----

def begin(net, c, w):
    """NISQA's memory of speech hears much of it already: a logistic regression on that is the first judge."""
    net.eval()
    with torch.no_grad():
        x = np.concatenate([net.felt(torch.stack([crop(k, (len(k["seen"][2]) - FRAMES) // 2)[0] for k in c[i:i + 16]])).numpy() for i in range(0, len(c), 16)]).astype("f8")
    y, w, mean, spread = np.array([k["ai"] for k in c], "f8"), w * 200, x.mean(0), x.std(0) + 1e-3
    x, v, r = np.c_[(x - mean) / spread, np.ones(len(x))], np.zeros(513), np.diag([3.0] * 512 + [1e-9])
    for _ in range(20):
        p = 1 / (1 + np.exp(-np.clip(x @ v, -30, 30)))
        v -= np.linalg.solve((x * (w * p * (1 - p))[:, None]).T @ x + r, x.T @ (w * (p - y)) + r @ v)
    with torch.no_grad():
        net.head.weight.copy_(torch.tensor(v[None, :-1] / spread))
        net.head.bias.fill_(v[-1] - (v[:-1] * mean / spread).sum())


def teach(net, c, w, steps, pace, seed=1):
    """`pace`: the highest learning rates, of what it had learned and of its new judge."""
    r = np.random.default_rng(seed)
    torch.manual_seed(seed)
    bands = isinstance(net, Nisqa)
    if bands:
        begin(net, c, w)
    new = [*(net.head if bands else net.fc[2]).parameters()]
    opt = torch.optim.AdamW([dict(params=[p for p in net.parameters() if all(p is not q for q in new)]), dict(params=new)], weight_decay=0.01)
    pace = torch.optim.lr_scheduler.OneCycleLR(opt, pace, total_steps=steps, pct_start=0.12)
    for s in range(steps):
        net.train()
        some = [c[i] for i in r.choice(len(c), 16, p=w)]
        x = torch.stack([crop(k, r.integers(0, len(k["seen"][2]) - FRAMES + 1))[0 if bands else 1] for k in some])
        for v in x if bands else x.transpose(1, 2):
            # A stretch of pitch and one of time are left out, so that no single trait decides.
            f, t = int(r.integers(0, len(v) * 0.9)), r.integers(0, FRAMES - 60)
            v[f:f + int(r.integers(0, len(v) // 8))] = v.mean()
            v[:, t:t + r.integers(0, 60)] = v.mean()
        loss = F.binary_cross_entropy_with_logits(net(x), torch.tensor([0.95 if k["ai"] else 0.05 for k in some]))
        opt.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        opt.step()
        pace.step()
        if s % 100 == 99:
            print(type(net).__name__, s + 1, f"{loss.item():.3f}", flush=True)
    return net.eval()


def both(nisqa, dnsmos, c):
    w = weigh(c)
    return teach(Nisqa(nisqa), c, w, 600, [8e-4, 2.5e-3]), teach(Dnsmos(dnsmos), c, w, 1200, [1.5e-3, 3e-3])


def judge(nets, k):
    """What the app would say, nearly: the mean of up to four looks."""
    n = len(k["seen"][2])
    a, b = map(torch.stack, zip(*(crop(k, int(s)) for s in np.linspace(0, n - FRAMES, max(1, min(4, n // FRAMES))))))
    with torch.no_grad():
        return float(nets[0](a).mean()), float(nets[1](b).mean())


# ---- As the engine reads them: 16-bit floats, batch norm folded in (`Nets::read`). ----

def pack(nets, path):
    n, d = ({k: v.detach().numpy().astype("f8") for k, v in m.state_dict().items()} for m in nets)
    out = []
    conv = lambda w, b: out.extend([w.reshape(-1, 16, *w.shape[1:]).transpose(0, 3, 4, 2, 1), b])
    dense = lambda w, b: out.extend([w.T, b])
    for i in range(6):
        g = n[f"bn.{i}.weight"] / np.sqrt(n[f"bn.{i}.running_var"] + 1e-5)
        conv(n[f"conv.{i}.weight"] * g[:, None, None, None], (n[f"conv.{i}.bias"] - n[f"bn.{i}.running_mean"]) * g + n[f"bn.{i}.bias"])
    for i in range(5):
        conv(d[f"conv.{i}.weight"], d[f"conv.{i}.bias"])
    dense(n["fc.weight"].reshape(20, 64, 6, 2).transpose(0, 2, 3, 1).reshape(20, 768), n["fc.bias"])
    for s in ("", "_reverse"):
        dense(np.concatenate([n["lstm.weight_ih_l0" + s], n["lstm.weight_hh_l0" + s]], 1), n["lstm.bias_ih_l0" + s] + n["lstm.bias_hh_l0" + s])
    dense(n["head.weight"], n["head.bias"])
    for i in range(3):
        dense(d[f"fc.{i}.weight"], d[f"fc.{i}.bias"])
    np.concatenate([v.ravel() for v in out]).astype("<f2").tofile(path)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for a in ("clips", "nisqa", "dnsmos", "out"):
        p.add_argument(a)
    p.add_argument("--without", default="")
    o = p.parse_args()
    every, away = clips(o.clips), set(filter(None, o.without.split(",")))
    nets = both(o.nisqa, o.dnsmos, [k for k in every if k["corpus"] not in away])
    for k in every:
        if k["corpus"] in away:
            print(k["corpus"], "ai" if k["ai"] else "real", k["singer"], k["way"], os.path.basename(k["path"]), "%.2f %.2f" % judge(nets, k), sep="\t")
    if not away:
        pack(nets, o.out)
