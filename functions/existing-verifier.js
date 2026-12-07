// Check a submission with the repository owner's sample workflow. Keep each attempt
// separate from evaluator releases, research validation and human approval.
const {randomUUID} = require('node:crypto');
const categories = require('./problem-category');
const workflow = 'verifier-smoke.yml';
const active = ['starting', 'queued', 'running', 'unconfirmed'];

function existingVerifier({db, github, error, org, now = Date.now}) {
  function repoName(value) {
    const match = typeof value === 'string' && /^https:\/\/github\.com\/([\w-]+)\/([\w-][\w.-]{0,99})\/?$/i.exec(value.trim());
    if (!match || match[1].toLowerCase() !== org || /\.git$/i.test(match[2]))
      throw error('invalid-argument', 'Enter the HTTPS URL of a lab GitHub repository.');
    return match[2].toLowerCase();
  }
  async function request(method, path, body) {
    try { return await github(method, path, body); }
    catch (e) {
      if (e.status === 404) throw error('failed-precondition', 'Check the repository, the GitHub App installation and .github/workflows/verifier-smoke.yml on the default branch.');
      if (e.status === 403) throw error('permission-denied', 'The GitHub App needs access to this repository and Actions write permission.');
      throw e;
    }
  }
  return async function check(input, canEdit, linkedGitHub) {
    if (!/^ak-[a-f0-9]{24}$/.test(input.problem_id || '') || !['start','refresh'].includes(input.action))
      throw error('invalid-argument', 'Select a problem and a sample action.');
    const ref = db.collection('problemBank').doc(input.problem_id);
    function authorize(doc) {
      if (!doc.exists) throw error('not-found', 'Problem not found.');
      if (!canEdit(doc)) throw error('permission-denied', 'Only the submitter or a PI/admin can check this verifier.');
      if (doc.data().archived || !categories.needsVerifier(doc.data())) throw error('failed-precondition', 'Choose an active method problem.');
      return doc.data().existing_sample;
    }
    const problem = await ref.get();
    const prior = authorize(problem);
    const base = (repo) => '/repos/' + org + '/' + repo;
    // Only the active attempt may update the pointer. Keep each attempt for audit.
    async function save(item, before) {
      return db.runTransaction(async tx => {
        const current = authorize(await tx.get(ref));
        if ((current?.id || '') !== (before?.id || '') || (current && current.status !== before.status))
          return current;
        tx.set(ref.collection('verifierSamples').doc(item.id), item);
        tx.update(ref, {existing_sample:item});
        return item;
      });
    }

    if (input.action === 'refresh') {
      if (!prior || !active.includes(prior.status)) return prior || null;
      const url = base(prior.repo);
      let id = prior.run_id;
      if (!id) {
        // The dispatch may have succeeded even when its HTTP response was lost.
        const list = await request('GET', url + '/actions/workflows/' + prior.workflow_id +
          '/runs?event=workflow_dispatch&per_page=100');
        const run = list.workflow_runs.find(r => r.display_title === 'BOLD verifier sample ' + prior.id);
        if (!run) {
          if (now() - prior.created_at < 600000) return prior;
          return save({...prior, status:'unconfirmed', detail:'GitHub has not confirmed this run. Check Actions before starting another attempt.'}, prior);
        }
        id = run.id;
      }
      const run = await request('GET', url + '/actions/runs/' + id);
      if (run.workflow_id !== prior.workflow_id || run.event !== 'workflow_dispatch' ||
          run.head_sha !== prior.commit || run.display_title !== 'BOLD verifier sample ' + prior.id)
        return save({...prior, run_id:id, status:'failed', detail:'The run does not match the pinned revision and request.'}, prior);
      let status = run.status === 'in_progress' ? 'running' : 'queued';
      let detail = '';
      if (run.status === 'completed') {
        status = 'failed';
        detail = 'Sample workflow ended with ' + run.conclusion + '.';
        if (run.conclusion === 'success') {
          const jobs = await request('GET', url + '/actions/runs/' + id + '/attempts/' + run.run_attempt + '/jobs?per_page=100');
          const scored = jobs.jobs.some(j => j.name === 'sample' && j.conclusion === 'success' &&
            j.steps?.some(s => s.name === 'Score sample submission' && s.conclusion === 'success'));
          if (scored) { status = 'passed'; detail = 'The repository reported that its known-score submission passed.'; }
          else detail = 'The run completed without a successful sample scoring step.';
        }
      }
      if (prior.run_id === id && prior.status === status && prior.detail === detail) return prior;
      return save({...prior, run_id:id, status, detail}, prior);
    }

    const repo = repoName(input.repository);
    const resume = () => {
      if (input.expected_ref && input.expected_ref !== prior.branch && input.expected_ref !== prior.commit)
        throw error('failed-precondition', 'A different revision is under test. Refresh the problem before starting another attempt.');
      return prior;
    };
    if (prior && active.includes(prior.status) && prior.status !== 'unconfirmed') {
      if (prior.repo === repo) return resume();
      throw error('failed-precondition', 'A sample run is already in progress for this problem.');
    }
    if ((input.previous_id || '') !== (prior?.id || '')) {
      if (prior?.repo === repo) return resume();
      throw error('failed-precondition', 'Refresh the problem before selecting a new verifier.');
    }
    const url = base(repo);
    // A Problem Bank role cannot grant permission to run jobs on a private repository.
    const identity = await linkedGitHub();
    if (!identity?.githubId || !identity.github || identity.status === 'failed')
      throw error('permission-denied', 'Link your GitHub account in your BOLD OS profile to run a sample.');
    const rights = await request('GET', url + '/collaborators/' + encodeURIComponent(identity.github) + '/permission');
    if (String(rights.user?.id) !== String(identity.githubId) || !['admin','write','maintain'].includes(rights.permission))
      throw error('permission-denied', 'This GitHub account needs write access to run the verifier workflow.');
    const metadata = await request('GET', url);
    if (metadata.full_name?.toLowerCase() !== org + '/' + repo || !['private','internal'].includes(metadata.visibility) || metadata.archived)
      throw error('failed-precondition', 'Select an active private or internal repository in the lab organization.');
    const imported = problem.data().existing_copy;
    if (imported?.repo === repo && (imported.status !== 'copied' || imported.destination_id !== metadata.id))
      throw error('failed-precondition', 'The copy is incomplete or its repository identity changed. Check the import first.');
    const branch = metadata.default_branch;
    const [commit, job] = await Promise.all([request('GET', url + '/commits/' + encodeURIComponent(branch)),
      request('GET', url + '/actions/workflows/' + workflow)]);
    if (!/^[a-f0-9]{40}$/.test(commit.sha) || job.path !== '.github/workflows/' + workflow || job.state !== 'active' || !Number.isSafeInteger(job.id))
      throw error('failed-precondition', 'Enable the sample workflow on the default branch.');
    if (input.expected_ref && input.expected_ref !== branch && input.expected_ref !== commit.sha)
      throw error('failed-precondition', 'The supplied revision differs from the current default branch. Review the repository before testing.');
    const item = {id:randomUUID(), repo, branch, commit:commit.sha, workflow_id:job.id, run_id:null,
      ...(imported?.repo === repo ? {source_repository:imported.source,source_commit:imported.commit} : {}),
      created_at:now(), status:'starting', red_team:'awaiting_protocol', detail:''};
    const reserved = await save(item, prior);
    if (reserved?.id !== item.id) return reserved;
    let result;
    try {
      result = await request('POST', url + '/actions/workflows/' + job.id + '/dispatches',
        {ref:branch, inputs:{request_id:item.id}});
    } catch (e) {
      // A known rejection is retryable. An unknown outcome must be reconciled.
      const rejected = ['failed-precondition','permission-denied'].includes(e.code) || (e.status >= 400 && e.status < 500);
      return save({...item,status:rejected ? 'failed' : 'queued',detail:rejected ?
        (e.status === 422 ? 'The workflow must accept a request_id input for workflow_dispatch.' : e.message) :
        'Waiting for GitHub to confirm the request.'}, item);
    }
    return save({...item, status:'queued', run_id:Number.isSafeInteger(result?.workflow_run_id) ? result.workflow_run_id : null}, item);
  };
}
module.exports = {existingVerifier};
