# Problem Bank

The Research menu has one Problem Bank page. It holds research problems and their pinned evaluator releases.

Open the problem in **Research → Problem Bank**. Its **Verifiers** tab holds the pinned evaluator releases, their checks, and their approvals. An old Benchmarks bookmark opens the Problem Bank.

On a method problem, select **Open verifier** to work inside the Problem Bank. A benchmark or an open question skips this step.

If the site asks for Keycloak, follow [Problem Bank sign-in](PROBLEM_BANK_SIGN_IN.md). This setting requires verified BOLD membership. The legacy personal token and Lite handoff procedures below apply only before activation.

## Curate a problem with AutoKaggle

Select **Research → Problem Bank → Add problem with AutoKaggle**. Talk to Sofya or edit the fields directly. Both views use the same brief. Select a checklist item to edit that field. On a phone, select **Problem brief** above the editor to reach the checklist.

**Save draft** keeps a private copy in BOLD OS. You can resume it under **Your drafts**. Select **Preview brief** to check the required fields. Check optional projects and family links in the form. **Save to Problem Bank** asks for confirmation and replaces the draft with a problem record. A method can then use **Open verifier**.

For an optional copy of an unfinished draft, download the file before saving the problem. It includes the interview. Import it under **My drafts** in Arena with the same verified account. This file is a separate copy. Use the saved method and **Open verifier** for live synchronization.

## Define a verifier in BOLD OS

1. Sign in with BOLD Keycloak if enabled. Otherwise use BOLD Slack. You need Problem Bank edit access and an approved Arena profile with the same verified email.
2. Open a saved method. If you want to associate the verifier with a linked project, select it first. Select **Open verifier**. Review the sharing request. This sends the problem and project identifiers, title, and up to 4,000 characters of the brief to Arena. The callable also sends the verified member email and publishing permission. It excludes private notes and the original interview.
3. Use **Conversation** to define inputs and scores, or paste YAML in **Contract**. The verifier conversation is available to approved BOLD members. Select **Save and check** after editing the YAML. Review the saved version before **Confirm and freeze**.
4. Select **Build verifier**. Follow the build checks on the same page. Reopen the contract for scientific changes. Use the change request field to revise the implementation. Refresh before editing a newer version from Arena.
5. Leave access at **BOLD only** for internal work. The signed-in Arena catalogue shows the problem under its original title. Reopen the same problem and project to resume. A different project or no project has a separate workspace. When the Problem Bank brief changes, reopen the contract and select **Use updated brief**.
6. For an external release, the creator, a PI or an administrator must select **Set up public release**, then **Publish to Arena**. Check the title, scoring rules, credits and participant files for private material first. Use the resulting verifier link for participants. Existing submission access rules still apply. A published build needs a reviewed renewal to change.

The contract, messages, build checks and receipt live in Arena. BOLD OS reads the same version through its server. It rejects a stale write. The publication choice applies to one checked build. Internal notes and the verifier conversation stay out of the public catalogue. A successful build does not give research validation or PI approval. Existing registered releases and baseline requests retain their own checks.

### Enable the Arena connection

The Arena operator first deploys the matching Studio routes and configures the optional Kubernetes Secret `v2-preview-bank` with the key `BOLD_ARENA_BRIDGE_KEY`. The Firebase operator sets the same value in Secret Manager. Use at least 32 random bytes encoded as text with no trailing newline. Keep it out of Git and the browser.

```sh
npx firebase functions:secrets:set BOLD_ARENA_BRIDGE_KEY --project bold-d7ff2
BOLD_ARENA_BRIDGE_ENABLED=true npx firebase deploy --only functions:benchmarkRegistry --project bold-d7ff2
```

Keep the enable flag set for later deployments of this function. Without the secret binding, the editor explains that the Arena connection is unavailable. The hosted preview has no production connection.

To test locally, start a local Arena service with a disposable key and a matching synthetic BOLD profile. Start `npm start` with `BOLD_ARENA_BRIDGE_LOCAL_PORT` and `BOLD_ARENA_BRIDGE_LOCAL_KEY` set for the emulator. It can only reach the loopback host. Use a local verifier in rehearsal mode for release tests.

## Project and evidence requirements

An open problem can exist before a project starts. It can link to several BOLD OS projects. Every new project proposal must select an unarchived scientific problem. A verified evaluator can exist while the scientific question is still open. A verifier can register before a project exists. The server checks any project that accompanies a release.

When proposing a project, select one or more registered verifier or benchmark releases. Projects can reuse a benchmark registered for another active problem. If none fits, select **Define verifier later** and supply both the reason and an approximate time for onboarding. A time such as “within six weeks” is sufficient. The project overview records the pinned versions or the deferral supplied at proposal.

To record past work, open **Internal Review**, choose a venue, and select **Register paper**. Enter the paper title and choose the open problem it addresses. You can add a compute estimate and a note for reviewers. This form saves the paper directly on the venue board. The paper links back to the problem. It requires no verifier, benchmark, or AutoKaggle session.

To find papers for a problem, expand **Papers** on its Problem Bank card or open the problem’s **Papers** tab. Each entry shows the paper title and venue. Select the title to open the paper on that venue’s board. These links use the current Internal Review records and require access to Internal Review.

## Research family tree

Open **Problem Bank → By objective** to browse the northstars, their moonshots and the problems under them. Northstars and moonshots are projects with a level (Projects, and `functions/research-map.js`). Expand a branch to see the problems that contribute to it. Search across active problems at every verifier stage. **Include archived** shows historical links. The **Unclassified** branch holds problems without a broader link and their descendants.

Choose **Graph** to explore the same records visually. Select a node to see its broader objectives, narrower problems and related problems. Solid arrows point toward a broader objective or problem. Dashed lines connect related problems. Search by title to find a problem, including one without links. You can share the address of a selected node or open its Problem Bank record.

On **Add problem**, select any broader objectives or problems and, separately, any related problems. On a saved problem, use **Edit family links**. The same problem can appear under several objectives. Its projects, verifiers and history are shared across every path. Add a moonshot with **+ Moonshot**, which opens the project form; rename it or change its northstars on its project page.

## Problem categories

Requested by the owner on 27 November 2026. Each problem has one category. The member chooses it when they add the problem, in the conversation with Sofya or in the form, and can change it on the problem's page.

| Category | Meaning | Verifier |
| --- | --- | --- |
| Method (`method`) | A research problem whose solutions are scored and compared. This includes a problem that uses a benchmark to measure another result. | Required. **Open verifier** opens the editor on this page. |
| Benchmark (`benchmark`) | Building the benchmark is the goal. | Not required, as before. |
| Open question (`open_question`) | An observation or a high-level idea to follow. There is nothing to score yet. | Not required. |

- An open question is defined by a title and by what inspired it (`inspiration`, at most 4,000 characters). Adding one asks for nothing else. Its significance, difficulties and frontier are optional.
- Only a method problem shows **Add verifier**, gets verifier reminders, can issue a verifier handoff, and accepts a verifier registration. A benchmark and an open question show **Verifier not required**.
- `functions/problem-category.js` holds the rule for the server and the pages. A problem saved before categories has no `category`: `builds_benchmark` true is a benchmark, anything else is a method. Nothing is migrated.
- The server keeps `builds_benchmark` (true for a benchmark only) and still accepts it from an older page or agent. `category` and `builds_benchmark` must agree when a request sends both.
- The verifier editor checks the current category and any project link on the server before it opens a method.
- Deploy the `benchmarkRegistry` and `problemInterview` functions with this page change. A function from before categories refuses a saved open question and a category edit; the other paths work with either version.
- A project proposal always asks for an explicit verification approach, independently of its problem category: select verifier releases, defer onboarding, or build a benchmark. For an open-question problem, the dropdown also offers **Open question — no verifier required**, recorded as `open_question`. Other approaches remain available; selecting a problem never forces or locks the dropdown. Only an open-question problem accepts an `open_question` plan.
- A problem with a registered verifier can't become an open question. It can still become a benchmark and keep its releases.

## Onboard an open problem

1. Select **Add problem**. Enter the title, choose its category, select the person who defined it, and describe its significance, difficulties and current frontier. For an open question, describe only what inspired it. Link existing projects and name collaborators if applicable. Save the problem. To propose a new project, follow **All projects**, select **Propose a project**, and choose the open problem. If the problem is missing, follow **here** below the project form’s **Open problem** field. The bank opens in a separate tab. Save the problem and return to the proposal to select it. **Refresh list** reloads the choices if needed. The project then appears on the problem page.
2. On a method problem, choose a linked project or leave the selection blank. Select **Open verifier**. Review the brief, draft the contract and run the checks. The **Verifiers** tab lists registered research releases.
3. Open **Verifiers** and select **Request AutoAstra baseline** on the version you want. The original problem submitter, a PI or an admin can request one baseline per release. The problem must be active and the release must be validated on the actual research task and approved in BOLD.OS. Confirm that results will appear here and the original submitter will receive the report. A pending request waits for a lab operator to assign compute: PIs and admins are told on BOLD.OS (`baseline-requests`, under For PIs and admins in Notifications › Settings). The submitter can cancel it while it waits; a PI or admin can stop it at any point before it finishes. A failed run shows why, and can be requested again.

The submitter can accept or decline reminders when saving. People who submitted older problems can turn reminders on in their problem. The first reminder on a new problem is due at creation. It repeats every seven days until a verifier is registered. Opening Lite does not count. Archiving pauses delivery. Restoring resumes it when the submitter has reminders enabled. The submitter can change this choice on the problem.

The reminder uses the **problem-verifier** Slack pilot and each recipient's notification settings. People who choose Slack pings get an inbox link. People who choose individual messages get a direct link to the problem. A feature in pilot routes messages to testers. After review, a PI or admin can make it live under **Settings → Features**.

Evaluator stages are derived from supplied evidence:

| Stage | Required evidence |
| --- | --- |
| Fully implemented | Pinned GitHub commit and contract digest; build and full contract coverage passed. |
| Checked | The implementation gates plus code review, synthetic checks, known-score check, invalid-submission rejection, and clean-clone execution passed. |
| Validated on the actual task | All software checks plus a controlled run on the declared research assets, with matching expected and measured fitness. |

A synthetic fixture is not research validation. Deferred licensed-data checks must remain visible; they cannot earn the validated stage.

The receiver checks that the evidence is complete and consistent. It doesn't rerun the evaluator or prove a scientific claim, so the page labels every evaluator stage **reported by AutoKaggle**.

**Approval is given in BOLD.OS.** A PI or admin approves a release validated on the actual task with **Approve this release** on its problem's page; the server records their name and when. An approval AutoKaggle sends (`human_approval`, bound to the exact commit, contract and research report) is kept as its report (`reported_approval`) and shown as such, never as BOLD.OS's approval. Agents can't approve.

## Page and access

`problems.html` is laid out as Projects: List or Grid, search, and tabs by stage (Open, Implemented, Checked, Validated, Archived). **Add problem** opens the definition form. The list and grid both mark problems without a verifier. Each problem has its own page, `problem.html?problem=<id>`, with tabs for the scientific overview, registered papers, verifiers and history. Earlier research questions remain visible.

Each release has a pinned evaluator repository, commit, ZIP, contract digest, check results, research evidence where available, and separate approval. Earlier releases and changes remain in history.

The page uses the linked BOLD OS account and its own row, **Problem Bank**, in the BOLDiquette's Who can do what (page key `problem-bank`; before 27 November 2026 it used the Projects row). Until the saved table has a row for it, it has Projects' row (`INHERITS` in `functions/access.js`, held to by `firestore.rules` and `bold.js`); a row of its own is proposed from the page's access chip, as a change to the BOLDiquette. The pages, the `benchmarkRegistry`, `problemInterview` and `problemTrial` callables, the handoff claim from Lite, problem drafts in the rules, and the agents' `list_benchmarks`, `create_open_problem`, `edit_problem`, `register_benchmark` and `search` tools all check this row. Projects keeps its own row: a project proposal needs Projects' Edit, the project form's choices of problems and releases are open to Projects or the Problem Bank, and a linked project shows its venue only to whoever sees Projects. Choosing another definer reads the roster, which needs People's View or Projects access. The creator or a PI/admin can edit descriptive details, edit the project links, and archive or restore it. Keep links used by a registered verifier. The submitter or a PI/admin can edit a bank-authored question after linking a verifier. Each released contract stays pinned. Change an evaluator contract through AutoKaggle and check the new version.

Existing linked sessions retain their registration and unlink controls. The native editor needs no handoff code. Its workspaces are separate from earlier Lite interviews.

## Registration interface

After deployment, AutoKaggle Lite sends `POST /boldApi/v1/register_benchmark` with `Authorization: Bearer <approved acting token>` and JSON `{ "registration": <record> }`. A read-only token cannot register records. No Firebase service-account key is needed.

Schema `bold.autokaggle.registration.v1` requires `source_id`, `idempotency_key`, `destinations: ["problem_bank"]`, `session: {"application": "lite"}`, title, objective, task kind, pinned evaluator details, and validation states. Descriptive metadata, a full/Lite session reference, research evidence, and human approval are supported. Field checks are in `functions/benchmark-registry.js`.

One Firestore transaction saves `problemBank`, pinned releases in `benchmarks`, their history, and a private receipt. The response contains `problem_id`, `benchmark_id`, `commit`, and `idempotency_key`. Retries return the same receipt. A reused key with different content fails.

The optional `problem_id` identifies an existing problem. An optional `project_id` can identify a project, with `project_board` when it belongs to a board. With a parent problem, the project must already link to it. Without a parent or project, the first release creates a problem using the Lite session identity. The receiver refuses new releases for archived problems. Adding a project later preserves the release and its original receipt. Each Lite source ID belongs to one problem. Versions advance within that source. Independent sessions can both start at version one. Legacy registrations without a parent keep their existing IDs.

**A release is written once.** Registering the same commit again with identical evidence returns the same release; with different evidence it fails (`already-exists`). Changed evidence is a new version, with a new commit. A version lower than or equal to the latest is refused.

**Whose token.** Each registration is recorded as the person whose acting token sent it, and that person owns that verifier series. Its registering account or a PI/admin can add its next release. Other members with Problem Bank edit access can contribute a separate verifier. The original problem submitter keeps their definition and reminders. So AutoKaggle sends each researcher's own acting token, never one shared token, which would make its holder the owner of every problem.

**Reads go through the callable.** The rules allow no direct reads of `problemBank`, `benchmarks` or their history: `benchmarkRegistry` (list, get, search) serves the page, site search and agents, without people's emails. AutoKaggle's two addresses, for the links to sessions, are in `settings/problemBank`, which PIs and admins set on Settings › Problem Bank.

Evaluator releases are stored in `benchmarks`, and AutoKaggle and agents call `register_benchmark` and `list_benchmarks`; they all belong to the one Problem Bank page. The agent tools and site call the same permission-checked service. Registration sends no messages or invitations.

## Local checks and activation

Run `npm test` and `npm run build`. Run `npm run test-site` with Java 21 and Node 22 or 24 for demo Auth, Firestore, and Functions. Then run:

```sh
GCLOUD_PROJECT=demo-bold-os FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node tests/benchmark-registry.emulator.cjs
```

All integration fixtures are synthetic. Never copy them to production. Tests cover project existence, stages, approval binding, owner permissions, concurrent retries, receipts, history, search, Slack-only reads, forbidden direct writes, and private receipt access.

After PR review, an authorized Firebase operator deploys the Functions build from the reviewed commit. The registry, agent API, venue trigger, project lists, invitations, channels and meeting functions must use the same rules for distinguishing past papers from projects. The build also includes both reminder functions (`onProblemDefined` and `remindProblemVerifiers`). Release the matching project and Internal Review pages on GitHub Pages, then apply the reviewed Firestore rules. An older page open during this change needs a reload. Enable the Lite handoff endpoint and client after the registry receiver is available.

Configure AutoKaggle's private `AUTOKAGGLE_BOLD_REGISTRY_URL` as `https://europe-west2-bold-d7ff2.cloudfunctions.net/boldApi/v1/register_benchmark`, and have it send each researcher's own approved acting token. Pending eligible releases can then retry. Do not extend a read-only token's permissions in code.

To check reminders with the local demo site running, run:

```sh
GCLOUD_PROJECT=demo-bold-os FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node tests/problem-reminders.emulator.cjs
npx bombadil browser test --headless --time-limit 65s --exit-on-violation http://localhost:8150/problem-new.html tests/bombadil/problem-onboarding.ts
```

The reminder test uses the emulator Slack outbox. It checks the intended recipient, concurrent delivery, the next weekly notice, and the stop condition. The Bombadil test signs in with a demo account, completes the form, and checks the saved problem and verifier action.

A problem that builds a benchmark skips verifier reminders. If its purpose changes back, the submitter can select **Remind me to add a verifier**. Project choices include the benchmark purpose so that the project form can inherit it. The past-paper form only needs the problem ID and title.

### Earlier Lite sessions and the handoff API

This section applies to older clients that use email sign-in. The current Problem Bank page opens the native verifier editor. Keep this API available for existing links until their owners finish their work.

This integration is off by default. To turn it on, in this order:

1. Deploy the TTL policy that deletes unused codes: `firebase deploy --only firestore:indexes` (`verifierHandoffs.expireAt`).
2. Make a dedicated BOLD OS token for Lite, with acting approved by a PI or admin. Give the raw token only to whoever runs Lite's backend, for its private configuration; never in a chat or a repository. Keep Lite's credential for general reads separate. When you rotate it, revoke the old one.
3. Put `BOLD_LINKED_VERIFIER_HANDOFF_ENABLED=true` and `BOLD_LINKED_VERIFIER_SERVICE_TOKEN_SHA256` (the token's lowercase SHA-256 digest; not a secret) in `functions/.env.bold-d7ff2`.
4. Deploy `firebase deploy --only functions:benchmarkRegistry,functions:boldApi`.
5. Release the matching Lite version with the token in its backend configuration.
6. Test one transfer on a test problem, then archive it. Existing sessions that use each member's own acting token continue through `register_benchmark`.

Once a session is linked, the member gets a Slack message (`verifier-session`, in pilot until switched live in Settings › Features), and the problem page lists its linked sessions. Whoever linked one, a PI or an admin can unlink it; Lite then can't return a verifier through it. The service token is limited to 600 requests a minute and each member to 60. It doesn't depend on whoever made it still being in the BOLD Slack, as it acts only as the member who claimed each session.

| Operation | Request | Result |
| --- | --- | --- |
| Callable `benchmarkRegistry` | `{action:"issue_verifier_handoff", problem_id, project_id?, project_board?}` with a member’s Slack sign-in | `{handoff, expires_at}`. Lite receives the one-time code in the URL fragment. The member has ten minutes to claim it. |
| `POST /v1/claim_verifier_handoff` | `{handoff, email, session_id}` from the Lite backend after email verification | `{problem_id, project_id, project_board, session_id}`. Empty project fields mean no project was selected. A retry with the same code, verified email and session returns the same destination. |
| `POST /v1/register_linked_verifier` | `{registration}` from the Lite backend, with the claimed session, problem and optional project | The registry checks the declared research data validation and human approval for that exact release, then returns its receipt. A duplicate request returns the original receipt. BOLD OS records the initiating member. |

Both REST routes use the dedicated token in the Authorization header. Neither route logs the submitted code or request body. The server stores the code digest and a private binding for the session. An expired unused code can be replaced by reopening Lite from the problem. Marking a problem as building a benchmark or archiving it stops new verifier releases. Existing release receipts remain available.

The `tests/verifier-handoff.emulator.cjs` integration test needs the local demo project's Firestore and Functions emulator addresses and `BOLD_TEST_LITE_TOKEN_FILE`, a local file containing a disposable credential with the prefix `bold_local_verifier_`. Approve the fixture credential in the emulator and configure its digest as above. Use `GCLOUD_PROJECT=demo-bold-os`.

## AutoAstra worker handoff

The server stores requests in the private `autoastraBaselineJobs` collection. A request captures the original problem submitter's address from the server. The website shows the status on the selected release. A worker can claim a request after an operator assigns compute. On completion, the website shows the development and final scores, metric, direction, run ID and frozen candidate digest. The AutoAstra worker delivers the detailed report by email. The displayed scores describe the measured baseline. Email delivery has its own status in AutoAstra.

Workers use the existing `benchmarkRegistry` Firebase callable with a Slack-signed-in PI or admin identity. The operator runs the separate AutoAstra CLI. No worker credential belongs in the browser or the evaluator repo.

| Action | Fields | Result |
| --- | --- | --- |
| `request_baseline` | `benchmark_id` | Request status. Retrying uses the existing request. |
| `claim_baseline` | `benchmark_id`, `claim_key` | The pinned release and private recipient. A claim takes a new random 32-byte key as lowercase hex. Reuse the same key and operator account to resume. |
| `finish_baseline` | `benchmark_id`, `claim_key`, `summary` | Completed status. Repeating the same result succeeds. Another worker or a different result is rejected. |
| `fail_baseline` | `benchmark_id`, `claim_key`, `reason` | Failed status, with the one-line reason (up to 500 characters) shown on the release. Repeating it succeeds. Anyone who may request can then request again, which starts a new job. |
| `cancel_baseline` | `benchmark_id` | No request. The submitter can cancel a pending request; a PI or admin can cancel a pending or claimed one (a crashed run, or a lost claim key). A finished baseline stays. A cancelled worker can no longer report. |

The finite-score summary requires `run_id` (32 lowercase hex characters), `candidate_sha256` (64 lowercase hex characters), `development_fitness`, `final_fitness`, `metric` and `direction` (`minimize` or `maximize`). The worker owns compute assignment and email delivery. The OS checks roles and release eligibility before a request, claim or first result. The owning worker can finish or fail a run it claimed even if the problem was archived meanwhile, and acknowledge an identical saved result after that. A request alone spends no compute. Keep the claim key in private worker storage across restarts.
