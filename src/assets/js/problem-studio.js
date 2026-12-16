// The shared Studio workspace lives in Arena. Only the callable knows how to contact it.
var BoldProblemStudio = (function(){
  'use strict';
  var byId = id => document.getElementById(id);
  var root = byId('verifierStudio'), esc = BOLD.escapeHtml;
  var active = null;
  function reset(){
    if (!root) return;
    if (active) clearTimeout(active.timer);
    active = null;
    root.replaceChildren();
    root.hidden = true;
    byId('problemBody').hidden = false;
  }
  function stage(d){
    if (d.shipment) return 'Published';
    if (d.build_job?.status === 'running') return 'Building';
    if (d.build?.passed) return 'Checks passed';
    return d.frozen ? 'Frozen contract' : 'Draft';
  }
  async function call(ctx, operation, payload){
    var run = firebase.app().functions('europe-west2').httpsCallable('benchmarkRegistry',{timeout:200000});
    var result = await run({action:'arena_studio', ...ctx.target, operation, payload});
    return result.data;
  }
  async function open(problem, project, onReturn){
    reset();
    var ctx = active = {
      problem, project, onReturn, tab:'chat', pending:false,
      target:{problem_id:problem.id, project_id:project?.id || '', project_board:project?.board || ''}
    };
    var data = await call(ctx, 'open', {});
    if (ctx !== active) return;
    ctx.doc = data;
    byId('problemBody').hidden = true;
    root.hidden = false;
    draw(ctx);
    byId('vsTitle').focus();
  }
  function button(key, text, primary, disabled){
    return '<button type="button" class="'+(primary ? 'btn btn-box' : 'btn-text')+'" data-studio="'+key+'"'+
      (disabled ? ' disabled' : '')+'>'+text+'</button>';
  }
  function code(hash){ return '<code title="'+esc(hash)+'">'+esc(hash.slice(0,12))+'</code>'; }
  function choices(d){
    var q=d.question_choices?.[0];
    if (!q) return '';
    return '<div class="vs-choices"><h4>'+esc(q.label)+'</h4>'+q.options.map((o,i)=>
      '<button type="button" data-answer="'+i+'">'+esc(o.label)+(o.recommended?' · Recommended':'')+
      (o.description?'<small>'+esc(o.description)+'</small>':'')+'</button>').join('')+'</div>';
  }
  function renderChat(ctx, editable){
    var messages=ctx.doc.messages.map(m=>'<div class="vs-turn'+(m.role==='user'?' vs-member':'')+'"><b>'+
      (m.role==='user'?'Researcher':'AutoKaggle')+'</b><p>'+esc(m.content)+'</p></div>').join('');
    return '<div id="vsLog" role="log" aria-label="Verifier conversation">'+messages+'</div>'+
      (editable ? choices(ctx.doc)+'<label class="vs-label" for="vsMessage">Your reply</label>'+
        '<textarea id="vsMessage" rows="3" maxlength="16000" placeholder="Describe an input, a scoring rule or a change…"></textarea>'+
        '<div class="vs-row"><small>Shared with BOLD members</small>'+button('message','Send',true)+'</div>' : '');
  }
  function renderContract(d, editable){
    return '<label class="vs-label" for="vsYaml">verifier.yaml</label>'+
      '<textarea id="vsYaml" rows="18" spellcheck="false" maxlength="100000" placeholder="Start in the conversation or paste a verifier contract."'+
      (editable?'':' readonly')+'></textarea>'+
      (editable?'<div class="vs-row"><small>Review the saved contract before you freeze it.</small>'+button('yaml','Save and check',true)+'</div>':'');
  }
  function renderChecks(d, running){
    var body = '';
    if (running) return '<p>Building and checking the verifier. This page updates automatically.</p>'+button('cancel','Cancel build');
    if (d.build) {
      body += '<p>'+(d.build.passed?'The verifier passed the build checks.':'The current build did not pass all release checks.')+'</p>';
      body += '<ul class="vs-checks">'+d.build.checks.map(c=>'<li><span>'+esc(c.name.replace(/_/g,' '))+'</span><strong>'+
        (c.passed?'Passed':'Failed')+'</strong></li>').join('')+'</ul>';
      if (d.build.lock_sha256) body+='<p>Build '+code(d.build.lock_sha256)+'</p>';
    } else if (d.build_job) body+='<p>'+esc(d.build_job.message || 'No current build. Start a new build.')+'</p>';
    if (!d.source_changed && !d.shipment) {
      if (d.build) body+='<label class="vs-label" for="vsFeedback">Change request (optional)</label>'+
        '<textarea id="vsFeedback" rows="2" maxlength="8000" placeholder="What should the builder fix?"></textarea>';
      body+=button('build',d.build?'Rebuild verifier':'Build verifier',!d.build?.passed);
    }
    return body;
  }
  function sharing(d){
    if (d.shipment) {
      return '<p>The checked verifier is public. Updates require a reviewed renewal.</p>'+
        (d.shipment.page_url?'<a href="'+esc(d.shipment.page_url)+'" target="_blank" rel="noopener noreferrer">View published verifier ↗</a>':'')+
        '<p>Verifier <code>'+esc(d.shipment.verifier_id)+'</code></p>';
    }
    if (!d.build?.passed || d.source_changed) return '<p>Only BOLD members can see this workspace. Public release requires a checked build.</p>';
    if (!d.can_publish) return '<p>Only the problem owner, a PI or an administrator can publish this build.</p>';
    if (d.visibility==='public') return '<p>Public access selected. This build is still private until you publish it.</p>'+
      '<div class="vs-actions">'+button('publish','Publish to Arena',true)+button('private','Keep in BOLD')+'</div>';
    return '<p>The checked build is available to BOLD members in Arena. You can finish here.</p>'+button('public','Set up public release');
  }
  function sidebar(d, running, talk){
    var main='';
    if (d.source_changed && !d.shipment) main+='<p>The Problem Bank brief has changed. '+(d.frozen?'Reopen the contract to update it.':'Review the changes before continuing.')+'</p>'+
      (!d.frozen?button('refresh','Use updated brief',true):'');
    if (!d.frozen) {
      if (d.valid) main+='<p>The contract is valid. Review the scoring rules and inputs.</p>';
      else if (d.draft_yaml) main+='<p role="alert">'+esc(d.validation_error || 'Check the scoring rules.')+'</p>';
      if (d.missing_decisions.length) main+='<h4>Still needed</h4><ul>'+d.missing_decisions.map(s=>'<li>'+esc(({submission:'Submission format',fixed:'Fixed inputs and resources',evaluation:'Evaluation procedure',metrics:'Scoring rules',frontier:'How to rank results'})[s] || s.replace(/_/g,' '))+'</li>').join('')+'</ul>';
      if (d.confirmed_slots.length) main+='<p>Confirmed · '+esc(d.confirmed_slots.join(', ').replace(/_/g,' '))+'</p>';
      if (d.valid && !d.source_changed) main+='<div class="vs-actions">'+(talk ? button('review','Review contract',true) : button('freeze','Confirm and freeze',true))+'</div>';
    } else {
      main+='<p>'+esc(d.title)+'</p><p>Contract '+code(d.spec_sha256)+'</p>'+renderChecks(d,running);
      if (!running && !d.shipment) main+='<p>'+button('unfreeze','Reopen contract')+'</p>';
    }
    return '<aside><h3>'+stage(d)+'</h3>'+main+'<div class="vs-access"><h3>'+
      (d.shipment?'Public on Arena':'BOLD only')+'</h3>'+sharing(d)+'</div></aside>';
  }
  function draw(ctx){
    var d=ctx.doc, running=d.build_job?.status==='running', editable=!d.frozen && !d.source_changed && !d.shipment && !running;
    var talk=ctx.tab==='chat';
    clearTimeout(ctx.timer);
    root.innerHTML='<div class="vs-row"><span class="vs-label">AutoKaggle / Verifier</span>'+
      '<div class="vs-actions">'+button('status','Refresh')+button('back','Back to problem')+'</div></div>'+
      '<h2 id="vsTitle" tabindex="-1">'+esc(ctx.problem.title)+'</h2>'+
      (ctx.project?'<p>Project · '+esc(ctx.project.title)+'</p>':'')+
      '<details><summary>Research brief</summary><p>'+esc(d.summary)+'</p></details>'+
      '<div role="status" id="vsStatus" aria-live="polite"></div>'+
      '<div class="vs-layout"><div class="vs-work"><div class="vs-nav" role="group" aria-label="Verifier editor">'+
        ['chat','contract'].map((key,i)=>'<button type="button" class="btn-text" data-studio="'+key+
        '" aria-pressed="'+(key===ctx.tab)+'">'+(i?'Contract':'Conversation')+'</button>').join('')+'</div>'+
        (talk?renderChat(ctx,editable):renderContract(d,editable))+'</div>'+sidebar(d,running,talk)+'</div>';
    var log=byId('vsLog');
    if (log) log.scrollTop=log.scrollHeight;
    if (byId('vsYaml')) byId('vsYaml').value=ctx.yaml ?? d.draft_yaml;
    if (byId('vsMessage')) byId('vsMessage').value=ctx.message || '';
    if (byId('vsFeedback')) byId('vsFeedback').value=ctx.feedback || '';
    root.querySelectorAll('[data-answer]').forEach(b=>{
      b.onclick=()=>{
        if (ctx!==active || ctx.pending) return;
        var value=d.question_choices[0].options[Number(b.dataset.answer)].value;
        var field=byId('vsMessage');
        var note=field.value===ctx.selection?'':field.value.trim();
        var next=note ? note+'\n'+value : value;
        if (next.length>16000) {
          byId('vsStatus').textContent='Shorten your reply before adding this option.';
          return;
        }
        field.value=next;
        ctx.selection=value;
        field.focus();
      };
    });
    root.querySelectorAll('[data-studio]').forEach(b=>{b.onclick=()=>act(ctx,b.dataset.studio);});
    if (running) ctx.timer=setTimeout(()=>act(ctx,'status'),3500);
  }
  function ask(title,go,effects){ return BOLD.confirmAction({title,go,effects,always:true}); }
  async function act(ctx,key){
    if (ctx!==active || ctx.pending) return;
    clearTimeout(ctx.timer);
    var d=ctx.doc, status=byId('vsStatus'), args={revision:d.revision}, op=key;
    var prompt, ok;
    if (byId('vsMessage')) ctx.message=byId('vsMessage').value;
    if (byId('vsYaml')) ctx.yaml=byId('vsYaml').value;
    if (byId('vsFeedback')) ctx.feedback=byId('vsFeedback').value;
    var dirty=ctx.yaml!==undefined && ctx.yaml!==d.draft_yaml;
    if (['chat','contract','review'].includes(key)) {
      ctx.tab=key==='chat'?'chat':'contract';
      draw(ctx);
      if (key==='review') byId('vsYaml').focus();
      return;
    }
    if (key==='back') {
      if ((dirty || ctx.message?.trim() || ctx.feedback?.trim()) &&
          !await ask('Discard your unsaved text?','Discard',['Saved messages and contracts stay in Arena.'])) return;
      if (ctx!==active) return;
      ctx.onReturn(stage(d)+(d.shipment?' · Arena':' · BOLD only'));
      reset();
      byId('addVerifier')?.focus();
      return;
    }
    if (dirty && !['yaml','status'].includes(key)) {
      status.textContent='Save the edited contract or refresh it before continuing.';
      return;
    }
    switch(key){
      case 'status':
        if (dirty) prompt=['Refresh the contract?','Refresh',['Replace unsaved YAML with the last saved version.']];
        args={}; break;
      case 'message':
        args.message=ctx.message.trim();
        if (!args.message) return byId('vsMessage').focus();
        prompt=['Send this reply?','Send',['The Arena agent will use your message and the shared brief to update this contract.']]; break;
      case 'yaml':
        args.yaml=ctx.yaml;
        if (!args.yaml.trim()) return byId('vsYaml').focus();
        break;
      case 'refresh':
        op='open'; args.refresh_source=true;
        prompt=['Use the updated brief?','Update brief',['Keep the draft and conversation. Clear earlier confirmations and build checks.']]; break;
      case 'freeze':
        prompt=['Freeze this contract?','Freeze',['Confirm all populated decisions and lock the saved YAML for the build. You can reopen it before publication.']]; break;
      case 'unfreeze':
        prompt=['Reopen this contract?','Reopen',['Cancel any public release selection. Review and freeze your changes before building again.']]; break;
      case 'build':
        if (ctx.feedback?.trim()) args.feedback=ctx.feedback.trim();
        prompt=['Build the verifier?','Build',['Start an Arena build and run its checks. This does not publish the problem.']]; break;
      case 'cancel':
        prompt=['Stop this build?','Stop build',['Arena will stop the current build. The frozen contract stays saved.']]; break;
      case 'public': case 'private':
        op='visibility'; args.visibility=key==='public'?'public':'bold_only'; args.spec_sha256=d.spec_sha256;
        if (key==='public') prompt=['Prepare a public release?','Select public access',['Only the checked build can go public. You will confirm publication separately.']];
        break;
      case 'publish':
        args.spec_sha256=d.spec_sha256; args.lock_sha256=d.build.lock_sha256;
        prompt=['Publish this build outside BOLD?','Publish to Arena',[
          'Anyone can see the Arena entry, the verifier title, participant files and scoring rules. Check them for private data.',
          'The conversation and internal brief stay in BOLD. You cannot withdraw this release from here.',
          'Publish build '+args.lock_sha256.slice(0,12)+' for '+d.title+'.']]; break;
      default: return;
    }
    ctx.pending=true;
    try {
      ok=!prompt || await ask(...prompt);
      if (!ok || ctx!==active) return;
      root.setAttribute('aria-busy','true');
      root.querySelectorAll('button,textarea').forEach(b=>{b.disabled=true;});
      status.textContent=key==='message'?'Preparing a reply…':'Syncing with Arena…';
      if (key==='freeze') {
        var confirmed=await call(ctx,'confirm',args);
        if (ctx!==active) return;
        ctx.doc=confirmed;
        args.revision=confirmed.revision;
      }
      var result=await call(ctx,op,args);
      if (ctx!==active) return;
      ctx.doc=result;
      ctx.yaml=undefined;
      if (key==='message') ctx.message='';
      if (key==='build') ctx.feedback='';
      if (key==='freeze') ctx.tab='contract';
      if (key==='unfreeze') ctx.tab='chat';
      draw(ctx);
      if (key==='yaml') byId('vsStatus').textContent=result.valid?'Contract saved and checked.':'Draft saved. Check the validation message.';
      if (key==='message') byId('vsMessage')?.focus();
    } catch(e){
      if (ctx===active) {
        status.textContent=(e.message || 'Could not sync with Arena.')+' Refresh to check the saved version.';
        root.querySelectorAll('button,textarea').forEach(b=>{b.disabled=false;});
      }
    } finally {
      ctx.pending=false;
      if (ctx===active) root.removeAttribute('aria-busy');
      if (!ok && ctx===active && d.build_job?.status==='running') ctx.timer=setTimeout(()=>act(ctx,'status'),3500);
    }
  }
  return {open,reset};
})();
