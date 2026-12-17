const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {parseHTML}=require('linkedom');
const source=fs.readFileSync('src/assets/js/pan-projects.js','utf8');
const choices={projects:[{id:'a',title:'Linked A',canLink:true},{id:'b',title:'Linked B',canLink:true}],people:[]};
const pause=()=>new Promise(r=>setImmediate(r));
function harness(kind){
 const {document}=parseHTML('<html><body><div id="type"></div>'+(kind==='pan'?'<div id="linked"></div>':'')+'<div id="create"></div></body></html>');
 const requests=[],confirmations=[];
 const snapshot={kind,linked:[{id:'a',title:'Linked A'}],canEdit:true,containers:[],links:['a'],explicit:['owner@example.test','extra@example.test'],members:['owner@example.test','extra@example.test'],sources:{},channel:'#pan-demo',channelId:'C-same'};
 const context={document,window:{},localStorage:{},location:{reload(){}},BOLD:{escapeHtml:s=>s,pencilButton:(a,off,what)=>'<button type="button" class="btn-text detail-inline-edit pencil-edit"'+(a||'')+(off?' disabled':'')+' aria-label="Edit '+what+'">✎</button>',onUser:fn=>fn({uid:'owner'}),confirmAlways:p=>{confirmations.push(p);return Promise.resolve(false);}},firebase:{app:()=>({functions:()=>({httpsCallable:()=>async a=>{requests.push(a);return {data:a.action==='choices'?choices:a.action==='snapshot'?snapshot:{id:'test',kind:a.kind,oldKind:kind,name:a.channelName || (a.kind==='pan'?'pan-':'proj-')+'demo',currentName:'pan-demo',channelId:'C-same',links:a.linkedProjectIds||['a'],add:[],remove:[],removedProjects:a.kind==='normal'?['a']:[],confirmation:'digest'}};}})})}};
 vm.runInNewContext(source,context);return {document,requests,confirmations,ui:context.window.BoldPanProjects};
}
test('normal projects show a value and cancellable type editor, without linked-project or additional-member controls',async()=>{
 const h=harness('normal');await h.ui.mountProject(h.document.getElementById('type'),'test',null);
 assert.equal(h.document.querySelector('[data-pan-link]'),null);assert.equal(h.document.querySelector('[data-pan-person]'),null);
 assert.equal(h.document.getElementById('panKind'),null);
 assert.ok(h.document.getElementById('type').textContent.includes('Normal project'));
 h.document.querySelector('[data-pan-kind-edit]').click();
 assert.equal(h.document.getElementById('panKind').value,'normal');
 h.document.querySelector('[data-pan-kind-cancel]').click();
 assert.equal(h.document.getElementById('panKind'),null);
 assert.equal(h.requests.some(r=>r.action==='preview'),false,'cancel returns to the value without preparing changes');
});
test('pan-project links have a separate editor; saving links never sends explicit membership',async()=>{
 const h=harness('pan');await h.ui.mountProject(h.document.getElementById('type'),'test',h.document.getElementById('linked'));
 assert.equal(h.document.getElementById('type').querySelector('[data-pan-link]'),null);
 const linked=h.document.getElementById('linked');assert.equal(linked.querySelector('a').textContent,'Linked A');
 assert.equal(h.document.querySelector('[data-pan-person]'),null);
 assert.deepEqual(h.requests.map(r=>r.action),['snapshot'],'the projects to choose from wait for an edit');
 linked.querySelector('[data-pan-edit]').click();await pause();
 assert.equal(h.requests.filter(r=>r.action==='choices').length,1);const checked=linked.querySelector('[data-pan-link]');checked.checked=true;
 await linked.querySelector('[data-pan-links-save]').onclick();
 const request=h.requests.find(r=>r.action==='preview');assert.deepEqual([...request.linkedProjectIds],['a']);assert.equal('explicitMembers' in request,false);
 assert.equal(h.requests.some(r=>r.action==='apply'),false,'cancelling the confirmation does not save');
});
test('proposal links add only linked projects to the shared registration form',async()=>{
 const h=harness('pan'),at=h.document.getElementById('create'),form=h.ui.mountProposalLinks(at);await pause();
 assert.equal(h.requests.length,0,'nothing is loaded until it is a pan-project');
 form.load();await pause();
 assert.equal(form.ready(),true);assert.equal(at.querySelector('#panChannel'),null,'uses the shared channel field');
 assert.equal(at.querySelector('[data-pan-person]'),null);assert.ok(at.textContent.includes('People → Invite someone'));
 at.querySelector('[data-pan-link]').setAttribute('checked','');assert.deepEqual([...form.read()],['a']);
 assert.equal(h.requests.some(r=>r.operation==='create'),false,'proposal submission belongs to the shared registration form');
});

test('renaming previews the chosen name and cancellation never applies it',async()=>{
 const h=harness('pan');await h.ui.rename('test','pan-renamed');
 const request=h.requests.find(r=>r.action==='preview');assert.equal(request.channelName,'pan-renamed');
 assert.equal('linkedProjectIds' in request,false,'rename does not override linked projects');
 assert.equal(h.confirmations[0].title,'Change the Slack channel?');
 assert.ok(h.confirmations[0].effects[0].includes('keep its channel ID'));
 assert.equal(h.requests.some(r=>r.action==='apply'),false);
});

test('an ordinary project asks the server for nothing until its kind is changed',async()=>{
 const h=harness('normal'),at=h.document.getElementById('type');
 await h.ui.mountProject(at,'test',null,{badge:true,kind:'normal',canEdit:true});
 assert.equal(at.innerHTML,'');assert.equal(h.requests.length,0);
 at.panEdit();assert.ok(h.document.getElementById('panKind'));assert.equal(h.requests.length,0);
});
