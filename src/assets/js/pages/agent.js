// agent.html?id=<token id>: an agent someone connected to BOLD.OS (one personal API token,
// functions/api.js apiTokens 'agent'), opened from People › Personal agents: whose it is, what it may do
// (reads, or reads and acts), its token, and what it read or did in the last 90 days. Its owner,
// and PIs and admins, stop it acting or revoke it; letting it act is asked for on the profile and
// decided on Requests › Agents. Its owner, and whoever can view Agents, see it.
(function(){
  var root = document.getElementById('agent');
  if (!root || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml;
  var id = new URLSearchParams(location.search).get('id') || '';
  var call = function(data){ return firebase.app().functions('europe-west2').httpsCallable('apiTokens')(data).then(function(r){ return r.data; }); };
  var actions = document.getElementById('agentActions'), whose = document.getElementById('agentWhose');
  var a = null, last = null, busy = false;
  function when(t, time){
    if (!t) return '';
    var d = new Date(t);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + (time ? ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
  }
  function may(t){ return t.off ? 'Turned off' : t.write && t.kind === 'oauth' ? 'Reads · acts only with bold.write consent' : t.write ? 'Reads and acts' : t.act === 'open' ? 'Reads · asked to act' : 'Reads'; }

  function render(d){
    var t = d.agent;
    a = t; last = d;
    var name = t.mine ? 'Your agent' : t.owner + '’s agent';
    document.getElementById('agentName').innerHTML = esc(name) + ' <span class="type-badge">AI</span>';
    document.title = name + ' | BOLD Lab';
    BOLD.photo.mount(document.getElementById('agentPhoto'), t.ownerId, t.owner || 'Agent');
    whose.innerHTML = esc(t.label) + ' · ' + (t.mine ? '<a href="profile.html#agents">yours</a>' : t.ownerId ? '<a href="person.html?id=' + encodeURIComponent(t.ownerId) + '">' + esc(t.owner) + '</a>' : esc(t.owner));
    var off = busy ? ' disabled' : '';
    actions.innerHTML = !t.manage || t.off ? '' : (t.write ? '<button type="button" class="btn-box ag-stop"' + off + '>Stop acting</button>' : '') +
      (t.mine && !t.write && t.act !== 'open' ? '<a class="btn-box" href="profile.html#agents">Ask to let it act</a>' : '') +
      '<button type="button" class="btn-box danger ag-revoke"' + off + '>Revoke</button>';
    actions.hidden = !actions.innerHTML;
    root.innerHTML = '<dl class="ag-facts">' +
      '<dt>May</dt><dd>' + may(t) + '</dd>' +
      '<dt>Token</dt><dd><code>' + esc(t.prefix) + '…</code></dd>' +
      '<dt>Made</dt><dd>' + when(t.createdAt) + '</dd>' +
      '<dt>Last used</dt><dd>' + (t.lastUsedAt ? when(t.lastUsedAt, true) : 'Not used yet') + '</dd></dl>' +
      '<h2 class="ag-head">Activity <span class="proj-count">' + d.log.length + '</span></h2>' +
      (d.log.length ? '<ul class="ag-log">' + d.log.map(function(x){
        return '<li><span class="ag-when">' + when(x.at, true) + '</span><span class="ag-what"><strong>' + esc(x.tool) + '</strong>' + (x.args ? ' <code>' + esc(x.args) + '</code>' : '') + '</span></li>';
      }).join('') + '</ul>' : '<p class="proj-msg">Nothing in the last 90 days.</p>');
  }
  function load(){
    if (!/^[0-9a-f]{64}$/.test(id)) { root.innerHTML = '<p class="proj-msg">No such agent. <a href="people.html#agents">See every personal agent</a>.</p>'; return; }
    call({ action: 'agent', id: id }).then(render, function(err){
      console.error('[BOLD Agent] loading failed', err);
      root.innerHTML = '<p class="proj-msg">' + (err && err.code === 'functions/not-found' ? 'This agent isn’t there any more: its token was revoked. '
        : err && err.code === 'functions/permission-denied' ? 'Only its owner, and whoever can see Agents, see an agent. ' : 'Couldn’t load this agent. Try reloading the page. ') +
        '<a href="people.html#agents">See every personal agent</a>.</p>';
    });
  }
  actions.addEventListener('click', function(e){
    var b = e.target.closest('.ag-revoke, .ag-stop');
    if (!b || b.disabled || !a) return;
    var stop = b.classList.contains('ag-stop');
    BOLD.confirmAction({ always: true, title: stop ? 'Stop this agent acting?' : 'Revoke this agent’s access?', go: stop ? 'Stop acting' : 'Revoke',
      effects: [stop ? 'It still reads; acting again needs a PI’s or admin’s approval' : a.kind === 'oauth' ? 'Stop every session of this client from accessing BOLD.OS.' : 'Whatever uses the token stops working at once'] }).then(function(go){
      if (!go) return;
      busy = true; render(last);
      call({ action: stop ? 'stopAct' : 'revoke', id: id }).catch(function(err){
        console.error('[BOLD Agent] ' + (stop ? 'stopping' : 'revoking') + ' failed', err); window.alert('That didn’t work — try again.');
      }).then(function(){ busy = false; load(); });
    });
  });
  BOLD.onUser(function(user){ if (user) load(); });
})();
