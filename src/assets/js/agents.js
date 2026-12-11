"use strict";
// BOLD's AI agents (Sofya, Claude, GPT, Gemini): the one list of them, for every page, users like any other.
// window.BOLD_AGENTS is the list (functions/agent-list.js, by way of base.njk); agents/{id}.ready says which have a key.
// BOLD.agents: all() → [{ id, name, maker, external, ready }]; get(id); name(id);
// onChange(fn): called when the list changes (and at once, if it's loaded).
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
    onChange: function(fn){ listeners.push(fn); if (loaded) fn(); },
    stateHtml: function(m){
      var x = m && m.agents;
      if (!x || typeof x !== 'object') return '';
      return Object.keys(x).map(function(id){
        var s = x[id] || {}, a = get(id);
        if (!a || s.state === 'done') return '';
        var busy = s.state === 'working' || s.state === 'starting';   // starting: its machine is (functions/build.js)
        var stuck = busy && Date.now() - (s.at || 0) > (s.state === 'starting' ? START_STALE : s.build ? BUILD_STALE : STALE);
        return '<p class="ag-state' + (s.state === 'failed' || stuck ? ' is-failed' : '') + '" role="status">' +
          (busy && !stuck ? BOLD.waveHtml(a.name + (s.state === 'starting' ? ' is starting…' : ' is answering…')) : BOLD.escapeHtml(s.error || a.name + ' couldn’t answer.')) + '</p>';
      }).join('');
    },
  };
  if (!BOLD.onUser) return;
  BOLD.onUser(function(user){
    if (unsub) { unsub(); unsub = null; }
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
