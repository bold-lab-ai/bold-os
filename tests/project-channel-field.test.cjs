const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {parseHTML}=require('linkedom');
for(const kind of ['normal','pan'])test(kind+' uses the shared channel editor, live rename preview and prefix rules',async()=>{
 const {document}=parseHTML('<html><body></body></html>'),requests=[];let timer;
 const ctx={document,BOLD:{escapeHtml:s=>s},clearTimeout(){},setTimeout(fn){timer=fn;},firebase:{app:()=>({functions:()=>({httpsCallable:()=>async data=>{requests.push(data);return {data:{exists:false}};}})})}};
 vm.createContext(ctx);
 for(const file of ['card-model.js','project-fields.js'])vm.runInContext(fs.readFileSync('src/assets/js/'+file,'utf8'),ctx);
 const prefix=kind==='pan'?'pan-':'proj-';
 document.body.innerHTML=ctx.channelEntryHtml('#'+prefix+'old',kind);
 const input=document.getElementById('pfChannel');assert.equal(input.getAttribute('placeholder'),'#'+prefix+'name');
 const field=ctx.wireChannelField('save','#'+prefix+'old',{id:'test',kind});
 input.value='Continual Learning';field.refresh();await timer();await new Promise(r=>setImmediate(r));
 assert.equal(requests[0].name,prefix+'continual-learning');assert.equal(requests[0].mode,'check');
 assert.ok(document.getElementById('channelStatus').textContent.includes('#'+prefix+'old will be renamed #'+prefix+'continual-learning'));
 input.dispatchEvent(new document.defaultView.Event('blur'));assert.equal(input.value,'#'+prefix+'continual-learning');
 assert.ok(field.effects(prefix+'continual-learning')[0].includes('same channel, same people'));
 assert.equal(ctx.normalizeProjectChannel('x'.repeat(80-prefix.length),kind).name.length,80);
 assert.ok(ctx.normalizeProjectChannel(prefix,kind).error);
});
