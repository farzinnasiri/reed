# Reed sounds

Google's Material Design product sounds: one family, designed together for product UI. They are © Google under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), which needs attribution. The licence notice is `LICENSE-CC-BY-4.0.txt`, and the app credits Google under You → Preferences → Sound effects.

The originals come from the official [Material sound resources](https://m2.material.io/design/sound/sound-resources.html), mirrored in [nana-4/materia-sound-theme](https://github.com/nana-4/materia-sound-theme) at `10d30e9a01af4dec6a9cf94317c9536fec5a24f4`. `scripts/build-sounds.sh` rebuilds every file from that folder.

| Reed file | Material sound | Where | Length |
|:--|:--|:--|:--|
| `reed_reply.mp3` | `notification_ambient` | A fresh visible reply from Reed | 2.2s, faded |
| `saved.mp3` | `state-change_confirm-up` | Profile, goal, weight and quick-log saves | 0.8s |
| `workout_start.mp3` | `navigation_selection-complete-celebration` | A session starts | 1.2s |
| `workout_complete.mp3` | `hero_simple-celebration-03` | A workout with logged sets is saved | 1.5s |
| `onboarding_complete.mp3` | `hero_decorative-celebration-02` | Onboarding finishes | 2.4s |
| `rest_complete.wav` | `alarm_gentle`, first phrase | Rest ends with Reed open | 2.9s |
| `rest_alarm.wav` | `alarm_gentle`, first two phrases, +6 dB | Rest ends on a locked or backgrounded phone (notification) | 6.3s |

Material's own guidance picked the roles: ambient notification for low-priority news, confirm for a saved change, celebration for the moments that happen rarely, and the gentle alarm for a timer. Rest uses the same melody in both places. The app plays one phrase, and the locked phone plays two, so it carries across a gym without ringing for 20 seconds.

## Levels

The files keep Material's relative levels. `design/sound-policy.ts` sets playback volume so each moment lands at a measured integrated loudness: reply about -42 LUFS, save -40, workout start -34, workout finish -32, onboarding -33, rest in the app -27. The notification file is baked at -21 LUFS with a -4.5 dBFS peak, because the system plays it at the ringer volume. Measure with `ffmpeg -i file -af ebur128 -f null -`.

The previous set (UI SFX, CC0) was retired on 2026-11-07. Its workout cues had been pitched down seven semitones and low-passed at 1.6kHz, which left most of their energy around 400–570 Hz: a dull thud. Nothing here is pitch-shifted or filtered.

## Playback decisions

- [Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/) plays in-app cues. They mix with music, respect silent mode, have one active voice and release their players when the root lifecycle ends. Recording suppresses pending and active cues.
- Web plays the same files through Web Audio after a trusted interaction unlocks it. Web cannot promise silent-switch control or a locked-screen rest alarm.
- `rest_alarm.wav` is embedded by the Expo notifications plugin, so changing it needs a new native build. Android keeps the sound a channel had when it was created, so the rest channels are versioned (`rest-timer-alerts-v5`). On iOS the rest alert is Time Sensitive, so a Focus lets it through. The silent switch still applies.

You → Preferences → Sound effects stores the choice on this device, independently of haptics and coach notifications. Off cancels active and pending foreground audio and reschedules a running rest notification onto a silent channel, keeping the visual alert and system vibration. Hear Reed, Hear workout and Hear rest preview the three moods.
