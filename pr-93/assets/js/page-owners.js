// Who's responsible for each page of BOLD.OS (owners.html): one file for the server (functions/page-owner-jobs.js) and
// the pages (assets/js/page-owners.js, copied there by eleventy.config.js). Plain ES5, no dependencies: BoldOwners in a
// page, require('./page-owners') in functions.
//
// settings/pageOwners.owners is { <key>: [{ slackId, name }] }, a key being a page's, a set of pages' (set:<area>, the
// rows of Who can do what) or the whole site's (site). A page without owners of its own has its set's, and a set
// without any the site's, if there are: none are set by default, and a page is nobody's until it's claimed or given.
// A project and a problem are their submitter's by default (page-owner-jobs.js defaults), and whoever owns one only gets
// the questions about it: nobody reviews changes to them here.
// Whoever owns a page, all of them alike, is asked to review every proposed change to it, and every pull request that
// changes its files, and gets the questions asked about it.
(function(root, make){
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoldOwners = make();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';
  var SITE = 'site';
  // Pages whose words are a document of their own, changed by proposals: one page, under the document's key.
  var DOCS = { 'boldiquette.html': 'handbook/boldiquette', 'get-started.html': 'guides/get-started-at-bold' };
  function setKey(area){ return area ? 'set:' + area : SITE; }
  // Pure: a page of the site (its file, events.html) → its key.
  function fileKey(file){ return DOCS[file] || 'page:' + file; }
  function has(o, k){ return Object.prototype.hasOwnProperty.call(o || {}, k); }

  // Pure: a key's own owners, [{ slackId, name }].
  function own(owners, key){ var x = has(owners, key) ? owners[key] : null; return (Array.isArray(x) ? x : x ? [x] : []).filter(function(o){ return o && o.slackId; }); }
  // Pure: a page's key and area → who may own it, nearest first: [{ key, owners }].
  function chain(owners, key, area){
    return [key, setKey(area), SITE].filter(function(k, i, all){ return all.indexOf(k) === i && own(owners, k).length; })
      .map(function(k){ return { key: k, owners: own(owners, k) }; });
  }
  // Pure: whose it is: { key (where it's set), owners }, or null.
  function ownersOf(owners, key, area){ return chain(owners, key, area)[0] || null; }
  // Pure: ['Ana', 'Bo', 'Cy'] → 'Ana, Bo and Cy'.
  function names(list){ return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]; }

  // Pages that show one thing, which one being in the address.
  var ONE = /^(project|problem|event|series|session|talk|guide|skill|prompt|tool|person|agent|gpu-server|service-desk-card|experiment|proposal)\.html$/;
  // Those whose thing has owners of its own here (the monitor's types: monitor-things.js).
  var STORES = { guide: 'guides', skill: 'skills', tool: 'agentTools', handbook: 'handbook', project: 'projects', problem: 'problemBank' };
  // Pure: whether a key is a project's or a problem's, its submitter's by default.
  function isThing(key){ return /^(projects|problemBank)\/[A-Za-z0-9_-]{1,100}$/.test(String(key || '')); }
  // Pure: the page at an address → { key, area }, or null where one thing is shown that has people of its own.
  // thing: what the monitor says it is ({ type, id }, or null).
  function pageAt(pathname, thing, area){
    var file = String(pathname || '').split('/').pop() || 'index.html';
    if (!/\.html$/.test(file)) file += '.html';
    var lists = (typeof module === 'object' && module.exports ? require('./collections') : self.BoldCollections).all.filter(function(d){ return d.own; });
    var list = lists.filter(function(d){ return d.itemPage === file; })[0];
    if (thing && has(STORES, thing.type)) return { key: STORES[thing.type] + '/' + thing.id, area: area };
    if (list) return thing && thing.type === list.key ? { key: list.stores[0].store + '/' + thing.id, area: area } : null;
    return ONE.test(file) ? null : { key: fileKey(file), area: area };
  }

  // Pure: the pages a pull request's files are, from the site's list of them (page-files.json: [{ page, area, files }]).
  // A file pages of several areas share is no page's: whoever reviews the site's code has it.
  function pagesOfFiles(files, list){
    var out = [];
    (files || []).forEach(function(f){
      var on = (list || []).filter(function(p){ return (p.files || []).indexOf(f) >= 0; });
      var areas = on.map(function(p){ return p.area || ''; }).filter(function(a, i, all){ return all.indexOf(a) === i; });
      if (areas.length === 1) on.forEach(function(p){ if (out.indexOf(p) < 0) out.push(p); });
    });
    return out;
  }
  return { SITE: SITE, DOCS: DOCS, setKey: setKey, fileKey: fileKey, ONE: ONE, isThing: isThing, pageAt: pageAt, own: own, names: names, chain: chain, ownersOf: ownersOf, pagesOfFiles: pagesOfFiles };
});
