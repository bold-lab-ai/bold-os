// Search ranking, shared by the site's search page (pages/search.js) and the agents'
// search tool (functions/api.js; firebase.json's predeploy copies this file there).
// Items are { title, where, text }. A query word matches a whole word, or the start of
// one when it has 3 letters or more ("agent" finds "agents", "rl" never finds "world"),
// accents and British/American spellings folded ("generalisation" = "generalization"),
// with a few lab abbreviations ("rl" = "reinforcement learning"). Filler words ("a",
// "the", "how") are left out unless that leaves nothing. Every word must match; if none
// does, the items matching most of them come back marked `partial`. Ranking, the whole
// before its words (#251): a title that is the query, then the phrase in the title, then
// the phrase anywhere, then every word close together, then the words anywhere; within
// each, where each word matched (title over section over text, rarer words counting more).
(function(root){
  var STOP = ['a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'be', 'how', 'do', 'does', 'i', 'my',
    'me', 'we', 'our', 'with', 'at', 'by', 'what', 'can', 'it', 'as', 'from', 'about', 'into', 'should', 'when', 'where', 'who'];
  // Each set: spellings of one thing, any of which finds the others.
  var SAME = [
    ['rl', 'reinforcement learning'], ['marl', 'multi agent reinforcement learning'], ['llm', 'large language model'],
    ['ml', 'machine learning'], ['ai', 'artificial intelligence'], ['nlp', 'natural language processing'],
    ['ued', 'unsupervised environment design'], ['cot', 'chain of thought'], ['phd', 'dphil'],
    ['bold os', 'boldos', 'bold.os'], ['os', 'operating system'], ['vacation', 'holiday'], ['hrl', 'hierarchical reinforcement learning'],
  ];
  var FIELDS = [['title', 6], ['where', 2], ['text', 1]];

  // Lower case, accents off, one character for one, so positions still point into the original.
  function foldChars(s){
    s = String(s || '');
    var out = '';
    for (var i = 0; i < s.length; i++){
      var c = s[i], f = c.normalize ? c.normalize('NFKD').replace(/[̀-ͯ]/g, '') : c;
      out += (f.length === 1 ? f : c).toLowerCase();
    }
    return out;
  }
  function stem(w){
    w = w.replace(/isation/g, 'ization').replace(/ise(d|s)?$/, 'ize$1').replace(/yse$/, 'yze').replace(/our$/, 'or');
    if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + 'y';
    if (w.length > 3 && /[^s]s$/.test(w)) return w.slice(0, -1);
    return w;
  }
  // The words of a text: { w (stemmed), r (raw folded), at, end } in the original's positions.
  function tokens(text){
    var f = foldChars(text), re = /[a-z0-9]+/g, m, out = [];
    while ((m = re.exec(f))) out.push({ w: stem(m[0]), r: m[0], at: m.index, end: m.index + m[0].length });
    return out;
  }
  function words(s){ return tokens(s).map(function(t){ return t.w; }); }

  // A query: each word with its alternatives (each a run of words), and the phrase.
  function prepare(query){
    var all = words(query), kept = all.filter(function(w){ return STOP.indexOf(w) === -1; });
    if (!kept.length) kept = all;
    var joined = ' ' + all.join(' ') + ' ', used = {};
    var terms = [];
    // A multi-word spelling in the query ("reinforcement learning") counts as one term.
    SAME.forEach(function(set){
      set.forEach(function(sp){
        var ws = words(sp);
        if (ws.length > 1 && joined.indexOf(' ' + ws.join(' ') + ' ') !== -1 && !ws.some(function(w){ return used[w]; })){
          ws.forEach(function(w){ used[w] = true; });
          terms.push({ alts: set.map(words) });
        }
      });
    });
    kept.forEach(function(w){
      if (used[w]) return;
      used[w] = true;
      var set = SAME.filter(function(s){ return s.some(function(sp){ var ws = words(sp); return ws.length === 1 && ws[0] === w; }); })[0];
      terms.push({ alts: set ? set.map(words) : [[w]] });
    });
    return { terms: terms, phrase: all.join(' '), raw: String(query || '').trim() };
  }

  // Bounded Damerau-Levenshtein distance (returns max + 1 when exceeded).
  function editDistance(a, b, max){
    var la = a.length, lb = b.length;
    if (Math.abs(la - lb) > max) return max + 1;
    if (a === b) return 0;
    var prev2 = null, prev = [], cur = [];
    for (var j = 0; j <= lb; j++) prev[j] = j;
    for (var i = 1; i <= la; i++){
      cur[0] = i;
      var rowMin = i;
      for (var k = 1; k <= lb; k++){
        var cost = a[i - 1] === b[k - 1] ? 0 : 1;
        var v = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + cost);
        if (prev2 && i > 1 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1]) {
          var trans = prev2[k - 2] + 1;
          if (trans < v) v = trans;
        }
        cur[k] = v;
        if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      prev2 = prev; prev = cur; cur = [];
    }
    return prev[lb];
  }

  function fuzzyWord(d, q){
    if (q.length < 4 || d.length < 4) return false;
    // Require matching start or first-two-letter transposition to avoid noisy false matches.
    if (d[0] !== q[0] && !(d[0] === q[1] && d[1] === q[0])) return false;
    var max = q.length >= 8 ? 2 : 1;
    return editDistance(d, q, max) <= max;
  }

  // Raw folded words (un-stemmed) alongside stemmed forms, for prefix indexing.
  function rawWords(text){
    var f = foldChars(text), re = /[a-z0-9]+/g, m, out = [];
    while ((m = re.exec(f))) out.push(m[0]);
    return out;
  }

  // Where the term matches in a list of words: { kind: 'exact'|'prefix'|'fuzzy', exact, at, len } or null.
  function find(toks, term, allowPrefix, allowFuzzy, minPref){
    var best = null, mp = minPref || 3;
    term.alts.forEach(function(run){
      for (var i = 0; i + run.length <= toks.length; i++){
        var ok = true, kind = 'exact';
        for (var j = 0; j < run.length && ok; j++){
          var tok = toks[i + j], d = tok.w, dr = tok.r || d, q = run[j];
          if (d === q || dr === q) continue;
          var canPref = (j === run.length - 1) && (q.length >= 3 || (allowPrefix && q.length >= mp));
          if (canPref && (d.indexOf(q) === 0 || dr.indexOf(q) === 0)) { if (kind === 'exact') kind = 'prefix'; continue; }
          if (allowFuzzy && run.length === 1 && (fuzzyWord(d, q) || (dr !== d && fuzzyWord(dr, q)))) { kind = 'fuzzy'; continue; }
          ok = false;
        }
        if (ok){
          var rankKind = kind === 'exact' ? 3 : kind === 'prefix' ? 2 : 1;
          if (!best || rankKind > best.rankKind) {
            best = { exact: kind === 'exact', kind: kind, rankKind: rankKind, at: i, len: run.length };
            if (rankKind === 3) return;
          }
        }
      }
    });
    return best;
  }
  function prepped(it){
    if (!it._sr) it._sr = { title: tokens(it.title), where: tokens(it.where), text: tokens(it.text) };
    return it._sr;
  }
  function count(toks, term){ var n = 0; term.alts.forEach(function(run){ toks.forEach(function(t){ if (t.w === run[0] || (run[0].length >= 3 && t.w.indexOf(run[0]) === 0)) n++; }); }); return n; }

  // items → [{ item, score, tier, partial }], best first; [] for an empty query.
  // opts (optional): { prefixLast: bool, minPrefix: 1|2, fuzzy: bool, useBoost: bool }.
  function rank(items, query, opts){
    opts = opts || {};
    var p = typeof query === 'string' ? prepare(query) : query;
    if (!p.terms.length) return [];
    var lastIdx = p.terms.length - 1;
    var minPref = opts.minPrefix || (opts.prefixLast ? 2 : 3);
    var hitsBy = items.map(function(it){
      var tk = prepped(it);
      return p.terms.map(function(term, ti){
        var allowP = !!(opts.prefixLast && ti === lastIdx);
        for (var f = 0; f < FIELDS.length; f++){
          var h = find(tk[FIELDS[f][0]], term, allowP, !!opts.fuzzy, allowP ? minPref : 3);
          if (h) return { field: f, exact: h.exact, kind: h.kind, at: h.at };
        }
        return null;
      });
    });
    // Rarer terms count more.
    var n = items.length, idf = p.terms.map(function(term, k){
      var df = hitsBy.filter(function(hs){ return hs[k]; }).length;
      return Math.log(1 + n / (1 + df));
    });
    var phrase = p.terms.length > 1 ? ' ' + p.phrase + ' ' : '';
    var joinW = function(toks){ return ' ' + toks.map(function(t){ return t.w; }).join(' ') + ' '; };
    // Each word within a few words of the others, in one field.
    function near(toks){
      var at = p.terms.map(function(term, ti){
        var out = [], allowP = !!(opts.prefixLast && ti === lastIdx), mp = allowP ? minPref : 3;
        term.alts.forEach(function(run){
          toks.forEach(function(t, i){
            if (t.w === run[0] || (run[0].length >= mp && t.w.indexOf(run[0]) === 0) || (opts.fuzzy && run.length === 1 && fuzzyWord(t.w, run[0]))) out.push(i);
          });
        });
        return out;
      });
      if (at.some(function(a){ return !a.length; })) return false;
      var span = 2 + 2 * p.terms.length;
      return at[0].some(function(i){ return at.every(function(a){ return a.some(function(j){ return Math.abs(j - i) <= span; }); }); });
    }
    // How whole the match is: 4 the title is the query, 3 the phrase in the title, 2 the phrase
    // anywhere, 1 every word close together, 0 the words anywhere.
    function tier(it){
      var tk = prepped(it), title = joinW(tk.title);
      if (title.trim() === p.phrase) return 4;
      if (!phrase) {
        // In autocomplete mode, a title starting with the query word gets a clean prefix tier.
        if (opts.prefixLast && tk.title.length && p.terms.length === 1) {
          var raw0 = p.terms[0].alts[0][0];
          if (tk.title[0].w.indexOf(raw0) === 0 || (tk.title[0].r || '').indexOf(raw0) === 0) return 3;
        }
        return 0;
      }
      if (title.indexOf(phrase) !== -1) return 3;
      if (opts.prefixLast && title.trim().indexOf(p.phrase) === 0) return 3;
      if (joinW(tk.where).indexOf(phrase) !== -1 || joinW(tk.text).indexOf(phrase) !== -1) return 2;
      return near(tk.title) || near(tk.where) || near(tk.text) ? 1 : 0;
    }
    function score(it, hs){
      var tk = prepped(it), s = 0;
      hs.forEach(function(h, k){
        if (!h) return;
        var tf = count(tk.text, p.terms[k]);
        var mult = h.kind === 'exact' ? 1 : h.kind === 'prefix' ? (h.field === 0 && h.at === 0 ? 0.85 : 0.7) : 0.4;
        s += idf[k] * (FIELDS[h.field][1] * mult + Math.min(1, tf / (tf + 1 + tk.text.length / 400)));
      });
      var title = ' ' + tk.title.map(function(t){ return t.w; }).join(' ') + ' ';
      if (title.trim() === p.phrase) s += 20;
      else if (phrase && title.indexOf(phrase) !== -1) s += 10;
      else if (opts.prefixLast && p.phrase && title.trim().indexOf(p.phrase) === 0) s += 8;
      else if (phrase && (' ' + tk.text.map(function(t){ return t.w; }).join(' ') + ' ').indexOf(phrase) !== -1) s += 4;
      if (opts.useBoost && typeof it.boost === 'number') s += (it.boost / 100) * 1.5;
      return s;
    }
    var best = function(a, b){ return b.tier - a.tier || b.score - a.score; };
    var full = [];
    hitsBy.forEach(function(hs, i){ if (hs.every(Boolean)) full.push({ item: items[i], score: score(items[i], hs), tier: tier(items[i]), partial: false }); });
    if (full.length || p.terms.length < 2) return full.sort(best);
    // Nothing has every word: those with the most of them (at least half).
    var most = Math.max.apply(null, hitsBy.map(function(hs){ return hs.filter(Boolean).length; }));
    if (most < Math.ceil(p.terms.length / 2)) return [];
    return hitsBy.map(function(hs, i){ return hs.filter(Boolean).length === most ? { item: items[i], score: score(items[i], hs), tier: 0, partial: true } : null; })
      .filter(Boolean).sort(best);
  }

  // The [at, end) spans of a text where a query term matches.
  function spans(text, query, opts){
    opts = opts || {};
    var p = typeof query === 'string' ? prepare(query) : query, toks = tokens(text), out = [];
    var lastIdx = p.terms.length - 1, minPref = opts.minPrefix || (opts.prefixLast ? 2 : 3);
    p.terms.forEach(function(term, ti){
      var allowP = !!(opts.prefixLast && ti === lastIdx), mp = allowP ? minPref : 3;
      term.alts.forEach(function(run){
        for (var i = 0; i + run.length <= toks.length; i++){
          var ok = true, prefLen = 0;
          for (var j = 0; j < run.length && ok; j++){
            var tok = toks[i + j], d = tok.w, dr = tok.r || d, q = run[j];
            if (d === q || dr === q) continue;
            if (j === run.length - 1 && q.length >= mp && (d.indexOf(q) === 0 || dr.indexOf(q) === 0)) { prefLen = q.length; continue; }
            if (opts.fuzzy && run.length === 1 && (fuzzyWord(d, q) || (dr !== d && fuzzyWord(dr, q)))) continue;
            ok = false;
          }
          if (ok) {
            var end = prefLen && run.length === 1 ? Math.min(toks[i].end, toks[i].at + prefLen) : toks[i + run.length - 1].end;
            out.push([toks[i].at, end]);
          }
        }
      });
    });
    return out.sort(function(a, b){ return a[0] - b[0]; }).filter(function(s, i, all){ return !i || s[0] >= all[i - 1][1]; });
  }
  // Text with its matches wrapped by mark(s); the rest through esc.
  function highlight(text, query, esc, mark, opts){
    text = String(text || '');
    var out = '', from = 0;
    spans(text, query, opts).forEach(function(s){ out += esc(text.slice(from, s[0])) + mark(esc(text.slice(s[0], s[1]))); from = s[1]; });
    return out + esc(text.slice(from));
  }
  // About `len` characters around the first match.
  function snippet(text, query, len){
    text = String(text || ''); len = len || 240;
    var s = spans(text, query)[0];
    if (!s) return text.length > len ? text.slice(0, len) + '…' : text;
    var from = Math.max(0, s[0] - Math.round(len / 3)), to = Math.min(text.length, from + len);
    if (from) { var sp = text.indexOf(' ', from); if (sp !== -1 && sp < s[0]) from = sp + 1; }
    return (from ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : '');
  }

  // Edge-ngram prefixes (lengths 2..10 + full word) for Firestore array-contains autocomplete index.
  // Indexes both raw folded words and stemmed forms plus lab synonym roots, capped at maxCount.
  function edgePrefixes(text, maxCount){
    var max = maxCount || 90, seen = {}, out = [];
    function addWord(w){
      if (!w || w.length < 2) return;
      var lim = Math.min(w.length, 10);
      for (var l = 2; l <= lim && out.length < max; l++){
        var pre = w.slice(0, l);
        if (!seen[pre]) { seen[pre] = true; out.push(pre); }
      }
      if (w.length > 10 && out.length < max && !seen[w]) { seen[w] = true; out.push(w); }
    }
    var raws = rawWords(text);
    for (var i = 0; i < raws.length && out.length < max; i++){
      var r = raws[i], st = stem(r);
      addWord(r);
      if (st !== r) addWord(st);
    }
    // Inject synonym roots when a synonym phrase/word appears in text.
    var joined = ' ' + raws.map(stem).join(' ') + ' ';
    SAME.forEach(function(set){
      var hit = set.some(function(sp){
        var ws = words(sp);
        return ws.length && joined.indexOf(' ' + ws.join(' ') + ' ') !== -1;
      });
      if (hit) set.forEach(function(sp){ rawWords(sp).forEach(function(w){ if (out.length < max) addWord(w); }); });
    });
    return out;
  }

  // Deduplicated stemmed terms for Firestore array-contains full-text index, capped at maxCount.
  function indexTerms(text, maxCount){
    var max = maxCount || 160, seen = {}, out = [];
    function add(w){ if (w && w.length >= 2 && !seen[w] && out.length < max) { seen[w] = true; out.push(w); } }
    var raws = rawWords(text), stems = raws.map(stem);
    for (var i = 0; i < stems.length && out.length < max; i++){
      var w = stems[i];
      if (STOP.indexOf(w) !== -1) continue;
      add(w);
    }
    if (!out.length) stems.forEach(add);
    var joined = ' ' + stems.join(' ') + ' ';
    SAME.forEach(function(set){
      var hit = set.some(function(sp){
        var ws = words(sp);
        return ws.length && joined.indexOf(' ' + ws.join(' ') + ' ') !== -1;
      });
      if (hit) set.forEach(function(sp){ words(sp).forEach(function(w){ if (STOP.indexOf(w) === -1) add(w); }); });
    });
    return out;
  }

  // Choose up to 2 selective lookup tokens for querying the inverted Firestore index.
  function queryAnchors(query){
    var raws = rawWords(query);
    if (!raws.length) return { prefixAnchors: [], termAnchors: [] };
    var kept = raws.filter(function(w){ return STOP.indexOf(stem(w)) === -1 && w.length >= 2; });
    if (!kept.length) kept = raws.filter(function(w){ return w.length >= 2; });
    // Longest words are usually the most selective in an inverted index.
    var byLen = kept.slice().sort(function(a, b){ return b.length - a.length; });
    var pref = [], term = [], seenP = {}, seenT = {};
    byLen.forEach(function(w){
      var pk = w.length > 10 ? w.slice(0, 10) : w;
      if (!seenP[pk] && pref.length < 2) { seenP[pk] = true; pref.push(pk); }
      var tk = stem(w);
      if (tk.length >= 2 && !seenT[tk] && term.length < 2) { seenT[tk] = true; term.push(tk); }
    });
    return { prefixAnchors: pref, termAnchors: term };
  }

  // Non-destructive inline ghost completion: if `inputText` is a direct folded prefix of
  // `candidateTitle`, returns { rest, full }; otherwise null.
  function inlineCompletion(inputText, candidateTitle){
    var raw = String(inputText || ''), cand = String(candidateTitle || '').trim();
    if (!raw || !cand || raw.length >= cand.length) return null;
    if (/^\s/.test(raw) || /\s{2,}$/.test(raw)) return null;
    var fRaw = foldChars(raw), fCand = foldChars(cand);
    if (fCand.indexOf(fRaw) !== 0) return null;
    var rest = cand.slice(raw.length);
    if (!rest) return null;
    return { rest: rest, full: cand };
  }

  var api = {
    prepare: prepare, rank: rank, spans: spans, highlight: highlight, snippet: snippet, tokens: tokens,
    editDistance: editDistance, edgePrefixes: edgePrefixes, indexTerms: indexTerms,
    queryAnchors: queryAnchors, inlineCompletion: inlineCompletion,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BoldSearchRank = api;
})(typeof window !== 'undefined' ? window : this);
