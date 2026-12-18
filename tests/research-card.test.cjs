const {test}=require('node:test');
const assert=require('node:assert/strict');
const {researchCard}=require('../functions/research-card');

test('board participation, idempotency, conversion and preservation of manual state',async()=>{
  const rows=new Map();
  const tx={get:async ({k})=>({data:()=>rows.get(k)}),create:({k},v)=>{assert.ok(!rows.has(k));rows.set(k,v)},
    update:({k},v)=>rows.set(k,{...rows.get(k),...v})};
  const ref={collection:c=>({doc:(id='new')=>({k:c+'/'+id,id})})};
  const project={active:true,member:true,manager:true,agentParticipation:{board:'read_only'}};
  const run=(args,on=true)=>researchCard(tx,ref,{work:{on}},project,'member@example.test',{agent:true,plan:'p',...args});
  assert.equal(await run({action:'create'}),null);
  assert.equal(await run({action:'get'},false),null);
  assert.equal((await run({action:'create',agent:false})).card,'new');
  assert.equal((await run({action:'create',agent:false})).card,'new');
  assert.equal(await run({action:'attach',card:'other',agent:false}),null);
  rows.get('work/new').column='review';
  project.agentParticipation.board='collaborative';
  const update={action:'sync',state:'finished',revision:5,record:'e'};
  assert.equal((await run(update)).column,'review');
  assert.equal((await run(update)).researchState,'finished');
  assert.equal(await run({...update,revision:4}),null);
  assert.equal(rows.size,2);
  assert.equal(rows.get('work/new').announce,false);
  project.agentParticipation.board='human_only';
  assert.equal(await run({action:'get'}),null);
  project.member=false;
  assert.equal(await run({action:'get',agent:false}),null);
});
