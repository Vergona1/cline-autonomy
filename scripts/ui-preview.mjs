// Isolated, inference-free browser fixture. Never opens or modifies a real job.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, writeJson } from '../src/common.mjs';
import { createControlServer } from '../src/control-server.mjs';
import { git, fingerprint } from '../src/git.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomy-neon-preview-'));
const config = { stateDirectory: root, configFile: path.join(root, 'config.json'), window: { closePauses: false } };
const at = new Date().toISOString();
const review=process.argv.includes('--review');let candidate={};
if(review){
  const workspace=path.join(root,'original');const integrationDirectory=path.join(root,'candidate');fs.mkdirSync(workspace);git(workspace,['init']);fs.writeFileSync(path.join(workspace,'README.md'),'Preview');git(workspace,['add','-A']);git(workspace,['-c','user.name=Preview','-c','user.email=preview@localhost','commit','-m','initial']);
  const baseCommit=git(workspace,['rev-parse','HEAD']).stdout;git(workspace,['worktree','add','-b','preview-candidate',integrationDirectory,baseCommit]);fs.writeFileSync(path.join(integrationDirectory,'feature.txt'),'Ready for review');git(integrationDirectory,['add','-A']);git(integrationDirectory,['-c','user.name=Preview','-c','user.email=preview@localhost','commit','-m','candidate']);const finalCommit=git(integrationDirectory,['rev-parse','HEAD']).stdout;
  candidate={workspace,integrationDirectory,baseCommit,finalCommit,integrationBranch:'preview-candidate',status:'completed',phase:'verification',acceptance:{commit:finalCommit,fingerprint:fingerprint(integrationDirectory),verifiedAt:at},team:{selected:3,ceiling:10,reason:'Three independent pieces of work.'},process:{supervisorPid:null,childPids:{}},chat:[{id:'ready',role:'supervisor',text:'Everything passed checks and review. Ask me anything before you approve the changes.',at}]};
}
writeJson(path.join(root, 'jobs', 'preview', 'state.json'), {
  id: 'preview', workspace: 'C:\\Development\\Neon workspace', status: 'running', phase: 'implementation', connection: { provider: 'test fixture', model: 'no inference' }, process: { supervisorPid: process.pid, childPids: {} }, limits: {}, runtimeMs: 180000,
  tasks: [1, 2, 3, 4, 5].map(n => ({ id: `T${n}`, title: ['Conversation & routing', 'Window & animations', 'Regression tests', 'Verification', 'Documentation'][n - 1], status: n < 3 ? 'running' : 'pending', dependsOn: [], evidence: [], turns: 2 })),
  runs: [1, 2].map(n => ({ id: `run-${n}`, label: `T${n}-turn-2`, taskId: `T${n}`, role: 'worker', status: 'running', startedAt: at, summary: n === 1 ? 'Routing your answer to the right worker.' : 'Keeping the chat and controls in view.', activity: { state: 'tool', action: 'Making the changes', call: 7, at }, usage: { reportedCostUsd: .18, costObserved: true } })),
  chat: [{ id: '1', role: 'supervisor', text: 'I’ve split this into two independent pieces. Both workers are on it.', at }, { id: '2', role: 'user', text: 'Keep the animations subtle. Nothing flashy.', status: 'delivered', at }, { id: '3', role: 'supervisor', text: 'Got it—gentle motion, no flashing. I’ve passed that to the window worker.', at }, { id: '4', role: 'supervisor', text: 'The conversation flow is coming together. I’m checking the worker handoffs next.', at }],
  verification: [], errors: [], reportedCostUsd: .36, costObserved: true,
  ...candidate,
});
if(review){const file=path.join(root,'jobs','preview','state.json');const state=JSON.parse(fs.readFileSync(file,'utf8'));state.tasks=state.tasks.map(t=>({...t,status:'completed'}));state.runs=state.runs.map(r=>({...r,status:'finished',endedAt:at}));writeJson(file,state);}
const host = await createControlServer(config, 'preview');
writeJson(path.join(ROOT, '.autonomy', 'validation', 'neon-preview.json'), { url: host.url, token: host.token, root, pid: process.pid });
console.log(`Isolated UI fixture listening on ${host.url}`);
const close = async () => { await host.close(); fs.rmSync(root, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', close); process.on('SIGTERM', close);