# Reed composer refinement plans

Prepared 2026-11-12 against working-tree source based on commit `41987e2`.
All six plans are implemented in the working tree. Local automated checks pass; native feel checks are pending with Farzin. The original audit findings and intended behavior are retained in each plan for traceability.

## Execution order

Execute sequentially: **001 → 006 → 002 → 004 → 003 → 005**.
These plans intentionally share files. Do not execute them concurrently or delegate without
Farzin's permission. Expected predecessor edits are not baseline drift; unrelated differences
must be reconciled before editing. Preserve the existing dirty working tree.

| Plan | Severity | Dependencies | Status |
| --- | --- | --- | --- |
| [001 — Remove the composer focus pop](./001-remove-focus-pop.md) | HIGH | None | Implemented; phone QA pending |
| [002 — Stop reflowing the editor during control transitions](./002-coordinate-control-motion.md) | HIGH | 001 and 006 | Implemented; phone QA pending |
| [003 — Give long drafts usable space and preserve native caret scrolling](./003-grow-editor-to-available-space.md) | HIGH | 004 and 006; integrate with 002 | Implemented; phone QA pending |
| [004 — Refine editor type and text insets](./004-refine-editor-typography.md) | MEDIUM | 001 | Implemented; phone QA pending |
| [005 — Keep the typing mascot between the header and editor](./005-bound-typing-mascot.md) | HIGH | 003 and 006 | Implemented; phone QA pending |
| [006 — Give the editor and dock one layout policy](./006-unify-composer-mode.md) | HIGH | None; execute before 002/003/005 | Implemented; phone QA pending |

## Shared acceptance gate

- Short drafts use one text line; longer drafts grow to eight lines when the actual viewport allows.
- Font starts at 17/24 with system scaling; text never scales as animation feedback.
- No animated layout width, toolbar layout springs, per-keystroke animation or forced scroll-to-bottom.
- Root and workout sheet preserve draft, native editor identity, selection, voice and attachments.
- The editor's cap accounts for its host and keyboard exactly once, including landscape and large text.
- Mascot stays within header/composer bounds, shrinks for typing and becomes noninteractive if hidden.
- Check caret reveal on every Return, editing earlier text, dragging selection, paste, deletion,
  keyboard dismissal/reopening, rapid focus reversals, recording/typing transitions and reduced motion.
- Run the targeted automated checks in each plan. Review native recording frame by frame at 0.25x
  with Apple keyboard and SwiftKey; automated host mocks cannot pass the native gate.
- Apply the review-animations standard after integration. Report unresolved findings by impact and
  an explicit Block/Approve verdict. If native device access is absent, mark native validation pending.

## Evidence and scope

Confirmed: focus pop; width animation; independent button springs; two-line minimum and five-line
cap; mode mismatch between editor and dock; mascot clearance lacks an upper bound.
Reported but not causally established: native scrolling after roughly three lines, caret jumping
and keyboard-specific selection behavior. Reproduce and measure these before inventing scroll fixes.
Screenshots prove static geometry, not timing or frame drops.

The input style's old `maxHeight: 96` is overridden by the later calculated maxHeight;
do not misdiagnose it as the effective cap without checking resolved props.

No full-screen editor or expand button is included: those were optional opportunities, not among
the six selected corrections. No EAS build, backend change, public release, or new dependency is required
by these plans. Source changes were made after the owner authorized implementation.

## Reference screenshots

- ChatGPT six-line draft: `/Users/farzin/.t3/userdata/attachments/b99e9e7d-0c8d-4fb6-b224-061c8c7bc398-ad911a9a-bafd-4f45-af1b-1426ee6829a5.png`
- Reed selection and mascot clipping: `/Users/farzin/.t3/userdata/attachments/b99e9e7d-0c8d-4fb6-b224-061c8c7bc398-da85f459-0801-4335-b108-bedc49d24d77.png`
- Reed short-draft empty space: `/Users/farzin/.t3/userdata/attachments/b99e9e7d-0c8d-4fb6-b224-061c8c7bc398-4273de67-bd97-47a5-a8ff-65b062da2aaa.png`
- ChatGPT long draft scrolling: `/Users/farzin/.t3/userdata/attachments/b99e9e7d-0c8d-4fb6-b224-061c8c7bc398-c1f38acb-53be-4b92-ad08-601c5e98a111.png`

## Phone test handoff

Reload the installed development client through Metro; no native dependency changed.

1. Focus an empty composer, type one line, then type or paste 10–12 lines. Check short-draft spacing, growth, and scrolling after the available-height cap.
2. Press Return repeatedly. The caret should remain visible without sending. Scroll back to the first line, select a middle word, and edit it without jumping to the end. Try SwiftKey and Apple's keyboard/spacebar cursor gesture.
3. Dismiss and reopen the keyboard with a draft. Width and selection should stay stable; clearing then dismissing should restore the compact composer and workout button.
4. Watch the mascot while typing longer drafts: no overlap with the header or text. On small available space it hides. Check portrait, landscape, and larger text settings.
5. Repeat in the workout conversation sheet. Record, choose typing while recording, return to waveform, stop, and check that the draft survives without sending.
6. Try Reduce Motion and rapidly focus/dismiss/refocus. Report any clipping, late jump, or unexpected scroll with the keyboard name and draft length.

[Implementation review and validation](./implementation-review.md).
