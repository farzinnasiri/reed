# /// script
# dependencies = ["numpy"]
# ///
"""Makes Reed's sounds: one low, soft mallet instrument, every cue in D major pentatonic.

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

D4, E4, FS4, A4, B4, D5 = 293.66, 329.63, 369.99, 440.0, 493.88, 587.33


def strike(pitch, *, ring, body):
    """One note: a padded mallet on a wooden bar. `ring` is how long it sounds in seconds, `body` how much it carries on a small speaker."""
    t = np.arange(int(RATE * ring * 2.5)) / RATE
    out = np.zeros_like(t)
    # Nothing here is above 1.8 kHz: a phone speaker turns anything higher into a sting. The
    # octave is what carries a low note on a speaker too small to play it.
    for ratio, level, length in ((1, 1.0, 1.0), (2, 0.30 * body, 0.7), (3, 0.10 * body, 0.35), (4, 0.05 * body, 0.2)):
        # Two strings a hair apart, for warmth.
        for cents in (-1.5, 1.5):
            out += 0.5 * level * np.sin(2 * np.pi * pitch * ratio * 2 ** (cents / 1200) * t) * np.exp(-t * 4.6 / (ring * length))
    attack = int(RATE * 0.008)
    out[:attack] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(attack) / attack)
    return out


def play(notes, length, *, ring=0.8, body=1.0):
    """`notes` are (seconds in, pitch, level)."""
    dry = np.zeros(int(RATE * length))
    for at, pitch, level in notes:
        # Higher bars ring for less time.
        note = level * strike(pitch, ring=ring * (294 / pitch) ** 0.35, body=body)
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
    # The last of any edge comes off here.
    spectrum = np.fft.rfft(sound)
    frequency = np.fft.rfftfreq(len(sound), 1 / RATE)
    sound = np.fft.irfft(spectrum / np.sqrt(1 + (frequency / 1800) ** 6), len(sound))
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
    """The end of a rest: two low, unhurried pairs, rising."""
    return [(at + start, pitch, level) for start, pitch in ((0, D4), (0.17, A4), (0.56, D4), (0.73, A4))]


OUT.mkdir(parents=True, exist_ok=True)
save("reed_reply.mp3", -27, play([(0, FS4, 0.8), (0.13, A4, 0.8)], 1.0, ring=0.5))
save("saved.mp3", -27, play([(0, D4, 0.6), (0.08, A4, 0.8)], 0.6, ring=0.3))
save("workout_start.mp3", -21, play([(0, D4, 0.9), (0.13, A4, 0.9), (0.26, D5, 0.7)], 1.4, ring=0.8))
save("workout_complete.mp3", -20, play(
    [(0, D4, 0.9), (0.12, FS4, 0.8), (0.24, A4, 0.8), (0.36, D5, 0.6), (0.64, D4, 0.8), (0.64, FS4, 0.6), (0.64, A4, 0.6)], 2.3, ring=1.1))
save("onboarding_complete.mp3", -21, play(
    [(0, D4, 0.9), (0.16, E4, 0.8), (0.32, A4, 0.8), (0.48, B4, 0.6), (0.78, D4, 0.8), (0.78, FS4, 0.6), (0.78, A4, 0.6)], 2.9, ring=1.3))
save("rest_complete.wav", -17, play(call(0), 1.9, ring=0.7, body=1.6))
# On a locked phone the same call comes three times, each a little louder.
save("rest_alarm.wav", -16, play(call(0, 0.7) + call(1.45, 0.85) + call(2.9), 4.9, ring=0.7, body=1.6))
