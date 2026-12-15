(function(root){
  'use strict';
  var esc=function(x){return BOLD.escapeHtml(String(x || ''));};
  function call(data){return firebase.app().functions('europe-west2').httpsCallable('panProjects')(data).then(function(r){return r.data;});}
  function clearCache(){try{Object.keys(localStorage).filter(function(k){return k.indexOf(BOLD.dataCacheKey('boldProjects:'))===0;}).forEach(function(k){localStorage.removeItem(k);});}catch(e){}}
  function linkedPicker(choices, ids, exclude){
    return '<fieldset><legend>Linked projects</legend><p class="field-hint">Only approved projects are listed. Their members join this private shared channel. New links need an editor of both projects.</p>'+choices.projects.filter(function(p){return p.id!==exclude;}).map(function(p){return '<label class="check-row"><input type="checkbox" data-pan-link value="'+esc(p.id)+'"'+(ids.indexOf(p.id)>=0?' checked':'')+(!p.canLink && ids.indexOf(p.id)<0?' disabled':'')+'>'+esc(p.title)+(!p.canLink?' <span class="field-hint">A project editor must add this link</span>':'')+'</label>';}).join('')+'</fieldset>';
  }
  function selected(at){return Array.from(at.querySelectorAll('[data-pan-link]:checked')).map(function(x){return x.value;});}
  function error(at,e){var x=at.querySelector('[data-pan-error]');x.textContent=e.message || 'Could not finish. Try again.';x.hidden=false;}
  async function confirm(plan){
    var name=function(e){var p=(plan.names || []).find(function(p){return p.email===e;});return p?p.name:e;};
    var channelEffect=plan.create && !plan.channelId ? 'Create the private Slack channel #'+plan.name
      : plan.currentName!==plan.name ? 'Rename the existing channel to #'+plan.name+'; keep its channel ID, history and existing project data'
      : 'Update the linked projects for #'+plan.name+'; keep the same channel and history';
    var effects=[channelEffect];
    if(plan.kind==='normal' && plan.oldKind==='pan')effects.push('Remove all '+plan.removedProjects.length+' linked-project relationships and withdraw their inherited membership. The linked projects themselves are kept.');
    if(plan.add.length)effects.push('Invite '+plan.add.map(name).join(', ')+' to the shared private channel; they can read its existing history');
    if(plan.remove.length)effects.push('Remove '+plan.remove.map(name).join(', ')+' from the shared channel. Explicit members and people with another membership source remain.');
    if(plan.kind==='pan' && plan.links.length)effects.push('Keep membership in sync with linked projects: future joins and leaves change shared-channel access automatically');
    return BOLD.confirmAlways({title:plan.create?'Create this pan-project?':plan.kind!==plan.oldKind?'Switch to '+(plan.kind==='pan'?'a pan-project':'a normal project')+'?':plan.currentName!==plan.name?'Change the Slack channel?':'Update linked projects?',go:!plan.create && plan.kind===plan.oldKind && plan.currentName!==plan.name?'Save':'Confirm',effects:effects});
  }
  async function save(at,data){
    var p=await call(Object.assign({action:'preview'},data));
    if(!await confirm(p))return null;
    var result=await call(Object.assign({action:'apply',confirmation:p.confirmation},data));
    clearCache();return result;
  }
  // The propose form's links: the projects to choose from, loaded once it's a pan-project (load()).
  function mountProposalLinks(at){
    var loaded=false,wanted=false,user=null,turn=0;
    at.classList.add('pan-controls');
    function load(){
      wanted=true;
      if(loaded || !user)return;
      var mine=++turn;
      at.innerHTML='<p class="field-hint">Loading linked projects…</p>';
      call({action:'choices'}).then(function(choices){
        if(mine!==turn)return;
        at.innerHTML=linkedPicker(choices,[],null)+'<p class="field-hint">Invite additional people through People → Invite someone, as for any project.</p>';loaded=true;
      }).catch(function(e){if(mine===turn)at.textContent=e.message;});
    }
    BOLD.onUser(function(u){user=u;loaded=false;turn++;at.innerHTML='';if(wanted)load();});
    return {load:load,ready:function(){return loaded;},read:function(){return selected(at);}};
  }
  function mountLinked(at,id,s){
    if(!at || s.kind!=='pan')return;
    at.classList.add('pan-controls');
    function show(){
      at.innerHTML=(s.links.length ? (s.linked || s.links.map(function(x){return {id:x};})).map(function(p){return '<a href="project.html#id='+encodeURIComponent(p.id)+'">'+esc(p.title || 'Unavailable project')+'</a>';}).join('<br>') : '<span class="detail-muted">Not set</span>')+
        ' <span class="detail-act">'+BOLD.pencilButton(' data-pan-edit',s.canEdit?'':'Only project editors can change linked projects.','the linked projects')+'</span>';
      at.querySelector('[data-pan-edit]').onclick=edit;
    }
    // The projects to choose from are loaded only here.
    async function edit(){
      at.innerHTML='<p class="field-hint">Loading the projects to link…</p>';
      var choices;
      try{choices=await call({action:'choices'});}catch(e){show();at.insertAdjacentHTML('beforeend','<p class="field-error" role="alert">'+esc(e.message)+'</p>');return;}
      if(!at.isConnected)return;
      at.innerHTML=linkedPicker(choices,s.links,id)+'<div class="field-error" data-pan-error role="alert" hidden></div><button type="button" class="btn" data-pan-links-save>Review linked projects</button> <button type="button" class="btn-text" data-pan-links-cancel>Cancel</button>';
      at.querySelector('[data-pan-links-cancel]').onclick=show;
      at.querySelector('[data-pan-links-save]').onclick=async function(){
        var b=this;b.disabled=true;
        try{var r=await save(at,{id:id,operation:'update',kind:'pan',linkedProjectIds:selected(at)});if(r)location.reload();}
        catch(e){error(at,e);}finally{b.disabled=false;}
      };
    }
    show();
  }
  // A pan-project's links and how its last change went (snapshot), loaded once while the page is open: the project page
  // redraws on every workspace update, and a change here reloads the page anyway. An ordinary project loads nothing.
  var loads={};
  function load(id){
    return loads[id] || (loads[id]=call({action:'snapshot',id:id}).catch(function(e){delete loads[id];throw e;}));
  }
  // opts.badge: shown as a badge (the project page's head), which opens its editor. opts.kind, opts.canEdit: what the page
  // already knows of it, so it shows at once.
  async function mountProject(at,id,linkedAt,opts){
    if(!at)return;
    var badge=!!(opts&&opts.badge), known=opts&&opts.kind?{kind:opts.kind,canEdit:!!opts.canEdit,error:''}:null, s=known;
    at.classList.add('pan-controls');
    if(!known && !loads[id])at.innerHTML=badge?'':'<p class="field-hint">Loading project kind…</p>';
    try{
      function showKind(){
        at.classList.remove('is-editing');
        if(badge){
          // Only a pan-project says so; an ordinary one is made one from Manage (at.panEdit).
          at.panEdit=editKind;
          if(s.kind!=='pan'){at.innerHTML=s.error?'<p class="field-error">'+esc(s.error)+'</p>':'';return;}
          at.innerHTML='<button type="button" class="badge badge-kind" data-pan-kind-edit'+(s.canEdit?' title="Change the project kind"':' disabled title="Only project editors can convert this project."')+'>'+esc(s.kind==='pan'?'Pan-project':'Normal project')+'</button>'+
            (s.error?'<p class="field-error">'+esc(s.error)+'</p>':'');
          at.querySelector('[data-pan-kind-edit]').onclick=editKind;
          return;
        }
        at.innerHTML=esc(s.kind==='pan'?'Pan-project':'Normal project')+
          ' <span class="detail-act">'+BOLD.pencilButton(' data-pan-kind-edit',s.canEdit?'':'Only project editors can convert this project.','the project’s kind')+'</span>'+
          (s.error?'<p class="field-error">'+esc(s.error)+'</p>':'');
        at.querySelector('[data-pan-kind-edit]').onclick=editKind;
      }
      function editKind(){
        at.classList.add('is-editing');
        at.innerHTML='<select aria-label="Project kind" id="panKind"><option value="normal"'+(s.kind==='normal'?' selected':'')+'>Normal project</option><option value="pan"'+(s.kind==='pan'?' selected':'')+'>Pan-project</option></select>'+
          '<p data-pan-warning class="field-hint" hidden>Switching to a normal project removes all linked-project relationships and members inherited only through those links. Explicit members remain. You will review the affected people before confirming.</p>'+
          '<div class="field-error" data-pan-error role="alert" hidden></div><div class="stage-fields-actions"><button class="btn" type="button" data-pan-save disabled>Save</button> <button class="btn" type="button" data-pan-kind-cancel>Cancel</button></div>';
        var select=at.querySelector('#panKind'),button=at.querySelector('[data-pan-save]');
        select.onchange=function(){button.disabled=select.value===s.kind;at.querySelector('[data-pan-warning]').hidden=!(s.kind==='pan'&&select.value==='normal');};
        at.querySelector('[data-pan-kind-cancel]').onclick=showKind;
        button.onclick=async function(){
          button.disabled=true;at.querySelector('[data-pan-error]').hidden=true;
          try{var r=await save(at,{id:id,operation:'update',kind:select.value});if(r)location.reload();}
          catch(e){error(at,e);}finally{button.disabled=select.value===s.kind;}
        };
      }
      if(known){
        showKind();
        if(known.kind!=='pan')return;
      }
      s=await load(id);
      if(!at.isConnected)return;
      if(!at.classList.contains('is-editing'))showKind();
      mountLinked(linkedAt,id,s);
    }catch(e){if(!known)at.innerHTML='<p class="field-hint">'+esc(e.message)+'</p>';if(linkedAt)linkedAt.textContent=e.message;}
  }
  async function rename(id,name){
    return save(null,{id:id,operation:'update',kind:'pan',channelName:name});
  }
  root.BoldPanProjects={mountProposalLinks:mountProposalLinks,mountProject:mountProject,rename:rename};
})(window);
