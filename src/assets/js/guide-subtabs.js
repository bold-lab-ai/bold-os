// The current tab's parts, a second menu bar under the section tabs, a little
// smaller: a part far down the page is one click away. Only from two parts up,
// as the contents. Shared so the page and the tests draw it the same way.
(function(root, make){
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoldGuideSubtabs = make();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';
  // tab: the section on show (or null, when the page has no sections), parts:
  // the parts on show, in page order, anchorOf: a part's heading anchor,
  // esc: escape a value for HTML.
  function html(tab, parts, anchorOf, esc){
    var list = tab === null ? [] : parts;
    if (list.length < 2) return '';
    return '<nav class="gd-subtabs" aria-label="Parts of ' + esc(tab || 'Other') + '">' +
      list.map(function(p){ return '<a href="#' + esc(anchorOf(p)) + '">' + esc(p.title) + '</a>'; }).join('') +
      '</nav>';
  }
  return { html: html };
});
