// Sofya's experiments (sofya-experiments.html; a tab of bold-llm.html until 2026-12-18): for now Unprompted Replies
// (experiment-sofya.html), open to whoever may edit Agents: greyed out, with why, for whoever can't open it.
(function(){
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
