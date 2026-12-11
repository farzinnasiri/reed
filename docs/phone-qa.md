# Reed Phone QA Script

Run this short pass on a physical **Android** and **iOS** device (not Expo Go and not desktop web) before cutting a TestFlight or Android dev build. Each check takes under a minute; stop and log a bug if any step janks, drops state, or hangs.

## 1. Cold start & auth
- Force-quit Reed and relaunch cold.
- Verify the app opens cleanly to Home (Today or Chat) without a flash of the auth shell or an endless loading spinner.
- If testing sign-in on a fresh install: sign in with Google/Apple SSO, confirm onboarding or Home loads, and confirm no Convex auth errors appear.

## 2. Home, Today & The Map
- On Home (Today mode), confirm the Pulse strip, greeting, mascot breathing, and utility row (`History`, `Map`) render with no overlapping chrome or clipped buttons.
- Tap **Map**: verify journeys (leading, supporting, seasonal, dormant), one-line beliefs, and any active commitments render cleanly at phone width.
- Edit one journey note or status (or confirm/dismiss a focus shift), back out, reopen **Map**, and verify the change persisted.

## 3. Chat, probes & activity evidence
- Send a plain message (`"hey"`) and confirm the keyboard settles cleanly, the mascot shifts to thinking, and the reply arrives without jumping the scroll position.
- Send an off-gym activity (`"wakeboarded 2 hours Saturday, forearms are fried"`): verify an inline **ActivityEvidenceCard** appears, edit duration or load, and confirm the update persists.
- Ask something logs cannot answer (`"why is my handstand stuck at 5 seconds?"`): verify Reed admits what he cannot see and attaches a **ProbeCard** (`camera_markup`, `quick_test`, or `choices`). Answer or skip it and verify it collapses to a single-line receipt.
- Tap `"Off"` on any Reed reply, type a 2-line note (verify auto-grow), submit, and confirm the flagged state shows cleanly.
- If a **CommitmentCard** is proposed or active: test `Start it`, `+1 done`, `Use skip`, and `Let it go` (or verify a finished **Proof Card** renders cleanly).

- Reply to one of Reed's notifications from the lock screen with the app fully closed (press and hold it, **Reply**): the app stays closed, the message is in the chat once, and Reed's answer arrives as a notification you can reply to again.
- Do it in airplane mode: a "Not sent yet" notification appears, and the message is sent once when you next open Reed with signal.

## 4. On-device dictation & camera markup
- Tap the microphone button in the chat composer: confirm OS mic permission prompts only on tap (never on launch), dictation transcribes **on-device**, and stopping delivers text into the draft without freezing the composer.
- Confirm desktop/web (`make dev`) shows **no** microphone button anywhere.
- Tap the camera/photo button (or a `camera_markup` probe): take or choose a photo, draw a mark in the image editor, send it, and verify Reed reads the photo cleanly.

## 5. Workout logger, rest timer & background/resume
- Start a workout (ad-hoc or planned), add an exercise, log 2 sets, and verify the rest timer starts and drains smoothly without number jitter (fixed-width digits on Android).
- Background the app (or lock the screen) while the rest timer is running; wait past the deadline and confirm the rest-alert notification fires once with sound/haptics.
- Resume the app: verify the live session, timer, and exercise state are intact and no duplicate mascot or stuck sheet appears.
- Finish the workout and verify it appears in **History** (and that starting and cancelling a zero-exercise workout deletes it cleanly instead of leaving an empty row).
