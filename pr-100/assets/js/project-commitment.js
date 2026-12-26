// Shared by the proposal, membership callables and the project forms.
(function(){
  const roles = ['Leader', 'Contributor', 'Advisor', 'Supervisor'];
  function issue(value){
    if (!Array.isArray(value?.roles) || !value.roles.length ||
        value.roles.some(role => !roles.includes(role)) || new Set(value.roles).size !== value.roles.length)
      return 'Choose one or more project roles.';
    if (!Number.isFinite(value.hoursPerWeek) || value.hoursPerWeek < 0)
      return 'Enter your total hours per week as a non-negative number.';
    return '';
  }
  function required(value, error){
    const message = issue(value);
    if (message) throw error('invalid-argument', message);
    return {roles: roles.filter(role => value.roles.includes(role)), hoursPerWeek: value.hoursPerWeek};
  }
  const model = {roles, issue, required};
  if (typeof module === 'object' && module.exports) module.exports = model;
  else window.BoldCommitment = model;
})();
