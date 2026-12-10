"use strict";

// Build this: a card on BOLD.OS's own board, built by an AI agent in a chat on the card's page (docs/BUILD.md;
// functions/build.js buildSession). Everyone who sees the project reads the chat; whoever can edit the board writes in it.
// BoldBuild.create({ ref: the card's document, project, card, me, on?: the element of another's draw }) → { el, id, stop() }:
// el is kept between the page's redraws, so what's being written stays.
var BoldBuild = (function(){
  var esc = BOLD.escapeHtml;
  // As functions/build.js MODELS. told: what starting a chat with it does with the chat.
  var MODELS = [
    { id: 'sofya', name: 'Sofya', told: 'Send the chat to Sofya, BOLD’s own AI: its chats are kept for training' },
    { id: 'claude', name: 'Claude', told: 'Send the chat to Claude, by Anthropic, at the lab’s cost', off: 'Claude isn’t set up yet' },
    { id: 'gpt', name: 'GPT', off: 'GPT isn’t set up yet' }
  ];
  var ALIVE = 90000, STARTING = 8 * 60000;
  function modelOf(id){ return MODELS.filter(function(m){ return m.id === id; })[0] || MODELS[0]; }
  // As functions/build.js awake.
  function awake(s){
    var now = Date.now();
    return !!s && (s.state === 'starting' ? now - (s.startedAt || 0) < STARTING : (s.state === 'working' || s.state === 'waiting') && now - (s.seenAt || 0) < ALIVE);
  }
  // Pure: what the line under the chat says, and whether it's working.
  function statusOf(s, messages){
    var last = messages.filter(function(m){ return m.role === 'agent'; }).slice(-1)[0], who = modelOf(s.model).name;
    var pending = messages.some(function(m){ return m.role === 'person' && m.taken === false; });
    if (!awake(s)) return { busy: false, text: s.state === 'failed' ? s.error || 'It stopped: write again to start it.' : s.state === 'asleep' ? 'Asleep: it starts again when you write.' : 'It stopped: write again to start it.' };
    if (s.state === 'starting') return { busy: true, text: 'Starting, which takes a minute or two…' };
    if (last && last.state === 'working') return { busy: true, stop: true, text: who + ' is working…' };
    return pending ? { busy: true, text: who + ' is reading…' } : { busy: false, text: 'Your turn.' };
  }
  function partHtml(p){
    if (p.t === 'text') return '<div class="bs-text md-desc">' + BoldMarkdown.render(p.text, { breaks: true }) + '</div>';
    var head = '<span class="bd-step' + (p.state === 'failed' ? ' is-failed' : p.state === 'running' ? ' is-running' : '') + '">' + esc(p.text) + '</span>';
    return p.more ? '<details class="bd-more"><summary>' + head + '</summary><pre>' + p.more.split('\n').map(function(l){
      return '<span' + (/^\+/.test(l) ? ' class="bd-add"' : /^-/.test(l) ? ' class="bd-del"' : '') + '>' + esc(l) + '</span>';
    }).join('\n') + '</pre></details>' : '<div>' + head + '</div>';
  }
  // Pure: a message's HTML. Steps in a row of more than 4 fold into one line.
  function messageHtml(m){
    if (m.role === 'note') return '<li class="bd-note md-desc">' + (m.by ? esc(m.by.name) + ': ' : '') + BoldMarkdown.render(m.text || '', {}).replace(/^<p>|<\/p>$/g, '') + '</li>';
    if (m.role === 'person') return '<li class="bd-msg bd-person"><div class="bd-who">' + esc((m.by && m.by.name) || 'Someone') + '</div><div class="bs-text md-desc">' + (m.text ? BoldMarkdown.render(m.text, { breaks: true }) : '<p>Build this.</p>') + '</div></li>';
    var html = '', group = [];
    var flush = function(last){
      if (group.length > 4) {
        var tail = last && m.state === 'working' ? group.splice(-2) : [];
        html += '<details class="bd-steps"><summary>' + group.length + ' steps</summary>' + group.map(partHtml).join('') + '</details>' + tail.map(partHtml).join('');
      } else html += group.map(partHtml).join('');
      group = [];
    };
    (m.parts || []).forEach(function(p){ if (p.t === 'step') group.push(p); else { flush(); html += partHtml(p); } });
    flush(true);
    return '<li class="bd-msg bd-agent"><div class="bd-who">' + esc(modelOf(m.model).name) + (m.state === 'stopped' ? ' <span class="detail-muted">· stopped</span>' : '') + '</div>' + html + '</li>';
  }

  function create(o){
    var ref = o.ref.collection('build').doc('session');
    var el = document.createElement('div');
    el.className = 'detail-abstract bd';
    el.innerHTML = '<h3 class="wk-talk-title">Build this</h3>' +
      '<div class="bd-start" hidden><p class="detail-muted">An AI agent builds it with you, in a chat here: it plans, you discuss, it makes it, you try it and say what to change.</p></div>' +
      '<div class="bd-links" hidden></div><ol class="bd-list" hidden></ol><p class="bd-status detail-muted" role="status" hidden></p>' +
      '<form class="bd-form" novalidate><textarea class="no-tags" rows="3" maxlength="10000" aria-label="Your message"></textarea>' +
      '<p class="wk-error" role="alert" hidden></p>' +
      '<div class="bd-actions"><button type="submit" class="btn-box is-primary"></button><button type="button" class="btn-box bd-stop" hidden>Stop</button>' +
      '<label class="bd-model">with <select aria-label="Which AI">' + MODELS.map(function(m){ return '<option value="' + m.id + '"' + (m.off ? ' disabled' : '') + '>' + esc(m.name) + (m.off ? ' (not set up yet)' : '') + '</option>'; }).join('') + '</select></label>' +
      '<button type="button" class="btn-box bd-ready" hidden>Ready for review</button></div></form>';
    var q = function(s){ return el.querySelector(s); };
    var startEl = q('.bd-start'), linksEl = q('.bd-links'), list = q('.bd-list'), status = q('.bd-status'), form = q('.bd-form'), box = q('textarea'), error = q('.wk-error'), send = q('[type=submit]'), stop = q('.bd-stop'), pick = q('select'), ready = q('.bd-ready');
    var s = null, loaded = false, msgs = [], unsub = [], busy = false, drawn = {}, fresh = false, timer = null;
    // Its pull request is merged or closed (the page knows, from the board): another can start.
    function over(){ var st = o.prState && s && s.pr ? o.prState(s.pr.number) : ''; return st === 'merged' || st === 'closed'; }
    function idle(){ return !s || (over() && !awake(s)); }

    function draw(){
      if (!loaded) { el.hidden = true; return; }
      el.hidden = false;
      var can = BOLD.can('projects', 'edit'), st = s ? statusOf(s, msgs) : null, none = idle();
      startEl.hidden = !none;
      list.hidden = !s;
      status.hidden = !s || none;
      if (st) { status.textContent = st.text; status.classList.toggle('is-busy', st.busy); }
      if (s && s.pr) {
        linksEl.hidden = false;
        var html = '<a href="' + esc(s.pr.url) + '" target="_blank" rel="noopener">Pull request #' + s.pr.number + '</a> · <a href="https://bold-lab-ai.github.io/bold-os/pr-' + Number(s.pr.number) + '/" target="_blank" rel="noopener">Preview</a>' +
          '<span class="detail-muted"> · a preview takes a few minutes to appear or update, longer if it needs a copy of the data</span>';
        if (linksEl.innerHTML !== html) linksEl.innerHTML = html;
      } else linksEl.hidden = true;
      drawList();
      send.textContent = none ? 'Build this' : 'Send';
      box.placeholder = none ? 'Anything to add to the card? (optional)' : st && st.busy ? 'Write to it while it works' : 'Reply';
      box.disabled = pick.disabled = !can;
      send.disabled = !can || busy;
      send.title = can ? '' : BOLD.cannotReason('projects', 'edit');
      stop.hidden = !(st && st.stop && can);
      ready.hidden = !(s && s.pr && !over());
      ready.disabled = !can || !!s && (!!s.ready || !!st.busy);
      ready.textContent = s && s.ready ? 'Ready for review ✓' : 'Ready for review';
      ready.title = s && s.ready ? 'It’s marked ready for review on GitHub' : st && st.busy ? 'Once it has finished' : '';
      if (s && document.activeElement !== pick) pick.value = s.model;
    }
    // Only what changed is redrawn, so what's unfolded or selected stays.
    function drawList(){
      var near = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 400, seen = {}, added = false;
      msgs.forEach(function(m, i){
        seen[m.id] = true;
        var key = JSON.stringify([m.parts, m.text, m.state]);
        if (drawn[m.id] && drawn[m.id].key === key) return;
        var t = document.createElement('ol');
        t.innerHTML = messageHtml(m);
        var li = t.firstChild, old = drawn[m.id] && drawn[m.id].li;
        if (old) {
          var open = Array.prototype.map.call(old.querySelectorAll('details'), function(d){ return d.open; });
          Array.prototype.forEach.call(li.querySelectorAll('details'), function(d, n){ d.open = !!open[n]; });
          old.replaceWith(li);
        } else { list.insertBefore(li, list.children[i] || null); added = true; }
        drawn[m.id] = { key: key, li: li };
      });
      Object.keys(drawn).forEach(function(id){ if (!seen[id]) { drawn[id].li.remove(); delete drawn[id]; } });
      if (added && fresh && near && el.isConnected) status.scrollIntoView({ block: 'nearest' });
      fresh = true;
    }
    function fail(err){
      console.error('[BOLD Lab] a build session failed', err);
      error.textContent = (err && err.code && err.code !== 'functions/internal' && err.message) || 'That didn’t work: try again.';
      error.hidden = false;
    }
    function call(action, data){
      error.hidden = true;
      return firebase.app().functions('europe-west2').httpsCallable('buildSession')(Object.assign({ project: o.project, card: o.card, action: action }, data || {}));
    }
    form.addEventListener('submit', function(e){
      e.preventDefault();
      if (busy) return;
      var text = box.value.trim(), none = idle(), m = modelOf(pick.value);
      if (!none && !text) { box.focus(); return; }
      var ask = none ? BOLD.confirmAlways({ title: 'Build this with ' + m.name + '?', go: 'Build this', effects: [
        'Give ' + m.name + ' the card’s title and description, and start a chat here that everyone who sees this project can read',
        m.told, 'Put what it makes on GitHub as a draft pull request, which anyone in the world can read'] }) : Promise.resolve(true);
      ask.then(function(ok){
        if (!ok) return;
        busy = true; draw();
        return call(none ? 'start' : 'say', { text: text, model: m.id }).then(function(){ box.value = ''; });
      }).catch(fail).then(function(){ busy = false; draw(); });
    });
    box.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    stop.addEventListener('click', function(){ stop.disabled = true; call('stop').catch(fail).then(function(){ stop.disabled = false; }); });
    pick.addEventListener('change', function(){
      if (idle()) return;
      var m = modelOf(pick.value);
      pick.blur();
      BOLD.confirmAlways({ title: 'Switch to ' + m.name + '?', go: 'Switch', effects: [m.told, 'Use it from the next message on'] })
        .then(function(ok){ if (ok) return call('model', { model: m.id }); }).catch(fail).then(draw);
    });
    ready.addEventListener('click', function(){
      BOLD.confirmAlways({ title: 'Ready for review?', go: 'Ready for review', effects: ['Mark its pull request ready for review on GitHub, where everyone following the repository may hear of it'] })
        .then(function(ok){ if (ok) return call('ready'); }).catch(fail);
    });
    var unsubMsgs = null, round = 0;
    unsub.push(ref.onSnapshot(function(d){
      s = d.exists ? d.data() : null; loaded = true;
      if (s && s.round !== round) {
        round = s.round; msgs = [];
        if (unsubMsgs) unsubMsgs();
        unsubMsgs = ref.collection('messages').where('round', '==', round).onSnapshot(function(snap){
          msgs = snap.docs.map(function(x){ return Object.assign({ id: x.id }, x.data()); }).sort(function(a, b){ return a.at - b.at; });
          draw();
        }, fail);
      }
      draw();
    }, function(err){ console.error('[BOLD Lab] loading a build session failed', err); }));
    BOLD.onAccess(draw);
    timer = setInterval(draw, 20000);   // it may have gone quiet
    draw();
    return { el: el, id: o.card, draw: draw, stop: function(){ unsub.forEach(function(u){ u(); }); if (unsubMsgs) unsubMsgs(); clearInterval(timer); } };
  }
  return { create: create, _statusOf: statusOf, _messageHtml: messageHtml };
})();
