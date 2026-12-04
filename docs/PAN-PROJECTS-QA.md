# Pan-project workflow QA — 30 November 2026

Board item #473; local branch `codex/473-pan-projects`.

## Result and boundary

The exercised desktop browser flows and final automated checks pass after the fixes below. This is a local demo verdict, not production integration approval. No push, PR or deployment was performed. Existing user-created test projects were preserved.

The test site was http://localhost:8150 with Firebase project `demo-bold-os`. Slack channel privacy, IDs, membership and outgoing operations were checked in `slackMockChannels` and `slackOutbox`. Accounts used were the synthetic Pat PI, Ines Internal and Pan Person; the session was returned to Pat PI. The local toolchain used bundled Node 24; deployment-runtime compatibility was not separately established here.

## Browser cases

| Case | Result and evidence |
| --- | --- |
| Pan-project option order | Second, directly below Stepping stone. |
| Shared setup | Normal and pan registration expose the same problem, verifier, hierarchy, keywords, compute, repository and meeting controls. Pan adds links and changes the Slack prefix. |
| Missing verifier | Select a verifier with no selected release blocks submission and shows an inline error. |
| Define later | Missing reason and missing onboarding time each block submission with the relevant error. |
| Verification switching | All three dropdown choices work. Switching back preserves the deferral draft. A benchmark-labelled open problem does not lock the dropdown or override the project choice. |
| Registered verifier | Selected QA reference evaluation v1; its release ID, source and version were pinned and displayed on the created project. |
| Missing linked-project channel | Linking projects without a shared-channel name blocks submission. |
| Required effects | Channel setup and inherited membership are mandatory effects when projects are linked. Docs and announcement remain optional. |
| Cancellation | Cancelled creation, channel rename and kind conversion before confirming. The corresponding changes were not applied. |
| Pan creation | Created a private pan channel and inherited members from both continual-learning fixtures. Approval, channel and membership appeared without refreshing the new project page. |
| Optional setup | Explicitly declined docs and announcement and chose no repository/no meeting. The saved setup preferences matched the confirmation. |
| Rename | Renamed the pan channel, preserving channel ID `C-mock-6dd41f385d38184d`. |
| Name collision | Attempting to rename a second project to the first channel's name produced an error and retained its original name and ID. |
| Invitation | Used People → Invite someone for an inherited member, switched to the recipient account, followed the mock invitation link and accepted. Explicit membership was then retained during conversion. |
| Non-editor view | The inherited/explicit member could read the project; edit, kind, link and invitation controls were disabled with reasons. |
| Unlink | Removing the retention link removed Ari, retained overlapping member Ines through the transfer project, and retained explicitly invited Pan Person. |
| Pan → normal | The warning and confirmation named removed links and inherited-only membership. The same channel became proj-, links disappeared from the page, and explicit membership remained. |
| Normal → pan | The same channel became pan- again. No replacement channel was created. Links could be added again. |
| Scientific data | Title, abstract, keywords, problem and verification plan survived rename and both conversions. |
| Linked navigation | Clicking a linked project loaded its actual title and details. Returning loaded the pan-project again. |
| Extra compute | Missing requested hours was rejected. Ines's 20-hour proposal remained pending without a channel until Pat PI approved it. |
| PI approval | Pat PI approved Ines's proposal through the confirmation dialog. The page updated to registered and showed its proj- channel without refreshing. |
| Layout | Save/Cancel aligned. The linked-verifier label was shortened to the common “Verifier at proposal”; measured text width 102.25 px within its 150 px label column. |

## Automated coverage

- `npm test`: **409 passed**, zero failed/skipped.
- `npm run build`, JavaScript syntax checks and `git diff --check`: passed.
- `tests/pan-projects.emulator.cjs`: passed. Covers membership unions, overlaps, unlinking, explicit membership, invalid/self/unapproved/missing links, approved-choice filtering, stale confirmations, name conflicts, missing channels, failure/retry behavior and stable channel identity.
- A deterministic regression accepts a join during an in-flight rename and verifies that the joined-member list and later explicit membership retain it.
- An unchanged-membership regression verifies no version rewrite or Slack mutation after reading Firestore maps.
- `tests/pan-projects.callable.emulator.cjs`: passed, plus **two simultaneous independent final repeats**. Exercises authenticated proposal creation/approval, fresh channel lookups, newly created normal-channel conversion, invitations, source-membership triggers, conflict/re-preview handling, conversion and privacy.
- The callable test also verifies that accepting an invitation cannot join or provision an unapproved project.
- `tests/project-verification-agent.emulator.cjs`: passed for normal/pan proposals and all three independent verification plans through the actual authenticated JSON API.
- `tests/project-proposals.emulator.cjs`: passed for proposal creation protection, verification fields, legacy edits and hierarchy rules.
- Direct client writes to pan state, receipts, project kind and channel rebinding are rejected; ordinary authorised title edits remain allowed. Signed-out and unauthorised calls are rejected. Agent responses do not expose member emails.

Final local logs are `/tmp/bold-os-473-qa-unit.log`, `-build.log`, `-integration.log`, `-callable.log`, `-repeat-a.log`, `-repeat-b.log`, `-agent.log` and `-rules.log` (each has the same `/tmp/bold-os-473-qa` prefix).

## Bugs found and fixed

1. **Stale project page:** one-time card reads left approved projects showing proposed/no channel. Project cards now have a live listener, cleaned up on sign-out/reload.
2. **Stale Slack lookup across function workers:** created/renamed channels could remain plain text or fail immediate invitation/conversion. Display lookups can request freshness; invitation and conversion paths refresh misses and use stored channel IDs when available.
3. **Lost accepted invitations:** setup and pan synchronization could overwrite atomic joins with stale `joined` arrays. Setup no longer writes that array; conversion adds legacy explicit members atomically instead of replacing it.
4. **Redundant/stale synchronization:** raw JSON map comparison treated Firestore key order as a membership change. Comparison is now order-independent, pending proposals are not synchronized, stale background plans request another sync, and old sync jobs cannot reverse a concurrent normal conversion.
5. **Confusing optional effects:** two separate checkboxes shared the channel key even when linked-channel setup was required. Those required effects are now displayed as mandatory; independent optional setup choices remain optional.
6. **Premature invitation acceptance:** the invitation route could bypass the workspace callable's proposal gate. It now rejects joining before approval and does not create a workspace.
7. **Verifier label overlap:** the long linked-verifier label ran into the value column. It now uses the common shorter label.

## Inspectable synthetic projects

- [Pan links, invitations and conversions](http://localhost:8150/project.html#id=card-1796041667095-19xmo0) — currently pan, both source links restored, explicit Pan Person retained, channel renamed.
- [Normal project approved by another account](http://localhost:8150/project.html#id=card-1796041903063-154xgq).
- [Pan-project with a pinned registered verifier](http://localhost:8150/project.html#id=card-1796042110597-2exw9p).

A synthetic “QA verifier source” and “QA reference evaluation” release remain in the emulator for inspecting the pinned-verifier example. Temporary automated fixtures are removed by their test scripts.

## Not established by this QA

- Real Slack API scopes, workspace policy, delivery and channel-manager behavior. Mock Slack verifies intended operations and state, not Slack's production enforcement.
- Successful Google Drive/Calendar and GitHub provisioning. These integrations are deliberately unconnected in the local demo. Their optional choices, persisted setup state and existing missing-configuration messages were checked; a live provisioning success was not claimed.
- Real email delivery, browser sign-in against production, phone-browser behavior, production concurrency/load, or a separately configured deployment Node runtime.

A maintainer-controlled integration trial is still needed before production rollout. The synthetic local projects and logs are the reproduction evidence for this QA, not live lab data.
