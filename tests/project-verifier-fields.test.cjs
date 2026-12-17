const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {window:{BoldProjectVerifiers}} = vm.runInNewContext(
  fs.readFileSync(require.resolve('../src/assets/js/project-verifiers.js'),'utf8')+';({window})',
  {window:{}}
);
const read = (...args) => JSON.parse(JSON.stringify(BoldProjectVerifiers.readPlan(...args)));

test('linked mode requires a release and omits deferral drafts', () => {
  assert.ok(read(false, [], 'Earlier reason', 'Week 3').error);
  assert.deepEqual(read(false, ['p1-v2', 'p2-v1'], 'Earlier reason', 'Week 3').plan,
    {mode:'linked', releaseIds:['p1-v2','p2-v1']});
});

test('deferral requires both fields, accepts approximate timing and ignores inactive selections', () => {
  assert.equal(read(true, [], '  ', 'Q1').field,'pfVerifierReason');
  assert.equal(read(true, [], 'Dataset pending', '  ').field,'pfVerifierExpected');
  assert.deepEqual(read(true, ['p1-v2'], '  Dataset pending  ', ' by Q1 ').plan,
    {mode:'deferred',reason:'Dataset pending',expectedOnboarding:'by Q1'});
});

test('a benchmark project submits only its purpose even with earlier draft selections', () => {
  assert.deepEqual(read(false, [], '', '', true), {plan:{mode:'benchmark'}});
  assert.deepEqual(read(true, ['p1-v2'], 'Old reason', 'Q1', true), {plan:{mode:'benchmark'}});
});

function mounted(){
  const {parseHTML} = require('linkedom');
  const page = fs.readFileSync(require.resolve('../src/pages/projects-register.html'),'utf8');
  const {document} = parseHTML(page.slice(page.indexOf('<main>')));
  const context = {document,window:{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/project-verifiers.js'),'utf8'),context);
  const form = context.window.BoldProjectVerifiers.mount(async () => ({items:[],cursor:null}));
  const mode=document.getElementById('pfVerifierMode');
  // linkedom exposes select.value as read-only; supply the browser's writable value.
  Object.defineProperty(mode,'value',{value:'linked',writable:true,configurable:true});
  const choose = value => {mode.value=value;mode.dispatchEvent(new document.defaultView.Event('change'));};
  return {document,form,mode,choose};
}
test('the open problem never locks or overrides the project verification dropdown', () => {
  const {document,form,mode,choose}=mounted();
  form.selectProblem('first',true);
  assert.equal(mode.disabled,false);assert.equal(mode.value,'linked');
  assert.equal(document.getElementById('pfVerifierPicker').hidden,false);
  assert.equal(document.getElementById('pfVerifierModeHint').hidden,false);
  assert.ok(form.read().error,'a benchmark-building problem does not supply a project verifier');
  choose('deferred');
  document.getElementById('pfVerifierReason').value='Waiting for data';
  document.getElementById('pfVerifierExpected').value='Next month';
  assert.equal(form.read().plan.mode,'deferred');
  form.selectProblem('first',true);assert.equal(mode.value,'deferred','refresh preserves the project choice');
  form.selectProblem('second',false);assert.equal(mode.value,'deferred','changing problems preserves the project choice');
  choose('benchmark');assert.equal(form.read().plan.mode,'benchmark');
});
test('verification dropdown switches paths, stays visible and preserves deferral drafts', () => {
  const {document,form,mode,choose}=mounted();form.selectProblem('ordinary',false);
  assert.equal(mode.tagName,'SELECT');assert.equal(mode.querySelectorAll('option').length,4);
  choose('deferred');assert.equal(document.getElementById('pfVerifierDeferral').hidden,false);
  document.getElementById('pfVerifierReason').value='Waiting for data';
  document.getElementById('pfVerifierExpected').value='Next month';
  assert.equal(form.read().plan.mode,'deferred');
  choose('benchmark');assert.equal(form.read().plan.mode,'benchmark');
  assert.equal(document.getElementById('pfVerifierDeferral').hidden,true);
  assert.equal(document.getElementById('pfVerifierReason').required,false);
  choose('deferred');assert.equal(form.read().plan.reason,'Waiting for data');
  choose('linked');assert.equal(document.getElementById('pfVerifierPicker').hidden,false);
  // Within the form: the form itself waits while they talk to Sofya (projects-register-talk.js).
  const hider=mode.closest('[hidden]');assert.ok(!hider||hider.id==='pgReview');
  assert.equal(document.getElementById('pfVerifierReason').value,'Waiting for data');
});

test('select-verifier mode without a selection reports an inline error instead of a plan', () => {
  const {document,form,mode,choose}=mounted();form.selectProblem('ordinary',false);
  const result=form.read();
  assert.equal(result.plan,undefined);assert.ok(result.error.startsWith('Select at least one verifier'));
  const error=document.getElementById('pfVerifierError');
  assert.equal(error.hidden,false);assert.equal(error.textContent,result.error);
  assert.equal(mode.getAttribute('aria-invalid'),'true');
  choose('benchmark');assert.equal(error.hidden,true);assert.equal(mode.hasAttribute('aria-invalid'),false);
  assert.equal(form.read().plan.mode,'benchmark');
  choose('linked');assert.ok(form.read().error);assert.equal(error.hidden,false);
});


test('open-question mode is explicit and never locks or overrides the verification dropdown', () => {
  const {document,form,mode,choose}=mounted();
  form.selectProblem('question',false,true);
  assert.equal(mode.disabled,false);assert.equal(mode.value,'linked');
  assert.equal(mode.querySelector('option[value="open_question"]').disabled,false);
  assert.ok(form.read().error,'open questions do not silently bypass an unselected verifier');
  choose('open_question');assert.equal(form.read().plan.mode,'open_question');
  assert.equal(document.getElementById('pfVerifierPicker').hidden,true);
  assert.equal(document.getElementById('pfVerifierDeferral').hidden,true);
  assert.equal(document.getElementById('pfVerifierReason').required,false);
  assert.ok(document.getElementById('pfBenchmarkHint').textContent.includes('open question'));
  choose('deferred');
  document.getElementById('pfVerifierReason').value='Designing an evaluation';
  document.getElementById('pfVerifierExpected').value='Next month';
  assert.equal(form.read().plan.mode,'deferred');
  choose('benchmark');assert.equal(form.read().plan.mode,'benchmark');
  choose('open_question');form.selectProblem('method',false,false);
  assert.equal(mode.value,'open_question','changing the problem never overwrites the project choice');
  assert.equal(mode.querySelector('option[value="open_question"]').disabled,true);
  assert.ok(form.read().error);
  choose('deferred');assert.equal(form.read().plan.reason,'Designing an evaluation');
});
