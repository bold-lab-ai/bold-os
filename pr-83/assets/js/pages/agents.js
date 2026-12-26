// agents.html (Agents › Activity): every call agents made in the last 90 days, newest first, each
// naming its agent and opening its page (agent.html), through apiTokens 'activity'. Everyone's for
// whoever can view Agents (Yours on #mine); otherwise only yours. Revoking and stopping are on each agent's page.
(function(){
  var root = document.getElementById('agents');
  if (!root || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml;
  var call = function(data){ return firebase.app().functions('europe-west2').httpsCallable('apiTokens')(data).then(function(r){ return r.data; }); };
  var whoseBar = document.getElementById('agWhose');
  var canAll = false, data = null, loaded = '';
  function when(t){
    var d = new Date(t);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  function whose(){ return canAll && !/mine/.test(location.hash) ? 'everyone' : 'mine'; }

  function render(){
    whoseBar.hidden = !canAll;
    whoseBar.innerHTML = [['everyone', 'Everyone’s', '#'], ['mine', 'Yours', '#mine']].map(function(w){
      return '<a href="' + w[2] + '"' + (w[0] === whose() ? ' class="is-current" aria-current="true"' : '') + '>' + w[1] + '</a>';
    }).join(' · ');
    if (!data) { root.innerHTML = '<p class="proj-msg">Loading&hellip;</p>'; return; }
    root.innerHTML = data.log.length ? '<ul class="ag-log">' + data.log.map(function(x){
      var agent = (x.mine ? 'Your agent' : esc(x.who) + '’s agent') + ' · ' + esc(x.token);
      return '<li><span class="ag-when">' + when(x.at) + '</span><span class="ag-what"><strong>' + esc(x.tool) + '</strong>' +
        (x.args ? ' <code>' + esc(x.args) + '</code>' : '') + '<span class="ag-who">' + (x.id ? '<a href="agent.html?id=' + esc(x.id) + '">' + agent + '</a>' : agent) + '</span></span></li>';
    }).join('') + '</ul>' : '<p class="proj-msg">' + (whose() === 'mine' ? 'Your agents haven’t done anything yet. Connect one on <a href="profile.html#agents">your profile</a>.' : 'Nothing yet.') + '</p>';
  }
  function load(){
    if (loaded === whose()) { render(); return; }
    loaded = whose(); data = null; render();
    var w = loaded;
    call({ action: 'activity', all: w === 'everyone' }).then(function(d){ if (loaded === w) { data = d; render(); } })
      .catch(function(err){ console.error('[BOLD Agents] loading failed', err); loaded = ''; root.innerHTML = '<p class="proj-msg">Couldn’t load this. Try reloading the page.</p>'; });
  }
  window.addEventListener('hashchange', load);
  // Once access is known (and again as it changes).
  BOLD.onAccess(function(a){
    if (!a.e) return;
    canAll = BOLD.isFullWrite() || BOLD.can('agents', 'view');
    load();
  });
})();
