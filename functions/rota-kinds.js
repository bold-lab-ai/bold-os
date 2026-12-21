// The rotas (2026-12-12): who presents when, at a weekly meeting. Each is the page of one weekly event
// series (`page` on its eventSeries doc, attached once by whoever has the Firebase project, never from
// the series form), kept by functions/group-rota.js and drawn by pages/group-meetings.js. One file for the
// server, the build (src/_data/rotas.js: its page, pages/events/rotas.njk, which hands the script its row) and the
// pages (assets/js/rota-kinds.js, copied by eleventy.config.js). Plain ES5, no dependencies, as the other
// tables they share (collections.js, monitor-things.js): require('./rota-kinds') here, BoldRotas in a page.
//
// One row a rota, by its page:
//   title: the page's name; one: what one of its meetings is called, in messages and errors;
//   the: how the page speaks of them ("Information about the reading group…"); about: its Info tab's
//     heading, after "About" (the group meetings' kept as it was);
//   search: its section in Search (search-box.js SCOPES, the agents' search tool's scope);
//   paper: its presenters present a paper: a slot has its link, abstract and why it was chosen (PAPER
//     below) beside its title, where the group meetings' has a project and slides;
//   pool: its organisers keep its presenter pool (groupRotaPools: whom they add, by person or by role, and who
//     nominated themselves) and draw a draft rota from it (draftOrder below), which they rearrange and
//     publish. Whoever is in the pool presents, with no registration: its organisers put anyone in the
//     roster on a slot, move a presenter to another slot, push presenters back a week, and record meetings
//     already held (a past date that needn't be one of the series'). Without it, as the group meetings',
//     the pool is everyone BOLD-internal who hasn't left the rota;
//   ask: an open slot is asked for, and its organisers approve or decline; without it, as the group
//     meetings', whoever may present claims it (with `pool`, whoever is in the pool).
//   With either (`arranged` below), its organisers settle who presents, so they are told when someone
//   declines a slot, and read why.
//   first: the group meetings', the rota from before there were several: its slots' ids (<date>-slot-<n>)
//     and its seasons carry no series, and a call that names no rota is for it.
// A new rota is a row here, its page in src/pages/, and its series' `page` set.
(function(root, make){
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoldRotas = make();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';
  var ROTAS = {
    'group-meetings.html': { title: 'Group meetings', one: 'group meeting', the: 'the group meetings', about: 'group meetings', search: 'rota', first: true },
    'reading-group.html': { title: 'Reading group', one: 'reading group', the: 'the reading group', about: 'the reading group', search: 'reading-group', paper: true, pool: true, ask: true },
  };
  var FIRST = Object.keys(ROTAS).filter(function(page){ return ROTAS[page].first; })[0];

  // Pure: the rota whose page is `page`, or null.
  function rotaOf(page){
    return typeof page === 'string' && Object.prototype.hasOwnProperty.call(ROTAS, page) ? ROTAS[page] : null;
  }
  // Pure: whether a rota's organisers settle who presents (its row has `pool` or `ask`).
  function arranged(rota){
    return !!(rota && (rota.pool || rota.ask));
  }
  // Pure: the page a call is for: the one it names, or the first rota's when it names none.
  function pageOf(named){
    return named === undefined || named === null || named === '' ? FIRST : String(named);
  }
  // Pure: a new slot's id. The first rota's keep their form (links and Slack messages carry them); every
  // other rota's start with its series, so two rotas meeting on the same day never share one.
  function slotId(page, seriesId, date, number){
    var rota = rotaOf(page);
    return (rota && rota.first ? '' : seriesId + '-') + date + '-slot-' + number;
  }
  // Pure: whether a season is this series': its own (`series`), or, with none, the first rota's.
  function ownsSeason(page, seriesId, season){
    var rota = rotaOf(page);
    if (!season) return false;
    return season.series ? season.series === seriesId : !!(rota && rota.first);
  }
  // Each rota with its page, in the table's order: what the build makes their pages from.
  var all = Object.keys(ROTAS).map(function(page){
    var r = ROTAS[page];
    return { page: page, title: r.title, one: r.one, the: r.the, about: r.about, search: r.search, paper: !!r.paper, pool: !!r.pool, ask: !!r.ask, first: !!r.first };
  });
  // A paper rota's slot: its fields beyond the title, and how long each may be (the title's too).
  var PAPER = { title: 300, paperUrl: 2000, abstract: 5000, why: 600 };
  var PAPER_FIELDS = ['paperUrl', 'abstract', 'why'];
  // Pure: a slot's paper (each field, '' where it has none), for a paper rota; nothing for any other,
  // whose slots are left exactly as they were.
  function paperOf(page, slot){
    var rota = rotaOf(page), out = {};
    if (rota && rota.paper) PAPER_FIELDS.forEach(function(k){ out[k] = (slot && slot[k]) || ''; });
    return out;
  }
  // Pure: what's wrong with a paper as entered ('' if nothing): its title, HTTPS link, abstract and reason.
  function paperProblem(d){
    d = d || {};
    var s = function(k){ return String(d[k] || ''); };
    if (s('topic').length > PAPER.title) return 'Keep the title to ' + PAPER.title + ' characters.';
    if (s('paperUrl') && (s('paperUrl').length > PAPER.paperUrl || !/^https:\/\/[^\s]+$/i.test(s('paperUrl')))) return 'Give the paper’s link as an HTTPS address.';
    if (s('abstract').length > PAPER.abstract) return 'Keep the abstract to ' + PAPER.abstract + ' characters.';
    if (s('why').length > PAPER.why) return 'Keep why you chose it to ' + PAPER.why + ' characters.';
    return '';
  }
  // Pure: a draft of the announcement of a paper rota's session, for its organiser to change and post themselves
  // (nothing is sent from BOLD.OS). `s`: { name, title, paperUrl, abstract, why }; `date`: the session's day and
  // `today` London's, both YYYY-MM-DD. "@channel next Monday (30th November), Ada will present <title> at the
  // reading group." then why they chose it, in their words, the paper's link and its abstract; each part only
  // if it's there.
  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function ordinal(n){ var t = n % 100; return n + (t >= 11 && t <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); }
  // "today", "tomorrow", "next Monday" (within a fortnight), else "on Monday".
  function dayPhrase(date, today){
    var d = new Date(date + 'T12:00:00Z'), days = Math.round((d - new Date(today + 'T12:00:00Z')) / 86400000), name = WEEKDAYS[d.getUTCDay()];
    return days === 0 ? 'today' : days === 1 ? 'tomorrow' : days > 1 && days < 14 ? 'next ' + name : 'on ' + name;
  }
  function announcement(page, s, date, today){
    var rota = rotaOf(page), d = new Date(date + 'T12:00:00Z'), t = function(v){ return String(v || '').trim(); };
    if (!rota || isNaN(d)) return '';
    s = s || {};
    var why = t(s.why), first = t(s.name).split(/\s+/)[0], when = dayPhrase(date, today || date), on = ordinal(d.getUTCDate()) + ' ' + MONTHS[d.getUTCMonth()];
    // "next Monday (21st December)", but further off the date is all there is to say: "on Monday 21st December".
    var lead = '@channel ' + when + (when.indexOf('on ') === 0 ? ' ' + on : ' (' + on + ')') + ', ' + (t(s.name) || 'someone') + ' will present ' + (t(s.title) || 'a paper') + ' at ' + rota.the + '.';
    return [lead + (why ? ' ' + (first ? first + ' says: ' : '') + '“' + why + '”' : ''), t(s.paperUrl) ? 'Paper: ' + t(s.paperUrl) : '', t(s.abstract) ? 'Abstract: ' + t(s.abstract) : '']
      .filter(Boolean).join('\n\n');
  }
  // Pure: the order a rota is drawn in from its pool. `pool`: [{ id, institution }]; `last`: { id: the date
  // (YYYY-MM-DD) they last presented }; `random`: () => [0, 1), Math.random on the server.
  // Whoever has never presented comes first, in random order, institutions mixed: none of them follows
  // someone of their own institution while one of another is still to come (the next in line of another is
  // taken instead). Then the others, strictly by when they last presented: longest ago first, so the most
  // recent presenters come last (the same day: random between them). → ids.
  function draftOrder(pool, last, random){
    last = last || {}; random = random || Math.random;
    var seen = {}, people = (pool || []).filter(function(p){ if (!p || !p.id || seen[p.id]) return false; seen[p.id] = true; return true; })
      .map(function(p){ return { id: p.id, institution: String(p.institution || '').trim().toLowerCase(), key: random() }; });
    var fresh = people.filter(function(p){ return !last[p.id]; }).sort(function(a, b){ return a.key - b.key; });
    var before = people.filter(function(p){ return !!last[p.id]; }).sort(function(a, b){
      return last[a.id] < last[b.id] ? -1 : last[a.id] > last[b.id] ? 1 : a.key - b.key; });
    var out = [], previous = '';
    while (fresh.length) {
      var at = 0;
      // Someone with no institution recorded clashes with nobody.
      if (previous && fresh[0].institution === previous) {
        for (var i = 1; i < fresh.length; i++) if (fresh[i].institution !== previous) { at = i; break; }
      }
      var next = fresh.splice(at, 1)[0];
      out.push(next.id); previous = next.institution;
    }
    return out.concat(before.map(function(p){ return p.id; }));
  }
  // Pure: pushing presenters back a week from one meeting. `meetings`: the rota's meetings from that one on,
  // in date order, each { date, slots: [{ id, slotNumber, taken, fixed }] } (taken: it has a presenter;
  // fixed: a BOLD discussion or a change pending, which can't take one). Each meeting's presenters go to the
  // same slot of the next, up to the first meeting after it with nobody on it, which takes the last ones.
  // → { moves: [{ from, to }] } in the order to apply them (the last meeting's first), or { error }.
  function shiftPlan(meetings){
    meetings = meetings || [];
    if (!meetings.length) return { error: 'No such meeting.' };
    var taken = function(m){ return m.slots.some(function(s){ return s.taken; }); };
    if (!taken(meetings[0])) return { error: 'Nobody presents at that meeting.' };
    var end = -1, i;
    for (i = 1; i < meetings.length; i++) if (!taken(meetings[i])) { end = i; break; }
    if (end < 0) return { error: 'Add a meeting with open slots after the last one first.' };
    var moves = [];
    for (i = end - 1; i >= 0; i--) {
      var next = meetings[i + 1], problem = '';
      meetings[i].slots.filter(function(s){ return s.taken; }).forEach(function(s){
        var to = next.slots.filter(function(x){ return x.slotNumber === s.slotNumber; })[0];
        if (s.fixed) problem = 'A swap or offer is pending on ' + meetings[i].date + ': settle it first.';
        else if (!to) problem = 'The meeting on ' + next.date + ' has no slot ' + s.slotNumber + '.';
        else if (to.fixed) problem = 'Slot ' + s.slotNumber + ' on ' + next.date + ' is a BOLD discussion or has a change pending.';
        else moves.push({ from: s.id, to: to.id });
      });
      if (problem) return { error: problem };
    }
    return { moves: moves };
  }
  // Pure: "group meeting" → "Group meeting".
  function capital(s){ s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

  // Pure: what Search finds in a rota, for the site's search and the agents' alike: the rota itself, then
  // each slot given (those of the meetings the reader sees). `title` is its series', `names` each
  // presenter's by Slack id.
  function searchItems(page, title, seasons, slots, names){
    var rota = rotaOf(page);
    if (!rota) return [];
    return [{ title: title || rota.title, label: 'Rota', text: (seasons || []).map(function(s){ return s.label || ''; }).join(' '), href: page }]
      .concat((slots || []).map(function(s){
        var person = (names || {})[s.presenterSlackId] || s.legacyName || 'Open slot', date = s.date || s.meetingId;
        return { title: s.topic || person, label: capital(rota.one) + ' · ' + date + ' · Slot ' + s.slotNumber,
          text: [person, s.topic, s.format].concat(PAPER_FIELDS.map(function(k){ return k !== 'paperUrl' && s[k]; }).filter(Boolean)).join(' '), href: page + '?date=' + encodeURIComponent(date) + '&slot=' + encodeURIComponent(s.slotNumber) };
      }));
  }

  return { ROTAS: ROTAS, FIRST: FIRST, all: all, rotaOf: rotaOf, arranged: arranged, pageOf: pageOf, slotId: slotId, ownsSeason: ownsSeason, capital: capital, searchItems: searchItems,
    PAPER: PAPER, PAPER_FIELDS: PAPER_FIELDS, paperOf: paperOf, paperProblem: paperProblem, shiftPlan: shiftPlan, draftOrder: draftOrder, announcement: announcement, dayPhrase: dayPhrase };
});
