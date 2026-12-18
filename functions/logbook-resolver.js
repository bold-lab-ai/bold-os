'use strict';

const { timingSafeEqual } = require('node:crypto');
const { logbookIdentity } = require('./logbook-identity');
const { isPastPaper } = require('./past-paper');
const { levelOf } = require('./research-map');

// Only a direct project with one authoritative card is in the pilot.
// Compare the complete team to the synced list, even when resolving a single
// person. A stale removal or an inherited member makes this snapshot unsafe.
function projectFor(id, email, card, ws, projectMembers){
  if (!card || !ws || !require('./agent-participation').valid(ws.agentParticipation) || (card.projectId && card.projectId !== id) ||
      isPastPaper(card) || levelOf(card) !== 'project' || card.projectKind === 'pan' ||
      (card.proposal && card.proposal.status !== 'approved') ||
      ws.syncing || ws.again || ws.panInherited?.length || ws.cardId !== id || ws.boardId ||
      !Array.isArray(ws.venues) || ws.venues.length !== 1 ||
      ws.venues[0]?.cardId !== id || ws.venues[0].boardId ||
      !['planned', 'ongoing', 'completed'].includes(ws.group) ||
      typeof card.title !== 'string' || !card.title.trim() || ws.title !== card.title ||
      !Array.isArray(ws.members) || !Array.isArray(ws.joined ?? []) ||
      !Array.isArray(card.authorEmails ?? [])) return null;

  const team = projectMembers(card, ws.joined);
  if (team.length !== ws.members.length || !team.every((e) => ws.members.includes(e))) return null;
  const active = !(ws.pausedAt || ws.completedAt || ws.group === 'completed' ||
    card.status === 'conference' || card.outcome === 'accepted' || card.archived || ws.archived);
  const member = active && team.includes(email);
  // Direct canEditCard authority only. No PI/admin override, follower,
  // self-selected role or delegated service credential confers management.
  const manager = member && [card.submittedBy?.email, ...(card.authorEmails || [])]
    .some((e) => typeof e === 'string' && e.toLowerCase() === email);
  return { id, member, manager, active, title: member ? card.title : '',
    agentParticipation: require('./agent-participation').participation(ws) };
}

async function resolve({ auth, db, projectMembers }, { subject, projectId, board }){
  const { users } = await auth().getUsers([{ providerId: 'oidc.keycloak', providerUid: subject }]);
  if (users.length !== 1) return null;
  const user = users[0];
  const slack = user.providerData?.filter((p) => p.providerId === 'oidc.slack');
  if (user.disabled !== false || slack?.length !== 1 || !/^[UW][A-Z0-9]+$/.test(slack[0].uid) ||
      typeof user.email !== 'string' || !/^[^/\s@]+@[^/\s@]+$/.test(user.email)) return null;
  const email = user.email.toLowerCase();
  return db.runTransaction(async (tx) => {
    async function read(collection, id){
      const snap = await tx.get(db.collection(collection).doc(id));
      return snap.exists ? { ...snap.data(), _id: snap.id } : null;
    }
    const [person, member] = await Promise.all([read('people', slack[0].uid), read('members', email)]);
    let identity;
    try { identity = logbookIdentity(user, person, member); } catch { return null; }
    if (identity.subject !== subject) return null;
    if (!projectId) return identity;

    const [card, ws, venues, other] = await Promise.all([
      read('projects', projectId), read('projectWorkspaces', projectId),
      tx.get(db.collectionGroup('cards').where('projectId', '==', projectId).limit(1)),
      tx.get(db.collection('projects').where('projectId', '==', projectId).limit(2)),
    ]);
    if (!venues.empty || other.docs.some((d) => d.id !== projectId)) return null;
    const project = projectFor(projectId, email, card, ws, projectMembers);
    if (board && project){
      const result = await require('./research-card').researchCard(tx, db.collection('projectWorkspaces').doc(projectId),
        ws, project, email, board);
      return { ...identity, project, board:result };
    }
    return project ? { ...identity, project } : null;
  }, board ? {} : { readOnly: true });
}

function authorized(header, secret){
  if (typeof secret !== 'string' || !/^[!-~]{32,}$/.test(secret) || typeof header !== 'string') return false;
  const received = Buffer.from(header), expected = Buffer.from('Bearer ' + secret);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

// A dedicated server credential authenticates the caller. Only Logbook may
// derive subject from its verified gateway session. No browser identity here.
function logbookResolver(deps){
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const stop = (code) => res.status(code).end();
    if (!deps.enabled()) return stop(404);
    if (req.method !== 'POST') return stop(405);
    if (req.get('Origin') || req.get('Cookie') || req.get('Sec-Fetch-Site')) return stop(403);
    try {
      if (!authorized(req.get('Authorization'), deps.secret())) return stop(401);
      const body = req.body;
      if (!req.is('application/json') || Object.keys(req.query).length || !body ||
          typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some((k) => k !== 'subject' && k !== 'projectId' && k !== 'board') ||
          typeof body.subject !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(body.subject) ||
          (body.projectId !== undefined && (typeof body.projectId !== 'string' ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(body.projectId)))) return stop(400);
      if (body.board !== undefined && (!body.projectId || !body.board || typeof body.board !== 'object' ||
          process.env.LOGBOOK_BOARD_ENABLED !== 'true')) return stop(400);
      const result = await resolve(deps, body);
      return result ? res.status(200).json(result) : stop(404);
    } catch {
      // Do not log identity values, headers, request bodies or provider errors.
      return stop(503);
    }
  };
}

module.exports = { logbookResolver };
