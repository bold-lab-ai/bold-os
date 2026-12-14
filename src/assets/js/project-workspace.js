// A project's private library. Keep the whole editor across project page redraws.
// The browser sends library ids only. Google files open in their original editors.
window.BoldProjectWorkspace = (function(){
  var esc = BOLD.escapeHtml;
  var names = {page:'Page',text:'Text',section:'Section', folder:'Folder', doc:'Google Doc', slides:'Google Slides', sheet:'Google Sheet', file:'Upload file', link:'Add existing link'};
  var paths = {
    home:'M3 10l9-7 9 7v11h-7v-7h-4v7H3z',
    section:'M3 5h18M3 10h10M3 16h18M3 21h10',
    text:'M4 5h16M4 10h12M4 15h16M4 20h9',
    plus:'M5 12h14M12 5v14',
    pencil:'M4 16L17 3l4 4L8 20l-5 1z M14 6l4 4',
    chevron:'M9 5l7 7-7 7',
    page:'M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6m-6 4h5',
    folder:'M2 5h7l2 3h11v12H2z M2 10h20',
    doc:'M5 2h14v20H5z M9 8h6m-6 4h6m-6 4h4',
    sheet:'M3 4h18v16H3z M3 9h18M3 14h18M9 9v11m6-11v11',
    slides:'M2 4h20v13H2z M12 17v4m-5 0h10 M7 9h10m-10 4h5',
    file:'M4 15v6h16v-6 M12 16V3m-5 5 5-5 5 5',
    link:'M10 14l4-4 M7 11l-2 2a4 4 0 0 0 6 6l3-3 M10 8l3-3a4 4 0 0 1 6 6l-2 2',
    lock:'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
    refresh:'M20 11a8 8 0 1 0-1 5 M20 5v6h-6',
    copy:'M9 9h12v12H9z M5 15H3V3h12v2'
  };
  function icon(kind){
    return '<svg class="lib-icon lib-'+kind+'" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[kind]+'"/></svg>';
  }
  function button(action,label,title){
    return '<button type="button" class="btn-text" data-do="'+action+'"'+(title ? ' aria-label="'+title+'" title="'+title+'"' : '')+'>'+label+'</button>';
  }
  function date(t){ return new Date(t).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}); }
  function create(pid,email,transport){
    var root = document.createElement('section');
    var items=[], current, editing=false, dead=false, busy=false, closed=new Set();
    var entry = (location.hash.match(/&entry=([\w-]+)/) || [])[1];
    var call = transport || function(data){
      return BOLD.getApp().functions('europe-west2').httpsCallable('projectLibrary')(Object.assign({project:pid},data)).then(function(r){return r.data;});
    };
    root.className='lib';
    root.innerHTML='<div class="lib-bar">'+button('home',icon('home')+'Home','Workspace home')+
      '<span class="lib-private">'+icon('lock')+'Project members only</span><span class="lib-spacer"></span>'+
      '<label class="lib-find">'+icon('search')+'<input type="search" class="no-tags" aria-label="Search workspace" placeholder="Search workspace"></label>'+
      button('refresh',icon('refresh'),'Refresh workspace')+'<div class="lib-top-new"></div></div>'+
      '<div class="lib-status" role="status"></div><div class="lib-results" hidden></div><article></article>';
    function find(s){ return root.querySelector(s); }
    var article=find('article'), results=find('.lib-results'), search=find('input'), status=find('.lib-status');
    var byId=new Map(), children=new Map();
    function destroy(){
      dead=true; items=[]; current=null; byId.clear(); children.clear();
      root.textContent='Only project members can open this workspace.';
    }
    async function run(fn){
      if (busy || dead) return;
      busy=true;
      root.setAttribute('aria-busy','true');
      status.textContent='';
      var delay=setTimeout(function(){status.textContent='Loading…';},300);
      try { await fn(); }
      catch (err){
        if (/permission-denied/.test(err.code)) destroy();
        else status.textContent=err.message || 'Could not load the workspace. Please try again.';
      } finally {
        clearTimeout(delay);
        if (status.textContent==='Loading…') status.textContent='';
        busy=false;
        root.removeAttribute('aria-busy');
      }
    }
    function get(id){ return byId.get(id); }
    function contains(i){ return i && ['section','folder','page'].includes(i.kind); }
    function locationId(){ return contains(current) ? current.id : current?.parent || ''; }
    function path(id){
      var list=[], seen=new Set();
      for (var p=get(id); p && !seen.has(p.id); p=get(p.parent)){
        seen.add(p.id);
        list.push(p);
      }
      return list.reverse();
    }
    function label(i){
      if (i.id==='abstract') return 'Project overview';
      if (i.kind==='link') return 'Link';
      if (i.kind==='file') return 'File';
      return names[i.kind];
    }
    function menu(parent,top){
      var title=top?'New':'Add to '+(get(parent)?.title || 'home');
      return '<details class="lib-new'+(top?' lib-primary':'')+'"><summary aria-label="'+esc(title)+'" title="'+esc(title)+'">'+
        icon('plus')+(top?'New':'')+'</summary><div class="lib-menu">'+Object.keys(names).map(function(k){
          return '<button type="button" data-new="'+k+'" data-parent="'+parent+'">'+icon(k)+names[k]+'</button>';
        }).join('')+'</div></details>';
    }
    function row(i,depth,matching){
      var section=i.kind==='section' && !matching, text=i.kind==='text' && !matching;
      var expandable=!matching && (section || children.has(i.id)), expanded=!closed.has(i.id);
      var toggle=expandable ? '<button type="button" class="lib-toggle" data-fold="'+i.id+'" aria-label="Toggle '+esc(i.title)+'" aria-expanded="'+expanded+'">'+icon('chevron')+'</button>' : '<span class="lib-indent"></span>';
      var edit=!i.fixed && (text || section) ? '<button type="button" class="lib-inline-edit" data-edit-item="'+i.id+'" aria-label="Edit '+esc(i.title)+'" title="Edit">'+icon('pencil')+'</button>' : '';
      var html='<div class="lib-row'+(section?' lib-heading':text?' lib-note':'')+'" style="--depth:'+depth+'">'+toggle;
      var title=esc(i.title);
      if (text) html+='<div class="md-desc lib-body">'+BoldMarkdown.render(i.text)+'</div>';
      else if (section) html+='<h3><button type="button" data-open="'+i.id+'">'+title+'</button></h3><span class="lib-line"></span>';
      else {
        var context=matching ? path(i.parent).map(function(a){return a.title;}).join(' / ') : '';
        html+='<button type="button" class="lib-item" data-open="'+i.id+'">'+icon(i.kind)+
          '<span class="lib-name">'+title+(context?'<small>'+esc(context)+'</small>':'')+'</span>'+
          '<span class="lib-type">'+esc(i.missing?'Set up':label(i))+'</span></button>';
      }
      return html+edit+(contains(i) && !matching?menu(i.id,false):'<span class="lib-tail"></span>')+'</div>';
    }
    // Flatten expanded branches iteratively so a deep tree does not consume the JS call stack.
    function outline(parent){
      var stack=[], seen=new Set(), html=[];
      function push(id,depth){
        var rows=children.get(id) || [];
        for (var n=rows.length-1; n>=0; n--) stack.push([rows[n],depth]);
      }
      push(parent,0);
      while (stack.length){
        var pair=stack.pop(), i=pair[0], depth=pair[1];
        if (seen.has(i.id)) continue;
        seen.add(i.id);
        html.push(row(i,depth,false));
        if (!closed.has(i.id)) push(i.id,depth+1);
      }
      return html.join('');
    }
    function filter(){
      var q=search.value.toLowerCase().trim();
      results.hidden=!q;
      article.hidden=!!q;
      results.innerHTML=q ? items.filter(function(i){return (i.text || i.title).toLowerCase().includes(q);}).map(function(i){
        return row(i,0,true);
      }).join('') || '<p>No matches</p>' : '';
    }
    function clearSearch(){ search.value=''; filter(); }
    function address(){
      if (!root.isConnected || !location.hash.includes('tab=workspace')) return;
      history.replaceState(null,'',location.hash.replace(/&entry=[^&]*/g,'')+(current?'&entry='+current.id:''));
    }
    function addBar(parent){
      return '<div class="lib-add">'+['text','page','section'].map(function(kind){
        return '<button type="button" data-new="'+kind+'" data-parent="'+parent+'">'+icon('plus')+
          (kind==='text'?'Add text':kind==='page'?(get(parent)?.kind==='page'?'Add subpage':'Add page'):'Add section')+'</button>';
      }).join('')+'</div>';
    }
    function draw(){
      editing=false;
      clearSearch();
      address();
      var i=current;
      find('.lib-top-new').innerHTML=menu(locationId(),true);
      if (!i){
        article.innerHTML='<div class="lib-outline">'+outline('')+'</div>'+addBar('');
        return;
      }
      var crumbs=path(i.parent).map(function(f){return '<button type="button" data-open="'+f.id+'" class="btn-text">'+esc(f.title)+'</button> / ';}).join('');
      var controls='<div class="lib-controls"><span>'+crumbs+icon(i.kind)+esc(label(i))+'</span><span class="lib-spacer"></span>'+
        button('copy',icon('copy'),'Copy workspace link')+(i.kind==='page' && i.version ? button('history','History'):'')+
        (i.meeting || (i.fixed && i.id!=='reading-list')?'':button('edit','Edit'))+'</div>';
      var body='';
      if (i.missing) body='<p>'+(i.meeting ? button('meetings','Set up or link files in Meetings →') : button('experiments','Create Experiments Google Doc'))+'</p>';
      else if (i.kind==='page' || i.kind==='text'){
        var content=i.body || i.text || '';
        var blank=i.id==='abstract'?'Add the abstract on the project overview.':i.id==='reading-list'?'Use Edit to add papers, links and notes for the team.':'Start writing with Edit.';
        body='<div class="md-desc lib-body">'+(content.trim()?BoldMarkdown.render(content):'<p>'+blank+'</p>')+'</div>';
      } else if (!contains(i)){
        body='<p><a href="'+esc(i.url)+'" target="_blank" rel="noopener noreferrer">Open '+(i.kind==='link'?'link':i.kind==='file'?'in Drive':label(i))+' ↗</a></p>';
        if (i.kind==='link') body+='<p class="lib-meta">Access is managed by the original owner.</p>';
        else if (i.kind!=='file' || /\.(pdf|csv|tsv|txt|json|md)$/i.test(i.title)){
          if (i.kind==='sheet') body+='<input class="lib-range" aria-label="Sheet range" value="A1:Z100"> ';
          body+=button('preview','Preview text')+'<pre class="lib-preview"></pre>';
        }
      }
      article.innerHTML=controls+'<h3>'+esc(i.kind==='text'?'Text':i.title)+'</h3>'+
        (i.updated?'<div class="lib-meta">Updated '+date(i.updated)+'</div>':'')+body+
        (contains(i)?'<div class="lib-outline">'+outline(i.id)+'</div>'+addBar(i.id):'');
    }
    async function open(id){
      var i=get(id);
      var result=i && i.kind==='page' ? await call({action:'read',id:id}) : i;
      if (dead) return;
      current=result;
      if (i) path(i.id).forEach(function(p){closed.delete(p.id);});
      draw();
    }
    async function refresh(id){
      var response=await call({action:'list',inlineText:true});
      if (dead) return;
      items=response.items;
      byId=new Map(); children=new Map();
      items.forEach(function(i){
        byId.set(i.id,i);
        if (!children.has(i.parent)) children.set(i.parent,[]);
        children.get(i.parent).push(i);
      });
      children.forEach(function(rows){
        rows.sort(function(a,b){
          return Number(!!(b.fixed || b.meeting))-Number(!!(a.fixed || a.meeting)) ||
            (a.created || a.updated || 0)-(b.created || b.updated || 0);
        });
      });
      if (id && !get(id)) status.textContent='This item is no longer available.';
      await open(id);
    }
    var editingItem;
    function editor(kind,existing,version,destination){
      editing=true;
      editingItem=existing;
      clearSearch();
      var i=version || existing || {}, parent=existing ? existing.parent : destination ?? locationId();
      var pinned=existing && existing.fixed;
      var places=items.filter(function(f){
        return contains(f) && (!existing || !path(f.id).some(function(part){return part.id===existing.id;}));
      });
      var title=version?'Restore version '+version.version:existing?'Edit '+names[kind].toLowerCase():names[kind];
      var isText=kind==='text';
      article.innerHTML='<h3>'+esc(title)+'</h3><form class="lib-form">'+
        (kind==='file' && !existing ? '<label>File · up to 5 MB<input type="file" name="file" required></label>' : '')+
        (isText?'':'<label>Title<input name="title" required maxlength="180" class="no-tags" value="'+esc(i.title || '')+'"'+(kind==='file' || pinned?' readonly':'')+'></label>')+
        (!pinned ? '<label>Location<select name="parent"><option value="">Home</option>'+places.map(function(f){
          return '<option value="'+f.id+'"'+(f.id===parent?' selected':'')+'>'+esc(path(f.id).map(function(x){return x.title;}).join(' / '))+'</option>';
        }).join('')+'</select></label>' : '')+
        (kind==='page' || isText ? '<div><textarea aria-label="'+(isText?'Text':'Page content')+'" name="body" maxlength="'+(isText?10000:100000)+'" class="md-field no-tags" data-private placeholder="Write in Markdown…">'+esc(i.body || i.text || '')+'</textarea></div>':'')+
        (kind==='link'?'<label>URL<input required type="url" name="url" class="no-tags no-emoji" placeholder="https://" value="'+esc(i.url || '')+'"></label><div class="lib-meta">Linking leaves the original sharing settings in place.</div>':'')+
        '<div class="lib-controls"><button class="btn" type="submit">'+(existing?'Save changes':isText?'Add text':'Create')+'</button>'+button('cancel','Cancel')+'<span class="lib-spacer"></span>'+(existing && !pinned ? button('remove','Remove'):'')+'</div></form>';
      var form=find('form'), inputs=form.elements;
      if (inputs.file) inputs.file.onchange=function(){inputs.title.value=inputs.file.files[0]?.name || '';};
      else if (isText || existing && kind==='page') inputs.body.focus();
      else inputs.title.focus();
      form.onsubmit=function(e){
        e.preventDefault();
        run(async function(){
          var data={action:'save',kind:kind,title:isText?'':inputs.title.value,parent:inputs.parent?.value ?? parent};
          if (existing) Object.assign(data,{id:existing.id,version:existing.version});
          if (isText){
            data.text=inputs.body.value.trim();
            if (!data.text) throw Error('Write some text before saving.');
          } else if (inputs.body) data.body=inputs.body.value;
          if (inputs.url) data.url=inputs.url.value;
          if (inputs.file){
            var file=inputs.file.files[0];
            if (!file.size || file.size>5*1024*1024) throw Error('Choose a non-empty file up to 5 MB.');
            data.base64=await new Promise(function(resolve,reject){
              var reader=new FileReader();
              reader.onload=function(){resolve(reader.result.split(',')[1]);};
              reader.onerror=function(){reject(reader.error);};
              reader.readAsDataURL(file);
            });
          }
          if (!existing && ['doc','sheet','slides','file'].includes(kind) &&
            !await BOLD.confirmAction({title:'Create “'+data.title+'” in Google Drive?',always:true,go:'Create',
              effects:['Save it in the lab’s private project folder and share edit access with current and future project members.']})) return;
          var saved=await call(data);
          editing=false;
          if (kind==='section' || isText){
            path(data.parent).forEach(function(a){closed.delete(a.id);});
            await refresh(current?.id===existing?.id && existing ? data.parent : current?.id);
          } else await refresh(saved.id);
        });
      };
    }
    async function act(action){
      var i=action==='remove' ? editingItem : current;
      if (action==='home') return open('');
      if (action==='cancel') return draw();
      if (action==='edit') return editor(i.kind,i);
      if (action==='copy'){
        address();
        await navigator.clipboard.writeText(location.href);
        status.textContent='Link copied. Only project members can open it.';
      }
      if (action==='meetings') return document.querySelector('[data-tab="presentations"]').click();
      if (action==='experiments'){
        if (await BOLD.confirmAction({title:'Create the Experiments Google Doc?',go:'Create',always:true,
          effects:['Save one document in the private project folder and share edit access with current and future project members.']})){
          await call({action:'createExperiments'});
          await refresh(i.id);
        }
        return;
      }
      if (action==='refresh') return refresh(i?.id);
      if (action==='history'){
        var h=await call({action:'history',id:i.id});
        article.innerHTML='<div class="lib-controls">Version history<span class="lib-spacer"></span>'+button('cancel','Back')+'</div><h3>'+esc(i.title)+'</h3>'+
          h.versions.map(function(v){return '<p><button class="btn-text" data-version="'+v.version+'">'+date(v.updated)+' · v'+v.version+' · '+esc(v.title)+'</button></p>';}).join('');
      }
      if (action==='remove'){
        var effects=i.kind==='page' ? 'Delete this page and its history for everyone on this project.' : 'Remove this entry for everyone on this project.'+(i.url?' The original file stays where it is.':'');
        if (await BOLD.confirmAction({title:'Remove “'+i.title+'”?',go:'Remove',effects:[effects],always:true})){
          await call({action:'remove',id:i.id,version:i.version});
          editing=false;
          await refresh(current && current.id!==i.id ? current.id : i.parent);
        }
      }
      if (action==='preview'){
        var result=await call({action:'read',id:i.id,range:find('.lib-range')?.value});
        find('pre').textContent=(result.body || 'No readable text.')+(result.nextOffset?'\n… Open the original for more.':'');
      }
    }
    search.oninput=filter;
    function closeMenus(except){
      root.querySelectorAll('.lib-new[open]').forEach(function(details){if (details!==except) details.open=false;});
    }
    root.addEventListener('focusout',function(e){
      var details=e.target.closest('.lib-new');
      if (details && e.relatedTarget && !details.contains(e.relatedTarget)) details.open=false;
    });
    root.addEventListener('keydown',function(e){
      if (e.key==='Escape'){closeMenus();clearSearch();}
    });
    root.addEventListener('click',function(e){
      var summary=e.target.closest('summary');
      closeMenus(summary ? summary.parentNode : null);
      if (summary){
        var rect=summary.getBoundingClientRect();
        summary.parentNode.classList.toggle('lib-up',rect.bottom+340>window.innerHeight && rect.top>340);
        return;
      }
      var b=e.target.closest('button');
      if (!b) return;
      var d=b.dataset;
      if (d.fold){
        if (closed.has(d.fold)) closed.delete(d.fold); else closed.add(d.fold);
        find('.lib-outline').innerHTML=outline(current?.id || '');
        return;
      }
      if (!d.do && !d.open && !d.new && !d.version && !d.editItem) return;
      run(async function(){
        if (editing && !['remove','cancel'].includes(d.do) && !await BOLD.confirmAction({title:'Discard your edits?',go:'Discard',effects:['Leave without saving.'],always:true})) return;
        if (d.open) return open(d.open);
        if (d.new) return editor(d.new,null,null,d.parent);
        if (d.editItem) return editor(get(d.editItem).kind,get(d.editItem));
        if (d.version) return editor('page',current,await call({action:'read',id:current.id,version:Number(d.version)}));
        return act(d.do);
      });
    });
    run(function(){return refresh(entry);});
    return {root:root,pid:pid,email:email,destroy:destroy,address:address,
      resume:function(){ if (!editing && !busy) run(function(){return refresh(current?.id);}); }};

  }
  return {create:create};
})();
