(function(){
  const model = window.BoldCommitment;
  // `follower` (editing your own role): Follower too, which takes you off the project; '' or why it can't be chosen.
  function fields(value, legend, follower){
    return '<fieldset class="member-commitment"><legend>' + BOLD.escapeHtml(legend || 'My commitment') + '</legend><div class="commitment-roles">' +
      model.roles.map(role => '<label><input type="checkbox" value="' + role + '"' +
        (value && value.roles.includes(role) ? ' checked' : '') + '> ' + role + '</label>').join('') +
      (follower === undefined ? '' : '<label' + (follower ? ' class="is-off" title="' + BOLD.escapeHtml(follower) + '"' : '') + '><input type="checkbox" class="commitment-follower" value="Follower"' + (follower ? ' disabled' : '') + '> Follower</label>') +
      '</div>' + (follower === undefined ? '' : '<p class="commitment-follower-hint"' + (follower ? '' : ' hidden') + '>' +
        (follower ? 'You can\u2019t be only a follower: ' + BOLD.escapeHtml(follower.charAt(0).toLowerCase() + follower.slice(1)) + '.' : 'You hear of its new conversations, without being on its team.') + '</p>') +
      '<label>Total hours per week <input type="number" min="0" step="any" required value="' +
      (Number.isFinite(value?.hoursPerWeek) ? value.hoursPerWeek : '') + '"></label></fieldset>';
  }
  function read(container){
    const field = container.querySelector('.member-commitment');
    const value = {roles: Array.from(field.querySelectorAll('input:checked'), input => input.value),
      hoursPerWeek: field.querySelector('input[type=number]').valueAsNumber};
    const error = model.issue(value);
    if (error) field.querySelector(value.roles.length ? 'input[type=number]' : 'input').focus();
    return {value, error};
  }
  // The same fields open from the projects list, a project's page and invitations.
  // `o`: { lead, legend, go, cancel, required, follower }: a line above the fields, the buttons' names, and no way out but filling it in.
  function prompt(title, initial, o = {}){
    return new Promise(resolve => {
      const dialog = document.createElement('dialog');
      dialog.className = 'commitment-dialog';
      dialog.setAttribute('aria-labelledby', 'commitment-heading');
      dialog.innerHTML = '<form><h2 id="commitment-heading"></h2>' + (o.lead ? '<p>' + BOLD.escapeHtml(o.lead) + '</p>' : '') + fields(initial, o.legend, o.follower) +
        '<p role="alert" hidden></p><div class="event-form-actions"><button type="submit" class="btn-box is-primary">' + (o.go || 'Continue') + '</button>' +
        (o.required ? '' : '<button type="button" class="btn-box">' + (o.cancel || 'Cancel') + '</button>') + '</div></form>';
      dialog.querySelector('h2').textContent = title;
      // Follower goes with no other role, nor hours. → resolves {follower: true}
      const follower = dialog.querySelector('.commitment-follower');
      if (follower && !follower.disabled) follower.onchange = () => {
        const on = follower.checked;
        dialog.querySelectorAll('.commitment-roles input').forEach(i => { if (i !== follower) { if (on) i.checked = false; i.disabled = on; } });
        const hours = dialog.querySelector('input[type=number]');
        hours.disabled = on; hours.closest('label').hidden = on;
        dialog.querySelector('.commitment-follower-hint').hidden = !on;
      };
      let done = false;
      function finish(value){
        done = true;
        dialog.close();
        dialog.remove();
        resolve(value);
      }
      dialog.querySelector('form').onsubmit = event => {
        event.preventDefault();
        if (follower && follower.checked) return finish({follower: true});
        const result = read(dialog);
        if (result.error) {
          const alert = dialog.querySelector('[role=alert]');
          alert.textContent = result.error; alert.hidden = false;
          return;
        }
        finish(result.value);
      };
      const cancel = dialog.querySelector('button[type=button]');
      if (cancel) cancel.onclick = () => finish(null);
      dialog.oncancel = event => { event.preventDefault(); if (!o.required) finish(null); };
      // Escape pressed twice closes a dialog whatever `cancel` says: a required one comes back.
      dialog.addEventListener('close', () => { if (o.required && !done) dialog.showModal(); });
      document.body.appendChild(dialog);
      dialog.showModal();
    });
  }
  window.BoldCommitmentForm = {fields, read, prompt};
})();
