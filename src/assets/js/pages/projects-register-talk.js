// Proposing a project by talking it through with Sofya (projects-register.html), as adding a problem is (problem-new.js;
// what they share: guided-talk.js). Beside the conversation, what the project needs, each ticked once Sofya has it
// (projectInterview, functions/project-interview.js). What she gathers goes in the form (BoldProjectForm,
// projects-register.js), which shows once it's all there, to check, finish and propose. Filling in the form instead is
// one click away, either way, with everything kept; ?mode=form opens on it.
(function(){
  'use strict';
  var F = window.BoldProjectForm;
  if (!F) return;
  var el = function(id){ return document.getElementById(id); };
  var OPENING = {
    project: 'Tell me about the project: what are you trying to do, and what made you want to do it?',
    pan: 'Tell me about the pan-project: which projects does it bring together, and what for?',
    moonshot: 'Tell me about the moonshot: what ambitious result are you after, and why does it matter?',
    northstar: 'Tell me about the northstar: what long-term goal should our moonshots serve?'
  };
  var log = BoldGuidedTalk.log(el('pgLog')), chat = el('pgChatForm'), input = el('pgChatInput'), send = el('pgSend'), status = el('pgStatus');
  var review = el('pgReview'), form = el('projectForm');
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var SOFYA_WAIT = 180000;
  var asked = /[?&]mode=form(&|$)/.test(location.search) ? 'form' : 'chat';
  var userId = null, epoch = 0, canWrite = false, talking = false, mode = asked, turns = [], done = false;

  var drafts = BoldGuidedTalk.drafts({ collection: 'projectDrafts', box: el('pgDrafts'), list: el('pgDraftList'), fresh: el('pgNew'), note: el('pgSavedNote'),
    mine: function(d){ return !(d.draft && d.draft.project); },   // not a registered project's pitch (project-pitch-talk.js)
    row: function(){
      if (turns.length < 2) return null;
      var d = F.read();
      return { turns: turns, draft: d, done: done, title: d.title || turns[1].content };
    },
    open: function(d){ open(d); input.focus(); }, gone: function(){ start(); }, busy: function(){ return talking; }, say: function(m){ status.textContent = m; } });

  // What it needs, in the order Sofya asks for it: by its level.
  function needs(d){
    var one = function(label, has){ return [label, !!has]; }, some = ' <small>(optional)</small>';
    return [one('A title', d.title)]
      .concat(d.level === 'project' ? BoldPitch.PIECES.map(function(p){ return one(p.label, d.pitch[p.key]); }) : [one('An abstract', d.abstract)])
      .concat([one('Keywords' + some, d.keywords.length)])
      .concat(d.level === 'project' || d.level === 'pan' ? [one('Its open problem', d.problem_id), one('Its moonshots' + some, d.parent_ids.length)] : [])
      .concat(d.level === 'moonshot' ? [one('Its northstars', d.parent_ids.length)] : []);
  }
  // What Sofya gathers is there (as the server's project-interview.js complete()).
  function complete(d){ return !!d.title && (d.level === 'project' ? !BoldPitch.issue(d.pitch, true) : !!d.abstract); }
  function drawNeeds(){
    el('pgChecks').innerHTML = needs(F.read()).map(function(n){ return '<li class="' + (n[1] ? 'is-done' : '') + '"><span>' + n[0] + '</span></li>'; }).join('');
    el('pgToReview').hidden = review.hidden || mode === 'form';
  }
  function controls(){
    var on = !!userId && canWrite && !talking;
    input.disabled = send.disabled = !on;
    input.title = userId && !canWrite ? BOLD.cannotReason('projects', 'edit') : '';
    el('pgRestart').hidden = turns.length < 2;
    el('pgRestart').disabled = el('pgSwitch').disabled = talking;
    // The form is what's sent with the next message, and what Sofya fills in: not while she answers.
    review.inert = talking;
    Array.prototype.forEach.call(document.querySelectorAll('input[name="pfLevel"]'), function(r){ r.disabled = talking; });
  }
  function toReview(focus){
    review.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    if (focus) el('pfTitle').focus({ preventScroll: true });
  }
  // The way they're on: the conversation with its checklist, or the form alone.
  function applyMode(){
    var alone = mode === 'form', sofya = BOLD.agents.name('sofya');
    el('pgChatPart').hidden = el('pgNeedsPart').hidden = alone;
    el('pgTalk').classList.toggle('is-form', alone);
    el('pgReviewHead').hidden = el('pgReviewHint').hidden = alone;
    el('pgSwitch').textContent = alone ? 'Talk it through with ' + sofya + ' instead' : 'Fill in the form instead';
    el('pgSwitch').hidden = false;
    el('pgBusy').hidden = true;
    review.hidden = !alone && !done;
    drawNeeds();
  }
  function switchTo(to){
    if (to === mode || talking) return;
    mode = to; applyMode();
    if (to === 'form') toReview(true); else input.focus();
  }
  function opening(){ turns = [{ role: 'assistant', content: OPENING[F.level()] }]; log.draw(turns); }
  function start(){
    F.fill({ level: F.level(), parent_ids: F.partOf() });
    done = false; opening(); drafts.set(null); status.textContent = '';
    applyMode(); controls();
  }
  // Picking one up: the conversation as it was, and what Sofya had gathered, in the form.
  function open(d){
    if (!d || talking) return;
    F.fill(d.draft || {});
    turns = (d.turns || []).slice(); done = !!d.done; mode = 'chat'; status.textContent = '';
    log.draw(turns); drafts.set(d.id);
    applyMode(); controls();
  }

  el('pgSwitch').addEventListener('click', function(){ switchTo(mode === 'form' ? 'chat' : 'form'); });
  el('pgBusyForm').addEventListener('click', function(){ switchTo('form'); });
  el('pgToReview').addEventListener('click', function(){ toReview(true); });
  el('pgNew').addEventListener('click', function(){ if (!talking) { start(); input.focus(); } });
  el('pgRestart').addEventListener('click', function(){ if (!talking) { start(); input.focus(); } });
  function edited(){ if (!talking) { drawNeeds(); drafts.soon(); } }
  form.addEventListener('input', edited);
  form.addEventListener('change', edited);
  form.addEventListener('click', function(){ setTimeout(edited, 0); });   // a keyword added or removed
  // Its level changed, here or by the + menu (the address): Sofya opens for that level, and what she needs changes.
  function levelChanged(){
    if (turns.length < 2) opening(); else { done = complete(F.read()); drafts.soon(); }
    applyMode(); controls();
  }
  Array.prototype.forEach.call(document.querySelectorAll('input[name="pfLevel"]'), function(r){ r.addEventListener('change', levelChanged); });
  window.addEventListener('hashchange', levelChanged);

  chat.addEventListener('submit', function(e){
    e.preventDefault();
    var q = input.value.trim();
    if (!q || talking || !userId || !canWrite) return;
    var generation = epoch, level = F.level();
    turns.push({ role: 'user', content: q });
    log.you(q);
    input.value = ''; input.dispatchEvent(new Event('input'));
    log.thinking();
    talking = true; el('pgBusy').hidden = true; controls();
    firebase.app().functions('europe-west2').httpsCallable('projectInterview', { timeout: SOFYA_WAIT })({ turns: turns, level: level, draft: F.read() }).then(function(x){
      if (generation !== epoch) return;
      var r = x.data, first = !done;
      F.fill(r.draft);
      turns.push({ role: 'assistant', content: r.reply, actions: r.actions || [] });
      done = done || complete(F.read());
      log.settle(); log.say(r.reply, r.actions);
      applyMode();
      if (done && first) toReview(false);
      drafts.persist();
    }).catch(function(err){
      if (generation !== epoch) return;
      turns.pop(); log.settle();
      // Sofya failing or slow: the form, with what she has gathered so far, is one click away.
      if (err && err.code === 'functions/invalid-argument') log.note(err.message);
      else { console.error('[BOLD Lab] project interview failed', err); el('pgBusy').hidden = false; }
      input.value = q;
    }).then(function(){
      if (generation !== epoch) return;
      talking = false; controls(); input.focus({ preventScroll: done });
    });
  });
  // Enter sends; Shift+Enter is a new line.
  input.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); chat.requestSubmit(); } });

  // Proposed: its draft goes.
  F.proposed = function(){ return drafts.done(); };

  BOLD.onAccess(function(){ canWrite = BOLD.can('projects', 'edit'); controls(); });
  var first = true, want = (location.search.match(/[?&]draft=([A-Za-z0-9]+)/) || [])[1];
  BOLD.onUser(function(user){
    var uid = user && user.uid;
    if (!first && uid === userId) return;
    var generation = ++epoch;
    first = false; userId = uid; talking = false;
    drafts.person(user && user.email ? String(user.email).toLowerCase() : '');
    start();
    if (!user) { status.textContent = 'Sign in to propose a project.'; return; }
    drafts.load().then(function(){
      if (generation !== epoch || !want) return;
      var d = drafts.find(want); want = '';
      if (d) open(d); else status.textContent = 'That draft isn’t there any more.';
    });
  });
})();
