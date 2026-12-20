// Network › Graph: the people in BOLD and what's on BOLD.OS (projects, problems, conversations, guides, skills, events, servers),
// joined by who made, took part in, used or viewed what, as a map to pan and zoom. Where each is says what
// it's about: what's close in meaning is close on the map, whoever it's joined to (functions/places.js); what has no place yet goes
// beside what it's joined to. From contentGraph (functions/balance.js) and, between two people, the
// interactions (connections.js). Choosing a person or a thing goes there and lists all it's joined to beside the map, each a
// click away. It's in 3D (opts.map) and turns with a drag; 2D is the same
// from the front, flat. Drawn on a canvas (thousands of lines); the list, Find and the arrow keys do the same without it.
(function(root){
  'use strict';
  // The kinds of thing (papers are projects', verifiers problems', talks events' and so on): [key, label, the types in it].
  var KINDS = [
    ['project', 'Projects', ['project']], ['problem', 'Problems', ['problem', 'benchmark']], ['conversation', 'Conversations', ['conversation', 'topic']],
    ['event', 'Events', ['series', 'event', 'session', 'talk']], ['guide', 'Guides', ['handbook', 'guide', 'change']], ['skill', 'Skills', ['skill', 'tool']],
    ['listed', 'Servers', ['gpu', 'experiment', 'desk-card']]
  ];
  var ONE = { project: 'Project', problem: 'Problem', benchmark: 'Verifier', conversation: 'Conversation', topic: 'Topic', series: 'Event series', event: 'Event', session: 'Session', talk: 'Talk',
    handbook: 'BOLDiquette', guide: 'Guide', change: 'Proposed change', skill: 'Agent skill', tool: 'Agent tool', gpu: 'GPU server', clusters: 'Cluster', experiment: 'Experiment', 'desk-card': 'Service desk' };
  var KIND_OF = {};
  KINDS.forEach(function(k){ k[2].forEach(function(t){ KIND_OF[t] = k[0]; }); });
  function kindOf(type){ return KIND_OF[type] || 'listed'; }
  // Each mark, as on the page's other views: an outline, its colour faintly inside. A person is a ring in their group's colour
  // (Who is BOLD); a thing, an icon in ink: [its outline, what's drawn in it once it's big enough], about 1 from its middle.
  var ICONS = {
    person: ['M1 0A1 1 0 1 1 -1 0A1 1 0 1 1 1 0Z', ''],
    project: ['M-1.05 .78V-.78H-.34L-.08 -.46H1.05V.78Z', 'M-1.05 -.12H1.05'],
    problem: ['M-.55 -.97H.55L1.12 0L.55 .97H-.55L-1.12 0Z', 'M-.3 -.26A.3 .3 0 1 1 .1 .03Q0 .09 0 .24M0 .52V.55'],
    conversation: ['M-.8 -.88H.8Q1.08 -.88 1.08 -.6V.27Q1.08 .55 .8 .55H-.12L-.58 1.02V.55H-.8Q-1.08 .55 -1.08 .27V-.6Q-1.08 -.88 -.8 -.88Z', 'M-.6 -.38H.6M-.6 .04H.2'],
    event: ['M-.95 -.75H.95V.95H-.95Z', 'M-.95 -.25H.95M-.45 -1.05V-.52M.45 -1.05V-.52'],
    guide: ['M0 -.6Q-.5 -.92 -1.12 -.78V.72Q-.5 .58 0 .9Q.5 .58 1.12 .72V-.78Q.5 -.92 0 -.6Z', 'M0 -.6V.9'],
    skill: ['M0 -1.2Q.17 -.17 1.2 0Q.17 .17 0 1.2Q-.17 .17 -1.2 0Q-.17 -.17 0 -1.2Z', ''],
    listed: ['M-1 -.9H1V.9H-1Z', 'M-1 0H1M-.62 -.45H-.56M-.62 .45H-.56M-.1 -.45H.6M-.1 .45H.6']
  };
  // A group's colour (bold.css .pp-), as the variable it is.
  var COLOUR = { 'pp-exec': '--link', 'pp-internal': '--green', 'pp-associate': '--plum', 'pp-staff': '--brown' };
  // The lines: [key, label, dash]. Strongest first: what a line between two shows, when it's more than one.
  var LINES = [['made', 'Made', []], ['did', 'Took part', [5, 3.5]], ['used', 'Used', [1.6, 3.4]], ['viewed', 'Viewed', [0.8, 5]], ['people', 'Between people', []]];
  var RANK = { made: 0, did: 1, used: 2, people: 3, related: 4, viewed: 5 }, DASH = { related: [] };
  LINES.forEach(function(l){ DASH[l[0]] = l[2]; });
  // What each way says of somebody, next to a name.
  var HOW = { project: 'an author', member: 'on its team', problem: 'added it', skill: 'added it', guide: 'added it', event: 'added it', listed: 'added it', offer: 'offered it', change: 'proposed it', talk: 'gave or led it', conversation: 'started it' };
  var DID = { review: 'reviewed it', reply: 'replied', comment: 'commented', card: 'finished a card', change: 'changed it', talk: 'presented it' };
  // Between two people, what happened on a thing is that thing's, but for these.
  var DIRECT = { tagged: 1, supervises: 1, meeting: 1, introduced: 1, letter: 1, contact: 1, invited: 1, approved: 1, moved: 1 };

  var CROWD = 12;

  function seed(s){ var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 100000) / 100000; }

  // Pure: what to draw. content: contentGraph's answer (or null); interactions: loadAll's; opts: { kinds, lines (on or off), person(email):
  // whether to show them, from: the earliest time, map: where each is in 3D, if that's known }. → { deep, nodes: [{ id, kind, type, title, href, n }], edges: [{ a, b, rel, items }], byId, near }.
  // Only what's joined to something is there.
  function build(content, interactions, opts){
    var byId = {}, edges = {}, near = {}, alone = !!content && !KINDS.some(function(k){ return opts.kinds[k[0]]; });
    var things = (content && content.things) || {}, kindOn = function(t){ return !!things[t] && !!opts.kinds[kindOf(t.split(':')[0])]; };
    var node = function(id, thing){
      if (byId[id]) return byId[id];
      var t = thing && thing.split(':')[0];
      return byId[id] = thing ? { id: id, thing: true, kind: kindOf(t), type: t, title: things[thing][0], href: things[thing][1], n: 0 } : { id: id, kind: 'person', n: 0 };
    };
    var edge = function(a, b, rel, item){
      if (a === b) return;
      var k = a < b ? a + ' ' + b : b + ' ' + a, e = edges[k] || (edges[k] = { a: a, b: b, rel: rel, items: [] });
      if (RANK[rel] < RANK[e.rel]) e.rel = rel;
      e.items.push(Object.assign({ rel: rel }, item));
    };
    ((content && content.people) || []).forEach(function(p){   // [email, thing, rel, how, at, n]
      if (!opts.lines[p[2]] || !kindOn(p[1]) || !opts.person(p[0]) || (opts.from && p[4] < opts.from)) return;
      node(p[0]); node('thing:' + p[1], p[1]); edge(p[0], 'thing:' + p[1], p[2], { how: p[3], at: p[4], n: p[5] });
    });
    // With only people on show, what they did together on a thing joins them, unless it's a crowd's: everyone on a project of
    // forty joined to everyone else says nothing.
    var on = {};
    if (alone) interactions.forEach(function(x){ if (x.thing) { var o = on[x.thing] = on[x.thing] || {}; o[x.from] = o[x.to] = 1; } });
    var crowd = function(t){ return !!on[t] && Object.keys(on[t]).length > CROWD; };
    if (opts.lines.people) interactions.forEach(function(x){
      if (!x.from || !x.to || x.from === x.to || !(DIRECT[x.kind] || (alone && !crowd(x.thing))) || !opts.person(x.from) || !opts.person(x.to) || (opts.from && x.at < opts.from)) return;
      node(x.from); node(x.to); edge(x.from, x.to, 'people', { at: x.at, n: 1, x: x });
    });
    // Two things joined: both there already, or one that is and what it's about.
    ((content && content.links) || []).forEach(function(l){
      var a = 'thing:' + l[0], b = 'thing:' + l[1];
      if (!kindOn(l[0]) || !kindOn(l[1]) || (opts.from && !(byId[a] && byId[b]))) return;
      node(a, l[0]); node(b, l[1]); edge(a, b, 'related', { how: l[2], at: 0, n: 1 });
    });
    var list = Object.keys(edges).map(function(k){ return edges[k]; });
    list.forEach(function(e){ (near[e.a] = near[e.a] || []).push(e); (near[e.b] = near[e.b] || []).push(e); byId[e.a].n++; byId[e.b].n++; });
    var at = opts.map || (content && content.at) || {};
    Object.keys(byId).forEach(function(id){ var p = at[byId[id].thing ? id.slice(6) : id]; if (p) byId[id].at = p; });
    return { deep: !!opts.map, nodes: Object.keys(byId).map(function(id){ return byId[id]; }), edges: list, byId: byId, near: near };
  }

  // Whatever has a place (at) stays there, but for the little it takes not to be on top of another. The rest is a force layout:
  // everything pushes apart, lines pull together, and all of it is held gently to the middle. was: where things were
  // before (a filter moves as little as it can). → { step(), done() }: step moves everything once.
  function layout(g, was, aspect){
    var n = g.nodes.length, x = new Float64Array(n), y = new Float64Array(n), vx = new Float64Array(n), vy = new Float64Array(n), at = {}, kept = 0;
    var set = g.nodes.filter(function(v){ return v.at; }).length, wide = 24 * Math.sqrt(set), home = g.nodes.map(function(v){ return v.at ? [v.at[0] * wide, v.at[1] * wide] : null; });
    if (set) { was = Object.assign({}, was); g.nodes.forEach(function(v, i){ if (home[i]) was[v.id] = home[i]; }); }
    g.nodes.forEach(function(v, i){
      at[v.id] = i; var p = was[v.id];
      if (p) { x[i] = p[0]; y[i] = p[1]; kept++; } else { var a = seed(v.id) * 6.2832, r = 30 + 16 * Math.sqrt(i); x[i] = NaN; y[i] = a; vx[i] = r; }
    });
    // Something new starts beside what it's joined to, else in a spiral.
    g.nodes.forEach(function(v, i){
      if (x[i] === x[i]) return;
      var by = (g.near[v.id] || []).map(function(e){ return was[e.a === v.id ? e.b : e.a]; }).filter(Boolean)[0], a = y[i], r = vx[i];
      x[i] = by ? by[0] + Math.cos(a) * 30 : Math.cos(a) * r; y[i] = by ? by[1] + Math.sin(a) * 30 : Math.sin(a) * r; vx[i] = 0;
    });
    var E = g.edges.map(function(e){
      var a = at[e.a], b = at[e.b], na = g.byId[e.a].n, nb = g.byId[e.b].n;
      return [a, b, (e.rel === 'viewed' ? 0.15 : 1) / Math.min(na, nb), 34 + 5 * Math.sqrt(Math.min(na, nb)), na / (na + nb)];
    });
    var size = g.nodes.map(function(v){ return radius(v) + 5; }), push = g.nodes.map(function(v){ return 90 + 22 * Math.sqrt(v.n); });
    var alpha = kept > n * 0.6 ? 0.35 : 1, FAR = 420 * 420, gx = 0.035, gy = 0.035 * Math.min(2, Math.max(0.6, aspect || 1.4));
    var out = function(){ g.nodes.forEach(function(v, i){ v.x = x[i]; v.y = y[i]; }); };
    out();
    return {
      done: function(){ return alpha < 0.012 || !n; },
      step: function(){
        var i, j, dx, dy, d2, f, l;
        for (i = 0; i < E.length; i++) {
          var e = E[i], a = e[0], b = e[1];
          dx = x[b] + vx[b] - x[a] - vx[a] || 0.01; dy = y[b] + vy[b] - y[a] - vy[a] || 0.01;
          l = Math.sqrt(dx * dx + dy * dy); f = (l - e[3]) / l * alpha * e[2];
          var ha = home[a], hb = home[b], wb = hb ? 0 : ha ? 1 : e[4], wa = ha ? 0 : hb ? 1 : 1 - e[4];
          vx[b] -= dx * f * wb; vy[b] -= dy * f * wb; vx[a] += dx * f * wa; vy[a] += dy * f * wa;
        }
        for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
          dx = x[j] - x[i]; dy = y[j] - y[i]; d2 = dx * dx + dy * dy;
          if (d2 > FAR) continue;
          if (d2 < 1) { dx = seed(g.nodes[i].id) - 0.5; dy = seed(g.nodes[j].id) - 0.5; d2 = 1; }
          var room = size[i] + size[j];
          if (home[i] || home[j]) {
            // Only as far apart as they need to be.
            if (d2 < room * room) { l = Math.sqrt(d2); f = (room - l) / l * 0.3; vx[i] -= dx * f; vy[i] -= dy * f; vx[j] += dx * f; vy[j] += dy * f; }
            continue;
          }
          f = alpha / d2;
          if (d2 < room * room) f += (room - Math.sqrt(d2)) / Math.sqrt(d2) * 0.012;   // never on top of each other
          vx[i] -= dx * f * push[j]; vy[i] -= dy * f * push[j]; vx[j] += dx * f * push[i]; vy[j] += dy * f * push[i];
        }
        for (i = 0; i < n; i++) {
          if (home[i]) { vx[i] = (vx[i] + (home[i][0] - x[i]) * 0.04) * 0.6; vy[i] = (vy[i] + (home[i][1] - y[i]) * 0.04) * 0.6; x[i] += vx[i]; y[i] += vy[i]; continue; }
          vx[i] = (vx[i] - x[i] * gx * alpha) * 0.6; vy[i] = (vy[i] - y[i] * gy * alpha) * 0.6;
          x[i] += vx[i]; y[i] += vy[i];
        }
        alpha += -alpha * 0.02;
        out();
      }
    };
  }
  // In 3D: what has a place is there, the rest beside what it's joined to; then what's on top of another moves off it. At once.
  function layout3(g){
    var wide = 17 * Math.sqrt(g.nodes.length), i, j, t;
    g.nodes.forEach(function(v){ v.p = v.at ? v.at.map(function(c){ return c * wide; }) : null; });
    for (t = 0; t < 3; t++) g.nodes.forEach(function(v){
      if (v.p) return;
      var by = (g.near[v.id] || []).map(function(e){ return g.byId[e.a === v.id ? e.b : e.a].p; }).filter(Boolean), a = seed(v.id) * 6.2832, b = seed('b' + v.id) * 2 - 1, r = by.length ? 24 : wide, s = Math.sqrt(1 - b * b);
      if (by.length || t === 2) v.p = [Math.cos(a) * s, Math.sin(a) * s, b].map(function(c, d){ return c * r + by.reduce(function(m, p){ return m + p[d] / by.length; }, 0); });
    });
    for (t = 0; t < 25; t++) for (i = 0; i < g.nodes.length; i++) for (j = i + 1; j < g.nodes.length; j++) {
      var p = g.nodes[i].p, q = g.nodes[j].p, d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], l = Math.hypot(d[0], d[1], d[2]), room = radius(g.nodes[i]) + radius(g.nodes[j]) + 6;
      if (l >= room) continue;
      if (l < 0.5) { d = [seed(g.nodes[i].id) - 0.5, seed(g.nodes[j].id) - 0.5, 0.3]; l = Math.hypot(d[0], d[1], d[2]); }
      for (var c = 0; c < 3; c++) { var by2 = d[c] / l * (room - l) * 0.35; p[c] -= by2; q[c] += by2; }
    }
    g.far = 3.4 * Math.max(wide, 1);
    // The floor: below everything, as wide as it all is.
    g.wide = 0; g.floor = 0;
    g.nodes.forEach(function(v){ g.wide = Math.max(g.wide, Math.abs(v.p[0]), Math.abs(v.p[2])); g.floor = Math.max(g.floor, v.p[1]); });
    g.wide = Math.min(g.wide + 20, g.far * 0.55); g.floor += 30;
    // Its dots, [x, z (of how wide it is), how near the middle (1) or the edge (0)], in a round.
    var N = 14; g.dots = [];
    for (i = -N; i <= N; i++) for (j = -N; j <= N; j++) { var off = Math.hypot(i, j) / N; if (off < 1) g.dots.push([i / N, j / N, 1 - off]); }
  }
  // Where each is on the page, in 3D turned by `turn` ({ y: about the vertical, x: the horizontal, flat: 0, or 1 for no
  // depth }): x, y, and size, 1 in the middle.
  function project(g, turn){
    var at = seenFrom(g, turn);
    g.nodes.forEach(function(v){ var q = at(v.p); v.x = q[0]; v.y = q[1]; v.size = q[2]; v.z = q[3]; });
  }
  // `turn` after a drag of so many pixels: what's in front goes with the hand.
  function turned(turn, px, py){ return { flat: 0, y: turn.y - px * 0.006, x: Math.max(-1.5, Math.min(1.5, turn.x + py * 0.006)) }; }
  function seenFrom(g, turn){
    var cy = Math.cos(turn.y), sy = Math.sin(turn.y), cx = Math.cos(turn.x), sx = Math.sin(turn.x);
    return function(p){
      var x = p[0] * cy + p[2] * sy, w = p[2] * cy - p[0] * sy, y = p[1] * cx - w * sx, z = p[1] * sx + w * cx, size = 1 + (g.far / Math.max(g.far * 0.2, g.far + z) - 1) * (1 - (turn.flat || 0));
      return [x * size, y * size, size, z];
    };
  }

  // How big a mark is: more joined, bigger.
  function radius(v){ return (v.kind === 'person' ? 3.6 : 3.2) + Math.min(8, Math.sqrt(v.n) * 0.9); }

  // cls: a person's group (.pp-), its colour.
  function icon(kind, cls){ return '<svg class="cx-icon ng-icon ' + (cls || (kind === 'person' ? '' : 'is-thing')) + '" viewBox="-1.4 -1.4 2.8 2.8" aria-hidden="true"><path class="ng-out" d="' + ICONS[kind][0] + '"></path>' + (ICONS[kind][1] ? '<path d="' + ICONS[kind][1] + '"></path>' : '') + '</svg>'; }
  function lineIcon(rel){ return '<svg class="ng-line" viewBox="0 0 22 6" aria-hidden="true"><path d="M1 3H21" stroke-dasharray="' + (DASH[rel] || []).join(' ') + '"></path></svg>'; }

  // The map and its list in `host`. opts: { nameOf(id), hrefOf(id), says(interaction): a sentence as HTML, whoOf(email): their group in words, classOf(email): its class, onChoose(id),
  // places: where things were last time, { id: [x, y] }, and onSettled(places): where they've come to rest }.
  function mount(host, opts){
    var esc = BOLD.escapeHtml;
    host.innerHTML = '<div class="ng-shell"><div class="ng-map"><canvas tabindex="0" role="application" aria-label="People and things on BOLD.OS, and what joins them. Arrow keys move, plus and minus zoom, 0 shows it all. The list beside it says what each is joined to."></canvas>' +
      '<div class="ng-tools" role="group" aria-label="Map"><button type="button" data-ng="out" aria-label="Zoom out" title="Zoom out">−</button><button type="button" data-ng="in" aria-label="Zoom in" title="Zoom in">+</button>' +
      '<button type="button" data-ng="dims"></button><button type="button" data-ng="fit" title="Show it all">Fit</button><button type="button" data-ng="full">Full screen</button></div></div><aside class="ng-side" aria-label="What it’s joined to" aria-live="polite"></aside></div>';
    var shell = host.firstChild, map = shell.firstChild, canvas = map.firstChild, side = shell.lastChild, ctx = canvas.getContext('2d');
    var g = null, sim = null, places = opts.places || {}, cam = { x: 0, y: 0, k: 1 }, W = 0, H = 0, turn = { x: 0, y: 0, flat: 0 }, swing = null, glide = null, is2 = false, hot = '', chosen = '', trail = [], touched = false, frame = 0, move = null, ink = null, all = {}, shapes = {};
    var still = matchMedia('(prefers-reduced-motion: reduce)');
    Object.keys(ICONS).forEach(function(k){ shapes[k] = ICONS[k].map(function(d){ return d && new Path2D(d); }); });

    function colours(){
      var s = getComputedStyle(shell), v = function(n){ return s.getPropertyValue(n).trim(); };
ink = { ink: v('--ink'), thing: v('--ink-soft'), other: v('--muted'), paper: v('--paper'), serif: v('--serif') };
      Object.keys(COLOUR).forEach(function(c){ ink[c] = v(COLOUR[c]); });
    }
    function later(){ if (!frame) frame = requestAnimationFrame(tick); }
    function tick(){
      frame = 0;
      if (!g || !W) return;
      var t = performance.now(), more = false;
      if (sim && !sim.done()) {
        do sim.step(); while (!sim.done() && performance.now() - t < 11);
        if (!touched) cam = fitted(g.nodes);
        if (sim.done()) rested(); else more = true;
      }
      // Going into 3D it swings round a little: what says it's deep is how it moves.
      if (swing) {
        var s = Math.min(1, (t - swing.t) / 1100), o = 1 - Math.pow(1 - Math.max(0, s), 3);
        turn = {}; ['y', 'x', 'flat'].forEach(function(k){ turn[k] = swing.from[k] + (swing.to[k] - swing.from[k]) * o; });
        if (s >= 1) swing = null; else more = true;
      }
      // From another map of the same: each goes over to where it is now.
      if (glide) {
        var u = Math.min(1, (t - glide.t) / 900), w = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(2 - 2 * u, 3) / 2;
        glide.all.forEach(function(x){ for (var d = 0; d < 3; d++) x[0].p[d] = x[1][d] + (x[2][d] - x[1][d]) * w; });
        ['wide', 'floor', 'far'].forEach(function(k){ g[k] = glide.from[k] + (glide.to[k] - glide.from[k]) * w; });
        if (u >= 1) glide = null; else more = true;
      }
      if (g.deep) { project(g, turn); if (!touched) cam = fitted(g.nodes); }
      if (move) {
        var p = Math.min(1, (t - move.t) / 450), q = 1 - Math.pow(1 - Math.max(0, p), 3), to = move.to();
        cam = { x: move.from.x + (to.x - move.from.x) * q, y: move.from.y + (to.y - move.from.y) * q, k: move.from.k * Math.pow(to.k / move.from.k, q) };
        if (p >= 1) move = null; else more = true;
      }
      draw();
      if (more) later();
    }
    function settled(){ if (!g.deep) g.nodes.forEach(function(v){ places[v.id] = [v.x, v.y]; }); }
    function rested(){ if (g.deep) return; settled(); if (opts.onSettled) opts.onSettled(places); }
    // The camera that shows all of `list`.
    function fitted(list, most){
      var a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      list.forEach(function(v){ a = Math.min(a, v.x); b = Math.min(b, v.y); c = Math.max(c, v.x); d = Math.max(d, v.y); });
      if (!list.length) return { x: 0, y: 0, k: 1 };
      if (g.deep && !is2 && list === g.nodes) { var at = seenFrom(g, turn); g.dots.forEach(function(o){ if (o[2] < 0.25) return; var q = at([o[0] * g.wide, g.floor, o[1] * g.wide]); a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[0]); d = Math.max(d, q[1]); }); }   // with its floor
      return { x: (a + c) / 2, y: (b + d) / 2, k: Math.max(LEAST, Math.min(most || 1.8, (W - 90) / Math.max(1, c - a), (H - 80) / Math.max(1, d - b))) };
    }
    var LEAST = 0.08, MOST = 8, START = { y: 0.6, x: 0.3, flat: 0 }, FRONT = { y: 0, x: 0, flat: 1 };   // how it's turned to start with, a little from above; in 2D
    // Round to how it started, or to the front in 2D, the short way.
    function swingBack(from){
      var to = is2 ? FRONT : START, round = 2 * Math.PI;
      if (still.matches) { turn = to; swing = null; later(); return; }
      swing = { t: performance.now(), to: to, from: { flat: from.flat, x: from.x, y: to.y + ((from.y - to.y + Math.PI) % round + round) % round - Math.PI } }; later();
    }
    // To tell which way it's turned (the directions themselves mean nothing): a floor of dots that turns with it, what's chosen or
    // pointed at standing on it, and a compass in the corner.
    function bearings(focus){
      var deep = 1 - turn.flat, at = seenFrom(g, turn), R = g.wide, F = g.floor, line = function(a, b){ var p = at(a), q = at(b); ctx.moveTo((p[0] - cam.x) * cam.k + W / 2, (p[1] - cam.y) * cam.k + H / 2); ctx.lineTo((q[0] - cam.x) * cam.k + W / 2, (q[1] - cam.y) * cam.k + H / 2); };
      ctx.fillStyle = ink.ink;
      g.dots.forEach(function(o){
        var q = at([o[0] * R, F, o[1] * R]), r = 1.3 * q[2] * Math.max(0.8, Math.min(2, Math.sqrt(cam.k)));
        ctx.globalAlpha = 0.34 * deep * Math.min(1, o[2] * 1.8);   // fading out to its edge
        ctx.beginPath(); ctx.arc((q[0] - cam.x) * cam.k + W / 2, (q[1] - cam.y) * cam.k + H / 2, r, 0, 6.2832); ctx.fill();
      });
      var v = focus && g.byId[focus];
      if (v) {
        var s = R / 30, p = v.p;
        ctx.globalAlpha = 0.75 * deep; ctx.strokeStyle = ink.ink; ctx.setLineDash([2, 3]); ctx.beginPath(); line(p, [p[0], F, p[2]]); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); line([p[0] - s, F, p[2]], [p[0] + s, F, p[2]]); line([p[0], F, p[2] - s], [p[0], F, p[2] + s]); ctx.stroke();
      }
    }
    function compass(){
      var cy = Math.cos(turn.y), sy = Math.sin(turn.y), cx = Math.cos(turn.x), sx = Math.sin(turn.x), x0 = 44, y0 = H - 44;
      ctx.lineWidth = 1.5; ctx.font = '600 12px ' + ink.serif; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      // x, y (up) and z, each [across, down, away]; those pointing away first, fainter.
      [['x', cy, sy * sx, -sy * cx], ['y', 0, -cx, -sx], ['z', sy, -cy * sx, cy * cx]].sort(function(a, b){ return b[3] - a[3]; }).forEach(function(a){
        ctx.globalAlpha = (0.75 - 0.3 * a[3]) * (1 - turn.flat); ctx.strokeStyle = ctx.fillStyle = ink.ink;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + a[1] * 24, y0 + a[2] * 24); ctx.stroke();
        ctx.fillText(a[0], x0 + a[1] * 33, y0 + a[2] * 33);
      });
      ctx.textAlign = 'start'; ctx.globalAlpha = 1;
    }
    function go(to){ touched = true; if (still.matches) { cam = to(); move = null; } else move = { from: cam, to: to, t: performance.now() }; later(); }
    function zoom(by, px, py){
      var k = Math.max(Math.min(LEAST * 2, fitted(g.nodes).k * 0.8), Math.min(MOST, cam.k * by));
      if (k === cam.k) return false;
      px = px === undefined ? W / 2 : px; py = py === undefined ? H / 2 : py;
      cam = { x: cam.x + (px - W / 2) * (1 / cam.k - 1 / k), y: cam.y + (py - H / 2) * (1 / cam.k - 1 / k), k: k };
      touched = true; move = null; later();
      return true;
    }
    // Marks grow slower than the map, so zooming in spreads a crowd out.
    function sizeNow(v){ return radius(v) * (g.deep ? v.size : 1) * Math.max(0.55, Math.min(2.2, Math.pow(cam.k, 0.55))); }
    function sx(v){ return (v.x - cam.x) * cam.k + W / 2; }
    function sy(v){ return (v.y - cam.y) * cam.k + H / 2; }

    function draw(){
      var dpr = window.devicePixelRatio || 1, focus = hot || chosen, lit = {};
      if (focus) { lit[focus] = 1; (g.near[focus] || []).forEach(function(e){ lit[e.a] = lit[e.b] = 1; }); }
      if (chosen) { lit[chosen] = 1; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      if (g.deep && turn.flat < 1) bearings(focus);
      // The lines, a style at a time; those of what's chosen over the rest.
      [false, true].forEach(function(on){
        if (on && !focus) return;
        Object.keys(RANK).forEach(function(rel){
          ctx.beginPath();
          g.edges.forEach(function(e){
            if (e.rel !== rel || (!!focus && (e.a === focus || e.b === focus)) !== on) return;
            var a = g.byId[e.a], b = g.byId[e.b], ax = sx(a), ay = sy(a), bx = sx(b), by = sy(b);
            if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > W || Math.max(ay, by) < 0 || Math.min(ay, by) > H) return;
            // Bowed a little, as the page's other lines between two.
            var bow = e.bow || (e.bow = (seed(e.a + e.b) - 0.5) * 0.24);
            ctx.moveTo(ax, ay); ctx.quadraticCurveTo((ax + bx) / 2 - (by - ay) * bow, (ay + by) / 2 + (bx - ax) * bow, bx, by);
          });
          ctx.strokeStyle = ink.ink; ctx.lineCap = 'round'; ctx.setLineDash(DASH[rel]);
          ctx.lineWidth = on ? 1 : 0.5;
          ctx.globalAlpha = on ? 0.8 : (focus ? 0.03 : rel === 'viewed' ? 0.09 : rel === 'related' ? 0.14 : 0.2);
          ctx.stroke();
        });
      });
      ctx.setLineDash([]);
      var seen = g.nodes.filter(function(v){ var r = 30, a = sx(v), b = sy(v); return a > -r && a < W + r && b > -r && b < H + r; });
      seen.sort(function(a, b){ return (lit[a.id] || 0) - (lit[b.id] || 0) || (g.deep ? b.z - a.z : a.n - b.n); }).forEach(function(v){
        var r = sizeNow(v), on = v.id === chosen, cls = v.thing ? 'thing' : opts.classOf(v.id), c = on ? ink.ink : ink[cls] || ink.other, out = shapes[v.kind][0], inside = shapes[v.kind][1], fade = focus ? (lit[v.id] ? 1 : 0.22) : v.thing && r < 6.5 ? 0.62 : 1;   // from afar, people first
        if (g.deep && !(focus && lit[v.id])) fade *= Math.max(0.35, Math.min(1, 1.35 * v.size * v.size - 0.35));
        ctx.setTransform(dpr * r, 0, 0, dpr * r, dpr * sx(v), dpr * sy(v)); ctx.lineJoin = 'round';
        ctx.globalAlpha = 1; ctx.fillStyle = ink.paper; ctx.fill(out);   // the lines stop at its edge
        ctx.globalAlpha = fade * (on ? 1 : v.id === hot ? 0.55 : 0.16); ctx.fillStyle = c; ctx.fill(out);
        ctx.globalAlpha = fade; ctx.strokeStyle = c; ctx.lineWidth = (v.thing ? 0.7 : 1) / r;
        if (cls === 'is-outside') ctx.setLineDash([2 / r, 2 / r]);
        ctx.stroke(out); ctx.setLineDash([]);
        if (inside && r >= 6.5) { if (on) ctx.strokeStyle = ink.paper; ctx.lineWidth = 0.7 / r; ctx.stroke(inside); }
      });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      names(seen, lit, focus);
      if (g.deep && turn.flat < 1) compass();
      ctx.globalAlpha = 1;
    }
    // Names only around what's chosen or pointed at, where there's room: its own, then those of what's joined to it.
    function names(seen, lit, focus){
      if (!focus) return;
      var boxes = [[W - 250, 0, W, 46]], free = function(b){ return !boxes.some(function(o){ return b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]; }); };
      var first = function(v){ return v.id === hot ? 4 : v.id === chosen ? 3 : lit[v.id] ? 2 : v.thing ? 0 : 0.5; };
      seen.forEach(function(v){ if (v.n > 5 || lit[v.id] || seen.length < 160) { var r = sizeNow(v), a = sx(v), b = sy(v); v.box = [a - r, b - r, a + r, b + r]; boxes.push(v.box); } else v.box = null; });
      var left = focus ? 90 : Math.round(26 * Math.pow(Math.max(1, cam.k / Math.max(0.2, fitted(g.nodes).k)), 1.4));
      seen.slice().sort(function(a, b){ return first(b) - first(a) || b.n * (b.thing ? 1 : 1.6) - a.n * (a.thing ? 1 : 1.6); }).forEach(function(v){
        var must = v.id === hot || v.id === chosen;
        if ((left <= 0 || (focus && !lit[v.id])) && !must) return;
        var name = all[v.id] || (all[v.id] = opts.nameOf(v.id)), text = must || name.length < 34 ? name : name.slice(0, 32).trim() + '…';
        ctx.font = (must ? '600 ' : '') + (v.thing ? '13.5px ' : '15px ') + ink.serif;
        var w = ctx.measureText(text).width, r = sizeNow(v) + 4, a = sx(v), b = sy(v);
        var spots = [[a + r, b - 8, a + r + w, b + 8], [a - r - w, b - 8, a - r, b + 8], [a - w / 2, b + r, a + w / 2, b + r + 16], [a - w / 2, b - r - 16, a + w / 2, b - r]];
        var own = boxes.indexOf(v.box); if (own >= 0) boxes.splice(own, 1);
        var at = spots.filter(function(s){ return s[0] > 2 && s[2] < W - 2 && free(s); })[0] || (must ? spots[a > W / 2 ? 1 : 0] : null);
        if (own >= 0) boxes.push(v.box);
        if (!at) return;
        boxes.push(at); left--;
        ctx.globalAlpha = 1; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = 4; ctx.strokeStyle = ink.paper; ctx.strokeText(text, at[0], (at[1] + at[3]) / 2);
        ctx.fillStyle = v.thing && !must ? ink.thing : ink.ink; ctx.fillText(text, at[0], (at[1] + at[3]) / 2);
      });
    }

    function under(px, py){
      var best = null, near = Infinity;
      if (g) g.nodes.forEach(function(v){ var d = Math.hypot(sx(v) - px, sy(v) - py) - sizeNow(v); if (g.deep && d < 0) d = v.z / 1e6 - 1e3; if (d < 7 && d < near) { near = d; best = v; } });
      return best;
    }
    function spot(e){ var r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

    // Goes to `id` ('': nothing chosen). back: coming back to it, so it isn't another step.
    function choose(id, back){
      if (id && !g.byId[id]) return;
      if (chosen && id && !back && id !== chosen) trail.push(chosen);
      if (!id) trail = [];
      chosen = id; hot = '';
      list();
      if (id) go(function(){ return fitted([g.byId[id]].concat((g.near[id] || []).map(function(e){ return g.byId[e.a === id ? e.b : e.a]; }))); });
      else later();
      if (opts.onChoose) opts.onChoose(id);
    }
    // All of it, in 3D turned back to how it started and fitted until it's there.
    function dims(){
      var b = shell.querySelector('[data-ng="dims"]'); b.hidden = !g.deep;
      b.textContent = is2 ? '3D' : '2D'; b.title = is2 ? 'Back to 3D' : 'See it flat, from the front';
      shell.classList.toggle('is-deep', g.deep && !is2);
    }
    function fitAll(){ if (g.deep) swingBack(turn); go(function(){ return fitted(g.nodes); }); if (g.deep) touched = false; }
    function day(ms){ return ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''; }
    // What one is joined to, in the words of a line: "replied ×3 · 4 Dec".
    function saysOf(e, rel){
      return e.items.filter(function(i){ return i.rel === rel; }).sort(function(p, q){ return q.at - p.at; }).slice(0, 3).map(function(i){
        if (i.x) return opts.says(i.x);
        var t = rel === 'made' ? HOW[i.how] : rel === 'did' ? DID[i.how] : rel === 'used' ? (root.BoldThings && root.BoldThings.DID[i.how]) || 'used it' : '';
        return esc([(t || '') + (i.n > 1 && t ? ' ×' + i.n : ''), day(i.at)].filter(Boolean).join(' · '));
      }).filter(Boolean).join(', ');
    }
    function markOf(v){ return icon(v.kind, v.thing ? '' : opts.classOf(v.id)); }
    function row(id, meta){ var v = g.byId[id]; return '<li><button type="button" data-go="' + esc(id) + '">' + markOf(v) + '<span>' + esc(opts.nameOf(id)) + '</span></button>' + (meta ? '<span class="proj-meta">' + meta + '</span>' : '') + '</li>'; }
    var open = {};
    function list(){
      var v = chosen && g.byId[chosen];
      if (!v) {
        var top = function(people){ return g.nodes.filter(function(x){ return !x.thing === people; }).sort(function(a, b){ return b.n - a.n; }).slice(0, 8).map(function(x){ return row(x.id, x.n + ' joined'); }).join(''); };
        var who = top(true), what = top(false);
        side.innerHTML = '<p class="ng-hint">' + (g.nodes.some(function(x){ return x.at; }) ? 'What’s close together is about the same thing. ' : '') + 'Choose a person or a thing to see what it’s joined to. ' + (g.deep && !is2 ? 'Drag to turn, use two fingers or drag with the right button to move,' : 'Drag or use two fingers to move,') + ' pinch or use a mouse’s wheel to zoom.' + (g.deep && !is2 ? ' Fit turns it back to how it started.' : '') + '</p>' +
          (who ? '<h4>People joined to most</h4><ul>' + who + '</ul>' : '') + (what ? '<h4>Things joined to most</h4><ul>' + what + '</ul>' : '');
        return;
      }
      var heads = v.thing ? { made: 'Whose it is', did: 'Took part', used: 'Used by', viewed: 'Viewed by', related: 'Joined to' } : { made: 'Made', did: 'Took part in', used: 'Used', viewed: 'Viewed', people: 'With' };
      var href = opts.hrefOf(chosen), es = g.near[chosen] || [];
      side.innerHTML = '<div class="ng-top">' + (trail.length ? '<button type="button" class="btn-text" data-ng="back">Back</button>' : '') + '<button type="button" class="btn-text" data-ng="close">Close</button></div>' +
        '<p class="ng-type">' + markOf(v) + esc(v.thing ? ONE[v.type] || 'Thing' : opts.whoOf(chosen)) + '</p><h3>' + esc(opts.nameOf(chosen)) + '</h3>' +
        (href ? '<p><a href="' + esc(href) + '">' + (v.thing ? 'Open it' : 'Open their page') + '</a></p>' : '') +
        ['made', 'did', 'people', 'related', 'used', 'viewed'].map(function(rel){
          var of = es.filter(function(e){ return e.items.some(function(i){ return i.rel === rel; }); }).map(function(e){
            return { id: e.a === chosen ? e.b : e.a, says: saysOf(e, rel), at: e.items.reduce(function(m, i){ return i.rel === rel ? Math.max(m, i.at) : m; }, 0) };
          }).sort(function(a, b){ return b.at - a.at || (g.byId[b.id].n - g.byId[a.id].n); });
          if (!of.length) return '';
          var most = open[rel] ? of.length : 10;
          return '<h4>' + heads[rel] + ' <span>' + of.length + '</span></h4><ul>' + of.slice(0, most).map(function(o){ return row(o.id, o.says); }).join('') + '</ul>' +
            (of.length > most ? '<button type="button" class="btn-text" data-more="' + rel + '">All ' + of.length + '</button>' : '');
        }).join('');
    }

    // Pan with a drag (either button) or two fingers on a trackpad, zoom with a pinch or a mouse's wheel, choose with a click, open with two.
    var fingers = {}, drag = null, last = null;
    canvas.addEventListener('pointerdown', function(e){
      if (e.button && e.button !== 2) return;
      canvas.setPointerCapture(e.pointerId); fingers[e.pointerId] = spot(e);
      drag = { turn: g && g.deep && !is2 && !e.button && !e.ctrlKey && !e.shiftKey ? turn : null, cam: cam, moved: Object.keys(fingers).length > 1 || (drag && drag.moved), from: spot(e), right: e.button === 2 || e.ctrlKey }; move = null;
    });
    canvas.addEventListener('contextmenu', function(e){ e.preventDefault(); });
    canvas.addEventListener('pointermove', function(e){
      var p = spot(e), ids = Object.keys(fingers);
      if (!fingers[e.pointerId]) {
        if (e.pointerType === 'touch') return;
        var v = under(p[0], p[1]), id = v ? v.id : '';
        canvas.style.cursor = id ? 'pointer' : '';
        if (id !== hot) { hot = id; later(); }
        return;
      }
      if (ids.length === 2) {
        var o = fingers[ids[0] === String(e.pointerId) ? ids[1] : ids[0]], was = Math.hypot(fingers[e.pointerId][0] - o[0], fingers[e.pointerId][1] - o[1]), now = Math.hypot(p[0] - o[0], p[1] - o[1]);
        fingers[e.pointerId] = p; if (was > 0) zoom(now / was, (p[0] + o[0]) / 2, (p[1] + o[1]) / 2);
        return;
      }
      fingers[e.pointerId] = p;
      if (!drag.moved && Math.hypot(p[0] - drag.from[0], p[1] - drag.from[1]) < 4) return;
      if (!drag.moved) { drag.moved = true; hot = ''; canvas.classList.add('is-dragging'); }
      if (drag.turn) { swing = null; touched = true; turn = turned(drag.turn, p[0] - drag.from[0], p[1] - drag.from[1]); later(); return; }
      if (drag.cam.k !== cam.k) { drag.cam = cam; drag.from = p; }
      cam = { x: drag.cam.x - (p[0] - drag.from[0]) / cam.k, y: drag.cam.y - (p[1] - drag.from[1]) / cam.k, k: cam.k };
      touched = true; later();
    });
    var up = function(e){
      if (!fingers[e.pointerId]) return;
      delete fingers[e.pointerId];
      var left = Object.keys(fingers);
      if (left.length) { drag = { turn: g.deep && !is2 ? turn : null, cam: cam, moved: true, from: fingers[left[0]] }; return; }
      canvas.classList.remove('is-dragging');
      if (e.type === 'pointerup' && drag && !drag.moved && !drag.right) {
        var p = spot(e), v = under(p[0], p[1]), id = v ? v.id : '', t = e.timeStamp;
        // The first click of two moves the map, so the second counts wherever it lands.
        if (last && t - last.t < 400 && Math.hypot(p[0] - last.p[0], p[1] - last.p[1]) < 5) { var h = last.id && opts.hrefOf(last.id); last = null; if (h) root.open(h, '_blank', 'noopener'); }
        else { last = { t: t, p: p, id: id }; if (id !== chosen) choose(id); }
      }
      drag = null;
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', function(){ if (hot) { hot = ''; later(); } });
    // A mouse's wheel, not a trackpad: by lines, or in whole notches (a trackpad's are three times what it moved).
    function isWheel(e){ return e.deltaMode !== 0 || (!e.deltaX && !!e.wheelDeltaY && e.wheelDeltaY % 120 === 0 && Math.abs(e.wheelDeltaY + 3 * e.deltaY) > 1); }
    // Moves it by so many pixels, the middle of the view never past where things are. → whether it moved.
    function pan(px, py){
      var a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      g.nodes.forEach(function(v){ a = Math.min(a, v.x); b = Math.min(b, v.y); c = Math.max(c, v.x); d = Math.max(d, v.y); });
      var to = function(at, by, lo, hi){ return by > 0 ? Math.max(at, Math.min(hi, at + by / cam.k)) : Math.min(at, Math.max(lo, at + by / cam.k)); };
      var x = to(cam.x, px, a, c), y = to(cam.y, py, b, d);
      if (x === cam.x && y === cam.y) return false;
      cam = { x: x, y: y, k: cam.k }; touched = true; move = null; hot = ''; later();
      return true;
    }
    // As far as it goes, the page scrolls on; and a scroll of the page that comes over the map stays the page's.
    var passing = 0;
    window.addEventListener('wheel', function(e){ if (!canvas.contains(e.target)) passing = e.timeStamp; }, { passive: true, capture: true });
    canvas.addEventListener('wheel', function(e){
      if (!g || !g.nodes.length) return;
      var wheel = isWheel(e), pinch = e.ctrlKey || e.metaKey, p = spot(e), by = e.deltaMode === 1 ? 16 : 1, d = e.deltaY * by;
      if (pinch) e.preventDefault();
      else if (e.timeStamp - passing < 150) { passing = e.timeStamp; return; }
      if (pinch || wheel ? zoom(Math.exp(-Math.max(-60, Math.min(60, d)) * (e.ctrlKey ? 0.012 : 0.004)), p[0], p[1]) : pan(e.deltaX, e.deltaY)) e.preventDefault();
      else if (!pinch) passing = e.timeStamp;
    }, { passive: false });
    canvas.addEventListener('keydown', function(e){
      if (!g || e.ctrlKey || e.metaKey || e.altKey) return;
      var by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (by && g.deep && !is2 && !e.shiftKey) { swing = null; touched = true; turn = { flat: 0, y: turn.y + by[0] * 0.12, x: Math.max(-1.5, Math.min(1.5, turn.x - by[1] * 0.12)) }; later(); }
      else if (by) { cam = { x: cam.x + by[0] * 60 / cam.k, y: cam.y + by[1] * 60 / cam.k, k: cam.k }; touched = true; move = null; later(); }
      else if (e.key === '+' || e.key === '=') zoom(1.35); else if (e.key === '-') zoom(1 / 1.35); else if (e.key === '0') fitAll();
      else if (e.key === 'Escape' && chosen) choose(''); else return;
      e.preventDefault();
    });
    shell.addEventListener('click', function(e){
      var b = e.target.closest('button'), t = b && b.getAttribute('data-ng');
      if (!b || !g) return;
      if (b.hasAttribute('data-go')) { choose(b.getAttribute('data-go')); side.scrollTop = 0; }
      else if (b.hasAttribute('data-more')) { open[b.getAttribute('data-more')] = 1; list(); }
      else if (t === 'in') zoom(1.5); else if (t === 'out') zoom(1 / 1.5);
      else if (t === 'dims') { is2 = !is2; dims(); list(); fitAll(); }
      else if (t === 'fit') fitAll();
      else if (t === 'close') choose(''); else if (t === 'back') choose(trail.pop(), true);
      else if (t === 'full') { if (document.fullscreenElement) document.exitFullscreen(); else shell.requestFullscreen(); }
    });
    side.addEventListener('mouseover', function(e){ var b = e.target.closest('[data-go]'), id = b ? b.getAttribute('data-go') : ''; if (g && id !== hot) { hot = id; later(); } });
    side.addEventListener('mouseleave', function(){ if (hot) { hot = ''; later(); } });
    var full = shell.querySelector('[data-ng="full"]');
    full.hidden = !shell.requestFullscreen;
    document.addEventListener('fullscreenchange', function(){ full.textContent = document.fullscreenElement === shell ? 'Leave full screen' : 'Full screen'; });

    // As wide as the page has room for, from the same left edge as the rest.
    function fitPage(){
      var page = host.closest('.shell-main');
      if (page && host.parentNode) shell.style.width = Math.max(host.clientWidth, page.getBoundingClientRect().right - host.getBoundingClientRect().left - 32) + 'px';
      if (window.innerWidth < 900) shell.style.width = '';
    }
    new ResizeObserver(function(){
      var r = map.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      if (!r.width) return;
      W = Math.round(r.width); H = Math.round(r.height);
      canvas.width = W * dpr; canvas.height = H * dpr;
      if (g && !touched) cam = fitted(g.nodes);
      later();
    }).observe(map);
    window.addEventListener('resize', fitPage); fitPage();
    function redrawColours(){ colours(); later(); }
    new MutationObserver(redrawColours).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    document.addEventListener('bold:appearance', redrawColours);
    colours();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(later);

    return {
      // Draws `graph` (build's), from where things are now; asWas: just where they were last time, if that's known of them all.
      show: function(graph, asWas){
        if (g) settled();
        var was3 = !!(g && g.deep), old = g;
        g = graph; all = {}; hot = '';
        if (chosen && !g.byId[chosen]) { chosen = ''; trail = []; }
        trail = trail.filter(function(id){ return g.byId[id]; });
        if (was3 !== g.deep) { touched = false; move = null; turn = { x: 0, y: 0, flat: 0 }; swing = null; if (g.deep) swingBack(turn); }
        dims();
        glide = null;
        if (g.deep) {
          layout3(g);
          if (was3 && !still.matches) {
            var size = function(o){ return { wide: o.wide, floor: o.floor, far: o.far }; };
            glide = { t: performance.now(), from: size(old), to: size(g), all: g.nodes.filter(function(v){ return old.byId[v.id]; }).map(function(v){ return [v, old.byId[v.id].p.slice(), v.p.slice()]; }) };
            glide.all.forEach(function(x){ x[0].p = x[1].slice(); });
          }
          sim = null; project(g, turn); }
        else sim = layout(g, places, W && H ? W / H : 1.4);
        if (asWas && g.nodes.every(function(v){ return places[v.id]; })) sim = null;
        // A first shape before anything's drawn; the rest settles in view (or not, for whoever prefers less motion).
        var t = performance.now();
        while (sim && !sim.done() && (still.matches || performance.now() - t < 120)) sim.step();
        if (sim && sim.done()) rested();
        if (!touched) cam = fitted(g.nodes);
        fitPage(); list(); later();
      },
      choose: function(id){ choose(id); },
      at: function(id){ var v = g && g.byId[id]; return v ? [sx(v), sy(v)] : null; }
    };
  }

  root.BoldContentGraph = { KINDS: KINDS, LINES: LINES, kindOf: kindOf, build: build, layout: layout, layout3: layout3, project: project, turned: turned, icon: icon, lineIcon: lineIcon, mount: mount };
})(window);
