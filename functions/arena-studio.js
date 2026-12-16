// The Problem Bank controls membership, the source brief and permission to publish.
// Arena owns draft versions, builds and visibility. Nothing here registers or approves a release.
const crypto = require('node:crypto');
const PATH = '/api/bold/internal/problem-bank';
const MAX_RESPONSE = 1024 * 1024;
const digest = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function connection(env = process.env){
  if (env.BOLD_PREVIEW === '1') return null; // A pull request's database must not write to live Arena.
  const local = env.FUNCTIONS_EMULATOR === 'true';
  const key = local ? env.BOLD_ARENA_BRIDGE_LOCAL_KEY : env.BOLD_ARENA_BRIDGE_KEY;
  if (typeof key !== 'string' || Buffer.byteLength(key.trim()) < 32) return null;
  // Even an emulator with production secrets in its environment may only call a test server.
  if (local) {
    const port = env.BOLD_ARENA_BRIDGE_LOCAL_PORT || '';
    if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) return null;
    return {key, url:'http://127.0.0.1:' + port + PATH};
  }
  return {key, url:'https://arena.bold-lab.ai' + PATH};
}

// Include every scientific field even when the objective or significance is very long.
// Never send internal notes, drafts, release records, or a collaborator list.
function summaryOf(problem){
  const parts = [['Objective',problem.objective],['Significance',problem.significance],
    ['Difficulties',problem.difficulties],['Existing solutions',problem.existing_solutions]]
    .filter(([,value]) => typeof value === 'string' && value.trim());
  const budget = Math.floor(4000 / Math.max(1,parts.length));
  return parts.map(([label,value]) => (label + ': ' + value.trim()).slice(0,budget-2).replace(/[\uD800-\uDBFF]$/, '')).join('\n\n');
}

function validate(operation, payload, error){
  const invalid = () => {throw error('invalid-argument','Check the Arena operation, its inputs and the current revision.');};
  if (!isRecord(payload)) invalid();
  const fields = [];
  function requireDigest(name){
    fields.push(name);
    if (!digest(payload[name])) invalid();
  }
  function requireText(name,size){
    fields.push(name);
    if (typeof payload[name] !== 'string' || !payload[name].trim() || payload[name].length > size) invalid();
  }
  if (operation !== 'open' && operation !== 'status') requireDigest('revision');
  switch(operation){
    case 'status': case 'confirm': case 'freeze': case 'unfreeze': case 'cancel': break;
    case 'open':
      if (payload.refresh_source === true) {
        fields.push('refresh_source');
        requireDigest('revision');
      }
      break;
    case 'message': requireText('message',16000); break;
    case 'yaml': requireText('yaml',100000); break;
    case 'build':
      if ('feedback' in payload) requireText('feedback',8000);
      break;
    case 'visibility':
      fields.push('visibility');
      if (!['public','bold_only'].includes(payload.visibility)) invalid();
      requireDigest('spec_sha256');
      break;
    case 'publish':
      requireDigest('spec_sha256');
      requireDigest('lock_sha256');
      break;
    default: invalid();
  }
  if (Object.keys(payload).some(key => !fields.includes(key))) invalid();
}

// Bound the decoded bytes too. Content-Length may be absent or refer to compressed bytes.
async function readJson(response){
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE) {
    await response.body?.cancel();
    throw new Error('Oversize reply');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > MAX_RESPONSE) throw new Error('Oversize reply');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Select the browser contract explicitly, including nested records. Never forward raw
// sessions, caller identity, worker logs, credentials or error bodies.
function screen(doc, request){
  function checked(ok,value){
    if (!ok) throw new Error('Invalid Arena response');
    return value;
  }
  const text = (v,max) => checked(typeof v === 'string' && v.length <= max,v);
  const bool = v => checked(typeof v === 'boolean',v);
  const list = (v,fn) => checked(Array.isArray(v) && v.length <= 1000,v).map(fn);
  const hash = v => checked(digest(v),v);
  const optional = (value,project) => value === null ? null : project(checked(isRecord(value),value));
  const id = v => checked(typeof v === 'string' && /^[0-9a-f]{16}$/.test(v),v);
  const page = url => checked(typeof url === 'string' && (!url ||
    /^https:\/\/(?:arena\.bold-lab\.ai|verifier\.ecc962fa-2f4c-4a3f-96c4-179af273fb7a\.k8s\.civo\.com)\/verifiers\/[a-f0-9]{16}\/?$/.test(url)),url);
  const {problem_id,project_id,project_board,can_publish} = request;
  checked(isRecord(doc) && doc.problem_id === problem_id && doc.project_id === project_id &&
    doc.project_board === project_board && doc.can_publish === can_publish);
  return {
    id:id(doc.id), problem_id, project_id, project_board, can_publish,
    title:text(doc.title,500), summary:text(doc.summary,4000),
    visibility:checked(['bold_only','public'].includes(doc.visibility),doc.visibility),
    messages:list(doc.messages,m=>({role:checked(['user','assistant'].includes(m.role),m.role),content:text(m.content,64000)})),
    question_choices:list(doc.question_choices ?? [],q=>({
      label:text(q.label,2000), options:list(q.options,o=>({
        label:text(o.label,2000), description:text(o.description,4000), value:text(o.value,16000), recommended:bool(o.recommended)
      })).slice(0,5)
    })).slice(0,1),
    draft_yaml:text(doc.draft_yaml,100000), valid:bool(doc.valid), validation_error:text(doc.validation_error,16000),
    missing_decisions:list(doc.missing_decisions,v=>text(v,8000)), confirmed_slots:list(doc.confirmed_slots,v=>text(v,8000)),
    frozen:bool(doc.frozen), spec_sha256:doc.spec_sha256 === '' ? '' : hash(doc.spec_sha256),
    build:optional(doc.build,b=>({passed:bool(b.passed),lock_sha256:b.lock_sha256 === '' ? '' : hash(b.lock_sha256),
      checks:list(b.checks,c=>({name:text(c.name,500),passed:bool(c.passed)}))})),
    build_job:optional(doc.build_job,j=>({status:text(j.status,80),message:text(j.message,8000)})),
    shipment:optional(doc.shipment,s=>({verifier_id:id(s.verifier_id),page_url:page(s.page_url),lock_sha256:hash(s.lock_sha256)})),
    revision:hash(doc.revision), source_changed:bool(doc.source_changed)
  };
}

const failures = {
  400:['invalid-argument','Review the verifier inputs and try again.'],
  403:['permission-denied','Use an approved BOLD profile in Arena with the same email as BOLD OS. Only the creator, a PI or an administrator can publish.'],
  404:['not-found','No Arena workspace exists for this problem and project. Open one first.'],
  409:['aborted','The verifier changed or is not ready for this action. Refresh its status and review the latest version.'],
  422:['invalid-argument','Arena could not validate these inputs. Check the draft and the current revision.'],
  429:['resource-exhausted','Arena is busy. Wait before you try again.']
};

async function invoke({env,fetch=globalThis.fetch}, error, target, problem, email, can_publish, operation, payload={}, keycloak=false){
  validate(operation,payload,error);
  if (!can_publish && (operation === 'publish' || (operation === 'visibility' && payload.visibility === 'public')))
    throw error('permission-denied','Only the problem creator, a PI or an administrator can publish or share a verifier publicly.');
  const config = connection(env);
  if (!config) throw error('failed-precondition','A BOLD OS administrator must configure the Arena connection.');
  const request = {operation,email,can_publish,...target,title:problem.title,summary:summaryOf(problem),payload};
  if (keycloak) request.auth_provider = 'keycloak';
  const body = JSON.stringify(request);
  const stamp = String(Math.floor(Date.now()/1000)), nonce = crypto.randomBytes(16).toString('hex');
  const signature = crypto.createHmac('sha256',config.key).update(stamp+'.'+nonce+'.'+body).digest('hex');
  const signal = AbortSignal.timeout(180000);
  let response;
  try {
    response = await fetch(config.url,{method:'POST',body,signal,redirect:'error',headers:{'Content-Type':'application/json',
      'X-BOLD-Timestamp':stamp,'X-BOLD-Nonce':nonce,'X-BOLD-Signature':signature}});
    if (response.ok) return screen(await readJson(response),request);
    await response.body?.cancel();
  } catch {
    if (signal.aborted) throw error('deadline-exceeded','Arena did not respond in time. Check the workspace status before retrying.');
    throw error('unavailable','Could not confirm the Arena response. Check the workspace status before retrying.');
  }
  throw error(...(failures[response.status] || ['unavailable','Arena is unavailable. Check the workspace status before retrying.']));
}

module.exports = {configured:env=>!!connection(env), invoke};
