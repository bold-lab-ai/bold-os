"use strict";

// Build this: a card on BOLD.OS's own board, built by an AI agent in the card's conversation (docs/BUILD.md;
// functions/build.js). It reads every reply there and answers those that tag it (@Sofya); its replies are the
// conversation's own, drawn with their steps by partsHtml (conversations-forum.js). Assigning an agent on the card
// (its Assignee row, project-work.js: assign) starts it; this is the box under the conversation while it's on it: what
// it's doing (the turn it's working on, live), Stop and how much it thinks (effort.js); markReady, for the card's
// Pull request row (Ready for review).
// BoldBuild.create({ ref: the card's document, project, card, prState, changed?: called when who's on it or its pull
// request changes }) → { el, id, draw(), stop(), info(), assign(model) }.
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
  // Pure: what the line under the conversation says, and whether it's working.
  function statusOf(s, messages){
    var last = messages.filter(function(m){ return m.role === 'agent'; }).slice(-1)[0], who = modelOf(s.model).name;
    if (!awake(s)) return { busy: false, text: s.state === 'failed' ? (s.error || 'It stopped.') + ' Tag @' + who + ' in the conversation to start it again.'
      : 'Asleep: tag @' + who + ' in the conversation to wake it, which takes a minute or two.' };
    if (s.state === 'starting') return { busy: true, text: 'Starting, which takes a minute or two…' };
    if (last && last.state === 'working') return { busy: true, stop: true, text: who + ' is working…' };
    return { busy: false, text: who + ' reads the conversation, and answers whoever tags @' + who + '.' };
  }
  function partHtml(p){
    if (p.t === 'text') return '<div class="bs-text md-desc">' + BoldMarkdown.render(p.text, { breaks: true }) + '</div>';
    var head = '<span class="bd-step' + (p.state === 'failed' ? ' is-failed' : p.state === 'running' ? ' is-running' : '') + '">' + esc(p.text) + '</span>';
    return p.more ? '<details class="bd-more"><summary>' + head + '</summary><pre>' + p.more.split('\n').map(function(l){
      return '<span' + (/^\+/.test(l) ? ' class="bd-add"' : /^-/.test(l) ? ' class="bd-del"' : '') + '>' + esc(l) + '</span>';
    }).join('\n') + '</pre></details>' : '<div>' + head + '</div>';
  }
  // Pure: an agent's turn: its answer (what it said after its last step), and how it got there (what it said along the
  // way, and its steps) folded under one line, closed. Working, the latest of it shows under that line.
  function partsHtml(m){
    var parts = m.parts || [], last = parts.map(function(p){ return p.t; }).lastIndexOf('step');
    var working = m.state === 'working', before = working ? parts.slice(0, -1) : parts.slice(0, last + 1), after = working ? parts.slice(-1) : parts.slice(last + 1);
    var steps = before.filter(function(p){ return p.t === 'step'; }).length;
    var html = before.length ? '<details class="bd-steps"><summary>How it got there' + (steps ? ' · ' + steps + (steps === 1 ? ' step' : ' steps') : '') + '</summary>' + before.map(partHtml).join('') + '</details>' : '';
    return html + after.map(partHtml).join('');
  }
  // Pure: the turn it's working on.
  function messageHtml(m){
    return '<li class="bd-msg bd-agent"><div class="bd-who">' + esc(modelOf(m.model).name) + '</div>' + partsHtml(m) + '</li>';
  }

  function create(o){
    var ref = o.ref.collection('build').doc('session');
    var el = document.createElement('div');
    el.className = 'detail-abstract bd';
    el.innerHTML = '<h3 class="wk-talk-title bd-title"></h3>' +
      '<ol class="bd-list" hidden></ol><p class="bd-status detail-muted" role="status" hidden></p>' +
      '<p class="wk-error" role="alert" hidden></p>' +
      '<div class="bd-actions"><button type="button" class="btn-box bd-stop" hidden>Stop</button>' +
      (window.BoldEffort ? BoldEffort.html({ value: 'medium', aria: 'How much it thinks before each step' }) : '') + '</div>';
    var q = function(x){ return el.querySelector(x); };
    var title = q('.bd-title'), list = q('.bd-list'), status = q('.bd-status'), error = q('.wk-error'), stop = q('.bd-stop'), effort = q('.effort-select');
    var s = null, loaded = false, msgs = [], unsub = [], busy = false, drawn = {}, timer = null, told = '';
    // Its pull request is merged or closed (the page knows, from the board): another can start.
    function over(){ var st = o.prState && s && s.pr ? o.prState(s.pr.number) : ''; return st === 'merged' || st === 'closed'; }
    function idle(){ return !s || (over() && !awake(s)); }

    function draw(){
      var none = idle();
      // Who's on it and its pull request, for the card's rows (project-work.js).
      var key = JSON.stringify(info());
      if (loaded && key !== told) { told = key; if (o.changed) setTimeout(o.changed, 0); }
      if (!loaded || none) { el.hidden = true; return; }
      el.hidden = false;
      var can = BOLD.can('projects', 'edit'), st = statusOf(s, msgs);
      title.textContent = modelOf(s.model).name + ' is on it';
      status.textContent = st.text; status.classList.toggle('is-busy', st.busy);
      drawList();
      if (effort) {
        effort.disabled = !can;
        effort.title = 'Used to plan and write; looking around the code never takes more than Low';
        if (s.effort && document.activeElement !== effort) effort.value = s.effort;
      }
      stop.hidden = !(st.stop && can);
    }
    // Who's on it (an agent's id, '' if none), its pull request, whether that's ready for review, and whether it's
    // working (it can be marked ready once it has finished).
    function info(){ return { model: s && !idle() ? s.model : '', pr: s && s.pr ? s.pr : null, open: !!(s && s.pr && !over()), ready: !!(s && s.ready), busy: !!(s && !idle() && statusOf(s, msgs).busy) }; }
    // The turn it's working on (a finished one is a reply in the conversation). Only what changed is redrawn, so
    // what's unfolded stays.
    function drawList(){
      var live = msgs.filter(function(m){ return m.role === 'agent' && m.state === 'working'; }), seen = {};
      list.hidden = !live.length;
      live.forEach(function(m){
        seen[m.id] = true;
        var key = JSON.stringify([m.parts, m.state]);
        if (drawn[m.id] && drawn[m.id].key === key) return;
        var t = document.createElement('ol');
        t.innerHTML = messageHtml(m);
        var li = t.firstChild, old = drawn[m.id] && drawn[m.id].li;
        if (old) {
          var open = Array.prototype.map.call(old.querySelectorAll('details'), function(d){ return d.open; });
          Array.prototype.forEach.call(li.querySelectorAll('details'), function(d, n){ d.open = !!open[n]; });
          old.replaceWith(li);
        } else list.appendChild(li);
        drawn[m.id] = { key: key, li: li };
      });
      Object.keys(drawn).forEach(function(id){ if (!seen[id]) { drawn[id].li.remove(); delete drawn[id]; } });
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
    // Assigning an agent (the card's Assignee row): none on it, it starts; another, it switches to it. Asked first.
    // → true when done, false when not asked or cancelled, or what went wrong (the box may be hidden: the row says it).
    function assign(id){
      var m = modelOf(id), none = idle();
      if (busy || m.off || (!none && s.model === m.id)) return Promise.resolve(false);
      var ask = none ? BOLD.confirmAlways({ title: 'Assign ' + m.name + '?', go: 'Assign ' + m.name, effects: [
        'Give ' + m.name + ' the card and its conversation, which everyone who sees Conversations can read and write in',
        m.name + ' reads every reply there from now on, and answers whoever tags @' + m.name,
        m.told, 'Put what it makes on GitHub as a draft pull request, which anyone in the world can read'] })
        : BOLD.confirmAlways({ title: 'Switch to ' + m.name + '?', go: 'Switch', effects: [m.told, 'Use it from the next message on'] });
      return ask.then(function(ok){
        if (!ok) return false;
        busy = true; draw();
        return call(none ? 'start' : 'model', none ? { model: m.id, effort: effort ? effort.value : 'medium' } : { model: m.id }).then(function(){ return true; });
      }).catch(function(err){ fail(err); return error.textContent; }).then(function(done){ busy = false; draw(); return done; });
    }
    stop.addEventListener('click', function(){ stop.disabled = true; call('stop').catch(fail).then(function(){ stop.disabled = false; }); });
    // How much it thinks: the card's, for everyone in its conversation, from its next step on.
    if (effort) effort.addEventListener('change', function(){ if (!idle()) call('effort', { effort: effort.value }).catch(fail).then(draw); });
    // Ready for review (the card's Pull request row, project-work.js): its draft pull request, marked so on GitHub.
    // → as assign.
    function markReady(){
      return BOLD.confirmAlways({ title: 'Ready for review?', go: 'Ready for review', effects: ['Mark its pull request ready for review on GitHub, where everyone following the repository may hear of it'] })
        .then(function(ok){ if (ok) return call('ready').then(function(){ return true; }); return false; })
        .catch(function(err){ fail(err); return error.textContent; });
    }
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
    return { el: el, id: o.card, draw: draw, info: info, assign: assign, markReady: markReady, stop: function(){ unsub.forEach(function(u){ u(); }); if (unsubMsgs) unsubMsgs(); clearInterval(timer); } };
  }
  return { MODELS: MODELS, create: create, partsHtml: partsHtml, _statusOf: statusOf, _messageHtml: messageHtml };
})();
