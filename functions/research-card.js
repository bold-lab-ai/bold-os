'use strict';
// Private research links. Only neutral card text is visible outside the team.
const key = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
async function researchCard(tx, ref, ws, project, email, request){
  const r = request;
  if (!project?.member || !project.active || !ws.work?.on || !key(r?.plan) ||
      !['get','create','attach','sync'].includes(r.action) || typeof r.agent !== 'boolean') return null;
  const mode = project.agentParticipation.board;
  if (r.agent && (mode === 'human_only' || (r.action !== 'get' && mode !== 'collaborative'))) return null;
  if (r.action !== 'get' && !project.manager) return null;
  const link = ref.collection('logbookLinks').doc(r.plan);
  const prior = (await tx.get(link)).data();
  const cards = ref.collection('work');
  if (!prior && ['get','sync'].includes(r.action)) return {linked:false};
  if (r.action==='attach' && (!key(r.card) || (prior && prior.card!==r.card))) return null;
  const card = prior ? cards.doc(prior.card) : r.action==='attach' ? cards.doc(r.card) : cards.doc();
  let item = (await tx.get(card)).data();
  const now=Date.now();
  if (!item && !prior && r.action==='create'){
    item={title:'Research task',kind:'request',column:'todo',notes:'',assignees:[],assigneeEmails:[],
      links:[],announce:false,by:{email,name:''},at:now,movedAt:now,updatedAt:now,updatedBy:email};
    tx.create(card,item);
  }
  if (!item || item.archived) return null;
  if (!prior) tx.create(link,{card:card.id,by:email,at:now,agent:r.agent});
  if (r.action==='sync'){
    if (!['open','converted','invalidated','finished','ready','in_progress'].includes(r.state) ||
        !Number.isSafeInteger(r.revision) || r.revision<1 || !key(r.record)) return null;
    if (prior.record===r.record && prior.revision>r.revision) return null;
    if (prior.record && prior.record!==r.plan && prior.record!==r.record) return null;
    if (prior.record!==r.record || prior.revision!==r.revision){
      tx.update(link,{record:r.record,revision:r.revision,state:r.state,updatedAt:now,updatedBy:email,agent:r.agent});
    }
  }
  return {linked:true,card:card.id,column:item.column,assignees:item.assigneeEmails||[],
    milestone:ws.work.milestones?.find(m=>m.id===item.milestone)?.name||'',
    researchState:r.action==='sync'?r.state:prior?.state||''};
}
module.exports={researchCard};
