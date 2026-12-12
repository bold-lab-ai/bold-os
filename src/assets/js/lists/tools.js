// The MCP tools' own (functions/collections.js): how to connect an agent, over the list; BOLD.OS's own tools (boldApi's index; they
// change in the repo), listed with the ones the lab added; and, on one's page, its inputs.
(function(){
  var esc = BOLD.escapeHtml, API = 'https://europe-west2-bold-d7ff2.cloudfunctions.net/boldApi', CODE = 'https://github.com/bold-lab-ai/bold-os/blob/main/functions/api.js';
  function day(t){ return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
  BoldLists.extend('tools', {
    above: function(el){
      if (el.firstChild) return;
      el.innerHTML = '<section class="mcp-connect" aria-labelledby="mcpConnectTitle"><h2 class="mcp-head" id="mcpConnectTitle">Connect</h2><ol class="mcp-steps">' +
        '<li>Make a token on <a href="profile.html#agents">your profile</a>, named after the agent that will use it.</li>' +
        '<li>Copy the command it shows you (only once) into a terminal: Claude Code then has these tools.</li>' +
        '<li>Any other agent: this address, with the header <code>Authorization: Bearer &lt;your token&gt;</code>.</li></ol>' +
        BOLD.copyBoxHtml(API + '/mcp') + '<a class="btn btn-primary" href="profile.html#agents">Make a token</a></section>';
    },
    meta: function(row){ return row.also ? row.says : [row.id, row.data.acting ? 'acts' : 'reads', row.data.updatedAt && 'updated ' + day(row.data.updatedAt)].filter(Boolean).join(' · '); },
    badges: function(row){ return row.also ? ['Built in'] : []; },
    also: function(){
      return fetch(API + '/').then(function(r){ return r.json(); }).then(function(d){
        return (d.tools || []).map(function(t){ return { id: t.name, title: t.name, text: t.description || '', href: CODE, says: t.acting ? 'acts, once a PI or admin approves the token' : 'reads' }; });
      });
    },
    // Only compiled, to catch mistakes: it never runs here.
    check: function(v){ try { new Function('input', 'bold', 'return (async () => {\n' + v.code + '\n})();'); return ''; } catch (e){ return 'The code doesn’t compile: ' + e.message; } },
    sections: [{ id: 'inputs', title: 'Inputs', first: true, draw: function(el, x){
      var input = x.input || {}, keys = Object.keys(input);
      el.innerHTML = '<div class="proj-group"><h3>' + (x.acting ? 'It acts' : 'It reads') + (keys.length ? ', given' : ', with no inputs') + '</h3>' + (keys.length ? '<ul class="tl-inputs">' + keys.map(function(k){
        var i = input[k]; return '<li><code>' + esc(k) + '</code> <span class="tl-type">' + esc(i.type || 'string') + (i.required ? ', required' : '') + '</span>' + (i.description ? '<span class="tl-desc">' + esc(i.description) + '</span>' : '') + '</li>'; }).join('') + '</ul>' : '') + '</div>';
    } }],
  });
})();
