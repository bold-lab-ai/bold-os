// What you can do with text you've selected, as buttons above it, on any page: Comment on a guide or the BOLDiquette
// (comments.js), Ask Sofya to change it anywhere (change-request.js). One bar for all of them.
// BoldSelect.add(key, { label, icon (SVG), order?, of(selection, range) → what it's about, or null: not here, go(that) }):
// the same key again replaces it. BoldSelect.hide().
window.BoldSelect = (function(){
  var acts = {}, bar = null, timer = null;
  function hide(){ if (bar) { bar.remove(); bar = null; } }
  function show(){
    hide();
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) return;
    var range = sel.getRangeAt(0), here = [];
    Object.keys(acts).forEach(function(k){
      var about = null;
      try { about = acts[k].of(sel, range); } catch (e){ console.error('[BOLD Select] ' + k + ' failed', e); }
      if (about) here.push({ act: acts[k], about: about });
    });
    if (!here.length) return;
    here.sort(function(a, b){ return (a.act.order || 0) - (b.act.order || 0); });
    bar = document.createElement('div');
    bar.className = 'sel-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'The text you selected');
    here.forEach(function(x){
      var b = document.createElement('button');
      b.type = 'button'; b.innerHTML = x.act.icon + BOLD.escapeHtml(x.act.label);
      b.addEventListener('click', function(){ hide(); window.getSelection().removeAllRanges(); x.act.go(x.about); });
      bar.appendChild(b);
    });
    bar.addEventListener('mousedown', function(e){ e.preventDefault(); });   // the selection stays
    document.body.appendChild(bar);
    // Above its first line, or under it where there's no room (the masthead), and never off the sides.
    var box = range.getBoundingClientRect(), w = bar.offsetWidth, h = bar.offsetHeight, wide = document.documentElement.clientWidth;
    var mast = document.querySelector('.masthead'), top = box.top - h - 8, least = (mast ? Math.max(0, mast.getBoundingClientRect().bottom) : 0) + 6;
    if (top < least) top = Math.max(least, Math.min(box.bottom + 8, window.innerHeight - h - 8));
    bar.style.top = (top + window.scrollY) + 'px';
    bar.style.left = (Math.max(8, Math.min(wide - w - 8, box.left + box.width / 2 - w / 2)) + window.scrollX) + 'px';
  }
  document.addEventListener('selectionchange', function(){ clearTimeout(timer); timer = setTimeout(show, 150); });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape') hide(); });
  return { add: function(key, act){ acts[key] = act; }, hide: hide };
})();
