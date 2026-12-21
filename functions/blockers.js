// Shared pure model for Project Decision Blockers (functions/blockers.js -> assets/js/blockers.js):
// 1. Auto-detection triggers (board blocker labels, stalled cards, Jude watching project conversations, /blocker & agents)
// 2. Approver routing (scope-based, PIs/admins only, project leads/supervisors, or named approver)
// 3. Spin-out output on approval (draft GitHub PR on bold-os via Jude Build, BOLD.OS board card, or site-branch proposal)
// All three policy choices live in settings/blockers (configured on settings.html#blockers).
// Plain ES5, no DOM or Firebase dependencies.
(function(root, make){
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoldBlockersModel = make();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';

  var DAY_MS = 86400000;

  var KINDS = [
    ['code', 'Platform or code'],
    ['policy', 'Policy or guide'],
    ['resource', 'Compute or access'],
    ['other', 'Decision']
  ];

  var STATES = ['open', 'approved', 'declined', 'resolved', 'withdrawn'];

  // Choice 1 (settings/blockers.triggers): what automatically raises a blocker in BOLD.OS.
  var TRIGGERS = [
    ['boardLabels', 'Board cards labelled blocker or blocked', 'Automatically raises a decision blocker when a card on a project’s board gets a blocker, blocked or bottleneck label.'],
    ['stalledCards', 'Stalled board cards', 'Automatically raises a decision blocker when a card stays in In progress or Waiting for review past the day threshold.'],
    ['conversations', 'Project conversations watched by Jude', 'Jude reads new messages in open project conversations and raises a blocker when a project hits an unresolved decision bottleneck that BOLD.OS can fix.'],
    ['slashAndAgents', 'Slack /blocker and coding agents', 'Lets people and their coding agents raise a project blocker directly with /blocker in Slack or the blockers tool.']
  ];

  // Choice 2 (settings/blockers.approverMode): who approves a blocker to spin out the BOLD.OS fix.
  var APPROVER_MODES = [
    ['scope', 'Routed by scope', 'PIs, admins or page owners approve blockers that spin out a BOLD.OS code or policy change; project leads and supervisors can approve project-scoped decisions.'],
    ['exec', 'PIs and admins only', 'Every decision blocker goes to PIs and admins (BOLD-exec) in Notifications › To do.'],
    ['project_lead', 'Project lead, supervisor or PI/admin', 'The project’s submitter, leaders, supervisors, PIs and admins can approve and spin out the fix.'],
    ['named', 'Named approver on the blocker', 'Whoever is named as approver on the blocker decides it; without one, PIs and admins decide.']
  ];

  // Choice 3 (settings/blockers.outputMode): what approving a blocker spins out on BOLD.OS.
  var OUTPUT_MODES = [
    ['auto', 'Match the fix (approver can switch)', 'Platform and code blockers spin out a draft GitHub PR on bold-os built by Jude; policy and guide blockers open a draft site proposal; the approver can switch before approving.'],
    ['github_pr', 'Draft GitHub PR on bold-os (built by Jude)', 'Adds a linked card to BOLD.OS’s board and starts Jude building a draft pull request on bold-lab-ai/bold-os.'],
    ['board_card', 'Card on BOLD.OS’s board first', 'Adds a linked card to BOLD.OS’s board without starting Jude until someone assigns an agent.'],
    ['site_proposal', 'BOLD.OS site-branch proposal', 'Opens a draft branch of the site (proposal.html) for policy, BOLDiquette, guide, skill or tool changes.']
  ];

  var DEFAULTS = {
    triggers: {
      boardLabels: true,
      stalledCards: false,
      stalledDays: 7,
      conversations: false,
      slashAndAgents: true
    },
    approverMode: 'scope',
    outputMode: 'auto'
  };

  function lower(s){ return String(s || '').trim().toLowerCase(); }

  function hasKey(list, key){
    for (var i = 0; i < list.length; i++) if (list[i][0] === key) return true;
    return false;
  }

  function validKind(k){
    var v = lower(k);
    return hasKey(KINDS, v) ? v : 'code';
  }

  function kindLabel(k){
    var v = validKind(k);
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i][0] === v) return KINDS[i][1];
    return 'Decision';
  }

  function outputLabel(mode){
    for (var i = 0; i < OUTPUT_MODES.length; i++) if (OUTPUT_MODES[i][0] === mode) return OUTPUT_MODES[i][1];
    return OUTPUT_MODES[1][1];
  }

  function clampDays(n){
    var d = Math.round(Number(n));
    if (!d || isNaN(d)) return DEFAULTS.triggers.stalledDays;
    return Math.max(2, Math.min(60, d));
  }

  function normalizeSettings(raw){
    var r = raw && typeof raw === 'object' ? raw : {};
    var t = r.triggers && typeof r.triggers === 'object' ? r.triggers : {};
    return {
      triggers: {
        boardLabels: typeof t.boardLabels === 'boolean' ? t.boardLabels : DEFAULTS.triggers.boardLabels,
        stalledCards: typeof t.stalledCards === 'boolean' ? t.stalledCards : DEFAULTS.triggers.stalledCards,
        stalledDays: clampDays(t.stalledDays),
        conversations: typeof t.conversations === 'boolean' ? t.conversations : DEFAULTS.triggers.conversations,
        slashAndAgents: typeof t.slashAndAgents === 'boolean' ? t.slashAndAgents : DEFAULTS.triggers.slashAndAgents
      },
      approverMode: hasKey(APPROVER_MODES, r.approverMode) ? r.approverMode : DEFAULTS.approverMode,
      outputMode: hasKey(OUTPUT_MODES, r.outputMode) ? r.outputMode : DEFAULTS.outputMode
    };
  }

  function isBlockerLabel(label){
    return /^(blocker|blocked|bottleneck|decision[-_\s]?blocker)$/i.test(String(label || '').trim());
  }

  function hasBlockerSignal(card){
    if (!card || card.column === 'done') return false;
    var labels = Array.isArray(card.labels) ? card.labels : [];
    for (var i = 0; i < labels.length; i++) if (isBlockerLabel(labels[i])) return true;
    return false;
  }

  function isStalledCard(card, nowMs, stalledDays){
    if (!card || (card.column !== 'doing' && card.column !== 'review')) return false;
    var days = clampDays(stalledDays);
    var since = Number(card.movedAt || card.updatedAt || card.at || 0);
    if (!since) return false;
    var now = Number(nowMs) || Date.now();
    return now - since >= days * DAY_MS;
  }

  function defaultOutputForKind(kind, targetPage){
    var k = validKind(kind);
    if (k === 'policy' || (targetPage && k !== 'code')) return 'site_proposal';
    if (k === 'code') return 'github_pr';
    return 'board_card';
  }

  function resolvedOutput(blocker, settings, chosenOutput){
    var s = normalizeSettings(settings);
    var b = blocker || {};
    var concrete = ['github_pr', 'board_card', 'site_proposal'];
    if (s.outputMode !== 'auto' && concrete.indexOf(s.outputMode) >= 0) return s.outputMode;
    if (chosenOutput && concrete.indexOf(chosenOutput) >= 0) return chosenOutput;
    return defaultOutputForKind(b.kind, b.targetPage);
  }

  // Pure permission check shared by callable and UI tooltips.
  // actor: { email, fullWrite, isLead, isPageOwner }
  function canApprove(blocker, actor, settings){
    var b = blocker || {};
    var a = actor || {};
    var s = normalizeSettings(settings);
    var me = lower(a.email);
    if (!b || b.status !== 'open') return { ok: false, reason: 'This blocker has already been decided.' };
    if (!me && !a.fullWrite) return { ok: false, reason: 'Sign in to decide this blocker.' };
    if (a.fullWrite) return { ok: true, reason: '' };

    var byEmail = lower(b.by && b.by.email);
    var isSelf = !!me && !!byEmail && me === byEmail;

    if (s.approverMode === 'exec') {
      return { ok: false, reason: 'Only PIs and admins can approve blockers.' };
    }
    if (s.approverMode === 'project_lead') {
      if (!a.isLead) return { ok: false, reason: 'Only the project’s leads, supervisors, PIs and admins can approve blockers.' };
      if (isSelf) return { ok: false, reason: 'Someone else approves a blocker you raised.' };
      return { ok: true, reason: '' };
    }
    if (s.approverMode === 'named') {
      var named = lower(b.approverEmail);
      if (!named) return { ok: false, reason: 'Only PIs and admins can approve blockers without a named approver.' };
      if (me !== named) return { ok: false, reason: 'Waiting on ' + (b.approverName || 'the named approver') + ' (or a PI or admin) to approve this blocker.' };
      if (isSelf) return { ok: false, reason: 'Someone else approves a blocker you raised.' };
      return { ok: true, reason: '' };
    }
    // 'scope' (default): page owners can approve blockers touching their BOLD.OS page;
    // project leads can approve resource/other decisions; code/policy changes to BOLD.OS need PI/admin or page owner.
    if (a.isPageOwner) {
      if (isSelf) return { ok: false, reason: 'Someone else approves a blocker you raised.' };
      return { ok: true, reason: '' };
    }
    var k = validKind(b.kind);
    if ((k === 'resource' || k === 'other') && a.isLead) {
      if (isSelf) return { ok: false, reason: 'Someone else approves a blocker you raised.' };
      return { ok: true, reason: '' };
    }
    return { ok: false, reason: 'Spinning out a BOLD.OS change needs a PI, admin or page owner.' };
  }

  function canWithdraw(blocker, email, fullWrite, isLead){
    var b = blocker || {};
    if (b.status !== 'open') return false;
    if (fullWrite || isLead) return true;
    var me = lower(email);
    return !!me && me === lower(b.by && b.by.email);
  }

  function stripEmails(text){
    return String(text || '')
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
      .replace(/(^|[^\w`/])@\[([^\]]+)\]\([^)]*\)/g, '$1@$2');
  }

  // Builds the BOLD.OS board card title and Markdown description (email-free) for Jude / human builders.
  function prCardForBlocker(blocker, opts){
    var b = blocker || {};
    var o = opts || {};
    var projTitle = stripEmails(o.projectTitle || b.projectTitle || 'Project').trim() || 'Project';
    var rawTitle = stripEmails(b.title || 'Decision blocker').replace(/\s+/g, ' ').trim();
    var cardTitle = ('Unblock ' + projTitle + ': ' + rawTitle).slice(0, 200);
    var numTag = o.num ? '#' + o.num : '';
    var parts = [];
    parts.push('### Project bottleneck' + (numTag ? ' (' + numTag + ')' : ''));
    parts.push('Project: **' + projTitle + '**' + (o.blockerUrl ? ' ([open blocker](' + o.blockerUrl + '))' : ''));
    parts.push('Kind: ' + kindLabel(b.kind));
    if (b.summary) parts.push('### What is blocked\n' + stripEmails(b.summary).trim().slice(0, 6000));
    if (b.proposedFix) parts.push('### Proposed BOLD.OS change\n' + stripEmails(b.proposedFix).trim().slice(0, 6000));
    if (o.decisionNote) parts.push('### Approver direction' + (o.approverName ? ' (' + stripEmails(o.approverName).trim() + ')' : '') + '\n' + stripEmails(o.decisionNote).trim().slice(0, 4000));
    return {
      title: cardTitle,
      notes: parts.join('\n\n').slice(0, 20000)
    };
  }

  return {
    DAY_MS: DAY_MS,
    KINDS: KINDS,
    STATES: STATES,
    TRIGGERS: TRIGGERS,
    APPROVER_MODES: APPROVER_MODES,
    OUTPUT_MODES: OUTPUT_MODES,
    DEFAULTS: DEFAULTS,
    validKind: validKind,
    kindLabel: kindLabel,
    outputLabel: outputLabel,
    clampDays: clampDays,
    normalizeSettings: normalizeSettings,
    isBlockerLabel: isBlockerLabel,
    hasBlockerSignal: hasBlockerSignal,
    isStalledCard: isStalledCard,
    defaultOutputForKind: defaultOutputForKind,
    resolvedOutput: resolvedOutput,
    canApprove: canApprove,
    canWithdraw: canWithdraw,
    stripEmails: stripEmails,
    prCardForBlocker: prCardForBlocker
  };
});
