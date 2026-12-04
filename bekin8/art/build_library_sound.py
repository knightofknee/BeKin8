# art/build_library_sound.py
# Synthesises The Library's two sounds (no recordings):
#   library-ignite.m4a   3s   the pull chain rattles, the switch clacks, the lamp hums up
#   library-crackle.m4a  35s  a quiet reading room: soft air, a faint lamp hum, the odd page turning
#   python3 art/build_library_sound.py
import os
import subprocess
import wave

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "sounds")
SR = 48000
rng = np.random.default_rng(7)


def lowpass(x, hz):
    a = np.exp(-2 * np.pi * hz / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i, v in enumerate(x):
        acc = a * acc + (1 - a) * v
        y[i] = acc
    return y


def click(n, freq, decay, noise=0.5):
    t = np.arange(n) / SR
    body = np.sin(2 * np.pi * freq * t) * (1 - noise) + rng.standard_normal(n) * noise
    return body * np.exp(-t / decay)


def put(buf, at, sig, gain=1.0):
    i = int(at * SR)
    j = min(len(buf), i + len(sig))
    buf[i:j] += sig[: j - i] * gain


def write(name, mono, peak):
    mono = mono / np.max(np.abs(mono)) * peak
    st = np.stack([mono, np.roll(mono, 37)], axis=1)  # a touch of width
    pcm = (np.clip(st, -1, 1) * 32767).astype("<i2")
    wav = os.path.join(OUT, name + ".wav")
    with wave.open(wav, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    subprocess.check_call(["afconvert", "-f", "m4af", "-d", "aac", "-b", "128000", wav, os.path.join(OUT, name + ".m4a")])
    os.remove(wav)


def ignite():
    n = SR * 3
    b = np.zeros(n)
    # the chain's beads ticking through the socket
    for k, at in enumerate([0.05, 0.085, 0.115, 0.14, 0.16]):
        put(b, at, click(900, 5200 + 300 * k, 0.0022, 0.35), 0.16)
    # the switch: a hard clack with a low thunk under it
    put(b, 0.21, click(2600, 2300, 0.006, 0.55), 1.0)
    put(b, 0.21, click(5200, 240, 0.02, 0.1), 0.7)
    put(b, 0.26, click(1500, 3400, 0.004, 0.4), 0.3)   # the chain swinging back
    put(b, 0.55, click(700, 5600, 0.002, 0.3), 0.07)
    put(b, 0.80, click(600, 5900, 0.002, 0.3), 0.04)
    # the lamp coming up: a soft hum that settles
    t = np.arange(n) / SR
    env = np.clip((t - 0.22) / 0.35, 0, 1) * np.exp(-np.clip(t - 0.6, 0, None) / 0.9)
    hum = np.sin(2 * np.pi * 120 * t) * 0.6 + np.sin(2 * np.pi * 240 * t) * 0.25 + np.sin(2 * np.pi * 360 * t) * 0.1
    b += hum * env * 0.06
    b[-2400:] *= np.linspace(1, 0, 2400)
    write("library-ignite", b, 0.8)


def room():
    n = SR * 35
    air = lowpass(lowpass(rng.standard_normal(n), 420), 420)
    air = air / np.max(np.abs(air))
    t = np.arange(n) / SR
    b = air * (0.75 + 0.25 * np.sin(2 * np.pi * t / 11.0))
    b += (np.sin(2 * np.pi * 120 * t) * 0.5 + np.sin(2 * np.pi * 240 * t) * 0.2) * 0.05
    # pages turning now and then: a short papery sweep
    for at, g in [(6.3, 0.5), (17.8, 0.35), (27.1, 0.45)]:
        m = int(SR * 0.42)
        tt = np.arange(m) / SR
        paper = rng.standard_normal(m) - lowpass(rng.standard_normal(m), 1800)
        shape = np.sin(np.pi * tt / 0.42) ** 2 * (0.6 + 0.4 * np.sin(2 * np.pi * 9 * tt))
        put(b, at, paper * shape, 0.09 * g)
    # the ends meet, so the loop has no seam
    f = SR
    b[:f] = b[:f] * np.linspace(0, 1, f) + b[-f:] * np.linspace(1, 0, f)
    write("library-crackle", b[:-f][: SR * 34], 0.22)


if __name__ == "__main__":
    ignite()
    room()
    print("ok")
