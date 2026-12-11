# Reed sounds

One soft mallet instrument, every cue in D major pentatonic, made by [`scripts/build-sounds.py`](../../scripts/build-sounds.py) (`uv run scripts/build-sounds.py`). The notes and the loudness of each cue are at the end of that file. Nothing is licensed from anyone.

| File | Where | Loudness |
|:--|:--|:--|
| `reed_reply.mp3` | A fresh visible reply from Reed | -27 LUFS |
| `saved.mp3` | Profile, goal, weight and quick-log saves | -26 |
| `workout_start.mp3` | A session starts | -20 |
| `workout_complete.mp3` | A workout with logged sets is saved | -19 |
| `onboarding_complete.mp3` | Onboarding finishes | -20 |
| `rest_complete.wav` | Rest ends with Reed open | -16 |
| `rest_alarm.wav` | Rest ends on a locked or backgrounded phone (notification) | -15 |

Earlier sets were retired for being too quiet (Google's Material sounds, played back at -27 to -42 LUFS) and too dull (UI SFX, pitched down and low-passed).

## Playback

- In the app, [Expo Audio](https://docs.expo.dev/versions/latest/sdk/audio/) plays one cue at a time. Cues mix with music and obey the silent switch. The end of a rest does neither: like the phone's own timer it rings over the switch, and music is turned down while it does. Recording suppresses pending and active cues.
- Web plays the same files through Web Audio after a trusted interaction unlocks it.
- `rest_alarm.wav` is embedded by the Expo notifications plugin, so changing it needs a new native build. Android keeps the sound a channel had when it was created, so raise the version of the rest channels in `lib/rest-alert-definition.ts` and `app.config.ts` with it. On iOS the alert is Time Sensitive, so a Focus lets it through; the silent switch still mutes it.

You → Preferences → Sound effects stores the choice on this device, independently of haptics and coach notifications. Off cancels active and pending foreground audio and reschedules a running rest notification onto a silent channel, keeping the visual alert and system vibration.
