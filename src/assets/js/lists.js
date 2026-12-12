// What the lists of BOLD.OS share in a page (functions/collections.js describes each): loading their items, for the side
// menu (bold.js listsNav) and the list's page (pages/list.js) alike, what's proposed for them, and proposing something
// new. On every page (base.njk).
//
// An item, as a row: { id, store, title, text, href, hidden, group, data }.
// A list's own ways with its rows go in assets/js/lists/<key>.js: BoldLists.extend('events', { meta: function(row, ctx){…} }).
window.BoldLists = (function(){
  var C = window.BoldCollections, extras = {};

  // meta(row, ctx) → the grey line, plain text; badges(row) → words marked after the title;
  // start(db, redraw) → begins loading more (counts…). ctx: { all: every document, by collection }.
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

  // Pure: the documents of a list's collections ({ store: [doc] }) → its rows, in its order.
  function rows(def, docs){
    var out = [];
    def.stores.forEach(function(s){
      (docs[s.store] || []).forEach(function(d){
        var id = d[s.id] || d._id;
        if (!d.title && def.key !== 'guides') return;
        // One of another item (an occurrence of a series): under it, unless this person can't see that one.
        if (s.under && d[s.under.field] && (docs[s.under.store] || []).some(function(p){ return p._id === d[s.under.field]; })) return;
        // A guide with a page of its own elsewhere (Get started, BOLD LLM).
        if (def.key === 'guides' && BOLD.GUIDE_PAGES[id]) return;
        out.push({ id: id, store: s.store, title: d.title || id, text: d.description || '', hidden: !!d.hidden, group: s.group || '',
          href: s.seen === 'event' && d.page ? d.page : s.open + encodeURIComponent(id), data: d });
      });
    });
    var place = {};
    def.stores.forEach(function(s, i){ place[s.store] = i; });
    return out.sort(function(a, b){
      return place[a.store] - place[b.store] || (def.sort === 'added' ? (a.data.createdAt || 0) - (b.data.createdAt || 0) : 0) || a.title.localeCompare(b.title);
    });
  }
  // Pure: whether a row has `q` in what its list searches.
  function matches(def, row, q){
    q = String(q || '').trim().toLowerCase();
    return !q || [row.title].concat(def.search.map(function(k){ return row.data[k]; })).join(' ').toLowerCase().indexOf(q) >= 0;
  }
  function isMine(def, row, me){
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

  // What's proposed for a list and waiting (branches/{id}.adds, functions/branches.js), newest first; a draft, only for
  // whoever has worked on it. cb([{ branch, title, text, one, by, at, draft, href }]). → stop.
  function watchProposed(db, def, cb, fail){
    var stores = def.stores.map(function(s){ return s.store; }), asked = 0;
    return db.collection('branches').where('status', 'in', ['open', 'draft']).onSnapshot(function(snap){
      var me = mail().toLowerCase(), mine = ++asked;
      var list = docsOf(snap).filter(function(b){ return b.status === 'open' || (b.contributors || []).indexOf(me) >= 0; });
      var of = function(b, a){
        var s = C.of(a.page.split('/')[0]);
        return { branch: b._id, page: a.page, title: a.title, text: a.text || '', one: s.store.one, by: (b.by && (b.by.name || b.by.email)) || 'someone', at: b.readyAt || b.at || 0, draft: b.status === 'draft', href: BOLD.branchPage(b._id) };
      };
      var here = function(p){ return stores.indexOf(p.split('/')[0]) >= 0; };
      // One from before branches said what they add: read from its part on the page.
      Promise.all(list.map(function(b){
        if (b.adds) return b.adds.filter(function(a){ return here(a.page); }).map(function(a){ return of(b, a); });
        return Promise.all((b.pages || []).filter(here).map(function(p){
          return db.doc(p + '/proposals/' + b._id).get().then(function(d){
            var q = d.exists && d.data();
            return q && q.kind === 'new' ? [of(b, { page: p, title: (q.after || {}).title || p.split('/')[1], text: (q.after || {}).description })] : [];
          }, function(){ return []; });
        })).then(function(l){ return [].concat.apply([], l); });
      })).then(function(l){
        if (mine === asked) cb([].concat.apply([], l).sort(function(a, b){ return b.at - a.at; }));
      });
    }, fail);
  }

  // ---------- proposing something new ----------
  // The end of every "propose a new…" form: why, for whoever reviews it.
  function whyHtml(){
    var b = BOLD.branch();
    return '<label>Why it’s needed (optional)<textarea class="li-why no-tags" rows="2" maxlength="2000"></textarea></label>' +
      '<p class="event-form-hint">' + (b ? 'It’s added to the proposed change you’re on' + (b.num ? ', #' + b.num : '') + '.'
        : 'Someone else at BOLD accepts it before it’s on the list; after 7 days without a decision, it’s accepted by itself.') + '</p>';
  }
  function proposeLabel(one){ return BOLD.branch() ? 'Add to the proposed change' : 'Propose the ' + one; }
  // o: { store, id, after, one, form (its .li-why is read), draft, effects } → Promise of the branch { id, num }; rejected
  // { cancelled: true } if they don't go ahead.
  function propose(o){
    var why = o.form && o.form.querySelector('.li-why'), note = 'New ' + o.one + ': ' + o.after.title;
    return BOLD.commit({ collection: o.store, slug: o.id }, { kind: 'new', before: null, after: o.after, note: note },
      { title: note.slice(0, 120), description: why ? why.value.trim() : '', draft: !!o.draft, effects: o.effects });
  }
  // What to say when a commit fails: the server's own words when it says why.
  function whyNot(err){
    return err && err.message && /functions\/(already-exists|invalid-argument|failed-precondition|permission-denied|not-found)/.test(err.code || '') ? err.message : 'Couldn’t propose it. Try again.';
  }

  return { extend: extend, extra: extra, rows: rows, matches: matches, isMine: isMine, get: get, watch: watch, watchProposed: watchProposed,
    whyHtml: whyHtml, proposeLabel: proposeLabel, propose: propose, whyNot: whyNot };
})();
