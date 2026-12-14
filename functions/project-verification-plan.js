// Write the project and its verified selection together. Firestore rules cannot
// validate a variable list of releases and their separate source problems.
const makeRegisteredCard = require('./make-registered-card');
const commitmentModel = require('./project-commitment');
const research = require('./research-map');
const via = require('./agent-via');
const pitchModel = require('./project-pitch');
const categories = require('./problem-category');
const PROBLEM_ID = /^ak-[a-f0-9]{24}$/;
const RELEASE_ID = /^ak-[a-f0-9]{24}-[a-f0-9]{40}$/;
const SETUP = ['setUpMeeting','setUpChannel','setUpRepo','setUpDocs','setUpExperiments','setUpSkipped','announce'];

function verificationPlan(plan, error) {
  function reject(message){ throw error('invalid-argument', message); }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) reject('Select a verifier, defer onboarding, or specify that this project builds a benchmark.');
  // A project on an open question (functions/problem-category.js): nothing to score yet, so no verifier.
  if (plan.mode === 'open_question') {
    if (Object.keys(plan).length !== 1) reject('A project on an open question skips verifier selection and deferral.');
    return {mode:'open_question'};
  }
  if (plan.mode === 'benchmark') {
    if (Object.keys(plan).length !== 1) reject('A benchmark-building project skips verifier selection and deferral.');
    return {mode:'benchmark'};
  }
  if (plan.mode === 'deferred') {
    if (Object.keys(plan).some(k => !['mode','reason','expectedOnboarding'].includes(k)) ||
        typeof plan.reason !== 'string' || !plan.reason.trim() || plan.reason.trim().length > 2000 ||
        typeof plan.expectedOnboarding !== 'string' || !plan.expectedOnboarding.trim() || plan.expectedOnboarding.trim().length > 240)
      reject('Give a reason and an expected onboarding date or time frame.');
    return {mode:'deferred', reason:plan.reason.trim(), expectedOnboarding:plan.expectedOnboarding.trim()};
  }
  const ids = plan.releaseIds;
  if (plan.mode !== 'linked' || Object.keys(plan).some(k => !['mode','releaseIds'].includes(k)) ||
      !Array.isArray(ids) || !ids.length || ids.length > 100 ||
      ids.some(id => typeof id !== 'string' || !RELEASE_ID.test(id)) || new Set(ids).size !== ids.length)
    reject('Choose between one and 100 distinct registered verifier releases.');
  return {mode:'linked', releaseIds:ids};
}

async function createProposal({db,error,fingerprint,validatePanLinks}, input, email, name) {
  const card = input.card, id = input.project_id;
  if (typeof id !== 'string' || !/^card-[a-z0-9-]{1,80}$/.test(id) || !card || typeof card !== 'object' || Array.isArray(card))
    throw error('invalid-argument','Supply the project proposal and its ID.');
  // Its level and what it's part of (#248). Only a stepping stone explores an open problem and has a verifier plan.
  const links = research.normalizeLinks(card), stone = links.level === 'project';
  if (card.level !== undefined && card.level !== links.level) throw error('invalid-argument','Choose a northstar, a moonshot or a stepping stone.');
  if (stone) {
    if (typeof card.openProblemId !== 'string' || !PROBLEM_ID.test(card.openProblemId))
      throw error('invalid-argument','Choose an active Problem Bank problem.');
    if (!links.problems.includes(card.openProblemId)) links.problems.unshift(card.openProblemId);
  } else if (card.openProblemId !== undefined || card.verificationPlan !== undefined) {
    throw error('invalid-argument','Only a stepping stone has an open problem and a verifier plan.');
  }
  if (links.problems.some(p => !PROBLEM_ID.test(p))) throw error('invalid-argument','Choose problems from the Problem Bank.');
  const issue = research.linkIssue(links);
  if (issue) throw error('invalid-argument', issue);
  // A stepping stone has a pitch (project-pitch.js), every piece written; its abstract is the pieces joined.
  // A pan-project, moonshot or northstar keeps one abstract.
  const pitched = stone && card.projectKind !== 'pan';
  if (pitched) {
    const bad = pitchModel.issue(card.pitch, true);
    if (bad) throw error('invalid-argument', bad);
  } else if (card.pitch !== undefined) throw error('invalid-argument','Only a stepping stone has a pitch.');
  const pitch = pitched ? pitchModel.normalize(card.pitch) : null;
  if (pitch) card.abstractText = pitchModel.text(pitch);
  if (typeof card.title !== 'string' || !card.title.trim() || typeof card.abstractText !== 'string' || !card.abstractText.trim())
    throw error('invalid-argument','Give the project a title and an abstract.');
  if (card.submittedBy?.email !== email || (card.projectId !== undefined && card.projectId !== id))
    throw error('permission-denied','Propose the project under your own account.');
  const proposal = card.proposal;
  if (!proposal || proposal.status !== 'proposed' || 'dueAt' in proposal ||
      (proposal.more !== undefined && typeof proposal.more !== 'boolean') ||
      (proposal.more === false ? 'gpuHours' in proposal :
        !Number.isFinite(proposal.gpuHours) || proposal.gpuHours <= 0 || proposal.gpuHours > 10000000))
    throw error('invalid-argument','Choose the standard compute allowance or specify the extra GPU hours.');
  if (!stone && proposal.more !== false) throw error('invalid-argument','Only a stepping stone asks for more compute.');
  const requested = card.verificationPlan === undefined ? null : verificationPlan(card.verificationPlan, error);
  const fields = {title:card.title.trim(), abstractText:card.abstractText.trim(), keywords:card.keywords || [], slackChannel:card.slackChannel || '', computeEstimate:card.computeEstimate || ''};
  if (pitch) fields.pitch = pitch;
  const setup = Object.fromEntries(SETUP.filter(k => card[k] !== undefined).map(k => [k,card[k]]));
  if (card.projectKind !== undefined && !['normal','pan'].includes(card.projectKind)) throw error('invalid-argument','Choose a normal project or pan-project.');
  const pan = card.projectKind === 'pan';
  if (!pan && card.linkedProjectIds !== undefined) throw error('invalid-argument','Only pan-projects can link projects.');
  if (pan && (!stone || !validatePanLinks)) throw error('invalid-argument','A pan-project uses the normal project proposal workflow.');
  const panLinks = pan ? await validatePanLinks(email,id,card.linkedProjectIds || []) : [];
  if (panLinks.length && !setup.setUpChannel) throw error('invalid-argument','Linked projects need a shared channel.');
  if (pan && setup.setUpChannel && !/^#?pan-[a-z0-9_-]{1,76}$/.test(setup.setUpChannel)) throw error('invalid-argument','Pan-project channels start with pan-.');

  const budget = proposal.more === false ? {more:false} : {more:true,gpuHours:proposal.gpuHours};
  const commitment = commitmentModel.required(input.commitment, error);
  const hash = fingerprint([fields,setup,card.openProblemId || '',budget,requested,links,commitment,...(pan ? [{projectKind:'pan',linkedProjectIds:panLinks}] : [])]);
  const project = db.collection('projects').doc(id), receipt = db.collection('projectProposalReceipts').doc(id);
  const ownCommitment = db.collection('projectWorkspaces/' + id + '/commitments').doc(email);
  const bank = db.collection('problemBank'), releases = db.collection('benchmarks');
  return db.runTransaction(async tx => {
    const [saved,existing] = await Promise.all([tx.get(receipt),tx.get(project)]);
    if (saved.exists && saved.data().by === email && saved.data().hash === hash) return {project_id:id};
    if (saved.exists || existing.exists) throw error('already-exists','This project ID was already used for a different proposal.');

    // What it's part of: projects one level up (northstars and moonshots live in projects/).
    const up = research.parentLevel(links.level);
    const parents = await Promise.all(links.parents.map(pid => tx.get(db.collection('projects').doc(pid))));
    if (parents.some(doc => !doc.exists || research.levelOf(doc.data()) !== up))
      throw error('failed-precondition','Choose ' + (up === 'northstar' ? 'northstars' : 'moonshots') + ' that exist. Refresh the choices.');
    const explored = await Promise.all(links.problems.filter(p => p !== card.openProblemId).map(key => tx.get(bank.doc(key))));
    if (explored.some(doc => !doc.exists || doc.data().archived)) throw error('failed-precondition','A selected problem is no longer active. Refresh the choices.');
    const linkFields = {...(stone ? {} : {level:links.level}), parents:links.parents, problems:links.problems, connection:links.connection};
    if (!stone) {
      const now = Date.now(), base = makeRegisteredCard({email,name:name || email},fields,now);
      delete base.id;
      tx.set(project,{...base,...setup,...linkFields,proposal:{status:'proposed',more:false,at:now,by:email},...via.field()});
      tx.set(ownCommitment, commitment);
      tx.set(receipt,{by:email,hash});
      return {project_id:id};
    }
    const selected = requested?.mode === 'linked' ? await Promise.all(requested.releaseIds.map(release => tx.get(releases.doc(release)))) : [];
    if (selected.some(doc => !doc.exists || !PROBLEM_ID.test(doc.data().problem_id) || !doc.data().title || !Number.isInteger(doc.data().evaluator?.version)))
      throw error('failed-precondition','A selected verifier release is unavailable. Refresh the choices.');
    const problemIds = new Set([card.openProblemId,...selected.map(doc=>doc.data().problem_id)]);
    const problems = await Promise.all([...problemIds].map(key => tx.get(bank.doc(key))));
    if (problems.some(doc => !doc.exists || doc.data().archived)) throw error('failed-precondition','The selected problem or a benchmark source problem is no longer active. Refresh the choices.');
    if (!requested) throw error('invalid-argument','Select a verifier, defer onboarding, or specify that this project builds a benchmark.');
    if (requested.mode === 'open_question' && categories.of(problems[0].data()) !== 'open_question')
      throw error('failed-precondition','The open-question verification option requires an open-question problem. Choose another verification approach or change the selected problem.');
    const plan = requested;
    const confirmed = plan.mode === 'linked' ? {...plan, releases:selected.map(doc => {
      const release = doc.data();
      return {id:doc.id,title:release.title,version:release.evaluator.version,problem_id:release.problem_id};
    })} : plan;
    const now = Date.now(), base = makeRegisteredCard({email,name:name || email},fields,now);
    delete base.id;
    if (pitch) base.pitch = pitch;
    tx.set(project,{...base,...setup,...linkFields,...(pan ? {projectKind:'pan'} : {}),openProblemId:card.openProblemId, verificationPlan:confirmed,
      proposal:{status:'proposed',...budget,at:now,by:email},...via.field()});
    tx.set(ownCommitment, commitment);
    if (pan) tx.set(db.collection('panProjects').doc(id),{kind:'pan',links:panLinks,explicit:[email],sources:{},version:0,busyUntil:0});
    tx.set(receipt,{by:email,hash});
    return {project_id:id};
  });
}
module.exports = {createProposal,verificationPlan};
