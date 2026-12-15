'use strict';
// Where each thing goes on Network › Graph (2026-12-15): what it's about (its vector, embeddings.js) brought down to two
// dimensions by t-SNE, so what's close on the map is close in meaning. Exact, and the same each time: it starts from where
// things were (so the map changes little from night to night), or from the vectors' two main directions. All pure.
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

// The vectors' two main directions, by power iteration → [[x, y]] for each.
function mainTwo(X){
  const n = X.length, size = X[0].length, dirs = [];
  for (let c = 0; c < 2; c++) {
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

// vecs: { key: vector }; was: { key: [x, y] } from last time → { key: [x, y] }, around 0, 1 from it on average.
const NEAR = 12, STEPS = 600;
function placesOf(vecs, was){
  const keys = Object.keys(vecs).sort(), n = keys.length, out = {};
  if (n < 3) { keys.forEach((k, i) => { out[k] = [i, 0]; }); return out; }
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
  const had = was || {}, known = keys.map((k) => Array.isArray(had[k])), warm = known.filter(Boolean).length > n * 0.6;
  let Y;
  if (warm) Y = keys.map((k, i) => {
    if (known[i]) return had[k].slice();
    let best = -1, most = -Infinity;
    for (let j = 0; j < n; j++) if (known[j]) { const s = dot(X[i], X[j]); if (s > most) { most = s; best = j; } }
    return [had[keys[best]][0] + 0.01 * Math.cos(i), had[keys[best]][1] + 0.01 * Math.sin(i)];
  });
  else Y = mainTwo(X);
  const spread = () => Math.sqrt(Y.reduce((s, y) => s + y[0] * y[0] + y[1] * y[1], 0) / n) || 1;
  const start = (warm ? Math.sqrt(n) * 0.9 : 0.01) / spread();
  const y = Float64Array.from({ length: 2 * n }, (_, i) => Y[i >> 1][i & 1] * start), v = new Float64Array(2 * n), gain = new Float64Array(2 * n).fill(1), Q = new Float64Array(n * n), rate = Math.max(n / 12, 30);
  for (let t = 0; t < STEPS; t++) {
    let sum = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const a = y[2 * i] - y[2 * j], b = y[2 * i + 1] - y[2 * j + 1], q = 1 / (1 + a * a + b * b); Q[i * n + j] = Q[j * n + i] = q; sum += 2 * q; }
    const pull = !warm && t < 150 ? 12 : 1, keep = !warm && t < 150 ? 0.5 : 0.8;
    for (let i = 0; i < n; i++) {
      let gx = 0, gy = 0;
      for (let j = 0; j < n; j++) if (j !== i) { const q = Q[i * n + j], f = (pull * P[i * n + j] - q / sum) * q; gx += f * (y[2 * i] - y[2 * j]); gy += f * (y[2 * i + 1] - y[2 * j + 1]); }
      [gx * 4, gy * 4].forEach((g, d) => { const k = 2 * i + d; gain[k] = Math.max(0.01, (g > 0) === (v[k] > 0) ? gain[k] * 0.8 : gain[k] + 0.2); v[k] = keep * v[k] - rate * gain[k] * g; });
    }
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { y[2 * i] += v[2 * i]; y[2 * i + 1] += v[2 * i + 1]; mx += y[2 * i] / n; my += y[2 * i + 1] / n; }
    for (let i = 0; i < n; i++) { y[2 * i] -= mx; y[2 * i + 1] -= my; }
  }
  let s = 0; for (let i = 0; i < 2 * n; i++) s += y[i] * y[i] / n;
  s = Math.sqrt(s) || 1;
  keys.forEach((k, i) => { out[k] = [Math.round(y[2 * i] / s * 1000) / 1000, Math.round(y[2 * i + 1] / s * 1000) / 1000]; });
  return out;
}

// Where people go: among what's nearest in meaning to what they made (3 to 1), took part in or used; never by what they
// only viewed. people: graphOf's [[email, thing, rel, …]] → { email: [x, y] }, of those it says anything of.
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
    let x = 0, y = 0, w = 0;
    near.forEach((q) => { const k = Math.exp(12 * (q[0] - near[0][0])); x += k * places[q[1]][0]; y += k * places[q[1]][1]; w += k; });
    out[e] = [Math.round(x / w * 1000) / 1000, Math.round(y / w * 1000) / 1000];
  });
  return out;
}
module.exports = { placesOf, peopleAt, apart, mainTwo };
