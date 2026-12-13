# Collections: what they're made of

The inventory behind the shared collections (2026-12-12): every part a collection of BOLD.OS has, where it's shared, and what
each one does that the others don't. All of them are on the base now (see Where each one stands); the tables say what's
left. How to add a collection is in AGENTS.md, Adding a list.

**Vanilla** is what `functions/collections.js` gives a collection described by its `fields` alone (Clusters is one). An
**extra** is what one collection adds to it. The aim: every collection is vanilla plus its extras, none a copy.

State: ✅ shared, in vanilla · 🟡 shared by some, or with collections named inside the shared code · ❌ not in vanilla.

## 0. Where each one stands (2026-12-13)

| Collection | List | Item's page | Saving | What stays its own |
|---|---|---|---|---|
| Clusters, GPU servers, Experimental, Partnerships, Service desk | base | base | base | Sections and rows (`lists/<key>.js`), `GpuServer` |
| Agent skills, MCP tools | base | base | base: all proposals | Files, code, connecting, Claude's review |
| Events | base | base, its details in the side column with a pencil each | base | Programme, sessions, proposals; its days are written by its page |
| Event series | base | base, its details in the side column with a pencil each, the same on all of them (`series.js`) | base | The editors of when, whom it invites and its organisers, joining; under its description, its occurrences or the group meetings' rota |
| How to | base | its own | its own: by part, all proposals | The document editor it shares with the BOLDiquette, comments on selected text |
| Problem Bank | base | its own | its own (`benchmarkRegistry`) | Verifiers, releases, the two research views; its comments are the base's |
| Projects | base | its own | its own (`projectProposal`, boards) | The workspace: people, meetings, files, board, talks, conversations |
| Conversation topics | – | – | – | Not a collection |

## 1. The data and the server

| # | Part | State | What's missing |
|---|---|---|---|
| 1 | Description: one row says everything | ✅ | Extras plug in: a subclass of `Item` on the server (`functions/item-kinds.js`), `BoldLists.extend` in the page. A test fails if the shared code names a collection |
| 2 | The item's common fields (title, description, who and when) | ✅ | A collection says which field is its title, its text and its id (`titled`, `text`, `idField`) |
| 3 | Field types: text, Markdown, link, number, date, choice, tick | ✅ | Files, code and JSON too. Still to add, with the collection that first needs them: a date range, a group |
| 4 | Checking what's saved | ✅ |  |
| 5 | Storage and its rule | ✅ | One rule for every collection with the shared pages; events, series and guides have theirs |
| 6 | Who sees an item | ✅ | By its page, or also by group and hidden until released (`release`, `visibleTo`) |
| 7 | Who changes an item | ✅ | `changes` |
| 8 | Adding, on probation | ✅ | But projects (approved by a PI or admin) and problems |
| 9 | Changing and removing | ✅ | But guides, projects and problems: see above |
| 10 | Proposals on a branch | 🟡 | Two engines: by parts (guides) and whole (skills, tools, vanilla) |
| 11 | History, restoring, the changelog | ✅ | Events’ and series’ are read by whoever changes them |
| 12 | Hooks: when one is added, changed, released or removed | ✅ | `checked`, `changing`, `changed`, `added`, `remove`, `acts` |
| 13 | Telling people | ✅ | Whose it is hears of its comments and of changes proposed to it |
| 14 | Tags in its text | ✅ | |
| 15 | Search, the site's and the agents' | ✅ |  |
| 16 | Agents: read, add, change | ✅ |  |
| 17 | Viewed by, Used by | ✅ |  |
| 18 | The Network (who added, edited, commented on what) | ✅ | Guides have their own code for it. Nothing is said of what’s hidden or for a few |
| 19 | Comments, and a conversation made from one | ✅ | Guides keep theirs, on selected text; projects, their Conversations |

## 2. The list page

| # | Part | State | What's missing |
|---|---|---|---|
| 20 | Title, note, Add (greyed out with why), search | ✅ |  |
| 21 | Filters | ✅ | Also by what items have (`filters`), kept in the address |
| 22 | Tabs with counts | ✅ |  |
| 23 | Views: list, grid | ✅ | `views` |
| 24 | A row: title, marks, grey line, text | ✅ |  |
| 25 | Groups, and the order | ✅ |  |
| 26 | Something above the list | ✅ |  |
| 27 | Loading, empty, failed, no access | ✅ | |
| 28 | Where its rows come from | ✅ | `watch` |

## 3. An item's page

| # | Part | State | What's missing |
|---|---|---|---|
| 29 | Back link, title, marks, buttons | 🟡 | Vanilla only; nine other versions |
| 30 | Probation, Keep it and Object | ✅ | |
| 31 | What's proposed for it, and the page as the branch makes it | 🟡 | Three versions (vanilla, guides, skills and tools) |
| 32 | Its fields and its text | 🟡 | Vanilla only |
| 33 | Sections of its own | ✅ | `sections`, any number |
| 34 | Tabs | ✅ | Guides, projects and problems have their own |
| 35 | The form: checks, drafts kept, Markdown, images, errors by the button | ✅ | Series, guides, projects and problems have their own form |
| 36 | History on the page | ✅ |  |
| 37 | Linked from a project, or to one | 🟡 | An item names a project (a `project` field). A project’s page doesn’t list the items that name it |

## 4. Around them

| # | Part | State | What's missing |
|---|---|---|---|
| 38 | Side menu, the + menu | ✅ | Projects and problems have their + entries written by hand |
| 39 | Mine | ✅ | `mine`, for the collections that ask for it |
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
