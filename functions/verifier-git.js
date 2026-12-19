// Transfer Git objects without a checkout. An upstream file or hook never executes.
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {mkdtemp, rm, readdir, stat} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const exec = promisify(execFile);
const MAX_PACK = 384 * 1024 * 1024;

async function transfer({source, sourceToken, destination, destinationToken, commit}) {
  if (![source,destination].every(v=>/^https:\/\/github\.com\/[\w-]+\/[\w.-]+\.git$/.test(v)) ||
      !/^[a-f0-9]{40}$/.test(commit)) throw Error('Invalid Git transfer endpoints.');
  const dir = await mkdtemp(join(tmpdir(), 'verifier-copy-'));
  async function git(args, remote, token) {
    const env = {PATH:process.env.PATH, HOME:dir, LC_ALL:'C', GIT_CONFIG_NOSYSTEM:'1',
      GIT_CONFIG_GLOBAL:'/dev/null', GIT_TERMINAL_PROMPT:'0', GIT_ALLOW_PROTOCOL:'https'};
    if (token) {
      env.GIT_CONFIG_COUNT='1';
      env.GIT_CONFIG_KEY_0='http.' + remote + '.extraHeader';
      env.GIT_CONFIG_VALUE_0='Authorization: Basic ' + Buffer.from('x-access-token:'+token).toString('base64');
    }
    return (await exec('git',['-c','core.hooksPath=/dev/null','-c','http.followRedirects=false',
      '-c','fetch.recurseSubmodules=false','-c','fetch.unpackLimit=1','-c','pack.threads=1',...args],
      {env,cwd:dir,timeout:240000,killSignal:'SIGKILL',maxBuffer:1024*1024,signal:controller.signal})).stdout.trim();
  }
  const controller = new AbortController();
  // Compressed sizes reported by hosts can be stale. Also bound the fetched pack.
  async function packSize() {
    const folder=join(dir,'objects','pack');
    const files=await readdir(folder);
    const sizes=await Promise.all(files.map(name=>stat(join(folder,name)).then(x=>x.size,()=>0)));
    return sizes.reduce((a,b)=>a+b,0);
  }
  const timer = setInterval(async()=>{
    try {
      if (await packSize()>MAX_PACK) controller.abort();
    } catch { /* No pack directory yet. */ }
  },1000);
  try {
    await git(['init','--bare','--template=','.']);
    await git(['fetch','--no-tags','--no-auto-gc',source,commit],source,sourceToken);
    if (await packSize()>MAX_PACK) throw Error('Copy exceeds the transfer limit');
    if (await git(['rev-parse','FETCH_HEAD'])!==commit) throw Error('Revision changed');
    // The empty lease permits only creation. Concurrent writes cannot be overwritten.
    await git(['push','--force-with-lease=refs/heads/main:',destination,commit+':refs/heads/main'],destination,destinationToken);
  } catch {
    // Child process errors can include stderr and remote messages.
    throw Error('Git could not transfer this revision. Check repository access, Contents and Workflows write permissions, repository rules and the copy size limit.');
  } finally {
    clearInterval(timer);
    await rm(dir,{recursive:true,force:true});
  }
}
module.exports={transfer,MAX_PACK};
