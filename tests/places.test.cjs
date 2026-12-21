// Where things go on Network › Graph (functions/places.js): what's close in meaning is close on the map.
const test = require('node:test');
const assert = require('node:assert/strict');
const { placesOf, peopleAt } = require('../functions/places.js');

// Three topics of 12, in 20 dimensions.
const vecs = {}, rnd = (() => { let s = 7; return () => (s = s * 16807 % 2147483647) / 2147483647 - 0.5; })();
for (let t = 0; t < 3; t++) for (let i = 0; i < 12; i++) vecs['t' + t + ':' + i] = Float32Array.from({ length: 20 }, (_, d) => 1 + (d === t ? 3 : 0) + rnd());
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), topic = (k) => k.split(':')[0];
const near = (at, p, not) => Object.keys(vecs).filter((k) => k !== not && at[k]).sort((a, b) => gap(p, at[a]) - gap(p, at[b]));

test('each topic ends up together, the same every time', () => {
  const at = placesOf(vecs);
  for (const k of Object.keys(vecs)) assert.ok(near(at, at[k], k).slice(0, 8).every((o) => topic(o) === topic(k)), k);
  assert.deepEqual(placesOf(vecs), at);
});
test('the same in three dimensions, people too', () => {
  const at = placesOf(vecs, { dims: 3 }), gap3 = (a, b) => Math.hypot(...a.map((x, d) => x - b[d]));
  for (const k of Object.keys(vecs)) assert.ok(at[k].length === 3 && Object.keys(vecs).filter((o) => o !== k).sort((a, b) => gap3(at[a], at[k]) - gap3(at[b], at[k])).slice(0, 8).every((o) => topic(o) === topic(k)), k);
  assert.equal(peopleAt(vecs, [at, placesOf(vecs)], [['a', 't0:1', 'made']]).map((m) => m.a.length).join(), '3,2');
  assert.equal(placesOf(vecs, { was: placesOf(vecs), dims: 3 })['t0:1'].length, 3, 'from 2D places it starts afresh');
});
test('another perplexity is another map, its flattest side to the front and the same way round', () => {
  const a = placesOf(vecs, { dims: 3, perplexity: 5 }), b = placesOf(vecs, { dims: 3, perplexity: 11, like: a }), keys = Object.keys(vecs);
  const wide = (m, d) => keys.reduce((s, k) => s + m[k][d] ** 2, 0);
  assert.notDeepEqual(a, b);
  for (const m of [a, b]) assert.ok(wide(m, 0) >= wide(m, 1) && wide(m, 1) >= wide(m, 2));
  for (const d of [0, 1, 2]) assert.ok(keys.reduce((s, k) => s + a[k][d] * b[k][d], 0) >= 0);
});
test('something new joins its own, and the rest stays about where it was', () => {
  const some = Object.assign({}, vecs); delete some['t1:5'];
  const was = placesOf(some), now = placesOf(vecs, { was });
  assert.ok(near(now, now['t1:5'], 't1:5').slice(0, 5).every((o) => topic(o) === 't1'));
  for (const t of ['t0', 't1', 't2']) assert.ok(gap(was[t + ':1'], now[t + ':1']) < 0.6, t);
});
test('people go among what they made, not what they viewed; too few things are no trouble', () => {
  const at = placesOf(vecs), [who] = peopleAt(vecs, [at], [['a', 't0:1', 'made'], ['a', 't0:2', 'did'], ['a', 't2:1', 'viewed'], ['b', 't2:1', 'viewed'], ['c', 'gone', 'made']]);
  assert.deepEqual(Object.keys(who), ['a']);
  assert.equal(topic(near(at, who.a)[0]), 't0');
  assert.deepEqual([placesOf({}), Object.keys(placesOf({ x: [1, 2], y: [2, 1] }))], [{}, ['x', 'y']]);
  assert.deepEqual(peopleAt({}, [{}], []), [{}]);
});
