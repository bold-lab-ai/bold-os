// A project's one-liner (its `oneLiner`: what you'd say of it, should it be in the news), written by talking it through
// with Jude, on its page (project.js), as its pitch is (project-pitch-talk.js; what they share: guided-talk.js). Jude
// proposes one from its pitch or abstract (projectInterview with `oneLiner`), and changes it as they say. Under the
// conversation, its box, to check, change and save. One she proposed already (`proposal`, shown greyed on the page until
// accepted) starts the conversation. The box alone is one click away, either way.
// create(o): title, abstract: the project's (its pitch joined); value: the one it has; talk: start with Jude; why: why
// Jude can't, or ''; actionsHtml: Save and Cancel (#oneLinerSave, #editCancel), and their error; save(), cancel().
// → { el, focus }.
window.BoldOneLinerTalk = (function(){
  'use strict';
  // The first turn, asked by the page, so not shown as theirs.
  var START = 'Propose one, from the project’s pitch.';

  function create(o){
    var P = window.BoldPitch, esc = BOLD.escapeHtml, sofya = esc(BOLD.agents.name('sofya'));
    var root = document.createElement('div');
    root.className = 'pb-talk is-one';
    root.innerHTML = '<section class="ha-box is-open pb-talk-box" aria-label="Write the one-liner with ' + sofya + '">' + BoldGuidedTalk.chatHtml({ form: 'Write it yourself' }) +
      '<div class="pb-review" data-pt="review"><h2 class="pb-review-head" data-pt="head">Check and save</h2>' +
        '<textarea id="oneLinerText" class="no-tags md-field" data-md="line" data-md-count="true" data-preview-class="pj-line-preview" rows="2" maxlength="' + P.ONE_LINER_MAX + '" aria-label="One-liner" placeholder="What would you say, should the project be in the news?">' + esc(o.value || '') + '</textarea>' + o.actionsHtml + '</div>' +
      '<p class="pb-switch"><button type="button" class="btn-text" data-pt="switch"></button> <button type="button" class="btn-text" data-pt="leave">Cancel</button></p></section>';
    var at = {};
    Array.prototype.forEach.call(root.querySelectorAll('[data-pt]'), function(x){ at[x.getAttribute('data-pt')] = x; });
    var box = root.querySelector('#oneLinerText'), log = BoldGuidedTalk.log(at.log);
    var mode = o.talk && !o.why ? 'chat' : 'form', turns = [], talking = false;

    function draw(){
      var alone = mode === 'form';
      at.chatPart.hidden = at.head.hidden = alone;
      root.classList.toggle('is-form', alone);
      at.review.hidden = !alone && !box.value;
      at.leave.hidden = !at.review.hidden;   // the box has its own
      at.review.inert = talking;             // sent with the next message, and changed by the answer
      at['switch'].innerHTML = alone ? 'Talk it through with ' + sofya + ' instead' : 'Write it yourself instead';
      at['switch'].disabled = talking || (alone && !!o.why);
      at['switch'].title = alone ? o.why : '';
      at.input.disabled = at.send.disabled = at.restart.disabled = talking;
      at.restart.hidden = turns.length < 3;
      BoldMdField.sync(box);                 // its count, when Jude wrote in it
    }
    // One turn; `q` their message, or START.
    function ask(q){
      var mine = q !== START;
      turns.push({ role: 'user', content: q });
      if (mine) log.you(q);
      log.thinking();
      talking = true; at.busy.hidden = true; draw();
      return firebase.app().functions('europe-west2').httpsCallable('projectInterview', { timeout: 180000 })({ oneLiner: true, turns: turns,
        project: { title: o.title || '', abstract: o.abstract || '' }, draft: { one_liner: box.value.trim() } }).then(function(x){
        if (x.data.draft.one_liner) box.value = x.data.draft.one_liner;
        turns.push({ role: 'assistant', content: x.data.reply, actions: x.data.actions || [] });
        log.settle(); log.say(x.data.reply, x.data.actions);
        talking = false; draw();
      }).catch(function(err){
        turns.pop(); log.settle();
        if (err && err.code === 'functions/invalid-argument') log.note(err.message);
        else { console.error('[BOLD Lab] one-liner interview failed', err); at.busy.hidden = false; }
        if (mine) at.input.value = q;
        talking = false; draw();
      });
    }
    function start(){
      turns = []; log.draw(turns);
      if (!o.proposal) return ask(START);
      turns = [{ role: 'user', content: START }, { role: 'assistant', content: '**' + o.proposal + '**\n\nWhat would you change?' }];
      log.draw(turns.slice(1));
      if (!box.value) box.value = o.proposal;
      draw();
      at.input.focus({ preventScroll: true });
    }

    at.chat.addEventListener('submit', function(e){
      e.preventDefault();
      var q = at.input.value.trim();
      if (!q || talking) return;
      at.input.value = ''; at.input.dispatchEvent(new Event('input'));
      // Jude was busy when it opened: the first message still comes after what starts it.
      if (!turns.length) turns.push({ role: 'user', content: START }, { role: 'assistant', content: 'What should it say?' });
      ask(q).then(function(){ if (root.isConnected) at.input.focus({ preventScroll: true }); });
    });
    // Enter sends; Shift+Enter is a new line. In the box, one line, Enter saves.
    at.input.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); at.chat.requestSubmit(); } });
    box.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!talking) o.save(); } });
    function switchTo(to){
      if (talking) return;
      mode = to; at.busy.hidden = true; draw();
      if (to === 'form') box.focus(); else if (turns.length) at.input.focus(); else start();
    }
    at['switch'].addEventListener('click', function(){ switchTo(mode === 'form' ? 'chat' : 'form'); });
    at.busyForm.addEventListener('click', function(){ switchTo('form'); });
    at.restart.addEventListener('click', function(){ if (!talking) { box.value = o.value || ''; start(); } });
    root.querySelector('#oneLinerSave').addEventListener('click', function(){ if (!talking) o.save(); });
    [root.querySelector('#editCancel'), at.leave].forEach(function(b){ b.addEventListener('click', o.cancel); });

    draw();
    return { el: root, focus: function(){ if (mode === 'form') box.focus({ preventScroll: true }); else start(); } };
  }
  return { create: create };
})();
