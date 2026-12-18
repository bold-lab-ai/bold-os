// A stepping stone's pitch (BOLDiquette › Research Project Lifecycle › 3. Write the pitch): five pieces in
// place of one abstract, each with the length it should roughly be. Stored as the project's `pitch`
// { problem, why, hard, method, verify }; its `abstractText` is the five joined (pitchText), so search, agents
// and a venue card read it as before. One file for the server (functions/project-verification-plan.js,
// api-actions.js, index.js) and the pages (assets/js/project-pitch.js, copied there by eleventy.config.js).
// Plain functions, no DOM or Firebase: BoldPitch in a page, require('./project-pitch') here.
(function(root, make){
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoldPitch = make();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';

  // In the BOLDiquette's order (its Area of research is the keywords). `words`: what to aim for.
  var PIECES = [
    { key: 'problem', label: 'Problem and motivation', words: 60, ask: 'What are we trying to do? What problem are you trying to solve?' },
    { key: 'why', label: 'Why should we solve it?', words: 60, ask: 'Why is it relevant? What would solving it unlock?' },
    { key: 'hard', label: 'Why is it hard?', words: 80, ask: 'Why has nobody solved it yet? Where do current methods fall short?' },
    { key: 'method', label: 'Intuition and method', words: 100, ask: 'How would you solve it? What insight or observation led you to this method?' },
    { key: 'verify', label: 'How do we verify it?', words: 100, ask: 'The experiment plan: a quick proof of concept first, what you expect to find, and roughly how long it should take.' }
  ];
  var KEYS = PIECES.map(function(p){ return p.key; });
  var MAX_CHARS = 950;   // each: the five joined stay within the abstract's 5000

  // Its one-liner (the project's `oneLiner`, beside the pitch, optional): what you'd say of it, should it be in the
  // news. One line, `ONE_LINER_MAX` characters at most, cut at a word.
  var ONE_LINER_MAX = 200;
  function oneLiner(s){
    var t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length <= ONE_LINER_MAX ? t : t.slice(0, ONE_LINER_MAX).replace(/\s+\S*$/, '');
  }

  function words(s){ var t = String(s || '').trim(); return t ? t.split(/\s+/).length : 0; }

  // Only its five pieces, as trimmed text.
  function normalize(p){
    var out = {};
    KEYS.forEach(function(k){ out[k] = p && typeof p[k] === 'string' ? p[k].trim() : ''; });
    return out;
  }
  function has(p){ return !!p && KEYS.some(function(k){ return typeof p[k] === 'string' && p[k].trim(); }); }
  // The first problem with it, or '' (`whole`: every piece written, as registering asks).
  function issue(p, whole){
    var n = normalize(p);
    for (var i = 0; i < PIECES.length; i++) {
      if (n[PIECES[i].key].length > MAX_CHARS) return PIECES[i].label.replace(/\?$/, '') + ' can be at most ' + MAX_CHARS + ' characters.';
      if (whole && !n[PIECES[i].key]) return 'Write the pitch\u2019s \u201c' + PIECES[i].label + '\u201d.';
    }
    return '';
  }
  // Both are Markdown (markdown.js). Where they're read as plain text (a list, Slack, an abstract, a venue), without its
  // marks: its words, its links' words, its lists' dashes, and $LaTeX$ as it is (found as markdown.js finds it).
  var MATH = /\$\$[^$]+?\$\$|(^|[^\\$\w])\$[^\s$](?:[^$]*?[^\s$\\])?\$(?![\d$])/g;
  function plain(s){
    var kept = [], keep = function(m){ kept.push(m); return '\u0000' + (kept.length - 1) + '\u0000'; };
    var t = String(s || '').replace(/`([^`]+)`/g, function(_, c){ return keep(c); }).replace(MATH, keep)
      .replace(/!\[[^\]]*\]\([^)\s]*\)/g, '').replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
      .replace(/^\s{0,3}(?:#{1,6}|>)\s+/gm, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1$2').replace(/~~([^~]+)~~/g, '$1');
    while (/\u0000\d+\u0000/.test(t)) t = t.replace(/\u0000(\d+)\u0000/g, function(_, i){ return kept[+i]; });
    return t.trim();
  }
  // The five joined, as an abstract (plain text, $LaTeX$ kept): each under its name.
  function text(p){
    var n = normalize(p);
    return PIECES.filter(function(x){ return n[x.key]; }).map(function(x){ return x.label + '\n' + plain(n[x.key]); }).join('\n\n');
  }
  // The same in Markdown (a proposal's conversation).
  function markdown(p){
    var n = normalize(p);
    return PIECES.filter(function(x){ return n[x.key]; }).map(function(x){ return '**' + x.label + '**\n\n' + n[x.key]; }).join('\n\n');
  }
  // One line for a list or Slack: its problem.
  function summary(p){ return plain(normalize(p).problem); }

  return { PIECES: PIECES, KEYS: KEYS, MAX_CHARS: MAX_CHARS, words: words, normalize: normalize, has: has, issue: issue, text: text, plain: plain, markdown: markdown, summary: summary, ONE_LINER_MAX: ONE_LINER_MAX, oneLiner: oneLiner };
});
