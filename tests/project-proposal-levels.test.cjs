// create_project_proposal with levels (#248): a stepping stone explores its open problem and has a
// verifier plan; a northstar or moonshot has neither and is part of projects one level up.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {createProposal} = require('../functions/project-verification-plan');

const PROBLEM = 'ak-' + 'a'.repeat(24);
function fakeDb(docs){
  const store = new Map(Object.entries(docs));
  const ref = (path) => ({path, get: async () => snap(path)});
  const snap = (path) => ({exists: store.has(path), data: () => store.get(path)});
  const db = {
    store,
    collection: (c) => ({doc: (id) => ref(c + '/' + id)}),
    runTransaction: async (fn) => {
      const writes = [];
      const out = await fn({get: async (r) => snap(r.path), set: (r, v) => writes.push([r.path, v])});
      writes.forEach(([p, v]) => store.set(p, v));
      return out;
    }
  };
  return db;
}
const error = (code, message) => Object.assign(new Error(message), {code});
const fingerprint = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const ME = 'me@example.com';
const PITCH = {problem:'P',why:'W',hard:'H',method:'M',verify:'V'};
// A stepping stone has a pitch (project-pitch.js); a moonshot or northstar an abstract.
function card(extra){
  const stone = !(extra && ((extra.level && extra.level !== 'project') || extra.projectKind === 'pan'));
  return Object.assign({title: 'T', abstractText: 'A', submittedBy: {email: ME}, proposal: {status: 'proposed', more: false}}, stone ? {pitch: PITCH} : {}, extra);
}
const world = () => fakeDb({
  ['problemBank/' + PROBLEM]: {title: 'P', archived: false},
  'projects/north': {title: 'N', level: 'northstar'},
  'projects/moon': {title: 'M', level: 'moonshot', parents: ['north']},
  'projects/stone': {title: 'S'}
});
const propose = (db, c, id = 'card-x') => createProposal({db, error, fingerprint}, {project_id: id, card: c, commitment: {roles: ['Supervisor'], hoursPerWeek: 1}}, ME, 'Me');

test('a stepping stone explores its open problem, with its verifier plan and moonshots', async () => {
  const db = world();
  await propose(db, card({openProblemId: PROBLEM, verificationPlan: {mode: 'benchmark'}, parents: ['moon'], connection: 'how'}));
  const saved = db.store.get('projects/card-x');
  assert.equal(saved.level, undefined);
  assert.deepEqual(saved.parents, ['moon']);
  assert.deepEqual(saved.problems, [PROBLEM]);
  assert.equal(saved.openProblemId, PROBLEM);
  assert.equal(saved.connection, 'how');
});

test('a moonshot is part of northstars and has no problem or verifier', async () => {
  const db = world();
  await propose(db, card({level: 'moonshot', parents: ['north']}));
  const saved = db.store.get('projects/card-x');
  assert.equal(saved.level, 'moonshot');
  assert.deepEqual(saved.parents, ['north']);
  assert.equal(saved.openProblemId, undefined);
  assert.equal(saved.verificationPlan, undefined);
  assert.equal(saved.proposal.more, false);
});

test('a northstar needs nothing above it', async () => {
  const db = world();
  await propose(db, card({level: 'northstar'}));
  assert.equal(db.store.get('projects/card-x').level, 'northstar');
});

test('what is refused', async () => {
  const cases = [
    [card({level: 'moonshot'}), 'invalid-argument', 'a moonshot part of nothing'],
    [card({level: 'moonshot', parents: ['moon']}), 'failed-precondition', 'a moonshot part of a moonshot'],
    [card({level: 'moonshot', parents: ['nowhere']}), 'failed-precondition', 'a parent that is not there'],
    [card({level: 'moonshot', parents: ['north'], openProblemId: PROBLEM}), 'invalid-argument', 'a moonshot with an open problem'],
    [card({level: 'moonshot', parents: ['north'], proposal: {status: 'proposed', more: true, gpuHours: 10}}), 'invalid-argument', 'a moonshot asking for compute'],
    [card({level: 'galaxy'}), 'invalid-argument', 'no such level'],
    [card({parents: ['moon'], verificationPlan: {mode: 'benchmark'}}), 'invalid-argument', 'a stepping stone without its problem'],
    [card({openProblemId: PROBLEM, verificationPlan: {mode: 'benchmark'}, parents: ['north']}), 'failed-precondition', 'a stepping stone part of a northstar']
  ];
  for (const [c, code, what] of cases) await assert.rejects(propose(world(), c), (e) => e.code === code, what);
});

test('pan proposals retain the normal project verification, compute, setup choices and approval state',async()=>{
 const db=world(),setup={setUpChannel:'#pan-learning',setUpMeeting:{day:'MO',time:'10:00'},setUpRepo:{template:'standard'},setUpDocs:true,setUpExperiments:true,setUpSkipped:[],announce:true};
 const c=card({...setup,projectKind:'pan',linkedProjectIds:['stone'],openProblemId:PROBLEM,verificationPlan:{mode:'benchmark'},parents:['moon'],keywords:['learning'],proposal:{status:'proposed',more:true,gpuHours:20}});
 const validatePanLinks=async(email,id,ids)=>{assert.equal(email,ME);assert.equal(id,'card-pan');return ids;};
 const deps={db,error,fingerprint,validatePanLinks};
 await createProposal(deps,{project_id:'card-pan',commitment:{roles:['Supervisor'],hoursPerWeek:1},card:c},ME,'Me');
 const saved=db.store.get('projects/card-pan');
 for(const [key,value] of Object.entries(setup))assert.deepEqual(saved[key],value);
 assert.equal(saved.projectKind,'pan');assert.equal(saved.proposal.status,'proposed');assert.equal(saved.proposal.gpuHours,20);
 assert.equal(saved.openProblemId,PROBLEM);assert.equal(saved.verificationPlan.mode,'benchmark');assert.deepEqual(saved.keywords,['learning']);
 assert.deepEqual(db.store.get('panProjects/card-pan').links,['stone']);
 await createProposal(deps,{project_id:'card-pan',commitment:{roles:['Supervisor'],hoursPerWeek:1},card:c},ME,'Me');
 await assert.rejects(createProposal(deps,{project_id:'card-pan',commitment:{roles:['Supervisor'],hoursPerWeek:1},card:{...c,linkedProjectIds:[]}},ME,'Me'),e=>e.code==='already-exists');
});
test('pan proposals cannot bypass normal scientific validation or link authorization',async()=>{
 const c=card({projectKind:'pan',linkedProjectIds:['stone'],setUpChannel:'#pan-test'});
 await assert.rejects(createProposal({db:world(),error,fingerprint,validatePanLinks:async()=>['stone']},{project_id:'card-pan',commitment:{roles:['Supervisor'],hoursPerWeek:1},card:c},ME,'Me'),e=>e.code==='invalid-argument');
 const valid={...c,openProblemId:PROBLEM,verificationPlan:{mode:'benchmark'}};
 await assert.rejects(createProposal({db:world(),error,fingerprint,validatePanLinks:async()=>{throw error('permission-denied','not an editor');}},{project_id:'card-pan',commitment:{roles:['Supervisor'],hoursPerWeek:1},card:valid},ME,'Me'),e=>e.code==='permission-denied');
});

test('a stepping stone\u2019s pitch: every piece written, its abstract the pieces joined; only a stepping stone has one', async () => {
  const db = world();
  await propose(db, card({openProblemId: PROBLEM, verificationPlan: {mode: 'benchmark'}, parents: ['moon'], abstractText: 'ignored'}));
  const saved = db.store.get('projects/card-x');
  assert.deepEqual(saved.pitch, PITCH);
  assert.equal(saved.abstractText, 'Problem and motivation\nP\n\nWhy should we solve it?\nW\n\nWhy is it hard?\nH\n\nIntuition and method\nM\n\nHow do we verify it?\nV');
  await assert.rejects(propose(world(), card({openProblemId: PROBLEM, verificationPlan: {mode: 'benchmark'}, parents: ['moon'], pitch: Object.assign({}, PITCH, {hard: ' '})})), /Why is it hard\?/);
  await assert.rejects(propose(world(), card({openProblemId: PROBLEM, verificationPlan: {mode: 'benchmark'}, parents: ['moon'], pitch: Object.assign({}, PITCH, {method: 'x'.repeat(951)})})), /at most 950/);
  await assert.rejects(propose(world(), card({level: 'moonshot', parents: ['north'], pitch: PITCH})), /Only a stepping stone has a pitch/);
});
