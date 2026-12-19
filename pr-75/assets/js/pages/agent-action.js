// One thing an agent asks its person to approve (agents.js <agent-action>), by its address: agent-action.html#id=<id>.
// Where Sofya's chat (chat.bold-lab.ai) sends them, as it can't show it itself (functions/api.js).
(function(){
  'use strict';
  var box = document.getElementById('agentAction');
  function draw(){
    var id = (location.hash.match(/[#&]id=([A-Za-z0-9]+)/) || [])[1];
    box.innerHTML = id ? BOLD.agents.actionsHtml([id]) : '<p class="proj-msg">Nothing to approve here.</p>';
  }
  box.addEventListener('agent-action-none', function(){ box.innerHTML = '<p class="proj-msg">That isn’t there, or isn’t yours to decide.</p>'; });
  window.addEventListener('hashchange', draw);
  draw();
})();
