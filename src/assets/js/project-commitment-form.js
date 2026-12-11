(function(){
  const model = window.BoldCommitment;
  function fields(value, legend){
    return '<fieldset class="member-commitment"><legend>' + BOLD.escapeHtml(legend || 'My commitment') + '</legend><div class="commitment-roles">' +
      model.roles.map(role => '<label><input type="checkbox" value="' + role + '"' +
        (value && value.roles.includes(role) ? ' checked' : '') + '> ' + role + '</label>').join('') +
      '</div><label>Total hours per week <input type="number" min="0" step="any" required value="' +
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
  // `o`: { lead, legend, go, cancel, required }: a line above the fields, the buttons' names, and no way out but filling it in.
  function prompt(title, initial, o = {}){
    return new Promise(resolve => {
      const dialog = document.createElement('dialog');
      dialog.className = 'commitment-dialog';
      dialog.setAttribute('aria-labelledby', 'commitment-heading');
      dialog.innerHTML = '<form><h2 id="commitment-heading"></h2>' + (o.lead ? '<p>' + BOLD.escapeHtml(o.lead) + '</p>' : '') + fields(initial, o.legend) +
        '<p role="alert" hidden></p><div class="event-form-actions"><button type="submit" class="btn-box is-primary">' + (o.go || 'Continue') + '</button>' +
        (o.required ? '' : '<button type="button" class="btn-box">' + (o.cancel || 'Cancel') + '</button>') + '</div></form>';
      dialog.querySelector('h2').textContent = title;
      let done = false;
      function finish(value){
        done = true;
        dialog.close();
        dialog.remove();
        resolve(value);
      }
      dialog.querySelector('form').onsubmit = event => {
        event.preventDefault();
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
