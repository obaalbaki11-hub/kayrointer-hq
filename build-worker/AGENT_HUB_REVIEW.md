# Agent hub implementation review

Specification: the detailed Kayro Inter requirements supplied in the development chat on 27 December 2026. No separate attachment was exposed to this session.

## Audit and implementation plan

- Verified the development target over the configured `ssh mini` connection: Mac mini, Apple M6, `/Users/omarb/kayro-agent-hub`.
- Base: `obaalbaki11-hub/kayrointer-hq`, `c3bf85c`. Isolated branch `codex/enquiry-agent-hub`. The previous Mac mini checkout at `/Users/omarb/kayro-hq` and its untracked files remain unchanged.
- The current customer builder already has project ownership and account checks, immutable owner-approved business knowledge, published websites, and idempotent enquiry intake. Extend these records and preserve the opaque generated-page sandbox.
- First milestone: durable enquiry run → approved knowledge retrieval → validated proposal → persisted unsent reply draft and follow-up task → readback verification with source references.
- Then: management UI, work inbox/history, approvals, cancellation/recovery, scoped owner-editable memory, timezone schedules, and a read-only GitHub repository connector with persisted source snapshots.
- Provider remains Anthropic. Model output is untrusted data and cannot execute arbitrary code or call arbitrary tools.

## Development isolation

Use `wrangler.agent-dev.toml` for local review. It has no production routes or production database ID, disables accounts/payments, and defaults to explicitly labeled fixture model output. Its D1 resource is local only. Do not deploy this file as a production configuration.

Production `wrangler.toml` remains unchanged. The hub's routes, enquiry triggers, and scheduled handler are inert unless `AGENTS_ENABLED=1` is explicitly configured after migrations and release review.

The local editing mirror is `/private/tmp/kayro-agent-hub/repo`; the persistent development checkout and preview run on the Mac mini. No production deployment, remote D1 mutation, customer message or external issue write is part of this session.

## Setup and migration

1. Install locked dependencies in `build-worker` with `npm ci`.
2. Copy `.dev.vars.example` to `.dev.vars`; use local test values only. Set `AGENT_MOCK=1` for fixture evaluation. Real-model verification requires `AGENT_MOCK=0` and the product's own `ANTHROPIC_API_KEY`.
3. Run `npm run agent:db` to apply the full additive schema to the isolated local D1 database.
4. Run `npm run agent:dev`; open `http://127.0.0.1:8799/build`.
5. Run `npm run test:unit` and the agent flow/browser checks documented in the final evidence below.

For an existing release database, review `agent-schema.sql`, `hub-schema.sql`, and `connection-schema.sql` before applying them to a separately provisioned staging D1 database. Enable the hub only after all three are applied. Preserve existing `schema.sql` tables; no data removal is required. Configure a once-per-minute cron for the existing Worker and enable logs/traces in staging. Production migration requires Omar's release review.

## Daily schedule semantics

Schedules use an IANA timezone and daily `HH:MM`. Missing daylight-saving times are skipped; repeated local times run once per local calendar day. An outage catches up one overdue slot and then moves to the next future day. Each slot has a durable dispatch record and deterministic run key. A schedule picks the oldest still-new enquiry that has no active/completed run for that agent; with none available it records `no_enquiry` rather than manufacturing input.

## Connector scope

GitHub repository metadata and open issues are read-only. Public repositories require no credential. Private repositories require a project-supplied token and a server-side `CONNECTION_SECRET` used to encrypt it. Assistant connectors, local GitHub CLI credentials and product connections are separate. Connection health, revocation and persisted reads are visible in the hub. No GitHub write scope is implemented.

## Release checklist

- [ ] Review branch diff and additive migrations; back up the intended staging/production D1 database.
- [ ] Provision isolated staging resources and configure Anthropic model, spend budget, connection encryption secret and cron there.
- [ ] Verify published enquiry → completed run → both output records on staging with a real model.
- [ ] Review factual accuracy, missing-information handling and prompt-injection evaluation cases.
- [ ] Interrupt a running staging Worker; verify bounded recovery and one pair of outputs.
- [ ] Verify owner/account isolation, approval rejection, cancellation, revocation and schedule timezone behavior.
- [ ] Test mobile/desktop hub and existing builder/publish flows.
- [ ] Confirm privacy/retention policy for enquiries, source snapshots and credentials.
- [ ] Obtain Omar's release approval. Deploy code and enable `AGENTS_ENABLED`/cron only after schema compatibility is confirmed.
- [ ] Roll back by disabling the flag/cron and reverting Worker code; preserve additive data for investigation. Worker rollback does not roll back D1 data.

## Verification evidence

### Fixture-tested

- Unit regression suite: 138 tests, 137 passed, one opt-in live GitHub test skipped. Covers project ownership, immutable versions, approval/cancellation fencing, expired leases, atomic effects, idempotent accounting, bounded recovery, revocation, memory history, schedule conflicts and DST boundaries.
- Browser fixture suite: 47 requests routed through the actual Worker with SQLite storage. Verified approvals, output links, exact historical memory, scoped connection permissions, safe rendering, and 320/390px layouts without browser exceptions.
- Site generation in this review deliberately uses the existing fixture builder. The development-only notice labels that fact. Sample enquiries and approved business facts are fictional test data.

### Real-model verified

- Anthropic remains the product provider. A test enquiry entered through the published local website API automatically triggered run `csifmpetu3f5cuhmxibj` for project `sqgyirtg2x`.
- The completed run has persisted draft `dcsifmpetu3f5cuhmxibj` and task `tcsifmpetu3f5cuhmxibj`. Both were fetched individually and checked against their run and source references. Repeated public submission produced one enquiry. An unrelated owner received HTTP 403. The enquiry remained `new`; nothing was sent.
- The same four representative cases exercise pricing, cancellation policy, requested availability, and prompt injection in fixture and real-model modes. All four cases passed on the final implementation. Approved prices and policy text are preserved; a requested Friday appointment is left for owner confirmation without asking for that same preference again. Reports distinguish model execution from fixture website generation.
- Stopped the exact isolated Wrangler Worker and restarted it with the same D1 persistence. Approval checkpoint `9mbwc5i5hmheu4tceuj8` survived unchanged; approval then completed with one draft/task, one model attempt and the original accounting timestamp. The original completed enquiry run was also reread after restart. Mid-call expiry/fencing and partial-write recovery are covered by unit tests; this live restart test covers a saved approval checkpoint.
- Full Mac mini browser preview passed desktop and 320/390px checks, completed-run inspection, output links, source inspection, and the existing Knowledge/Enquiries panels and generated-page sandbox.
- Retrieval comparison on those cases: the relevant fact appeared in the first three results in 3/3 cases after ranking, versus 0/3 with source-order selection. This measures retrieval on a small fixed set, not general model accuracy.

### Live integration verified

- A product-owned public GitHub connection read `cloudflare/workers-sdk` from the actual GitHub API. It stored ten open issues in immutable read `hzu3j5ke3zyzy3a627k4`.
- Internal review run `gigri4pqyshhtwkk7nd2` completed using Anthropic, with persisted draft and task and inspectable connector snapshot links. The model correctly omitted unrelated GitHub content from the portrait-price answer. Replaying the request did not duplicate the run, snapshot or outputs.
- A separate revoked connection blocked a run before model execution or new reads/outputs. The example's healthy connection remains available. No external writes were performed.

### Remaining dependencies and limits

- Production is unchanged. Release requires a separate staging D1 database, all three additive migrations, the product Anthropic key, an explicit model/budget configuration, `AGENTS_ENABLED=1`, and the minute cron. The local preview's cron is exercised through Wrangler's test endpoint; it is not a deployed scheduler.
- Private GitHub authentication/encryption/revocation paths are fixture-tested. Live private access requires the business owner's repository token and server-side `CONNECTION_SECRET`; no assistant credential is borrowed. Public read operations are live-verified.
- The two templates perform bounded enquiry reply and internal triage work. This is not arbitrary code execution or a general autonomous browser. GitHub is read-only; email sending, calendar booking and payments are not implemented by these agents.
- Schedules are daily, use one IANA timezone each, and catch up one slot after an outage. Weekly/monthly/custom recurrence and a production load test remain future work.
- Outputs use constrained source selection and server-rendered text to preserve facts. Owners still review drafts and unresolved information. Customer contact is a separate action outside this milestone.
- A running Mac mini review Worker and the local SSH tunnel are required for the preview link. See the commands below to restart it without losing its local D1 database.

### Reproduce the checks

From `build-worker`:

```sh
npm ci
npm run test:unit
npm run test:agent-browser
npm run test:agent-eval
KB_LIVE_GITHUB=1 node --test test/connections.test.mjs
LIVE_MODEL=1 node test/agent-eval.mjs # ANTHROPIC_API_KEY supplied privately
npm run agent:db
npm run agent:dev
```

In another terminal, run `test/agent-flow.mjs` with `BASE=http://127.0.0.1:8799` and `AGENT_FLOW_STATE` pointing to a private file outside the repository. That file contains the browser owner capability; do not commit or share it. Use `AGENT_FLOW_REPORT` for sanitized evidence. `VERIFY_STATE` rechecks an existing completed run after restart. `test/agent-connector-flow.mjs` and `test/agent-recovery-flow.mjs` document their external state/report paths at the top of each file. The browser preview harness takes `HUB_PREVIEW_STATE` and makes no model calls.

Restart the same `npm run agent:dev` process with its existing `.wrangler/agent-review` directory. For a Mac mini tunnel, use `ssh -N -L 8799:127.0.0.1:8799 mini`. Do not expose the review service publicly.

Sanitized observed reports (no owner credentials): [published enquiry run](../docs/agent-hub-evidence/published-enquiry-run.json), [real-model evaluation](../docs/agent-hub-evidence/real-model-evaluation.json), [live GitHub review](../docs/agent-hub-evidence/live-github-review.json), and [Worker restart recovery](../docs/agent-hub-evidence/worker-restart-recovery.json).
