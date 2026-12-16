const {test} = require('node:test');
const assert = require('node:assert/strict');
const {parseHTML} = require('linkedom');
const vm = require('node:vm');
const fs = require('node:fs');

function fixture({required=true,allowed=false,agree=true,preview=false,fail=false}={}){
  const {document,window} = parseHTML('<html><body><section id="pageGate"></section><main id="shell"></main></body></html>');
  const users=[],actions=[];
  let onAuth;
  const auth={signInWithRedirect:async p=>actions.push(['signIn',p.id,p.scopes])};
  const BOLD={onUser:f=>{onAuth=f;},getAuth:()=>auth,link:async p=>actions.push(['link',p.id]),
    signIn:()=>actions.push(['slack']),confirmAction:async o=>{actions.push(['confirm',o.always]);return agree;}};
  const firebase={app:()=>({functions:()=>({httpsCallable:name=>async()=>{
    assert.equal(name,'problemBankAccess');
    if(fail) throw Error('private error');
    return {data:{required,allowed}};
  }})}),auth:{OAuthProvider:class{constructor(id){this.id=id;this.scopes=[];} addScope(v){this.scopes.push(v);}}}};
  const location={hostname:'bold-lab-ai.github.io',reload:()=>actions.push(['reload'])};
  window.BOLD_PREVIEW=preview;
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/assets/js/problem-bank-sign-in.js'),'utf8'),{document,window,BOLD,firebase,location});
  BOLD.onBankUser(u=>users.push(u));
  return {actions,users,document,onAuth};
}

test('The bank uses its own login and asks before linking to a Slack account',async()=>{
  const {document,users,actions,onAuth}=fixture();
  await onAuth(null);
  await document.getElementById('bankKeycloak').onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(actions)),[['signIn','oidc.keycloak',['openid','profile','email']]]);
  document.getElementById('bankSlack').onclick();
  await onAuth({providerData:[{providerId:'oidc.slack'}]});
  await document.getElementById('bankKeycloak').onclick();
  assert.deepEqual(actions.slice(1),[['slack'],['confirm',true],['link','oidc.keycloak']]);
  assert.ok(users.every(u=>u===null));
  const decline=fixture({agree:false});
  await decline.onAuth({providerData:[{providerId:'oidc.slack'}]});
  await decline.document.getElementById('bankKeycloak').onclick();
  assert.deepEqual(decline.actions,[['confirm',true]]);
});
test('Existing sign-ins work before cutover. Only active members enter after cutover.',async()=>{
  const user={providerData:[{providerId:'oidc.keycloak'}]};
  for(const settings of [{required:false},{allowed:true}]){
    const f=fixture(settings);
    await f.onAuth(user);
    assert.equal(f.users.at(-1),user);
    assert.ok(!f.document.getElementById('bankKeycloak'));
  }
  const f=fixture();
  await f.onAuth(user);
  await f.document.getElementById('bankKeycloak').onclick();
  assert.equal(f.actions[0][0],'signIn');
  assert.ok(f.users.every(u=>u===null));
  for(const settings of [{preview:true},{fail:true}]){
    const blocked=fixture(settings);
    await blocked.onAuth(user);
    assert.ok(blocked.users.every(u=>u===null));
    assert.ok(!blocked.document.getElementById('bankKeycloak'));
    assert.doesNotMatch(blocked.document.body.textContent,/private error/);
  }
});
