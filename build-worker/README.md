# Kayro Build

Prompt-to-live-preview builder for kayrointer.com. A visitor describes a business on `/build`, a page
assembles section by section in a sandboxed preview, they edit it by chat or by clicking on it, share it at
`/p/{id}`, and press **Make this real** to have Kayro build it (AED 500 refundable deposit through Stripe)
or to join the AED 99/month self-serve plan.

The existing builder runs on the `kayro-build` Cloudflare Worker. Account sign-in and website publishing
are separately gated by `ACCOUNTS_ENABLED` and `PUBLISHING_ENABLED`. Publishing is enabled in the release
configuration; accounts remain disabled until the verified Resend key is stored in the Worker.

## Accounts and published websites

Email sign-in links existing browser projects and, when present, that browser's wallet to the account.
Linked projects and credits can be recovered on another device; existing browser tokens continue to work
for projects that were not linked. Sign-in requires a configured `RESEND_KEY`. Login links expire after
15 minutes and can be used once.

The sign-in link opens `build/auth-callback.html`, which loads no analytics or third-party resources and
removes the token from the address before verification. Sessions use host-only HttpOnly cookies and
state-changing account requests require the same origin. Browser scripts on the builder's origin still
have access to authenticated API responses; third-party scripts there remain part of the trust boundary.

Website projects can publish a selected saved version at a stable `/s/{id}` address. Edits remain drafts
until republished. The owner's Enquiries panel shows messages sent through the published site's built-in
contact form and lets them filter or mark enquiries New, Contacted or Closed. Status updates are saved
across sessions and reject stale changes. Form retries reuse a submission key, so a lost response does not
create a duplicate. The generated site runs in an isolated frame; generated scripts do not run on the published
site. Tabs, booking, checkout and other generated interactions are previews, not live functionality.
Only website projects may be published. Review all generated business details before publishing.
Taking a website offline disables its public page and enquiry submissions; republishing restores the
same address. Saved versions and previous enquiries remain available to the owner.

Themes must use a literal `tailwind.config` containing only `theme.extend.colors` and `fontFamily`.
Unsupported expressions are rejected before an existing publication is changed.

## What it builds

The planner selects a service and the generator follows its playbook (`src/prompts.js`): **website**, **app**,
**ai_agent**, **erp**, **clipping**, **brand** or **game**. These are generated previews. Apps, agents and
ERPs use an app layout; **audit** requests are sent to `/audit` and build nothing. The preview can depict
workflows and controls, but it does not establish the external services those workflows would need.

For a website or AI-agent project the owner can open **Test assistant** in the builder. This sends questions to a
real model through an owner-authorized route and uses saved business knowledge and the original brief for facts.
Conversation history is limited and held in the browser's memory for that project; each completed reply
uses one change from the normal allowance. Answers can still be wrong, so the owner should check them.
The test has no live tools or integrations: it cannot send messages, access a calendar, confirm bookings,
take payments or update records. It is not a customer-facing agent or a public agent execution backend.
`KB_MOCK=1` returns an explicitly labelled mock notice, not a real AI response.

## Business knowledge and website checks

**Business knowledge** stores owner-approved facts, notes, pasted source text and project decisions.
Every accepted save creates a revision; concurrent saves are rejected with a reload option and the unsaved
form stays intact. The current revision accompanies subsequent edits, project questions, quality review,
repair and assistant replies. Explicit saved facts take precedence over old briefs, plans and chat.
Knowledge stays private to the project owner. It does not automatically rewrite the published website:
ask the builder to update the draft, review it and republish. There is no public customer assistant yet.

**Check website** renders the exact saved version using the same publisher, in isolated Chromium contexts
at 1440px and 390px. It checks rendering, horizontal overflow, internal navigation, native contact-form
validation and the form's success UI. Results are stored against that version. **Fix these issues** sends
the recorded failures to the usual paid/free edit pipeline; changed versions require a new check.
Model review and browser results remain separate. These checks do not certify accessibility, every
workflow or external integrations. Coverage is bounded to four pages, 30 internal links per page and
three visible link clicks per page. Check execution is limited to ten attempts per project per hour and
60 across the service per hour, with one active check per project.

The check browser only loads the rendered page, the exact Tailwind CDN script and Google font assets.
Form POSTs receive an intercepted test response and **never create real enquiries**. Database persistence,
duplicate prevention, ownership and account recovery are verified separately by integration tests.
No Browser Run binding, a disabled flag, or a provider failure never produces a passing result.

Before deployment, apply `schema.sql` to D1; it is additive and safe to repeat. Activate publishing with
`PUBLISHING_ENABLED=1` and the `/s/*` Worker route. Activate accounts only after verifying the Resend
sending domain and securely setting `RESEND_KEY`, with `ACCOUNTS_ENABLED=1` and the correct `EMAIL_FROM`.
Managed browser checks use the `[browser]` binding in `wrangler.toml` and
`BROWSER_CHECKS_ENABLED=1`. Confirm a real managed-browser check before announcing it live.
`BROWSER_CHECKS_ENABLED=0` is the immediate kill switch. Existing published websites and stored enquiries
continue to work when browser checks are disabled.

Validation commands: `npm run test:unit`, `npm run test:browser` (local Chromium; install with
`npx playwright install chromium`) and `npm run test:flow` against a disposable local mock Worker only.
The flow script must never run against production: it exercises lead/email/payment/webhook paths.

## Free use and paying

Free per visitor per day (IP and device each counted): 3 new previews and 3 changes. Inline text edits are
free. After that the builder shows a paywall with two Stripe Checkout options (AED, live keys in production):

- **Pack**: AED 19 once, 20 changes and 2 new previews, never expire.
- **Plan**: AED 99 a month, 300 changes and 30 new previews each month, cancel any time (it runs to the end
  of the paid month).

Credits live in a wallet tied to the browser (`src/wallet.js`; token in localStorage, header `X-KB-Wallet`).
The wallet is created before Checkout and its id rides in the session metadata, so the webhook credits it
even if the visitor never comes back; the page also claims the session on return. Each session credits once.
The plan's month rolls over lazily: when it ends, the Worker asks Stripe whether the subscription renewed.
Prices and allowances are the `PACK_*` and `PLAN_*` vars in `wrangler.toml`. Once a wallet is linked to an
account, that account can use its credits on another device. Wallets are never silently merged.

## How it fits together

```
kayrointer.com (GitHub Pages)          Cloudflare Worker "kayro-build" (this folder)
  build.html  build/app.js   ──fetch──▶  /api/build/*   Claude (server-side), D1, Stripe, Resend
  build/doc.js build/frame.js            /p/{id}        public share page
                                          /s/{id}        published website and enquiry form
  index.html (hero box, nav link: shown only when /api/build/config says enabled)
```

- **`build/doc.js`**: the page document (JSON: head plus pages of sections), the streaming parser for the
  model's marked output, edit operations (patch/replace/insert/remove/move/head/page-add/text), the renderer,
  and a small HTML scanner. Shared by the browser and the Worker.
- **`build/frame.js`**: the runtime inside the preview iframe: skeleton while building, live section
  updates, link and form handling, hover outline, click to select, double-click to type.
- **`src/prompts.js`**: the system prompts (quality bar, output contract) and the JSON schemas for
  planning and edit routing.
- **`src/ai.js`**: Claude calls, including strong-model structured planning and review, fast-model routing,
  generation, edits and context-aware project answers. Strong-model requests support server-side refusal
  fallback. System prompts are cached. Calls record tokens and estimated cost in `ai_calls`.
- **`src/assistant.js`**: bounded inputs and owner-only assistant test, grounded in saved knowledge and the original brief;
  it has no external tools.
- **`src/planning.js`, `src/quality.js`, `src/build-quality.js`**: bounded requirement plans, structural
  checks, automated review and at most one quality-repair attempt.
- **`src/index.js`**: routes, SSE streams, versions, shares, leads, Stripe Checkout and webhook.
- **`src/account.js`**: one-use email links, sessions and project/wallet ownership.
- **`src/publish.js`**: published versions, trusted contact form and project-scoped enquiries.
- **`src/limits.js`**: Turnstile then a signed 24 h pass, per-IP and per-device daily limits, the daily
  spend cap.

### The generation pipeline
1. `POST /api/build/generate` checks the pass, the limits and the spend cap, creates the project and sends
   its id and owner token at once.
2. The strong model creates a bounded brief covering supplied facts, requirements, workflows, integration
   boundaries, visual direction and sections. The browser shows a skeleton while the plan is made.
3. The strong model streams `<!--kb:head-->` and `<!--kb:section-->` blocks into the preview. The worker
   checks the result against structural requirements and, when enabled and budget permits, asks a model to
   review the brief and result. At most one quality-repair attempt is made, with a final assessment.
4. The saved version carries its review status. A known incomplete draft is saved without consuming the
   preview allowance. Automated review can miss problems and is not a browser test or guarantee.

Edits: the fast model routes the message (small, large, answer or refuse); the chosen editor receives the
original brief, plan, recent conversation and appropriate document context. Failed operations become issues
for the same single bounded quality-repair attempt, when review is enabled and budget permits. Project
questions use a context-aware answer path without changing the document, and a completed answer uses one
change from the allowance. Inline text edits are saved without an AI call as a `text` op that only allows
text and inline tags.

The current configuration uses higher effort for planning, generation and edits, medium-effort review and
standard speed for the strong model (`STRONG_FAST_MODE=0`). This trades response time and potentially
higher total model usage for more detailed planning and checking. A synthetic live check took 218 seconds and about $0.81 before a capability-contract correction; a
follow-up review/repair of that draft took 70 seconds and about $0.39. These are individual development
runs, not latency or quality benchmarks. See [AI_QUALITY_CHECK.md](AI_QUALITY_CHECK.md).

## Historical measurements (8 Dec 2026, local, old fast-mode pipeline)

These numbers describe the earlier implementation, before strong-model planning, review and bounded repair.
They are not measurements or estimates for the current pipeline.

| | Time | Cost |
|---|---|---|
| Plan (Haiku) | 3–4 s; the neutral skeleton shows at once, the branded one when the plan lands | $0.0003 |
| New page (Opus, fast mode) | first section 8–18 s, full page 34–54 s (one run stalled at 80 s, an API hiccup) | $0.47–0.78 |
| Small edit (route + Haiku patch) | 3–5 s | $0.0003–0.002 |
| Large edit (route + Opus) | about 8 s for a new section | about $0.26 |

The old pages were 25–35 KB of Tailwind HTML, about 12,000–18,000 output tokens. The earlier comparison of
standard and fast mode also predates the new planning and review calls; it does not predict current totals.

Pages use no photos. Random placeholder photos (picsum) put a frog on a café's hero and a laptop on a
dental portal, so the prompt now builds visuals from the product's own UI, quiet CSS art and designed tiles
(material-toned gradients with names or initials). `KB_DEBUG=1` logs stream timings per block.

## Run it locally

```bash
cd build-worker
npm install
cp .dev.vars.example .dev.vars        # KB_MOCK=1: a built-in sample page, no Claude calls, no cost
npm run db:init                       # local D1 tables
npm run dev -- --host 127.0.0.1:8798 --upstream-protocol http
```

Open `http://127.0.0.1:8798/build`. The host options keep local cookie sign-in and origin checks on
the local address instead of the production route. For local email sign-in, also set
`ACCOUNT_ORIGIN=http://127.0.0.1:8798` in `.dev.vars`.

With `KB_MOCK=0` and an `ANTHROPIC_API_KEY` in `.dev.vars`, it calls Claude for real.
`?admin=<ADMIN_TOKEN>` once in the browser skips the visitor limits (stored in that browser).

## Environment

| Name | Where | What |
|---|---|---|
| `BUILD_ENABLED` | var | `1` turns the builder on. Off: `/build` says "opens soon" and the homepage hooks stay hidden. |
| `SELF_SERVE_ENABLED` | var | `1` sends "Build it yourself" to a Stripe subscription; `0` collects early-access emails. |
| `ACCOUNTS_ENABLED` | var | `1` enables email accounts after `account-schema.sql` and Resend are configured. |
| `PUBLISHING_ENABLED` | var | `1` enables publishing after `publication-schema.sql` and the `/s/*` route are configured. |
| `ACCOUNT_ORIGIN` | var | Optional canonical origin used for sign-in links; otherwise `SITE_URL`. |
| `MODEL_STRONG`, `MODEL_FAST` | var | `claude-opus-5-5`, `claude-haiku-5-5` |
| `PLAN_EFFORT`, `GEN_EFFORT`, `EDIT_EFFORT` | var | strong-model effort; configured to `high` |
| `REVIEW_EFFORT`, `ASSISTANT_EFFORT` | var | review and assistant effort; configured to `medium` |
| `AI_REVIEW_ENABLED` | var | `1` enables model review and a bounded quality-repair attempt when budget allows |
| `STRONG_FAST_MODE` | var | `1` enables fast mode on the strong model; the current configuration uses standard speed (`0`) |
| `ANON_GEN_LIMIT`, `ANON_EDIT_LIMIT` | var | 3 and 3 a day, counted per IP and per device |
| `DAILY_SPEND_CAP_USD` | var | after this, new work pauses with a "leave your email" state |
| `MAX_OUTPUT_CHARS` | var | hard stop for one answer (160,000) |
| `LEAD_TO`, `EMAIL_FROM`, `SITE_URL` | var | lead emails and links |
| `ANTHROPIC_API_KEY` | secret | Claude API key |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | secret | Cloudflare Turnstile (test keys in `.dev.vars.example`) |
| `PASS_SECRET`, `IP_SALT` | secret | long random strings |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | secret | `sk_test_…` and `whsec_…` until launch |
| `STRIPE_PRICE_SELF_SERVE` | secret | price id of the AED 99/month plan |
| `RESEND_KEY` | secret | sends lead emails; without it they are only logged |
| `ADMIN_TOKEN` | secret | header `X-KB-Admin`: skips limits, opens `/api/build/admin/summary` |
| `KB_MOCK`, `KB_MOCK_DELAY`, `KB_DEBUG` | dev only | sample website or agent workspace instead of Claude; ms between streamed chunks; stream timing log |

## Tests

```bash
npm run test:unit                     # document, account, publishing and browser-helper tests
npm run test:flow                     # existing full flow against the running mock dev server
```

The flow test covers prompt, streamed preview, owner checks, small and large chat edits, a question,
an inline text edit and its sanitising, restore, share page (sandbox, CSP, noindex, 404), lead, checkout,
a signed and a forged Stripe webhook, the safety refusal, the daily limit and analytics events.

**Deposit in Stripe test mode:** put `sk_test_…` in `.dev.vars`, run
`stripe listen --forward-to 127.0.0.1:8798/api/build/stripe-webhook`, copy its `whsec_…` into `.dev.vars`,
restart `npm run dev`, then `WAIT_FOR_PAYMENT=1 STRIPE_WEBHOOK_SECRET=whsec_… npm run test:flow` and pay
the printed Checkout link with card `4242 4242 4242 4242`.

## Staging

The same Worker also answers on its workers.dev address (the whole site plus the builder, `noindex`).
The admin link for it and other local-only values live in the gitignored `build-worker/.staging.env`.
Redeploy with `npm run site && CLOUDFLARE_ACCOUNT_ID=<account id> wrangler deploy`.

## Deploying (only on Omar's go-ahead)

For an existing installation, first review and apply `account-schema.sql` and `publication-schema.sql`
to the intended database. Confirm the Resend sender, `SITE_URL`/`ACCOUNT_ORIGIN`, route ownership and
isolated staging resources, then enable the new flags only after testing. The `/s/*` route in
`wrangler.toml` must point at this Worker for published links to work. A Worker rollback does not undo D1
changes. The original setup steps below are for a new installation, not an instruction to create another
production database.

1. `wrangler d1 create kayro_build`, paste the id into `wrangler.toml`, then
   `wrangler d1 execute kayro_build --remote --file=schema.sql`.
2. `wrangler secret put …` for each secret above.
3. `npm run site && wrangler deploy`: staging on `kayro-build.<account>.workers.dev` (the whole site plus
   the builder, noindex). `BUILD_ENABLED` stays `0` there until tested; `?admin=` works meanwhile.
4. Production: merge the branch (GitHub Pages serves `build.html` at `/build`), configure the routes in
   `wrangler.toml` (`kayrointer.com/api/build/*`, `kayrointer.com/p/*`, `kayrointer.com/s/*`), set `BUILD_ENABLED=1`,
   `wrangler deploy`. Add the Stripe webhook endpoint `https://kayrointer.com/api/build/stripe-webhook`
   (event `checkout.session.completed`) in the Stripe dashboard.

The Worker needs the Workers Paid plan: a generation streams for up to a minute and parses as it goes,
which is beyond the free plan's CPU limit.

## Analytics

Events go to the `events` table (and `window.dataLayer` if one exists): `prompt_submitted`,
`preview_completed` (with time to first section and total time), `edit_made`, `inline_edit`,
`share_created`, `make_real_clicked`, `lead_submitted`, `deposit_started`, `deposit_paid` (from the
webhook), `version_restored`, `limit_reached`. `GET /api/build/admin/summary` with `X-KB-Admin` lists
recent leads, daily spend and event counts.
