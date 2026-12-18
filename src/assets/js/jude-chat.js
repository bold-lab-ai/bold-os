// Talking to Jude, the one box for it: on the home page under the letter (index.js), and on its own page with the past
// ones beside it (pages/jude.js). They write (Markdown, md-field.js), it answers (homeLetter 'ask', functions/bold-llm.js)
// with the conversation so far, which is kept as a private conversation of theirs. While nothing's been said, starters:
// something wrong with BOLD.OS, something new for it (both a talk that ends in a card for BOLD OS's board,
// functions/os-report.js, which they check and add), then a few from their day. Its styles: jude-chat.css, and bold.css .ha-*.
// mount(box, o): o: user(), who's signed in; on(), whether Jude answers (firstOf); mine(), optional: their projects
// (getMyProjects), for a starter; note(id), optional: a line under the box once the talk is kept; keep, optional: what the
// talk is kept under in this browser for the visit; onChange(id), optional: it's another conversation now ('' a new one).
// -> { drawStarters, show(id, messages), ask(text), reset, focus }.
window.BoldJudeChat = (function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  // Who answers first, by the lab's choice (settings/homeLetter; functions/home-letter.js ladderOf): 'sofya', 'claude' or 'rules' (nobody).
  function firstOf(x){ return Array.isArray(x.ladder) && x.ladder.length ? x.ladder[0] : x.writer === 'claude' ? (x.model === 'sofya' ? 'sofya' : 'claude') : 'rules'; }
  function html(){
    return '<ol class="ha-log" aria-live="polite"></ol>' +
      '<ul class="ha-starters" aria-label="Start with"></ul>' +
      '<div class="ha-fold"><form class="ha-form" id="homeAskForm" novalidate data-draft-scope="home-ask">' +
      '<textarea class="md-field" data-md-breaks="true" rows="2" maxlength="4000" aria-label="Ask Jude" placeholder="Ask Jude anything about the lab…"></textarea>' +
      '<div class="ha-actions"><span class="ha-effort"></span><button type="button" class="btn-text ha-new" hidden>New conversation</button><button type="submit" class="btn-box is-primary">Send</button></div>' +
      '</form></div>' +
      '<p class="ha-report" hidden><button type="button" class="btn-box ha-report-go">Add it to the board</button> <span class="ha-report-note">Jude drafts the card; you check it first.</span></p>' +
      '<form class="ha-card" hidden novalidate data-draft-scope="home-card">' +
      '<p class="ha-card-head">For BOLD OS&rsquo;s board</p>' +
      '<label>Title<input class="ha-card-title" maxlength="200" required></label>' +
      '<label>Description<textarea class="ha-card-notes no-tags" rows="8" maxlength="20000"></textarea></label>' +
      '<div class="ha-actions"><button type="button" class="btn-text ha-card-cancel">Cancel</button><button type="submit" class="btn-box is-primary">Add the card</button></div>' +
      '</form>';
  }
  function mount(box, o){
    box.innerHTML = html();
    var log = [], intent = '', conv = '', era = 0;
    if (o.keep) try {
      log = JSON.parse(sessionStorage.getItem(o.keep + 'Log') || '[]') || [];
      intent = sessionStorage.getItem(o.keep + 'Intent') || ''; conv = sessionStorage.getItem(o.keep + 'Conv') || '';
    } catch (e){}
    var list = box.querySelector('.ha-log'), form = box.querySelector('.ha-form'), text = form.querySelector('textarea');
    var send = form.querySelector('button[type="submit"]'), fresh = box.querySelector('.ha-new');
    var starters = box.querySelector('.ha-starters'), report = box.querySelector('.ha-report'), reportGo = box.querySelector('.ha-report-go');
    // How much Jude thinks first (homeLetter 'ask' effort): their choice, kept in this browser; off by default.
    box.querySelector('.ha-effort').innerHTML = BoldEffort.html({ value: 'off', aria: 'How much ' + BOLD.agents.name('sofya') + ' thinks before answering' });
    var EFFORT = 'boldHomeAskEffort', effortPick = box.querySelector('.effort-select');
    try { var kept = localStorage.getItem(EFFORT); if (kept && effortPick.querySelector('option[value="' + kept + '"]')) effortPick.value = kept; } catch (e){}
    effortPick.addEventListener('change', function(){ try { localStorage.setItem(EFFORT, effortPick.value); } catch (e){} });
    var card = box.querySelector('.ha-card'), still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    function md(t){ return window.BoldMarkdown ? BoldMarkdown.render(t, { breaks: true }) : '<p>' + esc(t) + '</p>'; }
    function item(m, isNew){
      return '<li class="ha-msg ha-' + m.who + (isNew ? ' is-new' : '') + '"><p class="ha-who">' + (m.who === 'you' ? 'You' : esc(BOLD.agents.name('sofya'))) + '</p><div class="ha-text md-desc">' + md(m.text) + '</div>' + BOLD.agents.actionsHtml(m.actions) +
        (m.id && m.conv ? BOLD.agents.rateHtml({ source: 'bold-llm' }, 'conversations/' + m.conv + '/messages/' + m.id, false) : '') + '</li>';
    }
    function save(){ if (o.keep) try { sessionStorage.setItem(o.keep + 'Log', JSON.stringify(log.slice(-40))); sessionStorage.setItem(o.keep + 'Intent', intent); } catch (e){} }
    function keepConv(){ if (o.keep) try { if (conv) sessionStorage.setItem(o.keep + 'Conv', conv); else sessionStorage.removeItem(o.keep + 'Conv'); } catch (e){} }
    function changed(){ if (o.onChange) o.onChange(conv); }
    // BOLD LLM's answer (homeLetter 'ask'), or what went wrong. The talk is kept as a private conversation of theirs
    // (functions/bold-llm.js), its id for the visit (sessionStorage), so the next message goes on in it.
    var saved = document.createElement('p');
    saved.className = 'ha-saved';
    function drawSaved(){
      saved.hidden = !conv || !o.note;
      saved.innerHTML = saved.hidden ? '' : o.note(conv);
    }
    box.insertBefore(saved, form.parentNode.nextSibling);
    // What shows around the talk: the starters before it, New conversation during it, and while they're reporting,
    // the way to the card once Jude has answered.
    function drawAround(){
      list.hidden = !log.length;
      starters.hidden = !!log.length;
      fresh.hidden = !log.length;
      report.hidden = !intent || !conv || !log.some(function(m){ return m.who === 'bold'; }) || !card.hidden;
      var may = !window.BOLD || !BOLD.can || BOLD.can('projects', 'edit');
      reportGo.disabled = !may;
      reportGo.title = may ? '' : BOLD.cannotReason('projects', 'edit');
      drawSaved();
    }
    function draw(){ list.innerHTML = log.map(function(m){ return item(m); }).join(''); drawAround(); }
    // Another talk: what's still being answered in this one is kept with it (functions/bold-llm.js), not shown here.
    function leave(){ era++; send.disabled = false; card.hidden = true; }
    function reset(){ leave(); log = []; intent = ''; conv = ''; keepConv(); save(); draw(); }
    // One of their past ones: its id, and what was said: [{ who: 'you' | 'bold', text, id, actions }].
    function show(id, messages){
      leave();
      conv = id; intent = '';
      log = messages.map(function(m){ return Object.assign({ conv: id }, m); });
      keepConv(); save(); draw();
    }
    fresh.addEventListener('click', function(){ reset(); changed(); try { text.focus({ preventScroll: true }); } catch (e){ text.focus(); } });
    // Without BOLD LLM on for them (the #ask preview): that it isn't, and a way to what they asked meanwhile.
    function placeholder(q){
      var words = q.replace(/[#*_`>\[\]()?!.,;:]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 8).join(' ');
      return BOLD.agents.name('sofya') + ' isn’t on: PIs and admins turn it on in Settings › BOLD Agent.' +
        (words ? '\n\nMeanwhile, [search BOLD.OS for “' + words + '”](search.html?q=' + encodeURIComponent(words) + ').' : '');
    }
    function fn(){ return firebase.app().functions('europe-west2').httpsCallable('homeLetter', { timeout: 300000 }); }
    function answer(q, mine){
      if (!o.on()) return Promise.resolve(placeholder(q));
      // Up to 5 minutes: it may read several things first.
      return fn()({ action: 'ask', text: q, conversation: conv || null, intent: intent || null, effort: effortPick.value || 'off' })
        .then(function(r){
          var d = r.data || {};
          if (mine === era && d.conversation && d.conversation !== conv) { conv = d.conversation; keepConv(); changed(); }
          return { text: String(d.text || ''), actions: d.actions || [], id: d.id || '', conv: d.conversation || '' };
        })
        .catch(function(err){ console.error('[BOLD Lab] Jude’s answer failed', err); return (err && err.message && err.code !== 'functions/internal') ? err.message : 'Jude couldn’t answer just now — try again.'; });
    }
    // Jude's answer writes itself out, word by word, as a model streams.
    function stream(full, actions, id, at){
      var m = { who: 'bold', text: full, actions: actions || [], id: id || '', conv: at || '' };
      log.push(m); save();
      list.hidden = false;
      list.insertAdjacentHTML('beforeend', item(Object.assign({}, m, { text: '' }), true));
      var el = list.lastElementChild.querySelector('.ha-text'), parts = full.split(/(\s+)/), n = 0;
      drawAround();
      if (still) { el.innerHTML = md(full); return; }
      el.classList.add('is-streaming');
      var tick = setInterval(function(){
        n += 2;
        el.innerHTML = md(parts.slice(0, n).join(''));
        if (n >= parts.length) { clearInterval(tick); el.classList.remove('is-streaming'); el.innerHTML = md(full); }
      }, 35);
    }
    function say(q){
      log.push({ who: 'you', text: q }); save();
      list.insertAdjacentHTML('beforeend', item({ who: 'you', text: q }, true));
      drawAround();
      // While it thinks: a quiet line, replaced by the answer as it writes itself out.
      list.insertAdjacentHTML('beforeend', '<li class="ha-msg ha-bold ha-pending"><p class="ha-who">' + esc(BOLD.agents.name('sofya')) + '</p><div class="ha-text"><p>Thinking…</p></div></li>');
      send.disabled = true;
      var mine = era;
      answer(q, mine).then(function(a){
        if (mine !== era) return;
        var p = list.querySelector('.ha-pending');
        if (p) p.remove();
        send.disabled = false;
        if (typeof a === 'string') a = { text: a };
        stream(a.text || 'Nothing to say to that.', a.actions, a.id, a.conv);
      });
    }
    form.addEventListener('submit', function(e){
      e.preventDefault();
      var q = text.value.trim();
      if (!q || send.disabled) return;
      text.value = ''; text.dispatchEvent(new Event('input'));
      say(q);
    });
    // Enter sends; Shift+Enter is a new line.
    text.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    // r: to the box, from anywhere but a field.
    document.addEventListener('keydown', function(e){
      var t = e.target, tag = t && t.tagName;
      if (e.key !== 'r' || e.metaKey || e.ctrlKey || e.altKey || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      e.preventDefault(); text.focus();
    });

    // The starters: one click says it. The first two start a report (a new conversation, with its intent).
    var STARTERS = [
      { label: 'Something’s wrong with BOLD.OS', say: 'Something’s wrong with BOLD.OS.', intent: 'bug' },
      { label: 'I’d like BOLD.OS to do something new', say: 'I’d like BOLD.OS to do something it doesn’t yet.', intent: 'feature' }
    ];
    function day(){
      var xs = [{ label: 'What’s on my plate this week?', say: 'What’s on my plate this week?' }];
      var mine = o.mine && o.mine() ? [].concat(o.mine().owner || [], o.mine().author || [], o.mine().member || []).filter(function(p){ return p && p.title; }) : [];
      if (mine.length) xs.push({ label: 'What’s new on ' + mine[0].title + '?', say: 'What’s new on ' + mine[0].title + '?' });
      else xs.push({ label: 'Which projects could use my help?', say: 'Which projects could use my help?' });
      xs.push({ label: 'What is the lab talking about?', say: 'What is the lab talking about lately?' });
      return xs;
    }
    var shown = [];
    function drawStarters(){
      shown = STARTERS.concat(day());
      starters.innerHTML = shown.map(function(x, i){
        return '<li><button type="button" class="ha-starter' + (x.intent ? ' is-os' : '') + '" data-i="' + i + '">' + esc(x.label) + '</button></li>';
      }).join('');
    }
    starters.addEventListener('click', function(e){
      var b = e.target.closest('.ha-starter'), x = b && shown[Number(b.getAttribute('data-i'))];
      if (!x || send.disabled) return;
      if (x.intent) { reset(); changed(); intent = x.intent; save(); }
      say(x.say);
    });
    drawStarters();

    // The card: drafted by Jude from the talk, edited here, added to BOLD OS's board as them (firestore.rules
    // projectWorkspaces/{id}/work), after asking: the board posts each new card in its project's channel.
    var draft = null;
    reportGo.addEventListener('click', function(){
      if (!conv || !intent) return;
      reportGo.disabled = true; reportGo.textContent = 'Drafting…';
      fn()({ action: 'card', conversation: conv, intent: intent }).then(function(r){
        draft = r.data || {};
        card.querySelector('.ha-card-title').value = draft.title || '';
        card.querySelector('.ha-card-notes').value = draft.notes || '';
        card.hidden = false; drawAround();
        card.querySelector('.ha-card-title').focus();
      }).catch(function(err){
        console.error('[BOLD Lab] drafting the card failed', err);
        stream((err && err.message) || 'Jude couldn’t draft the card just now — try again.');
      }).then(function(){ reportGo.textContent = 'Add it to the board'; drawAround(); });
    });
    card.querySelector('.ha-card-cancel').addEventListener('click', function(){ card.hidden = true; drawAround(); });
    card.addEventListener('submit', function(e){
      e.preventDefault();
      var title = card.querySelector('.ha-card-title').value.trim().slice(0, 200), notes = card.querySelector('.ha-card-notes').value.trim().slice(0, 20000);
      var user = o.user();
      if (!title || !draft || !user) return;
      var go = card.querySelector('button[type="submit"]');
      BOLD.confirmAlways({ title: 'Add “' + title + '” to BOLD OS’s board?', go: 'Add it',
        effects: [{ key: 'announce', text: 'Post it in #proj-bold-os on Slack, for everyone in the channel' }] }).then(function(ok){
        if (!ok) return;
        go.disabled = true;
        var now = Date.now(), email = String(user.email || '').toLowerCase();
        return firebase.firestore(BOLD.getApp()).collection('projectWorkspaces').doc(draft.board).collection('work').add({
          title: title, notes: notes, kind: draft.kind === 'request' ? 'request' : 'code', column: 'todo',
          assignees: [], assigneeEmails: [], links: [], announce: !(ok.skip && ok.skip.announce),
          by: { email: email, name: user.displayName || email }, at: now, updatedAt: now, updatedBy: email, movedAt: now
        }).then(function(){
          card.hidden = true; intent = ''; save();
          stream('Added to [BOLD OS’s board](project.html#id=' + encodeURIComponent(draft.board) + '&tab=board): thank you. The people who build BOLD.OS pick it up from there.');
        });
      }).catch(function(err){
        console.error('[BOLD Lab] adding the card failed', err);
        stream('That card couldn’t be added — try again.');
      }).then(function(){ go.disabled = false; });
    });
    draw();
    return { ask: function(q){ if (!send.disabled) say(q); }, drawStarters: drawStarters, show: show, reset: reset, focus: function(){ text.focus({ preventScroll: true }); } };
  }
  return { mount: mount, firstOf: firstOf };
})();
