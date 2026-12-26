// Standalone design-review fixture. It must never talk to a live service.
(function () {
'use strict';

const $=id=>document.getElementById(id), escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nodes=[{name:'DGX A',mount:'Unreachable',mountColor:'#4f89b2',health:'Offline',disks:'Unknown · preserve /scratch',network:'No answer',fit:false,gu:['unknown','unknown','unknown','unknown','unknown','unknown','unknown','unknown']},{name:'DGX B',mount:'Mounted',mountColor:'#375f7c',health:'Thermal hold',disks:'/work 850 MB/s · /scratch 1.2 GB/s · /tmp 2.1 GB/s',network:'SSH example 2 KB/s send · 4 KB/s receive',fit:true,gu:['busy','busy','fault','free','free','busy','free','free']},{name:'DGX C',mount:'Mounted · stuck',mountColor:'#427498',health:'Shared storage hold',disks:'/work, /scratch, /tmp · not tested',network:'Responded 2 ms in fixture',fit:false,gu:['busy','busy','busy','busy','fault','fault','fault','fault']},{name:'DGX D',mount:'Not mounted',mountColor:'#9aa6ae',health:'GPU + NFS fault',disks:'/work, /scratch, /tmp · not tested',network:'Responded 2 ms in fixture',fit:false,gu:['fault','unknown','fault','fault','fault','fault','fault','fault']}];
const demoEpoch=Date.now(), HOUR=3600000;let laneHours=12;const initial=()=>[{id:'DEMO-RUN-A',owner:'Researcher A',project:'Market model',node:1,gpus:[0,1],time:'6h 12m',startedAt:demoEpoch-6.2*HOUR,status:'Running'},{id:'DEMO-RUN-B',owner:'Researcher B',project:'RL experiment',node:1,gpus:[5],time:'26h 18m',startedAt:demoEpoch-26.3*HOUR,status:'Running'},{id:'DEMO-RUN-C',owner:'Researcher C',project:'Benchmark',node:2,gpus:[0,1,2,3],time:'29h 00m',startedAt:demoEpoch-29*HOUR,status:'Running'}];let jobs=initial(),selected=1,allSelected=false,account='Not requested',accessRequest=null,requests=[],allocRequests=[],audit=[],activeAction=null;
// In production, the signed-in identity and granted role come from the verified BOLD.OS session.
const signedInSession=Object.freeze({name:'Demo administrator',membership:'BOLD Internal',initials:'DA',role:'admin'});
const adminRoles=['admin','exec','reviewer'];
const sampleIdentities={user:{name:'BOLD member A',membership:'BOLD Internal',initials:'BA'},user2:{name:'BOLD member B',membership:'BOLD Internal',initials:'BB'},user3:{name:'BOLD member C',membership:'BOLD Internal',initials:'BC'},user4:{name:'BOLD member D',membership:'BOLD Internal',initials:'BD'},user5:{name:'BOLD member E',membership:'BOLD Internal',initials:'BE'},user6:{name:'BOLD member F',membership:'BOLD Internal',initials:'BF'},user7:{name:'BOLD member G',membership:'BOLD Internal',initials:'BG'},user8:{name:'BOLD member H',membership:'BOLD Internal',initials:'BH'},user9:{name:'BOLD member I',membership:'BOLD Internal',initials:'BI'},user10:{name:'BOLD member J',membership:'BOLD Internal',initials:'BJ'},exec:{name:'Executive member',membership:'BOLD Exec',initials:'BE'},reviewer:{name:'Designated reviewer',membership:'BOLD Internal',initials:'DR'},external:{name:'External member',membership:'External',initials:'EX'}};
const roleLabels={admin:'Application admin',user:'BOLD Internal · User',user2:'BOLD Internal · User',user3:'BOLD Internal · User',user4:'BOLD Internal · User',user5:'BOLD Internal · User',user6:'BOLD Internal · User',user7:'BOLD Internal · User',user8:'BOLD Internal · User',user9:'BOLD Internal · User',user10:'BOLD Internal · User',exec:'BOLD Exec · Admin',reviewer:'Designated reviewer · Admin',external:'External · Denied'};
function canPreviewAccount(session=signedInSession){return adminRoles.includes(session.role)}
function roleForSession(session,requested){return canPreviewAccount(session)&&Object.prototype.hasOwnProperty.call(sampleIdentities,requested)?requested:session.role}
function activeRole(){return roleForSession(signedInSession,$('role').value)}
function previewing(){return activeRole()!==signedInSession.role}
const admin=()=>adminRoles.includes(activeRole());
const sessionIdentity=()=>previewing()?sampleIdentities[activeRole()]:signedInSession;
const allow=()=>activeRole()!=='external';
function renderAccountHeader(session=signedInSession){
 const selected=roleForSession(session,$('role').value),preview=selected!==session.role;
 $('identityName').textContent=session.name;$('identityGroup').textContent=session.membership;
 $('accountPreview').hidden=!canPreviewAccount(session);
 $('previewState').hidden=!preview;
 $('previewIdentity').textContent=preview?(sampleIdentities[selected]?.name||'')+' · '+roleLabels[selected]:'';
}
let released=new Set(); const gpuState=(n,i)=>released.has(n+'-'+i)?(nodes[n].fit?'free':'fault'):nodes[n].gu[i];
function log(t,actor){audit.unshift(new Date().toLocaleTimeString()+' · '+(actor||sessionIdentity().name+(admin()?' (admin)':' (member)'))+' · '+t)}function badge(s,t='neutral'){return '<span class="pill '+t+'">'+escape(s)+'</span>'}function count(state){return nodes.reduce((sum,n,k)=>sum+n.gu.filter((_,i)=>gpuState(k,i)===state).length,0)}
let mainTab='gpu',gpuTab='swimlanes',expandedCards=false;
const gpuViews=['swimlanes','nodes','efficiency','jobs','topo','schedule'],mainViews=['accounts','governance','support'];
function applyTabs(){
 $('backGpu').hidden=mainTab==='gpu';
 $('overview').hidden=mainTab!=='gpu';$('gpuTabs').hidden=mainTab!=='gpu';
 for(const id of gpuViews)$(id).hidden=mainTab!=='gpu'||gpuTab!==id;
 for(const id of mainViews)$(id).hidden=mainTab!==id;
 document.querySelectorAll('[data-main]').forEach(b=>b.setAttribute(b.getAttribute('role')==='tab'?'aria-selected':'aria-pressed',String(b.dataset.main===mainTab)));
 document.querySelectorAll('[data-gpu-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.gpuTab===gpuTab)));
}
function showMain(id){if(id==='gpu'||mainViews.includes(id)){mainTab=id;applyTabs();if(id!=='gpu')$(id).scrollIntoView({block:'start'});else $('overview').scrollIntoView({block:'nearest'})}}
function showGpu(id){if(id!=='nodes'&&gpuViews.includes(id)){mainTab='gpu';gpuTab=id;applyTabs()}}
function bindTabs(){
 document.querySelectorAll('[data-main]').forEach(b=>b.onclick=()=>showMain(b.dataset.main));
 document.querySelectorAll('[data-gpu-tab]').forEach(b=>b.onclick=()=>showGpu(b.dataset.gpuTab));
 document.querySelectorAll('aside a[href="#overview"]').forEach(a=>a.onclick=e=>{e.preventDefault();showMain('gpu');$('overview').scrollIntoView({block:'nearest'})});
}

const LOW_UTIL=5,LOW_HOURS=24;
function telemetryFor(job,gpu,now){
 if(!job||job.status!=='Running')return [];
 let value=job.id==='DEMO-RUN-B'?0:job.id==='DEMO-RUN-C'&&gpu===3?3:job.id==='DEMO-RUN-C'&&gpu===2?2:gpu%2?78:96;
 // Deliberately missing recent samples on one long-running GPU, so it cannot be flagged.
 let end=job.id==='DEMO-RUN-C'&&gpu===2?now-HOUR:now;
 return end>job.startedAt?[{start:job.startedAt,end,value}]:[];
}
function measuredNow(job,gpu,now=Date.now()){let data=telemetryFor(job,gpu,now);let last=data.at(-1);return last&&last.end>=now-60000?last.value:null}
function efficiencyAlerts(now=Date.now()){
 let flagged=[],unknown=[];
 for(const j of jobs.filter(j=>j.status==='Running')) for(const gpu of j.gpus){
  const runtime=(now-j.startedAt)/HOUR;if(runtime<LOW_HOURS)continue;
  const samples=telemetryFor(j,gpu,now).slice().sort((a,b)=>b.end-a.end);
  let cursor=now,lowStart=now,covered=0,weighted=0,windowStart=now-LOW_HOURS*HOUR;
  for(const x of samples){let a=Math.max(windowStart,j.startedAt,x.start),b=Math.min(now,x.end);if(b>a){covered+=b-a;weighted+=(b-a)*x.value}}
  if(covered+1<LOW_HOURS*HOUR){unknown.push({job:j,gpu,coverage:covered/HOUR});continue}
  // Only contiguous measured low intervals ending now qualify; any gap or high sample breaks the run.
  for(const x of samples){let a=Math.max(j.startedAt,x.start),b=Math.min(now,x.end);if(b<cursor-1||x.value>=LOW_UTIL)break;if(a<cursor){lowStart=a;cursor=a}}
  const hours=(now-lowStart)/HOUR;
  if(hours+1e-8>=LOW_HOURS)flagged.push({job:j,gpu,hours,mean:weighted/covered,current:measuredNow(j,gpu,now)});
 }
 return {flagged,unknown};
}
function renderEfficiency(){
 const {flagged,unknown}=efficiencyAlerts(),elapsed=flagged.reduce((s,x)=>s+x.hours,0);
 $('efficiencyTabCount').textContent=String(flagged.length);$('efficiencyTabCount').classList.toggle('has-flags',!!flagged.length);
 $('effSummary').innerHTML='<div><span class="caps">Allocated GPUs · flagged</span><strong>'+flagged.length+'</strong><small>24h+ continuously under 5%</small></div><div><span class="caps">Measured low-use GPU-hours</span><strong>'+elapsed.toFixed(1)+'</strong><small>recorded low-use allocation time</small></div><div><span class="caps">Insufficient telemetry</span><strong>'+unknown.length+'</strong><small>excluded from waste flags</small></div>';
 $('effRows').innerHTML=flagged.map(x=>'<tr><td><b>'+nodes[x.job.node].name+' · GPU '+x.gpu+'</b></td><td>'+escape(x.job.owner)+'<br><span class="muted">'+escape(x.job.project)+' · '+escape(x.job.id)+'</span></td><td><b>'+x.current+'%</b><br><span class="muted">24h mean '+x.mean.toFixed(1)+'%</span></td><td><b>'+x.hours.toFixed(1)+' h</b></td><td><button data-eff-review="'+x.job.id+'">'+(admin()?'Force kill':'Vote to stop')+'</button></td></tr>').join('')||'<tr><td colspan="5">No allocated GPUs meet the review threshold in this demo.</td></tr>';
 $('effCoverage').textContent=unknown.length?'Telemetry incomplete (not flagged): '+unknown.map(x=>nodes[x.job.node].name+' GPU '+x.gpu+' · '+x.coverage.toFixed(1)+'h of 24h measured').join('; ')+'.':'All long-running sample allocations have complete 24h telemetry.';
 document.querySelectorAll('[data-eff-review]').forEach(b=>b.onclick=()=>{if(admin())release(b.dataset.effReview);else voteToStop(b.dataset.effReview)});
}

function gpuGauge(value,max,label,kind='util',sampled=false,warning=false){
 const known=Number.isFinite(value),pct=known?Math.max(0,Math.min(100,value/max*100)):0;
 const tip=known?label+(sampled?' · sampled':' · sample'):'Unknown · no verified measurement';
 return '<span class="gpu-gauge '+kind+(known?(value===0?' zero':''):' missing')+(sampled?' sampled':'')+(warning?' warning':'')+'" tabindex="0" role="img" aria-label="'+escape(tip)+'" data-value="'+escape(tip)+'" title="'+escape(tip)+'"><i style="width:'+pct+'%"></i>'+(known?'':'<em>?</em>')+(warning?'<strong aria-hidden="true">!</strong>':'')+'</span>'
}
function renderAllGpuDetail(){
 $('nodeDetail').innerHTML='<div class="row between"><h2>All nodes · GPU utilisation</h2><span class="muted">32 physical GPUs · sample data</span></div><div class="all-util-grid">'+nodes.map((n,k)=>'<div class="all-util-node"><div class="row between"><h3>'+n.name+'</h3><span class="muted">'+escape(n.health)+'</span></div>'+n.gu.map((_,i)=>{let st=gpuState(k,i),j=jobs.find(x=>x.node===k&&x.gpus.includes(i)&&x.status==='Running'),v=st==='busy'?measuredNow(j,i):st==='free'?0:null;return '<div class="all-util-line"><span><i class="dot '+st+'"></i> GPU '+i+'</span><span class="all-util-owner">'+escape(j?.owner||({free:'Available',fault:'Hold',unknown:'Unknown'}[st]||'Unknown'))+'</span>'+gpuGauge(v,100,v===null?'':v+'%', 'util')+'</div>'}).join('')+'</div>').join('')+'</div><p class="muted">Unknown or held GPUs are not offered as free capacity. Select one DGX for full device details.</p>';
}

const SCHED_HORIZON=24, FAIR_TARGET=120, schedBase=Math.ceil(demoEpoch/HOUR)*HOUR;let scheduleRange=12;
const schedulerPeople=['Demo administrator','Researcher A','Researcher B','Researcher C','Researcher D'];
function eligibleDevices(){return nodes.flatMap((n,k)=>n.gu.map((_,gpu)=>({node:k,gpu,key:k+'-'+gpu})).filter(d=>n.fit&&gpuState(d.node,d.gpu)==='free'))}
function historyHours(owner){let end=Date.now(),begin=end-7*24*HOUR;return [...laneHistory,...jobs].filter(j=>j.owner===owner).reduce((sum,j)=>sum+Math.max(0,Math.min(end,j.endedAt??end)-Math.max(begin,j.startedAt))/HOUR*j.gpus.length,0)}
function fairUsed(owner){return historyHours(owner)+allocRequests.filter(r=>r.owner===owner&&r.status==='Scheduled · demo').reduce((sum,r)=>sum+r.hours*r.gpus,0)}
function fairPriority(owner){return 1/(1+fairUsed(owner)/FAIR_TARGET)}
function schedulePlace(r,devices=eligibleDevices(),existing=allocRequests){
 let first=Math.max(0,Math.ceil((r.earliest-schedBase)/HOUR)),limit=Math.min(SCHED_HORIZON-r.hours,Math.floor((r.deadline-schedBase)/HOUR)-r.hours);
 for(let h=first;h<=limit;h++){const start=schedBase+h*HOUR,end=start+r.hours*HOUR;
 for(let k=0;k<nodes.length;k++){if(r.node!=='Any eligible node'&&r.node!==nodes[k].name)continue;
 const free=devices.filter(d=>d.node===k&&!existing.some(x=>x!==r&&x.status==='Scheduled · demo'&&x.start<end&&x.end>start&&x.devices.includes(d.key)));
 if(free.length>=r.gpus)return {start,end,devices:free.slice(0,r.gpus).map(d=>d.key),actualNode:nodes[k].name};}}
 return null
}
let schedulingTrace=[];
function scheduleQueue(){
 const waiting=allocRequests.filter(r=>r.status==='Queued');schedulingTrace=[];
 while(waiting.length){
 waiting.sort((a,b)=>fairPriority(b.owner)-fairPriority(a.owner)||a.submitted-b.submitted);
 const r=waiting.shift(),score=fairPriority(r.owner),placement=schedulePlace(r);
 if(placement){Object.assign(r,placement,{status:'Scheduled · demo',assignedPriority:score});schedulingTrace.push({r,score,reason:'Earliest compatible slot; no GPU overlap'});log('Automatically scheduled '+r.project+' · '+r.actualNode+' · '+r.gpus*r.hours+' GPU-hours','Scheduler (automatic)')}
 else{schedulingTrace.push({r,score,reason:'No compatible capacity within requested window; remains queued'})}
 }
}
function utc(t){return new Date(t).toISOString().slice(0,16).replace('T',' ')+' UTC'}
function inputUtc(t){return new Date(t).toISOString().slice(0,16)}
function demoReservations(){return [
 {owner:'Researcher A',project:'Model validation',node:'DGX B',gpus:2,hours:3,earliest:schedBase+HOUR,deadline:schedBase+9*HOUR,submitted:demoEpoch-3,status:'Queued'},
 {owner:'Researcher D',project:'Ablation study',node:'Any eligible node',gpus:2,hours:4,earliest:schedBase+2*HOUR,deadline:schedBase+12*HOUR,submitted:demoEpoch-2,status:'Queued'},
 {owner:'Researcher C',project:'Benchmark follow-up',node:'Any eligible node',gpus:4,hours:6,earliest:schedBase+8*HOUR,deadline:schedBase+24*HOUR,submitted:demoEpoch-1,status:'Queued'},
 {owner:'Researcher B',project:'Distributed training',node:'Any eligible node',gpus:8,hours:2,earliest:schedBase,deadline:schedBase+12*HOUR,submitted:demoEpoch,status:'Queued'}
 ]}
function renderAllocation(){
 document.querySelectorAll('[data-schedule-range]').forEach(b=>{b.setAttribute('aria-pressed',String(Number(b.dataset.scheduleRange)===scheduleRange));b.onclick=()=>{scheduleRange=Number(b.dataset.scheduleRange);renderAllocation()}});
 const dev=eligibleDevices(),scheduled=allocRequests.filter(r=>r.status==='Scheduled · demo'),waiting=allocRequests.filter(r=>r.status==='Queued');
 $('scheduleKpis').innerHTML='<div><span class="caps">Eligible now</span><strong>'+dev.length+' / 32</strong><small>Current eligible capacity</small></div><div><span class="caps">Projected GPU-hours</span><strong>'+scheduled.reduce((v,r)=>v+r.gpus*Math.max(0,Math.min(r.end,schedBase+scheduleRange*HOUR)-Math.max(r.start,schedBase))/HOUR,0).toFixed(0)+'</strong><small>Next '+scheduleRange+' hours · estimated</small></div><div><span class="caps">Queued</span><strong>'+waiting.length+'</strong><small>Waiting for compatible slots</small></div>';
 const next=scheduled.slice().sort((a,b)=>a.start-b.start)[0];
 $('schedulerNext').innerHTML='<div class="scheduler-next"><div><span class="caps">Next planned dispatch</span><h3>'+(next?escape(next.owner+' · '+next.project):'Waiting for compatible work')+'</h3><p>'+(next?escape(next.actualNode)+' · GPU '+next.devices.map(x=>x.split('-')[1]).join(', ')+' · '+utc(next.start)+' → '+utc(next.end):'No planned start yet.')+'</p><small>'+(next?'Selected automatically; priority at placement '+Math.round((next.assignedPriority??fairPriority(next.owner))*100)+'/100. Dispatch requires real-time eligibility verification.':'Reconsider on resource or queue changes.')+'</small></div><div><span class="caps">Next queue decision</span><h3>'+(waiting.length?escape(waiting.slice().sort((a,b)=>fairPriority(b.owner)-fairPriority(a.owner)||a.submitted-b.submitted)[0].project):'Queue clear')+'</h3><p>'+(waiting.length?'Waiting for compatible GPUs and requested time window.':'All submitted jobs have a projected slot.')+'</p></div></div>';
 $('schedulerTrace').innerHTML='<div class="scroll"><table><thead><tr><th>Decision</th><th>Fair-share priority at placement</th><th>Rule outcome</th><th>Projected start</th></tr></thead><tbody>'+schedulingTrace.map(({r,score,reason})=>'<tr><td>'+escape(r.owner+' · '+r.project)+'</td><td>'+Math.round(score*100)+'/100</td><td>'+escape(reason)+'</td><td>'+(r.start?utc(r.start):'Waiting')+'</td></tr>').join('')+'</tbody></table></div>';
 let axis=Array.from({length:7},(_,i)=>'<span style="left:'+(i/6*100)+'%">'+new Date(schedBase+i*scheduleRange/6*HOUR).toISOString().slice(11,16)+'</span>').join('');
 $('scheduleCalendar').innerHTML='<div class="schedule-grid"><div class="schedule-label">Physical GPU</div><div class="schedule-axis">'+axis+'</div>'+dev.map(d=>'<div class="schedule-label">'+nodes[d.node].name+' · GPU '+d.gpu+'</div><div class="schedule-track">'+scheduled.filter(r=>r.devices.includes(d.key)&&r.start<schedBase+scheduleRange*HOUR&&r.end>schedBase).map(r=>'<button class="schedule-slot" data-sched-view="'+allocRequests.indexOf(r)+'" title="'+escape(r.owner+' · '+r.project+' · '+utc(r.start)+' – '+utc(r.end))+'" style="left:'+((Math.max(r.start,schedBase)-schedBase)/HOUR/scheduleRange*100)+'%;width:'+(Math.max(0,Math.min(r.end,schedBase+scheduleRange*HOUR)-Math.max(r.start,schedBase))/HOUR/scheduleRange*100)+'%">'+escape(r.owner.replace('Researcher ','R. '))+'</button>').join('')+'</div>').join('')+'</div>';
 $('fairShare').innerHTML='<div class="share-chart"><div class="share-legend"><span>■ Past usage</span><span>▨ Planned</span><span>Priority</span></div>'+schedulerPeople.map(owner=>{let past=historyHours(owner),total=fairUsed(owner),reserved=total-past,priority=Math.round(fairPriority(owner)*100),max=Math.max(FAIR_TARGET,...schedulerPeople.map(fairUsed));return '<div class="share-row"><b>'+escape(owner)+'</b><div class="share-bar" title="'+past.toFixed(1)+' past + '+reserved.toFixed(1)+' planned GPU-hours"><i style="width:'+past/max*100+'%"></i><em style="width:'+reserved/max*100+'%"></em><span style="left:'+FAIR_TARGET/max*100+'%"></span></div><strong>'+total.toFixed(0)+'h</strong><div class="priority-bar" title="Priority '+priority+'/100"><i style="width:'+priority+'%"></i></div><strong>'+priority+'</strong></div>'}).join('')+'</div><details class="schedule-notes"><summary>Exact figures</summary>'+'<div class="scroll"><table><thead><tr><th>Member</th><th>Past 7d GPU-h</th><th>Reserved GPU-h</th><th>Fair-share balance</th><th>Priority</th></tr></thead><tbody>'+schedulerPeople.map(owner=>{let used=fairUsed(owner),historic=historyHours(owner),prio=fairPriority(owner);return '<tr><td><b>'+escape(owner)+'</b></td><td>'+historic.toFixed(1)+'</td><td>'+(used-historic).toFixed(1)+'</td><td>'+Math.max(0,FAIR_TARGET-used).toFixed(1)+' / '+FAIR_TARGET+'<div class="fair-meter"><i style="width:'+Math.min(100,used/FAIR_TARGET*100)+'%"></i></div></td><td>'+Math.round(prio*100)+' / 100</td></tr>'}).join('')+'</tbody></table></div><p class="muted">In this preview, each member has a soft target of 120 GPU-hours. More past or planned usage lowers priority, but does not impose a cap. Shadow revisits the queue in priority order and keeps planned slots.</p></details>';
 $('allocationRequests').innerHTML=allocRequests.length?'<div class="scroll"><table class="allocation-review"><thead><tr><th>Member / project</th><th>GPU-hours</th><th>Earliest / deadline</th><th>Planned slot</th><th>Status</th></tr></thead><tbody>'+allocRequests.slice().sort((a,b)=>(a.start??Infinity)-(b.start??Infinity)||fairPriority(b.owner)-fairPriority(a.owner)).map(r=>'<tr><td><b>'+escape(r.owner)+'</b><br>'+escape(r.project)+'</td><td>'+r.gpus+' × '+r.hours+'h<br><b>'+r.gpus*r.hours+' GPU-h</b></td><td>'+utc(r.earliest)+'<br>'+utc(r.deadline)+'</td><td>'+(r.start?escape(r.actualNode)+' · '+r.devices.map(x=>x.split('-')[1]).join(', ')+'<br>'+utc(r.start)+'<br>to '+utc(r.end):'No compatible slot yet')+'</td><td>'+badge(r.status)+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted">No requests yet.</p>';
 document.querySelectorAll('[data-sched-view]').forEach(b=>b.onclick=()=>{const r=allocRequests[+b.dataset.schedView];modal('Scheduled GPU time','<p><b>'+escape(r.owner)+' · '+escape(r.project)+'</b></p><p>'+escape(r.actualNode)+' · '+r.devices.length+' GPU(s) · '+r.hours+'h</p><p>'+utc(r.start)+' → '+utc(r.end)+'</p><p class="muted">Simulated reservation; no job is launched.</p>',null)});
}

const releaseReviewers=[{role:'admin',name:'Demo administrator',team:'Designated admin'},{role:'exec',name:'Executive member',team:'BOLD Exec · sample'},{role:'reviewer',name:'Designated reviewer',team:'BOLD Internal · sample'}];
let releasePosts=[];
const STOP_THRESHOLD=10, VOTE_WINDOW_MS=48*60*60*1000;
function jobIdentity(j){return j.id+'@'+j.startedAt}
function sameAttempt(post,j){return !!j&&post.jobId===j.id&&post.jobStartedAt===j.startedAt&&post.owner===j.owner&&post.node===nodes[j.node].name&&post.gpus.join(',')===j.gpus.join(',')}
function closeObsoleteBallots(){
 const now=Date.now();
 for(const p of releasePosts)if(p.kind==='community'&&p.status==='Voting'){
 const j=jobs.find(x=>x.id===p.jobId);
 if(!sameAttempt(p,j)||j.status!=='Running'||j.protected){p.status='Closed';p.decision='Ballot closed';p.outcome=j?.protected?'Job is protected by an administrator.':'Job attempt is no longer running.'}
 else if(now>=p.expiresAt){p.status='Expired';p.decision='Voting window expired';p.outcome='Fewer than ten members voted. No job affected.'}
 }
}
function pendingRelease(jobId){closeObsoleteBallots();return releasePosts.find(p=>p.kind==='community'&&p.jobId===jobId&&p.status==='Voting')}
function voteMarkers(n){return '<span class="vote-markers" aria-label="'+n+' of '+STOP_THRESHOLD+' votes">'+Array.from({length:STOP_THRESHOLD},(_,i)=>'<i class="'+(i<n?'yes':'')+'"></i>').join('')+'<b>'+n+'/'+STOP_THRESHOLD+'</b></span>'}
function jobActions(j){
 if(j.status!=='Running')return '—';
 const p=pendingRelease(j.id),n=p?.votes.length||0;
 if(admin())return '<div class="job-action-group">'+(j.protected?badge('Protected'):'')+voteMarkers(n)+'<button class="dangerbtn" data-release="'+escape(j.id)+'">Force kill</button><button class="protect-btn" data-protect="'+escape(j.id)+'">'+(j.protected?'Unprotect':'Protect')+'</button></div>';
 if(j.protected)return '<div class="job-action-group">'+badge('Protected')+'<span class="muted">Voting disabled</span></div>';
 const voted=p?.votes.some(v=>v.role===activeRole());
 return '<div class="job-action-group">'+voteMarkers(n)+(voted?'<span class="muted">Voted</span>':'<button data-conflict="'+escape(j.id)+'">Vote to stop</button>')+'</div>';
}
function simulatedRelease(j,p){
 if(j.status!=='Running'||!sameAttempt(p,j))return false;
 j.status='Released · demo';j.endedAt=Date.now();j.gpus.forEach(g=>released.add(j.node+'-'+g));
 p.status='Released · demo';p.outcome='Selected job released · simulated scheduler confirmation';
 log(p.id+' · simulated release confirmed · '+j.id,'Scheduler (automatic)');scheduleQueue();return true
}
function voteToStop(id){
 if(!allow()||admin())return;closeObsoleteBallots();
 const j=jobs.find(x=>x.id===id);
 if(!j||j.status!=='Running')return;
 if(j.protected){modal('Protected job','<p>This job has administrator protection. Community stop votes are disabled while protected.</p>',null);return}
 const role=activeRole(),identity=sessionIdentity(),attempt=jobIdentity(j),existing=pendingRelease(id);
 if(existing?.votes.some(v=>v.role===role)){modal('Vote already recorded','<p>You have already voted on this job attempt. One member, one vote.</p>',null);return}
 modal('Vote to stop · '+id,'<div class="notice">One vote per member. Ten distinct BOLD members voting on the same running job within a 48-hour window trigger the simulated stop. Your name and reason are visible to other authorized members.</div><p>'+escape(j.owner)+' · '+nodes[j.node].name+' · GPU '+j.gpus.join(', ')+'</p>'+voteMarkers(existing?.votes.length||0)+'<label for="voteReason">Reason (required)</label><textarea id="voteReason" placeholder="Explain the verified resource conflict or idle allocation"></textarea><p class="muted">A single vote does not stop a task. Protected jobs cannot be stopped by a community ballot.</p>',()=>{
 const reason=$('voteReason').value.trim();closeObsoleteBallots();
 if(!allow()||admin()||activeRole()!==role||jobIdentity(j)!==attempt||j.status!=='Running'||j.protected||!reason){alert('A reason, eligible member identity and unprotected running job are required.');return false}
 let ballot=pendingRelease(id);if(ballot?.votes.some(v=>v.role===role)){alert('Your vote is already recorded.');return false}
 const now=Date.now(),at=new Date(now).toISOString();
 if(!ballot){ballot={kind:'community',id:'REL-'+String(releasePosts.length+1).padStart(4,'0'),jobId:id,jobStartedAt:j.startedAt,owner:j.owner,project:j.project,node:nodes[j.node].name,gpus:[...j.gpus],requestedAt:at,expiresAt:now+VOTE_WINDOW_MS,status:'Voting',votes:[],outcome:'Awaiting ten distinct member votes'};releasePosts.push(ballot)}
 ballot.votes.push({role,name:identity.name,reason,at});log(ballot.id+' · '+identity.name+' voted to stop '+id+' · '+reason);
 if(ballot.votes.length===STOP_THRESHOLD){ballot.decision='Community threshold reached · 10 distinct votes';ballot.decidedAt=at;ballot.status='Stop requested';ballot.outcome='Decision published · awaiting simulated scheduler verification';renderTransparency();if(!simulatedRelease(j,ballot)){ballot.status='Closed';ballot.outcome='Job changed; no release executed'}}
 renderTransparency();showMain('governance')
 },'Cast vote')
}
function protectJob(id){
 if(!admin())return;const role=activeRole(),actor=sessionIdentity(),j=jobs.find(x=>x.id===id);
 if(!j||j.status!=='Running')return;const makeProtected=!j.protected,attempt=jobIdentity(j);
 modal((makeProtected?'Protect job · ':'Remove protection · ')+id,'<div class="notice">'+(makeProtected?'Protected jobs are immune to community stop votes. Any open ballot will close. Admins retain logged direct control.':'Removing protection allows ten distinct member votes to trigger a stop. Previous votes do not carry over.')+'</div><p>'+escape(j.owner)+' · '+nodes[j.node].name+' · GPU '+j.gpus.join(', ')+'</p><label for="protectReason">Reason (optional)</label><textarea id="protectReason" placeholder="e.g. stability, deadline-critical or long-running shared service"></textarea>',()=>{
 if(!admin()||role!==activeRole()||jobIdentity(j)!==attempt||j.status!=='Running'||!!j.protected===makeProtected)return false;
 const reason=$('protectReason').value.trim()||'No additional reason supplied',now=new Date().toISOString(),post={kind:'protection',id:'REL-'+String(releasePosts.length+1).padStart(4,'0'),jobId:id,jobStartedAt:j.startedAt,owner:j.owner,project:j.project,node:nodes[j.node].name,gpus:[...j.gpus],requester:actor.name,requestedAt:now,reason,status:makeProtected?'Protected':'Protection removed',decision:makeProtected?'Protection enabled':'Protection removed',outcome:makeProtected?'Community ballots disabled for this job attempt.':'Community ballots may be started again.'};
 releasePosts.push(post);j.protected=makeProtected;closeObsoleteBallots();log(post.id+' · '+post.status+' · '+id+' · '+reason);renderTransparency()
 },makeProtected?'Protect job':'Remove protection')
}
function renderTransparency(){
 closeObsoleteBallots();
 const out=$('transparencyPosts');
 out.innerHTML=releasePosts.length?releasePosts.slice().reverse().map(p=>{
 const target='<p class="post-target">'+escape(p.owner)+' · '+escape(p.node)+' · GPU '+escape(p.gpus.join(', '))+'</p>';
 const title='<div class="row between"><div><span class="caps">'+(p.kind==='community'?'Community stop ballot':p.kind==='protection'?'Job protection':'Administrator action')+' · '+escape(p.id)+'</span><h3>'+escape(p.jobId)+' · '+escape(p.project)+'</h3></div>'+badge(p.status)+'</div>';
 if(p.kind==='community')return '<article class="transparency-post">'+title+target+'<div class="row between">'+voteMarkers(p.votes.length)+'<small class="muted">Voting window ends '+escape(new Date(p.expiresAt).toISOString().slice(0,16).replace('T',' '))+' UTC</small></div><div class="vote-reasons">'+p.votes.map(v=>'<div class="post-reason"><b>'+escape(v.name)+'</b> <small>'+escape(v.at.slice(0,16).replace('T',' '))+' UTC</small><p>'+escape(v.reason)+'</p></div>').join('')+'</div><div class="post-outcome">'+(p.decision?'<b>'+escape(p.decision)+'</b> · ':'')+escape(p.outcome)+'</div></article>';
 if(p.kind==='protection')return '<article class="transparency-post">'+title+target+'<div class="post-meta"><div><span class="caps">Administrator</span><b>'+escape(p.requester)+'</b><small>'+escape(p.requestedAt)+'</small></div></div><div class="post-reason"><b>Protection reason</b><p>'+escape(p.reason)+'</p></div><div class="post-outcome">'+escape(p.outcome)+'</div></article>';
 return '<article class="transparency-post">'+title+target+'<div class="post-meta"><div><span class="caps">Administrator</span><b>'+escape(p.requester)+'</b><small>'+escape(p.requestedAt)+'</small></div><div><span class="caps">Voting authority</span>'+voteMarkers(STOP_THRESHOLD)+'<small>Administrator direct action</small></div></div><div class="post-reason"><b>Admin reason (optional)</b><p>'+escape(p.reason)+'</p><small>'+escape(p.method)+'</small></div><div class="post-outcome"><b>'+escape(p.decision||'Direct administrator action')+'</b> · '+escape(p.outcome)+'</div></article>';
 }).join(''):'<p class="muted">Votes, administrator actions, protections and outcomes will appear here for all authorized BOLD members.</p>';
}
let supportOffers=[];
function renderSupportOffers(){
 const identity=sessionIdentity(),key=activeRole(),own=supportOffers.find(x=>x.key===key);
 $('offerSupport').textContent=own?'Withdraw offer':'Offer support';
 $('offerSupport').hidden=!allow();
 $('volunteerList').hidden=supportOffers.length===0;
 $('volunteerSummary').textContent='Community volunteers · '+supportOffers.length;
 $('volunteerRows').innerHTML=supportOffers.map(x=>'<div class="ambassador-person"><b>'+escape(x.name)+'</b><small>'+escape(x.area)+(x.days?.length?' · '+escape(x.days.join(', ')):'')+(x.availability?' · '+escape(x.availability):'')+'</small><div class="volunteer-commitments"><span><b>'+escape(x.weeklyHours)+'h/week</b></span><span>Respond within <b>'+escape(x.responseHours)+'h</b></span></div></div>').join('');
}
function offerSupport(){
 if(!allow())return;
 const key=activeRole(),identity=sessionIdentity(),own=supportOffers.find(x=>x.key===key);
 if(own){modal('Withdraw support offer','<p>Your voluntary support offer will be removed from the internal community list. Access and existing roles do not change.</p>',()=>{
 if(!allow()||activeRole()!==key)return false;
 supportOffers=supportOffers.filter(x=>x.key!==key);log(identity.name+' withdrew a community support offer')},'Withdraw offer');return}
 modal('Offer support','<div class="identity-summary"><div class="identity-avatar">'+escape(identity.initials)+'</div><div><span class="caps">Volunteer</span><h3>'+escape(identity.name)+'</h3><span class="identity-group">'+escape(identity.membership)+'</span></div></div><p class="muted">Anyone with BOLD access can help. Tell the group what you can offer and when. Volunteering does not grant admin rights.</p><label for="supportArea">How can you help?</label><select id="supportArea"><option>General support</option><option>Access and SSH setup</option><option>Scheduling and fair use</option><option>GPU, network and storage troubleshooting</option><option>Documentation and onboarding</option></select><div class="access-form-grid"><div><label for="supportHours">Hours offered per week <span class="muted">(required)</span></label><input id="supportHours" type="number" min="0.5" max="168" step="0.5" placeholder="e.g. 2" required></div><div><label for="supportResponse">Maximum response time <span class="muted">(required)</span></label><select id="supportResponse" required><option value="">Choose response commitment</option><option value="12">Within 12 hours</option><option value="24">Within 24 hours</option><option value="48">Within 48 hours</option><option value="72">Within 72 hours</option><option value="168">Within 7 days</option></select></div></div><fieldset class="support-day-picker"><legend>Preferred days <span class="muted">(optional)</span></legend><div class="support-day-grid"><label class="support-day"><input type="checkbox" name="supportDays" value="Mon"><span>Mon</span></label><label class="support-day"><input type="checkbox" name="supportDays" value="Tue"><span>Tue</span></label><label class="support-day"><input type="checkbox" name="supportDays" value="Wed"><span>Wed</span></label><label class="support-day"><input type="checkbox" name="supportDays" value="Thu"><span>Thu</span></label><label class="support-day"><input type="checkbox" name="supportDays" value="Fri"><span>Fri</span></label><label class="support-day"><input type="checkbox" name="supportDays" value="Sat"><span>Sat</span></label><label class="support-day"><input type="checkbox" name="supportDays" value="Sun"><span>Sun</span></label></div></fieldset><label for="supportAvailability">Availability note <span class="muted">(optional)</span></label><input id="supportAvailability" placeholder="e.g. afternoons or after 16:00">',()=>{
 if(!allow()||activeRole()!==key||supportOffers.some(x=>x.key===key))return false;
 const hours=Number($('supportHours').value),response=Number($('supportResponse').value);if(!Number.isFinite(hours)||hours<0.5||hours>168||Math.abs(hours*2-Math.round(hours*2))>1e-9||![12,24,48,72,168].includes(response)){alert('Enter weekly support hours and select a maximum response time.');return false}supportOffers.push({key,name:identity.name,membership:identity.membership,area:$('supportArea').value,weeklyHours:hours,responseHours:response,days:Array.from(document.querySelectorAll('input[name="supportDays"]:checked'),x=>x.value),availability:$('supportAvailability').value.trim()});log(identity.name+' offered voluntary community support')},'Offer support')
}
function renderGovernance(){
 const running=jobs.filter(j=>j.status==='Running'),total=running.reduce((sum,j)=>sum+j.gpus.length,0),byOwner={};
 for(const j of running)byOwner[j.owner]=(byOwner[j.owner]||0)+j.gpus.length;
 $('governanceRole').textContent=admin()?'Authorized administrator · preview':'BOLD member · read-only oversight';
 $('governanceJobsTitle').textContent=admin()?'Admin · all jobs':'All jobs';
 $('governanceJobsCount').textContent=jobs.length+' jobs · '+running.length+' running · '+total+' allocated GPUs';
 $('governanceShares').innerHTML='<div class="governance-share-title">Current allocation share</div><div class="governance-share-bar">'+Object.entries(byOwner).map(([owner,n],i)=>'<span style="width:'+(n/Math.max(1,total)*100)+'%;background:'+['#365b73','#688ca4','#a3bdcd','#c6dbe6'][i%4]+'" title="'+escape(owner)+' · '+n+' allocated GPUs" tabindex="0" aria-label="'+escape(owner)+' · '+n+' allocated GPUs"></span>').join('')+'</div><div class="governance-share-legend">'+Object.entries(byOwner).map(([owner,n],i)=>'<span><i style="background:'+['#365b73','#688ca4','#a3bdcd','#c6dbe6'][i%4]+'"></i>'+escape(owner)+' · '+n+' GPU'+(n===1?'':'s')+'</span>').join('')+'</div>';
 $('governanceJobs').innerHTML='<div class="scroll"><table><thead><tr><th>Job / project</th><th>Owner</th><th>Node / devices</th><th>Runtime</th><th>Status</th><th>Action</th></tr></thead><tbody>'+jobs.map(j=>'<tr><td><b>'+escape(j.id)+'</b><br>'+escape(j.project)+'</td><td>'+escape(j.owner)+'</td><td>'+nodes[j.node].name+' · GPU '+j.gpus.join(', ')+'</td><td>'+escape(j.time)+'</td><td>'+badge(j.status)+'</td><td>'+jobActions(j)+'</td></tr>').join('')+'</tbody></table></div>';

}

function deviceMetrics(k,i){
 const st=gpuState(k,i),job=jobs.find(j=>j.node===k&&j.gpus.includes(i)&&j.status==='Running');
 return {st,job,util:st==='busy'?measuredNow(job,i):st==='free'?0:null,temp:k===1&&i===2?82:st==='busy'?65:st==='free'?42:null,mem:st==='busy'?96:st==='free'?0:null,sampled:k===1&&i===2};
}
function renderNodeCards(){
 const root=$('nodecards');root.classList.toggle('expanded',expandedCards);
 $('nodeDetailsToggle').setAttribute('aria-pressed',String(expandedCards));$('detailsToggleLabel').textContent=expandedCards?'Compact':'Details';
 root.innerHTML=nodes.map((n,k)=>{
 const ready=n.gu.filter((_,i)=>gpuState(k,i)==='free').length,used=n.gu.filter((_,i)=>gpuState(k,i)==='busy').length,active=allSelected||selected===k;
 const health=k===0?'Offline':k===1?'GPU 2 thermal fault':k===2?'Storage hold':'GPU / NFS fault';
 const tiles=n.gu.map((_,i)=>{const m=deviceMetrics(k,i),tip='GPU '+i+' · '+(m.sampled?'Thermal fault · unavailable':m.st)+' · Utilisation '+(m.util===null?'unknown':m.util+'%')+' · Temperature '+(m.temp===null?'unknown':m.temp+'°C'+(m.sampled?' sampled':''))+' · VRAM '+(m.mem===null?'unknown':m.mem+' / 180 GB')+(m.job?' · '+m.job.owner:'');
 return '<span class="gpu-mini" title="'+escape(tip)+'"><i class="gpu '+m.st+(m.sampled?' hardware-fault':'')+'">'+i+'</i><span class="mini-usage '+(m.util===null?'missing':'')+'" aria-hidden="true"><b style="width:'+(m.util??0)+'%"></b></span></span>'}).join('');
 const detail=n.gu.map((_,i)=>{const m=deviceMetrics(k,i);return '<tr><td><i class="dot '+m.st+(m.sampled?' hardware-fault':'')+'"></i> GPU '+i+'</td><td>'+escape(m.job?.owner||(m.sampled?'Thermal fault':({free:'Available',fault:'Hold',unknown:'Unknown'}[m.st]||'Unknown')))+'</td><td>'+gpuGauge(m.util,100,m.util+'%','util')+'</td><td>'+gpuGauge(m.temp,100,m.temp+'°C','temp',m.sampled,m.sampled)+'</td><td>'+gpuGauge(m.mem,180,m.mem+' / 180 GB','vram')+'</td></tr>'}).join('');
 return '<div class="node-shell '+(active?'selected':'')+'"><button class="node '+(active?'active':'')+'" data-node="'+k+'" aria-pressed="'+active+'"><div class="nodetitle"><strong>'+n.name+'</strong><span class="status-label '+(k===0?'unknown':'fault')+'"><i></i>'+health+'</span></div><div class="gpus">'+tiles+'</div><div class="nodecount"><span><b>'+ready+'</b><small> / 8</small> available</span><span class="nodeallocated">'+used+' allocated</span></div></button>'+(expandedCards?'<div class="node-full"><table><thead><tr><th>GPU</th><th>Owner</th><th>Utilisation</th><th>Temp.</th><th>VRAM</th></tr></thead><tbody>'+detail+'</tbody></table></div>':'')+'</div>';
 }).join('');
}
function render(){ renderAccountHeader();$('allNodes').setAttribute('aria-pressed',String(allSelected));$('nodecards').classList.toggle('all-selected',allSelected);$('dashboard').classList.toggle('hidden',!allow());$('heroActions').hidden=!allow();$('denied').classList.toggle('hidden',allow());$('roleBadge').textContent=admin()?'Application admin':allow()?'BOLD internal · user':'Access denied';document.querySelectorAll('.adminOnly').forEach(x=>x.classList.toggle('hidden',!admin()));$('stats').innerHTML=[[count('free'),'available','free'],[count('busy'),'allocated','busy'],[count('fault'),'on hold','fault'],[count('unknown'),'unknown','unknown']].map(([v,k,c])=>'<span class="summarymetric"><i class="dot '+c+'"></i> <b>'+v+'</b> '+k+'</span>').join('');renderNodeCards();const n=nodes[selected];const gpuRows=n.gu.map((_,i)=>{let st=gpuState(selected,i),j=jobs.find(j=>j.node===selected&&j.gpus.includes(i)&&j.status==='Running');let val=st==='busy'?measuredNow(j,i):st==='free'?0:null;return '<tr><td>GPU '+i+'</td><td>'+badge(st==='free'?'Eligible':st==='busy'?'Allocated':st==='unknown'?'Unknown / missing':'Hold',st==='free'?'ready':st==='busy'?'allocated':st==='fault'?'hold':'unavailable')+'</td><td>'+escape(j?.owner||'—')+'</td><td>'+gpuGauge(val,100,val+'%', 'util')+'</td><td>'+gpuGauge(selected===1&&i===2?82:st==='busy'?65:st==='free'?42:null,100,selected===1&&i===2?'82°C':st==='busy'?'65°C':'42°C','temp',selected===1&&i===2,selected===1&&i===2)+'</td><td>'+gpuGauge(st==='busy'?96:st==='free'?0:null,180,st==='busy'?'96 / 180 GB':'0 / 180 GB','vram')+'</td><td>'+(selected===1&&i===2?'Thermal slowdown reported':st==='unknown'?'No verified telemetry':st==='fault'?'Storage / health hold':j&&efficiencyAlerts().flagged.some(x=>x.job.id===j.id&&x.gpu===i)?'Low utilisation > 24h':j&&val===null?'Telemetry gap':'—')+'</td></tr>'}).join('');$('nodeDetail').innerHTML='<div class="row between"><h2>'+n.name+' · GPU utilisation</h2>'+badge(n.health,'warn')+'</div><div class="scroll"><table><thead><tr><th>GPU</th><th>State</th><th>Owner</th><th title="GPU utilization, 0–100%">Utilization</th><th title="Temperature scale 0–100°C; not a safety limit">Temperature</th><th title="VRAM, relative to 180 GB sample capacity">VRAM</th><th>Issue</th></tr></thead><tbody>'+gpuRows+'</tbody></table></div><p class="muted">Sample measurements · Hover or focus bars for values · ? = unknown.</p>';if(allSelected)renderAllGpuDetail();$('jobRows').innerHTML=jobs.map(j=>'<tr><td>'+j.id+'</td><td>'+j.owner+'</td><td>'+j.project+'</td><td>'+nodes[j.node].name+' · '+j.gpus.join(', ')+'</td><td>'+j.time+'</td><td>'+badge(j.status,j.status==='Running'?'blue':'neutral')+'</td><td>'+jobActions(j)+'</td></tr>').join('');$('acctState').textContent=account; const phase=account==='Not requested'?1:account==='Pending admin review'?2:3;[1,2,3].forEach(n=>{$('accessStep'+n).classList.toggle('active',n===phase);$('accessStep'+n).classList.toggle('done',n<phase)});$('accessRequestDetails').innerHTML=accessRequest?'<p class="muted"><b>'+escape(accessRequest.project)+'</b> · '+escape(accessRequest.period)+'</p>':'';$('approveAccess').disabled=account!=='Pending admin review';$('requestAccess').disabled=account!=='Not requested';$('ssh').disabled=account!=='Approved · demo';usage();renderLanes();renderEfficiency();renderNodeStorage();renderAllocation();renderGovernance();renderTransparency();renderSupportOffers();bind();applyTabs()}

const laneHistory=[
{id:'DEMO-1190',owner:'Researcher A',project:'Pretraining',node:1,gpus:[0,1],startedAt:demoEpoch-20*HOUR,endedAt:demoEpoch-15*HOUR,status:'Completed'},
{id:'DEMO-1215',owner:'Researcher A',project:'Evaluation',node:1,gpus:[0,1],startedAt:demoEpoch-11*HOUR,endedAt:demoEpoch-7*HOUR,status:'Completed'},
{id:'DEMO-1220',owner:'Researcher B',project:'Policy sweep',node:1,gpus:[6],startedAt:demoEpoch-9*HOUR,endedAt:demoEpoch-5*HOUR,status:'Completed'},
{id:'DEMO-1203',owner:'Researcher C',project:'Baseline',node:2,gpus:[4,5,6,7],startedAt:demoEpoch-19*HOUR,endedAt:demoEpoch-13*HOUR,status:'Completed'},
{id:'DEMO-1232',owner:'Researcher D',project:'Data pipeline',node:3,gpus:[2,3],startedAt:demoEpoch-8.7*HOUR,endedAt:demoEpoch-5.4*HOUR,status:'Completed'}];
const clockLabel=t=>new Date(t).toISOString().slice(11,16);
function renderLanes(){
 const now=Date.now(),span=laneHours*HOUR,min=now-span,active=jobs.filter(j=>j.status==='Running');
 const records=[...laneHistory,...jobs].map(j=>({...j,end:j.endedAt??now})).filter(j=>j.startedAt<now&&j.end>min);
 const chosen=allSelected?nodes.map((_,i)=>i):[selected];
 const allocationCount=chosen.reduce((sum,k)=>sum+nodes[k].gu.filter((_,i)=>gpuState(k,i)==='busy').length,0);
 $('laneSummary').textContent=(allSelected?'All nodes':nodes[selected].name)+' · '+allocationCount+' of '+chosen.length*8+' allocated';$('laneChart').classList.toggle('all-lanes',allSelected);
 document.querySelectorAll('[data-range]').forEach(b=>{b.setAttribute('aria-pressed',String(+b.dataset.range===laneHours));b.onclick=()=>{laneHours=+b.dataset.range;renderLanes()}});
 let ticks=Array.from({length:7},(_,i)=>'<span class="lane-tick '+(i===6?'righttick':i===0?'lefttick':'')+'" style="left:'+i/6*100+'%">'+(i===6?'Now':clockLabel(min+span*i/6))+'</span>').join('');
 let grid=Array.from({length:7},(_,i)=>'<i class="lane-gridline '+(i===6?'nowline':'')+'" style="left:'+i/6*100+'%"></i>').join('');
 let head='<div class="timegrid timehead"><span>Hardware · current state</span><div class="time-axis">'+ticks+'</div><span class="hours-head">Allocated h</span></div>';
 const stateText={free:'Available',busy:'Allocated',fault:'Hold',unknown:'Unknown'};
 const groups=chosen.map(k=>{const group='<div class="timeline-group"><strong>'+nodes[k].name+'</strong><span>'+escape(nodes[k].health)+' · 8 NVIDIA B200 GPUs</span></div>';
 const rows=nodes[k].gu.map((_,gpu)=>{let own=records.filter(j=>j.node===k&&j.gpus.includes(gpu)).sort((a,b)=>a.startedAt-b.startedAt),tracks=[],bars=[],intervals=[];
 for(const j of own){let a=Math.max(min,j.startedAt),b=Math.min(now,j.end),length=b-a;if(length<=0)continue;intervals.push([a,b]);
  let track=tracks.findIndex(t=>t<=a);if(track<0){track=tracks.length;tracks.push(b)}else tracks[track]=b;
  const l=(a-min)/span*100,w=length/span*100,live=j.status==='Running';
  const tip=nodes[k].name+' · GPU '+gpu+' · '+j.owner+' · '+j.project+' · '+j.id+' · '+new Date(j.startedAt).toISOString().slice(0,16).replace('T',' ')+' UTC → '+(live?'running':new Date(j.end).toISOString().slice(0,16).replace('T',' ')+' UTC')+' · '+j.status;
  bars.push('<button class="timeline-job '+(live?'running':'finished')+'" data-lane-node="'+k+'" data-lane-gpu="'+gpu+'" title="'+escape(tip)+'" aria-label="'+escape(tip)+'" style="left:'+l.toFixed(4)+'%;width:'+w.toFixed(4)+'%;top:'+(5+track*39)+'px"><strong>'+escape(j.owner)+'</strong><small>'+escape(j.project)+'</small></button>');
 }
 // Physical device-time is the union of occupied intervals, not the sum of overlapping processes.
 let total=0,lo=null,hi=null;for(const [a,b] of intervals){if(lo===null){lo=a;hi=b}else if(a<=hi){hi=Math.max(hi,b)}else{total+=hi-lo;lo=a;hi=b}}if(lo!==null)total+=hi-lo;
 let st=gpuState(k,gpu);
 return '<div class="timegrid timerow" data-gpu-row="'+k+'-'+gpu+'"><div class="time-hardware"><span class="hardware-chip">'+gpu+'</span><div><strong>GPU '+gpu+'</strong><small><i class="dot '+st+'"></i> '+stateText[st]+'</small></div></div><div class="time-track" style="min-height:'+Math.max(48,10+tracks.length*39)+'px">'+grid+bars.join('')+(bars.length?'':'<span class="no-records">No recorded allocation</span>')+'</div><div class="timehours"><b>'+(total/HOUR).toFixed(1)+'</b><small>of '+laneHours+'h</small></div></div>'}).join('');return group+rows;}).join('');
 $('laneChart').innerHTML=head+groups+'<div class="time-legend"><span><i class="time-swatch running"></i> Running</span><span><i class="time-swatch finished"></i> Completed / released</span><span>One card = one physical GPU. Allocated time counts the union of intervals.</span></div>';
 document.querySelectorAll('[data-lane-node]').forEach(b=>b.onclick=()=>{selected=+b.dataset.laneNode;allSelected=false;showGpu('nodes');render()});
}
function usage(){const w=Number($('window').value),now=Date.now(),min=now-w*24*HOUR,totals={};for(const j of [...laneHistory,...jobs]){let a=Math.max(min,j.startedAt),b=Math.min(now,j.endedAt??now);if(b>a)totals[j.owner]=(totals[j.owner]||0)+(b-a)/HOUR*j.gpus.length}let rows=Object.entries(totals).sort((a,b)=>b[1]-a[1]),max=Math.max(1,...rows.map(x=>x[1]));$('usage').innerHTML=rows.map(([u,h])=>'<div class="usage-row"><span>'+escape(u)+'</span><span class="usage-meter"><i style="width:'+h/max*100+'%"></i></span><b>'+h.toFixed(1)+' GPU-h</b></div>').join('');}
function renderNodeStorage(){
 if(allSelected){$('storageTitle').textContent='All nodes · Network & storage';$('nodeStorage').innerHTML='<div class="all-storage-grid">'+nodes.map((n,i)=>'<div class="box ns-card"><div class="row between"><h3>'+n.name+'</h3></div><p class="caps">Shared mount</p><h3>'+escape(n.mount)+'</h3><p class="muted">'+escape(n.network)+'</p><p class="caps">Local disk</p><p>'+escape(n.disks)+'</p></div>').join('')+'</div>';document.querySelectorAll('.cluster-map').forEach(d=>d.open=true);topo();return}
 document.querySelectorAll('.cluster-map').forEach(d=>d.open=false);const n=nodes[selected],reach=selected===0?'Unreachable':selected===1?'Responding in sample':'Responded · 2 ms',mount=n.mount;
 const diskSpecs=[['/work','NVMe · ext4','2 TB'],['/scratch','NVMe RAID1 · xfs','12 TB'],['/tmp','RAM · tmpfs','64 GB']];
 const speeds=['850 MB/s','1.2 GB/s','2.1 GB/s'];
 const diskRows=diskSpecs.map((d,i)=>'<tr><td><b>'+d[0]+'</b></td><td>'+(selected===0?'Unknown':d[1]+' · '+d[2]+' (fixture)')+'</td><td>'+(selected===1?speeds[i]+' · sampled':selected===0?'Unknown':'Not tested')+'</td><td>'+ (selected===0?'Unreachable':'Free space unknown')+'</td></tr>').join('');
 const sharedWrite=selected===1?'270 MB/s · sampled':'Not tested';
 $('storageTitle').textContent=n.name+' · Network & storage';
 $('nodeStorage').innerHTML='<div class="node-storage-grid"><div class="box ns-card"><div class="caps">Connection</div><h3>'+escape(reach)+'</h3><p class="muted">'+escape(n.network)+'</p></div><div class="box ns-card"><div class="caps">Shared NFS /nfs/example</div><h3>'+escape(mount)+'</h3><p class="muted">NFS write: '+escape(sharedWrite)+'</p></div><div class="box ns-card"><div class="caps">Network traffic</div><h3>'+(selected===1?'2 KB/s ↑ · 4 KB/s ↓':'Unknown')+'</h3><p class="muted">'+(selected===1?'Synthetic traffic example':'Live send/receive rates not measured')+'</p></div></div><div class="box ns-disk"><div class="row between"><h3>Local storage</h3><span class="muted">Synthetic measurements only</span></div><div class="scroll"><table><thead><tr><th>Mount</th><th>Device / capacity</th><th>Write throughput</th><th>Status</th></tr></thead><tbody>'+diskRows+'</tbody></table></div><p class="muted">Shared disk: 12 TB / 80 TB in the fictional scenario. No current disk fullness or live traffic is asserted.'+(selected===0?' Preserve local /scratch data; machine unreachable.':'')+'</p></div>';
 topo();
}

function topo(){
const xs=[155,425,695,965],col=['#6b8496','#365b73','#7795a9','#a6b3bc'],symbols=['×','✓','!','−'];
const line=(x1,y1,x2,y2,stroke='#9cafbd',width=3)=>'<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+stroke+'" stroke-width="'+width+'"/>';
const via=(x,y,c)=>'<circle cx="'+x+'" cy="'+y+'" r="4.2" stroke="'+c+'" stroke-width="2.5" fill="#fff"/>';
$('links').innerHTML=nodes.map((n,i)=>{
let x=xs[i],c=col[i];
let traces=[-9,9].map(dx=>'<path d="M'+(x+dx)+' 104 V190" stroke="'+c+'" stroke-width="4.2" fill="none"/>'+via(x+dx,106,c)+via(x+dx,190,c)).join('');
const state=(i===1?'#365b73':i===2?'#7795a9':'#6b8496');
return '<g class="pcb-storage-link"><title>'+escape(n.mount)+' · '+(i===1?'270 MB/s sample measurement':'NFS write unknown')+'</title>'+traces+'<rect x="'+(x-78)+'" y="130" width="156" height="30" rx="4" fill="#eaf1f5" stroke="'+state+'"/><text x="'+x+'" y="149" text-anchor="middle" fill="#203c50" font-weight="700" font-size="13">'+symbols[i]+' '+escape(n.mount)+'</text><rect x="'+(x-88)+'" y="163" width="176" height="18" rx="3" fill="#fff"/><text x="'+x+'" y="176" fill="#526877" text-anchor="middle" font-size="11">'+(i===1?'NFS write 270 MB/s · sampled':'NFS write unknown')+'</text></g>'
}).join('');
// Two independent logical traces. Junction dots only at same-net T joins.
const nets=[{name:'upper',label:'Internal network',pin:-9,y:414,side:'left',port:164,core:'#64879f',rim:'#466b84',shine:'#b9d0dd'},{name:'lower',label:'External network / ingress',pin:9,y:438,side:'right',port:956,core:'#a5bbc9',rim:'#819eaf',shine:'#e1edf3'}];
function pcbNet(net,raised){
 const joints=xs.map(x=>{const pin=x+net.pin,dir=x<560?1:-1;return {pin,end:pin+dir*12}});
 const left=Math.min(...joints.map(j=>j.end)),right=Math.max(...joints.map(j=>j.end));
 // Each network exits the bus around its outer perimeter and enters the chip's side pin.
 const leftSide=net.side==='left';
 const outer=leftSide?36:1084, bend=leftSide?48:1072;
 const feed=leftSide?'M'+right+' '+net.y+' H'+bend+' L'+outer+' '+(net.y+12)+' V472 L'+bend+' 484 H'+net.port:
 'M'+left+' '+net.y+' H'+bend+' L'+outer+' '+(net.y+12)+' V472 L'+bend+' 484 H'+net.port;
 const paths=[feed,...joints.map(j=>'M'+j.pin+' 389 V'+(net.y-12)+' L'+j.end+' '+net.y)];
 const pathset=(stroke,w,extra='')=>paths.map(d=>'<path d="'+d+'" fill="none" stroke="'+stroke+'" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round" '+extra+'/>').join('');
 const pad=(x,y)=>'<circle cx="'+x+'" cy="'+y+'" r="4.1" fill="'+net.rim+'"/><circle cx="'+x+'" cy="'+y+'" r="2.4" fill="'+net.shine+'"/>';
 // Board-colored clearance on upper layer makes other-net crossings visually insulated.
 // A subtle shadow, bevel edge, colored core, and narrow highlight make the track feel raised.
 return '<g class="pcb-logical-track pcb-layer-'+net.name+'"><title>'+net.label+' · logical routing unverified</title>'+
 (raised?pathset('#fbfcfd',11):'')+pathset('#627b8a',8,'opacity=".20" transform="translate(0 1.6)"')+
 pathset(net.rim,7)+pathset(net.core,4.8)+pathset(net.shine,1.2,'opacity=".85" transform="translate(-.8 -.8)"')+
 joints.map(j=>pad(j.end,net.y)+via(j.pin,389,net.rim)).join('') +via(net.port,484,net.rim)+'</g>'
}
// Draw the lower copper layer first; raised layer crosses it without joining.
$('networkTraces').innerHTML=pcbNet(nets[1],false)+pcbNet(nets[0],true);

$('chips').innerHTML=nodes.map((n,i)=>{
const x=xs[i]-105,y=199,cx=xs[i];let pins='';
for(let k=0;k<12;k++){const px=x+15+k*16;pins+=line(px,y-9,px,y+1,'#9cafbd',3.5)+line(px,y+177,px,y+190,'#9cafbd',3.5)}
for(let k=0;k<9;k++){const py=y+13+k*19;pins+=line(x-9,py,x+1,py,'#9cafbd',3.5)+line(x+209,py,x+219,py,'#9cafbd',3.5)}
let ds=i===0?['Disks unknown','Machine unreachable','Preserve /scratch']:i===1?['/work · 850 MB/s','/scratch · 1.2 GB/s','/tmp · 2.1 GB/s']:['/work · not tested','/scratch · not tested','/tmp · not tested'];
return '<g class="chip pcb-chip '+(allSelected||i===selected?'is-selected':'')+'" data-node="'+i+'" role="button" tabindex="0" aria-label="Inspect '+n.name+'"><title>'+escape(n.name)+' · '+escape(n.mount)+'</title><g class="pcb-pins">'+pins+'</g><rect class="mainchip" x="'+x+'" y="'+y+'" width="210" height="178" rx="7" fill="#172936"/><path d="M'+(x+3)+' '+(y+165)+' V'+(y+9)+' Q'+(x+3)+' '+(y+3)+' '+(x+10)+' '+(y+3)+' H'+(x+199)+'" stroke="#8ba7b9" stroke-width="1" opacity=".4" fill="none"/><circle cx="'+(x+12)+'" cy="'+(y+12)+'" r="3.8" fill="#819bad"/><text x="'+cx+'" y="233" fill="white" font-size="24" font-weight="700" text-anchor="middle">'+n.name+'</text><text x="'+cx+'" y="257" text-anchor="middle" fill="#c8d5de" font-size="12">'+(i===0?'No answer':i===1?'Responded in fixture':'Responded · 2 ms')+'</text>'+line(x+12,271,x+198,271,'#607787',1.3)+'<text x="'+(x+15)+'" y="293" fill="#bbcbd6" font-size="11" font-weight="700">LOCAL DISK / WRITE</text>'+ds.map((v,j)=>'<text x="'+(x+15)+'" y="'+(316+j*21)+'" fill="white" font-size="12" font-weight="600">'+escape(v)+'</text>').join('')+'</g>'
}).join('');
}
function modal(title,body,action,text='Confirm'){ $('modal').classList.toggle('request-mode',mainTab==='accounts'||mainTab==='schedule'||mainTab==='governance'); $('modalTitle').textContent=title;$('modalBody').innerHTML=body;$('confirm').textContent=text;$('confirm').hidden=!action;activeAction=action;$('modal').showModal()}
$('close').onclick=()=>$('modal').close();$('confirm').onclick=()=>{if(activeAction&&activeAction()!==false){$('modal').close();render()}};$('role').onchange=()=>{if(!canPreviewAccount())$('role').value='current';$('accountPreview').open=false;if(!allow())mainTab='gpu';render()};$('exitPreview').onclick=()=>{$('role').value='current';$('accountPreview').open=false;mainTab='gpu';render()};$('window').onchange=usage;function pick(k){selected=k;allSelected=false;render()};function bind(){document.querySelectorAll('[data-node]').forEach(x=>{x.onclick=()=>pick(+x.dataset.node);x.onkeydown=e=>{if(e.key==='Enter')pick(+x.dataset.node)}});document.querySelectorAll('[data-conflict]').forEach(x=>x.onclick=()=>voteToStop(x.dataset.conflict));document.querySelectorAll('[data-release]').forEach(x=>x.onclick=()=>release(x.dataset.release));document.querySelectorAll('[data-protect]').forEach(x=>x.onclick=()=>protectJob(x.dataset.protect));}

function release(id){
 if(!admin())return;
 const j=jobs.find(x=>x.id===id);
 if(!j||j.status!=='Running')return;
 const role=activeRole(),identity=sessionIdentity(),startedAt=j.startedAt;
 modal('Force kill · '+id,'<div class="notice">Admins can stop this job directly (ten votes). We publish the action and any reason to the group.</div><p>'+escape(j.owner)+' · '+nodes[j.node].name+' · GPU '+j.gpus.join(', ')+' · '+j.gpus.length+' GPU(s)</p><label for="why">Reason <span class="muted">(Optional)</span></label><textarea id="why" placeholder="Optional: conflict, urgent deadline or prolonged idle allocation"></textarea><label for="method">Action</label><select id="method"><option value="Force kill now">Force kill now</option><option value="Notify, checkpoint then requeue">Notify, checkpoint then requeue</option></select><p class="muted">Preview only. The scheduler must confirm that the job has ended before offering its GPUs again.</p>',()=>{
 if(!admin()||activeRole()!==role||j.status!=='Running'||j.startedAt!==startedAt)return false;
 const reason=$('why').value.trim()||'No additional reason supplied',now=new Date().toISOString();
 const post={kind:'admin',id:'REL-'+String(releasePosts.length+1).padStart(4,'0'),jobId:id,jobStartedAt:startedAt,owner:j.owner,project:j.project,node:nodes[j.node].name,gpus:[...j.gpus],requester:identity.name,requesterRole:role,reviewer:'Not required · administrator direct action',reviewerRole:null,method:$('method').value,reason,requestedAt:now,decidedAt:now,decision:'Direct administrator action',direct:true,status:'Stop requested',decisionReason:'',outcome:'Action published · awaiting simulated scheduler verification'};
 releasePosts.push(post);log(post.id+' · '+post.method+' · '+id+' · '+reason);renderTransparency();
 // Local simulation confirms only the selected job. A production executor would verify job attempt and device state.
 j.status='Released · demo';j.endedAt=Date.now();j.gpus.forEach(g=>released.add(j.node+'-'+g));
 post.status='Released · demo';post.outcome='Selected job released · simulated scheduler confirmation';
 for(const pending of releasePosts.filter(p=>p!==post&&p.jobId===id&&p.status==='Voting')){pending.status='Superseded';pending.decision='Closed by direct administrator action';pending.decidedAt=now;pending.outcome='See '+post.id+'; no separate release executed'}
 log(post.id+' · simulated release confirmed · '+id,'Scheduler (automatic)');scheduleQueue();renderTransparency();showMain('governance')
 },'Force kill')
}
$('requestAccess').onclick=()=>{if(!allow()||account!=='Not requested')return;const ident=sessionIdentity();modal('Request XTX access',
'<div class="identity-summary"><div class="identity-avatar">'+escape(ident.initials)+'</div><div><span class="caps">Signed-in identity</span><h3>'+escape(ident.name)+'</h3><span class="identity-group">'+escape(ident.membership)+' · Oxford</span></div><span class="identity-lock" title="Read-only identity from BOLD.OS">Read-only</span></div><p class="muted">BOLD.OS identifies you when you sign in. This preview uses a sample account.</p><div class="access-form-grid"><div><label for="accessProject">Research project</label><input id="accessProject" placeholder="Project name"></div><div><label for="accessPeriod">Expected access period</label><select id="accessPeriod"><option>Ongoing research</option><option>1 month</option><option>3 months</option><option>6 months</option><option>12 months</option></select></div></div><label for="purpose">Research purpose</label><textarea id="purpose" placeholder="Describe the research and expected compute use"></textarea><details class="schedule-notes"><summary>What access includes</summary><p class="muted">Personal Linux account, private home, team workspace and individual SSH credentials after approval. GPU allocation remains governed by the scheduler. No admin rights or shared private keys are granted.</p></details>',()=>{
const project=$('accessProject').value.trim(),purpose=$('purpose').value.trim();if(!project||!purpose){alert('Please enter your project and research purpose.');return false}accessRequest={name:ident.name,membership:ident.membership,project,purpose,period:$('accessPeriod').value};account='Pending admin review';log('Requested personal XTX access · '+project)},'Submit request')};
$('approveAccess').onclick=()=>{if(admin()&&account==='Pending admin review'&&accessRequest)modal('Review access request','<div class="identity-summary"><div class="identity-avatar">✓</div><div><span class="caps">Applicant</span><h3>'+escape(accessRequest.name)+'</h3><span class="identity-group">'+escape(accessRequest.membership)+'</span></div></div><p><b>'+escape(accessRequest.project)+'</b> · '+escape(accessRequest.period)+'</p><p>'+escape(accessRequest.purpose)+'</p><p class="muted">Simulated approval only. Authorized provider-side provisioning is required for a real account.</p>',()=>{account='Approved · demo';log('Approved personal account request')},'Approve access')};
$('ssh').onclick=()=>modal('VS Code Remote SSH','<p>Demo only: an authorized provisioning service would issue a personal short-lived certificate. Private key stays on your device. No connection or key is created.</p><pre>Host bold-xtx-demo\n  HostName &lt;approved node&gt;\n  User &lt;personal username&gt;\n  IdentityFile ~/.ssh/id_ed25519</pre>',null);$('offerSupport').onclick=offerSupport;$('report').onclick=()=>modal('Report an issue','<label>Category</label><select id="category"><option>Node / GPU / NFS · ambassador team</option><option>Access / fairness · compute ambassadors</option><option>BOLD.OS · maintainers</option><option>Oxford network / IT</option></select><label>Node</label><select id="issueNode"><option>'+nodes[selected].name+'</option><option>Other / cluster-wide</option></select><label>Details</label><textarea id="issue"></textarea><p class="muted">A real report would attach timestamp and relevant telemetry; no message is sent in this preview.</p>',()=>{if(!$('issue').value.trim()){alert('Enter issue details.');return false}log('Issue draft created: '+$('category').value+' · '+$('issueNode').value)},'Create demo report');$('refresh').onclick=()=>{$('stamp').textContent='Simulated refresh at '+new Date().toLocaleTimeString()+' · no live data';scheduleQueue();render();};$('nodeDetailsToggle').onclick=()=>{expandedCards=!expandedCards;render()};$('allNodes').onclick=()=>{allSelected=!allSelected;render()};bindTabs();topo();allocRequests=demoReservations();scheduleQueue();render();

})();
