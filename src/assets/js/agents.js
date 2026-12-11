"use strict";
// BOLD's AI agents (Claude, GPT, Gemini, Sofya): the one list of them, for every page. window.BOLD_AGENTS is the
// built-in list (functions/agent-list.js, by way of base.njk); agents/{id} holds what PIs and admins changed on an
// agent's page (agent.html) and whether it has a key.
// BOLD.agents: all() → [{ id, name, maker, about, external, model, ready, off, photo }]; get(id); name(id);
// onChange(fn): called when the list changes (and at once, if it's loaded).
// stateHtml(m): what the agents a message tags are doing (m.agents, functions/agent-tags.js): working, or why one couldn't answer.
// A page's fixed text naming one: data-agent="sofya" on its element; a new name replaces it there.
(function(){
  var BASE = window.BOLD_AGENTS || [], list = BASE.slice(), listeners = [], loaded = false, unsub = null;
  var STALE = 6 * 60000;   // answering takes at most 5 minutes (functions/agent-tags.js)
  function get(id){ return list.filter(function(a){ return a.id === id; })[0] || null; }
  // Pure, as functions/agent-list.js merge.
  function merge(saved){
    return BASE.map(function(a){
      var s = saved[a.id] || {}, text = function(v, d){ return typeof v === 'string' && v.trim() ? v.trim() : d; };
      return Object.assign({}, a, { name: text(s.name, a.name), about: text(s.about, a.about), model: a.modelFixed ? a.model : text(s.model, a.model),
        off: s.off === true, ready: typeof s.ready === 'boolean' ? s.ready : a.ready, photo: /^data:image\//.test(s.photo || '') ? s.photo : '' });
    });
  }
  function rename(){
    BASE.forEach(function(b){
      var now = get(b.id).name;
      Array.prototype.forEach.call(document.querySelectorAll('[data-agent="' + b.id + '"]'), function(el){
        var was = el.getAttribute('data-agent-name') || b.name;
        if (was === now) return;
        ['aria-label', 'placeholder'].forEach(function(k){ if (el.hasAttribute(k)) el.setAttribute(k, el.getAttribute(k).split(was).join(now)); });
        Array.prototype.forEach.call(el.childNodes, function(n){ if (n.nodeType === 3) n.nodeValue = n.nodeValue.split(was).join(now); });
        el.setAttribute('data-agent-name', now);
      });
    });
  }
  BOLD.agents = {
    all: function(){ return list.slice(); },
    get: get,
    name: function(id){ var a = get(id); return a ? a.name : id; },
    onChange: function(fn){ listeners.push(fn); if (loaded) fn(); },
    status: function(a){ return a.off ? 'Off' : a.ready ? '' : 'Not set up'; },
    stateHtml: function(m){
      var x = m && m.agents;
      if (!x || typeof x !== 'object') return '';
      return Object.keys(x).map(function(id){
        var s = x[id] || {}, a = get(id);
        if (!a || s.state === 'done') return '';
        var stuck = s.state === 'working' && Date.now() - (s.at || 0) > STALE;
        return '<p class="ag-state' + (s.state === 'failed' || stuck ? ' is-failed' : '') + '" role="status">' +
          (s.state === 'working' && !stuck ? BOLD.waveHtml(a.name + ' is answering…') : BOLD.escapeHtml(s.error || a.name + ' couldn’t answer.')) + '</p>';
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
        rename();
        listeners.forEach(function(fn){ fn(); });
      }, function(err){ console.error('[BOLD Agents] loading the agents failed', err); });
    } catch (e){}
  });
})();
