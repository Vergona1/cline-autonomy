import fs from 'node:fs';
import path from 'node:path';

const prompt = fs.readFileSync(process.env.CLINE_AUTONOMY_PROMPT_FILE, 'utf8');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const connection = JSON.parse(process.env.CLINE_AUTONOMY_CONNECTION);
if(prompt.includes('FAKE_NATIVE_CHILD'))console.log(JSON.stringify({type:'hook_event',hookEventName:'agent_start',agentId:'child',parentAgentId:'root'}));
console.log(JSON.stringify({ type: 'run_start', providerId: connection.provider, modelId: connection.model }));
console.log(JSON.stringify({ type: 'say', say: 'api_req_finished', ts: Date.now(), text: JSON.stringify({ cost: 0.01, tokensIn: 10, tokensOut: 10 }) }));
if (prompt.includes('FAKE_SLEEP')) await delay(30000);
if (prompt.includes('## Team sizing assignment')) {
  const file=prompt.match(/Write JSON to ([^\r\n]+):/)[1]; const tasks=JSON.parse(prompt.split('Ready tasks: ')[1].split('\nRemaining')[0]);
  fs.writeFileSync(file,JSON.stringify({workers:prompt.includes('FAKE_TEAM_TEN')?10:Math.min(2,tasks.length),reason:'The ready tasks have independent owned files.'}));
} else if (prompt.includes('FAKE_PUBLIC_QUESTION')) {
  const file = prompt.match(/public update to ([^\r\n]+?): /)[1];
  fs.writeFileSync(file, JSON.stringify({ summary: 'Checking the first feature', question: { text: 'Should I keep the existing behavior?', choices: ['Yes', 'No'], taskId: 'T1' } }));
} else if (prompt.includes('## Supervisor conversation')) {
  const file = prompt.match(/Write JSON to ([^\r\n]+):/)[1];
  const message = prompt.split('User message:\n')[1].split('\nWrite JSON')[0];
  if(message==='FAKE_CANDIDATE_MUTATION'){const candidate=prompt.match(/Candidate workspace: ([^\r\n]+)/)[1];fs.writeFileSync(path.join(candidate,'question-edit.txt'),'not allowed');}
  const result = message.includes('FAKE_STATUS_QUESTION') ? {reply:'The verified candidate passed checks and is waiting for your approval.',directives:[],question:null} : message.includes('FAKE_REVISION') ? {reply:'I’ll simplify the result before you approve.',directives:[{taskId:null,instruction:'FAKE_REVISION simplify the result'}],question:null} : message.includes('FAKE_CHAT_INVALID') ? { reply: 'Invalid target', directives: [{ taskId: 'UNKNOWN', instruction: 'Change it' }] } : message.includes('FAKE_CHAT_QUESTION') ? { reply: 'I need one detail.', directives: [], question: { text: 'Which color should I use?', choices: ['Cyan', 'Violet'], taskId: 'T1' } } : { reply: message === 'Cyan' ? 'Got it. I’ll use cyan.' : 'Got it—gentle motion for the first worker.', directives: [{ taskId: 'T1', instruction: message === 'Cyan' ? 'Use cyan' : 'Use gentle motion' }], question: null };
  fs.writeFileSync(file, JSON.stringify(result));
} else if (prompt.includes('Planning assignment')) {
  const match = prompt.match(/artifact path: ([^\r\n]+)\./);
  if (!match) throw new Error('No plan path.');
  const manifest = {
    requirements: [{ id: 'R1', description: 'Implement first feature' }, { id: 'R2', description: 'Implement second feature' }],
    tasks: ['T1', 'T2'].map((id, index) => ({ id, title: id, instructions: `Implement feature ${index + 1}`, dependsOn: [], requirementIds: [`R${index + 1}`], checks: [],writes:[`${id}.txt`,`.turn-${id}`],resources:[] })),
    checks: [{ id: 'final', command: `node -e "if(!require('fs').existsSync('T1.txt')||!require('fs').existsSync('T2.txt'))process.exit(1)"`, cwd: '.' }],
  };
  fs.writeFileSync(match[1], JSON.stringify(manifest));
} else if (prompt.includes('Independent acceptance review')) {
  const file = prompt.match(/Write JSON to ([^\r\n]+):/)[1];
  const ids = [...new Set([...prompt.matchAll(/"id":"(R\d+)"/g)].map(match => match[1]))];
  fs.writeFileSync(file, JSON.stringify({ status: 'approved', summary: 'Reviewed original requirements and runtime checks.', findings: [], requirements: ids.map(id => ({ id, satisfied: true, evidence: 'Files and checks verified' })) }));
} else if (prompt.includes('Assigned task')) {
  const taskText = prompt.split('## Assigned task\n')[1].split('\nOnly implement')[0];
  const task = JSON.parse(taskText);
  const resultFile = prompt.match(/result as JSON to ([^\r\n]+) using/)[1];
  const marker = path.join(process.cwd(), `.turn-${task.id}`);
  if(prompt.includes('FAKE_SCOPE_HELPER') && task.id==='T1' && !task.scopeProcessed) {
    fs.writeFileSync(resultFile,JSON.stringify({status:'continue',summary:'Need extra scope and a helper',requirements:[],blockers:[],ownershipRequest:{writes:['extra.txt'],resources:[],reason:'Extra feature file'},helperRequest:{title:'Helper',instructions:'Build helper',writes:['helper.txt'],resources:[]}}));
    console.log(JSON.stringify({type:'run_result',finishReason:'completed',usage:{totalCost:.01}})); process.exit(0);
  }
  if(task.parentTaskId) {
    fs.writeFileSync('helper.txt','helper work'); fs.writeFileSync(resultFile,JSON.stringify({status:'complete',summary:'Helper complete',requirements:task.requirementIds.map(id=>({id,satisfied:true,evidence:'helper.txt'})),blockers:[]}));
    console.log(JSON.stringify({type:'run_result',finishReason:'completed',usage:{totalCost:.01}})); process.exit(0);
  }
  const first = !fs.existsSync(marker);
  await delay(250);
  fs.writeFileSync(marker, 'turn');
  fs.writeFileSync(`${task.id}.txt`, `${task.id}: ${first ? 'phase 1' : 'fully complete'}\n${connection.provider}/${connection.model}`);
  if(prompt.includes('FAKE_UNOWNED_WRITE')) fs.writeFileSync('UNOWNED.txt','outside scope');
  if(task.scopeProcessed) fs.writeFileSync('extra.txt','extra owned file');
  const never = prompt.includes('FAKE_NEVER_COMPLETE');
  fs.writeFileSync(resultFile, JSON.stringify({ status: first || never ? 'continue' : 'complete', summary: first ? 'Phase 1 only' : 'Full feature implemented', requirements: task.requirementIds.map(id => ({ id, satisfied: !first && !never, evidence: `${task.id}.txt verified` })), blockers: [] }));
} else if (prompt.includes('Final integration repair')) {
  fs.writeFileSync('repair.txt', prompt.includes('FAKE_REVISION')?'revised result':'repair');
}
console.log(JSON.stringify({ type: 'say', say: 'completion_result', text: 'This agent turn ended; supervisor must evaluate full completion.', partial: false }));
console.log(JSON.stringify({ type: 'run_result', finishReason: 'completed', usage: { totalCost: 0.01, inputTokens: 10, outputTokens: 10 } }));