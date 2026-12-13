// What each person produced on BOLD.OS against what they consumed (Network › Produced and consumed), from the
// contentBalance function (functions/balance.js): a dot for each person, consumed across, produced up, both on the
// same log scale, so the line is as much of each and a dot's distance from it is their ratio. Below it, every way to
// produce and to consume with its numbers: everyone's, or the chosen person's. Its looks are the Graph's (bold.css, .cx-).
(function(){
  var esc = BOLD.escapeHtml;
  function total(o){ return Object.keys(o || {}).reduce(function(s, k){ return s + o[k]; }, 0); }
  function num(n){ return Number(n).toLocaleString('en-GB'); }

  // contentBalance's people that `keep` says yes to → [{ id, name, made, used, p, c }] (p: produced, c: consumed), by name.
  function rows(b, keep, nameOf){
    return Object.keys(b.people).filter(keep).map(function(e){
      var x = b.people[e];
      return { id: e, name: nameOf(e), made: x.made, used: x.used, p: total(x.made), c: total(x.used) };
    }).filter(function(r){ return r.p || r.c; }).sort(function(a, z){ return a.name.localeCompare(z.name); });
  }
  // The ratio, in words.
  function ratio(p, c){
    if (!p) return 'consumed only';
    if (!c) return 'produced only';
    var n = Math.max(p, c) / Math.min(p, c), x = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
    return x === 1 ? 'as much of each' : num(x) + ' ' + (c > p ? 'consumed for each produced' : 'produced for each consumed');
  }
  function sums(list){ return list.reduce(function(s, r){ return { p: s.p + r.p, c: s.c + r.c }; }, { p: 0, c: 0 }); }
  function day(t){ return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); }
  function summary(list, since){
    if (!list.length) return 'Nobody for these filters.';
    var s = sums(list);
    return list.length + (list.length === 1 ? ' person' : ' people') + ' · ' + num(s.p) + ' produced · ' + num(s.c) + ' consumed · Since ' + day(since) + ', when views were first counted';
  }

  // The axes' marks up to `max`: 0, 1, 3, 10, 30…, and the first past it ends the axis.
  function ticks(max){
    var out = [0, 1], i = 0;
    while (out[out.length - 1] < max) { out.push((i % 2 ? 10 : 3) * Math.pow(10, Math.floor(i / 2))); i++; }
    return out;
  }
  // People at the same numbers, side by side: where each goes from the point they share.
  function spread(i){ var r = 8.5 * Math.sqrt(i), a = i * 2.39996; return [Math.cos(a) * r, Math.sin(a) * r]; }

  // opts: { me, selected, narrow, classOf(id) }.
  function svg(list, opts){
    if (!list.length) return '';
    var W = opts.narrow ? 440 : 1000, H = opts.narrow ? 460 : 620, L = 58, R = 24, T = 24, B = 58, IN = 18;
    var marks = ticks(list.reduce(function(m, r){ return Math.max(m, r.p, r.c); }, 3)), top = Math.log(1 + marks[marks.length - 1]);
    var x = function(v){ return L + IN + Math.log(1 + v) / top * (W - L - R - IN * 2); }, y = function(v){ return H - B - IN - Math.log(1 + v) / top * (H - T - B - IN * 2); };
    var same = {}, end = marks[marks.length - 1];
    var dots = list.map(function(r){
      var k = r.p + ' ' + r.c, o = spread(same[k] = k in same ? same[k] + 1 : 0);
      return { r: r, x: x(r.c) + o[0], y: y(r.p) + o[1] };
    });
    // Names: the chosen one's and yours, then whoever did most, where there's room.
    var boxes = dots.map(function(d){ return [d.x - 6, d.y - 6, d.x + 6, d.y + 6]; }).concat([[L, T, L + 130, y(end) + 26], [W - R - 120, y(0) - 30, W, y(0) - 6]]), free = function(b){ return !boxes.some(function(o){ return b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]; }); };
    dots.slice().sort(function(a, z){
      var first = function(d){ return d.r.id === opts.selected ? 2 : d.r.id === opts.me ? 1 : 0; };
      return first(z) - first(a) || (z.r.p + z.r.c) - (a.r.p + a.r.c);
    }).forEach(function(d){
      var w = (d.r.id === opts.me ? 3 : d.r.name.length) * 7.2, right = [d.x + 8, d.y - 8, d.x + 12 + w, d.y + 8], left = [d.x - 12 - w, d.y - 8, d.x - 8, d.y + 8];
      var must = d.r.id === opts.selected || d.r.id === opts.me;
      var fits = function(b){ return b[0] > L && b[2] < W && free(b); };
      d.left = !fits(right) && (fits(left) || right[2] > W);
      d.named = must || fits(right) || fits(left);
      if (d.named) boxes.push(d.left ? left : right);
    });
    return '<svg class="cx-svg bl-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="What each person produced against what they consumed; the same numbers are in the table below">' +
      marks.map(function(v){
        return '<path class="bl-grid" d="M' + x(v).toFixed(1) + ' ' + T + 'V' + (H - B) + 'M' + L + ' ' + y(v).toFixed(1) + 'H' + (W - R) + '"></path>' +
          '<text class="bl-tick" x="' + x(v).toFixed(1) + '" y="' + (H - B + 18) + '" text-anchor="middle">' + num(v) + '</text>' +
          '<text class="bl-tick" x="' + (L - 9) + '" y="' + (y(v) + 4).toFixed(1) + '" text-anchor="end">' + num(v) + '</text>';
      }).join('') +
      '<path class="bl-even" d="M' + x(0) + ' ' + y(0) + 'L' + x(end) + ' ' + y(end) + '"></path>' +
      '<text class="bl-side" x="' + (L + IN + 8) + '" y="' + (y(end) + 20).toFixed(1) + '">Produced more</text><text class="bl-side" x="' + (W - R - 10) + '" y="' + (y(0) - 12).toFixed(1) + '" text-anchor="end">Consumed more</text>' +
      '<text class="bl-axis" x="' + ((L + W - R) / 2) + '" y="' + (H - 12) + '" text-anchor="middle">Consumed</text>' +
      '<text class="bl-axis" transform="translate(15,' + ((T + H - B) / 2) + ') rotate(-90)" text-anchor="middle">Produced</text>' +
      dots.map(function(d){
        var r = d.r, on = r.id === opts.selected, name = r.id === opts.me ? 'You' : r.name, says = name + ': ' + num(r.p) + ' produced, ' + num(r.c) + ' consumed (' + ratio(r.p, r.c) + ')';
        return '<g class="cx-node ' + opts.classOf(r.id) + (on ? ' is-selected' : '') + '" data-id="' + esc(r.id) + '" transform="translate(' + d.x.toFixed(1) + ',' + d.y.toFixed(1) + ')" tabindex="0" role="button" aria-pressed="' + on + '" aria-label="' + esc(says) + '">' +
          '<circle class="bl-hit" r="12"></circle><circle class="cx-mark" r="5"></circle>' +
          '<text class="cx-label' + (d.named ? '' : ' is-quiet') + '" x="' + (d.left ? -10 : 10) + '" y="4" text-anchor="' + (d.left ? 'end' : 'start') + '">' + esc(name) + '</text>' +
          '<title>' + esc(says) + '</title></g>';
      }).join('') + '</svg>';
  }

  // What counts as each, as functions/balance.js counts it.
  var MEANS = {
    made: 'Everything someone writes or adds on BOLD.OS, one each. A change to a page counts from when it’s proposed, unless it’s declined or withdrawn. An event series counts once, not at every occurrence.',
    used: 'Everything someone else made that was on their screen for 10 seconds or that they used: copied it, opened its code, slides, paper or a link, reviewed or commented on it. Once each, however often they come back. What they made or work on themselves doesn’t count.',
    neither: 'What someone’s own agent does counts as theirs. Not counted: anything private (letters, requests, private conversations, hidden events), profiles, pages that only list things, going to meetings, and what Sofya writes by itself.'
  };
  // Every way, with its numbers, and everyone as a table.
  function waysHtml(title, means, ways, of){
    return '<section class="bl-ways"><h4>' + title + '</h4><p class="bl-means">' + means + '</p><dl>' + ways.map(function(w){ var n = of[w[0]] || 0; return '<div' + (n ? '' : ' class="is-none"') + '><dt>' + esc(w[1]) + '</dt><dd>' + num(n) + '</dd></div>'; }).join('') + '</dl></section>';
  }
  function detailsHtml(b, list, selected, hrefOf){
    if (!list.length) return '';
    var one = list.filter(function(r){ return r.id === selected; })[0], of = one ? [one] : list, made = {}, used = {}, s = sums(of);
    of.forEach(function(r){
      Object.keys(r.made).forEach(function(k){ made[k] = (made[k] || 0) + r.made[k]; });
      Object.keys(r.used).forEach(function(k){ used[k] = (used[k] || 0) + r.used[k]; });
    });
    var link = function(r){ var h = hrefOf(r.id); return h ? '<a href="' + esc(h) + '">' + esc(r.name) + '</a>' : esc(r.name); };
    return '<div class="md-group"><h3>' + (one ? link(one) : 'Everyone shown') + ' <span class="proj-meta">' + esc(ratio(s.p, s.c)) + '</span></h3>' +
      '<div class="bl-cols">' + waysHtml('Produced: ' + num(s.p), MEANS.made, b.made, made) + waysHtml('Consumed: ' + num(s.c), MEANS.used, b.used, used) + '</div>' +
      '<p class="bl-means">' + MEANS.neither + '</p></div>' +
      '<details class="bl-table"><summary>As a table</summary><div class="cx-scroll"><table><thead><tr><th scope="col">Name</th><th scope="col">Produced</th><th scope="col">Consumed</th><th scope="col">Ratio</th></tr></thead><tbody>' +
      list.map(function(r){ return '<tr><th scope="row">' + link(r) + '</th><td>' + num(r.p) + '</td><td>' + num(r.c) + '</td><td>' + esc(ratio(r.p, r.c)) + '</td></tr>'; }).join('') + '</tbody></table></div></details>';
  }
  // Whose each colour is. groups: [[class, label]].
  function legendHtml(groups){
    return '<div class="cx-bar cx-legend"><div class="cx-bar-row"><span class="cx-bar-label">Who</span><span class="cx-bar-items">' + groups.map(function(g){
      return '<span class="cx-key"><svg class="cx-icon ' + g[0] + '" viewBox="-7 -7 14 14" aria-hidden="true"><circle class="cx-ring' + (g[0] === 'is-outside' ? ' is-outside' : '') + '" r="5"></circle></svg>' + esc(g[1]) + '</span>'; }).join('') + '</span></div></div>';
  }
  window.BoldBalance = { legendHtml: legendHtml, rows: rows, ratio: ratio, summary: summary, ticks: ticks, svg: svg, detailsHtml: detailsHtml };
})();
