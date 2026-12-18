# DIFF — implementation vs. BOLDiquette

Every point where the site differs from BOLDiquette: the paper-submission tooling (`how-to-submit-a-paper.html`, `audit-board.html`) from **§ ML Conference Cycle** (1–10), and the How to guides (`guides.html`) from **§ Research Project Lifecycle** and the guides it links to (11–14). This is the list to work through when requesting changes to BOLDiquette.

**BOLDiquette source:** <https://docs.google.com/document/d/1xwgzA72U9oSt94E47H39-8vjV0QhxYCfSP_vkY91S5w/edit#heading=h.fw00d94v1wfp> — § ML Conference Cycle (Pre-submission / Post-submission / Arxiv / Publicity / Rebuttal / On Acceptance / Pre-Conference). Text read 2026-09-10; § Research Project Lifecycle read 2026-10-10.

**Legend**

- **NEW** — process or tooling BOLDiquette doesn't cover at all.
- **DIVERGENCE** — our pages currently say something different from BOLDiquette.
- **PROPOSED** — a change we want made to BOLDiquette; until it lands, the implementation follows BOLDiquette.

---

## 1. Internal Review — NEW

**BOLDiquette:** Pre-submission says only *"Submit a first full draft to the compulsory BOLD PI on your paper 10 days ahead of the final deadline."* No structured runway, no review, no roles, no checklist.

**Implementation:** the pre-submission run is a fixed timeline, and the first full draft goes through a **simulated full peer review** (venues are all similar).

- **8 wk before the deadline** — register the paper (abstract, outline, author list, target venue, compute estimate) on the Internal Review Board.
- **6 wk** — Pitch Day: every paper is pitched to the group.
- **4 wk** — first full draft → Internal Review, worked through by a **junior** and a **senior** reviewer from the pool.
- **2 wk** — final draft, every review comment incorporated.
- **1 wk** — the PI reads the final draft and approves it for submission. That is the PI's only involvement.
- The **reviewer pool** = every paper's authors plus volunteers, with at least one senior.
- 12-item checklist (6 Format, 6 Science; each item folds together several related points to keep the tick count manageable), on every board card's detail page. A **junior** and a **senior** reviewer are assigned per submission on the board; each fills in the checklist. A paper can't be marked **Approved** until both passes are complete.

**Proposed BOLDiquette change:** add a new subsection between Pre-submission and Post-submission (drop-in prose in `proposed-boldiquette-addition.md`). Supersedes the old "first draft to the PI 10 days ahead" line.

## 2. Internal Review Board — NEW

**BOLDiquette:** nothing.

**Implementation:** `audit-board.html`, one board per venue + year. Columns mirror the guide's 9 phases, named past tense for the checkpoint already met to be sitting there: Registered → Pitched → Drafted → Reviewed → PI Approved → Submitted → Posted → Reviews Out → Accepted — each column is an attestation of a real-world checkpoint being met, not a work-in-progress bucket. Within Drafted a card is colour- and badge-coded In review / Changes requested / Approved (derived from the checklist, plus a reviewer-settable flag); the outcomes Accepted / Rejected / Withdrawn are a separate badge, not to be confused with the Accepted column (the final draft actually reaching the venue's own decision). Per-card fields: compute estimate; post-submission — submission link (OpenReview or other), rebuttal deadline, rebuttal doc link, review notes. The venue carries the call for papers and submission-page links, the paper deadline, an optional explicit Pitch Day, and its own dates — reviews released and rebuttal deadline as standard fields, abstract / notification / camera-ready as optional — plus page limit and anonymity. From the paper deadline the board **derives and clearly displays** one chronological deadline list — register (−8 wk), Pitch Day (explicit, or −6 wk), first draft (−4 wk), final draft (−2 wk), PI approval (−1 wk), then the venue's own dates — and exports the whole list as a downloadable **.ics**.

**Proposed BOLDiquette change:** covered by the same draft addition plus its "Addition to Post-submission" block.

**Known limitation (not a BOLDiquette question):** status changes are a free-form dropdown, except the Approved gate (both checklist passes must be complete). Who may move a card / tick which pass is unenforced — a card on the BOLD OS project's Work tab.

## 3. Where the project is logged — DIVERGENCE

**BOLDiquette (Pre-submission):** *"add your project 4 weeks ahead of the deadline to the [project tracker] spreadsheet."*

**Implementation (Phase 1):** register the paper on the **Internal Review Board 8 weeks ahead** (title, abstract, authors, venue, compute estimate); the card starts in *Registered*.

**Proposed BOLDiquette change:** replace the project-tracker instruction with the Internal Review Board, and move the timing from 4 to 8 weeks.

## 4. Pre-submission timeline — PROPOSED (implementation is ahead of BOLDiquette)

**BOLDiquette:** register 4 weeks ahead; first full draft to the PI 10 days ahead; clear your calendar for the 4 weeks before the deadline.

**Implementation:** the real timeline (per Mattie, who ran this before) — **8 wk** abstract + outline + compute → registered · **6 wk** Pitch Day · **4 wk** first full draft → Internal Review · **2 wk** final draft with all comments in · **1 wk** PI approval · **0** submit.

**Proposed BOLDiquette change:** replace the Pre-submission timing lines with this runway.

## 5. Who reviews the draft — DIVERGENCE

**BOLDiquette:** *"the compulsory BOLD PI on your paper"* reviews the first full draft.

**Implementation:** the first full draft is reviewed by a **junior** and a **senior** reviewer from the pool (peers). The **PI** is involved only in the week-1 polish.

**Proposed BOLDiquette change:** fold into the new Internal Review subsection (§1).

## 6. Compute estimate at registration — NEW

**BOLDiquette:** no mention of compute at the pre-submission stage.

**Implementation:** an estimate of the compute the paper will need is required at registration (8 weeks out) and stored on the board card.

**Proposed BOLDiquette change:** add "a compute estimate" to what's required at registration.

## 7. Pitch Day — NEW

**BOLDiquette:** no pitch requirement.

**Implementation:** every paper is pitched to the group at a fixed **Pitch Day**, at least 6 weeks before the deadline; a paper that hasn't been pitched doesn't go forward.

**Proposed BOLDiquette change:** add Pitch Day to Pre-submission.

## 8. "On Acceptance" step dropped — DIVERGENCE

**BOLDiquette (On Acceptance):** *"Submit the form to add the paper to our website."*

**Implementation:** the guide has no "On Acceptance" phase. Once BOLD OS is live the project (and its publications) already exist there, and an accepted publication is published to the website automatically — a card on the BOLD OS project's Work tab.

**Proposed BOLDiquette change:** replace the manual form step with "BOLD OS publishes the accepted publication automatically" once that exists; until then the manual step still applies and the guide is ahead of reality here.

## 9. Presentation format — DIVERGENCE

**BOLDiquette (Pre-Conference):** *"Please use Google Slides for your presentation to facilitate collaboration."*

**Implementation (Phase 9):** slides can be Google Slides **or** an HTML deck — whatever is easiest to build (often with an agent) and share.

**Proposed BOLDiquette change:** loosen to "a format co-authors can collaborate on and exchange easily (Google Slides, an HTML deck, …)".

## 10. Pre-Conference networking — NEW

**BOLDiquette (Pre-Conference):** poster, practice talk, slides format, example posters, "posters are not papers". No networking guidance.

**Implementation (Phase 9):** adds two items — email people you want to meet at the conference at least **3 weeks beforehand** to set up a meeting; and attend as many of the conference's social events as you can (**mandatory**), since they're usually the best networking.

**Proposed BOLDiquette change:** add both to Pre-Conference, including the mandatory framing on social events.

## 11. What a pitch contains — DIVERGENCE

**BOLDiquette (Research Project Lifecycle, Collective Brainstorm):** an *"XYZ format description of what we are planning to do and why"*, and a *"Proof-of Concept experiment that can validate the approach"*, with a hypothesis for what you expect to find.

**Implementation:** the Pitch a project guide (*Write the pitch*) asks for seven sections, in order: area of research; problem and motivation (X); why should we solve it (X); why is it hard to solve (Y); intuition and hypothesis (Z); draft of the method (Z); how do we verify it, i.e. the experiment plan, starting with the proof-of-concept experiment. The Project pitch skill builds slides with the same sections.

**Proposed BOLDiquette change:** replace the XYZ line with the seven sections, or with a link to the Pitch a project guide.

## 12. Pitch slides with a Claude skill — NEW

**BOLDiquette:** *"Present in BOLD Group Meeting ASAP"*; nothing on how to make the slides (and Google Slides for presentations, see §9).

**Implementation:** the Pitch a project guide opens with *Make the slides*, pointing to the Project pitch skill (`skill.html?skill=bold-pitch`), which builds an HTML deck with the Presenting skill's template.

**Proposed BOLDiquette change:** link the skill from "Present in BOLD Group Meeting".

## 13. Research Project Lifecycle reorganised — DIVERGENCE

**BOLDiquette:** a *"Remember:"* list first (post in #all-active-projects, present at group meeting, proj-NAME channel, add a PI, meeting notes and master slides, provenance), then Think → Collective Brainstorm → Run the experiments → (Sometimes) Reflect → Open source EVERYTHING → (optionally) Start a company.

**Implementation:** the Pitch a project guide has Think → Brainstorm together → Write the pitch → Start the project (the "Remember:" list) → Run the proof of concept → Reflect, sometimes. *Open source EVERYTHING* and *Start a company* are left out, as they come after the pitch. Wording is lightly edited throughout; Jakob's first-person *"I have commonly returned to projects and ideas after a long time to then see them succeed"* became *"Projects often succeed after a long break."*

**Proposed BOLDiquette change:** none needed if BOLDiquette links to the guide for these steps (see §14); otherwise reconcile the order.

## 14. How to ML Paper and How to ML Rebuttal copied into the site — NEW

**BOLDiquette (ML Conference Cycle):** links out to the *"How to ML Paper"* and *"How to ML Rebuttal"* Google Docs.

**Implementation:** the Write a paper and Write a rebuttal guides are copies of those docs, lightly edited, split into parts, crediting their authors (the rebuttal guide keeps its CC BY-NC licence). They are edited on the site, through proposed changes, and don't follow later edits to the Google Docs.

**Proposed BOLDiquette change:** point those links (and the Research Project Lifecycle steps) to the site's guides, so each text has one version.

---

## 15. Who changes the BOLDiquette — DIVERGENCE

**BOLDiquette (Modification):** anyone suggests edits; BOLD-exec holds edit rights.

**Implementation:** nobody edits it directly. Every change, a PI's or admin's included, is a proposed change, and a PI or admin other than whoever proposed it accepts or declines it.

**Proposed BOLDiquette change:** say that every change, BOLD-exec's too, is accepted by a second member of BOLD-exec.

---

## 16. What each group asks, and when — PROPOSED (implementation is ahead of BOLDiquette)

**BOLDiquette (Who is BOLD):** each group's **Requirements**, in words (PAN-BOLD: follow Collaboration Etiquette and Conflict of Interest; BOLD-associate: contribute to research, operations or funding; BOLD-internal: take an active part in running BOLD, present at the group meeting when it's your turn). No checks, no deadline.

**Implementation** (agreed in the lab's Slack, 2026-11-03), what BOLD.OS checks:

- **PAN-BOLD:** their details on their profile; the BOLDiquette marked read.
- **BOLD-associate:** added to someone else's ongoing project by its owner. PAN-BOLD can't join or ask to join a project: they talk to the lead on Slack (Projects' **Talk to the lead**), who adds them.
- **BOLD-internal:** a project of their own; every event series required for BOLD-internal joined (the Reading Group; Hamming Sessions invites them all). Attending the group meeting in person isn't checked: BOLD.OS can't measure it.
- **When:** in their first week after joining the group, not before asking. A reminder on day 5; on day 7, if anything is left, they’re told it’s over; the PIs and admins see it on People and decide.
- **Who moves them:** PIs and admins only. When someone meets the next group's requirements (a required series hidden from them doesn't count), the PIs and admins are told on Slack; nobody is moved automatically.

**Proposed BOLDiquette change:** write these as Who is BOLD's measurable Requirements, with the first week, once the BOLDiquette's own discussion of it is possible.

---

## 17. Everyone signed in sees everything; groups differ in what they can do — PROPOSED (implementation ready, waiting on the BOLDiquette)

**BOLDiquette (Who can see what):** each page has a View and an Edit level; below a page's View, people don't see it (associates see project titles only, for example).

**Implementation** (decided 2026-11-04), ready for the BOLDiquette's table headed **Page | Edit**: once it is, every page is open to everyone signed in, and each page's level says only who can act on it. Private whoever's group: letters, introductions, supervision requests, requests to join or change group (and the Network links that come from them, kept in `privateInteractions`). The Internal Review Board is open like the rest. Fields for outside links say that everyone signed in sees the link, and whoever added it decides who can open it. GitHub repositories, Slack channels and Drive files still follow projects and groups. Until the table changes, BOLD.OS keeps the View column as written.

**Proposed BOLDiquette change:** the part becomes **Who can do what**, with the table headed Page | Edit.

---

## 18. A stepping stone's pitch, in place of its abstract — DIVERGENCE

**BOLDiquette (Research Project Lifecycle, Write the pitch):** six questions: area of research; problem and motivation; why should we solve it; why is it hard to solve; intuition and method; how do we verify it. Starting a project asks for an abstract.

**Implementation** (2026-12-11): a stepping stone is registered with its pitch rather than an abstract: five parts, each required and with a length to aim for (problem and motivation, about 60 words; why should we solve it, 60; why is it hard, 80; intuition and method, 100; how do we verify it, 100). Area of research is its keywords. The pitch leads its page, each part edited on its own; its abstract is the parts joined, and its problem is its line on Projects and in #all-active-projects. A pan-project, moonshot or northstar keeps an abstract.

**Proposed BOLDiquette change:** Starting a project asks for the pitch; Write the pitch drops Area of research (the keywords) and gives each part its length.

---

## 19. What Jude does with approval — DIVERGENCE

**BOLDiquette (For people):** an agent's acting is off by default: ask on your profile, and a PI or admin approves it.

**Implementation** (2026-12-11): Jude, wherever people talk to Jude on BOLD.OS and in Jude's own chat, has every tool their person has. Anything that changes something is shown to that person in full and happens only if they approve it, each time; it then runs as them and is marked as by Jude, approved by them. No PI's or admin's approval is needed for that. People's own agents (their tokens) are as before.

**Proposed BOLDiquette change:** For people says that Jude acts only with their person's approval of each action, which is marked; a PI or admin approves any other agent.

---

## Reconciled — no longer a difference

- **arXiv affiliation.** Guide now uses "BOLD, {University of Oxford / Imperial College / UCL}", matching BOLDiquette exactly (was Oxford-only). *Fixed 2026-09-10.*
- **Roger Grosse attribution.** The guide credits "Roger Grosse" for the loose-ends practice; BOLDiquette has a typo, "Rober Grosse". Editorial only — worth fixing in BOLDiquette when the section is next edited.
