// A copy is an independent private repository for this problem and upstream commit.
const {createHash,randomUUID} = require('node:crypto');
const {MAX_PACK} = require('./verifier-git');
const category = require('./problem-category');
function externalRepo(value, org) {
  const m=typeof value==='string' && /^https:\/\/github\.com\/([a-z\d-]+)\/([a-z\d_-][\w.-]{0,99})\/?$/i.exec(value.trim());
  if (!m || m[1].toLowerCase()===org.toLowerCase() || /\.git$/i.test(m[2])) return null;
  return (m[1]+'/'+m[2]).toLowerCase();
}

async function sourceAPI(path, token) {
  const headers={Accept:'application/vnd.github+json','User-Agent':'bold-os','X-GitHub-Api-Version':'2022-11-28'};
  if (token) headers.Authorization='Bearer '+token;
  const res=await fetch('https://api.github.com'+path,{headers,redirect:'error',signal:AbortSignal.timeout(20000)});
  if (!res.ok) throw Object.assign(Error('Source GitHub request failed'),{status:res.status});
  return res.json();
}
function verifierCopy({db, org, error, github, sourceApi=sourceAPI, token, transfer, now=Date.now}) {
  const fail=(code,msg)=>{throw error(code,msg);};
  return async function copy(input, canEdit, actor) {
    const problemId=input.problem_id, source=externalRepo(input.repository,org);
    if (!/^ak-[a-f0-9]{24}$/.test(problemId||'') || !source) fail('invalid-argument','Enter an external GitHub repository URL and a Method problem.');
    const secret=input.source_token||'', ref=input.expected_ref||'';
    if (typeof secret!=='string' || secret.length>512 || /\s/.test(secret) ||
        typeof ref!=='string' || ref.length>200 || (ref && (!/^[\w./-]+$/.test(ref) || ref.includes('..') || ref.startsWith('/') || ref.endsWith('/'))))
      fail('invalid-argument','Check the source revision and optional GitHub token.');
    const problem=db.collection('problemBank').doc(problemId);
    function authorize(doc) {
      if (!doc.exists || !canEdit(doc)) fail('permission-denied','Only the problem submitter or a PI/admin can copy a verifier.');
      if (doc.data().archived || !category.needsVerifier(doc.data())) fail('failed-precondition','Select an active Method problem.');
    }
    authorize(await problem.get());
    const person=await actor();
    if (!person?.githubId || !person.github || person.status==='failed') fail('permission-denied','Link your GitHub account in your BOLD OS profile first.');
    const login=encodeURIComponent(person.github);
    // Use the member’s organization rights. The installation token creates only this new copy.
    const member=await github('GET','/orgs/'+org+'/memberships/'+login).catch(()=>null);
    if (member?.state!=='active' || String(member.user?.id)!==String(person.githubId))
      fail('permission-denied','An active GitHub organization membership is required to create the copy.');
    if (member.role!=='admin') {
      const policies=await github('GET','/orgs/'+org).catch(()=>({}));
      if (policies.members_can_create_private_repositories!==true)
        fail('permission-denied','Your organization must allow you to create private repositories. An organization owner can run this copy.');
    }
    async function read(path) {
      try {return await sourceApi(path,secret);}
      catch {fail('failed-precondition','GitHub could not read the source repository or revision. For a private source, use a read token for the linked account.');}
    }
    const upstream='/repos/'+source, meta=await read(upstream);
    if (meta.full_name?.toLowerCase()!==source || !Number.isSafeInteger(meta.id)) fail('failed-precondition','Use the current, canonical GitHub repository URL.');
    if (meta.visibility!=='public') {
      if (!secret) fail('permission-denied','The private source needs a GitHub read token.');
      const [user,rights]=await Promise.all([read('/user'),read(upstream+'/collaborators/'+login+'/permission')]);
      if (String(user.id)!==String(person.githubId) || String(rights.user?.id)!==String(person.githubId) || rights.permission!=='admin')
        fail('permission-denied','A source repository administrator must authorize a private copy using their linked GitHub account.');
    }
    if (meta.size*1024>MAX_PACK) fail('resource-exhausted','This repository exceeds the 384 MiB hosted copy limit. Import it privately on GitHub and use its BOLD repository URL.');
    const commit=(await read(upstream+'/commits/'+encodeURIComponent(ref||meta.default_branch))).sha;
    if (!/^[a-f0-9]{40}$/.test(commit)) fail('failed-precondition','GitHub did not resolve the source commit.');
    const key=createHash('sha256').update([problemId,meta.id,commit].join(':')).digest('hex').slice(0,24);
    const name='verifier-'+source.split('/')[1].slice(0,36)+'-'+key.slice(0,12);
    const record=problem.collection('verifierCopies').doc(key), lease=randomUUID();
    const publicRow=r=>({id:key,source,commit,repo:name,status:r.status,destination_id:r.destination_id||null,detail:r.detail||''});
    const job=await db.runTransaction(async tx=>{
      const [p,prev]=await Promise.all([tx.get(problem),tx.get(record)]);
      authorize(p);
      const current=p.data().existing_copy;
      if (current?.status==='copying' && current.id!==key) {
        const other=await tx.get(problem.collection('verifierCopies').doc(current.id));
        if (other.data()?.until>now()) fail('failed-precondition','A repository copy is in progress. Refresh the problem to see its result.');
      }
      const old=prev.data();
      if (old?.status==='copied' || (old?.status==='copying' && old.until>now())) {
        tx.update(problem,{existing_copy:publicRow(old)});
        return old;
      }
      if (old && old.requester!==String(person.githubId))
        fail('permission-denied','The member who started this copy must retry it.');
      const item={...old,requester:String(person.githubId),source,commit,repo:name,marker:old?.marker||randomUUID(),status:'copying',detail:'',lease,until:now()+550000};
      tx.set(record,item); tx.update(problem,{existing_copy:publicRow(item)}); return item;
    });
    if (job.lease!==lease) return publicRow(job);
    const base='/repos/'+org+'/'+name, description='BOLD verifier import '+job.marker;
    async function save(patch) {
      await db.runTransaction(async tx=>{
        const [prev,p]=await Promise.all([tx.get(record),tx.get(problem)]);
        if (prev.data()?.lease!==lease) fail('aborted','A newer copy attempt is active.');
        Object.assign(job,patch);
        tx.set(record,job);
        if (p.data()?.existing_copy?.id===key) tx.update(problem,{existing_copy:publicRow(job)});
      });
    }
    async function maybe(path,empty=[]) {
      try { return await github('GET',path); } catch(e) {if (e.status===404 || empty.includes(e.status)) return null; throw e;}
    }
    let message='GitHub could not create the private repository. Check the GitHub App installation and repository creation permissions.';
    try {
      let dest=await maybe(base);
      if (!dest && !job.destination_id) dest=await github('POST','/orgs/'+org+'/repos',{name,private:true,auto_init:false,description});
      if (!dest || dest.full_name?.toLowerCase()!==org.toLowerCase()+'/'+name || dest.visibility!=='private' ||
          !Number.isSafeInteger(dest.id) || (job.destination_id ? dest.id!==job.destination_id : dest.description!==description))
        fail('already-exists','The destination name is occupied or the repository identity changed. No existing repository was overwritten.');
      await save({destination_id:dest.id});
      const head=await maybe(base+'/git/ref/heads/main',[409]);
      if (head && head.object?.sha!==commit) fail('already-exists','The destination has a different commit. Its contents were preserved.');
      if (!head) {
        message='Could not disable GitHub Actions on the new private repository. Check Actions and Administration permissions.';
        await github('PUT',base+'/actions/permissions',{enabled:false});
        if ((await github('GET',base+'/actions/permissions')).enabled!==false) fail('failed-precondition',message);
        message='Git could not transfer this revision. Check Contents and Workflows write access, repository rules and copy size.';
        await transfer({source:'https://github.com/'+source+'.git',sourceToken:secret,destination:'https://github.com/'+org+'/'+name+'.git',destinationToken:await token(),commit});
      }
      message='Could not verify the copied branch. Retry this copy to read its result.';
      if ((await github('GET',base+'/git/ref/heads/main')).object?.sha!==commit) fail('failed-precondition',message);
      const finalRepo=await github('GET',base);
      if (finalRepo.id!==dest.id || finalRepo.visibility!=='private')
        fail('failed-precondition','The destination changed during the copy. Check its identity and visibility.');
      if (finalRepo.default_branch!=='main') await github('PATCH',base,{default_branch:'main'});
      message='The revision was copied. GitHub could not grant the requester access to manage the new repository. Retry the copy.';
      const rights=await maybe(base+'/collaborators/'+login+'/permission');
      const recipient=rights?.user || await github('GET','/users/'+login);
      if (String(recipient?.id)!==String(person.githubId))
        fail('failed-precondition','The linked GitHub account changed. Check the account before granting access.');
      if (rights?.permission!=='admin') await github('PUT',base+'/collaborators/'+login,{permission:'admin'});
      await save({status:'copied',detail:'The source commit was verified in the private copy.'});
    } catch(e) {
      const detail=['already-exists','failed-precondition'].includes(e.code)?e.message:message;
      await save({status:'failed',detail});
      throw error('failed-precondition',detail);
    }
    return publicRow(job);
  };
}
module.exports={externalRepo,verifierCopy};
