import fs from 'node:fs';
import path from 'node:path';
import { alive } from './common.mjs';

export function redact(value) {
  return String(value ?? '').slice(0, 12000)
    .replace(/(bearer\s+)[\w.+/=-]+/gi, '$1[redacted]')
    .replace(/((?:api[_-]?key|access[_-]?token|password|secret|authorization)["']?\s*[=:]\s*)["']?[^\s,"'\n}]+["']?/gi, '$1[redacted]')
    .replace(/\b(?:sk-|ghp_|github_pat_)[\w-]{8,}/g, '[redacted]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/g, '$1[redacted]@');
}
const text = value => redact(value).slice(0, 1000);
const costOf = runs => runs.some(r => r.usage?.costObserved) ? runs.reduce((n, r) => n + (r.usage?.reportedCostUsd || 0), 0) : null;

export function tailEvents(directory, limit = 100) {
  const file = path.join(directory, 'events.ndjson');
  if (!fs.existsSync(file)) return [];
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size; const length = Math.min(size, 256 * 1024); const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    const lines = buffer.toString('utf8').trim().split('\n'); if (size > length) lines.shift();
    return lines.slice(-limit).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  } finally { fs.closeSync(fd); }
}

export function controlView(job, events) {
  const running = alive(job.process?.supervisorPid);
  const status = job.status === 'completed' ? 'ready_for_review' : ['running', 'queued'].includes(job.status) && !running ? 'interrupted' : job.status;
  const runs = (job.runs || []).map(r => ({ id: r.id, label: text(r.label), taskId: r.taskId, role: r.role, status: r.status === 'running' && !running ? 'interrupted' : r.status, startedAt: r.startedAt, endedAt: r.endedAt, cost: r.usage?.costObserved ? r.usage.reportedCostUsd : null, inputTokens: r.usage?.inputTokens || 0, outputTokens: r.usage?.outputTokens || 0, call: Number.isInteger(r.activity?.call) ? r.activity.call : null, summary: r.summaryCall == null || r.summaryCall === r.activity?.call ? text(r.summary || '') : '', action: r.status === 'finished' ? 'Model session finished; supervisor evaluates the result' : r.status === 'failed' ? 'Model session failed; work and logs preserved' : text(r.activity?.action || 'No recent activity reported'), activityState: r.status === 'finished' ? 'finished' : r.activity?.state || 'waiting', lastUpdate: r.endedAt || r.activity?.at || r.startedAt, agents: (r.agents || []).map(a => ({ id: text(a.agentId), parent: text(a.parentAgentId), action: text(a.action), state: a.state, at: a.at, cost: null })) }));
  const workers = (job.tasks || []).map(t => {
    const own = (job.runs || []).filter(r => r.taskId === t.id);
    const active = runs.filter(r => r.taskId === t.id).at(-1);
    const dependencies = t.dependsOn.filter(id => job.tasks.find(x => x.id === id)?.status !== 'completed');
    const checking = Object.keys(job.process?.childPids || {}).some(label => label.startsWith(`check-${t.id}-`));
    return { id: t.id, title: text(t.title), parentTaskId: t.parentTaskId || null, waitingFor: text(t.waitingFor || ''), writes: (t.writes || ['.']).map(text), resources: (t.resources || []).map(text), call: active?.call, summary: checking ? 'Checking the work before it moves on' : t.status === 'completed' ? 'Checked and brought into the combined version' : active?.status === 'running' ? active.summary || active.action : text(t.result?.summary || ''), status: t.status === 'running' && !running ? 'interrupted' : t.status, activityState: checking ? 'tool' : active?.activityState, attempts: t.attempts || 0, turns: t.turns || 0, retryAt: t.retryAt, dependencies, requirementIds: t.requirementIds || [], action: checking ? 'Running verification checks' : t.status === 'completed' ? 'Verified and integrated' : t.retryAt ? 'Retry scheduled; preserved worktree' : dependencies.length ? `Waiting for ${dependencies.join(', ')}` : active?.status === 'running' ? active.action : text(t.result?.summary || t.feedback || 'Waiting for a worker slot'), next: ['completed','applied'].includes(job.status) ? 'No further execution; final acceptance passed' : t.status === 'completed' ? 'Final combined acceptance' : dependencies.length ? 'Start when dependencies are verified' : t.status === 'ready_to_integrate' ? 'Integrate preserved worker output' : 'Continue mapped requirements, then verify', cost: costOf(own), costPartial: own.some(r => !r.usage?.costObserved), lastUpdate: active?.lastUpdate || t.endedAt || t.startedAt, evidence: (t.evidence || t.result?.requirements || []).map(e => ({ id: text(e.id), satisfied: e.satisfied === true, evidence: text(e.evidence) })), checks: (t.checkResults || []).map(c => ({ id: text(c.id), passed: c.passed, endedAt: c.endedAt })), runs: runs.filter(r => r.taskId === t.id) };
  });
  const supervisorRuns = (job.runs || []).filter(r => r.role === 'supervisor');
  const supervisorSessions = runs.filter(r => r.role === 'supervisor');
  const active = supervisorSessions.filter(r => r.status === 'running').at(-1) || supervisorSessions.at(-1);
  const last = events.at(-1);
  const action = !running ? (['ready_for_review','applied'].includes(status) ? 'Final acceptance passed. Candidate branch retained.' : text(job.errors?.at(-1) || `Execution ${status}. Work is preserved.`)) : job.agentRetry ? `Retrying ${text(job.agentRetry.label)} in ${Math.max(0, Math.ceil((Date.parse(job.agentRetry.retryAt) - Date.now()) / 1000))}s` : active?.status === 'running' ? active.action : job.phase === 'implementation' ? 'Coordinating workers and integrating verified output' : `Running ${job.phase}`;
  const chatting = runs.some(r => r.label.startsWith('conversation-') && r.status === 'running');
  const reviewing = active?.status === 'running' && active.label.startsWith('reviewer-');
  const repairing = active?.status === 'running' && active.label.startsWith('integration-fix-');
  const executing = running && ['running', 'queued'].includes(status);
  const humanState = chatting ? 'Listening' : job.question ? 'Needs your input' : status === 'ready_for_review' ? 'Your review' : status === 'applied' ? 'Applied' : !executing ? ({ revision_requested:'Revisions queued',cancelled: 'Stopped', blocked: 'Needs a hand', interrupted: 'Interrupted', paused: 'Paused' }[status] || 'Waiting') : reviewing ? 'Reviewing' : repairing ? 'Fixing' : active?.label?.startsWith('staffing-') ? 'Choosing the team' : job.phase === 'planning' ? 'Planning' : job.phase === 'verification' ? 'Checking' : 'Coordinating';
  const summary = chatting ? 'I’m figuring out how to pass that along.' : job.question ? 'I need one detail before we continue.' : status === 'ready_for_review' ? 'All checked. Ask me anything before you approve.' : status === 'applied' ? 'Your approved changes are on the original branch.' : status === 'revision_requested' ? 'Your revisions are queued. Resume when you’re ready.' : !executing ? status === 'paused' ? 'Taking a breather. Your work is safe.' : status === 'cancelled' ? 'Stopped. The work is saved.' : 'I need a hand before continuing.' : active?.status === 'running' && active.summary ? active.summary : reviewing ? 'Taking a fresh look at the whole result.' : repairing ? 'Fixing what the final checks found.' : job.phase === 'planning' ? 'Breaking the request into a clear plan.' : job.phase === 'verification' ? 'Checking that everything works together.' : 'Keeping the workers moving and checking their work.';
  return {
    needsVerification: job.status === 'completed' && !job.acceptance,
    team: job.team ? { selected: job.team.selected, ceiling: job.team.ceiling, reason: text(job.team.reason), active: (job.tasks || []).filter(t=>t.status==='running').length } : null,
    acceptance: job.acceptance ? { commit: job.acceptance.commit, verifiedAt: job.acceptance.verifiedAt, appliedAt: job.appliedAt || null } : null,
    canApply: status === 'ready_for_review' && Boolean(job.acceptance) && !running && !Object.values(job.process?.childPids || {}).some(alive) && !job.question && !job.pendingQuestions?.length && !(job.messages || []).some(m=>['received','interpreting','failed'].includes(m.status)) && !(job.directives || []).some(d=>!d.applied),
    chat: (job.chat || []).slice(-500).map(m => ({ id: text(m.id), role: m.role === 'user' ? 'user' : 'supervisor', text: redact(m.text), at: m.at, kind: m.kind, status: m.status, questionId: text(m.questionId) })),
    question: job.question ? { id: text(job.question.id), text: text(job.question.text), choices: (job.question.choices || []).map(text), taskId: text(job.question.taskId), at: job.question.at } : null,
    id: job.id, title: path.basename(job.workspace || 'Job'), workspace: text(job.workspace), status, phase: job.phase, createdAt: job.createdAt, updatedAt: job.updatedAt, runtimeMs: job.runtimeMs || 0, connection: { provider: text(job.connection?.provider), model: text(job.connection?.model) }, limits: job.limits,
    progress: { verified: workers.filter(t => t.status === 'completed').length, total: workers.length, accepted: ['ready_for_review','applied'].includes(status), requirements: (job.manifest?.requirements || []).map(r => ({ id: r.id, description: text(r.description), verified: workers.some(t => t.status === 'completed' && t.evidence.some(e => e.id === r.id && e.satisfied)) })) },
    supervisor: { action, summary: text(summary), state: humanState, active: executing || chatting, call: active?.call, next: !running ? ['ready_for_review','applied'].includes(status) ? 'Review evidence; apply separately only when authorized' : 'Resolve blocker and resume this same job' : job.phase === 'planning' ? 'Validate full backlog and ownership, then size the team' : job.phase === 'implementation' ? 'Integrate workers, run combined checks and independent review' : 'Evaluate final acceptance; repair within limits if needed', cost: costOf(supervisorRuns), runs: runs.filter(r => r.role === 'supervisor'), lastUpdate: active?.lastUpdate || last?.ts },
    cost: { total: job.costObserved ? job.reportedCostUsd : null, supervisor: costOf(supervisorRuns), workers: costOf((job.runs || []).filter(r => r.role === 'worker')), partial: (job.runs || []).some(r => !r.usage?.costObserved), unallocated: job.costObserved ? Math.max(0, job.reportedCostUsd - (job.runs || []).reduce((n, r) => n + (r.usage?.reportedCostUsd || 0), 0)) : null },
    workers, runs, errors: (job.errors || []).slice(-10).map(text), verification: (job.verification || []).map(c => ({ id: text(c.id), passed: c.passed, endedAt: c.endedAt, output: text(c.output) })), review: job.review ? { status: job.review.status, summary: text(job.review.summary), findings: (job.review.findings || []).map(text) } : null,
    branch: text(job.integrationBranch), finalCommit: job.finalCommit, notices: (job.notices || []).map(text), events: events.map(e => ({ at: e.ts, type: e.type, task: text(e.taskId || e.label), summary: text(e.message || (e.checkId ? `${e.checkId}${e.passed == null ? '' : e.passed ? ': passed' : ': failed'}` : e.type.replaceAll('_', ' '))) })),
  };
}