# Automatic Project Work Tracking, Workload & Meeting Summaries

Design specification for tracking who is working on each project, how hard they are working, cross-project weekly hours (overworking / underworking), and automatic presentable meeting summaries in BOLD.OS.

**Status:** Draft for review (2026-12-19)

---

## 1. Problem Statement, Goals & Core Principles

### The Problem
In weekly meetings we often conclude *"our projects are understaffed"*, without knowing **how understaffed they actually are** or **why**:
- We have no objective visibility into how much work each individual actually did on a project this week.
- We cannot easily tell whether a project is slow because its contributors are genuinely **overloaded across multiple projects** (e.g., working 120%+ of full-time expectations) or because contributors are **under-delivering** relative to their commitments and full-time expectations (e.g., effectively working 30–50% of full-time).

### Goals & Core Principles
1. **Zero self-reporting.** No manual timesheets, no weekly check-in forms, no asking members to report hours or write updates. Everything emerges automatically from observable work artifacts and telemetry.
2. **Decision-ready visuals for meetings (two core histograms + `% of full-time expectations`).**
   - **Per-project meeting histogram:** shows each member's actual work/contribution this week (observed hours vs. declared project commitment, plus GitHub & token activity) alongside the **project's staffing gap** (`actual FTE / committed FTE`).
   - **Cross-project `% of full-time expectations` histogram:** stacks each person's work across *all* projects to show whether they effectively worked **`X%` of their full-time expectation** (e.g., 40 h/wk = 100% FTE), plus a lab-wide distribution and per-project staffing comparison.
3. **Anchored on tokens, GitHub metrics, and scheduled meetings.** Real effort is captured automatically from three objective sources:
   - **GitHub activity** across BOLD.OS-linked project repositories (commits, PRs, code reviews, issues, filtered diffs, timestamps) — plus BOLD.OS Work Board cards.
   - **LLM / coding-agent token usage & session timestamps** from both **central lab APIs/proxies** (`llm.bold-lab.ai`, shared org keys, BOLD.OS Jude runs) and **local coding agents** (Claude Code, Codex, Cursor, Antigravity).
   - **Meeting attendance** automatically credited from BOLD.OS's existing recurring meetings: project weekly meetings (`ws.meeting`), supervision meetings (`studies/{email}.meeting`), and recurring lab meeting series (`eventSeries` where `kind === 'meeting'`), union-merged so overlapping work isn't double-counted.
4. **Transparent evidence, never a black-box score.** Every derived metric (estimated active hours, `% of full-time`, workload status, meeting summary bullet) links back to the underlying PRs, commits, reviews, token breakdown, and session counts.
5. **Scoped visibility & privacy.**
   - **Project level:** anyone who can view a project (`seesProject(pid)`) sees its weekly meeting summaries, per-project contribution histogram, and project-scoped effort metrics.
   - **Cross-project level:** a person's total weekly hours across all projects, `X% of full-time expectations`, external-repo hours, and overworking / underworking flags are visible only to **themselves, PIs/admins, and their supervisors**.
6. **Aligned with BOLD.OS conventions (`AGENTS.md`).**
   - Prompts live on the site as reviewable Jude Prompts (`functions/prompt-list.js`), not hardcoded.
   - Workload thresholds and full-time expectations live in Firestore (`settings/workload`), editable by PIs/admins on `settings.html`.
   - Any user-triggered action that posts outside BOLD.OS (e.g., sharing a summary to Slack) asks first via `BOLD.confirmAction`.
   - New Slack notifications start in **pilot** (`pilotSlack` + `PILOTS`).
   - All callables use the `onCall` wrapper in `functions/index.js` so `View as` works consistently.

---

## 2. Existing Building Blocks on `main`

This design builds directly on systems already shipped in BOLD.OS:

| Existing system | Location | How we reuse it |
|---|---|---|
| Declared member commitments (`roles`, `hoursPerWeek`) | `projectWorkspaces/{pid}/commitments/{email}`, `functions/project-commitment.js` | Baseline for comparing **observed active hours vs. committed `hoursPerWeek`** per project and in total across all projects. |
| GitHub App & user identity mapping | `GITHUB_APP`, `githubLinks/{email}`, `functions/index.js` (`projectWork`) | Already reads `bold-lab-ai` repos (`Contents: read`, `Issues: read`, `Pull requests: read`) and maps GitHub logins to BOLD emails. |
| Project work boards & activity | `projectWorkspaces/{pid}/work`, `projectWorkspaces/{pid}/activity` | Complements GitHub with board cards moved/completed and project milestones. |
| Token-authenticated telemetry ingestion | `functions/gpu-servers.js` (`gpuHeartbeat`, `gpuTokens/{sha256}`) | Proven security pattern (hashed bearer tokens, strict payload clamping, rate limiting) for local coding-agent telemetry. |
| Jude LLM ladder & reviewable prompts | `functions/bold-llm.js`, `functions/sofya.js`, `functions/prompt-list.js` | Powers automatic meeting summaries (Sofya → Claude fallback + deterministic rule-based fallback), with the prompt editable on `prompts.html`. |
| Member timezone & supervision metadata | `functions/local-time.js`, `studies/{email}`, `members/{email}` | Local time for off-hours/weekend overwork detection; supervisor lookup for workload visibility. |

---

## 3. System Architecture

```mermaid
flowchart LR
  subgraph Sources["Automatic Signals (Zero Self-Reporting)"]
    GH["GitHub App\n(PRs, commits, reviews, diffs)"]
    BOARD["BOLD.OS Board & Activity\n(work cards, reviews)"]
    CENTRAL["Central LLM APIs / Proxy\n(llm.bold-lab.ai, org keys, Jude builds)"]
    LOCAL["Local Agent Reporter\n(Claude Code, Codex, Cursor, Antigravity)"]
  end

  subgraph Ingest["Ingestion & Storage (Server-Only)"]
    SYNC_GH["syncProjectGithubMetrics\n(scheduled)"]
    SYNC_TOK["syncCentralTokenUsage\n(scheduled)"]
    HB["workTelemetryHeartbeat\n(HTTPS endpoint)"]
    RAW["githubDaily & workTelemetryRaw"]
  end

  subgraph Compute["Rollup & Summarisation"]
    ROLLUP["computeWorkloadRollups\n(session-stitching + dedup)"]
    SUM["generateMeetingSummaries\n(Sofya -> Claude -> rules)"]
  end

  subgraph Views["Firestore Read Models & UI"]
    PM["projectWorkspaces/{pid}/weeklyMetrics\n& summaries/{weekKey}"]
    MM["memberWeeklyMetrics/{weekKey}_{email}"]
    UI_PROJ["project.html -> Progress tab\n+ Full-screen Present Mode"]
    UI_PROF["profile.html -> My Workload\n+ Reporter Setup"]
    UI_LAB["people.html -> Workload tab\n(PIs / admins / supervisors)"]
  end

  GH --> SYNC_GH --> RAW
  BOARD --> ROLLUP
  CENTRAL --> SYNC_TOK --> RAW
  LOCAL --> HB --> RAW
  RAW --> ROLLUP
  ROLLUP --> PM --> UI_PROJ
  ROLLUP --> MM --> UI_PROF
  MM --> UI_LAB
  RAW --> SUM
  PM --> SUM --> PM
```

---

## 4. Data Model (Firestore)

All metric, raw telemetry, and summary collections are **written exclusively by Cloud Functions** (`allow write: if false` in `firebase/firestore.rules`).

### 4.1 `workTokens/{sha256}` (Server-only)
Personal bearer tokens (`bold_work_<random>`) for a member's local coding-agent reporter(s). Mirrors `gpuTokens/{sha256}`.

```json
{
  "email": "alice@example.invalid",
  "label": "MacBook Pro",
  "prefix": "bold_work_7f3a",
  "createdAt": 1766130000000,
  "lastUsedAt": 1766136000000,
  "revoked": false,
  "toolsSeen": ["claude-code", "codex"]
}
```

### 4.2 `workTelemetryRaw/{docId}` (Server-only, 90-day retention)
Idempotent daily buckets keyed by `${email}_${day}_${sourceHash}` (where `day` is `YYYY-MM-DD` UTC and `sourceHash` hashes `source + tool + model + repoKey`). Never stores prompts, file paths, or code.

```json
{
  "email": "alice@example.invalid",
  "day": "2026-12-19",
  "weekKey": "2026-W51",
  "source": "local",              // "local" | "central" | "bold-os"
  "tool": "claude-code",          // "claude-code" | "codex" | "cursor" | "antigravity" | "jude" | "api"
  "endpointHost": "api.anthropic.com",
  "model": "claude-sonnet-4-6",
  "repoKey": "bold-lab-ai/proj-alpha", // or "ext:9a4f2c1b" (hashed external repo) or "unassigned"
  "pid": "card-123",              // resolved project workspace id, or "" if external/unlinked
  "tokens": {
    "input": 420000,
    "output": 85000,
    "cacheRead": 3100000,
    "cacheWrite": 190000,
    "reasoning": 12000
  },
  "humanTurnMinutes": [540, 543, 548, 555, 610, 614], // UTC minute-of-day (0..1439) for human-triggered turns
  "autonomousMinutes": 45,        // unattended agent loop duration (tracked separately from human hours)
  "updatedAt": 1766136000000
}
```

### 4.3 `projectWorkspaces/{pid}/githubDaily/{day}` (Server-only)
Daily GitHub snapshot per linked repository & contributor for a project.

```json
{
  "day": "2026-12-19",
  "weekKey": "2026-W51",
  "repos": ["bold-lab-ai/proj-alpha"],
  "byMember": {
    "alice@example.invalid": {
      "commits": 6,
      "prsOpened": 1,
      "prsMerged": 1,
      "prsReviewed": 2,
      "reviewComments": 5,
      "issuesClosed": 1,
      "linesAdded": 412,
      "linesDeleted": 118,
      "eventMinutes": [562, 620, 845, 910]
    }
  },
  "artifacts": [
    {
      "kind": "pr",               // "pr" | "commit_group" | "issue" | "review"
      "ref": "bold-lab-ai/proj-alpha#42",
      "url": "https://github.com/bold-lab-ai/proj-alpha/pull/42",
      "state": "merged",
      "author": "alice@example.invalid",
      "reviewers": ["bob@example.invalid"],
      "title": "Add sparse attention benchmark harness",
      "summary": "Implements batched eval loop and adds regression tests.",
      "filesChanged": 7,
      "additions": 310,
      "deletions": 45,
      "at": 1766135000000
    }
  ],
  "syncedAt": 1766136000000
}
```

### 4.4 `projectWorkspaces/{pid}/weeklyMetrics/{weekKey}` (Readable by `seesProject(pid)`)
Per-project weekly rollup (`weekKey`: ISO week `YYYY-Www`), combining GitHub + tokens + board cards + commitments.

```json
{
  "weekKey": "2026-W51",
  "windowStart": 1765756800000,
  "windowEnd": 1766361599999,
  "updatedAt": 1766137000000,
  "totals": {
    "committedHours": 42,
    "observedHours": 38.5,
    "staffingDeliveryPct": 92,      // round(observedHours / committedHours * 100)
    "committedFte": 1.05,           // committedHours / defaultCapacityHours (40)
    "observedFte": 0.96,            // observedHours / defaultCapacityHours (40)
    "activeMembers": 4,
    "totalMembers": 5,
    "commits": 24,
    "prsMerged": 5,
    "prsOpen": 3,
    "prsReviewed": 7,
    "cardsDone": 4,
    "tokens": { "input": 1800000, "output": 390000, "cacheRead": 14200000, "cacheWrite": 620000, "reasoning": 95000, "effective": 2631000 }
  },
  "members": {
    "alice@example.invalid": {
      "name": "Alice",
      "roles": ["Leader"],
      "committedHours": 20,
      "observedHours": 18.2,
      "commitmentPct": 91,          // round(observedHours / committedHours * 100)
      "activeDays": 5,
      "github": { "commits": 11, "prsOpened": 2, "prsMerged": 2, "prsReviewed": 3, "reviewComments": 7, "issuesClosed": 2, "linesAdded": 840, "linesDeleted": 210 },
      "board": { "cardsDone": 2, "cardsMoved": 3 },
      "tokens": { "input": 910000, "output": 210000, "cacheRead": 7400000, "cacheWrite": 320000, "reasoning": 48000, "effective": 1348000 },
      "autonomousMinutes": 60,
      "telemetry": { "githubLinked": true, "tokenReporterActive": true }
    }
  }
}
```

### 4.5 `projectWorkspaces/{pid}/summaries/{weekKey}` (Readable by `seesProject(pid)`)
Generated meeting summary ready for the Progress tab and full-screen Present Mode.

```json
{
  "weekKey": "2026-W51",
  "windowStart": 1765756800000,
  "windowEnd": 1766361599999,
  "generatedAt": 1766137500000,
  "generatedBy": "schedule",       // "schedule" | "manual"
  "writer": "sofya",               // "sofya" | "claude" | "rules"
  "model": "Qwen/Qwen3.8-27B-FP8",
  "teamOverall": {
    "headline": "Landed the sparse attention benchmark harness and cleared 5 PRs ahead of evaluation.",
    "highlights": [
      { "text": "Merged batched evaluation harness and regression tests for sparse attention.", "refs": ["bold-lab-ai/proj-alpha#42"] },
      { "text": "Resolved OOM bottleneck on 8-GPU sweep scripts.", "refs": ["bold-lab-ai/proj-alpha#45"] }
    ],
    "attention": [
      { "kind": "stale_pr", "text": "PR #39 (Data loader refactor) has been waiting for review for 4 days.", "ref": "bold-lab-ai/proj-alpha#39" },
      { "kind": "inactive_member", "text": "No GitHub or token activity observed from Dave this week (committed 5 h/wk).", "email": "dave@example.invalid" }
    ]
  },
  "members": [
    {
      "email": "alice@example.invalid",
      "name": "Alice",
      "roles": ["Leader"],
      "summary": "Drove the benchmark harness implementation and reviewed data pipeline fixes.",
      "accomplishments": [
        { "text": "Built and merged the sparse attention benchmark harness.", "refs": ["bold-lab-ai/proj-alpha#42"] },
        { "text": "Reviewed 3 PRs across training and eval scripts.", "refs": ["bold-lab-ai/proj-alpha#43", "bold-lab-ai/proj-alpha#45"] }
      ]
    }
  ]
}
```

### 4.6 `memberWeeklyMetrics/{weekKey}_{email}` (Restricted read: self, PIs/admins, supervisors)
Cross-project weekly workload rollup per person.

```json
{
  "weekKey": "2026-W51",
  "email": "alice@example.invalid",
  "name": "Alice",
  "role": "PhD student",
  "supervisors": ["pi@example.invalid"], // denormalized from studies/{email}.people + members/{email}.contactEmail for rules & queries
  "updatedAt": 1766137000000,
  "capacityHours": 40,             // Full-time expectation (h/wk) for this member's role/FTE
  "totalCommittedHours": 35,
  "totalObservedHours": 51.4,
  "rolling4wkHours": 49.2,
  "fullTimePct": 129,              // round(totalObservedHours / capacityHours * 100) — "effectively worked X% of full-time expectations"
  "rolling4wkFullTimePct": 123,    // round(rolling4wkHours / capacityHours * 100)
  "committedFullTimePct": 88,      // round(totalCommittedHours / capacityHours * 100)
  "activeDays": 6,
  "offHoursMinutes": 240,          // local time 22:00–06:00 (from functions/local-time.js)
  "weekendMinutes": 310,
  "tokens": { "input": 2100000, "output": 490000, "cacheRead": 18500000, "cacheWrite": 800000, "reasoning": 110000, "effective": 3150000 },
  "github": { "commits": 19, "prsMerged": 4, "prsReviewed": 5, "linesAdded": 1420, "linesDeleted": 380 },
  "projects": [
    { "pid": "card-123", "title": "Sparse Attention", "committedHours": 20, "observedHours": 28.4, "tokensEffective": 1800000, "commits": 11, "prsMerged": 2, "prsReviewed": 3 },
    { "pid": "card-456", "title": "Verifier Eval", "committedHours": 15, "observedHours": 19.0, "tokensEffective": 1100000, "commits": 8, "prsMerged": 2, "prsReviewed": 2 }
  ],
  "externalBucket": {
    "observedHours": 4.0,
    "tokensEffective": 250000,
    "reposCount": 2
  },
  "telemetry": {
    "githubLinked": true,
    "localReporterActive": true,
    "centralActive": true,
    "lastHeartbeatAt": 1766136000000
  },
  "workloadFlag": "overworking",   // "overworking" | "on_track" | "underworking" | "incomplete_telemetry"
  "overCommitted": false,          // true when totalCommittedHours > capacityHours * 1.1
  "flagReasons": [
    "Observed 51.4 h this week (4-week avg 49.2 h vs 40 h target)",
    "Active 6 of 7 days (5.2 h on weekend)"
  ]
}
```

### 4.7 `settings/workload` (PI/admin writable, server-readable)
All tunable parameters live in Firestore so PIs/admins adjust them on `settings.html` without code changes:

```json
{
  "defaultCapacityHours": 40,
  "capacityByRole": { "PhD student": 40, "Postdoc": 40, "Research Scientist": 40, "Master student": 25, "Visiting": 30 },
  "overworkHoursRatio": 1.2,       // e.g. > 48 h/wk for a 40 h capacity
  "overworkConsecutiveWeeks": 2,
  "overworkActiveDays": 6,
  "overworkOffHoursPerWeek": 6,
  "underworkFullTimePct": 50,      // observed < 50% of full-time expectation over 4-wk rolling window
  "underworkCommitmentRatio": 0.4, // or observed < 40% of declared commitment over 2 weeks
  "sessionGapMinutes": 20,
  "isolatedCommitCreditMinutes": 15,
  "effectiveTokenWeights": { "input": 1.0, "output": 1.0, "reasoning": 1.0, "cacheWrite": 0.1, "cacheRead": 0.02 },
  "summaryLeadHoursBeforeMeeting": 2,
  "centralHosts": ["llm.bold-lab.ai"]
}
```

---

## 5. Algorithms & Metric Definitions

All metric calculation logic lives in a pure, zero-dependency module (`functions/work-metrics.js`) covered by unit tests (`tests/work-metrics.test.cjs`).

### 5.1 Active Hours Estimation (Session-Stitching)
Raw token counts and raw lines of code do not equal hours worked. Instead, we reconstruct working sessions directly from **human-initiated event timestamps**:

1. **Event sources**:
   - Local coding-agent `humanTurnMinutes` (each prompt sent by the human, not autonomous background loops).
   - GitHub commit author timestamps, PR create/update/review/comment timestamps, and issue comment timestamps.
   - BOLD.OS Work Board card move/comment timestamps.
2. **Session clustering**:
   - Sort timestamps ascending.
   - Consecutive timestamps within `sessionGapMinutes` (default **20 min**) merge into one continuous interval `[t_start, t_end]`, plus a small tail buffer (5 min) on the final event of a burst.
   - An isolated single GitHub commit/PR event with no nearby agent turns receives `isolatedCommitCreditMinutes` (default **15 min**), bounded so it never overlaps adjacent sessions.
3. **Autonomous agent separation**:
   - Long unattended agent loops (e.g., an agent running tests overnight with no human turns for > 15 min) are counted under `autonomousMinutes` and `tokens`, **never** added to human `observedHours`, preventing false overwork alarms.
4. **Cross-project non-double-counting**:
   - Each event carries its `pid` (or `'external'`).
   - Total person hours are computed by merging the union of all intervals across all projects first (so working on two repos in the same hour never yields 2 hours of wall-clock time).
   - Where two projects overlap within the same merged interval, that interval's minutes are split proportionally by event count between them.

### 5.2 Token Effective Weighting & Deduplication
- **Raw breakdown preserved**: `input`, `output`, `cacheRead`, `cacheWrite`, `reasoning` are always stored and inspectable.
- **Effective tokens**: because prompt caching can produce 10–50× `cacheRead` volume, rollups compute:
  `effective = input + output + reasoning + 0.1 * cacheWrite + 0.02 * cacheRead`
  (weights configurable in `settings/workload`).
- **Central vs. Local deduplication**:
  - When a local coding agent reports `endpointHost` matching any host in `settings/workload.centralHosts` (e.g., `llm.bold-lab.ai`), its **turn timestamps** and **`repoKey` → `pid` attribution** are kept, while its token counts are tagged `dedupCentral: true` and skipped when summing totals if a central record already exists for `(email, day, model)` — avoiding double-counting.

### 5.3 Filtered GitHub Metrics
- **Noise exclusion**: ignore additions/deletions from lockfiles (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `uv.lock`, `poetry.lock`, `Cargo.lock`), minified bundles (`*.min.js`, `*.min.css`), binary assets, and Jupyter notebook embedded outputs.
- **Identity matching**: resolve GitHub `author.login` through `githubLinks`, falling back to commit email matching `people`/`members`. Exclude bots (`*[bot]`, `dependabot`, `github-actions`).
- **Co-authored commits**: commits with `Co-Authored-By:` credit human co-authors in BOLD (excluding AI co-author trailers like `Claude` / `Codex` / `Copilot`, which are tracked via token telemetry instead).

### 5.4 `% of Full-Time Expectations` & Overworking / Underworking Classification
Every member has an expected weekly full-time baseline `capacityHours` (default `40 h/wk` for full-time roles, configurable by role in `settings/workload.capacityByRole` with optional per-person FTE override in `members/{email}` for part-time members).

From this we compute two headline ratios each week (and over a 4-week rolling average):
- **`fullTimePct`** = `round((totalObservedHours / capacityHours) * 100)` — answers *"is this person effectively working `X%` of their full-time expectation?"*
- **Project `staffingDeliveryPct`** = `round((projectObservedHours / projectCommittedHours) * 100)` and **`observedFte`** = `projectObservedHours / defaultCapacityHours` — answers *"how understaffed is this project in reality vs. on paper?"*

Evaluated weekly per member using the current week and the trailing 4-week window:

| Flag | Condition | Notes |
|---|---|---|
| `incomplete_telemetry` | `!telemetry.githubLinked` **or** (no local reporter heartbeat in 14 days **and** no central token activity in 14 days) AND `fullTimePct < underworkFullTimePct` | Never label someone "underworking" just because their telemetry isn't connected yet. Surface a prompt on their profile to connect it. |
| `overworking` | Any of: (1) `fullTimePct > overworkHoursRatio * 100` (e.g. > 120% FTE = 48 h/wk) for `overworkConsecutiveWeeks` (or single-week spike > 140% FTE), (2) `activeDays >= overworkActiveDays` for 2+ consecutive weeks, or (3) `offHours + weekend > overworkOffHoursPerWeek` for 2+ consecutive weeks | Also tracks `overCommitted: true` separately when declared `committedFullTimePct > 110%`. |
| `underworking` | Telemetry is active (`githubLinked` + recent token/GitHub source connected), `capacityHours > 0`, and `rolling4wkFullTimePct < underworkFullTimePct` (e.g. < 50% of full-time expectation, or < 40% of declared commitment) with current week also below threshold | Always displays `flagReasons` and links to the person's project breakdown so supervisors have context (e.g., holiday, conference travel, paper reading week). |
| `on_track` | Otherwise | Healthy range (typically ~70–120% of full-time expectation). |

---

## 6. Automatic Meeting Summaries & Presentation Mode

### 6.1 Scheduling & Triggering
- `generateScheduledMeetingSummaries` runs hourly (`0 * * * *`, `Europe/London`).
- For every active project (`ongoing` or `submission`) with a configured `ws.meeting`, if the next meeting occurrence is within `summaryLeadHoursBeforeMeeting` (default **2 hours**) and no summary has been generated for the current cycle yet, it refreshes GitHub metrics, runs rollup, and generates the summary.
- For active projects without a scheduled `ws.meeting`, summaries generate weekly on Monday morning (06:00 London).
- Project editors (`canEdit`: submitter, authors, PIs, admins) can also click **Refresh summary** on demand (rate-limited to once every 10 minutes per project).

### 6.2 Grounded LLM Prompt (Reviewable Content)
- Registered in `functions/prompt-list.js` as `sofya-meeting-summary` (group: `'Projects and problems'`), starter text in `functions/prompts/sofya-meeting-summary.md`, editable via proposals on **Jude › Prompts** (`prompts.html`).
- Runs through BOLD's existing model ladder (`Sofya → Claude`), enforcing JSON schema output (`teamOverall`, `members[]`), with a **deterministic rule-based fallback** that formats grouped PRs/commits/cards cleanly if no LLM answers.
- **Anti-hallucination grounding rules**:
  - Every highlight and per-member accomplishment must cite at least one concrete artifact reference (`owner/repo#42`, commit SHA, or board card `#123`) present in the input payload.
  - Never invent work for members with zero observed artifacts; report factually that no GitHub/token activity was observed in the window.
  - Neutral, constructive tone — summaries report what happened and what needs attention, without shaming language.

### 6.3 Presentation Mode (In-Meeting Deck)
Clicking **Present** on a project's Progress tab opens a full-screen, keyboard-navigable (`←` / `→` / `Esc`) slide view styled with `bold.css` tokens (both Light and Dark themes):
1. **Slide 1 — Team Overall & Staffing Reality**:
   - Project title, week/meeting dates, headline, and 3–5 linked highlights.
   - **Staffing summary strip**: `Observed FTE vs. Committed FTE` (e.g., `0.48 FTE actual vs. 1.05 FTE committed · 46% delivered`), plus `PRs merged`, `Commits`, `Reviews`, `Effective tokens`, and **Needs attention** callouts.
2. **Slide 2 — Weekly Contribution Histograms (Per Member)**:
   - **Histogram 1 — Hours Worked vs. Committed (per member)**: vertical/horizontal bar per project member showing observed hours this week against a tick mark for their declared `hoursPerWeek` (plus optional 4-week sparkline/toggle).
   - **Histogram 2 — Output & Token Intensity (per member)**: side-by-side / toggleable bar chart of **Effective tokens** and **GitHub output** (PRs merged + commits + reviews) per member so the room sees *both* time and concrete throughput at a glance.
3. **Slides 3..N — Member Breakdown**: each active member (1–2 per slide depending on bullet count) with role badge, effort bar (`Observed h vs. Committed h · PRs · Commits · Reviews · Tokens · Active days`), and linked accomplishments.
4. **Final Slide — Open PRs & Blockers**: PRs currently waiting on review (with age & requested reviewers) and open board cards in `Waiting for review` / `In progress`.

### 6.4 Optional Sharing (Automations Ask First)
- **Copy for meeting notes**: copies clean Markdown to clipboard (`BOLD.copyBoxHtml` / copy action).
- **Post to Slack channel**: gated behind `BOLD.confirmAction({ title, effects: ['Post this week’s summary in #proj-…'], always: true })`, routed through `pilotSlack` under new pilot key `meeting-summaries` in `PILOTS`.

---

## 7. Local Coding-Agent Reporter (`bold-work-reporter`)

A zero-dependency Node script (distributed in `scripts/bold-work-reporter.mjs` and documented on `profile.html`) that members install once via a one-line command (macOS LaunchAgent / Linux systemd timer / cron, or triggered by a Claude Code `Stop` hook):

- **Supported adapters (extensible)**:
  - **Claude Code**: reads `~/.claude/projects/*/*.jsonl` (`timestamp`, `cwd` → git remote, `message.model`, `message.usage.{input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens}`).
  - **Codex**: reads `~/.codex/sessions/**/*.jsonl`.
  - **Cursor / Antigravity**: pluggable adapter reading local session token logs / usage exports where available.
- **Privacy guarantees**:
  - **Never** reads or transmits prompt text, assistant output, diffs, or file names.
  - **Repo mapping**: runs `git remote get-url origin` on the session's `cwd`.
    - If it matches a `bold-lab-ai/*` repo (or any repo URL registered on a BOLD.OS project), sends `owner/repo`.
    - Otherwise, hashes the remote URL locally with a per-user salt and sends `ext:<8-hex>` — so external/personal repo names stay private while their hours and tokens still count in `externalBucket`.
- **Authentication & reliability**:
  - Uses `Authorization: Bearer bold_work_...` generated from `profile.html`.
  - Tracks a local watermark file (`~/.bold-os/work-reporter-state.json`) and sends idempotent daily upserts, so offline laptops sync seamlessly on reconnect without duplicating counts.

---

## 8. Security Rules & API Surface

### 8.1 Firestore Rules (`firebase/firestore.rules`)
```js
// Under match /projectWorkspaces/{cardId}:
match /weeklyMetrics/{weekKey} {
  allow read: if seesProject(cardId);
  allow write: if false;
}
match /summaries/{weekKey} {
  allow read: if seesProject(cardId);
  allow write: if false;
}

// Cross-project workload (restricted: self, PIs/admins, or listed supervisor):
match /memberWeeklyMetrics/{docId} {
  allow read: if isSignedIn() && (
    hasFullWrite() ||
    resource.data.email == email().lower() ||
    email().lower() in resource.data.get('supervisors', [])
  );
  allow write: if false;
}

// Server-only collections:
match /workTokens/{id} { allow read, write: if false; }
match /workTelemetryRaw/{id} { allow read, write: if false; }
```

> **Note on supervisors:** `supervisors` on `memberWeeklyMetrics` is populated server-side from `studies/{email}.people` (PhD/Master supervisors) and `members/{email}.contactEmail` (point of contact). A `Supervisor` role on a single project grants access to that *project's* `weeklyMetrics` and `summaries`, not the person's private cross-project rollup, unless they are also a PI/admin or the person's academic supervisor.

### 8.2 Cloud Functions

| Function | Type | Access | Purpose |
|---|---|---|---|
| `workTelemetryHeartbeat` | `onRequest` (POST) | Bearer `bold_work_...` (SHA-256 lookup in `workTokens`) | Validates, clamps, rate-limits, and upserts daily metadata buckets into `workTelemetryRaw`. |
| `workTelemetryToken` | `onCall` | Any signed-in member (self only) | `list`, `create` (returns raw token once), `revoke` personal reporter tokens. |
| `syncProjectGithubMetrics` | `onSchedule` (every 2h) | Server (`GITHUB_APP`) | Incremental sync of commits, PRs, reviews, diffs for all active projects' linked repos into `githubDaily`. |
| `syncCentralTokenUsage` | `onSchedule` (hourly) | Server | Pulls per-user token usage from `llm.bold-lab.ai` / configured org APIs into `workTelemetryRaw`. |
| `computeWorkloadRollups` | `onSchedule` (hourly) | Server | Runs `work-metrics.js` (session-stitching, dedup, flags) to update `weeklyMetrics` and `memberWeeklyMetrics`. |
| `generateScheduledMeetingSummaries` | `onSchedule` (hourly) | Server (`ANTHROPIC_API_KEY`, `BOLD_LLM_KEY`) | Generates summaries ~2h before each project's `ws.meeting`. |
| `projectProgress` | `onCall` | `seesProject(pid)` for `get`; project editors for `refresh` / `shareSlack` | Reads/refreshes a project's weekly metrics & summary, or posts summary to Slack (pilot-gated). |
| `memberWorkload` | `onCall` | Self (`mine`); self/PI/admin/supervisor (`person`); PI/admin/supervisor (`lab`) | Serves personal, individual, and lab-wide cross-project workload views (respects `View as`). |
| `workloadSettings` | `onCall` | PIs & admins | Reads/updates `settings/workload` from `settings.html`. |

### 8.3 MCP Agent Support (`functions/api.js`)
- `project_summary` (read-only, gated by `seesProject`): lets a member's agent read the latest weekly summary for a project.
- `my_workload` (read-only, self only): lets a member ask their own agent about their weekly hours across projects — never exposes other people's cross-project metrics or emails.

---

## 9. UI Surfaces & Core Histograms

All charts are rendered with lightweight inline SVG using `bold.css` CSS custom properties (`--ink`, `--accent`, `--line`, `--surface`, status hues) — zero external charting libraries, full Light & Dark mode support.

### 9.1 The Two Primary Histograms
1. **Per-Project Weekly Contribution Histogram** (on `project.html` Progress tab & Present Mode Slide 2):
   - **Member Contribution Bars**: one bar per project member showing **Observed hours** (with a dashed/tick marker at their declared `hoursPerWeek`), plus a quick metric switcher (`Hours` | `Effective tokens` | `GitHub PRs & commits`) and a week switcher (`This week` | `4-week avg`).
   - **Project Staffing Bar**: compact header visual comparing `Total Observed Hours (Observed FTE)` vs. `Total Committed Hours (Committed FTE)` so the team immediately sees the true staffing gap.
2. **Lab-Wide `% of Full-Time Expectations` & Project Staffing Histograms** (on `people.html#workload`, plus a full-screen **Present** toggle for leadership/lab meetings):
   - **Histogram A — Individual `% of Full-Time Expectations` (Stacked Bar + Distribution)**:
     - **Distribution histogram** at top: counts of lab members falling into utilization bands (`<25%`, `25–50%`, `50–75%`, `75–100%`, `100–125%`, `>125%` of full-time expectations, plus `Telemetry incomplete`).
     - **Per-member stacked bar chart** below: each member sorted by `% of full-time` (this week or 4-week rolling avg), bar segments colour-coded by **project** (+ `Other / external`), with a vertical **`100% Full-Time`** reference line. Shows at a glance: *"Alice: 129% FTE (71% Sparse Attention, 48% Verifier Eval, 10% External)"* vs. *"Dave: 28% FTE"*.
   - **Histogram B — Project Staffing Reality (Across Projects)**:
     - One grouped bar per active project comparing **Committed FTE** vs. **Observed FTE** (with a ratio badge, e.g. `0.45 / 1.10 FTE · 41%`), immediately revealing which projects are actually understaffed and by how much.

### 9.2 Pages
1. **Project Page (`src/pages/project.html`, new `src/assets/js/pages/project-progress.js`)**:
   - New **Progress** tab beside Overview / Research / Conversations / Activity / Board.
   - Top bar: week picker (`2026-W51` etc.), `This week` / `4-week avg` toggle, **Present** button (opens full-screen deck), **Refresh** (greyed with tooltip for non-editors), **Post to Slack** (with `BOLD.confirmAction`).
   - Staffing summary strip + **Per-Project Weekly Contribution Histogram** + Team Overall card + Per-Member summary cards + compact effort table.
2. **Profile (`src/pages/profile.njk`, new `src/assets/js/pages/profile-workload.js`)**:
   - **Workload** section/tab: your own `% of full-time expectations` stacked bar across projects (+ `Other / external`), 4-week trend histogram, off-hours/weekend indicator, and status badge.
   - **Token reporter setup**: create/revoke `bold_work_...` token, one-line setup copy box (`BOLD.copyBoxHtml`), and live connection status (`Last synced 6 min ago · Claude Code, Codex`).
3. **Person Page (`src/pages/person.html`)**:
   - Shown only when viewer is self, PI/admin, or that person's supervisor: compact `% of full-time expectations` bar, 4-week trend, and per-project breakdown.
4. **Lab Workload View (`src/pages/people.html` → new `#workload` tab, `src/assets/js/pages/people-workload.js`)**:
   - Tab visible to PIs/admins (all members) and supervisors (their supervisees); greyed with reason tooltip for others.
   - Top **Present** button for leadership/lab staffing meetings + **Histogram A (`% of Full-Time Expectations`)** + **Histogram B (`Project Staffing Reality`)**.
   - Filter pills: `All`, `Overworking`, `On track`, `Underworking`, `Telemetry incomplete`.
   - Sortable table: Member, Active projects, Committed h/wk, Observed h/wk (this wk / 4-wk avg), `% of Full-Time`, Active days, Effective tokens, PRs/Commits/Reviews, Status badge — click a row to expand its per-project breakdown and `flagReasons`.
5. **Settings (`src/pages/settings.html`) & Prompts (`prompts.html`)**:
   - `Settings › Workload`: edit `capacityByRole`, `fullTimePct` overwork/underwork thresholds, and central hosts in `settings/workload`.
   - `Settings › Features`: `meeting-summaries` pilot toggle and testers.
   - `Jude › Prompts`: `sofya-meeting-summary` editable via standard site proposals.

---

## 10. Phased Rollout Plan

Each phase is shippable on its own as a clean PR with unit + emulator tests:

| Phase | Scope | Deliverable |
|---|---|---|
| **Phase 1: GitHub Collector & Project Metrics** | Pure `functions/work-metrics.js` (session-stitching, diff filtering, rollups) + unit tests; `syncProjectGithubMetrics` + `computeWorkloadRollups` (GitHub + Board signals); Firestore rules; `project.html` **Progress** tab showing per-member GitHub + observed vs. committed hours. | Projects immediately see objective weekly GitHub + Board progress per member with zero member setup. |
| **Phase 2: Automatic Meeting Summaries & Present Mode** | `sofya-meeting-summary` prompt in `prompt-list.js` + starter `.md`; `generateScheduledMeetingSummaries` + `projectProgress` (`refresh`, `shareSlack` pilot); full-screen **Present** deck UI on `project.html`. | Teams can open **Present** in every weekly meeting and walk through Team Overall → Member by Member automatically. |
| **Phase 3: Token Telemetry (Local + Central)** | `workTokens` + `workTelemetryToken` + `workTelemetryHeartbeat`; `scripts/bold-work-reporter.mjs` (Claude Code & Codex adapters first, then Cursor/Antigravity); `syncCentralTokenUsage` for `llm.bold-lab.ai` / shared proxies + dedup logic; setup UI on `profile.html`. | Full token counts + turn-level session timestamps dramatically sharpen active-hours accuracy and capture AI-assisted work. |
| **Phase 4: Cross-Project Workload & Overwork/Underwork** | `memberWeeklyMetrics` rollup + supervisor/PI/self rules; `memberWorkload` callable; `settings/workload` UI; personal workload view on `profile.html`, supervisor/PI **Workload** tab on `people.html` & `person.html`; MCP read tools. | Leadership and individuals see total weekly hours across all projects and spot overworking / underworking early. |
| **Phase 5 (Optional follow-up)** | Google Drive revision timestamps on BOLD-owned project Slides/Notes (`GOOGLE_OAUTH`), GPU job attribution, and opt-in weekly PI digest (pilot). | Captures non-code writing/slide work and compute runs automatically. |

---

## 11. Open Items to Confirm Before Phase 1 Implementation

1. **Central LLM proxy API (`llm.bold-lab.ai` / org accounts)**: What usage endpoint and per-user identifier does `llm.bold-lab.ai` (and any shared Anthropic/OpenAI org key setup) expose today? (Does not block Phases 1–2, needed before Phase 3's `syncCentralTokenUsage`.)
2. **GitHub App installation check**: Confirm `GITHUB_APP` on `bold-lab-ai` already has `Contents: read` and `Pull requests: read` across active project repos (noted as already granted in `docs/REFERENCE.md`).
3. **Default capacity & thresholds**: Confirm starting defaults for `settings/workload` (e.g., 40 h/wk full-time capacity, > 48 h/wk or 6+ active days/wk for 2 consecutive weeks = `overworking`, < 40% of declared commitment = `underworking`).
