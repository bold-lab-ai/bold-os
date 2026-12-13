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
//   assign: its organisers set who presents: anyone in the roster, or someone outside it by name, on any
//     slot, move a presenter to another slot, and record meetings already held (a past date that needn't be
//     one of the series'); the group meetings' presenters claim, swap and are offered their slots;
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
    'reading-group.html': { title: 'Reading group', one: 'reading group', the: 'the reading group', about: 'the reading group', search: 'reading-group', paper: true, assign: true },
  };
  var FIRST = Object.keys(ROTAS).filter(function(page){ return ROTAS[page].first; })[0];

  // Pure: the rota whose page is `page`, or null.
  function rotaOf(page){
    return typeof page === 'string' && Object.prototype.hasOwnProperty.call(ROTAS, page) ? ROTAS[page] : null;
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
    return { page: page, title: r.title, one: r.one, the: r.the, about: r.about, search: r.search, paper: !!r.paper, assign: !!r.assign, first: !!r.first };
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

  return { ROTAS: ROTAS, FIRST: FIRST, all: all, rotaOf: rotaOf, pageOf: pageOf, slotId: slotId, ownsSeason: ownsSeason, capital: capital, searchItems: searchItems,
    PAPER: PAPER, PAPER_FIELDS: PAPER_FIELDS, paperOf: paperOf, paperProblem: paperProblem };
});
