// What the lists of BOLD.OS share in a page (functions/collections.js describes each): loading their items, for the side
// menu (bold.js listsNav) and the list's page (pages/list.js) alike, adding to them, and the probation of what was just
// added. On every page (base.njk).
//
// An item, as a row: { id, store, title, text, href, page (its own, when its title opens something else), hidden, group, data }.
// A list's own ways with its rows go in assets/js/lists/<key>.js: BoldLists.extend('events', { meta: function(row, ctx){…} }).
window.BoldLists = (function(){
  var esc = BOLD.escapeHtml, C = window.BoldCollections, extras = {};

  // meta(row, ctx) → the grey line, plain text (metaHtml: with links); badges(row) → words marked after the title, or [words, class];
  // watch(db, cb, fail) → stop: its documents, from its own server function; words(row) → more to search, in an array.
  // view(el, key, text, db): one of its `views`, drawn in el with what's searched ('' when it isn't the one shown); viewed(key),
  // as one is chosen; startView() → the one the address asks for; reset(), as someone else signs in. addHref(switch) → its form. below(el).
  // loaded(db, rows, redraw) → loads more for its rows (counts…); above(el, rows, docs, db) → draws something over the list.
  // also() → Promise of more rows that aren't its collection's; line(row) → HTML under a row; aside(row) → HTML on its right, whose
  // [data-act] buttons call act(button, row, redraw); isMine(row) → whether it's one of `mine`; inTab(row, tab) → for `tabs` that
  // are its own; order(rows) → them in its own order; choice(field, value, rows) → what a filter's option says; row(row, 'list' |
  // 'grid') → a row of its own (an <li>), under head(view), on a list with listClass; open(id) → a link names that row.
  // On a page with its details in a side column (item.js `side`): rows(item) → them; sideTitle(item); whole(item) → all that's saved of
  // it, where its server checks it rather than its fields. owns(item) → whether this person changes it, and whose, in words.
  // form(el) → more for its form, once it's drawn; check(fields) → what's wrong with them, or ''. On an item's page, sections: [{ id, title, tab: true (a tab of its own, at #<id>; else under its fields), show(item) →
  // whether it has it, first: true (above them), draw(el, item, db) }]. ctx: { all: every document, by collection }.
  function extend(key, o){ extras[key] = o; }
  function extra(key){ return extras[key] || {}; }

  function mail(){ var a = BOLD.getAuth(), u = a && a.currentUser; return (u && u.email) || ''; }
  // What this person may read of a collection, as queries: the rules refuse a wider one.
  function queries(db, s){
    var col = db.collection(s.store);
    // Events and series: the released ones they see, and their own; every one for PIs and admins.
    if (s.seen !== 'event' || BOLD.isFullWrite()) return [col];
    var own = !mail() ? [] : s.mine === 'organisers' ? [col.where('organisers', 'array-contains', mail().toLowerCase())] : [col.where(s.mine, '==', mail())];
    return [col.where('hidden', '==', false).where('visibleTo', 'in', BOLD.visibleLevels())].concat(own);
  }
  function merged(lists){
    var seen = {}, out = [];
    lists.forEach(function(l){ (l || []).forEach(function(d){ if (!seen[d._id]) { seen[d._id] = true; out.push(d); } }); });
    return out;
  }
  function docsOf(snap){ return snap.docs.map(function(d){ return Object.assign({ _id: d.id }, d.data()); }); }

  // Where a row goes, before its title decides (collections.js `sort`).
  function at(def, r){
    if (def.sort === 'title') return 0;
    if (def.sort === 'added') return r.data.createdAt || 0;
    if (def.sort === 'order') return r.data.order || 1e9;
    var i = optionsOf(def, def.sort).map(function(o){ return o[0]; }).indexOf(r.data[def.sort]);
    return i < 0 ? 1e9 : i;
  }
  function optionsOf(def, key){ return (def.fields || []).filter(function(f){ return f.key === key; })[0].options.map(function(o){ return Array.isArray(o) ? o : [o, o]; }); }
  // An option's dot: ok, warn or off.
  function dot(o){ return o[2] ? '<span class="tl-dot is-' + esc(o[2]) + '" aria-hidden="true"></span>' : ''; }
  // Why this person can't add to a list, or ''.
  function cannotAdd(def){ return !BOLD.can(def.area, 'edit') ? BOLD.cannotReason(def.area, 'edit') : def.changes === 'staff' && !BOLD.isFullWrite() ? 'Only PIs and admins add to ' + def.title : ''; }
  // Pure: the documents of a list's collections ({ store: [doc] }) → its rows, in its order.
  function rows(def, docs){
    var out = [];
    def.stores.forEach(function(s){
      (docs[s.store] || []).forEach(function(d){
        var id = d[s.id] || d._id;
        var title = d[s.name || 'title'];
        if (!title && !def.own && def.key !== 'guides') return;
        // One of another item (an occurrence of a series): under it, unless this person can't see that one.
        if (s.under && d[s.under.field] && (docs[s.under.store] || []).some(function(p){ return p._id === d[s.under.field]; })) return;
        // A guide with a page of its own elsewhere (Get started, BOLD LLM).
        if (def.key === 'guides' && BOLD.GUIDE_PAGES[id]) return;
        var page = s.at ? s.at(d) : s.seen === 'event' && d.page ? d.page : s.open + encodeURIComponent(id);
        out.push({ id: id, store: s.store, title: title || id, text: d[s.text || 'description'] || '', hidden: !!d.hidden, group: s.group || '', href: (s.to && s.to(d)) || page, page: page, data: d });
      });
    });
    var place = {};
    def.stores.forEach(function(s, i){ place[s.store] = i; });
    return out.sort(function(a, b){
      return place[a.store] - place[b.store] || at(def, a) - at(def, b) || a.title.localeCompare(b.title);
    });
  }
  // Pure: whether a row has `q` in what its list searches.
  function matches(def, row, q){
    q = String(q || '').trim().toLowerCase();
    if (!q) return true;
    var v = def.flat(row.data), hay = [row.title, row.also ? row.text : ''].concat(def.search.map(function(k){
      var f = (def.fields || []).filter(function(x){ return x.key === k && x.type === 'select'; })[0];
      return f ? (optionsOf(def, k).filter(function(o){ return o[0] === v[k]; })[0] || [])[1] : v[k];
    }), extra(def.key).words ? extra(def.key).words(row) : []).join(' ').toLowerCase();
    return q.split(/\s+/).every(function(w){ return hay.indexOf(w) >= 0; });
  }
  function isMine(def, row, me){
    if (extra(def.key).isMine) return extra(def.key).isMine(row);
    var s = C.of(row.store).store, v = row.data[s.mine];
    return !!me && [].concat(v || [], row.data.createdBy || []).map(function(e){ return String(e).toLowerCase(); }).indexOf(me.toLowerCase()) >= 0;
  }

  // A list's rows, once.
  function get(db, def){
    var docs = {};
    return Promise.all(def.stores.map(function(s){
      return Promise.all(queries(db, s).map(function(q){ return q.get().then(docsOf); })).then(function(l){ docs[s.store] = merged(l); });
    })).then(function(){ return rows(def, docs); });
  }
  // The same, followed: cb(rows, docs) on every change, once each collection has answered; fail(err). → stop.
  function watch(db, def, cb, fail){
    var docs = {}, unsubs = [];
    def.stores.forEach(function(s){
      var qs = queries(db, s), got = qs.map(function(){ return null; });
      qs.forEach(function(q, i){
        unsubs.push(q.onSnapshot(function(snap){
          got[i] = docsOf(snap);
          if (got.some(function(g){ return g === null; })) return;
          docs[s.store] = merged(got);
          if (def.stores.every(function(x){ return docs[x.store]; })) cb(rows(def, docs), docs);
        }, fail));
      });
    });
    return function(){ unsubs.forEach(function(u){ u(); }); };
  }

  // ---------- adding, and probation (functions/list-items.js) ----------
  var DAY = 86400000;
  function call(data){ return firebase.app().functions('europe-west2').httpsCallable('listItems')(data).then(function(r){ return r.data || {}; }); }
  function day(t){ return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  // The server's own words when it says why; else `or`.
  function whyNot(err, or){
    return err && err.message && /functions\/(already-exists|invalid-argument|failed-precondition|permission-denied|not-found|unavailable)/.test(err.code || '') ? err.message : or || 'Couldn’t add it. Try again.';
  }
  // The end of every form that adds something: why (shown on it while it's on probation), and what probation is.
  function whyHtml(hidden, why){
    return '<label>Why it’s here (optional)<textarea class="li-why no-tags" rows="2" maxlength="2000">' + esc(why || '') + '</textarea></label>' +
      '<p class="event-form-hint">' + (hidden ? 'It stays hidden until you release it. Then it’s' : 'It’s on the list at once,') + ' on probation for ' + C.PROBATION_DAYS + ' days: anyone BOLD-internal can object to it and take it off.</p>';
  }
  // o: { store, after, id? (a guide's, a server's), one, form (its .li-why is read), hidden, effects } → Promise of { id,
  // href }, or a rejection { cancelled: true }. Asks first, every time: it tells the PIs and admins (a hidden one, later).
  function add(o){
    var why = o.form && o.form.querySelector('.li-why');
    return BOLD.confirmAction({ title: 'Add it?', go: 'Add it', always: true, effects: (o.hidden ? ['Add it, hidden until you release it'] : ['Put it on the list for everyone who sees the page', 'Tell the PIs and admins that it’s on probation until ' + day(Date.now() + C.PROBATION_DAYS * DAY)]).concat(o.effects || []) }).then(function(ok){
      if (!ok) throw { cancelled: true };
      return call({ action: 'add', store: o.store, id: o.id, after: o.after, why: why ? why.value.trim() : '', again: again() });
    });
  }
  // ?again=<id>: something someone objected to, to fix and add again → Promise of what it was, or null.
  function again(){ var m = /[?&]again=([A-Za-z0-9]{1,40})/.exec(location.search); return m ? m[1] : ''; }
  function removed(db){
    return !again() ? Promise.resolve(null) : db.collection('listRemoved').doc(again()).get().then(function(s){ return s.exists ? s.data() : null; }, function(){ return null; });
  }
  function againHref(def, id){ var p = def.add.split('#'); return p[0] + (p[0].indexOf('?') < 0 ? '?' : '&') + 'again=' + id + (p[1] ? '#' + p[1] : ''); }
  function objectionHtml(r){ return r ? '<p class="event-form-hint li-objection">' + esc((r.objectedBy && r.objectedBy.name) || 'Someone') + ' objected: “' + esc(r.reason) + '”</p>' : ''; }
  // An item's comments, the same for every collection: one conversation about it (talk.js), in the page's #itemComments
  // (partials/item-comments.njk). Called at every redraw: what's being written stays. Not while it's hidden (`data`: the
  // item, or null): nobody else sees it yet.
  var talk = null, talkOf = '';
  function comments(store, id, data){
    var slot = document.getElementById('itemComments'), key = data && !data.hidden ? store + '-' + id : '', l = C.of(store);
    if (!slot || !window.BoldTalk) return;
    if (key !== talkOf) {
      if (talk) talk.stop();
      slot.innerHTML = ''; talk = null; talkOf = key;
      if (key) {
        talk = BoldTalk.create({ post: 'cm-item-' + key, on: 'item/' + store + '/' + id, label: 'Comments', heading: true, placeholder: 'Comment on this ' + l.store.one, toEnd: true,
          // Read by whoever sees the item (functions/comment-conversation.js fromItem).
          alone: true, ask: 'Post the comment?', readers: function(){ return BOLD.whoCan(l.def.area, 'view'); },
          effects: ['Comment on it, for whoever sees this ' + l.store.one, 'Tell whoever added it, on their Notifications page'] });
        slot.appendChild(talk.el);
      }
    }
    slot.hidden = !key;
  }
  // The people and projects a field can name → Promise of [[id, name]] by name, once a page each.
  var NAMED = {
    person: function(){ return BoldPeopleSelect.load().then(function(l){ return l.map(function(p){ return [p.id, p.name]; }); }); },
    project: function(){ return firebase.firestore(BOLD.getApp()).collection('projectTitles').get().then(function(s){
      return s.docs.map(function(d){ return [d.id, String(d.data().title || ''), d.data()]; }).filter(function(p){ return p[1]; }).sort(function(a, b){ return a[1].localeCompare(b[1]); }); }); },
  }, named = {};
  // of: the list, for an `item`.
  function choices(type, of){
    if (type === 'item') { NAMED['item:' + of] = function(){ return get(firebase.firestore(BOLD.getApp()), C.get(of)).then(function(l){ return l.map(function(r){ return [r.id, r.title, r]; }); }); }; type = 'item:' + of; }
    return named[type] = named[type] || NAMED[type]().catch(function(err){ named[type] = null; throw err; });
  }
  function choiceHref(type, o){
    if (type === 'item') return o[2].page;
    return type === 'person' ? 'person.html?id=' + encodeURIComponent(o[0]) : 'project.html#id=' + encodeURIComponent((o[2] || {}).cardId || o[0]) + ((o[2] || {}).boardId ? '&board=' + encodeURIComponent(o[2].boardId) : '');
  }
  // New ones proposed for a list that's all proposals (`changes: 'review'`): once, cb(rows). Their pages show them until they're
  // decided. Unfiltered (a filter across collections needs its own index): there are few.
  function proposed(db, def){
    var s = def.stores[0];
    return db.collectionGroup('proposals').get().then(function(snap){
      return snap.docs.filter(function(d){ var x = d.data(), p = d.ref.parent.parent; return p && p.parent.id === s.store && x.kind === 'new' && x.status === 'open'; }).map(function(d){
        var x = d.data(), id = d.ref.parent.parent.id, a = x.after || {}, page = s.open + encodeURIComponent(id);
        return { id: id, store: s.store, title: a[s.name] || id, text: a[s.text] || '', href: page, page: page, hidden: false, group: '', data: a, by: (x.by && x.by.name) || 'someone', at: x.at };
      });
    });
  }
  // What was taken off a list, to whoever added it (PIs and admins see everyone's). cb([{ _id, title, reason… }]). → stop.
  function watchRemoved(db, def, cb){
    var q = db.collection('listRemoved');
    return (BOLD.isFullWrite() ? q : q.where('by.email', '==', mail().toLowerCase())).onSnapshot(function(s){
      cb(docsOf(s).filter(function(r){ return def.stores.some(function(x){ return x.store === r.store; }); }).sort(function(a, b){ return b.at - a.at; }));
    }, function(err){ if (mail()) console.error('[BOLD Lists] loading what was taken off failed', err); });
  }

  // Those, with who objected and why, and a way to add again for whoever added it; '' without any.
  function removedHtml(def, list){
    var me = mail().toLowerCase();
    return !list.length ? '' : '<div class="proj-group"><h3>Taken off<span class="proj-count">' + list.length + '</span></h3><ul class="proj-list">' + list.map(function(r){
      var mine = String((r.by && r.by.email) || '').toLowerCase() === me;
      return '<li><div class="proj-main"><span class="proj-title">' + esc(r.title) + '</span><span class="proj-meta">' + (mine ? '' : 'Added by ' + esc((r.by && r.by.name) || 'someone') + ' · ') + esc((r.objectedBy && r.objectedBy.name) || 'Someone') + ' objected on ' + esc(day(r.at)) + '</span>' +
        '<p class="proj-abstract">“' + esc(r.reason) + '”</p>' + (mine ? '<a class="li-again" href="' + esc(againHref(def, r._id)) + '">Fix it and add it again</a>' : '') + '</div></li>';
    }).join('') + '</ul></div>';
  }

  // The banner on an item's page (and nothing once its probation is over): until when, who added it and why, and Keep it
  // and Object, greyed out for whoever added it and below BOLD-internal. `data`: the item.
  function probationHtml(store, id, data){
    var p = data && data.probation;
    if (!p || (p.until && p.until <= Date.now())) return '';
    if (!p.until) return '<p class="li-probation">On probation for ' + C.PROBATION_DAYS + ' days once it’s released: anyone BOLD-internal can then object to it.</p>';
    var mine = String(data.createdBy || '').toLowerCase() === mail().toLowerCase();
    var off = mine ? 'You added it: someone else keeps it or objects' : !BOLD.isFullWrite() && ['internal', 'staff', 'exec'].indexOf(BOLD.myGroup()) < 0 ? 'For BOLD-internal and above' : '';
    var dis = off ? ' disabled title="' + esc(off) + '"' : '';
    return '<div class="li-probation" data-store="' + esc(store) + '" data-id="' + esc(id) + '"><p><strong>On probation until ' + esc(day(p.until)) + '.</strong> Added by ' + esc(p.by || 'someone') + (p.why ? ': “' + esc(p.why) + '”' : '.') + '</p>' +
      '<div class="li-judge"><button type="button" class="btn-box li-keep"' + dis + '>Keep it</button><button type="button" class="btn-box li-object"' + dis + '>Object</button></div></div>';
  }
  document.addEventListener('click', function(e){
    var t = e.target.closest && e.target.closest('.li-probation button');
    if (!t || t.disabled) return;
    var box = t.closest('.li-probation'), store = box.getAttribute('data-store'), id = box.getAttribute('data-id'), l = C.of(store);
    var busy = function(on){ Array.prototype.forEach.call(box.querySelectorAll('button'), function(b){ b.disabled = on; }); };
    var fail = function(err){
      busy(false);
      if (err && err.cancelled) return;
      console.error('[BOLD Lists] deciding on it failed', err);
      var m = box.querySelector('.ev-error') || box.appendChild(Object.assign(document.createElement('p'), { className: 'ev-error' }));
      m.textContent = whyNot(err, 'Couldn’t do that. Try again.');
    };
    var go = function(title, effects, yes){ return BOLD.confirmAction({ title: title, go: yes, effects: effects, always: true }).then(function(ok){ if (!ok) throw { cancelled: true }; busy(true); }); };
    if (t.classList.contains('li-keep')) {
      go('Keep it?', ['End its probation now', 'Tell whoever added it'], 'Keep it').then(function(){ return call({ action: 'keep', store: store, id: id }); })
        .then(function(){ if (box.parentNode) box.parentNode.removeChild(box); }).catch(fail);
    } else if (t.classList.contains('li-object')) {
      box.querySelector('.li-judge').outerHTML = '<div class="event-form li-objecting" data-draft-scope="object:' + esc(store + '/' + id) + '"><label>Why?<textarea class="li-reason no-tags" rows="3" maxlength="1000" placeholder="Whoever added it reads this, to fix it"></textarea></label>' +
        '<div class="event-form-actions"><button type="button" class="ev-save li-object-go">Object</button><button type="button" class="ev-cancel li-object-no">Cancel</button></div></div>';
      box.querySelector('.li-reason').focus();
    } else if (t.classList.contains('li-object-no')) {
      box.querySelector('.li-objecting').outerHTML = '<div class="li-judge"><button type="button" class="btn-box li-keep">Keep it</button><button type="button" class="btn-box li-object">Object</button></div>';
    } else if (t.classList.contains('li-object-go')) {
      var reason = box.querySelector('.li-reason').value.trim();
      if (!reason) { fail({ code: 'functions/invalid-argument', message: 'Say why, for whoever added it.' }); return; }
      go('Take it off the list?', ['Take it off ' + l.def.title + ' for everyone', 'Tell whoever added it, with your reason, so they can fix it and add it again'].concat(l.store.seen === 'event' ? ['Cancel its Google Calendar invitations: Google emails everyone invited'] : []), 'Object')
        .then(function(){ return call({ action: 'object', store: store, id: id, reason: reason }); }).then(function(){ location.href = l.def.page; }).catch(fail);
    }
  });

  return { proposed: proposed, optionsOf: optionsOf, dot: dot, cannotAdd: cannotAdd, mail: function(){ return mail().toLowerCase(); }, comments: comments, choices: choices, choiceHref: choiceHref, extend: extend, extra: extra, rows: rows, matches: matches, isMine: isMine, get: get, watch: watch,
    call: call, add: add, removed: removed, again: again, againHref: againHref, objectionHtml: objectionHtml, watchRemoved: watchRemoved, removedHtml: removedHtml, whyHtml: whyHtml, whyNot: whyNot, probationHtml: probationHtml };
})();
