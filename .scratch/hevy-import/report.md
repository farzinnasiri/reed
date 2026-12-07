# Hevy import completed

Imported into the development Reed account requested by the owner on October 13, 2026.

- Source: `/Users/farzin/Downloads/workouts.csv`, SHA-256 prefix `aa85d45d28562337`.
- 174 sessions, December 31, 2024 through September 29, 2026, interpreted in the account's Europe/Rome time zone.
- 797 exercise entries and all 2,516 sets, including 224 warm-ups. The 62 failure labels are retained in session notes because failed-rep counts were not exported.
- All 103 source exercise labels mapped; 10 missing catalog exercises created with illustrated images.
- Original session titles retained in notes. The repeated Weighted Pull-Up block on October 10, 2025 stays separate within its session.
- The owner clarified that Dragon Flag, Dragonfly and roll up meant bent-knee reverse crunches. They map to Reverse Crunch and display the confirmed movement.
- Loads retain the owner's combined-weight convention. Single-side entries use supported aggregate historical recipe snapshots; each exported row remains one set with its original measurement. No left/right measurements were invented.
- Timed Hollow Rock uses a historical hold recipe. Missing RPE, floors, distances and loads remain absent.
- Set timestamps use session start because the CSV has no individual set timestamps. Exercise order, set order and session end times are preserved.
- Bodyweight-derived load uses only existing weigh-ins at or before each session. No body measurements were invented or changed.

## Verification

- Every exported load, rep count, RPE and duration compared directly against the stored set. Totals reconcile: 40,631 kg across load entries, 16,950 reps and 14,582 seconds across timed entries. These are source control totals, not training-volume claims.
- Every pre-existing session, exercise entry and set owned by this account matches the pre-import backup unchanged.
- No duplicate set keys, missing catalog references or dangling session/exercise links.
- All 174 imported sessions returned through authenticated app history queries across 16 pages. Total visible sessions: 187.
- Earliest, middle and latest workout timelines returned correctly with illustrated exercises.
- All 10 Convex Storage images downloaded and matched the local compressed WebP bytes. Original images copied to the existing Google Drive originals folder; all 10 have Drive file IDs.
- Both existing goals recomputed. Coaching journey rebuilt and profile insight regenerated to active status.
- Training Knowledge returned 246 records versus 98 before import. An independent run of the existing calculator matched the complete live record count and highlights. Its five-year lookback covers the entire CSV. Coaching snapshots retain their existing narrower evidence windows.
- Recipe field/value bounds and summary rendering passed for all 2,516 sets. Existing personal-record regression tests passed, 3/3.
- `npm install --package-lock=false --ignore-scripts`, `npm run typecheck`, and `npm run doctor` completed; Doctor passed 21/21 checks. No Convex source or schema changed, and no backend deployment was needed.

The local backup, mapping, prepared documents and reconciliation results remain in this scratch directory. No commit or push was made.
