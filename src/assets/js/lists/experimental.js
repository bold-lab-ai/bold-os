// Experimental's own (functions/collections.js): the experiments that are code (src/_data/experiments.js, from experiments.json),
// listed with the ones added on the site; whether one is running; and, on its page, its service open there.
(function(){
  var esc = BOLD.escapeHtml, running = function(d){ return /^https:\/\//i.test(String(d.tryUrl || '').trim()); };
  BoldLists.extend('experimental', {
    meta: function(){ return ''; },
    badges: function(row){ return row.also ? ['Code'].concat(row.status || []) : [running(row.data) ? 'Running' : 'Not running']; },
    also: function(){
      return fetch('experiments.json?v=' + Date.now()).then(function(r){ return r.json(); }).then(function(l){
        return (l || []).map(function(x){ return { id: x.href, title: x.title, text: x.summary || '', href: x.href, status: x.status || '' }; });
      });
    },
    // The frame stays as it is while its address does: reloading it would, for some services, start over (Paralax's join link
    // takes a new seat each time).
    sections: [{ id: 'try', title: 'Try it', draw: function(el, x){
      var go = running(x) ? x.tryUrl.trim() : '';
      if (el.getAttribute('data-for') === go) return;
      el.setAttribute('data-for', go);
      el.innerHTML = go ? '<iframe class="ex-frame" src="' + esc(go) + '" title="' + esc(x.title) + '" allow="clipboard-write; microphone; camera" referrerpolicy="no-referrer"></iframe>'
        : '<p class="proj-msg">Not running right now. Whoever runs it puts its address here (Edit), and it opens on this page.</p>';
    } }],
  });
})();
