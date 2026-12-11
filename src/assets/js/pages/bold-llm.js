// BOLD LLM (bold-llm.html): Sofya and how to use it (#sofya), and its experiments (#experiments): for now Sofya's trial
// (experiment-sofya.html), open to whoever may edit Agents.
(function(){
  var tabs = document.getElementById('llmTabs');
  if (!tabs) return;
  Array.prototype.forEach.call(document.querySelectorAll('pre[data-copy]'), function(p){
    var box = document.createElement('div');
    box.innerHTML = BOLD.copyBoxHtml(p.textContent);
    p.replaceWith(box.firstChild);
  });
  function show(){
    var on = location.hash === '#experiments' ? 'experiments' : 'sofya';
    Array.prototype.forEach.call(tabs.children, function(a){
      var is = a.getAttribute('href') === '#' + on;
      a.classList.toggle('is-current', is);
      if (is) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    Array.prototype.forEach.call(document.querySelectorAll('.llm-panel'), function(s){ s.hidden = s.id !== on; });
  }
  tabs.addEventListener('click', function(e){
    var a = e.target.closest('.guide-tab');
    if (!a) return;
    e.preventDefault();
    history.replaceState(history.state, '', a.getAttribute('href'));
    show();
  });
  window.addEventListener('hashchange', show);
  show();
  // Sofya's trial: greyed out, with why, for whoever can't open it.
  BOLD.onAccess(function(){
    var can = BOLD.can('agents', 'edit'), why = BOLD.cannotReason('agents', 'edit');
    Array.prototype.forEach.call(document.querySelectorAll('[data-trial]'), function(a){
      a.classList.toggle('is-disabled', !can);
      if (can) { a.removeAttribute('aria-disabled'); a.removeAttribute('title'); a.removeAttribute('tabindex'); }
      else { a.setAttribute('aria-disabled', 'true'); a.setAttribute('title', why); a.setAttribute('tabindex', '-1'); }
    });
  });
  document.addEventListener('click', function(e){ var a = e.target.closest('[data-trial][aria-disabled="true"]'); if (a) e.preventDefault(); });
})();
