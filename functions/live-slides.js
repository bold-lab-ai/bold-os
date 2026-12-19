'use strict';

// Backend support for BOLD.OS Live Synchronized Meeting Slides:
// - `projectLiveDeck` callable: gathers a project's team commitments, board cards, optional weekly
//   work-tracking metrics/summaries, and (for pan-projects) all linked sub-projects' digests.
// - `onLiveDeckState` trigger handler: delivers a single deduplicated "You're up next!" Inbox / Slack
//   notification when the presenter advances to the slide right before a member's turn.

const LD = require('./live-deck');

const lower = (s) => String(s || '').trim().toLowerCase();

function createLiveSlides({ db, HttpsError, isFullWrite, requireSeesProject, deliver, now = () => Date.now() }){

  async function loadNamesMap(){
    const [membersSnap, peopleSnap] = await Promise.all([
      db.collection('members').select('name').get(),
      db.collection('people').select('name', 'email').get()
    ]);
    const names = {};
    peopleSnap.docs.forEach((d) => { const p = d.data() || {}, e = lower(p.email); if (e && p.name) names[e] = p.name; });
    membersSnap.docs.forEach((d) => { const m = d.data() || {}; if (m.name) names[lower(d.id)] = m.name; });
    return names;
  }

  async function loadProjectSnapshot(pid, wk, names){
    const wsRef = db.collection('projectWorkspaces').doc(pid);
    const [wsSnap, commitSnap, workSnap, metSnap, sumSnap] = await Promise.all([
      wsRef.get(),
      wsRef.collection('commitments').get(),
      wsRef.collection('work').get(),
      wsRef.collection('weeklyMetrics').doc(wk).get(),
      wsRef.collection('summaries').doc(wk).get()
    ]);
    if (!wsSnap.exists) return null;
    const ws = wsSnap.data() || {};
    const cardId = ws.cardId || pid;
    const cardRef = ws.boardId
      ? db.collection('boards').doc(ws.boardId).collection('cards').doc(cardId)
      : db.collection('projects').doc(cardId);
    const cardSnap = await cardRef.get();
    const card = cardSnap.exists ? cardSnap.data() : {};

    const commitByEmail = {};
    commitSnap.docs.forEach((d) => { commitByEmail[lower(d.id)] = d.data() || {}; });

    const emails = Array.from(new Set((ws.members || []).map(lower).concat(Object.keys(commitByEmail)))).filter(Boolean);
    const members = emails.map((email) => {
      const c = commitByEmail[email] || {};
      return {
        email,
        name: names[email] || email.split('@')[0],
        roles: Array.isArray(c.roles) ? c.roles : [],
        committedHours: Number(c.hoursPerWeek) || 0
      };
    }).sort((a, b) => (b.committedHours - a.committedHours) || a.name.localeCompare(b.name));

    const cutoff = now() - 14 * 86400000;
    const boardCards = workSnap.docs.map((d) => Object.assign({ id: d.id }, d.data() || {}))
      .filter((c) => c.column !== 'done' || Number(c.movedAt || c.updatedAt || 0) >= cutoff)
      .map((c) => ({
        id: c.id,
        title: String(c.title || ''),
        column: String(c.column || 'todo'),
        assigneeEmails: Array.isArray(c.assigneeEmails) ? c.assigneeEmails.map(lower) : [],
        movedAt: Number(c.movedAt || c.updatedAt || 0)
      }));

    const committedHours = Math.round(members.reduce((sum, m) => sum + m.committedHours, 0) * 10) / 10;
    return {
      pid,
      cardId,
      boardId: ws.boardId || '',
      title: String(card.title || ws.title || 'Untitled'),
      oneLiner: String(card.oneLiner || ''),
      meetUrl: ws.meetUrl || (ws.meeting && ws.meeting.link) || '',
      committedHours,
      members,
      boardCards,
      metric: metSnap.exists ? metSnap.data() : null,
      summary: sumSnap.exists ? sumSnap.data() : null
    };
  }

  async function handleProjectLiveDeck(email, data){
    const d = data || {};
    const pid = String(d.pid || d.id || '').trim();
    if (!/^[\w-]{1,80}$/.test(pid)) throw new HttpsError('invalid-argument', 'Which project?');
    await requireSeesProject(email, pid);

    const currentWk = LD.isoWeekKey(now());
    const wk = LD.validWeekKey(d.weekKey) ? d.weekKey : currentWk;
    const [names, panSnap] = await Promise.all([
      loadNamesMap(),
      db.collection('panProjects').doc(pid).get()
    ]);

    const main = await loadProjectSnapshot(pid, wk, names);
    if (!main) throw new HttpsError('not-found', 'Project workspace not found.');

    const panLinks = panSnap.exists && Array.isArray(panSnap.data().links) ? panSnap.data().links : [];
    const linkedProjects = [];
    for (const childPid of panLinks.slice(0, 20)) {
      try {
        await requireSeesProject(email, childPid);
        const child = await loadProjectSnapshot(childPid, wk, names);
        if (child) linkedProjects.push(child);
      } catch (err) { /* skip linked projects the caller cannot view */ }
    }

    const caller = lower(email);
    const isMember = main.members.some((m) => m.email === caller) || await isFullWrite(caller);
    return {
      weekKey: wk,
      currentWeekKey: currentWk,
      availableWeeks: LD.prevWeekKeys(currentWk, 6),
      title: main.title,
      oneLiner: main.oneLiner,
      meetUrl: main.meetUrl,
      committedHours: main.committedHours,
      members: main.members,
      boardCards: main.boardCards,
      metric: main.metric,
      summary: main.summary,
      isPan: panLinks.length > 0,
      linkedProjects,
      isMember
    };
  }

  async function handleLiveDeckStateWritten(pid, before, after){
    if (!after || !after.active || !after.upNext || !after.upNext.email) return { sent: false };
    const nextEmail = lower(after.upNext.email);
    const presEmail = lower(after.presenter && after.presenter.email);
    if (!nextEmail || nextEmail === presEmail) return { sent: false };

    const wk = String(after.weekKey || LD.isoWeekKey(now()));
    const dedupRef = db.collection('projectWorkspaces').doc(pid).collection('liveDeck').doc('notified_' + wk);
    const dedupSnap = await dedupRef.get();
    const sentMap = (dedupSnap.exists && dedupSnap.data() && dedupSnap.data().sent) || {};
    if (sentMap[nextEmail]) return { sent: false, reason: 'already_notified' };

    const wsSnap = await db.collection('projectWorkspaces').doc(pid).get();
    const ws = wsSnap.exists ? wsSnap.data() : {};
    const title = ws.title || 'Project';
    const cardId = ws.cardId || pid;
    const href = 'project.html#id=' + encodeURIComponent(cardId) + (ws.boardId ? '&board=' + encodeURIComponent(ws.boardId) : '') + '&tab=slides&present=1';
    if (deliver) {
      await deliver([nextEmail], {
        text: 'You’re up next to present in ' + title + ' — open the live slides.',
        href,
        feature: 'meeting-up-next',
        source: 'liveDeck:' + pid + ':' + wk + ':' + nextEmail,
        about: title
      });
    }
    sentMap[nextEmail] = now();
    await dedupRef.set({ weekKey: wk, sent: sentMap, updatedAt: now() }, { merge: true });
    return { sent: true, email: nextEmail };
  }

  return { handleProjectLiveDeck, handleLiveDeckStateWritten };
}

module.exports = { createLiveSlides };
