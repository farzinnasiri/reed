# /// script
# dependencies = ["numpy"]
# ///
"""Makes Reed's sounds: one soft mallet instrument, every cue in D major pentatonic.

    uv run scripts/build-sounds.py            # writes assets/sounds
    uv run scripts/build-sounds.py /tmp/out   # somewhere else, to listen first

Change a cue by changing its notes below. Each file is brought to the loudness named beside it, so
the app plays everything at full volume and the levels live here. Needs ffmpeg.
"""

import re
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

RATE = 44100
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent.parent / "assets/sounds"

A4, D5, E5, FS5, A5, B5, D6, FS6, A6 = 440.0, 587.33, 659.26, 739.99, 880.0, 987.77, 1174.66, 1479.98, 1760.0


def strike(pitch, *, ring, bright):
    """One note: a struck bar. `ring` is how long it sounds in seconds, `bright` how hard it was hit."""
    t = np.arange(int(RATE * ring * 2.5)) / RATE
    out = np.zeros_like(t)
    # A bar's overtones sit near 4 and 9.5 times its pitch and die long before it does.
    for ratio, level, length in ((1, 1.0, 1.0), (2, 0.10, 0.6), (3.98, 0.22 * bright, 0.28), (9.4, 0.07 * bright, 0.08)):
        frequency = pitch * ratio
        if frequency > 14000:
            continue
        # Two strings a hair apart, for warmth.
        for cents in (-1.2, 1.2):
            out += 0.5 * level * np.sin(2 * np.pi * frequency * 2 ** (cents / 1200) * t) * np.exp(-t * 4.6 / (ring * length))
    # The mallet touching the bar.
    tap = np.random.default_rng(7).standard_normal(len(t)) * np.exp(-t / 0.004)
    out += 0.05 * bright * np.convolve(tap, np.hanning(9) / np.hanning(9).sum(), "same")
    attack = int(RATE * 0.003)
    out[:attack] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(attack) / attack)
    return out


def play(notes, length, *, ring=0.8, bright=1.0):
    """`notes` are (seconds in, pitch, level)."""
    dry = np.zeros(int(RATE * length))
    for at, pitch, level in notes:
        # Higher bars ring for less time.
        note = level * strike(pitch, ring=ring * (880 / pitch) ** 0.35, bright=bright)
        start = int(RATE * at)
        end = min(len(dry), start + len(note))
        dry[start:end] += note[: end - start]
    return finish(dry + 0.16 * room(dry))


def room(dry):
    """A small, warm room behind the notes."""
    t = np.arange(int(RATE * 0.7)) / RATE
    tail = np.random.default_rng(11).standard_normal(len(t)) * np.exp(-t * 7)
    tail = np.convolve(tail, np.hanning(15) / np.hanning(15).sum(), "same")
    tail -= np.convolve(tail, np.ones(220) / 220, "same")
    tail[: int(RATE * 0.012)] = 0
    size = len(dry) + len(tail)
    wet = np.fft.irfft(np.fft.rfft(dry, size) * np.fft.rfft(tail, size), size)[: len(dry)]
    return wet * (np.sqrt(np.mean(dry**2)) / max(np.sqrt(np.mean(wet**2)), 1e-9))


def finish(sound):
    fade = int(RATE * min(0.35, len(sound) / RATE / 3))
    sound[-fade:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(fade) / fade)
    return sound / np.abs(sound).max()


def loudness(path):
    report = subprocess.run(["ffmpeg", "-i", path, "-af", "apad=pad_dur=0.5,ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", report)[-1])


def write_wav(path, sound):
    with wave.open(str(path), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes((np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes())


def save(name, lufs, sound):
    """Writes `sound` at `lufs`, rounding off peaks that would clip."""
    raw = OUT / f".{Path(name).stem}.wav"
    gain = 1.0
    for _ in range(6):
        level = np.tanh(sound * gain * 0.9) * 0.89  # -1 dBFS at most
        write_wav(raw, level)
        gain *= 10 ** ((lufs - loudness(raw)) / 20)
    if name.endswith(".wav"):
        raw.rename(OUT / name)
    else:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", raw, "-c:a", "libmp3lame", "-b:a", "128k", OUT / name], check=True)
        raw.unlink()
    print(f"{name:26} {len(sound) / RATE:.1f}s {loudness(OUT / name):6.1f} LUFS  peak {20 * np.log10(np.abs(level).max()):.1f} dBFS")


def call(at, level=1.0):
    """The end of a rest: two quick pairs, like a kitchen timer with manners."""
    return [(at + start, pitch, level) for start, pitch in ((0, A5), (0.13, D6), (0.44, A5), (0.57, D6))]


OUT.mkdir(parents=True, exist_ok=True)
save("reed_reply.mp3", -27, play([(0, E5, 0.7), (0.12, B5, 0.8)], 1.1, ring=0.6, bright=0.35))
save("saved.mp3", -26, play([(0, A5, 0.5), (0.07, D6, 0.9)], 0.6, ring=0.35, bright=0.6))
save("workout_start.mp3", -20, play([(0, D5, 0.8), (0.11, A5, 0.9), (0.22, D6, 1)], 1.3, ring=0.8, bright=0.9))
save("workout_complete.mp3", -19, play(
    [(0, D5, 0.8), (0.1, FS5, 0.8), (0.2, A5, 0.9), (0.3, D6, 1), (0.5, A5, 0.6), (0.5, D6, 0.7), (0.5, FS6, 0.7)], 2.2, ring=1.1, bright=0.9))
save("onboarding_complete.mp3", -20, play(
    [(0, A4, 0.8), (0.14, D5, 0.8), (0.28, E5, 0.85), (0.42, A5, 0.9), (0.64, D6, 0.7), (0.64, FS6, 0.6), (0.64, A6, 0.4)], 2.8, ring=1.3, bright=0.8))
save("rest_complete.wav", -16, play(call(0) + [(0.88, FS6, 0.8)], 2.0, ring=0.75, bright=1.5))
# On a locked phone the same call comes three times, each a little louder.
save("rest_alarm.wav", -15, play(call(0, 0.7) + call(1.25, 0.85) + call(2.5) + [(3.38, FS6, 0.8)], 4.6, ring=0.75, bright=1.5))
