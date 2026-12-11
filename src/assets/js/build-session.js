"use strict";

// Build this: a card on BOLD.OS's own board, built by an AI agent in the card's conversation (docs/BUILD.md;
// functions/build.js). It reads and answers every message there; its replies are the
// conversation's own, drawn with their steps by partsHtml (conversations-forum.js). Assigning an agent on the card
// (its Assignee row, project-work.js: assign) starts it; this is the box under the conversation while it's on it: what
// it's doing (the turn it's working on, live) and Stop; for the card's rows, setEffort (how much it thinks, effort.js:
// Assignee) and markReady (Ready for review: Pull request).
// BoldBuild.create({ ref: the card's document, project, card, prState, changed?: called when who's on it or its pull
// request changes }) → { el, id, draw(), stop(), info(), assign(model) }.
var BoldBuild = (function(){
  var esc = BOLD.escapeHtml;
  // As functions/build.js MODELS; named as BOLD's agents are (agents.js), and off when one is.
  function named(list){
    list.forEach(function(m){
      var name = m.name, off = m.off, now = function(){ return (window.BOLD && BOLD.agents && BOLD.agents.get(m.id)) || null; };
      Object.defineProperty(m, 'name', { enumerable: true, get: function(){ var a = now(); return a ? a.name : name; } });
      Object.defineProperty(m, 'off', { enumerable: true, get: function(){ var a = now(); return a && a.off ? a.name + ' is off' : off; } });
    });
    return list;
  }
  // told: what starting a chat with it does with the chat.
  var MODELS = named([
    { id: 'sofya', name: 'Sofya', told: 'Send the chat to Sofya, BOLD’s own AI: its chats are kept for training' },
    { id: 'claude', name: 'Claude', told: 'Send the chat to Claude, by Anthropic, at the lab’s cost', off: 'Claude isn’t set up yet' },
    { id: 'gpt', name: 'GPT', off: 'GPT isn’t set up yet' }
  ]);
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
    if (!awake(s)) return { busy: false, text: s.state === 'failed' ? (s.error || 'It stopped.') + ' Write in the conversation to start it again.'
      : 'Asleep: write in the conversation to wake it, which takes a minute or two.' };
    if (s.state === 'starting') return { busy: true, text: 'Starting, which takes a minute or two…' };
    if (last && last.state === 'working') return { busy: true, stop: true, text: who + ' is working…' };
    return { busy: false, text: who + ' reads every message here, and answers.' };
  }
  function partHtml(p){
    if (p.t === 'text') return '<div class="bs-text md-desc">' + BoldMarkdown.render(p.text, { breaks: true }) + '</div>';
    var head = '<span class="bd-step' + (p.state === 'failed' ? ' is-failed' : p.state === 'running' ? ' is-running' : '') + '">' + esc(p.text) + '</span>';
    return p.more ? '<details class="bd-more"><summary>' + head + '</summary><pre>' + p.more.split('\n').map(function(l){
      return '<span' + (/^\+/.test(l) ? ' class="bd-add"' : /^-/.test(l) ? ' class="bd-del"' : '') + '>' + esc(l) + '</span>';
    }).join('\n') + '</pre></details>' : '<div>' + head + '</div>';
  }
  // Pure: an agent's turn: its answer (what it said after its last step), and its reasoning (what it said along the
  // way, and its steps) folded under one line, closed. Working, the latest of it shows under that line.
  function partsHtml(m){
    var parts = m.parts || [], last = parts.map(function(p){ return p.t; }).lastIndexOf('step');
    var working = m.state === 'working', before = working ? parts.slice(0, -1) : parts.slice(0, last + 1), after = working ? parts.slice(-1) : parts.slice(last + 1);
    var steps = before.filter(function(p){ return p.t === 'step'; }).length;
    var html = before.length ? '<details class="bd-steps"><summary>Reasoning' + (steps ? ' · ' + steps + (steps === 1 ? ' step' : ' steps') : '') + '</summary>' + before.map(partHtml).join('') + '</details>' : '';
    return html + after.map(partHtml).join('');
  }
  // Pure: the turn it's working on.
  function messageHtml(m){
    return '<li class="bd-msg bd-agent"><div class="bd-who">' + esc(modelOf(m.model).name) + '</div>' + partsHtml(m) + '</li>';
  }

  function create(o){
    var ref = o.ref.collection('build').doc('session');
    var el = document.createElement('div');
    // While it works: a reply of its own on its way, as the conversation's (conversations-forum.js: its avatar and name),
    // under the last message and above the comment box (talk.js above): what it's doing, and its words in a wave.
    el.className = 'bd';
    el.innerHTML = '<ol class="bs-run bs-top bd-pending"><li class="bs-node"><article class="bs-line"><div class="bs-line-head"><p class="bs-by">' +
      '<span class="bs-author"><span class="bs-avatar member-photo" aria-hidden="true" data-id="" data-name="Sofya"></span><span class="bd-name">Sofya</span></span></p></div>' +
      '<div class="bd-reply"><div class="bd-live"></div><p class="bd-status" role="status"></p></div></article></li></ol>' +
      '<p class="wk-error" role="alert" hidden></p>' +
      '<div class="bd-actions"><button type="button" class="btn-box bd-stop" hidden>Stop</button></div>';
    var q = function(x){ return el.querySelector(x); };
    var live = q('.bd-live'), status = q('.bd-status'), error = q('.wk-error'), stop = q('.bd-stop'), nameEl = q('.bd-name'), avatar = q('.bs-avatar');
    var said = '', liveKey = '';
    // How much it thinks (the card's Assignee row, effort.js): the card's once it's on it; chosen before, for its start.
    var wanted = 'low';
    var s = null, loaded = false, msgs = [], unsub = [], busy = false, timer = null, told = '';
    // Its pull request is merged or closed (the page knows, from the board): another can start.
    function over(){ var st = o.prState && s && s.pr ? o.prState(s.pr.number) : ''; return st === 'merged' || st === 'closed'; }
    function idle(){ return !s || (over() && !awake(s)); }

    function draw(){
      var none = idle();
      // Who's on it and its pull request, for the card's rows (project-work.js).
      var key = JSON.stringify(info());
      if (loaded && key !== told) { told = key; if (o.changed) setTimeout(o.changed, 0); }
      var st = loaded && !none ? statusOf(s, msgs) : null;
      // Shown while it's starting or working, or when it has failed (what went wrong); else its answers say it all.
      if (!st || !(st.busy || s.state === 'failed')) { el.hidden = error.hidden; if (!el.hidden) q('.bd-pending').hidden = true; return; }
      q('.bd-pending').hidden = false;
      el.hidden = false;
      var can = BOLD.can('projects', 'edit'), name = modelOf(s.model).name;
      if (nameEl.textContent !== name || !avatar.textContent) { nameEl.textContent = name; avatar.setAttribute('data-name', name); avatar.textContent = name.slice(0, 2).toUpperCase(); mountAvatar(); }
      // The wave, redrawn only when its words change (so it runs on).
      if (said !== st.text + st.busy) { said = st.text + st.busy; status.innerHTML = st.busy ? BOLD.waveHtml(st.text) : BOLD.escapeHtml(st.text); }
      drawList();
      stop.hidden = !(st.stop && can);
    }
    // Who's on it (an agent's id, '' if none), its pull request, whether that's ready for review, and whether it's
    // working (it can be marked ready once it has finished).
    function info(){ return { model: s && !idle() ? s.model : '', pr: s && s.pr ? s.pr : null, open: !!(s && s.pr && !over()), ready: !!(s && s.ready), effort: s && !idle() && s.effort || wanted, busy: !!(s && !idle() && statusOf(s, msgs).busy) }; }
    // The turn it's working on (a finished one is a reply in the conversation): what it's said and done so far,
    // redrawn only when it changes, what's unfolded kept.
    function drawList(){
      var m = msgs.filter(function(x){ return x.role === 'agent' && x.state === 'working'; }).slice(-1)[0];
      var key = m ? JSON.stringify(m.parts) : '';
      if (key === liveKey) return;
      liveKey = key;
      var open = Array.prototype.map.call(live.querySelectorAll('details'), function(d){ return d.open; });
      live.innerHTML = m ? partsHtml(m) : '';
      Array.prototype.forEach.call(live.querySelectorAll('details'), function(d, n){ d.open = !!open[n]; });
    }
    function mountAvatar(){ if (BOLD.photo && BOLD.photo.mountMany) BOLD.photo.mountMany([avatar]); }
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
        m.name + ' reads and answers every message there from now on',
        m.told, 'Put what it makes on GitHub as a draft pull request, which anyone in the world can read'] })
        : BOLD.confirmAlways({ title: 'Switch to ' + m.name + '?', go: 'Switch', effects: [m.told, 'Use it from the next message on'] });
      return ask.then(function(ok){
        if (!ok) return false;
        busy = true; draw();
        return call(none ? 'start' : 'model', none ? { model: m.id, effort: wanted } : { model: m.id }).then(function(){ return true; });
      }).catch(function(err){ fail(err); return error.textContent; }).then(function(done){ busy = false; draw(); return done; });
    }
    stop.addEventListener('click', function(){ stop.disabled = true; call('stop').catch(fail).then(function(){ stop.disabled = false; }); });
    // How much it thinks: the card's, for everyone in its conversation, from its next step on; before it's on it, for its start.
    function setEffort(v){
      wanted = v;
      if (idle()) { draw(); return Promise.resolve(true); }
      return call('effort', { effort: v }).then(function(){ return true; }).catch(function(err){ fail(err); return error.textContent; });
    }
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
    return { el: el, id: o.card, draw: draw, info: info, assign: assign, markReady: markReady, setEffort: setEffort, stop: function(){ unsub.forEach(function(u){ u(); }); if (unsubMsgs) unsubMsgs(); clearInterval(timer); } };
  }
  return { MODELS: MODELS, create: create, partsHtml: partsHtml, _statusOf: statusOf, _messageHtml: messageHtml };
})();
