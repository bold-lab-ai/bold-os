// Using Sofya (bold-llm.html, BOLD LLM until 2026-12-18): what it runs on, and how to use it. Its Experiments tab is a page
// of its own since then (sofya-experiments.html): links to it go there.
(function(){
  if (location.hash === '#experiments') { location.replace('sofya-experiments.html'); return; }
  Array.prototype.forEach.call(document.querySelectorAll('pre[data-copy]'), function(p){
    var box = document.createElement('div');
    box.innerHTML = BOLD.copyBoxHtml(p.textContent);
    p.replaceWith(box.firstChild);
  });
})();
