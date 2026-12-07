"""The sound of a miracle (the Areia Divina spent): a rising shimmer, bell chimes and a soft choir pad.

    python -I tools/som-milagre.py

writes assets/sons/milagre.wav (mono, 22 050 Hz, 16 bits). Made by synthesis, so the system has no third-party audio.
"""
import os
import wave

import numpy as np

RATE = 22050
LENGTH = 4.2
t = np.linspace(0, LENGTH, int(RATE * LENGTH), endpoint=False)
rng = np.random.default_rng(7)
out = np.zeros_like(t)


def env(start, attack, decay):
    """An envelope that rises at `start` and fades exponentially."""
    x = t - start
    e = np.where(x < 0, 0.0, np.where(x < attack, x / attack, np.exp(-(x - attack) / decay)))
    return e


def bell(freq, start, amp, decay=1.1):
    """A bell: inharmonic partials, each fading at its own pace."""
    s = np.zeros_like(t)
    for ratio, a, d in ((1.0, 1.0, 1.0), (2.76, 0.45, 0.6), (5.4, 0.25, 0.35), (8.93, 0.12, 0.2)):
        s += a * np.sin(2 * np.pi * freq * ratio * t) * env(start, 0.004, decay * d)
    return amp * s


# The choir pad: a chord of detuned saws filtered by a slow swell
pad = np.zeros_like(t)
for f in (220.0, 277.18, 329.63, 440.0):
    for detune in (-0.6, 0.0, 0.7):
        pad += np.sin(2 * np.pi * (f + detune) * t + rng.uniform(0, 6.28))
        pad += 0.3 * np.sin(2 * np.pi * 2 * (f + detune) * t)
swell = np.clip(t / 1.2, 0, 1) * np.clip((LENGTH - t) / 1.6, 0, 1)
out += 0.05 * pad * swell

# The rising shimmer: filtered noise whose pitch climbs
noise = rng.normal(0, 1, t.size)
sweep = np.sin(2 * np.pi * np.cumsum(300 + 2400 * np.clip(t / 1.4, 0, 1)) / RATE)
shimmer = noise * sweep
kernel = np.ones(6) / 6
shimmer = np.convolve(shimmer, kernel, mode="same")
out += 0.06 * shimmer * np.clip(t / 1.3, 0, 1) * np.exp(-np.clip(t - 1.3, 0, None) / 0.5)

# The chimes: an arpeggio up, then the big bell
notes = [880.0, 1108.73, 1318.51, 1760.0, 2217.46, 2637.02]
for i, f in enumerate(notes):
    out += bell(f, 0.9 + i * 0.09, 0.16 - i * 0.012, 0.9)
out += bell(659.25, 1.5, 0.35, 1.8)
out += bell(1318.51, 1.52, 0.12, 1.4)

# Sparkles: tiny high pings scattered over the tail
for _ in range(28):
    start = rng.uniform(1.4, 3.6)
    out += bell(rng.uniform(2600, 4200), start, rng.uniform(0.015, 0.04), 0.25)

# A touch of echo, then normalize and fade the very end
delay = int(0.19 * RATE)
wet = np.zeros_like(out)
wet[delay:] = out[:-delay] * 0.35
out = out + wet
out *= np.clip((LENGTH - t) / 0.3, 0, 1)
out = out / np.max(np.abs(out)) * 0.85

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
path = os.path.join(root, "assets", "sons", "milagre.wav")
os.makedirs(os.path.dirname(path), exist_ok=True)
with wave.open(path, "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(RATE)
    w.writeframes((out * 32767).astype("<i2").tobytes())
print(path)
