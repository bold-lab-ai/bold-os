// Firebase validates the configured OIDC issuer and audience. BOLD keeps its Slack-backed
// UID, roster, group and approval rules. The Keycloak proof belongs to one sign-in only.
'use strict';

const KEYCLOAK = 'oidc.keycloak', SLACK = 'oidc.slack';
const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const sessionMs = 12 * 60 * 60 * 1000;
const denied = 'Sign in with BOLD Keycloak using the email on your BOLD OS profile. The Problem Bank requires internal membership.';

// The operator sets this in Firestore. Rules use the same document. An absent document
// keeps existing installations working. A malformed setting cannot disable the check.
async function required(db){
  const setting = await db.collection('settings').doc('problemBankAuth').get();
  return setting.exists && setting.data().requireKeycloak !== false;
}

async function member(db,access,email,slackId){
  if (!email || typeof slackId !== 'string' || !/^U[A-Z0-9]+$/.test(slackId)) return false;
  const [person,group] = await Promise.all([
    db.collection('people').doc(slackId).get(), access.groupFor(email)
  ]);
  return person.exists && normalize(person.data().email) === email &&
    ['internal','staff','exec'].includes(group);
}

// beforeUserSignedIn runs for provider links too. Require both verified identities
// to name the same BOLD account. Labels and groups from request data never count.
async function signIn(event,db,access,error){
  const {credential,additionalUserInfo:info,data:user} = event;
  if (info?.providerId !== KEYCLOAK && credential?.providerId !== KEYCLOAK) return;
  // Firebase can supply standard profile fields and extra OIDC claims separately.
  const profile = {...info?.profile,...credential?.claims};
  const providers = user?.providerData || [];
  const email = normalize(user?.email), slackId = providers.find(p=>p.providerId === SLACK)?.uid;
  const linked = providers.find(p=>p.providerId === KEYCLOAK);
  if ((info?.providerId && info.providerId !== KEYCLOAK) || (credential?.providerId && credential.providerId !== KEYCLOAK) ||
      !user || user.disabled || user.tenantId || profile?.email_verified !== true || normalize(profile.email) !== email ||
      typeof profile.sub !== 'string' || !profile.sub || profile.sub.length > 255 || (linked && linked.uid !== profile.sub) ||
      !await member(db,access,email,slackId)) throw error('permission-denied',denied);
  return {sessionClaims:{boldKeycloakSub:profile.sub,boldKeycloakSlack:slackId,
    boldKeycloakEmail:email,boldKeycloakUntil:Date.now()+sessionMs}};
}

// Recheck the roster and group on every protected call, even for a previously valid session.
async function valid(request,email,db,access){
  const token = request.auth?.token, fb = token?.firebase;
  if (fb?.sign_in_provider !== KEYCLOAK || fb.tenant || normalize(token.email) !== email ||
      token.boldKeycloakEmail !== email || !Number.isSafeInteger(token.boldKeycloakUntil) ||
      token.boldKeycloakUntil <= Date.now() || !token.boldKeycloakSub ||
      token.boldKeycloakSub !== fb.identities?.[KEYCLOAK]?.[0] ||
      token.boldKeycloakSlack !== fb.identities?.[SLACK]?.[0]) return false;
  return member(db,access,email,token.boldKeycloakSlack);
}

async function authorize(request,email,db,access,error){
  if (!await required(db)) return false;
  if (!await valid(request,email,db,access)) throw error('permission-denied',denied);
  return true;
}

async function canView(request,email,db,access){
  return !await required(db) || valid(request,normalize(email),db,access);
}
module.exports = {signIn,required,valid,authorize,canView};
