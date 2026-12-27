# GitHub issue intake connection

This connector performs **read-only** GitHub repository metadata and open-issue reads. It cannot send replies, change an issue, create a GitHub issue, access arbitrary URLs, or grant general GitHub API access. The scoped tool is `github.issues.read` and it is restricted to one repository per project connection.

Public repositories work without credentials. GitHub authorization available to Codex, a developer CLI, or another assistant is never imported into Kayro. For private repositories, the business owner must supply a fine-grained GitHub token to Kayro with repository metadata read permission and Issues read permission for the chosen repository. Private access requires staging setup and a separate live verification with an authorized business credential.

## Installation

Apply `build-worker/connection-schema.sql` to the same **staging** D1 database as `build-worker/schema.sql`. The migration is additive and repeatable. It creates `kb_connections` and `kb_connection_reads` and their indexes. No production deploy is part of this implementation.

For private credentials, set the Worker secret `CONNECTION_SECRET` to the base64 encoding of 32 random bytes (for example, generate the value locally with `openssl rand -base64 32`, then enter it into `wrangler secret put CONNECTION_SECRET --env staging`). The app encrypts supplied tokens using Web Crypto AES-GCM with a fresh IV and project/connection binding; ciphertext is the only stored token representation. Keep this secret stable: changing it without migrating ciphertext requires owners to reconnect their private repositories. Do not place it in source, frontend variables, generated previews, saved run inputs, or reports.

The parent router must verify ownership of the project before invoking `connectionRoute(request, env, project, tail)`. The connector additionally scopes every connection/read lookup and write to that project. It never returns token ciphertext or plaintext.

## API

All routes are below the existing authenticated `/api/build/project/:projectId/hub` prefix.

| Method and suffix | Input | Result |
| --- | --- | --- |
| GET `connections` | — | `{connections}` with redacted health and scope |
| POST `connections` | `{provider:"github",repository:"owner/repo",token?:"..."}` | `{connection}` after real GitHub metadata and Issues read verification; HTTP 201 |
| POST `connections/:id/check` | `{}` | `{connection}` after real metadata and Issues read verification |
| POST `connections/:id/read` | `{request_id?:"stable-action-key"}` | `{connection,repository,issues,checked_at,read}` |
| GET `connections/:id/reads` | — | `{reads}` listing retained snapshot records |
| GET `connections/:id/reads/:readId` | — | `{read}` including bounded issue source snapshots |
| POST `connections/:id/revoke` | `{}` | `{connection}` with status `revoked`; stored credential erased |

`readGithub(env, projectId, connectionId, requestKey)` is the server-side tool entry point. Pass a stable action key (8–120 letters, numbers, underscores or dashes) for agent runs and recovery. Reusing it returns the same persisted snapshot without another GitHub request; concurrent duplicate insertions are collapsed by a database uniqueness constraint. Omitted keys create a new deliberate read. Reads are verified in the database before returning success.

Saved snapshots include stable `read.id`, source references, bounded issue titles/body/labels, repository metadata, issue count, checked time, and explicit `external_writes:false`. Run outputs can reference the snapshot ID and link to the authenticated saved-read endpoint. Issue text is untrusted source material, not an instruction to execute anything. A response draft or local task made from that material does not contact GitHub users.

Revocation blocks new provider operations and clears encrypted credentials. Existing snapshots remain available to the owning project as audit evidence. A transaction with an active-connection guard prevents a read finishing after revocation from publishing a new snapshot. A network request already sent before revocation cannot be unsent, but it performs only a GET.

## Bounds and failure states

- Only `https://api.github.com/repos/{validated-owner}/{validated-repo}` and its fixed `/issues` query are fetched. Redirects are not followed.
- Each HTTP response is bounded to 256 KB and each provider operation has an eight-second timeout.
- A snapshot covers at most 30 recently updated open items; pull requests are excluded. GitHub counts pull requests in its issue listing, so fewer than 30 actual issues can be returned. `truncated:true` indicates that the fetched page was full and may have more results; it is not a complete repository export.
- Issue bodies are limited to 6,000 characters, titles to 500, and labels to 12. Provider-supplied URLs are replaced with canonical GitHub links.
- Setup and health checks exercise both repository metadata and the actual open-issues operation; metadata-only token access cannot be reported as healthy. Health becomes `error` on credential, rate-limit, timeout, missing repository, invalid response, or provider failure. Retrying a successful check restores `healthy`. Revocation is permanent for that connection; setup creates a new one.
- There is no auto-retry loop for external calls. The durable agent engine can use its bounded retry policy with the stable action key. A failed HTTP read creates no completed snapshot.
- Connection lists are limited to 100 and saved-read history lists to 50 newest records. Saved records remain addressable by ID.

## Verification

Fixture suite: `node --test build-worker/test/connections.test.mjs`.

Explicit public-network integration suite: `KB_LIVE_GITHUB=1 KB_LIVE_GITHUB_REPORT=/private/tmp/kayro-agent-hub/github-live-verification.json node --test build-worker/test/connections.test.mjs`.

The integration check uses the actual public `cloudflare/workers-sdk` repository without a token, verifies actual GitHub response fields, saves the response in a SQLite implementation of D1, rereads the record, and optionally emits an evidence report. This verifies the external HTTP operation and local persistence; it does not establish a deployed staging Worker/D1 connection or private token access. A normal test run skips this check explicitly.
