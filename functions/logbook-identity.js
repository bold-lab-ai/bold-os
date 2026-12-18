'use strict';

// Server inputs only. Load the current Firebase Admin UserRecord for the
// authenticated caller, people/{Slack UID} and members/{account email}.
// Supply each document's actual ID as _id after spreading its fields.
// This pilot requires an explicit human member, including for older accounts.
function logbookIdentity(user, person, member){
  const deny = () => { throw new Error('No verified Logbook identity'); };
  const validId = (value) => typeof value === 'string' && value.length > 0 && !/[\s\x00-\x1f\x7f]/.test(value);
  if (!validId(user?.uid) || user.disabled !== false || !Array.isArray(user.providerData)) deny();

  function linked(providerId){
    const matches = user.providerData.filter((p) => p?.providerId === providerId);
    if (matches.length !== 1 || !validId(matches[0].uid)) deny();
    return matches[0].uid;
  }
  const subject = linked('oidc.keycloak');
  const slackId = linked('oidc.slack');
  if (!/^[UW][A-Z0-9]+$/.test(slackId) || person?._id !== slackId || person.slackId !== slackId) deny();

  // Email checks consistency with the member document only. Neither the
  // account email nor the separate Slack profile email is a subject.
  if (typeof user.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(user.email)) deny();
  const email = user.email.toLowerCase();
  if (person.email !== email || member?._id !== email ||
      (member.email !== undefined && member.email !== email)) deny();
  for (const record of [person, member]){
    if (record.agent || record.disabled || record.deleted || record.active === false) deny();
  }
  const name = typeof member.name === 'string' && member.name.trim() || person.name;
  if (typeof name !== 'string' || !name.trim() || name.includes('@')) deny();
  return { uid: user.uid, subject, name: name.trim() };
}

module.exports = { logbookIdentity };
