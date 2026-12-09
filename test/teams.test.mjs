import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadConfig, validateManifest, writeJson, readJson } from '../src/common.mjs';
import { git } from '../src/git.mjs';
import { createJob, Supervisor, queueControl, applyJob } from '../src/supervisor.mjs';
import { controlView } from '../src/control-view.mjs';

function fixture(count = 2, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomy-teams-')); const workspace = path.join(root, 'repo'); fs.mkdirSync(workspace);
  git(workspace, ['init']); fs.writeFileSync(path.join(workspace, 'README.md'), 'Team fixture'); git(workspace, ['add', '-A']); git(workspace, ['-c','user.name=Test','-c','user.email=test@localhost','commit','-m','initial']);
  const settings = path.join(root, 'settings'); writeJson(path.join(settings, 'providers.json'), { lastUsedProvider: 'openrouter', providers: { openrouter: { settings: { model: 'test', apiKey: 'test-placeholder' } } } });
  const configFile = path.join(root, 'config.json'); writeJson(configFile, { stateDirectory: path.join(root, 'state'), connection: { settingsDirectory: settings }, window: { enabled: false }, limits: { maxParallel: 10, maxTaskAttempts: 2, maxTurnsPerTask: 6, maxRuntimeMinutes: 2, agentTimeoutSeconds: 10 }, agentExecutable: { command: process.execPath, args: [path.join(ROOT,'test','fake-agent.mjs')] } });
  const config = loadConfig(configFile);
  const manifest = { requirements: Array.from({length:count},(_,i)=>({id:`R${i+1}`,description:'Feature'})), tasks: Array.from({length:count},(_,i)=>({id:`T${i+1}`,title:`Worker ${i+1}`,instructions:'Build feature',dependsOn:[],requirementIds:[`R${i+1}`],checks:[],writes:[`T${i+1}.txt`,`.turn-T${i+1}`],resources:[]})), checks: [{id:'final',command:'node -e "process.exit(0)"',cwd:'.'}], ...extra };
  return { root,workspace,config,manifest,dispose(){fs.rmSync(root,{recursive:true,force:true});} };
}

test('supervisor chooses ten safe workers, retains serial integration, and reports ready for review without application', async () => {
  const f=fixture(10);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'FAKE_TEAM_TEN',manifest:f.manifest});
    const result=await new Supervisor(f.config,job.id).run();
    assert.equal(result.status,'completed',result.errors.join('; ')); assert.equal(result.team.selected,10);
    const events=fs.readFileSync(path.join(f.config.stateDirectory,'jobs',job.id,'events.ndjson'),'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(events.find(e=>e.type==='batch_started').taskIds.length,10);
    assert.equal(controlView(result,[]).status,'ready_for_review'); assert.equal(result.acceptance.commit,result.finalCommit);
    assert.equal(git(f.workspace,['rev-parse','HEAD']).stdout,job.baseCommit);
  } finally { f.dispose(); }
});

test('directory overlap, case-insensitive paths and shared resource ownership serialize workers', async () => {
  const f=fixture();
  try {
    f.manifest.tasks[0].writes=['.']; f.manifest.tasks[0].resources=['dev-database']; f.manifest.tasks[1].resources=['DEV-DATABASE'];
    const job=createJob(f.config,{workspace:f.workspace,request:'Build safely',manifest:f.manifest});
    const supervisor=new Supervisor(f.config,job.id);
    const batch=await supervisor.chooseBatch(supervisor.state.tasks);
    assert.equal(batch.length,1); assert.match(supervisor.state.tasks[1].waitingFor,/Worker 1|T1|ownership/i);
    const { scopesOverlap }=await import('../src/scheduling.mjs');
    assert.equal(scopesOverlap(['Src/'],['src/shared.js']),true);
    assert.equal(scopesOverlap(['src/a.js'],['src/b.js']),false);
    assert.throws(()=>validateManifest({...f.manifest,tasks:[{...f.manifest.tasks[0],writes:['../escape']},f.manifest.tasks[1]]}),/path|scope/i);
  } finally { f.dispose(); }
});

test('out-of-scope committed and uncommitted writes cannot enter integration', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'FAKE_UNOWNED_WRITE',manifest:f.manifest});
    const result=await new Supervisor(f.config,job.id).run();
    assert.equal(result.status,'blocked'); assert.match(result.errors.join('; '),/Incomplete tasks/);
    assert.match(result.tasks[0].feedback,/outside.*ownership|undeclared/i);
    assert.equal(fs.existsSync(path.join(result.integrationDirectory,'UNOWNED.txt')),false);
    assert.equal(fs.existsSync(path.join(result.tasks[0].workerDirectory,'UNOWNED.txt')),true);
  } finally { f.dispose(); }
});

test('scope expansion and delegated helpers use scheduler slots and dependency handoffs', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'FAKE_SCOPE_HELPER',manifest:f.manifest});
    const result=await new Supervisor(f.config,job.id).run();
    assert.equal(result.status,'completed',result.errors.join('; '));
    assert.ok(result.tasks[0].writes.includes('extra.txt'));
    const helper=result.tasks.find(t=>t.parentTaskId==='T1'); assert.ok(helper); assert.equal(helper.status,'completed');
    assert.ok(result.tasks[0].dependsOn.includes(helper.id)); assert.ok(fs.existsSync(path.join(result.integrationDirectory,'extra.txt')));
    assert.ok(result.tasks[0].worktreeHistory.length>1,'Parent must resume from the integrated helper version');
  } finally { f.dispose(); }
});

test('ready candidate stays available for questions, revisions invalidate acceptance, and exact approval is required', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'Build feature',manifest:f.manifest});
    const done=await new Supervisor(f.config,job.id).run();
    assert.throws(()=>applyJob(f.config,job.id),/approval|confirm/i);
    queueControl(f.config,job.id,'message','FAKE_STATUS_QUESTION');
    let supervisor=new Supervisor(f.config,job.id); supervisor.state.conversationOnly=true; await supervisor.run();
    assert.equal(supervisor.state.status,'completed'); assert.equal(supervisor.state.finalCommit,done.finalCommit);
    assert.equal(supervisor.state.acceptance.commit,done.finalCommit); assert.ok(supervisor.state.chat.some(m=>/verified candidate/i.test(m.text)));
    queueControl(f.config,job.id,'message','FAKE_REVISION'); supervisor=new Supervisor(f.config,job.id); supervisor.state.conversationOnly=true; await supervisor.run();
    assert.equal(supervisor.state.status,'revision_requested'); assert.equal(supervisor.state.acceptance,null);
    assert.throws(()=>applyJob(f.config,job.id,{approved:true,expectedCommit:done.finalCommit}),/fully verified/);
    const worker=new Supervisor(f.config,job.id); worker.state.conversationOnly=false; const revised=await worker.run(); assert.equal(revised.status,'completed',revised.errors.join('; ')); assert.notEqual(revised.finalCommit,done.finalCommit);
    assert.throws(()=>applyJob(f.config,job.id,{approved:true,expectedCommit:done.finalCommit}),/candidate|changed/i);
    const applied=applyJob(f.config,job.id,{approved:true,expectedCommit:revised.finalCommit}); assert.equal(applied.applied,true);
    assert.equal(readJson(path.join(f.config.stateDirectory,'jobs',job.id,'state.json')).status,'applied');
  } finally { f.dispose(); }
});

test('applying refuses a moved candidate, a different original branch, pending chat and active processes', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'Build feature',manifest:f.manifest}); const result=await new Supervisor(f.config,job.id).run();
    const file=path.join(f.config.stateDirectory,'jobs',job.id,'state.json');
    const options={approved:true,expectedCommit:result.finalCommit};
    const state=readJson(file); state.process.childPids={worker:process.pid}; writeJson(file,state); assert.throws(()=>applyJob(f.config,job.id,options),/running|active/i);
    state.process.childPids={}; writeJson(file,state); git(f.workspace,['switch','-c','different']); assert.throws(()=>applyJob(f.config,job.id,options),/branch/i); git(f.workspace,['switch',state.originalBranch]);
    queueControl(f.config,job.id,'message','FAKE_STATUS_QUESTION'); assert.throws(()=>applyJob(f.config,job.id,options),/message|control|pending/i);
    fs.rmSync(path.join(f.config.stateDirectory,'jobs',job.id,'controls'),{recursive:true});
    fs.writeFileSync(path.join(result.integrationDirectory,'changed.txt'),'not approved'); git(result.integrationDirectory,['add','-A']); git(result.integrationDirectory,['-c','user.name=Test','-c','user.email=test@localhost','commit','-m','changed']);
    assert.throws(()=>applyJob(f.config,job.id,options),/candidate|changed/i);
  } finally { f.dispose(); }
});

test('read-only questions never route edits even if the model proposes instructions', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'Build feature',manifest:f.manifest}); const done=await new Supervisor(f.config,job.id).run();
    queueControl(f.config,job.id,'message','FAKE_REVISION',{intent:'ask'});
    const supervisor=new Supervisor(f.config,job.id); supervisor.state.conversationOnly=true; await supervisor.run();
    assert.equal(supervisor.state.status,'completed'); assert.equal(supervisor.state.finalCommit,done.finalCommit);
    assert.equal(supervisor.state.directives.length,0); assert.equal(supervisor.state.messages[0].status,'delivered');
  } finally {f.dispose();}
});

test('unexpected same-file integration conflict retries from a fresh base without losing predecessor edits', async () => {
  const f=fixture(2);
  try {
    f.manifest.tasks.forEach(t=>t.writes.push('shared.txt'));
    const job=createJob(f.config,{workspace:f.workspace,request:'Build shared feature',manifest:f.manifest});
    const supervisor=new Supervisor(f.config,job.id); const {addWorktree,integrateTask}=await import('../src/git.mjs'); addWorktree(f.workspace,job.integrationDirectory,job.integrationBranch,job.baseCommit);
    const first=supervisor.state.tasks[0],second=supervisor.state.tasks[1];
    await Promise.all([supervisor.executeTask(first),supervisor.executeTask(second)]);
    fs.writeFileSync(path.join(first.workerDirectory,'shared.txt'),'predecessor'); fs.writeFileSync(path.join(second.workerDirectory,'shared.txt'),'stale');
    integrateTask(job.integrationDirectory,first.workerDirectory,first.baseCommit,first.id);
    assert.throws(()=>integrateTask(job.integrationDirectory,second.workerDirectory,second.baseCommit,second.id),/conflict/);
    const original=second.workerDirectory; second.status='failed';second.freshBaseRequired=true; await supervisor.executeTask(second);
    assert.notEqual(second.workerDirectory,original); assert.equal(fs.readFileSync(path.join(second.workerDirectory,'shared.txt'),'utf8'),'predecessor');
    assert.ok(second.feedback.includes(original)); assert.equal(fs.readFileSync(path.join(original,'shared.txt'),'utf8'),'stale');
  } finally {f.dispose();}
});

test('write validation includes intermediate commits even if an undeclared file is later removed', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'Build',manifest:f.manifest});const supervisor=new Supervisor(f.config,job.id);
    const {addWorktree,commitChanges}=await import('../src/git.mjs');addWorktree(f.workspace,job.integrationDirectory,job.integrationBranch,job.baseCommit);await supervisor.executeTask(supervisor.state.tasks[0]);
    const task=supervisor.state.tasks[0];fs.writeFileSync(path.join(task.workerDirectory,'secret-change.txt'),'unowned');commitChanges(task.workerDirectory,'unowned intermediate');fs.unlinkSync(path.join(task.workerDirectory,'secret-change.txt'));commitChanges(task.workerDirectory,'removed');
    assert.throws(()=>supervisor.validateWrites(task),/outside.*ownership/i);
  }finally{f.dispose();}
});

test('read-only conversation receives candidate evidence and invalidates a candidate if the agent edits it', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'Build',manifest:f.manifest});const done=await new Supervisor(f.config,job.id).run();
    queueControl(f.config,job.id,'message','FAKE_CANDIDATE_MUTATION',{intent:'ask'});const supervisor=new Supervisor(f.config,job.id);supervisor.state.conversationOnly=true;await supervisor.run();
    assert.equal(supervisor.state.acceptance,null);assert.equal(supervisor.state.status,'revision_requested');assert.equal(supervisor.state.messages[0].status,'failed');
    const conversation=supervisor.state.runs.find(r=>r.label.startsWith('conversation-'));const instructions=fs.readFileSync(path.join(f.config.stateDirectory,'jobs',job.id,'runs',conversation.id,'instructions.md'),'utf8');
    assert.ok(instructions.includes(done.finalCommit));assert.ok(instructions.includes('Verification evidence:'));
  }finally{f.dispose();}
});

test('all model sessions reject observable unscheduled nested agents', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'Build',manifest:f.manifest});const supervisor=new Supervisor(f.config,job.id);
    await assert.rejects(supervisor.agent('planner-native-test',f.workspace,'FAKE_NATIVE_CHILD'),/nested|scheduler/i);
  }finally{f.dispose();}
});

test('chat control locks cannot race an application and ambiguous Windows write paths are refused', async () => {
  const f=fixture(1);
  try {
    const {acquireLock}=await import('../src/common.mjs');const job=createJob(f.config,{workspace:f.workspace,request:'Build',manifest:f.manifest});const release=acquireLock(path.join(f.config.stateDirectory,'jobs',job.id,'control.lock'));
    try{assert.throws(()=>queueControl(f.config,job.id,'message','Hello'),/running process|lock/i);}finally{release();}
    const {normalizeScope}=await import('../src/scheduling.mjs');
    for(const scope of ['src/.GIT/config','src/file.','src/file ','C:/outside','src//file','../file'])assert.throws(()=>normalizeScope(scope),/path|scope/i);
  }finally{f.dispose();}
});

test('approval requires passed checks/review evidence and same-file predecessor changes survive the combined candidate', async () => {
  const f=fixture(2);
  try {
    f.manifest.tasks.forEach(t=>t.writes.push('shared.txt'));
    const job=createJob(f.config,{workspace:f.workspace,request:'Build safely',manifest:f.manifest});const result=await new Supervisor(f.config,job.id).run();
    const events=fs.readFileSync(path.join(f.config.stateDirectory,'jobs',job.id,'events.ndjson'),'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(events.filter(e=>e.type==='batch_started').every(e=>e.taskIds.length===1));
    assert.equal(result.tasks[1].baseCommit,result.tasks[0].integratedCommit);
    const file=path.join(f.config.stateDirectory,'jobs',job.id,'state.json');const state=readJson(file);state.verification[0].passed=false;writeJson(file,state);
    assert.throws(()=>applyJob(f.config,job.id,{approved:true,expectedCommit:result.finalCommit}),/checks|evidence|verification/i);
  }finally{f.dispose();}
});

test('staffing is clamped to the configured ceiling and a legacy candidate requires fresh acceptance', async () => {
  const f=fixture(4);
  try {
    f.config.limits.maxParallel=3;f.manifest.staffing={workers:10,reason:'Independent team'};const job=createJob(f.config,{workspace:f.workspace,request:'Build',manifest:f.manifest});const supervisor=new Supervisor(f.config,job.id);
    assert.equal((await supervisor.chooseBatch(supervisor.state.tasks)).length,3);assert.equal(supervisor.state.team.ceiling,3);
    const file=path.join(f.config.stateDirectory,'jobs',job.id,'state.json');let state=readJson(file);state.status='completed';state.acceptance=null;delete state.originalBranch;writeJson(file,state);
    const view=controlView(state,[]);assert.equal(view.needsVerification,true);
    const {startSupervisor}=await import('../src/jobs.mjs');assert.throws(()=>startSupervisor(f.config,job.id),/legacy.*verification|reverify/i);
  }finally{f.dispose();}
});

test('legacy acceptance can be explicitly reverified without rerunning workers', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'Build',manifest:f.manifest});const done=await new Supervisor(f.config,job.id).run();const file=path.join(f.config.stateDirectory,'jobs',job.id,'state.json');let state=readJson(file);delete state.originalBranch;delete state.acceptance;writeJson(file,state);
    const {startSupervisor}=await import('../src/jobs.mjs');startSupervisor(f.config,job.id,{reverify:true,showWindow:false});
    const {sleep}=await import('../src/common.mjs');const deadline=Date.now()+15000;do{await sleep(100);state=readJson(file);}while(state.process.supervisorPid && Date.now()<deadline);
    assert.equal(state.status,'completed',state.errors.join('; '));assert.ok(state.acceptance);assert.equal(state.finalCommit,done.finalCommit);assert.equal(state.tasks[0].turns,done.tasks[0].turns);assert.ok(state.originalBranch);
    assert.equal(applyJob(f.config,job.id,{approved:true,expectedCommit:state.finalCommit}).applied,true);
  }finally{f.dispose();}
});

test('planner staffing is reused only for the same readiness set, not a changed backlog', async () => {
  const f=fixture(3);
  try {
    f.manifest.staffing={workers:1,reason:'Initial sequential team'};const job=createJob(f.config,{workspace:f.workspace,request:'Build',manifest:f.manifest});const supervisor=new Supervisor(f.config,job.id);
    assert.equal((await supervisor.chooseBatch(supervisor.state.tasks)).length,1);assert.equal(supervisor.state.runs.length,0);
    assert.equal((await supervisor.chooseBatch(supervisor.state.tasks)).length,1);assert.equal(supervisor.state.runs.length,0);
    const next=await supervisor.chooseBatch(supervisor.state.tasks.slice(1));assert.equal(next.length,2);assert.equal(supervisor.state.runs.length,1);
  }finally{f.dispose();}
});

test('CLI questions against a completed candidate use conversation only without reopening worker execution', async () => {
  const f=fixture(1);
  try {
    const job=createJob(f.config,{workspace:f.workspace,request:'Build',manifest:f.manifest});const done=await new Supervisor(f.config,job.id).run();const {spawnSync}=await import('node:child_process');
    const command=spawnSync(process.execPath,[path.join(ROOT,'src','cli.mjs'),'message','--config',f.config.configFile,'--job',job.id,'--intent','ask','--text','FAKE_STATUS_QUESTION'],{encoding:'utf8'});assert.equal(command.status,0,command.stderr);
    const file=path.join(f.config.stateDirectory,'jobs',job.id,'state.json');const {sleep}=await import('../src/common.mjs');const deadline=Date.now()+15000;let state;do{await sleep(100);state=readJson(file);}while((state.process.supervisorPid || !state.messages.length) && Date.now()<deadline);
    assert.equal(state.status,'completed');assert.equal(state.tasks[0].turns,done.tasks[0].turns);assert.equal(state.messages[0].status,'delivered');assert.equal(state.acceptance.commit,done.finalCommit);
  }finally{f.dispose();}
});