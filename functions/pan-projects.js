'use strict';
// Pan-projects are a collaboration kind, not a fourth research-hierarchy level.
const crypto = require('node:crypto');
const makeCard = require('./make-registered-card');
const emails = xs => [...new Set((xs || []).map(x => String(x).trim().toLowerCase()).filter(Boolean))].sort();
function channelName(raw, kind) {
  const slug = String(raw || '').trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-').replace(/^(proj-|pan-)/, '');
  const prefix = kind === 'pan' ? 'pan-' : 'proj-';
  if (!/^[a-z0-9_-]+$/.test(slug) || prefix.length + slug.length > 80) throw new Error('Use a channel name of at most 80 characters, including the prefix: letters, numbers, hyphens or underscores.');
  return prefix + slug;
}
function membership(explicit, projects) {
  const sources = {};
  emails(explicit).forEach(e => { sources[e] = ['explicit']; });
  projects.forEach(p => emails(p.members).forEach(e => { (sources[e] ||= []).push(p.id); }));
  const members=Object.keys(sources).sort();
  return {members, sources:Object.fromEntries(members.map(e=>[e,sources[e]]))};
}
function sameSources(a,b){
  const ordered = value => Object.keys(value || {}).sort().map(key => [key,[...(value[key] || [])].sort()]);
  return JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
}
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
module.exports = function createPanProjects(d) {
  const {db, error} = d;
  const stateRef = id => db.collection('panProjects').doc(id);
  const wsRef = id => db.collection('projectWorkspaces').doc(id);
  const fail = (code, text) => { throw error(code, text); };
  function idOf(id) { if (!/^[A-Za-z0-9_-]{1,100}$/.test(id || '')) fail('invalid-argument','Choose a project.'); return id; }
  async function record(id) {
    const s = await db.collection('projects').doc(idOf(id)).get();
    if (!s.exists) fail('not-found','This project is not available. Only projects outside a venue are supported for conversion in this version.');
    return s;
  }
  async function active(list, existing=[]) {
    const out=[];
    for (const email of emails(list)) {
      const m=await db.collection('members').doc(email).get();
      // Legacy workspace membership predates registration. Retain that access only;
      // a missing profile must never confer new explicit or inherited access.
      if (m.exists ? !m.data().deactivated && !m.data().disabled : existing.includes(email)) out.push(email);
    }
    return out;
  }
  async function linksFor(ids, email, target, oldLinks) {
    if (!Array.isArray(ids) || ids.length>20 || new Set(ids).size!==ids.length) fail('invalid-argument','Choose up to 20 different projects.');
    const out=[];
    for(const id of ids) {
      if(id===target) fail('invalid-argument','A pan-project cannot link to itself.');
      const c=(await record(id)).data();
      await d.requireSees(email,id);
      if(c.projectKind==='pan') fail('invalid-argument','Link normal projects; nested pan-projects are not supported.');
      if(c.proposal && c.proposal.status!=='approved') fail('failed-precondition','A linked project must be approved.');
      if(!oldLinks.includes(id) && !await d.canEdit(email,c)) fail('permission-denied','A new link needs an editor of both projects. Ask a project lead or PI to link it.');
      const w=(await wsRef(id).get()).data() || {};
      out.push({id,title:c.title,members:await active(d.projectMembers(c,w.joined))});
    }
    return out;
  }
  async function prepare(email, a) {
    const create=a.operation==='create', id=idOf(a.id);
    const saved=await stateRef(id).get(), s=saved.data() || {};
    const cs=create ? await db.collection('projects').doc(id).get() : await record(id);
    if(create && cs.exists) fail('already-exists','This project already exists. Open it instead of creating it again.');
    const c=create ? {} : cs.data(), w=(await wsRef(id).get()).data() || {};
    if(!create) { await d.requireSees(email,id); if(!await d.canEdit(email,c)) fail('permission-denied','Only project editors can change its kind or links.'); }
    if(c.proposal && c.proposal.status!=='approved') fail('failed-precondition','Wait until the project is approved.');
    const kind=a.kind;
    if(!['normal','pan'].includes(kind) || create && kind!=='pan') fail('invalid-argument','Choose a normal project or pan-project.');
    const title=create ? String(a.title || '').trim() : c.title;
    const abstract=create ? String(a.abstract || '').trim() : c.abstractText || '';
    if(create && (!title || title.length>200 || !abstract || abstract.length>5000)) fail('invalid-argument','Give a title and a description (at most 5,000 characters).');
    const oldKind=c.projectKind==='pan'?'pan':'normal';
    const ids=kind==='pan' ? a.linkedProjectIds===undefined ? s.links || [] : a.linkedProjectIds : [];
    const links=await linksFor(ids,email,id,s.links || []);
    let explicit=emails(create ? [] : d.projectMembers(c,w.joined));
    if(explicit.length>100) fail('invalid-argument','Choose at most 100 additional people.');
    const base=create ? [email] : oldKind==='normal' ? emails((w.members || []).concat(d.projectMembers(c,w.joined))) : d.projectMembers(c,[]);
    if(oldKind==='pan' && kind==='normal') explicit=emails(d.projectMembers(c,w.joined));
    if (!create && oldKind === 'normal' && kind === 'pan' && !(await db.collection('panProjects').where('links','array-contains',id).get()).empty) fail('failed-precondition','Unlink this project from its existing pan-projects before converting it; nested pan-projects are not supported.');
    explicit=await active(base.concat(explicit),emails(w.members));
    const effective=membership(explicit,links);
    let name;
    try{name=channelName(create ? a.channelName || title.toLowerCase().replace(/[^a-z0-9_-]+/g,'-') : a.channelName === undefined ? c.slackChannel || '' : a.channelName,kind);}catch(e){fail('invalid-argument',e.message);}
    let channelId=s.channelId || w.slackChannelId || '';
    if(!channelId && !create) channelId=await d.resolve(String(c.slackChannel || '').replace(/^#/,'')) || '';
    if(!create && !channelId) fail('failed-precondition','The existing channel cannot be found. No replacement channel will be created.');
    let currentName='';
    if(channelId) {
      const info=await d.slack('conversations.info',{channel:channelId});
      currentName=info.channel?.name || '';
      if(!info.ok || !info.channel || !info.channel.is_private) fail('failed-precondition','The linked Slack channel must be accessible and private.');
    }
    const taken=await d.resolve(name);
    if(taken && taken!==channelId) fail('already-exists','That Slack channel name is already in use. Choose a different name.');
    const oldMembers=emails(w.members), add=effective.members.filter(e=>!oldMembers.includes(e)), remove=oldMembers.filter(e=>!effective.members.includes(e));
    // Admins and bots keep the workspace's existing exceptions.
    const exempt=await d.exempt();
    const removed=remove.filter(e=>!exempt.includes(e));
    const plan={id,create,kind,oldKind,title,abstract,name,channelId,currentName,links:ids,explicit,members:effective.members,sources:effective.sources,
      add,remove:removed,removedProjects:(s.links || []).filter(x=>!ids.includes(x)),version:s.version || 0};
    plan.confirmation=digest(plan);
    return plan;
  }
  async function slackOK(method,args,accepted=[]) {
    const r=await d.slack(method,args);
    if(!r.ok && !accepted.includes(r.error)) fail('failed-precondition','Slack could not finish the change ('+(r.error || 'unknown error')+'). No replacement channel was created. Retry from the project page.');
    return r;
  }
  async function apply(email,a) {
    // Completed request receipts make a lost reply safe to retry without replaying Slack.
    const receipt=a.confirmation && await db.collection('panProjectReceipts').doc(a.confirmation).get();
    if(receipt && receipt.exists && receipt.data().by===email) return receipt.data().result;
    const p=await prepare(email,a);
    if(!a.confirmation || a.confirmation!==p.confirmation) fail('failed-precondition','The project or its membership changed. Preview and confirm the effects again.');
    await db.runTransaction(async tx=>{
      const r=stateRef(p.id), snap=await tx.get(r), s=snap.data() || {};
      if((s.version || 0)!==p.version || s.busyUntil>Date.now()) fail('aborted','Another change is in progress. Reload and try again.');
      tx.set(r,{busyUntil:Date.now()+120000},{merge:true});
    });
    try {
      if(p.create) {
        const pending=(await stateRef(p.id).get()).data();
        p.channelId=pending.channelId || '';
        if(!p.channelId) {
          const made=await slackOK('conversations.create',{name:p.name,is_private:true});
          if(!made.channel?.id) fail('internal','Slack did not return a channel ID.');
          p.channelId=made.channel.id;
          await stateRef(p.id).set({channelId:p.channelId},{merge:true});
          d.invalidate();
        }
      }
      await stateRef(p.id).set({channelId:p.channelId},{merge:true});
      const info=await slackOK('conversations.info',{channel:p.channelId});
      if(info.channel.name!==p.name) await slackOK('conversations.rename',{channel:p.channelId,name:p.name});
      d.invalidate();
      // Add first, remove second, only after a successful rename. Persist partial failures.
      const currentIds = new Set(); let cursor='';
      do { const page=await slackOK('conversations.members',{channel:p.channelId,limit:200,...(cursor?{cursor}:{})});
        (page.members || []).forEach(id=>currentIds.add(id));cursor=page.response_metadata?.next_cursor || '';
      } while(cursor);
      for(const e of p.members) {
        const uid=await d.slackId(e);
        if(!uid) fail('failed-precondition','A member has no Slack account. Fix their profile and retry.');
        if (!currentIds.has(uid)) await slackOK('conversations.invite',{channel:p.channelId,users:uid},['already_in_channel']);
      }
      for(const e of p.remove) {
        const uid=await d.slackId(e);
        if(uid) await slackOK('conversations.kick',{channel:p.channelId,user:uid},['not_in_channel','user_not_in_channel']);
      }
      const result={id:p.id,kind:p.kind,channel:'#'+p.name,channelId:p.channelId,url:'project.html#id='+encodeURIComponent(p.id)};
      const batch=db.batch();
      const cr=db.collection('projects').doc(p.id);
      if(p.create) {
        const c=makeCard({email,name:await d.name(email)},{title:p.title,abstractText:p.abstract,slackChannel:'#'+p.name});delete c.id;
        batch.create(cr,{...c,projectKind:'pan',proposal:{status:'approved',more:false,by:email,at:Date.now()},setUpDocs:false,announce:false,setUpSkipped:['docs','repo','meeting','announce']});
      } else batch.update(cr,{projectKind:p.kind,slackChannel:'#'+p.name,updatedAt:Date.now()});
      // Only explicit people are joined; inherited people can never become sticky joins.
      const card=p.create?{submittedBy:{email}}:(await cr.get()).data();
      const own=d.projectMembers(card,[]);
      batch.set(wsRef(p.id),{...(p.create?{noDocs:true,cardId:p.id,title:p.title,createdAt:Date.now(),group:'planned'}:{}),
        slackChannel:'#'+p.name,slackChannelId:p.channelId,members:p.members,
        ...(p.create ? {joined:[]} : p.oldKind==='normal' && p.explicit.some(e=>!own.includes(e)) ? {joined:d.arrayUnion(...p.explicit.filter(e=>!own.includes(e)))} : {}),
        panInherited:p.kind==='pan'?p.members.filter(e=>!p.explicit.includes(e)):[],updatedAt:Date.now()},{merge:true});
      batch.set(stateRef(p.id),{kind:p.kind,links:p.links,explicit:p.explicit,channelId:p.channelId,sources:p.sources,
        version:p.version+1,busyUntil:0,error:'',updatedAt:Date.now()},{merge:true});
      batch.set(db.collection('panProjectReceipts').doc(a.confirmation),{by:email,result});
      await batch.commit();return result;
    } catch(e) {
      await stateRef(p.id).set({busyUntil:0,error:e.message,updatedAt:Date.now()},{merge:true});throw e;
    }
  }
  async function snapshot(email,id) {
    const c=(await record(id)).data();await d.requireSees(email,id);
    const w=(await wsRef(id).get()).data() || {}, s=(await stateRef(id).get()).data() || {};
    const containers=[], sees=x=>d.requireSees(email,x).then(()=>true,()=>false);
    // Its linked projects by name, for whoever sees them: the page shows them without the whole list (choices).
    const linked=await Promise.all((s.links || []).map(async x=>{const p=await sees(x) && (await db.collection('projects').doc(x).get()).data();return {id:x,title:p?p.title || 'Untitled':''};}));
    for(const x of (await db.collection('panProjects').where('links','array-contains',id).get()).docs){try{await d.requireSees(email,x.id);const p=await record(x.id);containers.push({id:x.id,title:p.data().title});}catch{}}
    return {containers,linked,id,kind:c.projectKind==='pan'?'pan':'normal',channel:c.slackChannel || '',channelId:s.channelId || w.slackChannelId || '',links:s.links || [],
      explicit:emails(d.projectMembers(c,w.joined)),members:w.members || [],sources:s.sources || {},error:s.error || '',canEdit:await d.canEdit(email,c)};
  }
  // What a pan-project may link to: read only when its links are being chosen. Each looked up at the same time.
  async function choices(email) {
    const open=(await db.collection('projects').get()).docs.filter(r=>{
      const c=r.data();
      // Older projects predate proposals and are already registered, as in linksFor.
      return c.projectKind!=='pan' && !(c.proposal && c.proposal.status!=='approved');
    });
    const list=(await Promise.all(open.map(async r=>{
      try{await d.requireSees(email,r.id);}catch{return null;}
      return {id:r.id,title:r.data().title || 'Untitled',canLink:await d.canEdit(email,r.data())};
    }))).filter(Boolean);
    // people: for pages open from before 2026-12-12; preview names whoever it adds and removes (names).
    return {projects:list.sort((a,b)=>a.title.localeCompare(b.title)),people:[]};
  }
  // The names of whoever a change adds or removes, to confirm it with: only for whoever may see People.
  async function names(email,list) {
    if(!list.length || !await d.canSeePeople(email))return [];
    return (await Promise.all(list.map(async e=>({email:e,name:((await db.collection('members').doc(e).get()).data() || {}).name || ''})))).filter(x=>x.name);
  }
  async function call(request) {
    const email=d.signedIn(request), a=request.data || {};
    if('explicitMembers' in a)fail('invalid-argument','Use People → Invite someone to add explicit project members.');
    await d.access(email,'projects',a.action==='snapshot'||a.action==='choices'?'view':'edit');
    if(a.action==='choices')return choices(email);
    if(a.action==='snapshot')return snapshot(email,idOf(a.id));
    if(a.operation==='create' && !await d.canCreate(email))fail('permission-denied','A BOLD-internal member, PI or admin must create this collaboration space.');
    if(a.action==='preview'){const p=await prepare(email,a);return {...p,names:await names(email,p.add.concat(p.remove))};}
    if(a.action==='apply')return apply(email,a);
    fail('invalid-argument','Choose snapshot, choices, preview or apply.');
  }
  async function sync(id) {
    const c=(await db.collection('projects').doc(id).get()).data(), s=(await stateRef(id).get()).data();
    if(!c || c.projectKind!=='pan' || !s || c.proposal && c.proposal.status!=='approved')return;
    if(s.busyUntil>Date.now()){await stateRef(id).set({resync:true},{merge:true});return;}
    await stateRef(id).set({resync:false},{merge:true});
    // Use a project lead as the actor; membership changes only traverse already-approved links.
    const email=c.submittedBy.email;
    try{const a={id,kind:'pan',operation:'update',linkedProjectIds:s.links};const p=await prepare(email,a);
      if(p.oldKind!=='pan')return; // A concurrent conversion must not be reversed by an old sync job.
      const w=(await wsRef(id).get()).data() || {};
      if(JSON.stringify(emails(w.members))===JSON.stringify(p.members) && sameSources(s.sources,p.sources))return;
      await apply(email,{...a,confirmation:p.confirmation});
    }catch(e){await stateRef(id).set({error:e.message,...((e.code==='aborted' || e.code==='failed-precondition' && e.message.startsWith('The project or its membership changed'))?{resync:true}:{})},{merge:true});}
  }
  async function proposalLinks(email,id,ids){ await linksFor(ids,email,id,[]);return ids; }
  return {call,sync,proposalLinks};
};
module.exports.channelName=channelName;
module.exports.membership=membership;

module.exports.sameSources=sameSources;
