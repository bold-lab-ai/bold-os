(function(root){
  'use strict';
  var stages = {implemented:'Implemented', checked:'Checked', validated:'Validated on the actual task'};

  function readPlan(deferred, ids, reason, expected, buildsBenchmark, openQuestion){
    if (openQuestion) return {plan:{mode:'open_question'}};
    if (buildsBenchmark) return {plan:{mode:'benchmark'}};
    if (!deferred) {
      if (!ids.length) return {error:'Select at least one verifier or choose another verification approach from the dropdown.', field:'pfVerifierMode'};
      if (ids.length > 100) return {error:'Choose up to 100 verifier releases.', field:'pfVerifierChoices'};
      return {plan:{mode:'linked', releaseIds:ids}};
    }
    reason = reason.trim();
    expected = expected.trim();
    if (!reason) return {error:'Explain why you will define the verifier later.', field:'pfVerifierReason'};
    if (!expected) return {error:'Give an approximate time for onboarding the verifier.', field:'pfVerifierExpected'};
    return {plan:{mode:'deferred', reason:reason, expectedOnboarding:expected}};
  }

  function mount(loadPage){
    var el = function(id){ return document.getElementById(id); };
    var field = el('pfVerifierField'), choices = el('pfVerifierChoices'), more = el('pfVerifierMore');
    var status = el('pfVerifierStatus'), mode = el('pfVerifierMode'), reason = el('pfVerifierReason'), expected = el('pfVerifierExpected');
    var validation = el('pfVerifierError');
    function clearError(){
      validation.hidden = true;validation.textContent = '';
      ['pfVerifierMode','pfVerifierChoices','pfVerifierReason','pfVerifierExpected'].forEach(function(id){el(id).removeAttribute('aria-invalid');});
    }
    choices.addEventListener('change', clearError);
    reason.addEventListener('input', clearError);
    expected.addEventListener('input', clearError);
    var hint = el('pfBenchmarkHint'), modeHint = el('pfVerifierModeHint'), selectedId = '', problemBuildsBenchmark = false, problemOpenQuestion = false;
    var generation = 0, cursor = null, loading = false, retryRefresh = false, seen = new Set();
    function showMode(){
      clearError();
      var deferred = mode.value === 'deferred', benchmark = mode.value === 'benchmark', openQuestion = mode.value === 'open_question';
      mode.querySelector('option[value="open_question"]').disabled = !problemOpenQuestion;
      el('pfVerifierPicker').hidden = mode.value !== 'linked';
      el('pfVerifierDeferral').hidden = !deferred;
      reason.required = expected.required = deferred;
      mode.disabled = false;
      mode.title = '';
      modeHint.hidden = !problemBuildsBenchmark && !problemOpenQuestion;
      modeHint.textContent = problemOpenQuestion ? 'This problem is an open question. You can choose the no-verifier option or another verification approach for this project.' : problemBuildsBenchmark ? 'The selected problem is marked as building a benchmark. Choose the verification approach for this project separately.' : '';
      hint.hidden = !benchmark && !openQuestion;
      hint.textContent = openQuestion ? 'This project explores an open question and does not require a verifier.' : 'A separate verifier is not required for this project.';
    }
    mode.addEventListener('change', showMode);
    function selectProblem(id, buildsBenchmark, isOpenQuestion){
      isOpenQuestion = !!isOpenQuestion;
      if (id === selectedId && buildsBenchmark === problemBuildsBenchmark && isOpenQuestion === problemOpenQuestion) return;
      selectedId = id; problemBuildsBenchmark = buildsBenchmark; problemOpenQuestion = isOpenQuestion;
      showMode();
    }
    function checked(){
      return Array.from(choices.querySelectorAll('input:checked'));
    }
    function addRelease(row, selected){
      if (seen.has(row.id)) return;
      seen.add(row.id);
      var label = document.createElement('label'), box = document.createElement('input');
      label.className = 'verifier-check';
      box.type = 'checkbox'; box.value = row.id; box.checked = selected.has(row.id);
      var name = document.createElement('span');
      name.textContent = row.title + ' · v' + row.version;
      box.dataset.releaseTitle = name.textContent;
      var details = document.createElement('small');
      details.textContent = [row.problem_title,stages[row.stage],row.id.slice(-40,-33)].filter(Boolean).join(' · ');
      name.append(details); label.append(box,name); choices.append(label);
    }
    async function load(refresh){
      if ((!refresh && loading) || field.disabled) return;
      var request = ++generation, pageCursor = refresh ? null : cursor;
      var previous = new Map(checked().map(function(box){return [box.value,box.dataset.releaseTitle];}));
      var missing = new Set(previous.keys()), rows = [];
      loading = true; more.disabled = true; status.textContent = 'Loading verifier releases…';
      if (refresh) choices.inert = true;
      try {
        var result;
        do {
          result = await loadPage(pageCursor);
          if (request !== generation) return;
          pageCursor = result.cursor;
          result.items.forEach(function(row){rows.push(row); missing.delete(row.id);});
        } while (pageCursor && (!rows.length || (refresh && missing.size)));
        if (refresh) { seen.clear(); choices.replaceChildren(); }
        rows.forEach(function(row){addRelease(row,previous);});
        cursor = pageCursor; retryRefresh = false;
        status.textContent = seen.size ? '' : 'No verifier releases are available yet.';
        more.textContent = 'Load more releases'; more.hidden = !cursor;
        if (refresh && missing.size) {
          var names = Array.from(missing,function(id){return previous.get(id);});
          var message = 'Removed ' + names.join(', ') + ' because the releases are no longer available. Review your selections.';
          status.textContent = message;
          return message;
        }
      } catch (err){
        if (request !== generation) return;
        retryRefresh = !!refresh;
        status.textContent = refresh ? 'Could not refresh verifier releases. Your selections are still in the form.' : 'Could not load verifier releases.';
        more.textContent = 'Try again'; more.hidden = false;
      } finally {
        if (request === generation) { loading = false; more.disabled = false; choices.inert = false; }
      }
    }
    more.addEventListener('click', function(){ load(retryRefresh); });
    function reset(enabled){
      generation++; loading = false; retryRefresh = false; cursor = null; seen.clear(); choices.replaceChildren(); choices.inert = false;
      field.disabled = !enabled; more.hidden = true; more.disabled = false;
      selectedId = ''; problemBuildsBenchmark = false; problemOpenQuestion = false; mode.value = 'linked'; reason.value = ''; expected.value = ''; showMode();
      status.textContent = enabled ? '' : 'Sign in to choose a verifier.';
      if (enabled) load();
    }
    return {
      reset:reset,
      selectProblem:selectProblem,
      refresh:function(){return load(true);},
      read:function(){
        var ids = checked().map(function(box){return box.value;});
        var result = mode.value === 'open_question' && !problemOpenQuestion
          ? {error:'Select an open-question problem to use this option, or choose another verification approach.',field:'pfVerifierMode'}
          : readPlan(mode.value === 'deferred',ids,reason.value,expected.value,mode.value === 'benchmark',mode.value === 'open_question');
        clearError();
        if (result.error) {
          validation.textContent = result.error;validation.hidden = false;
          el(result.field).setAttribute('aria-invalid','true');
        }
        return result;
      }
    };
  }
  root.BoldProjectVerifiers = {mount:mount,readPlan:readPlan};
})(window);
