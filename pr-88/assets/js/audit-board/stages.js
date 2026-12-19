"use strict";

// Shared by Internal Review and the conference submissions list.
  // Past tense on purpose: a column name is the checkpoint already met to
  // be sitting in it (see guideline 6/8 in docs/AGENTS.md), not an
  // in-progress label — "Drafted" not "Drafting" (now "Abstract
  // Submitted" not "Abstract in review" — see STATUS_ORDER's own comment
  // for the full 2026-09-18 redesign this belongs to). 8 stages now, same
  // order as the guide's `.timeline` — the guide's headings stay
  // instructional ("Pitch", "Submit paper") since they're telling you
  // what to go do, not stating that it's done.
  // camera_ready fixed 2026-09-18+1: was "Camera-ready Submitted", which
  // was simply wrong — a card enters `camera_ready` by submitting the
  // REBUTTAL (see advanceBlockReason's rebuttalDocLink gate on
  // toStatus==='camera_ready'), not by having submitted camera-ready
  // material yet — that's the NEXT transition, camera_ready -> conference.
  // "Abstract Submitted" reverted back to "Abstract in review" (2026-09-18+2,
  // per Eduardo) — the exact name flagged below as this whole redesign's
  // original mislabel (the column is entered the instant the abstract goes
  // out, before either reviewer has actually started anything). Deliberate
  // this time: a card visibly shows reviewer approval in place once it
  // happens (see renderCard's rv-approved class, reviewFilterState) without
  // changing column, so "in review" reads as "this is the review stage" —
  // still true the whole time a card sits here — rather than "review is
  // active on it right now," which was the original bug's actual claim.
  // Shortened again to plain "Abstract" (2026-09-18+4) once `abstract`
  // stopped being where the checklist itself lives — it's a lightweight
  // go/no-go now (card.abstractReviewState, see advanceBlockReason's own
  // comment), and reviewStateBadgeHtml already shows the live state, so
  // "in review" baked into the column name is redundant the same way
  // Rebuttal's own badge made "Reviews Out" redundant. `paper` is the new
  // column where the full checklist and its "in review"-style badge live.
  var STATUS_LABELS = {
    register: 'Registered',
    pitch: 'Pitched',
    abstract: 'Abstract',
    paper: 'Paper',
    rebuttal: 'Rebuttal',
    camera_ready: 'Rebuttal Submitted',
    conference: 'Accepted'
  };

  // Old status keys mapped forward, so a card saved under a since-retired
  // status still lands in a real column instead of the "Other" fallback.
  // Where an old status carried information a plain status-rename would
  // lose (the review sub-state, an outcome), normalizeCard() below sets the
  // matching field too — this map only decides where the card lands.
  //
  // Two generations of retired keys now: the pre-2026-09 legacy ones
  // (todo/in_audit/etc., already a migration before this file's current
  // history began) chain through to whichever NEW key their already-once-
  // migrated target itself now maps to, not the old intermediate one —
  // e.g. in_audit used to land on draft_review, which itself no longer
  // exists, so in_audit now goes straight to abstract, draft_review's own
  // replacement. Plus the second generation: every 2026-09-18-retired
  // STATUS_ORDER key (pitch_day, draft_review, final_draft,
  // abstract_review, pi_polish, submit, arxiv_publicity, pre_conference)
  // mapped to its replacement directly — see STATUS_ORDER's own comment
  // for what absorbed what. A real, live board can have cards sitting at
  // ANY of these today; this map is what keeps every one of them landing
  // on a real column instead of the orphaned-status rescue UI the moment
  // this ships.
  var STATUS_MIGRATIONS = {
    // pre-2026-09 legacy
    todo: 'register',
    in_audit: 'abstract',
    changes_requested: 'abstract',
    approved: 'abstract',
    submitted: 'rebuttal',
    rebuttal_in_progress: 'rebuttal',
    rebuttal_submitted: 'rebuttal',
    accepted: 'conference',
    rejected: 'rebuttal',
    withdrawn: 'rebuttal',
    // 2026-09-18 pipeline redesign. draft_review/final_draft/pi_polish
    // repointed to `paper` (2026-09-18+4, alongside `paper` itself coming
    // back): those three named actual full-draft-checklist activity, which
    // is where the checklist genuinely lives again now — abstract_review
    // stays at `abstract`, since that one's about the abstract itself, a
    // real match for the new lightweight stage there.
    pitch_day: 'pitch',
    draft_review: 'paper',
    final_draft: 'paper',
    abstract_review: 'abstract',
    pi_polish: 'paper',
    submit: 'rebuttal',
    arxiv_publicity: 'rebuttal',
    pre_conference: 'conference',
    // 2026-09-18+3: arxiv collapsed into rebuttal (see STATUS_ORDER's own
    // comment) — this lookup is a single hop, not chained, so any entry
    // that used to target a status later retired gets repointed straight
    // at its replacement too, not left dangling. `paper` reinstated as
    // its own real stage again (2026-09-18+4), so it no longer needs an
    // entry here at all — a card already there just stays.
    arxiv: 'rebuttal'
  };


  var OUTCOME_LABELS = { accepted: 'Accepted', rejected: 'Rejected', withdrawn: 'Withdrawn' };
