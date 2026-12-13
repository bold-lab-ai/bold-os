// What each person contributed to BOLD.OS against how much they used it (Network › Contributed and used), from the
// contentBalance function (functions/balance.js), in its points: a dot for each person, used across, contributed up, both
// on the same log scale, so the line is as much of each and a dot's distance from it is their ratio. A dot is as big as
// its reach: how many others viewed or used what they made. Below it, every way to do either, its points and its
// numbers: everyone's, or the chosen person's. Its looks are the Graph's (bold.css, .cx-).
(function(){
  var esc = BOLD.escapeHtml;
  function num(n){ return Number(n).toLocaleString('en-GB'); }

  // contentBalance's people that `keep` says yes to → [{ id, name, made, used, reach, p, c }] (p: points contributed, c: of use), by name.
  function rows(b, keep, nameOf){
    return Object.keys(b.people).filter(keep).map(function(e){
      var x = b.people[e], p = 0, c = 0;
      b.made.forEach(function(w){ p += (x.made[w[0]] || 0) * w[2]; });
      Object.keys(x.used).forEach(function(k){ c += x.used[k].viewed * b.use.viewed + x.used[k].used * b.use.used; });
      return { id: e, name: nameOf(e), made: x.made, used: x.used, reach: x.reach || 0, p: p, c: c };
    }).filter(function(r){ return r.p || r.c; }).sort(function(a, z){ return a.name.localeCompare(z.name); });
  }
  // The ratio, in words.
  function ratio(p, c){
    if (!p) return 'used only';
    if (!c) return 'contributed only';
    var n = Math.max(p, c) / Math.min(p, c), x = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
    return x === 1 ? 'as much of each' : (c > p ? 'used ' : 'contributed ') + num(x) + '× as much as ' + (c > p ? 'contributed' : 'used');
  }
  function sums(list){ return list.reduce(function(s, r){ return { p: s.p + r.p, c: s.c + r.c }; }, { p: 0, c: 0 }); }
  function day(t){ return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); }
  function summary(list, since){
    if (!list.length) return 'Nobody for these filters.';
    var s = sums(list);
    return list.length + (list.length === 1 ? ' person' : ' people') + ' · ' + num(s.p) + ' points contributed · ' + num(s.c) + ' of use · Since ' + day(since) + ', when views were first counted';
  }

  // The axes' marks up to `max`: 0, 1, 3, 10, 30…, and the first past it ends the axis.
  function ticks(max){
    var out = [0, 1], i = 0;
    while (out[out.length - 1] < max) { out.push((i % 2 ? 10 : 3) * Math.pow(10, Math.floor(i / 2))); i++; }
    return out;
  }
  // People at the same numbers, side by side: where each goes from the point they share.
  function spread(i, size){ var r = 1.7 * size * Math.sqrt(i), a = i * 2.39996; return [Math.cos(a) * r, Math.sin(a) * r]; }

  // How big a dot is, so its area grows with its reach.
  function sizeOf(reach, most){ return most ? Math.sqrt(20 + 236 * reach / most) : 5; }
  function most(list){ return list.reduce(function(m, r){ return Math.max(m, r.reach); }, 0); }

  // opts: { me, selected, narrow, classOf(id) }.
  function svg(list, opts){
    if (!list.length) return '';
    var W = opts.narrow ? 440 : 1000, H = opts.narrow ? 460 : 620, L = 58, R = 24, T = 24, B = 58, IN = 22, far = most(list);
    var marks = ticks(list.reduce(function(m, r){ return Math.max(m, r.p, r.c); }, 3)), top = Math.log(1 + marks[marks.length - 1]);
    var x = function(v){ return L + IN + Math.log(1 + v) / top * (W - L - R - IN * 2); }, y = function(v){ return H - B - IN - Math.log(1 + v) / top * (H - T - B - IN * 2); };
    var same = {}, end = marks[marks.length - 1];
    var dots = list.map(function(r){
      var k = r.p + ' ' + r.c, z = sizeOf(r.reach, far), o = spread(same[k] = k in same ? same[k] + 1 : 0, z);
      return { r: r, x: x(r.c) + o[0], y: y(r.p) + o[1], z: z };
    }).sort(function(a, b){ return b.z - a.z; });   // the small ones on top
    // Names: the chosen one's and yours, then whoever did most, where there's room.
    var boxes = dots.map(function(d){ return [d.x - d.z, d.y - d.z, d.x + d.z, d.y + d.z]; }).concat([[L, T, L + 130, y(end) + 26], [W - R - 120, y(0) - 30, W, y(0) - 6]]), free = function(b){ return !boxes.some(function(o){ return b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]; }); };
    dots.slice().sort(function(a, z){
      var first = function(d){ return d.r.id === opts.selected ? 2 : d.r.id === opts.me ? 1 : 0; };
      return first(z) - first(a) || (z.r.p + z.r.c) - (a.r.p + a.r.c);
    }).forEach(function(d){
      var w = (d.r.id === opts.me ? 3 : d.r.name.length) * 7.2, right = [d.x + d.z + 2, d.y - 8, d.x + d.z + 6 + w, d.y + 8], left = [d.x - d.z - 6 - w, d.y - 8, d.x - d.z - 2, d.y + 8];
      var must = d.r.id === opts.selected || d.r.id === opts.me;
      var fits = function(b){ return b[0] > L && b[2] < W && free(b); };
      d.left = !fits(right) && (fits(left) || right[2] > W);
      d.named = must || fits(right) || fits(left);
      if (d.named) boxes.push(d.left ? left : right);
    });
    return '<svg class="cx-svg bl-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="What each person contributed against how much they used; the same numbers are in the table below">' +
      marks.map(function(v){
        return '<path class="bl-grid" d="M' + x(v).toFixed(1) + ' ' + T + 'V' + (H - B) + 'M' + L + ' ' + y(v).toFixed(1) + 'H' + (W - R) + '"></path>' +
          '<text class="bl-tick" x="' + x(v).toFixed(1) + '" y="' + (H - B + 18) + '" text-anchor="middle">' + num(v) + '</text>' +
          '<text class="bl-tick" x="' + (L - 9) + '" y="' + (y(v) + 4).toFixed(1) + '" text-anchor="end">' + num(v) + '</text>';
      }).join('') +
      '<path class="bl-even" d="M' + x(0) + ' ' + y(0) + 'L' + x(end) + ' ' + y(end) + '"></path>' +
      '<text class="bl-side" x="' + (L + IN + 8) + '" y="' + (y(end) + 20).toFixed(1) + '">Contributed more</text><text class="bl-side" x="' + (W - R - 10) + '" y="' + (y(0) - 12).toFixed(1) + '" text-anchor="end">Used more</text>' +
      '<text class="bl-axis" x="' + ((L + W - R) / 2) + '" y="' + (H - 12) + '" text-anchor="middle">Used, in points</text>' +
      '<text class="bl-axis" transform="translate(15,' + ((T + H - B) / 2) + ') rotate(-90)" text-anchor="middle">Contributed, in points</text>' +
      dots.map(function(d){
        var r = d.r, on = r.id === opts.selected, name = r.id === opts.me ? 'You' : r.name, says = name + ': ' + num(r.p) + ' contributed, ' + num(r.c) + ' used (' + ratio(r.p, r.c) + '), reached ' + num(r.reach) + (r.reach === 1 ? ' person' : ' people');
        return '<g class="cx-node ' + opts.classOf(r.id) + (on ? ' is-selected' : '') + '" data-id="' + esc(r.id) + '" transform="translate(' + d.x.toFixed(1) + ',' + d.y.toFixed(1) + ')" tabindex="0" role="button" aria-pressed="' + on + '" aria-label="' + esc(says) + '">' +
          '<circle class="bl-hit" r="' + Math.max(12, d.z + 3).toFixed(1) + '"></circle><circle class="cx-mark" r="' + d.z.toFixed(1) + '"></circle>' +
          '<text class="cx-label' + (d.named ? '' : ' is-quiet') + '" x="' + (d.left ? -d.z - 5 : d.z + 5).toFixed(1) + '" y="4" text-anchor="' + (d.left ? 'end' : 'start') + '">' + esc(name) + '</text>' +
          '<title>' + esc(says) + '</title></g>';
      }).join('') + '</svg>';
  }

  // What counts as each, as functions/balance.js counts it.
  var MEANS = {
    made: 'What someone made or did on BOLD.OS, in points by effort. A change to a page counts once it’s proposed, unless it’s declined or withdrawn; a card, once it’s done, for whoever it’s assigned to; a series of events, once.',
    used: 'What others made that they viewed (on their screen for 10 seconds) or used (copied it, opened its code, slides, paper or a link, or read it through their agent). Each thing counts once, for the most they did with it, and never what they work on themselves.',
    reach: 'Reach, the size of a dot: how many other people viewed or used what they made. What isn’t a page of its own, like a card or a reply, has none.',
    neither: 'What someone’s own agent does counts as theirs. Not counted: anything private (letters, requests, private conversations, hidden events), profiles, pages that only list things, going to meetings, and what Sofya writes by itself. The points are a rough guide to effort, not a ranking.'
  };
  // Every way, with its points and its numbers (rows: [[what, points, n, …]]), and everyone as a table.
  function waysHtml(title, means, heads, rows){
    return '<section class="bl-ways"><h4>' + title + '</h4><p class="bl-means">' + means + '</p><table><thead><tr><th scope="col" aria-label="What"></th>' + heads.map(function(h){ return '<th scope="col">' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function(r){ return '<tr' + (r[r.length - 1] ? '' : ' class="is-none"') + '><th scope="row">' + esc(r[0]) + '</th>' + r.slice(1).map(function(n){ return '<td>' + num(n) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></section>';
  }
  function detailsHtml(b, list, selected, hrefOf){
    if (!list.length) return '';
    var one = list.filter(function(r){ return r.id === selected; })[0], of = one ? [one] : list, s = sums(of);
    var made = b.made.map(function(w){ var n = of.reduce(function(t, r){ return t + (r.made[w[0]] || 0); }, 0); return [w[1], n, n * w[2]]; });
    var used = b.used.map(function(w){
      var n = of.reduce(function(t, r){ var u = r.used[w[0]] || { viewed: 0, used: 0 }; return [t[0] + u.viewed, t[1] + u.used]; }, [0, 0]);
      return [w[1], n[0], n[1], n[0] * b.use.viewed + n[1] * b.use.used];
    });
    b.made.forEach(function(w, i){ made[i][0] += ' (' + w[2] + ')'; });
    var link = function(r){ var h = hrefOf(r.id); return h ? '<a href="' + esc(h) + '">' + esc(r.name) + '</a>' : esc(r.name); };
    return '<div class="md-group"><h3>' + (one ? link(one) : 'Everyone shown') + '</h3><p class="bl-means">' + esc(ratio(s.p, s.c).replace(/^./, function(c){ return c.toUpperCase(); })) + (one ? ' · Reached ' + num(one.reach) + (one.reach === 1 ? ' person' : ' people') : '') + '</p>' +
      '<div class="bl-cols">' + waysHtml('Contributed: ' + num(s.p) + ' points', MEANS.made, ['Number', 'Points'], made) +
        waysHtml('Used: ' + num(s.c) + ' points', MEANS.used, ['Viewed (' + b.use.viewed + ')', 'Used (' + b.use.used + ')', 'Points'], used) + '</div>' +
      '<p class="bl-means">' + MEANS.reach + '</p><p class="bl-means">' + MEANS.neither + '</p></div>' +
      '<details class="bl-table"><summary>Everyone as a table</summary><div class="cx-scroll"><table><thead><tr><th scope="col">Name</th><th scope="col">Contributed</th><th scope="col">Used</th><th scope="col">Reach</th><th scope="col">Ratio</th></tr></thead><tbody>' +
      list.map(function(r){ return '<tr><th scope="row">' + link(r) + '</th><td>' + num(r.p) + '</td><td>' + num(r.c) + '</td><td>' + num(r.reach) + '</td><td>' + esc(ratio(r.p, r.c)) + '</td></tr>'; }).join('') + '</tbody></table></div></details>';
  }
  // Whose each colour is, and how big a reach is. groups: [[class, label]].
  function legendHtml(groups, list){
    var far = most(list), sizes = [0, Math.round(far / 4), far].filter(function(n, i, all){ return all.indexOf(n) === i; });
    return '<div class="cx-bar cx-legend"><div class="cx-bar-row"><span class="cx-bar-label">Who</span><span class="cx-bar-items">' + groups.map(function(g){
      return '<span class="cx-key"><svg class="cx-icon ' + g[0] + '" viewBox="-7 -7 14 14" aria-hidden="true"><circle class="cx-ring' + (g[0] === 'is-outside' ? ' is-outside' : '') + '" r="5"></circle></svg>' + esc(g[1]) + '</span>'; }).join('') + '</span></div>' +
      (far ? '<div class="cx-bar-row"><span class="cx-bar-label">Reach</span><span class="cx-bar-items">' + sizes.map(function(n){
        var z = sizeOf(n, far), w = (z + 1) * 2;
        // As big as on the chart, which is drawn to the page's width.
        return '<span class="cx-key"><svg class="bl-size" width="' + (w * 0.8).toFixed(1) + '" height="' + (w * 0.8).toFixed(1) + '" viewBox="' + [-w / 2, -w / 2, w, w].join(' ') + '" aria-hidden="true"><circle class="cx-ring" r="' + z.toFixed(1) + '"></circle></svg>' + num(n) + (n === far ? (n === 1 ? ' person' : ' people') : '') + '</span>'; }).join('') + '</span></div>' : '') + '</div>';
  }
  window.BoldBalance = { legendHtml: legendHtml, rows: rows, ratio: ratio, summary: summary, ticks: ticks, svg: svg, detailsHtml: detailsHtml };
})();
