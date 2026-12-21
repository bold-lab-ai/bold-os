'use strict';

// Project Decision Blockers (functions/project-blockers.js):
// Bridges project-level bottlenecks (board blocker labels, stalled cards, Jude watching open project
// conversations, Slack /blocker, manual raises, and agents) into approver-gated decisions that spin
// out a BOLD.OS fix: a draft GitHub PR via Jude Build, a linked card on BOLD.OS's own board, or a
// draft site-branch proposal (proposal.html).
//
// Policy choices live in settings/blockers (normalized via functions/blockers.js).
const B = require('./blockers');
const { BOARD: BOLD_OS_BOARD } = require('./os-report');
const promptList = require('./prompt-list');
const sofyaMod = require('./sofya');

const COL = 'projectBlockers';
const DAY_MS = B.DAY_MS;
const CONVERSATION_MAX_MSGS = 15;
const CONVERSATION_MIN_CHARS = 25;
const BLOCKER_ANSWER_SHAPE = '{"raise": false, "title": "", "kind": "code", "summary": "", "proposedFix": ""}';

const lower = (s) => String(s || '').trim().toLowerCase();
const uniq = (list) => Array.from(new Set((list || []).map(lower).filter(Boolean)));
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower(s));
const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : Number(t) || 0);

// Pure: parse a GitHub PR number from a PR link ref ('org/repo#123') or URL.
function prNumberOf(link){
  if (!link || typeof link !== 'object') return 0;
  const mRef = /#(\d+)$/.exec(String(link.ref || '').trim());
  if (mRef) return Number(mRef[1]) || 0;
  const mUrl = /\/pull\/(\d+)(?:[/?#]|$)/.exec(String(link.url || '').trim());
  if (mUrl) return Number(mUrl[1]) || 0;
  return 0;
}

// Pure: find the first newly added PR link on a card update.
function newPrLink(before, after){
  const had = new Set(((before && before.links) || []).filter((l) => l && l.type === 'pr').map((l) => String(l.url || l.ref || '')));
  const next = ((after && after.links) || []).filter((l) => l && l.type === 'pr' && l.url);
  for (const l of next) if (!had.has(String(l.url || l.ref || ''))) return l;
  return null;
}

module.exports = function({
  db, onCall, onSchedule, onDocumentWritten, plainOnDocumentWritten, FieldValue, HttpsError, logger,
  callerEmail, isFullWrite, access, requireSeesProject, seesProject,
  rolesEmails, nameOf, emailForSlackId,
  deliver, pilotSlack, slackFetch, SLACK_BOT_TOKEN, GITHUB_APP,
  BOLD_LLM_KEY, API_KEYS_SECRET,
  numberFor, logActivity, pageOwners, guideArea,
  projectPageUrl, readProjectCard, startBuildForCard,
  sofyaEndpoint, prompts, SITE_URL, requestColumn, PIS_ADMINS,
  branchLib, agentVia, slashBoard,
  complete: completeOverride, now: nowFn
}){
  const now = nowFn || (() => Date.now());
  const sofya = sofyaMod({ endpoint: sofyaEndpoint });
  const complete = completeOverride || sofya.complete;

  const col = () => db.collection(COL);
  const settingsRef = () => db.doc('settings/blockers');

  async function loadSettings(){
    const snap = await settingsRef().get();
    return B.normalizeSettings(snap.exists ? snap.data() : {});
  }

  function validateTargetPage(raw){
    const s = String(raw || '').trim();
    if (!s) return '';
    const parts = s.split('/');
    if (parts.length !== 2) throw new HttpsError('invalid-argument', 'That isn’t a valid BOLD.OS page (use collection/slug).');
    const key = branchLib.pageKey(parts[0], parts[1]);
    if (!key) throw new HttpsError('invalid-argument', 'That isn’t a valid BOLD.OS page.');
    return key;
  }

  function validateTargetPageSafe(raw){
    try { return validateTargetPage(raw); } catch (e) { return ''; }
  }

  async function safeName(email){
    const e = lower(email);
    if (!e) return '';
    try { return (await nameOf(e)) || e.split('@')[0]; } catch (err) { return e.split('@')[0]; }
  }

  // Resolves project metadata & who should approve a blocker on `pid`.
  // Never exposes role lists or unauthorized emails to clients.
  async function resolveProjectAndApprovers(pid, settings, opts){
    opts = opts || {};
    const wsSnap = await db.collection('projectWorkspaces').doc(pid).get();
    const ws = wsSnap.exists ? wsSnap.data() : {};
    const projectCardId = String(ws.cardId || pid);
    const boardId = String(ws.boardId || '');

    let card = {};
    try {
      const cardSnap = await readProjectCard(projectCardId, boardId || null);
      if (cardSnap && cardSnap.exists) card = cardSnap.data() || {};
    } catch (err) { /* workspace without a card document */ }

    const projectTitle = String(card.title || ws.title || 'Project').trim().slice(0, 200) || 'Project';
    const slackChannel = String(ws.slackChannel || '').replace(/^#/, '');
    const channelSkipped = (ws.skipped || []).indexOf('channel') >= 0;

    // Project leads: submitter + anyone with Leader or Supervisor commitment role.
    const commitSnap = await db.collection('projectWorkspaces').doc(pid).collection('commitments').get().catch(() => ({ docs: [] }));
    const leadEmailsList = [];
    if (card.submittedBy && card.submittedBy.email) leadEmailsList.push(card.submittedBy.email);
    commitSnap.docs.forEach((doc) => {
      const c = doc.data() || {};
      const roles = Array.isArray(c.roles) ? c.roles : [];
      if (roles.indexOf('Leader') >= 0 || roles.indexOf('Supervisor') >= 0) {
        leadEmailsList.push(c.email || doc.id);
      }
    });
    const leadEmails = uniq(leadEmailsList);

    // Page owners (when blocker specifies targetPage).
    let pageOwnerEmails = [];
    const targetPage = validateTargetPageSafe(opts.targetPage);
    if (targetPage && pageOwners) {
      try {
        const area = branchLib.areaOf(targetPage, guideArea);
        const { owners } = await pageOwners.read();
        const list = await pageOwners.ownersOf(owners, [{ key: targetPage, area }]);
        pageOwnerEmails = uniq((list || []).map((x) => x.email));
      } catch (err) {
        logger.warn('projectBlockers: page owner lookup failed', { pid, targetPage, error: String((err && err.message) || err) });
      }
    }

    // Exec (PIs & admins), server-only.
    const [pis, admins] = await Promise.all([rolesEmails('pis'), rolesEmails('admins')]);
    const execEmails = uniq([].concat(pis || [], admins || []));

    const namedEmail = isEmail(opts.approverEmail) ? lower(opts.approverEmail) : '';
    const kind = B.validKind(opts.kind);
    let approverEmails = execEmails;
    let waitingOnExec = true;

    if (settings.approverMode === 'exec') {
      approverEmails = execEmails;
      waitingOnExec = true;
    } else if (settings.approverMode === 'project_lead') {
      approverEmails = uniq(leadEmails.concat(execEmails));
      waitingOnExec = leadEmails.length === 0;
    } else if (settings.approverMode === 'named') {
      if (namedEmail) {
        approverEmails = uniq([namedEmail].concat(execEmails));
        waitingOnExec = false;
      } else {
        approverEmails = execEmails;
        waitingOnExec = true;
      }
    } else {
      // 'scope' (default)
      if (kind === 'resource' || kind === 'other') {
        approverEmails = uniq(pageOwnerEmails.concat(leadEmails, execEmails));
        waitingOnExec = pageOwnerEmails.length === 0 && leadEmails.length === 0;
      } else {
        approverEmails = uniq(pageOwnerEmails.concat(execEmails));
        waitingOnExec = pageOwnerEmails.length === 0;
      }
    }

    const approvers = await Promise.all(approverEmails.map(async (e) => ({ email: e, name: await safeName(e) })));

    return {
      ws,
      projectCardId,
      boardId,
      projectTitle,
      slackChannel,
      channelSkipped,
      leadEmails,
      pageOwnerEmails,
      execEmails,
      approverEmails,
      approvers,
      waitingOnExec
    };
  }

  async function actorFor(email, projectInfo){
    const e = lower(email);
    const fullWrite = !!(await isFullWrite(e));
    return {
      email: e,
      fullWrite,
      isLead: projectInfo.leadEmails.indexOf(e) >= 0,
      isPageOwner: projectInfo.pageOwnerEmails.indexOf(e) >= 0
    };
  }

  function blockerUrlFor(id, blockerOrInfo){
    const pid = blockerOrInfo.projectCardId || blockerOrInfo.projectId || '';
    const boardId = blockerOrInfo.boardId || '';
    return projectPageUrl(pid, boardId) + '&tab=blockers&blocker=' + encodeURIComponent(id);
  }

  // Creates a blocker doc (idempotent when `id` is provided), numbers it, logs project activity,
  // notifies approvers via deliver('blocker-approval'), and optionally posts in the project channel.
  async function createBlockerRecord({
    id, pid, settings, title, summary, proposedFix, kind, targetPage, approverEmail,
    source, sourceCardId, sourceConversationId, by, byAgent, skipChannel, slackToken
  }){
    const cleanTitle = B.stripEmails(String(title || '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (cleanTitle.length < 3) throw new HttpsError('invalid-argument', 'Give the blocker a short title (at least 3 characters).');
    const cleanSummary = B.stripEmails(String(summary || '')).trim().slice(0, 10000);
    const cleanFix = B.stripEmails(String(proposedFix || '')).trim().slice(0, 10000);
    const cleanKind = B.validKind(kind);
    const cleanTarget = targetPage ? validateTargetPageSafe(targetPage) : '';
    const cleanApprover = isEmail(approverEmail) ? lower(approverEmail) : '';
    const raiserEmail = lower(by && by.email);
    const raiserName = String((by && by.name) || (raiserEmail ? await safeName(raiserEmail) : 'Someone')).trim().slice(0, 120) || 'Someone';

    const projectInfo = await resolveProjectAndApprovers(pid, settings, {
      targetPage: cleanTarget,
      approverEmail: cleanApprover,
      kind: cleanKind
    });
    const approverName = cleanApprover ? await safeName(cleanApprover) : '';
    const ts = now();

    const ref = id ? col().doc(id) : col().doc();
    const doc = Object.assign({
      projectId: pid,
      projectCardId: projectInfo.projectCardId,
      boardId: projectInfo.boardId,
      projectTitle: projectInfo.projectTitle,
      title: cleanTitle,
      summary: cleanSummary,
      proposedFix: cleanFix,
      kind: cleanKind,
      status: 'open',
      source: String(source || 'manual').slice(0, 40),
      sourceCardId: String(sourceCardId || '').slice(0, 120),
      sourceConversationId: String(sourceConversationId || '').slice(0, 120),
      targetPage: cleanTarget,
      approverEmail: cleanApprover,
      approverName,
      approverEmails: projectInfo.approverEmails,
      approvers: projectInfo.approvers,
      waitingOnExec: projectInfo.waitingOnExec,
      by: { email: raiserEmail, name: raiserName },
      at: ts,
      updatedAt: ts,
      decidedAt: 0,
      decidedBy: null,
      decisionNote: '',
      resolvedAt: 0,
      output: null
    }, byAgent ? { byAgent } : agentVia.field());

    if (id) {
      try {
        await ref.create(doc);
      } catch (err) {
        if (err && (err.code === 6 || err.code === 'already-exists')) return null;
        throw err;
      }
    } else {
      await ref.set(doc);
    }

    const num = await numberFor(COL + '/' + ref.id);
    await ref.update({ num }).catch(() => {});

    await logActivity(pid, [{
      by: raiserEmail,
      text: 'Raised decision blocker #' + num + ' “' + cleanTitle + '”',
      agent: !!(byAgent || agentVia.current())
    }]).catch((err) => logger.warn('projectBlockers: logActivity failed', { pid, error: String((err && err.message) || err) }));

    const blockerUrl = blockerUrlFor(ref.id, projectInfo);

    // Notify approvers excluding the raiser (fall back to exec if nobody else remains).
    let notifyList = projectInfo.approverEmails.filter((e) => e !== raiserEmail);
    if (!notifyList.length) notifyList = projectInfo.execEmails.filter((e) => e !== raiserEmail);
    if (notifyList.length) {
      await deliver(notifyList, {
        text: raiserName + ' raised decision blocker #' + num + ' on “' + projectInfo.projectTitle + '”: ' + cleanTitle,
        href: blockerUrl,
        feature: 'blocker-approval',
        source: 'bold',
        about: COL + '/' + ref.id
      }).catch((err) => logger.warn('projectBlockers: deliver blocker-approval failed', { id: ref.id, error: String((err && err.message) || err) }));
    }

    if (slackToken && projectInfo.slackChannel && !projectInfo.channelSkipped && !skipChannel) {
      await pilotSlack(slackToken, 'project-blockers', 'Project decision blockers', {
        channel: projectInfo.slackChannel,
        text: '🚧 Decision blocker #' + num + ' on *' + projectInfo.projectTitle + '*: ' + cleanTitle + '\n<' + blockerUrl + '|Open blocker to review & approve>'
      }).catch((err) => logger.warn('projectBlockers: Slack channel post failed', { id: ref.id, error: String((err && err.message) || err) }));
    }

    return { id: ref.id, num, status: 'open' };
  }

  // ---- Callable: projectBlocker ----
  const projectBlocker = onCall({ secrets: [GITHUB_APP, SLACK_BOT_TOKEN], timeoutSeconds: 120 }, async (req) => {
    const email = callerEmail(req);
    const d = req.data || {};
    const action = String(d.action || '').trim();

    if (action === 'raise') {
      await access.requireAccess(email, 'projects', 'edit');
      const pid = String(d.projectId || d.project || '').trim();
      if (!/^[\w-]{1,100}$/.test(pid)) throw new HttpsError('invalid-argument', 'Which project?');
      await requireSeesProject(email, pid);

      const title = String(d.title || '').trim();
      if (title.length < 3 || title.length > 200) throw new HttpsError('invalid-argument', 'Give the blocker a title between 3 and 200 characters.');
      const summary = String(d.summary || '');
      if (summary.length > 10000) throw new HttpsError('invalid-argument', 'Keep the summary under 10,000 characters.');
      const proposedFix = String(d.proposedFix || '');
      if (proposedFix.length > 10000) throw new HttpsError('invalid-argument', 'Keep the proposed fix under 10,000 characters.');
      const targetPage = d.targetPage ? validateTargetPage(d.targetPage) : '';
      const approverEmail = String(d.approverEmail || '').trim().toLowerCase();
      if (approverEmail && !isEmail(approverEmail)) throw new HttpsError('invalid-argument', 'That approver email doesn’t look right.');
      const sourceCardId = String(d.sourceCardId || '').trim();
      if (sourceCardId && !/^[A-Za-z0-9_-]{1,100}$/.test(sourceCardId)) throw new HttpsError('invalid-argument', 'Which card?');

      const settings = await loadSettings();
      const name = await safeName(email);
      return await createBlockerRecord({
        pid,
        settings,
        title,
        summary,
        proposedFix,
        kind: B.validKind(d.kind),
        targetPage,
        approverEmail,
        source: String(d.source || 'manual'),
        sourceCardId,
        by: { email, name },
        skipChannel: !!d.skipChannel,
        slackToken: SLACK_BOT_TOKEN.value()
      });
    }

    const id = String(d.id || '').trim();
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) throw new HttpsError('invalid-argument', 'Which blocker?');
    const ref = col().doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'That blocker isn’t there any more.');
    const blocker = snap.data();

    const settings = await loadSettings();
    const projectInfo = await resolveProjectAndApprovers(blocker.projectId, settings, {
      targetPage: blocker.targetPage,
      approverEmail: blocker.approverEmail,
      kind: blocker.kind
    });
    const actor = await actorFor(email, projectInfo);
    const actorName = await safeName(email);
    const num = blocker.num || await numberFor(COL + '/' + id);
    const decisionNote = String(d.decisionNote || '').trim().slice(0, 4000);
    const ts = now();
    const blockerUrl = blockerUrlFor(id, blocker);

    if (action === 'approve') {
      const check = B.canApprove(blocker, actor, settings);
      if (!check.ok) throw new HttpsError('permission-denied', check.reason);

      const mode = B.resolvedOutput(blocker, settings, d.outputMode);
      const cardSpec = B.prCardForBlocker(blocker, {
        projectTitle: blocker.projectTitle,
        blockerUrl,
        num,
        decisionNote,
        approverName: actorName
      });

      let output;
      if (mode === 'github_pr' || mode === 'board_card') {
        const osWsRef = db.collection('projectWorkspaces').doc(BOLD_OS_BOARD);
        const osCardRef = osWsRef.collection('work').doc();
        await osCardRef.set(Object.assign({
          title: cardSpec.title,
          notes: cardSpec.notes,
          kind: 'code',
          column: 'todo',
          labels: ['blocker'],
          assignees: [],
          assigneeEmails: [],
          links: [{ type: 'other', url: blockerUrl, label: ('Blocker #' + num + ': ' + blocker.title).slice(0, 200) }],
          announce: !d.skipChannel,
          by: { email, name: actorName },
          at: ts,
          movedAt: ts,
          updatedAt: ts,
          updatedBy: email
        }, agentVia.field()));
        const osCardNum = await numberFor(osCardRef.path);
        const osWs = (await osWsRef.get()).data() || {};
        const osCardUrl = projectPageUrl(osWs.cardId || BOLD_OS_BOARD, osWs.boardId) + '&tab=work&card=' + encodeURIComponent(osCardRef.id);

        // Create card conversation (matching comment-conversation.js fromCard shape) so Jude Build can start immediately.
        const convId = 'cm-card-' + BOLD_OS_BOARD + '-' + osCardRef.id;
        const convTitle = cardSpec.title.length > 120 ? cardSpec.title.slice(0, 117).replace(/\s+\S*$/, '') + '…' : cardSpec.title;
        await db.collection('conversations').doc(convId).create(Object.assign({
          title: convTitle,
          body: cardSpec.notes,
          at: ts,
          source: 'comment',
          topicId: 'about-bold',
          from: {
            kind: 'card',
            on: 'card/' + BOLD_OS_BOARD + '/' + osCardRef.id,
            page: String(osWs.title || 'BOLD OS').slice(0, 200),
            part: cardSpec.title,
            url: osCardUrl
          },
          project: BOLD_OS_BOARD,
          private: false,
          readers: [],
          votes: {},
          replies: 0,
          commentReplies: 0,
          lastAt: 0,
          opened: true,
          broughtBy: { email, name: actorName },
          broughtAt: FieldValue.serverTimestamp(),
          name: actorName,
          createdBy: email
        }, agentVia.field())).catch((err) => {
          if (!err || err.code !== 6) logger.warn('projectBlockers: creating card conversation failed', { convId, error: String((err && err.message) || err) });
        });

        output = { mode, osCardId: osCardRef.id, osCardNum, osCardUrl };

        if (mode === 'github_pr') {
          try {
            await startBuildForCard({
              pid: BOLD_OS_BOARD,
              cardId: osCardRef.id,
              by: { email, name: actorName },
              model: 'sofya',
              effort: d.effort || 'low'
            });
            output.buildStarted = true;
          } catch (err) {
            output.buildStarted = false;
            output.buildError = String((err && err.message) || err).slice(0, 300);
            logger.warn('projectBlockers: startBuildForCard failed', { id, osCardId: osCardRef.id, error: output.buildError });
          }
        }
      } else {
        // 'site_proposal': open a draft site branch (proposal.html?b=<id>).
        const branchRef = db.collection('branches').doc();
        const branchNum = await numberFor('branches/' + branchRef.id);
        const targetPage = validateTargetPageSafe(blocker.targetPage);
        await branchRef.set(Object.assign({
          title: ('Unblock ' + blocker.projectTitle + ': ' + blocker.title).slice(0, 120),
          description: cardSpec.notes.slice(0, 5000),
          status: 'draft',
          openedAsDraft: true,
          by: { email, name: actorName },
          at: ts,
          editedAt: ts,
          contributors: [email],
          pages: targetPage ? [targetPage] : [],
          owners: [],
          num: branchNum
        }, agentVia.field()));
        output = {
          mode: 'site_proposal',
          branchId: branchRef.id,
          branchNum,
          proposalUrl: SITE_URL + 'proposal.html?b=' + encodeURIComponent(branchRef.id)
        };
      }

      await ref.update(Object.assign({
        status: 'approved',
        decidedAt: ts,
        decidedBy: { email, name: actorName },
        decisionNote,
        output,
        updatedAt: ts
      }, agentVia.edited()));

      await logActivity(blocker.projectId, [{
        by: email,
        text: 'Approved decision blocker #' + num + ' “' + blocker.title + '”',
        agent: !!agentVia.current()
      }]).catch(() => {});

      const raiser = lower(blocker.by && blocker.by.email);
      if (raiser && raiser !== email) {
        await deliver([raiser], {
          text: actorName + ' approved decision blocker #' + num + ' “' + blocker.title + '”' + (output.osCardNum ? ' (BOLD.OS card #' + output.osCardNum + ')' : output.branchId ? ' (draft proposal)' : '') + '.',
          href: blockerUrl,
          feature: 'blocker-decided',
          source: 'bold',
          about: COL + '/' + id
        }).catch(() => {});
      }

      return { id, num, status: 'approved', output };
    }

    if (action === 'decline') {
      const check = B.canApprove(blocker, actor, settings);
      if (!check.ok) throw new HttpsError('permission-denied', check.reason);
      await ref.update(Object.assign({
        status: 'declined',
        decidedAt: ts,
        decidedBy: { email, name: actorName },
        decisionNote,
        updatedAt: ts
      }, agentVia.edited()));
      await logActivity(blocker.projectId, [{
        by: email,
        text: 'Declined decision blocker #' + num + ' “' + blocker.title + '”',
        agent: !!agentVia.current()
      }]).catch(() => {});
      const raiser = lower(blocker.by && blocker.by.email);
      if (raiser && raiser !== email) {
        await deliver([raiser], {
          text: actorName + ' declined decision blocker #' + num + ' “' + blocker.title + '”' + (decisionNote ? ': ' + decisionNote.slice(0, 160) : '.'),
          href: blockerUrl,
          feature: 'blocker-decided',
          source: 'bold',
          about: COL + '/' + id
        }).catch(() => {});
      }
      return { id, num, status: 'declined' };
    }

    if (action === 'withdraw') {
      if (!B.canWithdraw(blocker, email, actor.fullWrite, actor.isLead)) {
        throw new HttpsError('permission-denied', 'Only whoever raised it, a project lead, or a PI or admin can withdraw an open blocker.');
      }
      await ref.update(Object.assign({
        status: 'withdrawn',
        decidedAt: ts,
        decidedBy: { email, name: actorName },
        decisionNote,
        updatedAt: ts
      }, agentVia.edited()));
      await logActivity(blocker.projectId, [{
        by: email,
        text: 'Withdrew decision blocker #' + num + ' “' + blocker.title + '”',
        agent: !!agentVia.current()
      }]).catch(() => {});
      return { id, num, status: 'withdrawn' };
    }

    if (action === 'resolve') {
      if (blocker.status !== 'open' && blocker.status !== 'approved') {
        throw new HttpsError('failed-precondition', 'Only an open or approved blocker can be marked resolved.');
      }
      const isRaiser = lower(blocker.by && blocker.by.email) === email;
      if (!actor.fullWrite && !actor.isLead && !isRaiser) {
        throw new HttpsError('permission-denied', 'Only whoever raised it, a project lead, or a PI or admin can resolve a blocker.');
      }
      await ref.update(Object.assign({
        status: 'resolved',
        resolvedAt: ts,
        resolvedBy: { email, name: actorName },
        decisionNote: decisionNote || blocker.decisionNote || '',
        updatedAt: ts
      }, agentVia.edited()));
      await logActivity(blocker.projectId, [{
        by: email,
        text: 'Resolved decision blocker #' + num + ' “' + blocker.title + '”',
        agent: !!agentVia.current()
      }]).catch(() => {});
      const raiser = lower(blocker.by && blocker.by.email);
      if (raiser && raiser !== email) {
        await deliver([raiser], {
          text: actorName + ' marked decision blocker #' + num + ' “' + blocker.title + '” resolved.',
          href: blockerUrl,
          feature: 'blocker-decided',
          source: 'bold',
          about: COL + '/' + id
        }).catch(() => {});
      }
      return { id, num, status: 'resolved' };
    }

    throw new HttpsError('invalid-argument', 'What to do with this blocker?');
  });

  // ---- Stalled cards scan (callable + daily schedule) ----
  async function scanStalledCards(slackToken, opts){
    opts = opts || {};
    const settings = await loadSettings();
    if (!settings.triggers.stalledCards && !opts.force) {
      return { scanned: 0, raised: 0, skipped: 'disabled' };
    }
    const ts = now();
    const wsSnap = await db.collection('projectWorkspaces').where('work.on', '==', true).get();
    let scanned = 0;
    let raised = 0;
    for (const wsDoc of wsSnap.docs) {
      const pid = wsDoc.id;
      if (pid === BOLD_OS_BOARD) continue;
      const cardsSnap = await wsDoc.ref.collection('work').get();
      for (const cardDoc of cardsSnap.docs) {
        scanned++;
        const c = cardDoc.data() || {};
        if (!B.isStalledCard(c, ts, settings.triggers.stalledDays)) continue;
        const cardTitle = String(c.title || 'Stalled card').slice(0, 200);
        const days = Math.max(settings.triggers.stalledDays, Math.floor((ts - (ms(c.movedAt) || ms(c.updatedAt) || ms(c.at))) / DAY_MS));
        const res = await createBlockerRecord({
          id: 'stalled-' + pid + '-' + cardDoc.id,
          pid,
          settings,
          title: ('Stalled for ' + days + 'd: ' + cardTitle).slice(0, 200),
          summary: ('This card has been in **' + (c.column === 'review' ? 'Waiting for review' : 'In progress') + '** for ' + days + ' days.' + (c.notes ? '\n\n' + B.stripEmails(c.notes).slice(0, 4000) : '')).slice(0, 10000),
          proposedFix: '',
          kind: c.kind === 'code' ? 'code' : 'other',
          source: 'stalled',
          sourceCardId: cardDoc.id,
          by: { email: '', name: 'BOLD.OS' },
          slackToken
        });
        if (res) raised++;
      }
    }
    return { scanned, raised };
  }

  const scanProjectBlockers = onCall({ secrets: [SLACK_BOT_TOKEN], timeoutSeconds: 180 }, async (req) => {
    const email = callerEmail(req);
    if (!(await isFullWrite(email))) throw new HttpsError('permission-denied', 'Only PIs and admins can run a blocker scan.');
    const force = !!(req.data && req.data.force);
    return await scanStalledCards(SLACK_BOT_TOKEN.value(), { force });
  });

  const checkProjectBlockers = onSchedule({ schedule: '0 9 * * *', timeZone: 'Europe/London', secrets: [SLACK_BOT_TOKEN], timeoutSeconds: 300 }, async () => {
    const res = await scanStalledCards(SLACK_BOT_TOKEN.value(), { force: false });
    logger.info('checkProjectBlockers: finished', res);
  });

  // ---- Firestore trigger: board cards (blocker labels & BOLD.OS PR/done sync) ----
  const onProjectCardBlocker = onDocumentWritten({ document: 'projectWorkspaces/{pid}/work/{cardId}', secrets: [SLACK_BOT_TOKEN] }, async (event) => {
    const { pid, cardId } = event.params;
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    if (!after) return;

    const ts = now();

    // Sync PR links & completion back to originating blocker(s) when card is on BOLD.OS's own board.
    if (pid === BOLD_OS_BOARD) {
      const addedPr = newPrLink(before, after);
      const justDone = after.column === 'done' && (!before || before.column !== 'done');
      if (!addedPr && !justDone) return;

      const linked = await col().where('output.osCardId', '==', cardId).get();
      for (const bDoc of linked.docs) {
        const b = bDoc.data() || {};
        if (addedPr) {
          const patch = {
            'output.prUrl': String(addedPr.url),
            updatedAt: ts
          };
          const prNum = prNumberOf(addedPr);
          if (prNum) patch['output.prNumber'] = prNum;
          await bDoc.ref.update(patch).catch((err) => logger.warn('projectBlockers: updating PR link failed', { id: bDoc.id, error: String((err && err.message) || err) }));
        }
        if (justDone && b.status === 'approved') {
          await bDoc.ref.update({
            status: 'resolved',
            resolvedAt: ts,
            updatedAt: ts
          });
          const num = b.num || await numberFor(COL + '/' + bDoc.id);
          await logActivity(b.projectId, [{
            by: '',
            text: 'Resolved decision blocker #' + num + ' “' + b.title + '” (BOLD.OS card done)',
            agent: false
          }]).catch(() => {});
          const raiser = lower(b.by && b.by.email);
          if (raiser) {
            await deliver([raiser], {
              text: 'Decision blocker #' + num + ' “' + b.title + '” is resolved — its BOLD.OS card is done.',
              href: blockerUrlFor(bDoc.id, b),
              feature: 'blocker-decided',
              source: 'bold',
              about: COL + '/' + bDoc.id
            }).catch(() => {});
          }
        }
      }
      return;
    }

    // Other projects: raise a blocker when a blocker/blocked/bottleneck label is added.
    if (B.hasBlockerSignal(after) && (!before || !B.hasBlockerSignal(before))) {
      const settings = await loadSettings();
      if (!settings.triggers.boardLabels) return;
      const byEmail = lower(after.updatedBy || (after.by && after.by.email));
      const byName = byEmail ? await safeName(byEmail) : String((after.by && after.by.name) || 'Someone');
      await createBlockerRecord({
        id: 'card-' + pid + '-' + cardId,
        pid,
        settings,
        title: String(after.title || 'Blocked card').slice(0, 200),
        summary: B.stripEmails(String(after.notes || '')).trim().slice(0, 6000) || 'Labelled as a blocker on the project board.',
        proposedFix: '',
        kind: after.kind === 'code' ? 'code' : 'other',
        source: 'board_label',
        sourceCardId: cardId,
        by: { email: byEmail, name: byName },
        slackToken: SLACK_BOT_TOKEN.value()
      });
    }
  });

  // ---- Firestore trigger: Jude watches open project conversations ----
  async function evaluateConversationForBlocker(cid, post, settings){
    if (!post || !post.project || post.project === BOLD_OS_BOARD) return;
    if (post.private !== false) return;
    if (/^card\//.test(String((post.from || {}).on || ''))) return;

    // Avoid calling Jude if a blocker was already raised for this conversation.
    if ((await col().doc('conv-' + cid).get()).exists) return;

    const pid = String(post.project);
    const [msgSnap, existingSnap, wsSnap] = await Promise.all([
      db.collection('conversations').doc(cid).collection('messages').orderBy('at', 'desc').limit(CONVERSATION_MAX_MSGS).get(),
      col().where('projectId', '==', pid).where('status', '==', 'open').get(),
      db.collection('projectWorkspaces').doc(pid).get()
    ]);

    const ws = wsSnap.exists ? wsSnap.data() : {};
    const projectSummary = B.stripEmails([ws.title || post.projectTitle || 'Project', ws.oneLiner || ''].filter(Boolean).join(' — '));
    const existingText = existingSnap.docs.map((d) => '- ' + B.stripEmails(d.data().title || '')).join('\n');
    const threadLines = [];
    if (post.title || post.body) {
      threadLines.push(B.stripEmails((post.name || 'Someone') + ': ' + [post.title, post.body].filter(Boolean).join('\n')).slice(0, 1000));
    }
    msgSnap.docs.slice().reverse().forEach((d) => {
      const m = d.data() || {};
      const who = B.stripEmails(m.name || 'Someone');
      const body = B.stripEmails(m.body || '').slice(0, 1200);
      if (body) threadLines.push(who + ': ' + body);
    });

    const template = await prompts.get('sofya-blocker');
    const sysPrompt = promptList.render(template, {
      project: projectSummary || 'Project',
      existing: existingText,
      thread: threadLines.join('\n\n').slice(0, 12000),
      answer_shape: BLOCKER_ANSWER_SHAPE
    });

    let parsed;
    try {
      const res = await complete(Object.assign({
        max_tokens: 1500,
        messages: [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: 'Analyse the conversation thread above and answer with the JSON object only.' }
        ]
      }, sofyaMod.effortFor('low')));
      parsed = sofyaMod.jsonOf(sofyaMod.said(res.message));
    } catch (err) {
      logger.warn('projectBlockers: Jude check failed', { cid, error: String((err && err.message) || err).slice(0, 300) });
      return;
    }

    if (!parsed || parsed.raise !== true) return;
    const title = B.stripEmails(String(parsed.title || '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    const summary = B.stripEmails(String(parsed.summary || '')).trim().slice(0, 6000);
    if (title.length < 3 || !summary) return;

    await createBlockerRecord({
      id: 'conv-' + cid,
      pid,
      settings,
      title,
      summary,
      proposedFix: B.stripEmails(String(parsed.proposedFix || '')).trim().slice(0, 6000),
      kind: B.validKind(parsed.kind),
      source: 'conversation',
      sourceConversationId: cid,
      by: { email: '', name: 'Jude' },
      byAgent: { agent: 'sofya', name: 'Jude', at: now() },
      slackToken: SLACK_BOT_TOKEN.value()
    });
  }

  const onConversationBlockerWatch = (plainOnDocumentWritten || onDocumentWritten)({
    document: 'conversations/{cid}/messages/{mid}',
    secrets: [BOLD_LLM_KEY, API_KEYS_SECRET, SLACK_BOT_TOKEN]
  }, async (event) => {
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    if (!after || before) return;

    // Early exit with 1 doc read when conversation watching is disabled.
    const settings = await loadSettings();
    if (!settings.triggers.conversations) return;

    // Only human, non-agent messages of at least 25 chars.
    if (after.source !== 'site' || after.agent || after.viaAgent) return;
    if (after.byAgent && after.byAgent.agent !== 'own') return;
    if (!String(after.createdBy || '').trim()) return;
    if (String(after.body || '').trim().length < CONVERSATION_MIN_CHARS) return;

    const { cid } = event.params;
    const postSnap = await db.collection('conversations').doc(cid).get();
    if (!postSnap.exists) return;
    await evaluateConversationForBlocker(cid, postSnap.data() || {}, settings);
  });

  const onConversationPostBlockerWatch = (plainOnDocumentWritten || onDocumentWritten)({
    document: 'conversations/{cid}',
    secrets: [BOLD_LLM_KEY, API_KEYS_SECRET, SLACK_BOT_TOKEN]
  }, async (event) => {
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    if (!after || before) return;

    // Early exit with 1 doc read when conversation watching is disabled.
    const settings = await loadSettings();
    if (!settings.triggers.conversations) return;

    // Only human, non-agent opening posts of at least 25 chars.
    if (after.source !== 'site' || after.agent || after.viaAgent) return;
    if (after.byAgent && after.byAgent.agent !== 'own') return;
    if (!String(after.createdBy || '').trim()) return;
    const combined = [after.title || '', after.body || ''].filter(Boolean).join(' ').trim();
    if (combined.length < CONVERSATION_MIN_CHARS) return;

    const { cid } = event.params;
    await evaluateConversationForBlocker(cid, after, settings);
  });

  // ---- Request items for Notifications › To do (requestWork) ----
  async function blockerRequestItems(email, full, person, nowMs){
    const ts = nowMs || now();
    const docs = full
      ? (await col().get()).docs
      : await Promise.all([
          col().where('by.email', '==', email).get().then((s) => s.docs),
          col().where('approverEmails', 'array-contains', email).get().then((s) => s.docs)
        ]).then(([a, b]) => {
          const seen = {};
          return a.concat(b).filter((d) => { if (seen[d.id]) return false; seen[d.id] = true; return true; });
        });

    const items = [];
    docs.forEach((d) => {
      const b = d.data() || {};
      const colInfo = requestColumn(b.status === 'open', b.status === 'approved', b.resolvedAt || b.decidedAt, b.at, ts);
      if (!colInfo) return;
      const url = blockerUrlFor(d.id, b);
      items.push(Object.assign({
        source: 'request',
        type: 'request',
        kind: 'blocker',
        ref: COL + '/' + d.id,
        title: '[' + (b.projectTitle || 'Project') + '] ' + (b.title || 'Decision blocker'),
        url,
        by: person(b.by && b.by.email, b.by && b.by.name),
        on: b.approverEmail ? [person(b.approverEmail, b.approverName)] : (b.decidedBy ? [person(b.decidedBy.email, b.decidedBy.name)] : []),
        waiting: b.status === 'open' && b.waitingOnExec ? PIS_ADMINS : '',
        state: b.status
      }, colInfo));
    });
    return items;
  }

  // ---- Slack /blocker modal ----
  async function openBlockerModal(token, body){
    const say = (text) => ({ response_type: 'ephemeral', text });
    const settings = await loadSettings();
    if (!settings.triggers.slashAndAgents) {
      return say('/blocker is currently turned off in BOLD.OS Settings › Blockers.');
    }
    const email = await emailForSlackId(body.user_id);
    if (!email) return say('Sign in to BOLD.OS once first, so it knows who you are: ' + SITE_URL);
    if (!(await access.can(email, 'projects', 'edit'))) return say('Raising blockers is for whoever can edit Projects (BOLDiquette › Who can see what).');

    const board = await slashBoard(body.channel_name);
    if (board.error === 'elsewhere') {
      return say('/blocker raises a decision blocker for a project: type it in the project’s Slack channel.');
    }
    const ws = board.ws || {};
    const ch = String(ws.slackChannel || '').replace(/^#/, '');
    const blocks = [
      { type: 'input', block_id: 'title', label: { type: 'plain_text', text: 'Title' },
        element: { type: 'plain_text_input', action_id: 'v', max_length: 200, initial_value: String(body.text || '').trim().slice(0, 200) } },
      { type: 'input', block_id: 'kind', label: { type: 'plain_text', text: 'Kind' },
        element: { type: 'static_select', action_id: 'v',
          initial_option: { text: { type: 'plain_text', text: B.KINDS[0][1] }, value: B.KINDS[0][0] },
          options: B.KINDS.map(([k, label]) => ({ text: { type: 'plain_text', text: label }, value: k })) } },
      { type: 'input', block_id: 'summary', label: { type: 'plain_text', text: 'What is blocked?' },
        element: { type: 'plain_text_input', action_id: 'v', multiline: true, max_length: 3000,
          placeholder: { type: 'plain_text', text: 'Explain the bottleneck and who or what it affects' } } },
      { type: 'input', block_id: 'proposedFix', optional: true, label: { type: 'plain_text', text: 'Proposed BOLD.OS change' },
        element: { type: 'plain_text_input', action_id: 'v', multiline: true, max_length: 3000,
          placeholder: { type: 'plain_text', text: 'Optional: what change or decision would unblock this?' } } }
    ];
    if (ch && (ws.skipped || []).indexOf('channel') < 0) {
      blocks.push({ type: 'input', block_id: 'announce', optional: true, label: { type: 'plain_text', text: 'Slack' },
        element: { type: 'checkboxes', action_id: 'v',
          options: [{ text: { type: 'plain_text', text: 'Post it in #' + ch }, value: 'yes' }],
          initial_options: [{ text: { type: 'plain_text', text: 'Post it in #' + ch }, value: 'yes' }] } });
    }
    const opened = await slackFetch(token, 'views.open', {
      trigger_id: body.trigger_id,
      view: {
        type: 'modal',
        callback_id: 'project_blocker',
        title: { type: 'plain_text', text: 'Raise a blocker' },
        submit: { type: 'plain_text', text: 'Raise it' },
        close: { type: 'plain_text', text: 'Cancel' },
        private_metadata: JSON.stringify({ pid: board.id, channel: body.channel_id || '' }),
        blocks
      }
    });
    if (!opened.ok) {
      logger.warn('projectBlockers: opening Slack modal failed', { error: opened.error });
      return say('Couldn’t open the blocker form — try again.');
    }
    return {};
  }

  async function submitBlockerModal(token, payload){
    const meta = JSON.parse((payload.view && payload.view.private_metadata) || '{}');
    const v = (payload.view && payload.view.state && payload.view.state.values) || {};
    const val = (b) => (v[b] && v[b].v) || {};
    const email = await emailForSlackId(payload.user && payload.user.id);
    if (!email || !(await access.can(email, 'projects', 'edit'))) return;
    const pid = String(meta.pid || '');
    if (!pid || !(await seesProject(email, pid))) return;

    const settings = await loadSettings();
    if (!settings.triggers.slashAndAgents) return;
    const title = String(val('title').value || '').trim();
    if (title.length < 3) return;
    const kind = (val('kind').selected_option && val('kind').selected_option.value) || 'code';
    const summary = String(val('summary').value || '').trim();
    const proposedFix = String(val('proposedFix').value || '').trim();
    const announceOpts = val('announce').selected_options;
    const skipChannel = Array.isArray(announceOpts) && announceOpts.length === 0 && !!v.announce;

    const name = await safeName(email);
    const created = await createBlockerRecord({
      pid,
      settings,
      title,
      summary,
      proposedFix,
      kind,
      source: 'slack',
      by: { email, name },
      skipChannel,
      slackToken: token
    });
    if (created && meta.channel && payload.user && payload.user.id) {
      const ws = (await db.collection('projectWorkspaces').doc(pid).get()).data() || {};
      const url = projectPageUrl(ws.cardId || pid, ws.boardId) + '&tab=blockers&blocker=' + encodeURIComponent(created.id);
      await slackFetch(token, 'chat.postEphemeral', {
        channel: meta.channel,
        user: payload.user.id,
        text: '🚧 Raised decision blocker #' + created.num + ': <' + url + '|' + title + '>'
      }).catch(() => {});
    }
  }

  return {
    projectBlocker,
    scanProjectBlockers,
    checkProjectBlockers,
    onProjectCardBlocker,
    onConversationBlockerWatch,
    onConversationPostBlockerWatch,
    blockerRequestItems,
    openBlockerModal,
    submitBlockerModal,
    _internal: { prNumberOf, newPrLink, resolveProjectAndApprovers, createBlockerRecord, scanStalledCards }
  };
};

Object.assign(module.exports, { prNumberOf, newPrLink });
