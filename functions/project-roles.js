// Project roles: each person's own role on a project (Leader, Supervisor or
// Contributor) and % FTE, approved by the project's leader. Kept in
// projectRoles/{project id}, written only by the `projectRoles` callable:
//
//   { roles:    { <email>: { role, fte, approvedBy, at } },  approved
//     requests: { <email>: { role, fte, at } } }             waiting for the leader
//
// Everyone sets only their own role: when they join, or by clicking their name on the
// project page. The leader (whoever has the Leader role, else whoever registered the
// project) accepts or declines it; the leader's own choice, and a PI's or admin's,
// applies at once. Sends no messages: the leader sees what waits on the project page.

const ROLES = { lead: 'Leader', supervisor: 'Supervisor', contributor: 'Contributor' };

function lower(e){ return String(e || '').trim().toLowerCase(); }

// Pure: a role and FTE as sent by the page → { role, fte } or { error }.
// fte is null (not given) or a whole number from 0 to 100.
function normalizeRole(role, fte){
  role = String(role || '');
  if (!ROLES[role]) return { error: 'Choose a role.' };
  if (fte === '' || fte == null) return { role: role, fte: null };
  const n = Number(fte);
  if (!(Number.isInteger(n) && n >= 0 && n <= 100)) return { error: 'FTE is a whole percentage from 0 to 100.' };
  return { role: role, fte: n };
}

// Pure: the project's leaders: whoever has the Leader role, else whoever registered it.
function leadersOf(roles, card){
  const leads = Object.keys(roles || {}).filter(function(e){ return roles[e] && roles[e].role === 'lead'; }).map(lower);
  if (leads.length) return leads;
  const sub = lower(card && card.submittedBy && card.submittedBy.email);
  return sub ? [sub] : [];
}

module.exports = function({ db, HttpsError, signedIn, access, isFullWrite, readCard, projectMembers }){
  async function call(request){
    const email = lower(signedIn(request));
    await access(email, 'projects', 'edit');   // Who can see what
    const d = request.data || {};
    if (!d.id) throw new HttpsError('invalid-argument', 'Which project?');
    const snap = await readCard(String(d.id), d.board ? String(d.board) : null);
    if (!snap.exists) throw new HttpsError('not-found', 'No such project.');
    const card = snap.data(), pid = card.projectId || snap.id;
    const ws = await db.collection('projectWorkspaces').doc(pid).get();
    const members = ((ws.exists && ws.data().members) || projectMembers(card, ws.exists ? ws.data().joined : [])).map(lower);
    const full = await isFullWrite(email);
    const ref = db.collection('projectRoles').doc(pid);
    return db.runTransaction(async function(tx){
      const cur = (await tx.get(ref)).data() || {};
      const roles = Object.assign({}, cur.roles || {}), requests = Object.assign({}, cur.requests || {});
      const isLeader = full || leadersOf(roles, card).indexOf(email) >= 0;
      const now = Date.now();
      if (d.action === 'set') {   // my own role
        if (members.indexOf(email) < 0) throw new HttpsError('permission-denied', 'Join the project first.');
        const n = normalizeRole(d.role, d.fte);
        if (n.error) throw new HttpsError('invalid-argument', n.error);
        if (isLeader) { roles[email] = { role: n.role, fte: n.fte, approvedBy: email, at: now }; delete requests[email]; }
        else requests[email] = { role: n.role, fte: n.fte, at: now };
        tx.set(ref, { roles: roles, requests: requests, updatedAt: now });
        return { applied: isLeader };
      }
      if (d.action === 'decide') {   // the leader accepts or declines someone's request
        const who = lower(d.email), r = requests[who];
        if (!isLeader) throw new HttpsError('permission-denied', 'Only the project’s leader (or a PI or admin) decides.');
        if (!r) throw new HttpsError('not-found', 'Nothing waits for a decision there.');
        delete requests[who];
        if (d.accept) roles[who] = { role: r.role, fte: r.fte, approvedBy: email, at: now };
        tx.set(ref, { roles: roles, requests: requests, updatedAt: now });
        return { applied: !!d.accept };
      }
      throw new HttpsError('invalid-argument', 'Unknown action.');
    });
  }
  return { call: call };
};
module.exports.ROLES = ROLES;
module.exports.normalizeRole = normalizeRole;
module.exports.leadersOf = leadersOf;
