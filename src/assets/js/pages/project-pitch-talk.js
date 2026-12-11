// Writing the pitch of a project that has none yet, by talking it through with Sofya, on its page (project.js, Write it
// as a pitch), as proposing a project is (projects-register-talk.js; what they share: guided-talk.js). Sofya starts from
// the project's abstract, if it has one (projectInterview with `project`, functions/project-interview.js writePitch).
// Beside the conversation, the five parts, each ticked once written; under it, once they all are, their boxes, to check
// and save. The boxes alone are one click away, either way, with everything kept. Kept as a private draft, the
// project's id in it, until it's saved.
// create(o): id, title, abstract: the project's; oldHtml: its abstract, shown with the boxes; actionsHtml: Save and
// Cancel (#pitchSave, #editCancel), and their error; save(), cancel(). → { el, focus, done() once it's saved }.
window.BoldPitchTalk = (function(){
  'use strict';
  var SOFYA_WAIT = 180000;
  // The first turn, when there's an abstract: asked by the page, so not shown as theirs.
  var START = 'Start from the project’s abstract.';
  var OPENING = 'Tell me about the project: what problem is it trying to solve, and why does it matter?';

  function create(o){
    var P = window.BoldPitch, esc = BOLD.escapeHtml, sofya = esc(BOLD.agents.name('sofya'));
    var root = document.createElement('div');
    root.className = 'pb-talk';
    root.innerHTML =
      '<section class="ha-box is-open pb-talk-box" aria-label="Write the pitch with ' + sofya + '">' +
        '<div data-pt="chatPart"><ol class="ha-log" data-pt="log" aria-live="polite"></ol>' +
          '<p class="pb-busy" role="alert" data-pt="busy" hidden>' + sofya + ' is busy right now. <button type="button" class="btn-text" data-pt="busyForm">Write it yourself</button>: what it has gathered comes with you.</p>' +
          '<div class="ha-fold"><form class="ha-form" data-pt="chat" novalidate>' +
            '<textarea class="md-field no-tags" data-md-breaks="true" rows="2" maxlength="4000" data-pt="input" aria-label="Reply to ' + sofya + '" placeholder="Reply to ' + sofya + '…"></textarea>' +
            '<div class="ha-actions"><button type="button" class="btn-text" data-pt="restart" hidden>Start again</button><button type="submit" class="btn-box is-primary" data-pt="send">Send</button></div></form></div>' +
          '<p class="ha-saved"><span data-pt="saved" hidden>Saved as a draft: only you see it. </span>' + sofya + ' logs conversations to improve it.</p></div>' +
        '<div class="pb-review" data-pt="review" hidden><h2 class="pb-review-head" data-pt="head">Check and save</h2>' +
          (o.oldHtml ? '<div class="detail-abstract-label">The abstract it replaces</div><div class="abstract-render pj-old">' + o.oldHtml + '</div>' : '') +
          '<div id="pitchBoxes">' + BoldPitchField.html() + '</div>' + o.actionsHtml + '</div>' +
        '<p class="pb-switch"><button type="button" class="btn-text" data-pt="switch"></button> <button type="button" class="btn-text" data-pt="leave">Cancel</button></p>' +
      '</section>' +
      '<aside class="pb-needs"><div data-pt="needsPart"><h2 class="home-box-title">What it needs</h2><ul class="pb-checks" data-pt="checks"></ul></div>' +
        '<button type="button" class="btn-text" data-pt="toReview" hidden>Check and save &darr;</button><p class="pb-status" role="status" data-pt="status"></p></aside>';
    var at = {};
    Array.prototype.forEach.call(root.querySelectorAll('[data-pt]'), function(x){ at[x.getAttribute('data-pt')] = x; });
    var boxes = root.querySelector('#pitchBoxes'), log = BoldGuidedTalk.log(at.log);
    var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var canTalk = BOLD.can('projects', 'edit'), mode = canTalk ? 'chat' : 'form';
    var turns = [], talking = false, done = false, filling = false;
    BoldPitchField.wire(boxes);

    function read(){ return P.normalize(BoldPitchField.read(boxes)); }
    function fill(pitch){
      filling = true;
      Array.prototype.forEach.call(boxes.querySelectorAll('.pitch-piece'), function(b){
        var ta = b.querySelector('textarea');
        ta.value = (pitch && pitch[b.getAttribute('data-pitch')]) || '';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      });
      filling = false;
    }
    var drafts = BoldGuidedTalk.drafts({ collection: 'projectDrafts', note: at.saved,
      mine: function(d){ return !!d.draft && d.draft.project === o.id; },
      row: function(){ return turns.length < 2 ? null : { turns: turns, draft: { project: o.id, pitch: read() }, done: done, title: o.title }; } });

    function draw(){
      var pitch = read(), alone = mode === 'form';
      at.checks.innerHTML = P.PIECES.map(function(p){ return '<li class="' + (pitch[p.key] ? 'is-done' : '') + '"><span>' + esc(p.label) + '</span></li>'; }).join('');
      at.chatPart.hidden = at.needsPart.hidden = at.head.hidden = alone;
      root.classList.toggle('is-form', alone);
      at.review.hidden = !alone && !done;
      at.leave.hidden = !at.review.hidden;   // the boxes have their own
      at.toReview.hidden = at.review.hidden || alone;
      at['switch'].innerHTML = alone ? 'Talk it through with ' + sofya + ' instead' : 'Write it yourself instead';
      at['switch'].disabled = talking || (alone && !canTalk);
      at['switch'].title = canTalk ? '' : BOLD.cannotReason('projects', 'edit');
      at.input.disabled = at.send.disabled = at.restart.disabled = talking || !canTalk;
      at.restart.hidden = turns.length < 2;
      // What's sent with the next message, and what Sofya fills in: not while she answers.
      at.review.inert = talking;
    }
    function toReview(focus){
      at.review.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
      if (focus) boxes.querySelector('textarea').focus({ preventScroll: true });
    }
    function shown(){ return turns.filter(function(t){ return t.content !== START; }); }
    function opening(){ turns = [{ role: 'assistant', content: OPENING }]; log.draw(turns); }

    // One turn; `q` their message, or START.
    function ask(q){
      var mine = q !== START;
      turns.push({ role: 'user', content: q });
      if (mine) log.you(q);
      log.thinking();
      talking = true; at.busy.hidden = true; draw();
      return firebase.app().functions('europe-west2').httpsCallable('projectInterview', { timeout: SOFYA_WAIT })({ turns: turns,
        project: { id: o.id, title: o.title || '', abstract: o.abstract || '' }, draft: { pitch: read() } }).then(function(x){
        var first = !done;
        fill(x.data.draft.pitch);
        turns.push({ role: 'assistant', content: x.data.reply, actions: x.data.actions || [] });
        done = done || !P.issue(read(), true);
        log.settle(); log.say(x.data.reply, x.data.actions);
        talking = false; draw();
        if (done && first && mine && root.isConnected) toReview(false);
        drafts.persist();
      }).catch(function(err){
        turns.pop(); log.settle();
        if (err && err.code === 'functions/invalid-argument') log.note(err.message);
        else { console.error('[BOLD Lab] pitch interview failed', err); at.busy.hidden = false; }
        if (mine) at.input.value = q; else opening();
        talking = false; draw();
      });
    }
    function start(){
      drafts.set(null); fill(null); done = false; turns = []; log.draw(turns); at.busy.hidden = true;
      if (o.abstract && canTalk) return ask(START);
      opening(); draw();
    }

    at.chat.addEventListener('submit', function(e){
      e.preventDefault();
      var q = at.input.value.trim();
      if (!q || talking || !canTalk) return;
      at.input.value = ''; at.input.dispatchEvent(new Event('input'));
      ask(q).then(function(){ if (root.isConnected) at.input.focus({ preventScroll: done }); });
    });
    // Enter sends; Shift+Enter is a new line.
    at.input.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); at.chat.requestSubmit(); } });
    function switchTo(to){ if (talking) return; mode = to; at.busy.hidden = true; draw(); if (to === 'form') toReview(true); else at.input.focus(); }
    at['switch'].addEventListener('click', function(){ switchTo(mode === 'form' ? 'chat' : 'form'); });
    at.busyForm.addEventListener('click', function(){ switchTo('form'); });
    at.toReview.addEventListener('click', function(){ toReview(true); });
    at.restart.addEventListener('click', async function(){
      if (talking) return;
      var ok = await BOLD.confirmAction({ title: 'Start again?', go: 'Start again', effects: ['Delete this conversation and the pitch written so far'] });
      if (!ok || talking) return;
      drafts.done().then(function(){ drafts.person(email); start(); });
    });
    boxes.addEventListener('input', function(){ if (!filling && !talking) { draw(); drafts.soon(); } });
    root.querySelector('#pitchSave').addEventListener('click', function(){ if (!talking) o.save(); });
    [root.querySelector('#editCancel'), at.leave].forEach(function(b){ b.addEventListener('click', function(){ drafts.persist(); o.cancel(); }); });

    // Where they left it, or from the start.
    var user = BOLD.getAuth().currentUser, email = String((user && user.email) || '').toLowerCase();
    talking = true; draw(); log.thinking();
    drafts.person(email);
    drafts.load().then(function(){
      var d = drafts.latest();
      talking = false; log.settle();
      if (!d) return start();
      turns = (d.turns || []).slice(); done = !!d.done;
      fill(d.draft.pitch); log.draw(shown()); drafts.set(d.id); draw();
    });

    return { el: root, focus: function(){ if (mode === 'chat') at.input.focus({ preventScroll: true }); }, done: function(){ return drafts.done(); } };
  }
  return { create: create };
})();
