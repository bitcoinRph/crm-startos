# Environment

Setup, DB commands, Google Cloud and the `vercel env pull` hazard: `docs/setup.md`.

## One `.env`, at the repo root

`.env.example` **is the documentation** — every variable the repo reads, with a note,
and nothing that is not read. `packages/env` walks up to the workspace root and reads
`.env`, then `.env.local` on top.

- **Real environment variables always win** — the loader never overwrites
  `process.env`, so Vercel/Docker/CI takes precedence.
- **Never add a per-package `.env`.** Four once existed with duplicate
  `DATABASE_URL`/`BETTER_AUTH_SECRET`; when they drifted the API minted a cookie the
  app could not verify and the browser bounced between `/sign-in` and `/` forever.
- **The root marker is a `package.json` declaring `workspaces`** — stopping at the
  first `turbo.json` resolves the API's root to `apps/api`.

## A new variable has three homes, not two

`.env.example` and — if the API reads it — `env.validation.ts` are the two people
remember. The third is **`globalPassThroughEnv` in the root `turbo.json`**, and it is
the one that bites: Turborepo hides an undeclared variable from every task it runs, so
a deployment that sets the variable perfectly still hands the code `undefined`, and
nothing anywhere says so. That is how `MICROSOFT_CLIENT_ID` shipped with the sign-in
button quietly missing. **`passThroughEnv`, never `env`** — a secret in `env` is a
cache key, which means a cache miss on every rotation and the secret in the cache
metadata. The root file's comment has the whole account.

## Required

`DATABASE_URL`, `BETTER_AUTH_SECRET`, `ALLOWED_SIGN_IN`. Everything else has a
localhost default or is genuinely optional.

**`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`** are the sign-in button *and* the
Gmail/Calendar sync — optional, so an SSO-only install needn't create a Google project,
but **set together or not at all** (`packages/auth/src/env.ts` throws on one).

**`MICROSOFT_CLIENT_ID` + `MICROSOFT_CLIENT_SECRET`** are the same bargain for Entra
ID: the other sign-in button *and* the Outlook mail sync, one app registration, the
same pair rule. **`MICROSOFT_TENANT_ID`** defaults to `common` and is the only one of
the three that is genuinely optional on its own — set it to your tenant's GUID to
refuse other tenants at Microsoft instead of at `ALLOWED_SIGN_IN`. There is **no
Microsoft equivalent of `hd`**: `tenantId` is the whole of it.

**Neither pair is required, but an install wants one of them or an SSO provider** —
with none, the sign-in page says so by name rather than rendering nothing.

**`PASSWORD_SIGN_IN="true"`** adds a password form for installs no identity
provider can reach — a server on a private network, where Google refuses the
redirect. Sign-up stays closed: `bun run --filter=api local-account` creates or
resets an account from `LOCAL_ACCOUNT_EMAIL` and `LOCAL_ACCOUNT_PASSWORD`, and
still refuses an address that `ALLOWED_SIGN_IN` does not admit. It is off unless
the value is exactly `true`.

**`ALLOWED_SIGN_IN`** — comma-separated whole domains or single addresses (bare
addresses exist for a solo self-hoster, where `gmail.com` would be an open door). **One
list, read by the sign-in guard *and* the sync's "which side is external" decision** —
if they drifted a colleague would be refused at the door or filed as a lead. **An empty
list fails closed.** Parsed on demand. `packages/auth/src/workspace.ts`.

## Where things are

- **`API_URL`** (`:3001`) mints session cookies and serves `/api/auth/*`;
  `next.config.ts` republishes it as `NEXT_PUBLIC_API_URL`, so one variable does both
  sides. `BETTER_AUTH_URL` is a legacy fallback.
- **Editing a file under `packages/` does not restart the API. Restart it by hand.**
  `bun --watch src/main.ts` refuses to watch outside its project directory and
  says so once at boot: `File ... is not in the project directory and will not be
  watched`. So a change to `packages/auth` or `packages/db` leaves the API
  serving the old module until someone kills it. This cost an hour once: the
  Slack OAuth scope list was correct in source and stale in the process, and
  every reconnect kept asking Slack for the old scopes.
  Running the API from the repo root fixes the watch and breaks Nest, which
  resolves its tsconfig paths from the current directory and then cannot build
  its dependency graph. There is no fix in the dev script today.
- **`API_INTERNAL_URL`** is where the app's server side fetches the API when
  that differs from `API_URL` — a container's loopback, a compose service name.
  The browser never sees it; unset, the server side uses `API_URL`.
- **`APP_URL`** (`:3000`) is also the trusted-origin and `callbackURL` allow-list.
- **Every OAuth `redirect_uri` is built from `API_URL`, never `APP_URL`.** Better
  Auth serves `/api/auth/*` at `baseURL`, and `baseURL` is `apiUrl`. A redirect
  built from `APP_URL` points at the web app, where `/api/auth/callback` does not
  exist, and the provider rejects it with "redirect_uri did not match". This is
  invisible until someone sets `APP_URL` to a tunnel or a LAN host, at which
  point the redirect silently becomes that host. `ssoCallbackBase()` is the
  pattern; `slackRedirectUri` in `auth.ts` once was not.
- **`AUTH_COOKIE_DOMAIN`** only for API and app on different subdomains of one parent.
- **`AGENT_URL`** is the agent's deployment, server-side only, and **must include the
  scheme** — validated at boot, or it throws when a task is queued instead.
- **`AUTH_COOKIE_PREFIX` is `crm`** (`@crm/auth/cookies`), set on **both**
  `advanced.cookiePrefix` in `auth.ts` and `getSessionCookie(request, { cookiePrefix })`
  in `proxy.ts` — one alone redirects every signed-in request. Better Auth's default
  collides with any neighbour on a shared parent domain, silently: sign-in completes,
  the row is written, every reader resolves `null`. **Changing it signs everybody out.**

## `IS_MARKETING` — landing page flag, off by default

`"true"` serves `app/(landing)` at `/`; anything else sends a signed-out visitor to
`/sign-in`, because the page markets *this* product.

- **Only the literal `true`** (same shape as `PRISMA_LOG_QUERIES`).
- **It decides one thing**: what a stranger at `/` sees.
- **`isMarketing()` (`apps/app/lib/env.ts`) reads per request**, so a config change
  needs no rebuild. Declared in `apps/app/turbo.json` `passThroughEnv`.

## Typed, validated env

`apps/api/src/config/env.validation.ts` runs via `ConfigModule.forRoot({ validate })`,
and lists every variable the API reads and nothing else.

- **Validation runs while `AppModule` is evaluated** — a test must set variables before
  importing it (see the dynamic `import()` in `test/auth.e2e.spec.ts`).
- **The schema is the API's, not the repo's** — `@crm/auth` and the agent read their own.

## Optional: what the agent can do

Every outside source is optional and the agent runs with none. A missing key removes a
place to look; **never an error, never throws**. `agent/lib/capabilities.ts` is the
single place that knows what is set.

| Variable | What it adds |
| --- | --- |
| `PERPLEXITY_API_KEY` | Open-web research with citations; finds a LinkedIn slug |
| `GITHUB_TOKEN` | Raises the GitHub rate limit from 60/hour |
| `BLOB_READ_WRITE_TOKEN` | Mirrors logos and photos into Blob |
| `CRM_MEDIA_DIR` | Absolute directory that keeps those pictures on the server's own disk; the app serves them at `/media/<name>`. Wins over Blob when both are set |
| `CRM_BRAND_PROVIDER` | Company brand provider: exactly `CONTEXT_DEV` or `SITE`. Unset keeps Context.dev. `SITE` has no reader and no fallback. |
| `CRM_SITE_LIVE_APPROVAL` | Owner approval record for a future live site reader. Unset by default. No value enables live reads in this build. |
| `CRM_INFERENCE_MODE` | Explicit `LOCAL` or `LEGACY_GATEWAY` selection |
| `CRM_LOCAL_INFERENCE_ALLOWED_HOSTS` | Comma-separated non-loopback hosts allowed in local mode |
| `CRM_LOCAL_INFERENCE_JSON` | Operator-managed local profile; see `local-inference.md` |
| `CRM_SECRETS_KEY` | 64 hex characters that seal each user's Codex credentials; see `codex.md` |
| `AGENT_BRIDGE_SECRET` | The rep-facing Agent panel — see `agent.md` |

`BLOB_READ_WRITE_TOKEN` is also in `env.validation.ts` and `apps/api/turbo.json`
because the API and the seed write pictures too. The Next.js app is deliberately
excluded — recognising our URL for the image optimizer needs no token.

`CRM_MEDIA_DIR` is read by the same writers **and by the Next.js app**, which serves
the files (`apps/app/app/media/[name]/route.ts`). It is in `env.validation.ts` and
`turbo.json` for that reason. Every process must see one directory, or a picture the
agent wrote is a 404 in the browser.

### Local inference

All inference variables configure the agent process only.
Deployment administrators control these values.
The API and browser do not accept mode or endpoint changes.
An empty mode disables inference.
See `docs/local-inference.md`.

### Company brand provider

`CRM_BRAND_PROVIDER` configures the agent process only.
Unset selects Context.dev and preserves its existing key and blank-field behavior.
The only accepted values are exactly `CONTEXT_DEV` and `SITE`.
Empty, lowercase, whitespace-padded, and other values select no provider.
An invalid value produces a clear boot diagnostic without logging the value.
Startup does not throw.

`SITE` has no implemented reader.
It makes no brand network calls and never falls back to Context.dev.
Its brand tasks leave new companies `PENDING` without charging the research budget.
The capability list reports the unavailable site reader and its reason.
This setting controls brand enrichment only. Context.dev person lookup remains separate.
`research_company` uses only the signed-in owner's active ChatGPT Codex connection and selected model.
It sends bounded public website text, without CRM notes, contacts, names or record identifiers.
It never falls back to Context.dev or Gateway.

The variable is documented in `.env.example` and root `turbo.json` `globalPassThroughEnv`.
The API does not read it, so `env.validation.ts` does not declare it.
`CRM_CRAWL4AI_ORIGIN` and `CRM_CRAWL4AI_TOKEN` configure the optional official Crawl4AI raw-document processor.
The origin accepts HTTP loopback only. These variables configure only the agent.
Root Turbo passes both values without using them as cache keys.
No value enables public reads. Source approvals remain empty and `target_admission_not_wired` remains unconditional.

`CRM_SITE_LIVE_APPROVAL` names an owner-approved decision record. Leave it unset.
The source approval list in `SITE_LIVE_READ` is frozen and empty.
The target guard is unavailable. Every non-fake reader remains blocked with any approval value.
No environment value selects a fake reader.
An injected fake requires an active Bun test and `NODE_ENV=test`.
Production refuses injected fakes. Setting `NODE_ENV=test` outside the test runner also refuses them.

`siteReaderAccess` checks access before every reader call.
Its readiness result names missing conditions with fixed identifiers and never includes configuration values.
The boot capability line names the missing reader, source entry, and target guard.
The public `SITE` selector remains unavailable. Company rows remain unchanged and `PENDING` after refusal.

The pure diagnostic function checks future source entries without authorizing requests.
It checks provider, reader kind, source record, exact approval-record equality, and guard self-check status.
Browser entries also require a version and a lowercase SHA-256 evidence fingerprint.
A missing health version or version drift refuses the browser policy check.
The fingerprint identifies reviewed evidence. It does not verify the installed image or operator checks.
Target-guard implementation and live health transport remain separate work. This build supplies neither control.
No test populates the shipped source approval list.

The approval variable uses root `turbo.json` `globalPassThroughEnv`, never a cache key.
The API does not read it.

### The Context key is optional

**`CONTEXT_DEV_API_KEY` is not a variable here and must not become one.** The key lives
in `AppSetting` and changes on Settings → General. Research is optional.
Workspace onboarding opens the CRM without a Context key.

- **The stored key serves separate jobs.** Brand enrichment by domain uses it only
  when the brand provider is `CONTEXT_DEV`. Person lookup uses it for a LinkedIn
  URL already on the record. Employer-site portraits retain the Context.dev source.
  Company research no longer uses this key.
- No research-key gate blocks ordinary CRM access. Local inference does not supply external research sources.
- **Nothing is lost while waiting.** A keyless `brand` task settles `SKIPPED` *before*
  anything marks the row `RUNNING`, and `settle` only overwrites `RUNNING` — so the
  company stays `PENDING`, which the sweep re-queues
  (`test/keyless-brand.integration.spec.ts`).
- **Saving the key runs the company sweep immediately** (fire-and-forget).
- **`readContextDevKey` (`@crm/db/settings`) is the only reader**, read live with no
  cache. An unreadable database is a capability that is off, not an exception.
- **The key is never read back** — only whether one is set, and its last four.
- **The agent checks it, not the API** (a vendor client in the API is a bug):
  `settings.setResearchKey` calls `POST /internal/crm/verify-key` and writes unless the
  answer is *invalid*. **`401` is the only answer meaning the key is wrong**, and **a
  check that cannot be made is not a failed check** — `unknown` saves anyway and logs it
  unverified.

## Mailbox sync

Always on, on whichever social provider is configured, so there is no extra redirect
URI beyond the sign-in one. Scopes are requested at sign-in and gated by
`requireMailboxAccess()`, because granular consent lets a user untick one and still
sign in.

**An SSO rep is not gated** — `needsMailboxGrant` (`@crm/auth`) walls only an account
whose sign-in rows are *all* mailbox providers. It cannot be "has the scopes": an SSO
rep has no Google or Microsoft account to grant on, and `revoke()` keeps the `account`
row, so trying the optional feature and revoking would lock them out. They connect from
Settings → Connections, posting the same `linkSocial` call.

**One granted mailbox is enough.** A rep with both providers linked who granted Google
is not asked for Outlook; `mailboxGrantsNeeded` names the ones still outstanding and
`/grant-access` offers exactly those buttons.

**Microsoft's granted scopes come back fully qualified** —
`https://graph.microsoft.com/Mail.Read`, not `Mail.Read`. `parseScopes` is the one
canonicaliser and strips that prefix, so the comparison is against the bare permission
everywhere.

**Sync is forward-only** — Gmail records the current `historyId` on its first pass and
imports nothing, Calendar reads from `now`, and Outlook records `now` as its cursor.

**`CRON_SECRET`** (min 16 chars) guards `POST /internal/sync/mailboxes` and
`/internal/sync/rates`; both **fail closed when unset**. `/internal/sync/google` is
kept as an alias of the first, so an existing deployment's cron does not break on
deploy. **Crons live in `apps/api/vercel.json`** — mailboxes `*/5 * * * *`, rates
daily. Minute-level schedules need a Pro plan; on Hobby it silently becomes daily.

Deliberate absences: **no `GOOGLE_SYNC_ENABLED`** (a switch that can disable a mandatory
feature is only ever wrong), **no `GOOGLE_WORKSPACE_DOMAIN`** (`ALLOWED_SIGN_IN` already
says who is internal — two sources is how a colleague becomes a lead), **no
`GMAIL_BACKFILL_DAYS`**, **no `OUTLOOK_BACKFILL_DAYS`**, **no rate provider variable**.

## Telemetry is on, and turning it off is one variable

`CRM_TELEMETRY_DISABLED="1"` — or `DO_NOT_TRACK=1`, honoured identically — and nothing
is sent. No client is constructed, so there is no queue waiting to flush later.

- **Server side only**, `posthog-node` in the API and the agent. **`posthog-js`
  appears once, on the `trycrm.ai` landing page**, and nowhere a record can be
  reached: autocapture on a CRM would lift contact names and deal amounts out of
  somebody else's database. That one import is gated on
  `window.location.hostname`, not on `IS_MARKETING` — turning the landing page on
  for your own domain never loads it. `docs/telemetry.md`.
- **There is no variable for the destination.** The project key and host are
  constants in `packages/telemetry/src/project.ts`. A `phc_` key is write-only —
  it can send events and read nothing back — so making it configurable would
  only imply it were a secret. Edit the constants to point somewhere else.
- **The install ID is a row, not a file** — `install`, one row, UUID written by
  the migration. Vercel's filesystem is ephemeral, so `~/.crm/telemetry-id`
  would count containers.
- Declared in `env.validation.ts` as optional, like everything else here. Every
  event and the never-sent list are in **`docs/telemetry.md`**.

## Not env vars

- **Cache TTL** — `DEFAULT_TTL_MS` (60s) in `cache.module.ts`; `CACHE_TTL_MS` overrides.
- **Redis** — optional; without `REDIS_URL` the cache is per-instance in-memory, which
  is wrong for multi-instance.
- **Sign-in method** — Google and Microsoft are in code; an IdP is a row (SSO, in `api.md`).
