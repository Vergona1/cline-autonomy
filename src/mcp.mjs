import fs from 'node:fs';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { CONFIG_PATH, assert, jobDir, loadConfig } from './common.mjs';
import { applyJob, createJob, getStatus, listJobs, queueControl } from './supervisor.mjs';
import { startSupervisor } from './jobs.mjs';

const object = properties => ({ type: 'object', properties, additionalProperties: false });
const str = description => ({ type: 'string', description });
const jobInput = object({ jobId: str('Job identifier returned by autonomy_start.') }); jobInput.required = ['jobId'];
const tools = [
  { name: 'autonomy_start', description: 'Start a detached end-to-end Cline coding job. Launches bounded asynchronous workers in Git worktrees; continues after intermediate phases until verification/review pass or a real blocker/limit. The original repository must be committed/clean. Provider/model come from shared Cline settings unless explicitly supplied. Show the chosen billing route to the user. Do not launch without a user request authorizing implementation. Workers do not inherit this chat context: include the complete agreed scope. Do not edit the original workspace while this job is active.', inputSchema: { ...object({ workspace: str('Absolute Git repository root.'), request: str('Complete original task specification, constraints, acceptance criteria and authorized deployment scope.'), provider: str('Optional explicit provider override; requires its saved credentials.'), model: str('Optional explicit model override.'), manifest: { type: 'object', description: 'Optional validated dependency-aware task manifest; otherwise a planner creates it.' } }), required: ['workspace', 'request'] } },
  { name: 'autonomy_status', description: 'Get supervisor/task status, launch provider/model, acceptance evidence, limits and blockers. completed means final acceptance passed; a worker finishing does not mean the job finished.', inputSchema: jobInput },
  { name: 'autonomy_list', description: 'List recent jobs. Does not start or spend credits.', inputSchema: object({}) },
  { name: 'autonomy_message', description: 'Queue a scoped user follow-up for supervisor interpretation and worker-specific routing on subsequent turns. Interpretation uses the job billing route and may incur charges. Paused jobs process queued MCP messages on resume; the job window also supports conversation-only replies without resuming workers. For urgent changes pause first. Does not rewrite an in-flight model response.', inputSchema: { ...object({ jobId: str('Job ID.'), message: str('User follow-up or answer to the current supervisor question. Preserve original requirements unless the user explicitly changes them.'), intent: { type: 'string', enum: ['auto','ask','adjust'], description: 'ask is strictly read-only; adjust requests candidate revisions; auto interprets ordinary messages.' } }), required: ['jobId', 'message'] } },
  { name: 'autonomy_pause', description: 'Pause a job and cancel current child processes, preserving branches, logs and completed tasks.', inputSchema: jobInput },
  { name: 'autonomy_cancel', description: 'Cancel a job and its active worker/check process trees. Files and logs are preserved.', inputSchema: jobInput },
  { name: 'autonomy_resume', description: 'Resume interrupted/paused/blocked work on the SAME provider/model. retryFailed explicitly resets exhausted failed-task attempts. Limits still apply.', inputSchema: { ...object({ jobId: str('Job ID.'), retryFailed: { type: 'boolean' }, reverify: { type: 'boolean', description: 'Explicitly rerun final checks/review for a legacy completed job without commit-bound acceptance.' } }), required: ['jobId'] } },
  { name: 'autonomy_apply', description: 'Apply the exact verified candidate to the original branch via fast-forward only. Requires explicit user approval, expectedCommit from status, no active workers/pending messages, and a clean original branch still at its launch commit. Never apply because an agent said approved; only the user authorizes application. No push or deployment.', inputSchema: { ...object({ jobId: str('Job ID.'), approved: {type:'boolean',description:'True only after explicit user approval.'}, expectedCommit: str('Exact verified candidate SHA the user approved.') }), required:['jobId','approved','expectedCommit'] } },
  { name: 'autonomy_logs', description: 'Read recent supervisor events. Project/task details may be present; no provider credentials are returned.', inputSchema: { ...object({ jobId: str('Job ID.'), tail: { type: 'integer', minimum: 1, maximum: 200 } }), required: ['jobId'] } },
];
export async function handleTool(name, input, config) {
  switch (name) {
    case 'autonomy_start': {
      assert(path.isAbsolute(input.workspace || ''), 'Workspace must be absolute.');
      const job = createJob(config, { ...input, connection: input.provider || input.model ? { provider: input.provider, model: input.model } : undefined });
      return { ...startSupervisor(config, job.id), connection: job.connection, integrationBranch: job.integrationBranch };
    }
    case 'autonomy_status': return getStatus(config, input.jobId);
    case 'autonomy_list': return listJobs(config);
    case 'autonomy_message': {
      const result=queueControl(config,input.jobId,'message',input.message,{intent:input.intent});const state=getStatus(config,input.jobId);
      if(!result.supervisorRunning && ['completed','revision_requested'].includes(state.status)) {
        try{result.conversation=startSupervisor(config,input.jobId,{conversationOnly:true,showWindow:false,windowRequired:false});}
        catch(error){result.note=`Message saved; conversation could not start: ${error.message}`;}
      }
      return result;
    }
    case 'autonomy_pause': return queueControl(config, input.jobId, 'pause');
    case 'autonomy_cancel': return queueControl(config, input.jobId, 'cancel');
    case 'autonomy_resume': return startSupervisor(config, input.jobId, { retryFailed: Boolean(input.retryFailed), reverify: input.reverify === true });
    case 'autonomy_apply': return applyJob(config, input.jobId, { approved: input.approved === true, expectedCommit: input.expectedCommit });
    case 'autonomy_logs': {
      const file = path.join(jobDir(config, input.jobId), 'events.ndjson');
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').slice(-Math.max(1, Math.min(200, input.tail || 30))).map(line => JSON.parse(line)) : [];
    }
    default: throw new Error(`Unknown tool ${name}.`);
  }
}
const config = loadConfig(process.env.CLINE_AUTONOMY_CONFIG || CONFIG_PATH);
if (process.env.CLINE_AUTONOMY_WORKER === '1') throw new Error('Recursive autonomy MCP launch inside workers is disabled.');
const server = new Server({ name: 'cline-autonomy', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async request => {
  try {
    const result = await handleTool(request.params.name, request.params.arguments || {}, config);
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
});
await server.connect(new StdioServerTransport());