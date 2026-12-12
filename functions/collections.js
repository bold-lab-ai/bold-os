// The lists of BOLD.OS: one description for each, and everything else follows from it: its page (pages/collections.njk,
// assets/js/pages/list.js), its place in the side menu and the + menu, its search, and how something is added to it:
// at once, on probation (functions/list-items.js): for PROBATION_DAYS anyone BOLD-internal can object to it.
// One file for the server, the pages (assets/js/collections.js, copied by eleventy.config.js) and the build
// (src/_data/lists.js). Plain ES5, no dependencies: BoldCollections in a page, require('./collections') here.
//
// A new list is a row in LISTS, and nothing else:
//
//   'meeting-rooms': { title: 'Meeting rooms', one: 'meeting room', note: 'Where to meet.', fields: [
//     { key: 'place', label: 'Where', required: true },
//     { key: 'seats', label: 'Seats', type: 'number' },
//     { key: 'link', label: 'Booking page', type: 'url' },
//   ] },
//
// Each of its items has a title and a description besides its `fields`, and a page of its own (meeting-room.html?id=…),
// where whoever added it, PIs and admins change and remove it, and anyone else proposes to. They're kept in Firestore list_<key>/{id}, under one rule for all such lists.
//
//   title, one      the list's name, and one item's ("Events", "event"); `plural` if it isn't one + s
//   note            the sentence under the title (HTML)
//   fields          what an item has (types: text, markdown, url, number, date, select with `options`, check, person (one of the lab's, by
//                   their Slack id), project);
//                   `filter: true` (a select) filters the list by it; `hint`, `required`, `max`
//   createLabel     its name in the + menu, if `one` alone doesn't say what it is
//   area            its page in Who can do what: the key (only a list with pages of its own can name another). A new list is
//                   for BOLD-internal and above until the table says otherwise
//   page            its address (default: <key>.html)
//   custom          its page is its own (src/pages), which uses the shared parts itself (GPU servers: live numbers)
//   menu            how it shows in the side menu: 'items' (its own entry, listing its items; the default), 'link' (its own
//                   entry only) or 'none'; `after`: the label of the entry it comes after (default: How to)
//   sort            'title' (default) or 'added' (oldest first)
//   scripts         what's the list's own on its page (assets/js/lists/<key>.js, BoldLists.extend); itemScripts, on its items'
//   search          the fields searched (default: title, description and the text ones)
//
// Every item is the same base, with the same features: its page, form, probation, history, comments, proposals, search,
// notifications, the Network, Used by, and agents. What only one list's items do goes on top, never in the shared code:
// on the server, a subclass of Item (functions/item-kinds.js); in the pages, BoldLists.extend in assets/js/lists/<key>.js
// (sections and tabs of an item's page, what's above the list, what a row says).
//
// A list with pages of its own (Events, How to) names them instead of `fields`: `stores`: [{ store: its Firestore
// collection, id: the field with its id (if it keeps one), name: the field with its name (default: title), open: an item's page, one, seen: 'event' (hidden and visibleTo apply), mine: the
// field with whose it is, group: the heading its items go under, under: one that's part of another item isn't listed }],
// `add`: the form for a new one, `scripts`: what its rows say (assets/js/lists/<key>.js, BoldLists.extend).
(function(root, make){
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoldCollections = make();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';

  var LISTS = {
    events: {
      title: 'Events', one: 'event', area: 'events', sort: 'added', mine: true,
      note: 'Where BOLD gathers. Each series has its page, with every occurrence; they&rsquo;re on the <a href="calendar.html">Calendar</a> too.',
      about: 'Where BOLD gathers: its event series, and what’s on.',
      search: ['title', 'place', 'description'],
      stores: [
        { store: 'eventSeries', id: 'id', one: 'event series', open: 'series.html?series=', seen: 'event', mine: 'organisers' },
        { store: 'events', id: 'slug', one: 'event', open: 'event.html?event=', seen: 'event', mine: 'createdBy', group: 'Once', under: { store: 'eventSeries', field: 'series' } },
      ],
      add: 'series.html?new',
      scripts: ['local-time.js', 'project-fields.js', 'events-common.js', 'lists/events.js'],
    },
    guides: {
      title: 'How to', one: 'guide', area: 'guides',
      note: 'How we do things at BOLD. Anyone can suggest a change; someone else at BOLD reviews it.',
      about: 'How we do things at BOLD.',
      stores: [{ store: 'guides', id: 'slug', one: 'guide', open: 'guide.html?guide=' }],
      add: 'guide.html?new',
      scripts: ['lists/guides.js'],
    },
    // What the lab computes on: the Compute entry of the side menu. Ours and others', which have little in common, so few
    // fields, and the rest in words. One we run lists its servers too, with their live numbers (lists/clusters.js).
    clusters: {
      title: 'Clusters', one: 'cluster',
      note: 'What we compute on, ours and our partners&rsquo;: what each is for, and how to get on it.',
      fields: [
        { key: 'managed', label: 'Run by', type: 'select', required: true, filter: true, options: [['us', 'Us'], ['partner', 'Someone else']] },
        { key: 'provider', label: 'Whose it is', hint: 'If it isn’t ours: the company, university or facility.', max: 120 },
        { key: 'gpus', label: 'GPUs', hint: 'In short, such as 2 nodes of 8 H200s.', max: 160 },
        { key: 'contact', label: 'Who to ask', hint: 'Its compute ambassador, or whoever looks after it.', max: 160 },
        { key: 'access', label: 'Getting access', type: 'markdown' },
        { key: 'rules', label: 'Using it', type: 'markdown', hint: 'Its limits and storage, and how to run a job.' },
        { key: 'docs', label: 'Documentation', type: 'url' },
      ],
      scripts: ['gpu-model.js', 'lists/clusters.js'], itemScripts: ['gpu-model.js', 'lists/clusters.js'],
    },
    // The servers of the clusters we run, each with its live numbers (pages/gpu-servers.js), reached from their cluster.
    'gpu-servers': {
      title: 'GPU servers', one: 'server', createLabel: 'GPU server', area: 'gpu-servers', custom: true, menu: 'none',
      search: ['title', 'name', 'hostname', 'location', 'gpuModel', 'notes'],
      stores: [{ store: 'gpuServers', name: 'name', one: 'server', open: 'gpu-server.html?id=' }],
      add: 'gpu-servers.html#new',
    },
  };

  var PROBATION_DAYS = 7;
  // Pure: whether item x is on probation at `now`: its days have started (one that's hidden waits for its release) and aren't over.
  function onProbation(x, now){ return !!(x && x.probation && x.probation.until && x.probation.until > now); }

  var TYPES = ['text', 'markdown', 'url', 'number', 'date', 'select', 'check', 'person', 'project'];
  var MAX = { text: 300, markdown: 10000, url: 1000 };
  function slugify(s){
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
  }
  function an(word){ return (/^[aeiou]/i.test(word) ? 'an ' : 'a ') + word; }

  // A row of LISTS with what it leaves out filled in; throws if it can't work.
  function complete(key, d){
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(key)) throw new Error('A list’s key is lowercase letters, digits and hyphens: ' + key);
    if (!d.title || !d.one) throw new Error(key + ' needs a title and what one is called (one).');
    var own = !d.stores;   // its items' pages are the shared one (pages/list-item.js)
    var out = {};
    Object.keys(d).forEach(function(k){ out[k] = d[k]; });
    out.key = key; out.own = own;
    out.area = d.area || key;
    out.page = d.page || key + '.html';
    out.menu = d.menu || 'items';
    out.sort = d.sort || 'title';
    out.scripts = d.scripts || [];
    out.itemScripts = d.itemScripts || [];
    out.note = d.note || '';
    out.plural = d.plural || d.one + 's';
    out.about = d.about || String(out.note).replace(/<[^>]*>/g, '') || d.title + ' at BOLD.';
    if (own && out.area !== key) throw new Error(key + ': a list with the shared pages is its own page in Who can do what (firestore.rules).');
    if (own) {
      out.fields = (d.fields || []).map(function(f){
        var t = f.type || 'text';
        if (!/^[a-z][A-Za-z0-9]{0,30}$/.test(f.key || '') || RESERVED.indexOf(f.key) >= 0) throw new Error(key + ': a field can’t be called “' + f.key + '”.');
        if (TYPES.indexOf(t) < 0) throw new Error(key + ': ' + f.key + ' can’t be ' + t + ' (' + TYPES.join(', ') + ').');
        if (t === 'select' && !(f.options || []).length) throw new Error(key + ': ' + f.key + ' needs its options.');
        var o = {}; Object.keys(f).forEach(function(k){ o[k] = f[k]; });
        o.type = t; o.label = f.label || f.key;
        return o;
      });
      out.itemPage = d.itemPage || slugify(d.one) + '.html';
      if (out.itemPage === out.page) throw new Error(key + ': the list and one item need different pages.');
      out.stores = [{ store: 'list_' + key, id: 'id', one: d.one, open: out.itemPage + '?id=' }];
      out.add = out.itemPage + '?new';
    }
    out.search = d.search || ['title', 'description'].concat((out.fields || []).filter(function(f){ return ['text', 'markdown', 'select'].indexOf(f.type) >= 0; }).map(function(f){ return f.key; }));
    return out;
  }
  // What an item's document has besides its fields.
  var RESERVED = ['id', 'title', 'description', 'probation', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'changeNote', 'proposedBy'];

  // Every list, described in full. `rows`: LISTS, or others (the tests').
  function make(rows){
    var all = Object.keys(rows).map(function(k){ return complete(k, rows[k]); }), stores = {};
    all.forEach(function(d){ d.stores.forEach(function(s){ if (stores[s.store]) throw new Error(s.store + ' is in two lists.'); stores[s.store] = { def: d, store: s }; }); });
    var api = {
      all: all,
      get: function(key){ return all.filter(function(d){ return d.key === key; })[0] || null; },
      // A Firestore collection → { def, store }, or null if it isn't a list's.
      of: function(store){ return Object.prototype.hasOwnProperty.call(stores, store) ? stores[store] : null; },
      stores: Object.keys(stores),
      make: make, slugify: slugify, an: an, check: check, checkEvent: checkEvent, checkGuide: checkGuide,
      PROBATION_DAYS: PROBATION_DAYS, onProbation: onProbation,
    };
    return api;
  }

  var DAY = /^\d{4}-\d{2}-\d{2}$/;
  function isDay(s){ return DAY.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s; }
  function unknown(after, known){ return Object.keys(after).filter(function(k){ return known.indexOf(k) < 0; })[0]; }

  // Pure: an item of list `def` as given, checked → { value: every field of it } or { error }.
  function check(def, after){
    after = after && typeof after === 'object' && !Array.isArray(after) ? after : {};
    var bad = unknown(after, ['title', 'description'].concat(def.fields.map(function(f){ return f.key; })));
    if (bad) return { error: cap(an(def.one)) + ' has no “' + bad + '”.' };
    var v = { title: String(after.title || '').trim(), description: String(after.description || '').trim() };
    if (!v.title) return { error: 'Give it a title.' };
    if (v.title.length > 120) return { error: 'Keep the title under 120 characters.' };
    if (v.description.length > MAX.markdown) return { error: 'Keep the description under ' + MAX.markdown + ' characters.' };
    for (var i = 0; i < def.fields.length; i++) {
      var f = def.fields[i], x = after[f.key];
      if (f.type === 'check') { v[f.key] = x === true; continue; }
      if (f.type === 'number') {
        if (x === undefined || x === null || x === '') { if (f.required) return { error: f.label + ' is needed.' }; v[f.key] = null; continue; }
        if (!isFinite(Number(x))) return { error: f.label + ' is a number.' };
        v[f.key] = Number(x); continue;
      }
      x = String(x === undefined || x === null ? '' : x).trim();
      if (!x && f.required) return { error: f.label + ' is needed.' };
      var max = f.max || MAX[f.type] || 300;
      if (x.length > max) return { error: 'Keep ' + f.label + ' under ' + max + ' characters.' };
      if (x && f.type === 'url' && !/^https?:\/\/[^\s]+$/.test(x)) return { error: f.label + ' starts with https://.' };
      if (x && f.type === 'date' && !isDay(x)) return { error: f.label + ' is a date.' };
      if (x && (f.type === 'person' || f.type === 'project') && !/^[A-Za-z0-9_-]{1,80}$/.test(x)) return { error: f.label + ': choose one from the list.' };
      if (x && f.type === 'select' && f.options.map(optionKey).indexOf(x) < 0) return { error: f.label + ': choose one of its options.' };
      v[f.key] = x;
    }
    return { value: v };
  }
  function optionKey(o){ return Array.isArray(o) ? o[0] : o; }
  function cap(s){ return s.charAt(0).toUpperCase() + s.slice(1); }

  // Pure: a one-off event as given → { value } or { error } (events/{slug}; it's made hidden, for whoever added it to release).
  var VISIBLE = ['public', 'everyone', 'associate', 'internal', 'staff', 'exec'];
  function checkEvent(after){
    after = after || {};
    var bad = unknown(after, ['title', 'startDate', 'endDate', 'place', 'description', 'inviteGroup', 'visibleTo']);
    if (bad) return { error: 'An event has no “' + bad + '”.' };
    var v = { title: String(after.title || '').trim(), startDate: String(after.startDate || ''), endDate: String(after.endDate || after.startDate || ''),
      place: String(after.place || '').trim(), description: String(after.description || '').trim(), inviteGroup: after.inviteGroup || 'none', visibleTo: after.visibleTo || 'internal' };
    if (!v.title) return { error: 'Give it a title.' };
    if (v.title.length > 120) return { error: 'Keep the title under 120 characters.' };
    if (!isDay(v.startDate)) return { error: 'Set when it starts.' };
    if (!isDay(v.endDate) || v.endDate < v.startDate) return { error: 'It has to end on or after the day it starts.' };
    if (v.place.length > 200) return { error: 'Keep the place under 200 characters.' };
    if (v.description.length > 5000) return { error: 'Keep the description under 5000 characters.' };
    if (['none'].concat(VISIBLE.slice(1)).indexOf(v.inviteGroup) < 0) return { error: 'Choose which group is invited.' };
    if (VISIBLE.indexOf(v.visibleTo) < 0) return { error: 'Choose who can see it.' };
    return { value: v };
  }
  // Pure: a new guide as given, its first parts with it → { value } or { error }.
  function checkGuide(after){
    after = after || {};
    var bad = unknown(after, ['title', 'description', 'parts']);
    if (bad) return { error: 'A guide has no “' + bad + '”.' };
    var v = { title: String(after.title || '').trim(), description: String(after.description || '').trim(), parts: [] }, ids = {};
    if (!v.title) return { error: 'Give the guide a title.' };
    if (v.title.length > 200) return { error: 'Keep the title under 200 characters.' };
    var list = after.parts === undefined ? [] : after.parts;
    if (!Array.isArray(list) || list.length > 50) return { error: 'A guide starts with up to 50 parts.' };
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {}, o = { id: String(p.id || ''), title: String(p.title || '').trim(), body: String(p.body || '') };
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(o.id) || ids[o.id]) return { error: 'Each part needs an id of its own.' };
      if (!o.title || !o.body.trim()) return { error: 'Each part needs a title and its text.' };
      if (p.section) o.section = String(p.section);
      ids[o.id] = true; v.parts.push(o);
    }
    return { value: v };
  }

  return make(LISTS);
});
