const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');

const script = fs.readFileSync(require.resolve('../src/assets/js/pages/problem.js'), 'utf8');
const id = 'ak-' + '3'.repeat(24);


async function page({configured=true, confirm=true, response={}, projects = [], problem = {}} = {}) {
  const {document} = parseHTML('<html><head></head><body><p id="detailMsg"></p><div id="problemBody"></div><section id="verifierStudio" hidden></section></body></html>');
  const requests = [], visits = [];
  const location = {search:'?problem='+id, hash:'#tab=releases',assign:url => visits.push(new URL(url))};
  const callable = async data => {
    if (data.action === 'projects') return {data:{items:projects}};
    if (data.action === 'get') return {data:{handoff_enabled:configured,
      problem:{id,title:'Rates & kinetics',objective:'Measure decay',stage:'open',papers:[],projects,arena_studio_enabled:configured,...problem}}};
    assert.equal(data.action,'arena_studio');
    requests.push(JSON.parse(JSON.stringify(data)));
    if (response instanceof Error) throw response;
    return {data:{id:'a'.repeat(16),problem_id:id,project_id:data.project_id,project_board:data.project_board,
      visibility:'bold_only',title:'Rates',summary:'Measure decay',draft_yaml:'',valid:false,frozen:false,
      messages:[],missing_decisions:['metrics'],confirmed_slots:[],revision:'a'.repeat(64),...response}};
  };
  const BOLD = {getAuth:()=>true,escapeHtml:String,pencilButton:(a,off)=>"<button class=\"btn-text detail-inline-edit pencil-edit\""+(a||"")+(off?" disabled":"")+">✎</button>",titleEditButton:(a,off)=>"<button class=\"btn-text detail-inline-edit title-edit\""+(a||"")+(off?" disabled":"")+">✎</button>",can:()=>true,confirmAction:async()=>confirm,
    onBankUser:callback=>callback({uid:'test'}),onAccess:()=>{}};
  const urls = {autokaggleLiteUrl:'https://lite.example/lite'};
  const context = vm.createContext({BOLD,document,location,URL,URLSearchParams,BoldProblemCategory:require('../functions/problem-category'),
    firebase:{app:()=>({functions:()=>({httpsCallable:()=>callable})})},
    BOLDRegistryLinks:{defaults:urls,serviceUrl:v=>v,loadServiceUrls:async()=>urls},
    BoldProblemPapers:{unavailableReason:()=>''},setTimeout,clearTimeout});
  const studio = require('node:path').join(__dirname,'../src/assets/js/problem-studio.js');
  if (fs.existsSync(studio)) vm.runInContext(fs.readFileSync(studio,'utf8'),context);
  vm.runInContext(script,context);
  await new Promise(resolve=>setImmediate(resolve));
  const button = document.getElementById('addVerifier');
  return {document,requests,visits,button,launch:()=>button.onclick()};
}

test('a member opens one native workspace for the selected project without a redirect', async()=>{
  const ui=await page({projects:[{id:'robot',title:'Robot',board:'venue'}]});
  ui.document.querySelector('#verifierProject option[value="0"]').selected=true;
  await ui.launch();
  assert.deepEqual(ui.requests,[{action:'arena_studio',operation:'open',problem_id:id,project_id:'robot',project_board:'venue',payload:{}}]);
  assert.deepEqual(ui.visits,[]);
  assert.equal(ui.document.getElementById('verifierStudio').hidden,false);
  assert.match(ui.document.getElementById('verifierStudio').textContent,/BOLD only/);
  assert.equal(ui.document.querySelector('[data-studio="publish"]'),null);
});

test('disabled, archived and cancelled requests never open another site or send the brief',async()=>{
  for (const options of [{confirm:false},{configured:false},{problem:{archived:true}}]){
    const ui=await page(options);
    await ui.launch();
    assert.deepEqual(ui.requests,[]);
    assert.deepEqual(ui.visits,[]);
  }
});

test('a connection error keeps the problem and an option to retry',async()=>{
  const ui=await page({response:new Error('unavailable')});
  await ui.launch();
  assert.equal(ui.visits.length,0);
  assert.equal(ui.button.disabled,false);
  assert.ok(!ui.document.getElementById('problemBody').hidden);
  assert.match(ui.document.getElementById('detailMsg').textContent,/unavailable|try again/i);
});

test('revision and build are bound to publication, with a separate explicit confirmation',async()=>{
  const response={can_publish:true,visibility:'public',valid:true,frozen:true,spec_sha256:'b'.repeat(64),
    build:{passed:true,lock_sha256:'c'.repeat(64),checks:[]}};
  const ui=await page({response});
  await ui.launch();
  const press=ui.document.querySelector('[data-studio="publish"]');
  assert.ok(press);
  await press.onclick();
  assert.deepEqual(ui.requests[1].payload,{revision:'a'.repeat(64),spec_sha256:response.spec_sha256,lock_sha256:response.build.lock_sha256});
  assert.equal(ui.requests[1].operation,'publish');
  for (const override of [{can_publish:false},{source_changed:true},{visibility:'bold_only'},{build:null}]){
    const view=await page({response:{...response,...override}});
    await view.launch();
    assert.equal(view.document.querySelector('[data-studio="publish"]'),null);
  }
});

test('only a method problem offers the verifier editor: a benchmark and an open question show that none is required', async()=>{
  const method = await page({problem:{category:'method'}});
  assert.ok(method.button);
  assert.match(method.document.getElementById('problemBody').textContent,/No registered release/);
  for (const [problem,label] of [[{category:'benchmark',builds_benchmark:true},'Benchmark'],[{builds_benchmark:true},'Benchmark'],
      [{category:'open_question',inspiration:'Loss falls twice.'},'Open question']]) {
    const ui = await page({problem});
    assert.equal(ui.button,null);
    const text = ui.document.getElementById('problemBody').textContent;
    assert.match(text,/Verifier not required/);
    assert.equal(ui.document.querySelector('.detail-head .badge').textContent,label);
    assert.doesNotMatch(text,/No registered release/);
    assert.equal(ui.document.getElementById('toggleReminder'),null);
  }
  const open_question = await page({problem:{category:'open_question',inspiration:'Loss falls twice.'}});
  assert.match(open_question.document.getElementById('problemBody').textContent,/This problem is an open question\. A verifier is not required\./);
});


test('review shows the saved YAML before freezing and keeps unsaved edits on conflict',async()=>{
  const ui=await page({response:{valid:true,draft_yaml:'title: Test',spec_sha256:'c'.repeat(64)}});
  await ui.launch();
  const control=name=>ui.document.querySelector('[data-studio="'+name+'"]');
  assert.ok(!control('freeze'));
  await control('review').onclick();
  assert.ok(control('freeze'));
  const yaml=ui.document.getElementById('vsYaml');
  yaml.value='title: Unsaved';
  await control('freeze').onclick();
  assert.equal(ui.requests.length,1);
  assert.match(ui.document.getElementById('vsStatus').textContent,/edited contract/);
  assert.equal(yaml.value,'title: Unsaved');
});

test('a checked verifier reports its actual status on return without claiming research validation',async()=>{
  const ui=await page({response:{frozen:true,valid:true,spec_sha256:'b'.repeat(64),
    build:{passed:true,lock_sha256:'c'.repeat(64),checks:[]}}});
  await ui.launch();
  await ui.document.querySelector('[data-studio="back"]').onclick();
  assert.match(ui.document.getElementById('problemBody').textContent,/Checks passed · BOLD only/);
  assert.equal(ui.document.getElementById('verifierStudio').hidden,true);
});

test('the agent choice fills an editable reply and never sends on selection',async()=>{
  const question_choices=[{label:'Allowed counts', options:[{label:'Small sweep',description:'Fast',value:'4, 8, 16',recommended:true}]}];
  const ui=await page({response:{question_choices}});
  await ui.launch();
  const option=ui.document.querySelector('[data-answer]');
  assert.ok(option);
  option.onclick();
  assert.equal(ui.document.getElementById('vsMessage').value,'4, 8, 16');
  assert.equal(ui.requests.length,1);
  assert.match(option.textContent,/Recommended/);
});
