// Making something by talking it through with Sofya: the parts every such page shares (a problem: problem-new.js; a
// project: projects-register-talk.js; a project's pitch: project-pitch-talk.js; its one-liner: project-one-liner-talk.js). Its styles: guided-talk.css.
// - chatHtml(o): the conversation and its reply box, their parts by data-pt; `form`: the button to write it without
//   Sofya, offered while it's busy. Every conversation with Sofya made in a script uses it, never its own markup.
// - log(ol): the conversation, as the home page's (bold.css .ha-*).
// - drafts(o): the conversations kept as drafts only their person sees, to pick up later (Your drafts).
window.BoldGuidedTalk = (function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function md(t){ return window.BoldMarkdown ? BoldMarkdown.render(t, { breaks: true }) : '<p>' + esc(t) + '</p>'; }
  function item(who, text, fresh, actions){
    return '<li class="ha-msg ha-' + who + (fresh ? ' is-new' : '') + '"><p class="ha-who">' + (who === 'you' ? 'You' : esc(BOLD.agents.name('sofya'))) + '</p><div class="ha-text md-desc">' + md(text) + '</div>' + BOLD.agents.actionsHtml(actions) + '</li>';
  }
  function log(ol){
    function add(html){ ol.insertAdjacentHTML('beforeend', html); }
    return {
      // The whole conversation: turns [{ role, content, actions? }].
      draw: function(turns){ ol.innerHTML = turns.map(function(t){ return item(t.role === 'user' ? 'you' : 'bold', t.content, false, t.actions); }).join(''); },
      you: function(text){ add(item('you', text, true)); },
      note: function(text){ add(item('bold', text, true)); },
      thinking: function(){ add('<li class="ha-msg ha-bold ha-pending"><p class="ha-who">' + esc(BOLD.agents.name('sofya')) + '</p><div class="ha-text"><p>Thinking…</p></div></li>'); },
      settle: function(){ var p = ol.querySelector('.ha-pending'); if (p) p.remove(); },
      // Sofya's answer writes itself out, word by word, as on the home page.
      // actions: what it asks them to approve (agents.js <agent-action>).
      say: function(full, actions){
        add(item('bold', '', true, actions));
        var t = ol.lastElementChild.querySelector('.ha-text'), parts = full.split(/(\s+)/), n = 0;
        if (still) { t.innerHTML = md(full); return; }
        t.classList.add('is-streaming');
        var tick = setInterval(function(){
          n += 2; t.innerHTML = md(parts.slice(0, n).join(''));
          if (n >= parts.length) { clearInterval(tick); t.classList.remove('is-streaming'); t.innerHTML = md(full); }
        }, 35);
      }
    };
  }

  function chatHtml(o){
    var sofya = esc(BOLD.agents.name('sofya'));
    return '<div data-pt="chatPart"><ol class="ha-log" data-pt="log" aria-live="polite"></ol>' +
      '<p class="pb-busy" role="alert" data-pt="busy" hidden>' + sofya + ' is busy right now. <button type="button" class="btn-text" data-pt="busyForm">' + esc(o.form) + '</button>: what it has gathered comes with you.</p>' +
      '<div class="ha-fold"><form class="ha-form" data-pt="chat" novalidate>' +
        '<textarea class="md-field no-tags" data-md-breaks="true" rows="2" maxlength="4000" data-pt="input" aria-label="Reply to ' + sofya + '" placeholder="Reply to ' + sofya + '…"></textarea>' +
        '<div class="ha-actions"><button type="button" class="btn-text" data-pt="restart" hidden>Start again</button><button type="submit" class="btn-box is-primary" data-pt="send">Send</button></div></form></div>' +
      '<p class="ha-saved"><span data-pt="saved" hidden>Saved as a draft: only you see it. </span>' + sofya + ' logs conversations to improve it.</p></div>';
  }

  function ago(t){
    var m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  // `o`: collection, its name; box, list, fresh (+ New), note (Saved as a draft): its elements; row() what's kept now,
  // or null while there's nothing to keep; open(d) one is picked up; gone() the one open was deleted; busy(); say(message);
  // extra(d), optional: more buttons on its line; mine(d), optional: which of the collection's are this page's. ?draft=<id>
  // is the open one's address. Without box and list, nothing is listed and the address stays: latest() is the last one.
  function drafts(o){
    var list = [], id = null, email = '', timer = null, era = 0;
    function store(){ return firebase.firestore().collection(o.collection); }
    function address(){
      if (!o.list) return;
      try { history.replaceState(null, '', id ? '?draft=' + encodeURIComponent(id) : location.pathname + (location.hash || '')); } catch (e){}
    }
    function draw(){
      list.sort(function(a, b){ return (b.updatedAt || 0) - (a.updatedAt || 0); });
      if (!o.list) return;
      o.box.hidden = !list.length;
      o.fresh.hidden = !id;
      o.list.innerHTML = list.map(function(d){
        return '<li' + (d.id === id ? ' class="is-current"' : '') + '><a href="?draft=' + encodeURIComponent(d.id) + '" data-open="' + esc(d.id) + '" title="' + esc(d.title || 'Untitled') + '">' +
          esc(d.title || 'Untitled') + '</a><small>' + esc(ago(d.updatedAt || 0)) + '</small>' + (o.extra ? o.extra(d) : '') +
          '<button type="button" class="btn-text" data-drop="' + esc(d.id) + '" aria-label="Delete this draft">×</button></li>';
      }).join('');
    }
    function find(x){ return list.filter(function(d){ return d.id === x; })[0]; }
    function persist(){
      clearTimeout(timer);
      var row = email ? o.row() : null, now = Date.now(), mine = era;
      if (!row) return Promise.resolve();
      var fresh = !id;
      if (fresh) { id = store().doc().id; address(); }
      var at = id;
      row = Object.assign(row, { email: email, title: String(row.title || '').slice(0, 200), updatedAt: now });
      if (fresh) row.createdAt = now;
      return store().doc(at).set(row, { merge: true }).then(function(){
        if (mine !== era) return;
        if (at === id) o.note.hidden = false;
        var known = find(at);
        if (known) Object.assign(known, row); else list.unshift(Object.assign({ id: at }, row));
        draw();
      }).catch(function(err){ console.error('[BOLD Lab] saving the draft failed', err); });
    }
    if (o.list) o.list.addEventListener('click', async function(e){
      var a = e.target.closest('[data-open]'), x = e.target.closest('[data-drop]');
      if (a) { e.preventDefault(); if (!o.busy()) o.open(find(a.getAttribute('data-open'))); return; }
      if (!x) return;
      var at = x.getAttribute('data-drop'), d = find(at);
      var ok = await BOLD.confirmAction({ title: 'Delete this draft?', go: 'Delete', effects: ['Delete “' + ((d && d.title) || 'Untitled') + '” and its conversation with ' + BOLD.agents.name('sofya') + '. This can’t be undone.'] });
      if (!ok) return;
      store().doc(at).delete().then(function(){
        list = list.filter(function(y){ return y.id !== at; });
        if (at === id) { clearTimeout(timer); o.gone(); } else draw();
      }).catch(function(err){ o.say('Couldn’t delete it: ' + ((err && err.message) || 'try again.')); });
    });
    return {
      store: store, draw: draw, find: find, persist: persist, latest: function(){ return list[0] || null; },
      soon: function(){ clearTimeout(timer); timer = setTimeout(persist, 800); },
      // The one being written: none (a new one), or one picked up.
      set: function(x){ clearTimeout(timer); id = x || null; o.note.hidden = !id; address(); draw(); },
      // Someone signed in (or out: ''): theirs only.
      person: function(x){ era++; clearTimeout(timer); email = x || ''; list = []; },
      load: function(){
        var mine = era;
        return store().where('email', '==', email).get({ source: 'server' }).then(function(snap){
          if (mine !== era) return;
          list = snap.docs.map(function(doc){ return Object.assign({ id: doc.id }, doc.data()); }).filter(function(d){ return !o.mine || o.mine(d); });
          draw();
        }).catch(function(err){ console.error('[BOLD Lab] loading drafts failed', err); });
      },
      // What it was for is made: it goes.
      done: function(){ clearTimeout(timer); era++; return id ? store().doc(id).delete().catch(function(){}) : Promise.resolve(); }
    };
  }
  return { chatHtml: chatHtml, log: log, drafts: drafts };
})();
