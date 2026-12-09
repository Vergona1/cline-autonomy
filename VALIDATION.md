# Adaptive teams and explicit candidate approval — 2026-10-06

Implemented and verified in this repository:

- Supervisor-selected 1–10 workers, persisted staffing decisions/reasons, reevaluation on changed readiness sets, and configuration ceiling enforcement. New jobs default to a ten-worker ceiling, not ten workers always.
- Task write scopes and exclusive resource declarations; case-insensitive file/directory overlap serialization; displayed ownership and waiting reasons; conservative whole-repository ownership for old manifests.
- Supervisor-managed scope expansion/helpers with bounded handoffs/backlog, dependency integration and fresh-base parent continuation. All helpers share the worker ceiling. Observable native nested-agent launches are interrupted.
- Actual write validation including intermediate commits, staged/unstaged/untracked paths; preserved out-of-scope output; serial integration and preserved stale/conflicting worktrees with fresh-base recovery.
- Ready-for-review chat, strictly read-only question intent, revision invalidation/rerun, evidence/candidate context, bounded redacted diff view, and exact-commit GUI/CLI/MCP application approval. Application refuses stale/dirty candidates, failed evidence, active execution, pending controls/messages/questions, and moved/dirty original branches.
- Explicit legacy candidate reverification without rerunning completed workers; applied state and recorded commit-bound user approval.
- CLI/MCP ready-candidate conversation-only replies, configuration/example manifest, install guidance and README updates.

Fresh verification:

| Check | Result | Evidence |
|---|---|---|
| Full regression suite | **67 passed / 0 failed / 0 skipped** | `.autonomy/validation/teams-final-tests.log` |
| JavaScript syntax | **29 modules checked** | `npm run check` |
| Root production dependency audit | **0 vulnerabilities** | `.autonomy/validation/teams-audit.json` |
| Lighthouse snapshot | **30 passed / 0 failed**, 100 accessibility/best practices/SEO/agentic browsing | `.autonomy/validation/teams-lighthouse.{json,html}` |
| Browser console | **0 warnings / 0 errors** | Playwright console inspection |
| Responsive review screen | Fits 1320×900, 390×844, 320×568 and 768×600; composer/footer within viewport | `.autonomy/validation/teams-review-{1320,390}.png` |
| Browser journeys | Pause/stop/resume, question-only reply, candidate diff, revision rerun, exact approval and application in disposable repositories | Durable tests in `test/window.test.mjs` |
| Example manifest | Validated successfully | `validateManifest` against `examples/manifest.json` |

Existing job `mux16hdb-2cc589704c` remains **paused**, supervisor PID null, **two** historical runs, saved concurrency ceiling **2** and its original billing connection. No resume, inference, application, push or deployment was performed for it. The test preview was isolated and removed; test browser sessions were closed.

Unavailable/limited verification: no paid-provider quality or real-provider concurrency test. Staffing/helper/conversation sessions use the fixed job billing route and count toward reported-cost/runtime limits; reported usage is not a hard provider spending cap. File/resource ownership and read-only instructions are coordination/integration guards, not an OS sandbox. Undeclared remote resources, ignored files, symlink targets and unobservable externally launched processes need development isolation. The root audit does not cover the separate MCP-stack package or the pinned Cline binary internals. Diff display is bounded/redacted and omits lockfile bodies; the integration worktree contains the full candidate.

# Validation record

Validated locally on Windows with Node.js 24.15.0, Git 2.54.0.windows.1, and the pinned Cline native executable 3.0.68.

- JavaScript syntax checks passed for all source/test/script modules.
- 34 automated tests passed using a deterministic fake agent and real Git repositories, verification processes, detached supervisor processes and MCP stdio transport, including development MCP inheritance without recursive autonomy launches and stack configuration/skill/scoping checks.
- Tests cover provider/model resolution and explicit Codex selection, refusing missing providers, no credential-bearing command arguments, complete requirement coverage, dependency-cycle rejection, failed checks and path traversal, parallel execution, continuation after phase 1, automatic planning, final acceptance review, safe apply, dirty/moved-original refusal, cancellation, pause/resume, no-progress limits, reported-cost limits, detached persistence, fixed launch connection, and MCP discovery/read/error behavior.
- Both installed Cline MCP entries successfully completed a real protocol handshake and advertised nine tools.
- Local readiness doctor passed without making an AI request.
- npm audit of installed package dependencies reported zero vulnerabilities after replacing the unused Cline JavaScript wrapper dependency tree with the official native Windows executable package. The executable's bundled internals are not audited by npm.
- Original MCP settings were backed up before installation; unrelated entries were preserved.

**Not live-tested:** paid model inference, OAuth refresh, subscription eligibility/concurrency limits, provider-model availability, and real external MCP authentication. No AI credits were spent during installation or validation. Those require a real authorized coding job.

**Limits:** model-generated plans/reviews can be wrong; verification does not prove correctness. Reported-cost stopping is best effort, not a hard account budget. Git worktrees are not an OS sandbox. The actual launch connection is the saved shared Cline selection, which can differ from an unsynchronized IDE selector.

## Job-control application · October 6, 2026

- Final full suite: **exit code 0, 34 passed, 0 failed, 0 skipped**, approximately 63.8 seconds; syntax checked 24 JavaScript modules. Evidence: `.autonomy\validation\verified-tests.log` and `.autonomy\validation\test-result.json`.
- Injected transient Windows EPERM/EBUSY rename failures recover with bounded backoff, preserve the last good JSON on exhaustion, and remove temporary files. This simulates the observed lock failure; it does not identify the external process that held the original file.
- Native nested usage, cumulative totals, legacy final records and session messages reconcile idempotently. Historical attempts retain separate run records; unavailable costs remain unknown. Nested-agent costs are not independently reported by the observed CLI telemetry.
- Real detached supervisors reject duplicate starts, preserve/recheck completed interrupted artifacts in their original worker worktrees, and retain completed tasks. Bounded transient transport retries expose a retry event and account for both attempts; credentials and execution limits are not classified as transient.
- HTTP checks verify capability authentication, foreign-origin denial, malformed-token rejection, oversized-body rejection, CSP and arbitrary-job-file denial. Public views whitelist fields and redact known credential patterns; raw prompts/tool output/private reasoning are not served.
- Rendered isolated Edge tests click Pause, Stop, Resume, worker inspection, cost tabs and acceptance evidence against real fake-agent supervisors. Completed windows remain open; separate jobs have separate endpoint/token identities. Lost/reconnected leases and supervisor-side UI-host-crash detection are covered.
- Desktop (1320px) and mobile (390px) screenshots were inspected, with no horizontal overflow; keyboard tab navigation and visible focus exercised. Screenshots: `.autonomy\validation\control-desktop.png` and `.autonomy\validation\control-mobile.png`.
- An intermediate test failed after adding the visible-window gate because `readJson` was missing from the startup module; the import was restored and the complete browser journey rerun. A Windows test-owned Edge socket outlived teardown during that failure; tests now use launchServer with bounded exact-owned-process cleanup. No personal browser process was terminated. The passing rerun does not erase that intermediate failure.

No paid model requests are made by this suite. Microsoft Edge and the already installed `mcp-stack\node_modules\playwright` are required for its browser test. The local UI is not a security boundary against other software running as the same account. Physical-device and production VPS validation remain outside this tooling validation.

### Existing-job runtime check

The dedicated isolated application window was opened for `mux16hdb-2cc589704c`. The same job resumed on its original **Cline → openai/gpt-6.1-sol** connection, with no duplicate job/provider substitution, original-branch application, push or deployment. The live HTTP/rendered snapshot showed running/planning, the retained interrupted planner run, a new active planner run, observed cost updates and zero page errors; the screenshot was inspected at `.autonomy\validation\live-job-desktop.png`. Historical run billing reconciled to approximately $0.5066 instead of the original unobserved $0. Original Range Draft worktree remained clean. This verifies recovery and live tooling telemetry, **not completion or acceptance of the Range Draft scanner**.

## Development MCP stack

Context7, Exa, Playwright, Chrome DevTools, Serena, GitHub and the disabled shadcn server passed startup/tool-discovery verification. Context7 anonymous library lookup passed. Playwright and Chrome DevTools exercised real localhost pages and saved screenshots. Serena activated a Python fixture and resolved a function through its language server. GitHub account authorization was not attempted; optional remote service accounts are not connected. See `mcp-stack\verification.json` and `mcp-stack\STACK.md`.

The separate MCP dependency directory reports seven high-severity shadcn-chain package findings rooted in an unresolved upstream braces advisory; shadcn stays disabled. This does not contradict the zero findings in the separate autonomy-runtime package directory. Bundled/native/Python code is not covered by that npm audit.

## Neon supervisor conversation window · October 6, 2026

- Implemented the chat-first viewport-fit dark window, violet supervisor/cyan worker constellation, active-state pulses and handoff animation, pinned composer, total reported cost, worker paging, history paging, and optional evidence/cost dialogs. Paused/completed nodes stop animating; reduced-motion disables all animation.
- Added persisted short supervisor updates, validated model replies and task-specific directives, question/choice handling, serial chat interpretation alongside workers, conversation-only replies while paused, safe pause-and-redirect, explicit resume after answers, rephrasing failed messages, queued concurrent-worker questions and answer-context persistence. Late directives cannot pass final acceptance without an implementation/integration turn followed by checks/review. Native tool activity and call numbers provide honest fallbacks; stale public summaries are not presented as a current-call summary. Private reasoning/tool inputs are not exposed.
- Final `npm run check`: **27 modules**, exit 0. Final `npm test`: **49 passed, 0 failed, 0 skipped**, exit 0, approximately 82.1 seconds. Evidence: `.autonomy\validation\neon-final-tests.log`.
- Durable browser tests use isolated Microsoft Edge and real detached fake-agent supervisors. They cover pause/stop/resume, questions and button answers while paused without launching workers, subsequent explicit resume and delivery, persistence/cost reconciliation, chronological chat after resizing, worker/history paging, draft preservation, visible composer/controls, metadata spacing, keyboard tabs and reduced motion. Regression failures were observed before the relevant fixes, including message routing, viewport overflow, overlapping metadata, reversed resized-chat order, missing late-directive implementation and dropped concurrent questions. An intermediate selector test timed out; only its exact test-owned Node process was stopped, then the full suite passed.
- Playwright inspected rendered active screenshots at 1320×900 and 390×844, and checked viewport/composer/control fit at 320×568, 768×600 and 900×600. Screenshots: `.autonomy\validation\neon-working-desktop.png` and `.autonomy\validation\neon-working-mobile.png`. Completed-state screenshots were also inspected. Isolated preview fixtures are synthetic, not evidence of paid-model quality.
- Chrome DevTools Lighthouse snapshot: **accessibility 100, best practices 100, SEO 100, agentic browsing 100; 29 passed audits, 0 failed**. Visible-name mismatches discovered by an intermediate audit were corrected using natural button content. Final report: `.autonomy\validation\neon-lighthouse.json`. Playwright console: **0 warnings, 0 errors**. This snapshot does not audit performance or real assistive-technology use.
- `npm audit --omit=dev`: **0 vulnerabilities** for the root runtime package; separate MCP/native/Python caveats above still apply. No frameworks or dependencies were added.
- The old local window host for `mux16hdb-2cc589704c` was refreshed and the application reopened. Authenticated status returned HTTP 200 with the new chat/question API and **paused** state. Provider/model remains **Cline → openai/gpt-6.1-sol**, supervisor PID null, two historical runs unchanged. No resume, inference, apply, push or deployment occurred.

**Unavailable verification:** real paid-model conversational interpretation/quality and willingness to publish public update artifacts were not live-tested. Tests use the deterministic fake agent; no model credits were spent. Conversation interpretation is explicitly billed to the fixed job connection and counted in the existing ledger/limits. Worktree/scratch isolation remains a convention, not an OS sandbox. Physical mobile devices and real screen-reader testing remain unverified.