# Cline Autonomy

Local end-to-end completion supervision and asynchronous Cline coding workers for Windows. The tooling lives in this repository (the examples below use **`C:\path\to\cline-autonomy`**); work on product repositories stays in separately created Git worktrees.

## What is installed

- A pinned official Cline Windows executable (3.0.68), scoped to this tooling project. Your VS Code extension is not replaced or patched.
- An MCP bridge with start/status/list/message/pause/cancel/resume/apply/log tools.
- A persistent requirements/task board and bounded supervisor. An agent ending a turn or completing phase 1 is **not** accepted as overall completion.
- Supervisor-selected teams of 1–10 implementation workers/helpers, with independent Git branches/worktrees, dependency-aware scheduling, exclusive file/resource ownership and serialized integration.
- Project-specific checks and a separate acceptance-review session before the integration branch is declared complete.
- Global Cline guidance and a discoverable `cline-autonomy` skill installed by the setup command.
- A dedicated Edge application window for every job, with a connected supervisor/worker view, real execution controls, task evidence and a per-run cost ledger. No personal browser profile is used.

No paid task is launched by installation, testing, or `doctor`.

The general development MCP stack has now also been installed: Context7, Playwright, Chrome DevTools, Serena, GitHub and Exa, plus design/React/debugging/testing skills. See **`mcp-stack\STACK.md`** for exact enabled/disabled status, authentication steps and the shadcn security caveat. Workers reuse shared MCP configuration except the autonomy bridge itself.

## Use from Cline

Reload Cline/MCP servers if the new tools are not visible. Open a **real project repository**, not the shared chat workspace. Commit/stash unrelated changes first; the tool refuses dirty repositories or repositories without an initial commit.

Example request:

> Use cline-autonomy to implement this entire request end-to-end in this repository. Keep going through implementation, integration and verification rather than stopping after a phase. Use my currently saved Cline provider/model. Build [complete specification and acceptance criteria]. Use development services only, do not deploy or purchase resources. Let the supervisor choose the smallest useful team of 1–10 workers, coordinating shared files/resources safely. Show the job ID and billing route, and monitor until ready for my review or genuinely blocked. Do not apply without my approval.

The parent chat must send the **full agreed specification** to `autonomy_start`; workers cannot see this conversation. The supervisor keeps running independently if the parent chat ends or Cline reloads, while its job window is open. Closing the window pauses execution by default. You can ask for status later using its job ID.

CLI/MCP messages against a ready candidate launch conversation-only interpretation (using the saved billing route), never worker execution. Paused implementation jobs still interpret CLI/MCP messages on resume; the window supports immediate conversation-only replies while paused. Use `intent: "ask"` / `--intent ask` for strictly read-only questions, or `adjust` for revision requests. Revisions remain queued until explicitly resumed.

When verification passes, the window enters **Ready for your review** (the persisted/MCP execution status remains `completed` for compatibility). Ask questions, inspect the diff, or request revisions before application. **Approve & apply** confirms the exact verified commit. CLI/MCP application requires `approved: true` and `expectedCommit`; it fast-forwards only the original clean branch still at its launch commit and branch identity. Changed candidates, failed checks/review, pending messages/questions, or active processes refuse application. Nothing is pushed or deployed.

Older completed jobs without a commit-bound acceptance record expose **Reverify candidate**, not an apply button. Use that explicit confirmation, `resume --reverify`, or MCP `autonomy_resume` with `reverify: true` to rerun final checks/review within saved limits. A legacy job with no saved original branch identity establishes it from the current clean original repository at its unchanged launch commit during this explicit migration. No older job is resumed or upgraded automatically.

**Do not edit the original repository concurrently with a running job.** Editing from another session is not automatically synchronized.

## Supervisor chat window

Every normal start opens a new, isolated Edge app window. Resuming a job reuses its window/profile, while a subsequent job gets a separate window. Completed and blocked windows remain available for inspection. Reopen an existing job without launching work:

```powershell
node 'C:\path\to\cline-autonomy\src\cli.mjs' window --job JOB_ID
```

- **Pause** interrupts owned workers/checks and preserves files and completed tasks.
- **Stop** cancels execution and preserves branches, files and logs. It does not restart automatically.
- **Resume** continues the same job/provider/model. A confirmation exposes charges and any explicit reset of exhausted failed-task attempts; runtime/cost limits are not reset.
- Interrupted worker worktrees are reused; already complete result artifacts are rechecked before another paid turn. An interrupted response itself may need repeating.
- Identifiable transient transport/rate-limit failures receive bounded backoff, with a visible countdown. Missing credentials, genuine blockers and exhausted limits are not retried indefinitely.
- The main window is a dark, viewport-fit chat, not an admin panel. A violet supervisor node connects to cyan worker nodes; soft pulses and moving connections indicate real active work. Paused nodes stop animating. Reduced-motion preferences disable animation. Worker nodes show short public task summaries, model-call numbers when reported, and reported costs. Two workers are shown at a time; arrow paging keeps larger backlogs accessible without page scrolling.
- The supervisor gives short everyday-language updates for planning, handoffs, checks, review, fixes and approval. Routine updates use scheduler events and native telemetry, **not extra summary requests**. Workers are instructed to publish a brief public progress artifact before major steps. Until that exists, the UI honestly falls back to the tool activity and task state; private reasoning and raw tool arguments are never used for summaries.
- **Message the supervisor** to ask for status, clarify a requirement, answer its question, or redirect work. Enter sends; Shift+Enter inserts a newline. A model session on the job’s fixed provider/model interprets your message, returns a short reply and generates validated task-specific instructions. Delivery states distinguish received, interpreting, queued for a later turn, delivered and failed. Original requirements remain unless your follow-up explicitly changes them. Delivered means instructions reached an agent, not that the change is verified; final acceptance separately requires adjustments to reach implementation/integration and pass checks and review.
- **Pause & redirect** saves the message and interrupts work before more execution; explicitly Resume to interpret and apply it. An in-flight API call cannot be rewritten. Ordinary messages can be interpreted while workers continue, and take effect on later turns. A late redirect for a completed worker reaches the final integration repair rather than silently being ignored.
- Questions appear in a pinned amber area with optional answer buttons. A genuine request for input pauses execution. Answering invokes a **conversation-only** supervisor; it does not automatically restart workers or edit the project. After the answer is routed, explicitly Resume. Sending to an already paused/blocked/stopped job similarly permits a supervisor reply without resuming implementation. Failed messages stay visible with **Rephrase**; a successful replacement clears the failed instruction before acceptance.
- **History** opens paged conversation records (latest 500 entries retained). **Details**, a worker node, or the total-cost metric opens execution evidence, task records and cost breakdowns. The main composer and controls remain fixed; optional detailed records can scroll within their dialogs.
- **Ready for your review** keeps chat open after workers finish. The default message type becomes **Ask only · no edits**; it supplies the candidate diff, exact commit and verification/review evidence to a scratch conversation session and discards model-generated edit directives. **Request changes** queues revisions, invalidates acceptance, and requires **Resume revisions** followed by fresh final checks/review. Asking or requesting changes never authorizes application. Read-only scratch execution is not an OS sandbox; detected candidate mutation invalidates application.
- **Review changes** shows a redacted, bounded candidate diff and changed-file list. Lockfile contents are excluded from the display, but their names remain visible; inspect the integration worktree for the full diff. **Approve & apply** binds confirmation to the exact accepted commit; changes after the dialog opens require new review. The separate independent AI review is not your approval.
- Closing/reloading has an eight-second reconnect grace. Missing heartbeats pause within two minutes; the supervisor also checks the lease if the local UI service crashes. Background-only operation requires explicit `--no-window` or `window.enabled: false` configuration. `window.closePauses: false` explicitly opts into background execution after closing.

Progress is **verified, integrated tasks**, with a distinct final-acceptance gate. An unavailable backlog has no percentage. Costs show supervisor planning/conversation/review/repair sessions, each worker, historical attempts and total. **Interpreting a chat message makes a model request and may incur charges**, including while implementation is paused. The same runtime, cost, authentication and provider restrictions apply. Conversation requests are serialized; one can run alongside the configured worker batch. Missing billing is **Not reported**, and partially observed totals are identified. Nested-agent telemetry is shown when provided; separately unavailable nested billing is not invented or added twice.

### Shared edits and worker ownership

Tasks declare `writes` (exact relative files or directory scopes) and `resources` (exclusive identifiers such as `dev-database` or `port:3000`). Overlapping paths and resource names are compared case-insensitively; directory overlap is conservative. Omitted `writes` defaults to `["."]`, making old/unknown-scope plans serial rather than guessing independence. `writes: []` means read-only. Shared schema/dependency/lockfile edits should have one owner and dependency handoffs, not multiple workers trying to merge them later.

Workers may read other project files but must request scope expansion **before** editing them. Their result or public update can include `ownershipRequest: { writes: ["relative/file"], resources: [], reason: "Why it is needed" }`; the worker stops, the supervisor expands its declared scope, and scheduling waits for conflicting owners to finish. `helperRequest: { title, instructions, writes, resources }` creates a supervisor-managed helper task with its own isolated worktree. The parent waits for the helper’s verified integration, then continues from the latest base. Helpers share the 1–10 ceiling and a maximum 100-task backlog; ownership/helper handoffs are bounded. Native nested agents/additional AI processes are prohibited by instructions, and observable nested-agent telemetry interrupts the session. Unobservable external processes are not sandboxed.

Write validation covers staged/unstaged/untracked changes and intermediate commits, not only the final net diff. Out-of-scope output is preserved but refused integration. Retrying a stale/conflicted task keeps its old worktree and a tracked patch, creates a fresh worker branch from the latest integration commit, and supplies reconciliation instructions. Untracked work remains in the preserved old worktree. Declared shared-resource reservations reduce concurrent service conflicts but do not isolate ignored files, network services, remote databases, symlink targets or OS permissions; use development credentials and containers/separate accounts when stronger isolation is needed.

Staffing and conversation requests are paid model sessions when the provider charges them, using the fixed job connection and the existing reported-cost/runtime limits. The supervisor itself is separate from the implementation-worker ceiling. Existing jobs retain their launch-time limits (including older two-worker limits); changing `config.json` affects new jobs, not running or paused jobs’ saved execution contracts.

The control server binds only `127.0.0.1`, uses a per-job capability in the window fragment/session storage and authenticated requests, denies foreign Host/Origin headers, applies CSP, bounds input/events and exports a whitelisted, redacted view. It serves only the explicitly scoped candidate review API and approval-gated apply action—not arbitrary files, raw prompts, private reasoning, credentials or deployment controls. The isolated per-job profile and capability records stay in private `.autonomy` state. This is not protection from other processes running as your Windows account.

## Provider and billing behavior

Launch reads the **shared Cline provider settings** at `%USERPROFILE%\.cline\data\settings\providers.json`, taking `lastUsedProvider` and that provider's saved model. Every planner, worker, conversation, repair, and review process receives those provider/model IDs explicitly. No preset chooses another model and no fallback provider is configured.

- Cline billing: uses the configured Cline account's credits.
- OpenRouter: uses the configured provider's API key/account.
- OpenAI Codex: uses saved subscription OAuth, subject to eligibility, supported models, quota and refresh behavior.
- OpenAI API: API billing, **not** the ChatGPT subscription.

Secrets are not sent in tool arguments/prompts or stored in job connection records. The native Cline process reads its normal credential store. A missing configured provider/key fails locally. Expired or rejected authentication and unsupported models fail at runtime; they do not cause a billing fallback.

The launch response shows the **actual** provider/model. If your VS Code selector has not synchronized to shared settings, pass explicit `provider` and `model` in `autonomy_start`, or update the shared Cline configuration first. Changing the selector does not retarget running jobs. This is shared-settings inheritance, not a hook into every UI selector change.

All sessions consume additional account usage. Subscription access is not unlimited. No live authentication/model call is performed by the offline doctor.

## Supervisor completion contract

1. Without a supplied manifest, a planner maps the original request to explicit requirements and a dependency-aware backlog.
2. The manifest is validated for unique IDs, requirement coverage, valid dependencies, no cycles, and at least one final check.
3. The supervisor selects 1–10 workers for dependency-ready tasks, limited by `maxParallel`, owned paths/resources and the amount of independent work. The planner may provide an initial staffing recommendation; new ready-task combinations receive a bounded staffing model decision. All reported staffing usage counts in the ledger.
4. Workers report `complete`, `continue`, or `blocked` with requirement evidence. A `continue` report or failed task check gets another turn automatically.
5. Completed workers are committed and cherry-picked serially into a supervisor-owned integration worktree. Actual changed files (including intermediate commits) must fall within owned write scopes. Unexpected conflicts preserve old worker worktrees/patches and retry in a fresh worktree based on the newest combined version. Partial cherry-picks are rolled back only in the initially clean integration worktree.
6. The final checks run on the integrated application, not just isolated pieces.
7. A separate reviewer compares every requirement with concrete implementation/test evidence. Failed acceptance gets bounded integration repairs and reverification.
8. Only then does the job become `completed`. Otherwise it stops as `blocked`, `paused`, `cancelled`, or interrupted, preserving evidence and logs.

Checks and review are useful evidence, **not proof of absolute correctness**. The planner/reviewer can miss requirements; give a precise specification and review the manifest/results. Build/test commands are executed with your local permissions.

## CLI

Run these commands in PowerShell:

```powershell
Set-Location 'C:\path\to\cline-autonomy'
node .\src\cli.mjs doctor
node .\src\cli.mjs start --workspace 'C:\absolute\path\to\your-repository' --request 'The complete original specification and acceptance criteria'
node .\src\cli.mjs list
```

Use the returned job ID:

```powershell
node .\src\cli.mjs status --job JOB_ID
node .\src\cli.mjs logs --job JOB_ID --tail 40
node .\src\cli.mjs message --job JOB_ID --text 'Additional clarification; do not remove the original requirements'
node .\src\cli.mjs pause --job JOB_ID
node .\src\cli.mjs resume --job JOB_ID
node .\src\cli.mjs cancel --job JOB_ID
node .\src\cli.mjs apply --job JOB_ID --approve --commit EXACT_VERIFIED_SHA
node .\src\cli.mjs cleanup --job JOB_ID
```

`message` affects subsequent turns, not an already-running model response. Pause first for urgent scope changes. Resume retains the original provider/model. `--retry-failed` explicitly resets exhausted failed-task attempts; use it only after resolving their blocker. Runtime/spending limits still apply. Cancel does not undo file/remote changes.

For a long specification, `start --request-file 'C:\absolute\spec.md'` avoids command-line length limits. `--foreground` keeps the supervisor attached to the terminal. `--provider openai-codex --model MODEL_ID` is an explicit override requiring that provider's saved authentication.

The state directory `.autonomy\jobs\JOB_ID` contains:

- `state.json`: requirements/tasks, branch paths, evidence, limits and process IDs.
- `manifest.json`: complete task plan.
- `events.ndjson`: supervisor history.
- `runs\...`: instructions and native agent logs.
- `checks\...`: verification logs.
- `workers\...` and `integration\`: Git worktrees.
- `review.json`: final acceptance review.

Logs/prompts may contain source code and application data. Treat the state directory as private. Do not commit it or upload it indiscriminately.

## Custom manifests

Pass `--manifest 'C:\absolute\manifest.json'` or the equivalent MCP object to bypass automated planning. See `examples\manifest.json`. Task IDs are stable, dependencies refer to task IDs, and every original requirement must be mapped to at least one task. Commands must match the actual repository and run via PowerShell on Windows. Workers need dependency installers/toolchains available; independent worktrees do not share ignored `node_modules`, virtual environments, or personal `.env` files.

For greenfield development, initialize a repository with an initial committed brief before launching. The planner can then plan creation of the actual app and its test infrastructure.

## Configuration and limits

Copy `config.example.json` to **`config.json`** in the repository root, set `connection.settingsDirectory` to your Cline settings folder (normally `%USERPROFILE%\.cline\data\settings`), then adjust the limits before launching jobs:

| Setting | Default | Behavior |
|---|---:|---|
| `maxParallel` | 10 | Hard scheduler ceiling (1–10); supervisor chooses how many are useful |
| `maxTurnsPerTask` | 12 | Continuations per worker attempt |
| `maxTaskAttempts` | 2 | Attempts per task and final repair bound |
| `maxNoProgressTurns` | 3 | Consecutive unchanged file states before stopping |
| `maxRuntimeMinutes` | 240 | Total persisted job runtime across resumes |
| `agentTimeoutSeconds` | 1800 | Wall-clock limit for each agent process |
| `checkTimeoutSeconds` | 300 | Default verification-command timeout |
| `maxReportedCostUsd` | 30 | Best-effort threshold from reported usage |

**The reported-cost threshold is not a hard billing cap.** Provider/CLI usage may be missing, delayed, estimated, or not reported for subscriptions. Concurrent in-flight calls can overshoot. `costObserved` indicates whether cost data was seen. Enforce actual account budgets/rate limits at the provider. Runtime and turn limits remain enforced when cost is unknown.

Set `allowedWorkspaceRoots` to specific trusted development folders to restrict launches. With the empty default list, any clean repository accessible to your account can be explicitly targeted. This is not a filesystem sandbox. Global/project skills and instructions are discovered by the native Cline runtime. Workers receive shared MCP configuration **except this autonomy bridge**, preventing recursive launches; MCP OAuth availability and project-specific local-server paths still need checking.

Agent execution is auto-approved by default as requested. Only MCP status/list/log tools are auto-approved at the parent level; other tool approvals follow Cline's settings. YOLO can override parent approvals. Workers retain ordinary OS/account permissions: use a container/VM or separate development account for strong isolation, project-scoped dev credentials, and separate development data.

## Installation, removal, and validation

```powershell
Set-Location 'C:\path\to\cline-autonomy'
npm ci
Copy-Item .\config.example.json .\config.json   # then set connection.settingsDirectory
npm run check
npm test
npm audit --omit=dev
node .\src\cli.mjs install-mcp
```

Installation backs up and merges the shared/VS Code MCP files, preserving unrelated servers. It writes only its own marked global rule and skill. Removal:

```powershell
node .\src\cli.mjs uninstall-mcp
```

Removal does not cancel running jobs or delete project branches/logs. Successful clean worktrees can be cleaned with `cleanup`; failed/dirty work is never force-deleted. Git integration branches remain for audit/manual recovery.

Automated tests use a fake agent, real Git repositories/processes, and MCP protocol checks. They exercise phase-1 continuation, parallel work, provider selection, final verification, cancellation, dependency validation and safe integration without paid requests. The native Cline binary is checked with `--version`. Its bundled internals are upstream software and are not covered by npm's dependency audit of this wrapper.

The separate `mcp-stack` package has its own audit and browser/Serena/hosted-tool validation. Its disabled shadcn dependency chain has an unresolved upstream advisory; see `mcp-stack\STACK.md`. Do not interpret a clean audit of this root package as an audit of every installed server.