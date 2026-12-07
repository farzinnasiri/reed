#!/usr/bin/env bash
# Rebuilds assets/sounds from Google's Material product sounds (CC-BY 4.0).
#
#   git clone https://github.com/nana-4/materia-sound-theme /tmp/materia
#   git -C /tmp/materia checkout 10d30e9a01af4dec6a9cf94317c9536fec5a24f4
#   scripts/build-sounds.sh /tmp/materia/material_product_sounds
#
# The sounds are not reshaped: only trimmed, faded at the cut, and converted to formats iOS and
# Android play (MP3 in the app, 16-bit WAV for notifications). Loudness is set by the playback
# volumes in design/sound-policy.ts, so the files keep Material's own relative levels.
set -euo pipefail

src="${1:?Path to material_product_sounds}"
out="$(cd "$(dirname "$0")/../assets/sounds" && pwd)"
ff() { ffmpeg -v error -y "$@"; }

ff -i "$src/notification_ambient.ogg" -af "atrim=0:2.2,afade=t=out:st=1.6:d=0.6" -ac 1 -c:a libmp3lame -b:a 96k "$out/reed_reply.mp3"
ff -i "$src/state-change_confirm-up.ogg" -ac 1 -c:a libmp3lame -b:a 96k "$out/saved.mp3"
ff -i "$src/navigation_selection-complete-celebration.ogg" -ac 1 -c:a libmp3lame -b:a 96k "$out/workout_start.mp3"
ff -i "$src/hero_simple-celebration-03.ogg" -c:a libmp3lame -b:a 128k "$out/workout_complete.mp3"
ff -i "$src/hero_decorative-celebration-02.ogg" -c:a libmp3lame -b:a 128k "$out/onboarding_complete.mp3"
# Rest: the gentle alarm. In the app, its first phrase. On a locked phone, its first two phrases.
ff -i "$src/alarm_gentle.ogg" -af "atrim=0:2.93,afade=t=out:st=2.5:d=0.43" -ar 44100 -ac 1 -c:a pcm_s16le "$out/rest_complete.wav"
ff -i "$src/alarm_gentle.ogg" -af "atrim=0:6.3,afade=t=out:st=5.9:d=0.4,volume=6dB" -ar 44100 -ac 1 -c:a pcm_s16le "$out/rest_alarm.wav"

echo "Rebuilt $(ls "$out" | grep -cE '\.(mp3|wav)$') sounds in $out"
