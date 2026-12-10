(function(root){
  'use strict';
  var esc=function(x){return BOLD.escapeHtml(String(x || ''));};
  function call(data){return firebase.app().functions('europe-west2').httpsCallable('panProjects')(data).then(function(r){return r.data;});}
  function clearCache(){try{Object.keys(localStorage).filter(function(k){return k.indexOf('boldProjects:')===0;}).forEach(function(k){localStorage.removeItem(k);});}catch(e){}}
  function linkedPicker(choices, ids, exclude){
    return '<fieldset><legend>Linked projects</legend><p class="field-hint">Only approved projects are listed. Their members join this private shared channel. New links need an editor of both projects.</p>'+choices.projects.filter(function(p){return p.id!==exclude;}).map(function(p){return '<label class="check-row"><input type="checkbox" data-pan-link value="'+esc(p.id)+'"'+(ids.indexOf(p.id)>=0?' checked':'')+(!p.canLink && ids.indexOf(p.id)<0?' disabled':'')+'>'+esc(p.title)+(!p.canLink?' <span class="field-hint">A project editor must add this link</span>':'')+'</label>';}).join('')+'</fieldset>';
  }
  function selected(at){return Array.from(at.querySelectorAll('[data-pan-link]:checked')).map(function(x){return x.value;});}
  function error(at,e){var x=at.querySelector('[data-pan-error]');x.textContent=e.message || 'Could not finish. Try again.';x.hidden=false;}
  async function confirm(plan,choices){
    var name=function(e){var p=choices.people.find(function(p){return p.email===e;});return p?p.name:e;};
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
  async function save(at,data,choices){
    var p=await call(Object.assign({action:'preview'},data));
    if(!await confirm(p,choices))return null;
    var result=await call(Object.assign({action:'apply',confirmation:p.confirmation},data));
    clearCache();return result;
  }
  function mountProposalLinks(at){
    var loaded=false;
    at.classList.add('pan-controls');
    BOLD.onUser(function(user){
      loaded=false;at.innerHTML='<p class="field-hint">Loading linked projects…</p>';
      if(!user)return;
      call({action:'choices'}).then(function(choices){
        at.innerHTML=linkedPicker(choices,[],null)+'<p class="field-hint">Invite additional people through People → Invite someone, as for any project.</p>';loaded=true;
      }).catch(function(e){at.textContent=e.message;});
    });
    return {ready:function(){return loaded;},read:function(){return selected(at);}};
  }
  function mountLinked(at,id,s,choices){
    if(!at || s.kind!=='pan')return;
    at.classList.add('pan-controls');
    function show(){
      at.innerHTML=(s.links.length ? s.links.map(function(id){var p=choices.projects.find(function(p){return p.id===id;});return '<a href="project.html#id='+encodeURIComponent(id)+'">'+esc(p?p.title:'Unavailable project')+'</a>';}).join('<br>') : '<span class="detail-muted">Not set</span>')+
        ' <span class="detail-act"><button type="button" class="btn-text detail-inline-edit" data-pan-edit aria-label="Edit linked projects"'+(s.canEdit?'':' disabled title="Only project editors can change linked projects."')+'>Edit</button></span>';
      at.querySelector('[data-pan-edit]').onclick=edit;
    }
    function edit(){
      at.innerHTML=linkedPicker(choices,s.links,id)+'<div class="field-error" data-pan-error role="alert" hidden></div><button type="button" class="btn" data-pan-links-save>Review linked projects</button> <button type="button" class="btn-text" data-pan-links-cancel>Cancel</button>';
      at.querySelector('[data-pan-links-cancel]').onclick=show;
      at.querySelector('[data-pan-links-save]').onclick=async function(){
        var b=this;b.disabled=true;
        try{var r=await save(at,{id:id,operation:'update',kind:'pan',linkedProjectIds:selected(at)},choices);if(r)location.reload();}
        catch(e){error(at,e);}finally{b.disabled=false;}
      };
    }
    show();
  }
  // Loaded once per project while the page is open: the project page redraws on every workspace
  // update, and a change here reloads the page anyway.
  var loads={};
  function load(id){
    return loads[id] || (loads[id]=Promise.all([call({action:'snapshot',id:id}),call({action:'choices'})]).catch(function(e){delete loads[id];throw e;}));
  }
  // opts.badge: shown as a badge (the project page's head), which opens its editor.
  async function mountProject(at,id,linkedAt,opts){
    if(!at)return;
    var badge=!!(opts&&opts.badge);
    at.classList.add('pan-controls');
    if(!loads[id])at.innerHTML=badge?'':'<p class="field-hint">Loading project kind…</p>';
    try{
      var loaded=await load(id),s=loaded[0],choices=loaded[1];
      if(!at.isConnected)return;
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
          ' <span class="detail-act"><button type="button" class="btn-text detail-inline-edit" data-pan-kind-edit aria-label="Edit project kind"'+(s.canEdit?'':' disabled title="Only project editors can convert this project."')+'>Edit</button></span>'+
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
          try{var r=await save(at,{id:id,operation:'update',kind:select.value},choices);if(r)location.reload();}
          catch(e){error(at,e);}finally{button.disabled=select.value===s.kind;}
        };
      }
      showKind();
      mountLinked(linkedAt,id,s,choices);
    }catch(e){at.innerHTML='<p class="field-hint">'+esc(e.message)+'</p>';if(linkedAt)linkedAt.textContent=e.message;}
  }
  async function rename(id,name){
    var choices=await call({action:'choices'});
    return save(null,{id:id,operation:'update',kind:'pan',channelName:name},choices);
  }
  root.BoldPanProjects={mountProposalLinks:mountProposalLinks,mountProject:mountProject,rename:rename};
})(window);
