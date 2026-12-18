'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { logbookIdentity } = require('../functions/logbook-identity');

function fixture(id = 'A'){
  const email = id.toLowerCase() + '@example.invalid';
  const slackId = 'U001' + id;
  const user = {
    uid: 'firebase-' + id, disabled: false, email: email.toUpperCase(),
    providerData: [
      { providerId: 'oidc.slack', uid: slackId },
      { providerId: 'oidc.keycloak', uid: 'subject-' + id },
      { providerId: 'github.com', uid: 'other-' + id },
    ],
  };
  const person = { _id: slackId, slackId, email, slackEmail: 'other@example.invalid', name: 'Roster ' + id };
  const member = { _id: email, email, name: ' Member ' + id + ' ', category: 'pan' };
  return [user, person, member];
}

function refused(...args){
  assert.throws(() => logbookIdentity(...args), { message: 'No verified Logbook identity' });
}

test('only the Firebase UID, Keycloak subject and current display name leave the helper', () => {
  for (const id of ['A', 'B']){
    const args = fixture(id);
    const expected = { uid: 'firebase-' + id, subject: 'subject-' + id, name: 'Member ' + id };
    assert.deepEqual(logbookIdentity(...args), expected);
    delete args[2].name;
    assert.deepEqual(logbookIdentity(...args), { ...expected, name: 'Roster ' + id });
  }
});

test('a linked provider must occur exactly once with a usable ID', () => {
  for (const index of [0, 1]){
    const [user, person, member] = fixture();
    const providers = user.providerData;
    for (const providerData of [null, providers.filter((_, i) => i !== index),
      [...providers, providers[index]], [...providers, { ...providers[index], uid: 'conflict' }]]){
      refused({ ...user, providerData }, person, member);
    }
    for (const uid of ['', ' ', null, 42, 'a\nb']){
      providers[index].uid = uid;
      refused(user, person, member);
    }
  }
});

test('matching email cannot override mismatched Slack identity or roster keys', () => {
  const [user, person, member] = fixture();
  const [, otherPerson, otherMember] = fixture('B');
  refused(user, { ...otherPerson, email: person.email }, member);
  refused(user, { ...person, _id: otherPerson._id }, member);
  refused(user, { ...person, slackId: otherPerson.slackId }, member);
  refused(user, { ...person, email: otherPerson.email }, member);
  refused(user, person, otherMember);
  refused(user, person, { ...member, email: otherMember.email });
});

test('missing, disabled, inactive and agent records fail closed', () => {
  const [user, person, member] = fixture();
  refused(null, person, member);
  refused(user, null, member);
  refused(user, person, null);
  for (const patch of [{ disabled: true }, { disabled: undefined }, { uid: '' }, { email: null }]){
    refused({ ...user, ...patch }, person, member);
  }
  for (const patch of [{ active: false }, { disabled: true }, { deleted: true }, { agent: true }]){
    refused(user, { ...person, ...patch }, member);
    refused(user, person, { ...member, ...patch });
  }
});

test('missing names never fall back to contact details', () => {
  const [user, person, member] = fixture();
  refused(user, { ...person, name: person.email }, { ...member, name: '' });
  refused(user, { ...person, name: null }, { ...member, name: ' ' });
});
