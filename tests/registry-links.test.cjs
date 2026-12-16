const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),context={window:{},URL};
vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/registry-links.js'),'utf8'),context);
const {formatText}=context.window.BOLDRegistryLinks;

test('problem facts link repository and session references without changing the text',()=>{
  const repo='https://github.com/example/evaluator/tree/abc';
  const session='https://lite.example.org/lite?project=abc&review=evaluator';
  const html=formatText('Code: '+repo+'. Resume: '+session);
  assert.ok(html.includes('href="'+repo+'"'));
  assert.ok(html.includes('href="https://lite.example.org/lite?project=abc&amp;review=evaluator"'));
  assert.match(html,/<\/a>\. Resume:/);
  assert.equal((html.match(/rel="noopener noreferrer"/g)||[]).length,2);
});

test('problem facts keep markup, unsafe protocols and credential URLs inert',()=>{
  const html=formatText('<img src=x onerror=alert(1)> javascript:alert(1) http://example.org https://user:secret@example.org');
  assert.doesNotMatch(html,/<a |<img/);
  assert.match(html,/&lt;img/);
});

test('quotes cannot become attributes in a linked fact',()=>{
  const html=formatText('https://example.org/\" onclick=\"alert(1)');
  assert.match(html,/href="https:\/\/example.org\/" target="_blank"/);
  assert.match(html,/&quot; onclick=&quot;/);
  assert.doesNotMatch(html,/<a[^>]*onclick=/);
});

test('a benchmark launch goes to the Lite base without a session or handoff',()=>{
  const {serviceUrl} = context.window.BOLDRegistryLinks;
  assert.equal(serviceUrl('https://lite.example.org/lite?project=a#secret'), 'https://lite.example.org/lite');
  for (const invalid of ['https://user:pass@example.org', 'http://example.org', 'javascript:alert(1)', 'http://localhost:8888/lite']){
    assert.equal(serviceUrl(invalid), '');
  }
  const demo = {window:{BOLD_TEST:true}, URL};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/registry-links.js'),'utf8'), demo);
  assert.equal(demo.window.BOLDRegistryLinks.serviceUrl('http://localhost:8888/lite'), 'http://localhost:8888/lite');
});

test('Research lists the Problem Bank; old Benchmarks bookmarks lead there', async () => {
  const site = (await import('../src/_data/site.js')).default;
  const research = site.nav.find(group => group.label === 'Research').links;
  assert.ok(research.some(link => link.href === 'problems.html'));
  assert.ok(!research.some(link => link.href === 'benchmarks.html'));
  const redirect = fs.readFileSync(require.resolve('../src/pages/benchmarks.html'), 'utf8');
  assert.match(redirect, /http-equiv="refresh" content="0; url=problems\.html"/);
  assert.match(redirect, /href="problems\.html"/);
});

test('Apps lists the Open Intelligence Arenas first, and drafts go to its own My drafts', () => {
  const run = (can) => { const x = {window:{}, URL, BOLD:{can:() => can}}; vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/registry-links.js'),'utf8'), x); return x.window.BOLDRegistryLinks; };
  const links = run(true), apps = links.researchApps(null);
  assert.equal(apps[0].title, 'Open Intelligence Arenas');
  assert.equal(apps[0].url, 'https://arena.bold-lab.ai/bold/arenas');
  assert.ok(!apps.some(a => a.title === 'Problem Bank'));
  assert.match(links.arenaDraftsUrl(null), /\/bold\/my-drafts$/);
  assert.equal(links.arenaDraftsUrl({arenaUrl: 'https://arenas.example.org/bold/arenas'}), 'https://arenas.example.org/bold/my-drafts');
  assert.deepEqual([...run(false).researchApps(null)].map(a => a.title + ' ' + a.url), ['BOLD LLM https://chat.bold-lab.ai/']);
});

test('the Arena root and catalogue with a trailing slash both open the real import page', () => {
  for (const path of ['/', '/bold/arenas/', '/bold', '/bold/arenas#section']) {
    assert.equal(context.window.BOLDRegistryLinks.arenaDraftsUrl({arenaUrl:'https://arena.bold-lab.ai'+path}), 'https://arena.bold-lab.ai/bold/my-drafts');
  }
});

test('Apps opens AutoKaggle once in the native editor and keeps service settings separate', async () => {
  const {parseHTML} = require('linkedom');
  const {document} = parseHTML('<html><body><div data-nav-apps><button class="nav-group-label">Apps</button></div></body></html>');
  const old = [{title:'AutoKaggle Lite', href:'https://lite.example.org/lite', external:true}];
  const saved = {autokaggleUrl:'https://full.example.org/',autokaggleLiteUrl:old[0].href,arenaUrl:'https://example.org/bold/arenas'};
  const data = {settings:{doc:()=>({get:async()=>({exists:true,data:()=>saved})})},
    apps:{get:async()=>({docs:[{data:()=>({title:'Lab notebook',url:'https://notes.example.org/'})}]})}};
  const ctx = {window:{},document,URL,location:{pathname:'/bold-os/problem-new.html',search:''},
    BOLD:{onAccess:fn=>fn(),can:()=>true,getApp:()=>({})},firebase:{firestore:()=>({collection:k=>data[k]})},
    localStorage:{getItem:k=>k==='boldNavApps' ? JSON.stringify(old) : null,setItem(){}}};
  const src = name=>fs.readFileSync(require.resolve('../src/assets/js/'+name+'.js'),'utf8');
  vm.runInNewContext(src('registry-links'),ctx);
  ctx.BOLDRegistryLinks=ctx.window.BOLDRegistryLinks;
  const nav=src('bold');
  vm.runInNewContext(nav.slice(nav.indexOf('  function firestoreNav('),nav.indexOf('  function experimentsNav(')),ctx);
  ctx.appsNav();
  const entries=()=>[...document.querySelectorAll('a')];
  assert.ok(!entries().some(a=>a.href===old[0].href),'The previous sidebar cache must not launch Lite.');
  await new Promise(resolve=>setImmediate(resolve));
  const apps=entries().filter(a=>a.textContent.startsWith('AutoKaggle'));
  assert.equal(apps.length,1);
  assert.equal(apps[0].getAttribute('href'),'problem-new.html');
  assert.ok(!apps[0].hasAttribute('target'));
  assert.ok(apps[0].classList.contains('active'));
  for(const url of [saved.arenaUrl,'https://notes.example.org/']) {
    const link=entries().find(a=>a.href===url);
    assert.equal(link.target,'_blank');
    assert.equal(link.rel,'noopener noreferrer');
  }
  const settings=await ctx.BOLDRegistryLinks.loadServiceUrls();
  for(const key of ['autokaggleUrl','autokaggleLiteUrl']) {
    assert.equal(settings[key],saved[key]);
    assert.ok(ctx.BOLDRegistryLinks.builtIn.some(entry=>entry.key===key));
  }
});
