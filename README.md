# BOLD.OS

**The operating system of the British Open-ended Learning and Discovery Lab (BOLD), and a living testbed for Group-in-the-Loop AI.**

**Live:** https://bold-lab-ai.github.io/bold-os/ (sign-in with the BOLD Slack)

BOLD.OS is the bedrock of the UK national AI research lab, across the University of Oxford, UCL and Imperial College London. It runs on one written constitution, for researchers and AI agents to read, use and improve together. Our OS embodies BOLD's bet on a different path to superintelligence: AI that makes *groups of people* collectively smarter, with humans in charge and in the loop.

> **Ground truth:** BOLD.OS puts into practice the lab's handbook, the *BOLDiquette*. The BOLDiquette is the design document. Any change to how BOLD.OS works starts there, as a proposed change on the site.

---

## Group in the Loop

Most of the field pursues superintelligence by scaling one model, centrally. BOLD is exploring another path:

| | One ever-bigger model | Group in the Loop |
|---|---|---|
| Intelligence lives in | One centrally trained model | Groups of people working with AI |
| Driven by | Ever more data and compute | Better coordination, shared knowledge, tools |
| Controlled by | A handful of organisations | The groups themselves, under rules they write |
| Humans are | Users of the outputs | Decision-makers |
| Openness | Mostly closed | Open source, open process, open institution |

Research on AI that helps groups needs a real group running on a system that people and AI both read, use and improve. BOLD.OS closes that loop:

1. **Work:** researchers run projects, meet, review papers and decide things here, alongside their AI agents.
2. **Record:** rules, decisions, conversations and changes are recorded with their provenance, in one source of truth.
3. **Assist:** agents and the lab's own language model help: briefings, collaborator suggestions, open problems, drafts.
4. **Improve:** people propose better rules, tools and workflows, with their agents' help, and other people approve them.
5. **Measure:** BOLD.OS counts who views and uses what, and each change is a natural experiment in human–AI coordination.

## Key ideas

- **The constitution is the specification.** Norms, processes, access rights and policies are written in the BOLDiquette, and the site follows them. Some rules, such as who can see or edit each page, take effect on the site as soon as a change to them is accepted.
- **Self-improving.** Anyone can propose a change to the BOLDiquette, a guide, an AI skill or a tool, drafted with their agent if they like: they sign it off and answer for it. Someone else approves it. Every change keeps its history and its reason.
- **Built for people and agents.** An MCP server lets researchers connect their AI agents to BOLD.OS.
- **One lab, three universities.** The same projects, calendar, membership tiers and processes apply everywhere.
- **Open institution with provenance.** BOLD.OS aims for the top of the openness ladder: closed source → open weights → open source → open recipe → open process → open institution → open institution *with provenance*.

## What it does today

- **Project lifecycle:** once a project and its GPU-hour budget are approved, BOLD.OS creates its Slack channel, recurring meeting, slide deck, meeting notes and GitHub repository, and announces it to the lab.
- **Research map:** projects link as stepping stones toward moonshots and northstars, with a problem bank and shared benchmarks.
- **Internal review:** every paper gets a simulated peer review before submission, scheduled back from the venue deadline, with format and science checklists. Agents can do a sceptical first pass (see [`checklists/`](checklists/)).
- **People and community:** profiles, membership tiers, onboarding, introductions, supervision and recommendation-letter requests, events and a lab calendar.
- **Lab-hosted LLM:** BOLD runs its own language model, connected to BOLD.OS.
- **Viewed and used:** every page shows how many people viewed and used it, and who; one page ranks everything on BOLD.OS. Profiles, introduction offers and notifications show only a count.
- **Skills and tools:** reusable agent workflows (paper reviewing, interview coaching, project pitches, talks, recommendation letters), plus tools the lab can add from the site.

## Agents and safety

Agents connect through BOLD.OS's MCP server with a personal token.

1. **The BOLDiquette comes first.** Every agent is told the lab's rules when it connects, and must stop and tell its person if a task conflicts with them.
2. **Agents see what their person sees,** and email addresses are excluded.
3. **Acting is off by default,** and needs a PI's or admin's approval. Actions then go through the same checks as the site.
4. **Sandboxed tools.** Lab-added tools run as whoever calls them, can never do more than that person can, and can never accept a proposal.
5. **Everything is logged** for 90 days, visible to the lab.
6. **Humans decide.** Nobody accepts their own change. An AI reviewer can decline a proposed tool but never accept it.

## Roadmap

- **Next: post-train BOLD's own LLM** for the lab's needs.
- **Next: a digital twin of BOLD,** to test changes to how a group works in simulation before trying them for real.
- Multi-lab workspaces, so other research groups can run on BOLD.OS.
- Verified benchmarks and leaderboards.
- AI-assisted project matchmaking.
- Desktop and mobile apps.

Planning happens on the BOLD OS project's Board tab on the site.

## Contributing

Anyone in BOLD can develop BOLD.OS, both its content and its code.

- **Content** (the BOLDiquette, guides, skills, tools): propose a change on its page on the site, with a note on what and why. Nobody accepts their own change.
- **Code:** start with **[`AGENTS.md`](AGENTS.md)**: how the site is built, its rules, and how to run, test and ship changes. Give it to your coding agent too. [`docs/REFERENCE.md`](docs/REFERENCE.md) has detailed notes on every file, and [`docs/FIREBASE.md`](docs/FIREBASE.md) covers the backend.
- **Plan on the board:** add a card on the BOLD OS project's Board tab for what you take on, and link it to your pull request.
- **Pull requests:** work on a branch and open a pull request to `main`. One approval is needed. **Merging deploys the site** through GitHub Actions. Each pull request from a branch of this repository first gets its own preview of the site, linked in a comment on it ([`docs/PREVIEWS.md`](docs/PREVIEWS.md)).
- **Rules and functions** are deployed separately, by someone with access to the Firebase project, after the pull request is merged.
- **Never** commit secrets, tokens or people's email addresses. This repository is public.

## Running locally

```bash
npm install
npm start          # http://localhost:8150, on demo data, rebuilds on change
npm run build      # one-off build into _site/
npm test           # unit tests (tests/*.test.cjs, Node's built-in runner)
```

**The local site uses a mock database:** Firebase's emulators, with demo data and test accounts to sign in with, so nothing you do reaches the real one. It needs Java 21 or later. Slack messages are written to a `slackOutbox` collection instead of being sent.

`npm run start:real` runs the site on the **real** database, at `http://localhost:8137`: what you change there, you change for everyone. See `AGENTS.md` ("Run it" and "Developing a Slack feature").

## Layout

```
src/
  pages/            one HTML file per page (front matter + body)
  _includes/        layouts/base.njk + partials/: the shared chrome (head, masthead, gate, sidebar, footer)
  _data/site.js     Firebase config, SDK version, repo URL, sidebar navigation
  assets/css/       bold.css (design system + chrome) and pages/<page>.css
  assets/js/        bold.js (auth, gating, sidebar), pages/<page>.js
functions/          Cloud Functions (Slack, calendar, MCP server, BOLD LLM, …)
firebase/           Firestore + Storage rules, Firestore indexes (firebase.json / .firebaserc stay at the root)
checklists/         instructions for authors' and reviewers' coding agents (linked by raw URL from the site, so don't move them)
docs/               contributor docs, design notes, changelog
scripts/            emulators, seeding and test helpers
tests/              unit and emulator tests
.github/workflows/  build + deploy to GitHub Pages
```

Pages are built with [Eleventy](https://www.11ty.dev/): layouts and partials in Nunjucks, page bodies in plain HTML, and no client-side framework. Add a sidebar link in `src/_data/site.js`. Change the masthead, sidebar or footer once, in `src/_includes/`.

## About BOLD

BOLD is a national AI research lab funded by UKRI's Engineering and Physical Sciences Research Council (EPSRC). It is hosted by the University of Oxford, with UCL and Imperial College London, and works on open, human-centred, resource-efficient AI in three pillars: beyond backpropagation, human-centric learning and discovery, and embodied learning. BOLD runs on open source and open science. Learn more at [bold-lab.ai](https://bold-lab.ai).

*If you use BOLD.OS or the BOLDiquette as a starting point for your own lab, please add a pointer back here.*

---

<sub>Provenance: this README was drafted with an AI agent (Claude), from the BOLDiquette, the BOLD OS project page and public announcements about BOLD.</sub>
