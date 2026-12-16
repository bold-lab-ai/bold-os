const {test} = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../functions/problem-bank-auth');
const email = 'owner@example.invalid';
const keycloak = 'oidc.keycloak', slack = 'oidc.slack';
const slackId = 'UMEMBER', sub = 'lab-user';
const info = {sub,email:email.toUpperCase(),email_verified:true};
const user = {email,providerData:[{providerId:slack,uid:slackId},{providerId:keycloak,uid:sub}]};
const event = {data:user,additionalUserInfo:{providerId:keycloak,profile:info}};
const error = (code,msg)=>Object.assign(new Error(msg),{code});
function fixture(){
  const data = new Map([['settings/problemBankAuth',{requireKeycloak:true}],['people/'+slackId,{email}]]);
  const db = {collection:name=>({doc:id=>({get:async()=>({exists:data.has(name+'/'+id),data:()=>data.get(name+'/'+id)})})})};
  const access = {groupFor:async()=> 'internal'};
  const login = e => auth.signIn(e,db,access,error);
  const authToken = claims => ({email,...claims,firebase:{sign_in_provider:keycloak,identities:{[slack]:[slackId],[keycloak]:[sub]}}});
  const check = token => auth.authorize({auth:{token}},email,db,access,error);
  return {login,authToken,check,data,access};
}
test('Only the trusted OIDC provider can give a bound, time-limited session to a BOLD member',async()=>{
  const {login,authToken,check,data,access} = fixture();
  assert.equal(await login({additionalUserInfo:{providerId:slack}}),undefined);
  const {sessionClaims} = await login(event);
  assert.equal(sessionClaims.boldKeycloakSub,sub);
  assert.equal(sessionClaims.boldKeycloakEmail,email);
  assert.equal(sessionClaims.boldKeycloakSlack,slackId);
  assert.ok(sessionClaims.boldKeycloakUntil > Date.now());
  const token = authToken(sessionClaims);
  assert.equal(await check(token),true);
  assert.equal(await check(authToken((await login({...event,credential:{providerId:keycloak,claims:{department:'lab'}}})).sessionClaims)),true);
  assert.equal(await check(authToken((await login({...event,credential:{providerId:keycloak,claims:info},additionalUserInfo:{providerId:keycloak}})).sessionClaims)),true);
  for(const profile of [null,{}, {...info,email_verified:false},{...info,email_verified:'true'}, {...info,email:'another@example.invalid'},{...info,sub:'different'}])
    await assert.rejects(login({...event,additionalUserInfo:{providerId:keycloak,profile}}),{code:'permission-denied'});
  for(const patch of [{providerData:[]},{email:'someone@example.invalid'},{disabled:true}])
    await assert.rejects(login({...event,data:{...user,...patch}}),{code:'permission-denied'});
  for(const candidate of [null,authToken({}),{...token,boldKeycloakUntil:1},{...token,boldKeycloakSub:'different'},
    {...token,boldKeycloakSlack:'UOTHER'},{...token,boldKeycloakEmail:'different'},{...token,firebase:{...token.firebase,sign_in_provider:slack}},
    {...token,firebase:{...token.firebase,identities:{[keycloak]:[sub]}}}])
    await assert.rejects(check(candidate),{code:'permission-denied'});
  for (const group of ['associate','pan','out','none','anything']) {
    access.groupFor=async()=>group;
    await assert.rejects(login(event),{code:'permission-denied'});
    await assert.rejects(check(token),{code:'permission-denied'});
  }
  for(const group of ['exec','staff','internal']) {
    access.groupFor=async()=>group;
    assert.equal(await check(token),true);
  }
  data.delete('people/'+slackId);
  await assert.rejects(login(event),{code:'permission-denied'});
  await assert.rejects(check(token),{code:'permission-denied'});
  data.delete('settings/problemBankAuth');
  assert.equal(await check(null),false);
});
