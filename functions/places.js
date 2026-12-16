'use strict';
// Where each thing goes on Network › Graph (2026-12-15): what it's about (its vector, embeddings.js) brought down to two
// dimensions, or three, by t-SNE, so what's close on the map is close in meaning. Exact, and the same each time: it starts from where
// things were (so the map changes little from night to night), or from the vectors' main directions. All pure.
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
function unit(v){ const n = Math.sqrt(dot(v, v)) || 1; return Float32Array.from(v, (x) => x / n); }

// { key: vector } → each without what they all share (they're all a lab's, which says nothing of which are alike), its length 1.
function apart(vecs){
  const keys = Object.keys(vecs), out = {};
  if (!keys.length) return out;
  const size = vecs[keys[0]].length, mean = new Float64Array(size);
  keys.forEach((k) => { for (let i = 0; i < size; i++) mean[i] += vecs[k][i] / keys.length; });
  keys.forEach((k) => { out[k] = unit(vecs[k].map((x, i) => x - mean[i])); });
  return out;
}

// The vectors' `dims` main directions, by power iteration → [[x, y, …]] for each.
function mainOf(X, dims){
  const n = X.length, size = X[0].length, dirs = [];
  for (let c = 0; c < dims; c++) {
    let d = unit(Float32Array.from({ length: size }, (_, i) => Math.sin((i + 1) * (c + 1) * 12.9898)));
    for (let t = 0; t < 40; t++) {
      const next = new Float32Array(size);
      for (let i = 0; i < n; i++) { const s = dot(X[i], d); for (let j = 0; j < size; j++) next[j] += s * X[i][j]; }
      dirs.forEach((o) => { const s = dot(next, o); for (let j = 0; j < size; j++) next[j] -= s * o[j]; });
      d = unit(next);
    }
    dirs.push(d);
  }
  return X.map((v) => dirs.map((d) => dot(v, d)));
}

// vecs: { key: vector }; was: { key: [x, y] } from last time; dims: 2, or 3 → { key: [x, y] or [x, y, z] }, around 0,
// about 1 from it.
const NEAR = 12, STEPS = 600;
function placesOf(vecs, was, dims){
  const D = dims || 2, each = (f) => Array.from({ length: D }, (_, d) => f(d));
  const keys = Object.keys(vecs).sort(), n = keys.length, out = {};
  if (n < 3) { keys.forEach((k, i) => { out[k] = each((d) => d ? 0 : i); }); return out; }
  const V = apart(vecs), X = keys.map((k) => V[k]), P = new Float64Array(n * n), near = Math.min(NEAR, (n - 1) / 3), goal = Math.log(near);
  // How likely each is to pick each other as a neighbour: as many as `near` in effect, whether where it is is dense or not.
  const far = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) far[j] = Math.max(0, 2 - 2 * dot(X[i], X[j]));
    let b = 1, lo = 0, hi = Infinity, sum = 1;
    const least = far.reduce((m, d, j) => j === i ? m : Math.min(m, d), Infinity);
    for (let t = 0; t < 60; t++) {
      sum = 0; let h = 0;
      for (let j = 0; j < n; j++) if (j !== i) { const p = Math.exp(-(far[j] - least) * b); sum += p; h += p * (far[j] - least); }
      h = Math.log(sum) + b * h / sum;
      if (Math.abs(h - goal) < 1e-4) break;
      if (h > goal) { lo = b; b = hi === Infinity ? b * 2 : (b + hi) / 2; } else { hi = b; b = (b + lo) / 2; }
    }
    for (let j = 0; j < n; j++) if (j !== i) { const p = Math.exp(-(far[j] - least) * b) / sum / (2 * n); P[i * n + j] += p; P[j * n + i] += p; }
  }
  // From last time's, where most were there; something new starts where what it's nearest to was.
  const had = was || {}, known = keys.map((k) => Array.isArray(had[k]) && had[k].length === D), warm = known.filter(Boolean).length > n * 0.6;
  let Y;
  if (warm) Y = keys.map((k, i) => {
    if (known[i]) return had[k].slice();
    let best = -1, most = -Infinity;
    for (let j = 0; j < n; j++) if (known[j]) { const s = dot(X[i], X[j]); if (s > most) { most = s; best = j; } }
    return each((d) => had[keys[best]][d] + 0.01 * Math.cos(i - d * Math.PI / 2));
  });
  else Y = mainOf(X, D);
  const spread = () => Math.sqrt(Y.reduce((s, y) => s + dot(y, y), 0) / n) || 1;
  const start = (warm ? Math.sqrt(n) * 0.9 : 0.01) / spread();
  const y = Float64Array.from({ length: D * n }, (_, k) => Y[Math.floor(k / D)][k % D] * start), v = new Float64Array(D * n), gain = new Float64Array(D * n).fill(1), Q = new Float64Array(n * n), rate = Math.max(n / 12, 30), g = new Float64Array(D);
  for (let t = 0; t < STEPS; t++) {
    let sum = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { let s = 1; for (let d = 0; d < D; d++) { const a = y[D * i + d] - y[D * j + d]; s += a * a; } Q[i * n + j] = Q[j * n + i] = 1 / s; sum += 2 / s; }
    const pull = !warm && t < 150 ? 12 : 1, keep = !warm && t < 150 ? 0.5 : 0.8;
    for (let i = 0; i < n; i++) {
      g.fill(0);
      for (let j = 0; j < n; j++) if (j !== i) { const q = Q[i * n + j], f = (pull * P[i * n + j] - q / sum) * q; for (let d = 0; d < D; d++) g[d] += f * (y[D * i + d] - y[D * j + d]); }
      for (let d = 0; d < D; d++) { const k = D * i + d, by = 4 * g[d]; gain[k] = Math.max(0.01, (by > 0) === (v[k] > 0) ? gain[k] * 0.8 : gain[k] + 0.2); v[k] = keep * v[k] - rate * gain[k] * by; }
    }
    for (let d = 0; d < D; d++) {
      let mid = 0;
      for (let i = 0; i < n; i++) { y[D * i + d] += v[D * i + d]; mid += y[D * i + d] / n; }
      for (let i = 0; i < n; i++) y[D * i + d] -= mid;
    }
  }
  const s = Math.sqrt(dot(y, y) / n) || 1;
  keys.forEach((k, i) => { out[k] = each((d) => Math.round(y[D * i + d] / s * 1000) / 1000); });
  return out;
}

// Where people go: among what's nearest in meaning to what they made (3 to 1), took part in or used; never by what they
// only viewed. people: graphOf's [[email, thing, rel, …]] → { email: a place like places' }, of those it says anything of.
const WEIGHT = { made: 3, did: 1, used: 1 }, AMONG = 5;
function peopleAt(vecs, places, people){
  const V = apart(vecs), things = Object.keys(V).filter((t) => places[t]), sums = {}, out = {};
  people.forEach((p) => {
    if (!WEIGHT[p[2]] || !V[p[1]] || !places[p[1]]) return;
    const s = sums[p[0]] = sums[p[0]] || new Float32Array(V[p[1]].length);
    for (let i = 0; i < s.length; i++) s[i] += V[p[1]][i] * WEIGHT[p[2]];
  });
  Object.keys(sums).forEach((e) => {
    const me = unit(sums[e]), near = things.map((t) => [dot(me, V[t]), t]).sort((a, b) => b[0] - a[0]).slice(0, AMONG);
    const k = near.map((q) => Math.exp(12 * (q[0] - near[0][0]))), w = k.reduce((s, x) => s + x, 0);
    out[e] = places[near[0][1]].map((_, d) => Math.round(near.reduce((s, q, i) => s + k[i] * places[q[1]][d], 0) / w * 1000) / 1000);
  });
  return out;
}
module.exports = { placesOf, peopleAt, apart };
