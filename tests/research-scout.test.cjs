const test = require('node:test');
const assert = require('node:assert');
const S = require('../functions/research-scout');
const { parseArxiv, parseOpenReview, merge, picked } = S._internal;

const ATOM = '<feed><entry><id>http://arxiv.org/abs/1806.07857v3</id><published>2018-06-20T00:00:00Z</published><title>RUDDER: Return\n Decomposition &amp; Delayed Rewards</title>' +
  '<summary>We propose RUDDER.</summary><author><name>A</name></author><author><name>B</name></author><author><name>C</name></author><author><name>D</name></author></entry></feed>';

test('arXiv: link without version, title and abstract unescaped, three authors and et al.', () => {
  const [p] = parseArxiv(ATOM);
  assert.deepStrictEqual(p, { url: 'https://arxiv.org/abs/1806.07857', title: 'RUDDER: Return Decomposition & Delayed Rewards', authors: 'A, B, C et al.', year: '2018', venue: 'arXiv', abstract: 'We propose RUDDER.' });
});

test('OpenReview: only papers accepted at NeurIPS, ICLR or ICML', () => {
  const note = (venue, forum) => ({ forum, content: { title: { value: 'T ' + forum }, venue: { value: venue }, authors: { value: ['X'] }, abstract: { value: 'A' } } });
  const got = parseOpenReview({ notes: [note('ICLR 2025 Poster', 'a'), note('ICLR 2027 Conference Withdrawn Submission', 'b'), note('NeurIPS 2024 oral', 'c'),
    note('ICML 2026 Workshop', 'd'), note('ACL ARR 2026 May Submission', 'e'), note('ICML 2025 Rejected', 'f')] });
  assert.deepStrictEqual(got.map((p) => [p.url, p.year]), [['https://openreview.net/forum?id=a', '2025'], ['https://openreview.net/forum?id=c', '2024'], ['https://openreview.net/forum?id=d', '2026']]);
});

test('merge: each paper once, by link or title, none already listed', () => {
  const a = { url: 'https://arxiv.org/abs/1', title: 'Learning Credit Assignment' }, b = { url: 'https://openreview.net/forum?id=x', title: 'learning credit-assignment' };
  const c = { url: 'https://arxiv.org/abs/2', title: 'Other' }, d = { url: 'https://arxiv.org/abs/3', title: 'Listed' };
  assert.deepStrictEqual(merge([[b], [a, c, d]], ['https://arxiv.org/abs/3']).map((r) => r.url), [b.url, c.url]);
});

test('picks: only papers the search returned, never invented, each once, at most six', () => {
  const results = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ url: 'u' + n, title: 't' + n }));
  const got = picked({ picks: [{ n: 2, why: 'w' }, { n: 99, why: 'made up' }, { n: 2, why: 'again' }, { n: 0 }, { n: 'x' }, { n: 1 }, { n: 3 }, { n: 4 }, { n: 5 }, { n: 6 }, { n: 7 }] }, results);
  assert.deepStrictEqual(got.map((p) => p.url), ['u2', 'u1', 'u3', 'u4', 'u5', 'u6']);
  assert.strictEqual(got[0].why, 'w');
  assert.deepStrictEqual(picked({ picks: [{ title: 'A paper Jude knows', url: 'https://arxiv.org/abs/9999' }] }, results), []);
});

test('scout: searches, then picks from what came back; no searches is an error', async () => {
  const answers = [{ queries: ['credit assignment', 'delayed reward'] }, { picks: [{ n: 1, why: 'The standard comparison.' }] }];
  const io = { complete: async () => ({ message: { content: JSON.stringify(answers.shift()) } }), said: (m) => m.content, jsonOf: JSON.parse,
    fetchText: async (url) => url.indexOf('arxiv') >= 0 ? ATOM : JSON.stringify({ notes: [] }) };
  const r = await S.scout('baselines', { title: 'P' }, [], io);
  assert.deepStrictEqual(r.searched, ['credit assignment', 'delayed reward']);
  assert.deepStrictEqual(r.suggestions.map((s) => [s.url, s.why]), [['https://arxiv.org/abs/1806.07857', 'The standard comparison.']]);
  await assert.rejects(S.scout('baselines', { title: 'P' }, [], Object.assign({}, io, { complete: async () => ({ message: { content: '{"queries":[]}' } }) })), /no searches/);
});
