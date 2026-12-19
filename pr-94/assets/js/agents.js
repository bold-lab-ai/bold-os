"use strict";
// BOLD's AI agents (Jude, Claude, GPT, Gemini): the one list of them, for every page, users like any other.
// window.BOLD_AGENTS is the list (functions/agent-list.js, by way of base.njk); agents/{id}.ready says which have a key.
// BOLD.agents: all() → [{ id, name, maker, external, ready }]; get(id); name(id);
// onChange(fn): called when the list changes (and at once, if it's loaded).
// actionsHtml(ids): what an agent asks its person to approve (functions/agent-actions.js), each an <agent-action>: exactly
// what it would do, Approve and No; then how it went. Only its person sees it. markHtml(x): what an agent made with
// someone's approval, or their own agent did (x.byAgent, functions/agent-via.js), says so; tagHtml(x): the AI tag alone.
// stateHtml(m): what the agents a message tags are doing (m.agents, functions/agent-tags.js): working, or why one couldn't answer.
(function(){
  var BASE = window.BOLD_AGENTS || [], list = BASE.slice(), listeners = [], loaded = false, unsub = null;
  var STALE = 6 * 60000;   // answering takes at most 5 minutes (functions/agent-tags.js)
  var START_STALE = 10 * 60000;   // a machine has 8 minutes to start (functions/build.js STARTING)
  var BUILD_STALE = 5 * 3600000;   // a card's agent answering in its build (functions/build.js): a run lasts at most 5 hours
  function get(id){ return list.filter(function(a){ return a.id === id; })[0] || null; }
  // Pure, as functions/agent-list.js merge.
  function merge(saved){
    return BASE.map(function(a){ var s = saved[a.id] || {}; return Object.assign({}, a, { ready: typeof s.ready === 'boolean' ? s.ready : a.ready }); });
  }
  BOLD.agents = {
    all: function(){ return list.slice(); },
    get: get,
    name: function(id){ var a = get(id); return a ? a.name : id; },
    // Its page, as a person's (functions/agent-list.js personId), and who wrote a message if an agent did (writerOf), or null.
    href: function(id){ return 'person.html?id=agent-' + encodeURIComponent(id); },
    writer: function(m){ return !m || m.createdBy ? null : get(typeof m.agent === 'string' ? m.agent : m.source === 'build' ? m.model : m.source === 'bold-llm' ? 'sofya' : ''); },
    onChange: function(fn){ listeners.push(fn); if (loaded) fn(); },
    actionsHtml: function(ids){
      return (Array.isArray(ids) ? ids : []).map(function(id){ return '<agent-action data-id="' + BOLD.escapeHtml(String(id)) + '"></agent-action>'; }).join('');
    },
    // The tag after a name, for what an agent did: x.byAgent, or x.by.ai (a proposal's commits).
    tagHtml: function(x){
      var m = x && (x.byAgent || (x.by && x.by.ai && { name: (x.by.name || 'Someone') + '’s agent', agent: 'own' }));
      return m ? ' <span class="mention-ai" title="' + BOLD.escapeHtml('By ' + (m.name || 'an agent') + (m.approvedBy ? ', approved by ' + m.approvedBy : '')) + '">AI</span>' : '';
    },
    // A message's: the tag next to its writer's name if their own agent wrote it (nameHtml), else who did (byHtml).
    nameHtml: function(x){ return x && x.byAgent && x.byAgent.agent === 'own' ? BOLD.agents.tagHtml(x) : ''; },
    byHtml: function(x){ return x && x.byAgent && x.byAgent.agent !== 'own' ? ' · ' + BOLD.agents.markHtml(x) : ''; },
    // Its last change (made at `at`) was an agent's (x.agentEdit): said, until someone changes it again.
    editHtml: function(x, at){
      var m = x && x.agentEdit;
      return m && m.at === at ? '<span class="ag-mark">Last changed by ' + BOLD.escapeHtml(m.name || 'an agent') + BOLD.agents.tagHtml({ byAgent: m }) + '</span>' : '';
    },
    markHtml: function(x){
      var by = x && x.byAgent;
      if (!by) return '';
      if (by.agent === 'own') return '<span class="ag-mark">by ' + BOLD.escapeHtml(by.name) + BOLD.agents.tagHtml(x) + '</span>';
      var name = BOLD.escapeHtml(by.name || 'an agent');
      return '<span class="ag-mark" title="' + name + ' did this, approved by ' + BOLD.escapeHtml(by.approvedBy || 'its person') + '">by ' + name + ' <span class="mention-ai">AI</span>, approved by ' + BOLD.escapeHtml(by.approvedBy || 'its person') + '</span>';
    },
    // Rating what Jude wrote, wherever it writes, by whoever reads it: should it have answered there, and was the answer
    // good; and why they say so, in their words (Feedback). Each person's, kept with the answer (marks, by uid: { should,
    // rating, feedback, name, at }, as Unprompted Replies keeps its votes; functions/agent-tags.js rateAnswer). What others said shows once you have. path: the answer's document.
    // ask: false where it was asked itself (the home page's talk): only whether it's good.
    rateHtml: function(m, path, ask){
      var a = BOLD.agents.writer(m);
      if (!a || a.id !== 'sofya' || !path) return '';
      rated[path] = m;
      return '<span class="ag-rate" data-rate="' + BOLD.escapeHtml(path) + '"' + (ask === false ? ' data-ask="no"' : '') + '>' + rateInner(path, ask) + '</span>';
    },
    stateHtml: function(m){
      var x = m && m.agents, asks = BOLD.agents.actionsHtml(m && m.actions);
      if (!x || typeof x !== 'object') return asks;
      return asks + Object.keys(x).map(function(id){
        var s = x[id] || {}, a = get(id);
        if (!a || s.state === 'done') return '';
        var busy = s.state === 'working' || s.state === 'starting';   // starting: its machine is (functions/build.js)
        var stuck = busy && Date.now() - (s.at || 0) > (s.state === 'starting' ? START_STALE : s.build ? BUILD_STALE : STALE);
        return '<p class="ag-state' + (s.state === 'failed' || stuck ? ' is-failed' : '') + '" role="status">' +
          (busy && !stuck ? BOLD.waveHtml(a.name + (s.state === 'starting' ? ' is starting…' : ' is answering…')) : BOLD.escapeHtml(s.error || a.name + ' couldn’t answer.')) + '</p>';
      }).join('');
    },
  };
  // The answers on the page that can be rated ({ path: as last drawn }) and what you've just said of them (until it's read back).
  var rated = {}, said = {};
  function uid(){ var u = BOLD.getAuth && BOLD.getAuth() && BOLD.getAuth().currentUser; return u ? u.uid : ''; }
  // Pure but for said: everyone's marks on it, { uid: { should, rating, feedback } }; its votes from before this count as ratings.
  function marksOf(path){
    var m = rated[path] || {}, out = {}, me = uid();
    Object.keys(m.votes || {}).forEach(function(k){ out[k] = { should: '', rating: m.votes[k] > 0 ? 'up' : 'down' }; });
    Object.keys(m.marks || {}).forEach(function(k){ out[k] = m.marks[k]; });
    if (said[path] && me) out[me] = said[path];
    return out;
  }
  function rateInner(path, ask){
    var all = marksOf(path), mine = all[uid()] || {}, done = !!(mine.should || mine.rating || mine.feedback);
    var btn = function(field, value, text, label){
      var n = Object.keys(all).filter(function(k){ return all[k] && all[k][field] === value; }).length;
      return '<button type="button" class="ag-rate-btn" data-field="' + field + '" data-value="' + value + '" aria-pressed="' + (mine[field] === value) + '" aria-label="' + label + '" title="' + label + '">' + text + (done && n ? ' ' + n : '') + '</button>';
    };
    return (ask === false ? '' : '<span class="ag-rate-set">Should Jude have answered here? ' + btn('should', 'yes', 'Yes', 'Yes, they should have') + btn('should', 'no', 'No', 'No, they shouldn’t have') + '</span>') +
      '<span class="ag-rate-set">' + (ask === false ? '' : 'Their answer: ') + btn('rating', 'up', '👍', 'A good answer') + btn('rating', 'down', '👎', 'Not a good answer') + '</span>' +
      '<button type="button" class="ag-rate-btn ag-feedback" aria-haspopup="dialog" aria-pressed="' + !!mine.feedback + '" title="' + (mine.feedback ? 'Your feedback' : 'Say why') + '">Feedback' + (done && withFeedback(all).length ? ' ' + withFeedback(all).length : '') + '</button>';
  }
  function withFeedback(all){ return Object.keys(all).filter(function(k){ return all[k] && all[k].feedback; }); }
  // Saves part of what you say of it ({ should }, { rating } or { feedback }); shown at once, put back if it isn't saved.
  function save(path, part){
    var was = marksOf(path)[uid()] || {}, before = said[path];
    var now = Object.assign({ should: was.should || '', rating: was.rating || '', feedback: was.feedback || '' }, part);
    said[path] = now; redraw(path);
    return firebase.app().functions('europe-west2').httpsCallable('rateAnswer')(Object.assign({ path: path }, part)).catch(function(err){
      console.error('[BOLD Agents] rating an answer failed', err);
      if (said[path] === now) { if (before) said[path] = before; else delete said[path]; redraw(path); }
      throw err;
    });
  }
  // Why you said so: a box of its own, as the page under it may redraw while you write. What others wrote shows once
  // you've said something, as their ratings do.
  function feedback(path){
    var esc = BOLD.escapeHtml, d = document.createElement('dialog'), was = marksOf(path)[uid()] || {};
    d.className = 'confirm-dialog ag-fb';
    d.innerHTML = '<h2>Feedback on Jude’s answer</h2><label class="slack-msg-label" data-draft-scope="feedback:' + esc(path) + '">' + (was.should || was.rating ? 'Why did you rate it like that?' : 'What was good or bad about it?') +
      '<textarea class="slack-msg-text ag-fb-text no-tags" rows="5" maxlength="2000"></textarea></label>' +
      '<p class="slack-msg-hint">Whoever can read the answer can read this, with your name.</p><div class="ag-fb-others"></div><p class="ag-act-err" role="alert" hidden></p>' +
      '<div class="confirm-actions"><button class="btn-box" type="button" data-no>Cancel</button><button class="btn-box is-primary" type="button" data-yes>Save</button></div>';
    document.body.appendChild(d);
    var text = d.querySelector('textarea'), go = d.querySelector('[data-yes]'), err = d.querySelector('.ag-act-err'), drawn = '';
    function fill(){
      var all = marksOf(path), mine = all[uid()] || {}, done = mine.should || mine.rating || mine.feedback;
      if (text.value === drawn) text.value = drawn = mine.feedback || '';
      d.querySelector('.ag-fb-others').innerHTML = !done ? '' : withFeedback(all).filter(function(k){ return k !== uid(); }).map(function(k){
        var m = all[k], how = [m.should ? (m.should === 'yes' ? 'should have answered' : 'shouldn’t have answered') : '', m.rating ? (m.rating === 'up' ? '👍' : '👎') : ''].filter(Boolean).join(', ');
        return '<p class="sw-who">' + esc(m.name || 'Someone') + (how ? ' <span class="ag-fb-how">' + how + '</span>' : '') + '</p><p class="sw-quote">' + esc(m.feedback) + '</p>';
      }).join('');
    }
    function close(){ d.close(); d.remove(); }
    fill();
    // The home page's talk doesn't have what was said of its answers: read here.
    if (!(rated[path] || {}).marks) firebase.firestore(BOLD.getApp()).doc(path).get().then(function(s){
      if (!s.exists) return;
      rated[path] = Object.assign({}, rated[path], { marks: s.data().marks || {} });
      redraw(path); if (d.isConnected) fill();
    }).catch(function(e){ console.error('[BOLD Agents] loading an answer’s feedback failed', e); });
    d.querySelector('[data-no]').addEventListener('click', close);
    d.addEventListener('cancel', function(e){ e.preventDefault(); close(); });
    go.addEventListener('click', function(){
      go.disabled = true; err.hidden = true;
      save(path, { feedback: text.value.trim() }).then(close, function(){ go.disabled = false; err.textContent = 'Couldn’t save that — try again.'; err.hidden = false; });
    });
    d.showModal(); text.focus();
  }
  function redraw(path){
    Array.prototype.forEach.call(document.querySelectorAll('.ag-rate'), function(el){
      if (el.getAttribute('data-rate') === path) el.innerHTML = rateInner(path, el.getAttribute('data-ask') === 'no' ? false : undefined);
    });
  }
  // An action waiting for its person (agentAction, functions/api.js: theirs alone), wherever it's shown.
  var WAITED = 6 * 60000;   // one under way longer than this didn't finish (agentAction runs 5 minutes at most)
  function actionHtml(d){
    var esc = BOLD.escapeHtml, a = get(d.agent), name = esc(a ? a.name : d.agent), late = d.status === 'running' && Date.now() - (d.decidedAt || 0) > WAITED;
    var did = d.status === 'done' ? 'Done by ' + name + ', approved by you.' + (/^https?:\/\//.test(d.url || '') ? ' <a href="' + esc(d.url) + '">Open it</a>' : '')
      : d.status === 'declined' ? 'Not done.' : late ? 'It didn’t finish: check whether it happened.' : d.status === 'running' ? 'Doing it…' : d.status === 'failed' ? 'It didn’t work: ' + esc(d.error || '') : '';
    var what = '<dl class="ag-act-what">' + (d.details || []).map(function(x){ return '<dt>' + esc(x.label) + '</dt><dd>' + esc(x.value) + '</dd>'; }).join('') + '</dl>';
    return '<div class="ag-act is-' + esc(late ? 'failed' : d.status) + '"><p class="ag-act-head"><span class="mention-ai">AI</span> ' + (d.status === 'waiting' ? name + ' asks to: ' : '') + '<strong>' + esc(d.title) + '</strong></p>' +
      (d.status === 'waiting' ? what + (d.warn ? '<p class="ag-act-warn">' + esc(d.warn) + '</p>' : '') +
        '<p class="ag-act-go"><button type="button" class="btn-box is-primary" data-go="1">Approve</button> <button type="button" class="btn-box" data-go="0">No</button></p>' +
        '<p class="ag-act-note">It’s done as you, and marked as ' + name + '’s with your approval.</p>'
        : '<details><summary>What it was</summary>' + what + '</details><p class="ag-act-done" role="status">' + did + '</p>') + '<p class="ag-act-err" role="alert" hidden></p></div>';
  }
  var live = [], last = {}, signedIn = null;   // last: each as last read, so a page redrawing itself doesn't blink
  function ask(d){ return firebase.app().functions('europe-west2').httpsCallable('agentAction', { timeout: 300000 })(d).then(function(r){ return r.data; }); }
  function show(id, d){
    last[id] = d;
    live.forEach(function(el){ if (el.getAttribute('data-id') === id) el.innerHTML = actionHtml(d); });
  }
  var asking = {};
  function follow(el){
    var id = el.getAttribute('data-id'), who = signedIn;
    el.innerHTML = who && last[id] ? actionHtml(last[id]) : '';
    if (!who || !id || last[id]) return;
    (asking[id] = asking[id] || ask({ id: id })).then(function(d){ if (who === signedIn) show(id, d); }, function(err){
      delete asking[id];
      if (!err || err.code !== 'functions/not-found') console.error('[BOLD Agents] loading an action failed', err);
      el.dispatchEvent(new CustomEvent('agent-action-none', { bubbles: true }));   // someone else's: nothing shows
    });
  }
  if (window.customElements && !customElements.get('agent-action')) {
    var AgentAction = function(){ return Reflect.construct(HTMLElement, [], AgentAction); };
    AgentAction.prototype = Object.create(HTMLElement.prototype);
    AgentAction.prototype.connectedCallback = function(){
      var el = this;
      live.push(el); follow(el);
      if (!el._wired) { el._wired = true; el.addEventListener('click', function(e){
        var b = e.target.closest('[data-go]');
        if (!b) return;
        var id = el.getAttribute('data-id'), both = el.querySelectorAll('[data-go]'), yes = b.getAttribute('data-go') === '1';
        Array.prototype.forEach.call(both, function(x){ x.disabled = true; });
        if (yes) b.textContent = 'Doing it…';
        ask({ id: id, yes: yes }).then(function(d){ show(id, d); }, function(err){
          console.error('[BOLD Agents] deciding on an action failed', err);
          var p = el.querySelector('.ag-act-err');
          if (p) { p.textContent = (err && err.code !== 'functions/internal' && err.message) || 'That didn’t go through: try again.'; p.hidden = false; }
          Array.prototype.forEach.call(el.querySelectorAll('[data-go]'), function(x){ x.disabled = false; });
          if (yes) b.textContent = 'Approve';
        });
      }); }
    };
    AgentAction.prototype.disconnectedCallback = function(){ var el = this; live = live.filter(function(x){ return x !== el; }); };
    customElements.define('agent-action', AgentAction);
  }
  if (!BOLD.onUser) return;
  // A click: yours; the same again takes it back.
  document.addEventListener('click', function(e){
    var b = e.target.closest && e.target.closest('.ag-rate-btn'), el = b && b.closest('.ag-rate');
    if (!el || !uid()) return;
    var path = el.getAttribute('data-rate'), f = b.getAttribute('data-field'), v = b.getAttribute('data-value'), part = {};
    if (b.classList.contains('ag-feedback')) { feedback(path); return; }
    part[f] = (marksOf(path)[uid()] || {})[f] === v ? '' : v;
    save(path, part).catch(function(){ window.alert('Couldn’t save that — try again.'); });
  });
  BOLD.onUser(function(user){
    if (unsub) { unsub(); unsub = null; }
    signedIn = user || null; last = {}; asking = {}; said = {}; live.forEach(follow);
    if (!user) return;
    try {
      unsub = firebase.firestore(BOLD.getApp()).collection('agents').onSnapshot(function(snap){
        var saved = {};
        snap.docs.forEach(function(d){ saved[d.id] = d.data(); });
        list = merge(saved); loaded = true;
        listeners.forEach(function(fn){ fn(); });
      }, function(err){ console.error('[BOLD Agents] loading the agents failed', err); });
    } catch (e){}
  });
})();
