# Pan-projects (board item #473)

A pan-project is a collaboration kind (`projectKind: pan`), independent of the research hierarchy. Its private `pan-` Slack channel combines the members of linked normal projects and explicitly added people. A link never grants access to the linked project's own channel or files.

The local implementation uses `panProjects` (the authenticated callable) and `panProjects/{projectId}` (server-only state). `preview` returns the exact additions, removals, rename and confirmation digest; `apply` recalculates it before writing. A transaction lease serializes changes, receipts prevent replay after a lost response, and channel IDs survive conversion and partial failures. Membership provenance distinguishes explicit membership from each linked project. Workspace changes resynchronize affected pan-projects. New links require edit authority for both endpoints. PIs/admins retain the existing Slack removal exceptions.

The first version supports top-level projects outside venue boards and non-nested links. Normal-project scientific fields and hierarchy links are preserved on conversion. Pan-projects use the normal project proposal workflow: the same open-problem and verifier fields, hierarchy, compute request and approval rules, and optional channel, meeting, documents, repository and announcement setup. Only the pan- prefix and linked-project membership are different. The proposal stores links in server-only state, and membership synchronizes after approval. A missing original channel fails conversion instead of creating a replacement. Name collisions fail before creation/rename. Pan-to-normal conversion clears links and inherited-only membership after confirmation; explicit members remain. Ordinary form edits cannot change the collaboration kind or a pan channel directly.

## Local testing

Use Node, npm and Java, then `npm ci` and `npm run test-site`. The script starts the `demo-bold-os` Auth/Firestore/Functions/Storage emulators and serves the test build at http://localhost:8150. Its sign-in picker provides synthetic accounts, and Slack effects go to `slackOutbox`. Do not use the ordinary `npm start` for write testing: that build uses production Firebase.

In a second terminal, add the two synthetic continual-learning fixtures:

```sh
GCLOUD_PROJECT=demo-bold-os FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/seed-pan-projects.cjs
```

Sign in as **Pat PI**. On `projects-register.html`, choose **Pan-project**, select **Demo: continual-learning benchmark** as the open problem (synthetic; also available to normal projects), complete the same project fields and setup options as a normal project, and select **Continual learning: retention** and **Continual learning: transfer**. Propose after reviewing the effects, then add explicit members through **People → Invite someone**. Accepted invitations are the source of explicit membership; there is no separate additional-members picker. On its Overview, linked projects appear directly below People only for a pan-project; use **Edit linked projects** to change them. Use **Project kind → Edit → Save** to convert between normal and pan. Cancel once; then confirm and compare the Slack channel ID before and after. Converting back must name the removed project links and inherited-only members. Inspect the outbox to verify the rename and membership operations.

The mock Slack stores channel names, IDs, privacy and members in the emulator's `slackMockChannels`, rather than treating every API request as a successful no-op.

```sh
npm test
GCLOUD_PROJECT=demo-bold-os FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node tests/pan-projects.emulator.cjs
GCLOUD_PROJECT=demo-bold-os FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node tests/pan-projects.callable.emulator.cjs
npm run build
```

New projects use the shared proposal validator on the site and through the `projects` MCP tool (`project_kind: pan`, `linked_project_ids`). Existing pan-project changes use the same callable (`pan_projects` in MCP, names/Slack IDs rather than email addresses). Automated emulator tests cover creation, union, unlinking, cancellation, permissions, stale previews, conversions, rename failures and retries with the same channel ID. The demo does not prove production Slack scopes or behaviour. A maintainer must review the new callable, workspace trigger and rules and arrange a controlled Slack trial before production rollout. This local branch is not deployed.

Pan-project channel names can be changed through Slack channel → Edit. Confirmation renames the existing private channel by its stored Slack ID; linked projects, history and membership remain attached. Name conflicts and missing channels fail without creating a replacement.

## Conversion of legacy membership

Existing project authors and joined people may predate BOLD registration. Conversion retains an unregistered explicit person only if they already belong to the project's server-managed workspace; absent registration is not a reason to block the whole conversion. Unregistered authors who are not workspace members receive no new access. Disabled/deactivated records remain excluded, and linked-project membership still requires active registration. Existing author and join metadata is preserved. This applies the existing #473 requirement that conversion preserve current membership without bypassing checks for new access.
