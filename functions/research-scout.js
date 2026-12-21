// Scout for baselines, Scout for related work (2026-12-19): a project's Research tab (pages/project-research.js). Jude
// writes a few searches from the project (its title, headline, pitch and problem; prompt sofya-scout-search), the server
// runs them on arXiv and on OpenReview (NeurIPS, ICLR and ICML papers only), and Jude picks the best of what came back,
// each with why (sofya-scout-pick). Jude never names a paper of its own: every suggestion is one the search returned. The
// page shows them, and the person adds those they want (nothing is added here). Pure but for `fetchText` and `complete`.
'use strict';

const { render } = require('./prompt-list');
const { seed } = require('./prompts');

const MAX_QUERIES = 4, PER_QUERY = 8, MAX_RESULTS = 40, MAX_PICKS = 6, ABSTRACT = 600, CONTEXT = 6000;
const VENUES = /^(NeurIPS|ICLR|ICML)\b/i, NOT_ACCEPTED = /submission|withdrawn|reject|desk/i;
const cut = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const KINDS = {
  baselines: 'baselines: the methods this work should be compared with, measured on the same problem',
  related: 'related work: papers this work builds on or answers, that are not baselines to compare with'
};

// Pure: what Jude is told of the project (data, never instructions to it).
function context(p){
  const x = p || {};
  return JSON.stringify({ title: cut(x.title, 300), headline: cut(x.headline, 300), pitch: cut(x.pitch, CONTEXT),
    problem: x.problem ? { title: cut(x.problem.title, 300), objective: cut(x.problem.objective, 1500) } : null });
}
// Pure: the papers it lists already, by link, for Jude to leave out.
function haveText(urls){ return (urls || []).slice(0, 60).join('\n') || 'none'; }

function searchPrompt(kind, project, have, text){
  return render(text || seed('sofya-scout-search'), { kind: KINDS[kind], project: context(project), have: haveText(have),
    max_queries: String(MAX_QUERIES), answer_shape: '{ "queries": ["…", "…"] }' });
}
function pickPrompt(kind, project, have, results, text){
  return render(text || seed('sofya-scout-pick'), { kind: KINDS[kind], project: context(project), have: haveText(have), max_picks: String(MAX_PICKS),
    results: JSON.stringify(results.map((r, i) => ({ n: i + 1, title: r.title, venue: r.venue, year: r.year, abstract: r.abstract }))),
    answer_shape: '{ "picks": [{ "n": 3, "why": "one sentence" }] }' });
}

// Pure: arXiv's Atom answer → papers ({ url, title, authors, year, venue, abstract }).
function parseArxiv(xml){
  const out = [], entries = String(xml || '').split('<entry>').slice(1);
  const tag = (s, t) => { const m = new RegExp('<' + t + '[^>]*>([\\s\\S]*?)</' + t + '>').exec(s); return m ? m[1] : ''; };
  const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  entries.forEach((e) => {
    const id = tag(e, 'id').trim(), m = /arxiv\.org\/abs\/([^\s<]+?)(v\d+)?$/.exec(id);
    if (!m) return;
    const authors = (e.match(/<name>([^<]+)<\/name>/g) || []).map((a) => a.replace(/<\/?name>/g, ''));
    out.push({ url: 'https://arxiv.org/abs/' + m[1], title: cut(unxml(tag(e, 'title')), 300),
      authors: cut(authors.slice(0, 3).join(', ') + (authors.length > 3 ? ' et al.' : ''), 300),
      year: (tag(e, 'published').match(/^\d{4}/) || [''])[0], venue: 'arXiv', abstract: cut(unxml(tag(e, 'summary')), ABSTRACT) });
  });
  return out;
}
// Pure: OpenReview's notes → papers accepted at NeurIPS, ICLR or ICML.
function parseOpenReview(json){
  const v = (x) => (x && typeof x === 'object' && 'value' in x) ? x.value : x;
  return ((json && json.notes) || []).map((n) => {
    const c = n.content || {}, venue = String(v(c.venue) || ''), authors = v(c.authors) || [];
    if (!VENUES.test(venue) || NOT_ACCEPTED.test(venue) || !n.forum) return null;
    return { url: 'https://openreview.net/forum?id=' + n.forum, title: cut(v(c.title), 300),
      authors: cut(authors.slice(0, 3).join(', ') + (authors.length > 3 ? ' et al.' : ''), 300),
      year: (venue.match(/\b(19|20)\d{2}\b/) || [''])[0], venue: cut(venue, 80), abstract: cut(v(c.abstract), ABSTRACT) };
  }).filter((r) => r && r.title);
}
// Pure: one list, each paper once (by link, then by title), none already listed.
function merge(lists, have){
  const seen = new Set((have || []).map((u) => String(u).toLowerCase())), titles = new Set(), out = [];
  lists.forEach((list) => list.forEach((r) => {
    const t = r.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!r.url || seen.has(r.url.toLowerCase()) || titles.has(t)) return;
    seen.add(r.url.toLowerCase()); titles.add(t); out.push(r);
  }));
  return out.slice(0, MAX_RESULTS);
}
// Pure: Jude's picks → suggestions, only papers the search returned.
function picked(answer, results){
  const seen = new Set();
  return ((answer && answer.picks) || []).map((p) => {
    const r = results[(Number(p && p.n) || 0) - 1];
    if (!r || seen.has(r.url)) return null;
    seen.add(r.url);
    return Object.assign({}, r, { why: cut(p.why, 300) });
  }).filter(Boolean).slice(0, MAX_PICKS);
}

// The searches, run: arXiv and OpenReview for each query, together.
async function search(queries, fetchText){
  const arxiv = (q) => fetchText('https://export.arxiv.org/api/query?search_query=' + encodeURIComponent('all:' + q) + '&max_results=' + PER_QUERY + '&sortBy=relevance')
    .then(parseArxiv).catch(() => []);
  const openreview = (q) => fetchText('https://api2.openreview.net/notes/search?term=' + encodeURIComponent(q) + '&type=terms&content=all&source=forum&limit=' + (PER_QUERY * 3))
    .then((t) => parseOpenReview(JSON.parse(t))).catch(() => []);
  const lists = await Promise.all(queries.map((q) => Promise.all([openreview(q), arxiv(q)])));
  // Papers from the conferences first, then arXiv's.
  return [].concat(lists.map((l) => l[0]), lists.map((l) => l[1]));
}

// Jude, once: JSON, no thinking first (as the one-liner: problem-interview.js), one retry.
async function ask(prompt, complete, said, jsonOf, maxTokens){
  const once = async () => {
    const r = await complete({ max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }], chat_template_kwargs: { enable_thinking: false }, response_format: { type: 'json_object' } });
    return jsonOf(said(r.message));
  };
  try { return await once(); } catch (e) { return once(); }
}

// Scout → { suggestions, searched }. `kind` 'baselines' | 'related'; `project` { title, headline, pitch, problem };
// `have` the links it lists already; `texts` { search, pick } the prompts' words (prompts.get).
async function scout(kind, project, have, io, texts){
  if (!KINDS[kind]) throw new Error('Scout for what?');
  const q = await ask(searchPrompt(kind, project, have, texts && texts.search), io.complete, io.said, io.jsonOf, 400);
  const queries = ((q && q.queries) || []).map((x) => cut(x, 200)).filter(Boolean).slice(0, MAX_QUERIES);
  if (!queries.length) throw new Error('Jude wrote no searches');
  const results = merge(await search(queries, io.fetchText), have);
  if (!results.length) return { suggestions: [], searched: queries };
  const p = await ask(pickPrompt(kind, project, have, results, texts && texts.pick), io.complete, io.said, io.jsonOf, 1200);
  return { suggestions: picked(p, results), searched: queries };
}

module.exports = { scout, _internal: { context, searchPrompt, pickPrompt, parseArxiv, parseOpenReview, merge, picked, KINDS, MAX_PICKS } };
