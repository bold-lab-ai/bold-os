"use strict";
// How much an AI thinks before it answers: one picker, the same everywhere it can be chosen (Talking to Sofya on the
// home page, pages/index.js; Build this on a card, build-session.js). Its levels are the server's to translate for
// each model (functions/sofya.js effortFor: Sofya's own names).
// BoldEffort.html({ value, aria }) → the picker's HTML (its <select> is .effort-select).
var BoldEffort = (function(){
  var LEVELS = [['off', 'Off (fastest)'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High (slowest)']];
  function html(o){
    o = o || {};
    return '<label class="effort-pick">Thinking <select class="effort-select" aria-label="' + BOLD.escapeHtml(o.aria || 'How much it thinks before answering') + '">' +
      LEVELS.map(function(l){ return '<option value="' + l[0] + '"' + (l[0] === o.value ? ' selected' : '') + '>' + l[1] + '</option>'; }).join('') + '</select></label>';
  }
  return { LEVELS: LEVELS.map(function(l){ return l[0]; }), html: html };
})();
