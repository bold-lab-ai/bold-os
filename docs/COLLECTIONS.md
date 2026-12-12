# Collections: what they're made of

The inventory behind the shared collections (2026-12-12): every part a collection of BOLD.OS has, where it's shared today, and
what each one does that the others don't. It's the checklist for moving them onto one base: nothing in the last two tables
may be lost. Moving goes from the simplest: Experimental, Partnerships, Service desk, servers, skills, tools, How to, Events,
Problem Bank, Projects. How to add a collection is in AGENTS.md, Adding a list.

**Vanilla** is what `functions/collections.js` gives a collection described by its `fields` alone (Clusters is one). An
**extra** is what one collection adds to it. The aim: every collection is vanilla plus its extras, none a copy.

State: ✅ shared, in vanilla · 🟡 shared by some, or with collections named inside the shared code · ❌ not in vanilla.

## 1. The data and the server

| # | Part | State | What's missing |
|---|---|---|---|
| 1 | Description: one row says everything | ✅ | Extras plug in: a subclass of `Item` on the server (`functions/item-kinds.js`), `BoldLists.extend` in the page. A test fails if the shared code names a collection |
| 2 | The item's common fields (title, description, who and when) | 🟡 | `slug`, `name` or `id`; `name` for a title (servers, partnerships); emails with and without capitals |
| 3 | Field types: text, Markdown, link, number, date, choice, tick | 🟡 | People and projects are types now. Still to add, with the collection that first needs each: a file, a date range, a group, code, a position in the list |
| 4 | Checking what's saved | 🟡 | Vanilla's on the server; Partnerships, Experimental, the Service desk and servers also have theirs in the rules |
| 5 | Storage and its rule | 🟡 | One rule for `list_*`; each older collection has its own |
| 6 | Who sees an item | 🟡 | By the page only. Events also by group (`visibleTo`), hidden until released, and public when signed out |
| 7 | Who changes an item | 🟡 | Three ways today: whoever added it, PIs and admins at once and others by proposal (vanilla); anyone with Edit at once (servers, Partnerships); only by proposal (guides, skills, tools). It should be a setting |
| 8 | Adding, on probation | 🟡 | Events, How to, servers, Clusters. The rest add directly, or by proposal (skills, tools) |
| 9 | Changing and removing | 🟡 | Vanilla only. Seven others write from the page |
| 10 | Proposals on a branch | 🟡 | Two engines: by parts (guides) and whole (skills, tools, vanilla) |
| 11 | History, restoring, the changelog | 🟡 | Vanilla, guides, skills, tools. **None** for events, series, servers, the Service desk, Partnerships, Experimental |
| 12 | Hooks: when one is added, changed, released or removed | 🟡 | `checked`, `added`, `remove`, `people`, `visible`, `openTo` on `Item`. A change and a release still go through their collection’s own code |
| 13 | Telling people | ✅ | Whose it is hears of its comments and of changes proposed to it |
| 14 | Tags in its text | ✅ | |
| 15 | Search, the site's and the agents' | 🟡 | Vanilla has it. The Service desk and Experimental aren't searchable |
| 16 | Agents: read, add, change | 🟡 | Vanilla is read (`read_page`), commented on, added and changed. Nothing yet for the Service desk or Experimental |
| 17 | Viewed by, Used by | ✅ | Partnerships aren't counted |
| 18 | The Network (who added, edited, commented on what) | ✅ | Skills, guides and events have their own code for it, until they’re moved |
| 19 | Comments, and a conversation made from one | ✅ | One conversation about the item (`talk.js`), read by whoever sees it; also on events, series and servers. Guides keep theirs, on selected text. The others get it as they’re moved |

## 2. The list page

| # | Part | State | What's missing |
|---|---|---|---|
| 20 | Title, note, Add (greyed out with why), search | ✅ | Eight collections and the servers' page have their own |
| 21 | Filters | 🟡 | A choice field only. Projects filter by author and keyword, servers by model, each with a count and Clear filters |
| 22 | Tabs with counts | 🟡 | All and On probation only. Projects, problems, partnerships and servers have tabs by status |
| 23 | Views: list, grid | 🟡 | Problems add By objective and Graph |
| 24 | A row: title, marks, grey line, text | 🟡 | No button on a row (Join, I'm funded by this), no controls (Edit, Move up), no folds, no live cells |
| 25 | Groups, and the order | 🟡 | By title or by date; no order set by hand (the Service desk) |
| 26 | Something above the list | ✅ | `above`. The tools, servers and projects draw their own until they’re moved |
| 27 | Loading, empty, failed, no access | ✅ | |
| 28 | Where its rows come from | 🟡 | Firestore only. Projects and problems come from a server function (with a saved copy, and Load more); tools also from the API |

## 3. An item's page

| # | Part | State | What's missing |
|---|---|---|---|
| 29 | Back link, title, marks, buttons | 🟡 | Vanilla only; nine other versions |
| 30 | Probation, Keep it and Object | ✅ | |
| 31 | What's proposed for it, and the page as the branch makes it | 🟡 | Three versions (vanilla, guides, skills and tools) |
| 32 | Its fields and its text | 🟡 | Vanilla only |
| 33 | Sections of its own | ✅ | `sections`, any number |
| 34 | Tabs | ✅ | A section with `tab: true`. Guides, projects and problems have their own until they’re moved |
| 35 | The form: checks, drafts kept, Markdown, images, errors by the button | 🟡 | One for vanilla; seven others |
| 36 | History on the page | 🟡 | As 11 |
| 37 | Linked from a project, or to one | 🟡 | An item names a project (a `project` field). A project’s page doesn’t list the items that name it |

## 4. Around them

| # | Part | State | What's missing |
|---|---|---|---|
| 38 | Side menu, the + menu | ✅ | The Service desk's is its own. Skills, tools and Partnerships have a + entry written by hand |
| 39 | Mine | 🟡 | Events only, though vanilla knows who added each |
| 40 | Links that keep working | ✅ | Every address below stays |
| 41 | View as a group, the site on a branch | ✅ | |

Conversation topics aren't moved (decided 2026-12-12): they stay part of Conversations.

## 5. What each one adds: its extras, all to be kept

| Collection | Extras |
|---|---|
| **Events** (`events`, `eventSeries`) | Two kinds in one list. One-off dates; a series by cadence or with a weekly meeting. Hidden, then released. Who sees it, public when signed out. Calendar invitations, joining and leaving, required for a group, Meet link, pause and resume, retry when Google fails. Organisers. Editions, the next one due and its reminder. Takes proposals for talks. Programme, sessions, venues. Own pages (the Festival, Collaboration week, group meetings' rota). London and local time. To do until released, with a number. Told when an edition moves |
| **How to** (`guides`) | Parts and tabs, with drag to reorder. Every change proposed, by part, merged three ways, rebased when main moves. Comments on selected text, resolved, made into a conversation. Anchors that survive renaming, copy link. Folding, contents beside the text. View an earlier version. Guides with pages of their own (Get started, BOLD LLM). Told when someone comments on or changes your part |
| **Clusters** | The servers in it, free GPUs |
| **GPU servers** (`gpuServers`) | Live numbers every 15 s, going stale, totals for the fleet, issues. Reporter keys. Manual status. Maintenance. Status tabs, filter by model |
| **Skills** (`skills`) | Files: add, rename, import a folder, preview. Install command. Package to download. Waits for a person when new. Used by the home letter and Sofya by name |
| **MCP tools** (`agentTools`) | Connect box. Built-in tools in the same list. Code and inputs, checked that it compiles, run in a sandbox. Claude's review of each change. Waits for a person when new |
| **Service desk** (`serviceDesk`) | A card opens a page, a link or a file, kept in Storage with a short-lived link. An order set by hand. Get started and Coding agents fixed in the menu, with access of their own |
| **Partnerships** (`partnerships`) | I'm funded by this. Acknowledgment wording, grant, LaTeX and BibTeX, used by projects' papers. Status tabs, My funding |
| **Experimental** (`experiments`) | Opens inside the page. Those written in code listed with the added ones |
| **Projects** (`projects`, `projectWorkspaces`, `boards/*/cards`) | Levels, status tabs, join and leave. In two places: its own, or a venue's board. Approval by compute asked for. Pitch, people, meetings, slides, notes, repository, Slack channel, board, talks, conversations, acknowledgments, map. Readable only in part below View |
| **Problem Bank** (`problemBank`) | Closed to the browser: all through `benchmarkRegistry`, which keeps emails out. Stages from its verifiers, releases. By objective, Graph. Added by talking to Sofya. Reminders to its definer |

## 6. Outside code that reads them, to check after each move

- **Calendar, home page, group meetings' rota, public event pages:** events and series.
- **Projects' pages and papers:** partnerships. **Onboarding:** guides, required series. **Home letter, Sofya:** skills, guides.
- **Proposed changes, Comments, Changes, Search, Network, Used by, Notifications, To do:** each names the collections it knows.
- **Agents:** `events`, `lab_meetings`, `skills`, `proposals`, `comments`, `read_page`, `list_tools`, `list_partnerships`, `list_gpu_servers`.

## 7. Addresses that must keep working

`events` `event?event=` `series?series=` (`&edit`, `&back`, `?new`) `guides` `guide?guide=` (`&section=`, `#p-`, `#c=`, `#proposal-`) `get-started` `bold-llm` `skills` `skill?skill=` (`#edit`, `#proposals`) `tools` `tool?tool=` `gpu-servers` (`#<id>`, `#issues`, `#new`) `gpu-server?id=` `clusters` `cluster?id=` `service-desk` (`?edit=`) `service-desk-card?card=` `partnerships` (`#<id>`, `#new`, `#<status>`) `experimental` `experiment?id=` `conversations` (`#topic=`, `#post=`, `#view=`) `projects` (`#mine`, `#<status>`) `project#id=` `problems` (`?objective=`, `?focus=`) `problem?problem=`
