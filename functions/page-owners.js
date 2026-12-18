// Who's responsible for each page of BOLD.OS (owners.html): one file for the server (functions/page-owner-jobs.js) and
// the pages (assets/js/page-owners.js, copied there by eleventy.config.js). Plain ES5, no dependencies: BoldOwners in a
// page, require('./page-owners') in functions.
//
// settings/pageOwners.owners is { <key>: { slackId, name } }, a key being a page's, a set of pages' (set:<area>, the
// rows of Who can do what) or the whole site's (site). A page without an owner of its own has its set's, and a set
// without one the site's, so a new page has an owner from the start. Whoever owns a page is asked to review every
// proposed change to it, and every pull request that changes its files.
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

  // Pure: a page's key and area → who may own it, nearest first: [{ key, owner }].
  function chain(owners, key, area){
    return [key, setKey(area), SITE].filter(function(k, i, all){ return all.indexOf(k) === i && has(owners, k) && owners[k] && owners[k].slackId; })
      .map(function(k){ return { key: k, owner: owners[k] }; });
  }
  // Pure: whose it is: { key (where it's set), owner }, or null.
  function ownerOf(owners, key, area){ return chain(owners, key, area)[0] || null; }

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
  return { SITE: SITE, DOCS: DOCS, setKey: setKey, fileKey: fileKey, chain: chain, ownerOf: ownerOf, pagesOfFiles: pagesOfFiles };
});
