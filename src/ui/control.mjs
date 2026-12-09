const $ = id => document.getElementById(id);
const token = location.hash.slice(1) || sessionStorage.getItem('autonomy-capability');
if (token) sessionStorage.setItem('autonomy-capability', token);
history.replaceState(null, '', '/');
const client = crypto.randomUUID();
let job, selected = 'supervisor', tab = 'activity', pending = false, lastError = '', polling = false;
let sending = false, workerPage = 0, historyPage = 0, workerSignature = '', chatSignature = '', questionSignature = '';
let retryMessageId = null, noticeUntil = 0;
const localMessages = new Map();
const money = value => value == null ? 'Not reported' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value);
const duration = ms => { const minutes = Math.floor(ms / 60000); return `${Math.floor(minutes / 60)}h ${minutes % 60}m`; };
const stamp = at => at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'No update';
const label = status => ({ cancelled: 'Stopped', ready_to_integrate: 'Ready to integrate', tool: 'Running tool' }[status] || status?.replaceAll('_', ' ') || 'Waiting');
function el(tag, text, className) { const node = document.createElement(tag); if (text != null) node.textContent = text; if (className) node.className = className; return node; }
function badge(status) { return el('span', label(status), `badge ${status}`); }
function replace(target, children) {
  const focus = document.activeElement?.dataset?.focus;
  target.replaceChildren(...children);
  if (focus) target.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
async function api(route, body) {
  const response = await fetch(`/api/${route}`, { method: body ? 'POST' : 'GET', headers: { 'x-autonomy-token': token || '', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const value = await response.json(); if (!response.ok) throw new Error(value.error || `Local service returned ${response.status}`); return value;
}
function block(title, content) { const div = el('div', null, 'detail-block'); div.append(el('h3', title), el('p', content)); return div; }
function showNotice(message) { $('notice').hidden = !message; $('notice').textContent = message; noticeUntil = message ? Date.now() + 10000 : 0; }
function openDetails(id = 'supervisor', section = tab) {
  selected = id; tab = section; updateTabs(); renderDetails(); renderRecords();
  if (!$('details-dialog').open) $('details-dialog').showModal();
}
function updateTabs() {
  for (const button of document.querySelectorAll('[data-tab]')) {
    const active = button.dataset.tab === tab; button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1;
  }
  $('records').setAttribute('aria-labelledby', `tab-${tab}`);
}
function renderWorkers() {
  const size = 2;
  const ordered = [...job.workers].sort((a, b) => (a.status === 'completed') - (b.status === 'completed'));
  const pages = Math.max(1, Math.ceil(ordered.length / size)); workerPage = Math.min(workerPage, pages - 1);
  $('workers-prev').disabled = workerPage === 0; $('workers-next').disabled = workerPage === pages - 1;
  $('workers-page').textContent = pages > 1 ? `${workerPage + 1} / ${pages} · ${ordered.length} workers` : `${ordered.length} ${ordered.length === 1 ? 'worker' : 'workers'}`;
  document.querySelector('.worker-pagination').hidden = pages === 1;
  const visible = ordered.slice(workerPage * size, (workerPage + 1) * size);
  $('workers').classList.toggle('single', visible.length === 1);
  const signature = JSON.stringify([workerPage, visible.map(w => [w.id, w.title, w.status, w.summary, w.action, w.call, w.turns, w.cost])]);
  if (signature === workerSignature) return; workerSignature = signature;
  const items = visible.map(worker => {
    const wrap = el('div', null, 'worker-wrap'); const button = el('button', null, 'worker node'); button.type = 'button';
    const active = worker.status === 'running'; wrap.dataset.active = String(active); button.dataset.active = String(active); button.dataset.state = worker.status;
    button.dataset.focus = worker.id;
    const orb = el('span', worker.status === 'completed' ? '✓' : worker.status === 'failed' ? '!' : '·', 'orb'); orb.setAttribute('aria-hidden', 'true');
    const title = el('span', worker.title, 'node-heading');
    const summary = worker.status === 'pending' && worker.waitingFor ? worker.waitingFor : worker.summary || ({ pending: 'Waiting for its turn', waiting_for_ownership:'Waiting for a safe file handoff', interrupted: 'Work saved. Ready to pick up here.', failed: 'Hit a problem. Work is saved.', ready_to_integrate: 'Ready for the supervisor to check' }[worker.status]) || worker.action;
    button.append(el('span', 'Inspect ', 'sr-only'), orb, title, el('span', summary, 'worker-summary'), el('span', `${worker.call && active ? `Call ${worker.call}` : label(worker.status)} · ${money(worker.cost)}`, 'worker-meta'));
    button.title = `${worker.title}: ${summary}`;
    button.addEventListener('click', () => openDetails(worker.id)); wrap.append(button); return wrap;
  });
  if (!items.length) items.push(el('p', job.status === 'paused' ? 'The plan will appear when you resume.' : 'Workers will join once the plan is ready.', 'empty-workers'));
  replace($('workers'), items);
}
function messages() {
  for (const m of job.chat || []) localMessages.delete(m.id);
  return [...(job.chat || []), ...localMessages.values()];
}
function bubble(message) {
  const node = el('article', null, `bubble ${message.role} ${message.kind || ''}`); node.dataset.id = message.id;
  const meta = el('div', null, 'bubble-meta'); meta.append(el('strong', message.role === 'user' ? 'You' : 'Supervisor'));
  const delivery = { sending: 'Sending…', received: 'Received', interpreting: 'Figuring it out…', queued: 'Queued for the next turn', delivered: 'Delivered', failed: 'Not delivered', superseded: 'Rephrased' };
  meta.append(el('span', message.role === 'user' ? delivery[message.status] || 'Received' : stamp(message.at)));
  node.append(meta, el('p', message.text));
  if (message.role === 'user' && message.status === 'failed') {
    const retry = el('button', 'Rephrase', 'rephrase'); retry.type = 'button';
    retry.addEventListener('click', () => { retryMessageId = message.id; $('message').value = message.text; showNotice('Edit this message and send it again. A successful reply will replace the failed instruction.'); $('message').focus(); }); node.append(retry);
  }
  return node;
}
function renderChat() {
  const all = messages(); const count = Math.max(1, Math.min(6, Math.floor($('chat').clientHeight / (innerWidth <= 700 ? 78 : 100))));
  const recent = all.slice(-count); const signature = JSON.stringify(recent);
  if (signature === chatSignature) return; chatSignature = signature;
  const target = $('chat'); const keep = new Set(recent.map(m => m.id));
  for (const child of [...target.children]) if (!keep.has(child.dataset.id)) child.remove();
  for (const message of recent) {
    const old = [...target.children].find(n => n.dataset.id === message.id);
    const value = JSON.stringify(message);
    if (old?.dataset.value === value) { target.append(old); continue; }
    const node = bubble(message); node.dataset.value = value; old?.remove(); target.append(node);
  }
  if (!recent.length) {
    const empty = el('div', null, 'chat-placeholder'); empty.append(el('h3', 'Your team, one conversation.'), el('p', 'I’ll keep you posted here. Tell me what matters, answer a question, or ask how things are going.')); target.append(empty);
  }
  const gap = parseFloat(getComputedStyle(target).gap) || 0;
  while (target.children.length > 1 && [...target.children].reduce((n, child) => n + child.getBoundingClientRect().height, 0) + gap * (target.children.length - 1) > target.clientHeight) target.firstElementChild.remove();
}
function renderQuestion() {
  const q = job.question; $('question').hidden = !q;
  const signature = JSON.stringify(q); if (signature === questionSignature) return; questionSignature = signature;
  if (!q) return;
  $('question-text').textContent = q.text;
  const choices = q.choices.map(choice => { const button = el('button', choice); button.type = 'button'; button.dataset.focus = `choice-${choice}`; button.addEventListener('click', () => sendMessage(choice)); return button; });
  replace($('question-choices'), choices);
}
function renderHistory() {
  const all = messages(); const pages = Math.max(1, Math.ceil(all.length / 8)); historyPage = Math.min(historyPage, pages - 1);
  const end = all.length - historyPage * 8;
  replace($('history'), all.slice(Math.max(0, end - 8), end).map(bubble));
  $('history-prev').disabled = historyPage === pages - 1; $('history-next').disabled = historyPage === 0;
  $('history-page').textContent = `${historyPage + 1} / ${pages}${all.length >= 500 ? ' · Latest 500 messages' : ''}`;
}
async function sendMessage(text = $('message').value.trim()) {
  if (sending || !text || job?.status === 'applied') { $('message').focus(); return; }
  sending = true; $('send').disabled = true;
  const pauseFirst = $('pause-first').checked;
  try {
    const result = await api('control', { action: 'message', message: text, intent: $('message-intent').value, pauseFirst, questionId: job.question?.id || undefined, retryMessageId: retryMessageId || undefined });
    retryMessageId = null;
    localMessages.set(result.messageId, { id: result.messageId, role: 'user', text, at: new Date().toISOString(), status: 'received' });
    $('message').value = ''; showNotice(pauseFirst ? 'Pausing now. Your message is saved; resume to interpret and route the redirect.' : '');
    await poll();
  } catch (error) { showNotice(error.message); }
  finally { sending = false; if (job) render(); $('message').focus(); }
}
function renderRuns(runs) {
  if (!runs.length) return [el('p', 'No model sessions yet. Routine activity updates do not make extra paid calls; conversation interpretation does.', 'empty')];
  return [...runs].reverse().slice(0, 60).map(run => {
    const div = el('div', null, 'run'); const head = el('div', null, 'node-heading'); head.append(el('span', run.label, 'mono'), badge(run.status));
    div.append(head, el('p', `${money(run.cost)} · ${run.inputTokens.toLocaleString()} input / ${run.outputTokens.toLocaleString()} output tokens`, 'muted'), el('p', run.action), el('small', `Last activity ${stamp(run.lastUpdate)}`));
    for (const agent of run.agents) { const nested = el('div', null, 'nested'); nested.append(el('p', `${agent.id.slice(0, 22)} · ${label(agent.state)}`, 'mono'), el('p', agent.action), el('small', 'Nested-agent billing is not separately reported; it is not added again.')); div.append(nested); }
    return div;
  });
}
function renderDetails() {
  const worker = job.workers.find(w => w.id === selected);
  if (!worker) selected = 'supervisor';
  $('detail-title').textContent = worker ? worker.title : 'Supervisor details';
  const items = worker ? [block('Current action', worker.action), block('Next action', worker.next), block('Execution', `Attempt ${worker.attempts} / ${job.limits.maxTaskAttempts || '—'} · ${worker.turns} model turns · ${money(worker.cost)}${worker.costPartial ? ' (partial reporting)' : ''}`)] : [block('Current action', job.supervisor.action), block('Next action', job.supervisor.next), block('Reported supervisor sessions', `${money(job.supervisor.cost)} · Planning, conversation, review and repair sessions. Routine activity updates do not add a model call.`), block('Runtime & limits', `${duration(job.runtimeMs)} / ${job.limits.maxRuntimeMinutes || '—'} minutes · Reported-cost threshold ${money(job.limits.maxReportedCostUsd)}`)];
  if(worker)items.push(block('Write ownership',`${(worker.writes || []).join(', ') || 'Read-only'}${worker.resources?.length ? ` · Exclusive resources: ${worker.resources.join(', ')}` : ''}${worker.parentTaskId ? ` · Helper for ${worker.parentTaskId}` : ''}`));
  else if(job.team)items.push(block('Team selection',`${job.team.selected} / ${job.team.ceiling} workers · ${job.team.reason}`));
  if (worker?.retryAt) items.push(block('Retry countdown', `${Math.max(0, Math.ceil((Date.parse(worker.retryAt) - Date.now()) / 1000))} seconds. Completed work remains in the same worktree.`));
  if (worker?.evidence.length) { const b = el('div', null, 'detail-block'); b.append(el('h3', 'Reported requirement evidence')); for (const e of worker.evidence) b.append(el('p', `${e.id} · ${e.satisfied ? 'Satisfied' : 'Not satisfied'}: ${e.evidence}`)); items.push(b); }
  const b = el('div', null, 'detail-block'); b.append(el('h3', 'Sessions & previous attempts'), ...renderRuns(worker ? worker.runs : job.supervisor.runs)); items.push(b);
  replace($('details'), items);
}
function renderRecords() {
  const items = [];
  if (tab === 'activity') {
    for (const event of [...job.events].reverse()) { const row = el('div', null, 'event'); const time = el('time', stamp(event.at)); time.dateTime = event.at; row.append(time, el('span', event.task || label(event.type), 'mono'), el('p', event.summary)); items.push(row); }
    if (!items.length) items.push(el('p', 'Activity appears here as the supervisor starts work.', 'empty'));
  } else if (tab === 'tasks') {
    for (const worker of job.workers) { const row = el('div', null, 'event'); row.append(el('span', worker.id, 'mono'), badge(worker.status), el('p', `${worker.title} — ${worker.action}`)); items.push(row); }
    if (!items.length) items.push(el('p', 'The planner is building the complete dependency-aware backlog. No task percentage is available yet.', 'empty'));
    for (const req of job.progress.requirements) items.push(block(`${req.id} · ${req.verified ? 'Worker evidence verified' : 'Not verified'}`, req.description));
  } else if (tab === 'costs') {
    items.push(block('Reported billing, not an invoice', 'Each run is counted once across retries and resumes. Session records reconcile missing usage; they are not additional charges. Unknown billing is never displayed as $0.'));
    const wrap = el('div', null, 'table-wrap'); const table = el('table'); const head = el('tr'); for (const title of ['Session', 'Owner', 'State', 'Reported cost']) head.append(el('th', title)); const thead = el('thead'); thead.append(head); table.append(thead); const body = el('tbody');
    for (const run of job.runs) { const row = el('tr'); for (const value of [run.label, run.taskId || 'Supervisor', label(run.status), money(run.cost)]) row.append(el('td', value)); body.append(row); }
    for (const [name, value] of [['Supervisor total', job.cost.supervisor], ['Workers total', job.cost.workers], ['Unallocated historical reporting', job.cost.unallocated], ['Job total', job.cost.total]]) { const row = el('tr'); row.append(el('td', name), el('td', '—'), el('td', '—'), el('td', money(value))); body.append(row); }
    table.append(body); wrap.append(table); items.push(wrap);
  } else {
    items.push(block('Final acceptance', job.progress.accepted ? 'Passed. The candidate branch is preserved; it has not been automatically applied or deployed.' : 'Not passed. Verified tasks alone do not mean that the whole request is finished.'));
    for (const check of job.verification) { const row = el('div', null, `evidence ${check.passed ? '' : 'failed'}`); row.append(el('strong', `${check.id} · ${check.passed ? 'Passed' : 'Failed'}`), el('p', check.output)); items.push(row); }
    items.push(block('Independent review', job.review ? `${label(job.review.status)} · ${job.review.summary}` : 'No independent acceptance review has passed yet.'));
    for (const finding of job.review?.findings || []) items.push(el('p', finding, 'evidence failed'));
    for (const error of job.errors) items.push(block('Recorded blocker', error));
    items.push(block('Candidate branch', `${job.branch}${job.finalCommit ? ` · ${job.finalCommit}` : ''}`));
    for (const notice of job.notices) items.push(el('p', notice, 'muted evidence'));
  }
  replace($('records'), items);
}
function render() {
  document.title = `${job.title} · ${label(job.status)} · Cline Autonomy`;
  $('title').textContent = job.title; $('job-id').textContent = job.id;
  $('route').textContent = `${job.connection.provider} → ${job.connection.model}`;
  $('route').title = 'Fixed launch connection. Closing the window pauses active work.';
  $('status').textContent = label(job.status); $('status').className = `badge ${job.status}`;
  if (noticeUntil && Date.now() > noticeUntil) showNotice('');
  const active = ['running', 'queued'].includes(job.status), finished = job.status === 'applied', ready = job.status === 'ready_for_review';
  $('pause').disabled = pending || !active; $('stop').disabled = pending || finished || ready || job.status === 'cancelled';
  $('pause').hidden = ready || finished; $('stop').hidden = ready || finished;
  $('resume').hidden = ready && !job.needsVerification || finished; $('resume').textContent = job.needsVerification ? 'Reverify candidate' : job.status === 'revision_requested' ? 'Resume revisions' : 'Resume';
  $('resume').disabled = pending || finished || ready && !job.needsVerification || active || job.supervisor.state === 'Listening' || Boolean(job.question);
  $('approve').hidden = !ready || job.needsVerification; $('approve').disabled = pending || sending || !job.canApply;
  $('review-open').hidden = !ready && !finished && job.status !== 'revision_requested';
  $('message').disabled = finished; $('send').disabled = sending || finished;
  $('message-hint').textContent = finished ? 'Applied · no push or deployment' : 'Enter to send · Model replies use your job’s billing route';
  $('pause-first').disabled = !active || Boolean(job.question);
  if (!active) $('pause-first').checked = false;
  $('message').placeholder = finished ? 'Applied. Review the result in Details.' : ready ? 'Ask about the result, or request a revision…' : job.question ? 'Type your answer here…' : 'Tell me what you need, or ask how it’s going…';
  if (ready && $('message-intent').dataset.defaulted !== job.acceptance?.commit) { $('message-intent').value='ask';$('message-intent').dataset.defaulted=job.acceptance?.commit; }
  $('total').textContent = money(job.cost.total); $('cost-note').textContent = job.cost.partial ? 'Partially reported' : 'Reported billing';
  $('cost-open').title = 'Reported cost, not an invoice or hard billing cap. Click for the breakdown.';
  $('progress').textContent = job.progress.total ? `${job.progress.verified} of ${job.progress.total} tasks checked` : 'Building the plan';
  $('acceptance').textContent = job.progress.accepted ? 'Passed' : 'Not passed'; $('acceptance').className = job.progress.accepted ? 'passed' : '';
  $('supervisor-action').textContent = job.supervisor.summary;
  $('supervisor-state').textContent = job.supervisor.state;
  $('supervisor-next').textContent = `${duration(job.runtimeMs)} · ${job.team ? `Team ${job.team.selected}/${job.team.ceiling} · ` : ''}${job.workers.filter(w=>w.status==='running').length} active${job.supervisor.call ? ` · Call ${job.supervisor.call}` : ''}`;
  $('supervisor').dataset.active = String(job.supervisor.active);
  $('supervisor').dataset.state = job.question ? 'question' : job.status;
  renderWorkers(); renderQuestion(); renderChat();
  if ($('details-dialog').open) { renderDetails(); renderRecords(); }
  if ($('history-dialog').open) renderHistory();
}
async function poll() {
  if (polling) return; polling = true;
  try { job = await api('status'); $('connection').textContent = 'Live · local connection'; render(); } catch (error) { $('connection').textContent = 'Connection unavailable'; $('notice').hidden = false; $('notice').textContent = `${error.message}. Reopen this job window if the local service stopped. Do not launch a duplicate job.`; } finally { polling = false; }
}
async function control(action, retryFailed = false, expectedCommit = null) {
  pending = true; lastError = ''; render();
  try { const result = await api('control', { action, retryFailed, reverify: action==='resume' && job.needsVerification, approved: action === 'apply', expectedCommit }); showNotice(result.queued ? `${label(action)} requested. Waiting for the supervisor to acknowledge.` : `${label(action)} requested.`); await poll(); }
  catch (error) { lastError = error.message; $('notice').hidden = false; $('notice').textContent = lastError; }
  finally { pending = false; if (job) render(); }
}
function confirm(action) {
  const expected = action === 'apply' ? job.acceptance?.commit : null;
  $('confirm-title').textContent = action === 'apply' ? 'Apply these approved changes?' : action === 'stop' ? 'Stop this job?' : 'Resume this job?';
  $('confirm-text').textContent = action === 'stop' ? 'Stop the supervisor and its workers. Files, completed tasks, branches and logs remain available. Nothing restarts automatically.' : 'Continue the same job using preserved work. Runtime and reported-cost limits remain in effect. New model requests may incur charges.';
  $('confirm-route').textContent = `${job.connection.provider} → ${job.connection.model}`;
  if(action==='apply') $('confirm-text').textContent=`Apply verified commit ${expected} from ${job.branch} to the original clean branch. No push or deployment. Any changed candidate or pending messages will invalidate this approval.`;
  $('retry-label').hidden = action !== 'resume' || !job.workers.some(w => ['failed', 'interrupted'].includes(w.status) && w.attempts >= job.limits.maxTaskAttempts);
  $('retry').checked = false; $('confirm-action').textContent = action === 'apply' ? 'Apply approved changes' : action === 'stop' ? 'Stop job' : 'Resume';
  const dialog = $('confirm'); dialog.returnValue = ''; dialog.showModal(); dialog.addEventListener('close', () => { if (dialog.returnValue === 'confirm') control(action, $('retry').checked, expected); }, { once: true });
}
$('pause').addEventListener('click', () => control('pause')); $('stop').addEventListener('click', () => confirm('stop')); $('resume').addEventListener('click', () => confirm('resume'));
$('supervisor').addEventListener('click', () => openDetails());
$('approve').addEventListener('click',()=>confirm('apply'));
$('review-open').addEventListener('click',async()=>{try{const candidate=await api('candidate');$('candidate-title').textContent='Review changes';$('candidate-summary').textContent=`${candidate.branch} · ${candidate.commit || 'Revisions pending'} · ${candidate.files.length} changed files${candidate.truncated?' · Diff shortened':''}`;$('candidate-diff').textContent=candidate.files.join('\n')+'\n\n'+candidate.diff;$('candidate-dialog').showModal();}catch(error){showNotice(error.message);}});
$('candidate-close').addEventListener('click',()=>$('candidate-dialog').close());
$('details-open').addEventListener('click', () => openDetails());
$('cost-open').addEventListener('click', () => openDetails('supervisor', 'costs'));
$('details-close').addEventListener('click', () => $('details-dialog').close());
$('history-open').addEventListener('click', () => { historyPage = 0; renderHistory(); $('history-dialog').showModal(); });
$('history-close').addEventListener('click', () => $('history-dialog').close());
$('history-prev').addEventListener('click', () => { historyPage++; renderHistory(); });
$('history-next').addEventListener('click', () => { historyPage--; renderHistory(); });
$('workers-prev').addEventListener('click', () => { workerPage--; renderWorkers(); });
$('workers-next').addEventListener('click', () => { workerPage++; renderWorkers(); });
window.addEventListener('resize', () => { if (job) { workerSignature = ''; chatSignature = ''; render(); } });
const tabs = [...document.querySelectorAll('[data-tab]')];
for (const button of tabs) button.addEventListener('click', () => { tab = button.dataset.tab; updateTabs(); renderRecords(); });
document.querySelector('.tabs').addEventListener('keydown', event => { if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); let i = tabs.indexOf(document.activeElement); i = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (i + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length; tabs[i].focus(); tabs[i].click(); });
$('message-form').addEventListener('submit', event => { event.preventDefault(); sendMessage(); });
$('message').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); sendMessage(); } });
async function heartbeat() { try { await api('heartbeat', { client }); } catch {} }
window.addEventListener('pagehide', () => navigator.sendBeacon('/api/leave', new Blob([JSON.stringify({ token, client })], { type: 'application/json' })));
await heartbeat(); await poll(); setInterval(poll, 1500); setInterval(heartbeat, 10000);