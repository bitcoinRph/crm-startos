# Static HTTPS document reader

`apps/agent/agent/lib/site-static-reader.ts` exports `readStaticSite`.
It is **not connected to the production selector**. Source approvals remain empty.
Independent review covers the local document and robots transport, not live-read authorization.
Live use remains held for integration, independent acceptance, and release approval.
This changes neither the official Start9 Community Crawl4AI package nor its configuration.

## Scope and admission

The input is an HTTPS hostname with an optional root slash. Paths, queries,
fragments, credentials, explicit ports, IP literals, escaped hosts and trailing-dot
hosts are refused. Normalization preserves the exact origin, not sibling hosts or
registrable-domain equivalence. Blocked hosts and subdomains fail before DNS.
Every DNS answer must be public; mixed public/private answers refuse the whole
lookup. Every manual redirect rechecks hostname policy, robots, and DNS. Only 301, 302,
303, 307 and 308 within the original HTTPS origin qualify, for at most three hops.
Discarded response bodies are destroyed/cancelled.

The reader admits one static document, including its manual redirects.
Before each document DNS lookup, it checks the exact origin and blocked-host policy.
It then fetches fresh robots rules through the charged shared transport.
It evaluates the destination path plus query, not only the homepage path.
Robots redirects and alternate-address attempts use the same GET counter.
Robots refusal returns no document HTML and starts no destination document lookup or GET.
An unsafe redirect starts no destination robots lookup or GET either.
The reader retains the admitted final URL, including its path and query.
These controls do not grant production source approval.
It executes no JavaScript
and requests no scripts, images, stylesheets, frames or links.
It performs no page discovery or multi-page workflow.
There is no browser fallback or fact extraction here.
The shared transport reserves each GET attempt atomically before starting its worker.

## Isolated transport

`site-static-transport.ts` uses `node:child_process.spawn`, not a Bun global.
The production path is `bun scripts/start.ts` → Node Eve CLI → Node Nitro server.
The Node parent validates **all** DNS answers before any transport, then starts at
most **three distinct-address attempts per hop**, in resolver order. Duplicates,
including equivalent IPv6 spellings, do not consume attempts. An unsafe answer
beyond the attempt cap still refuses the entire lookup before any request.
It uses the shared transient-error classifier without calling shared `safeFetch`.
Other shared-fetch callers retain their prior behavior.
The obsolete S2b opt-in decompression option and its dedicated tests were removed;
prior target/address/error-policy tests remain.

The fixed command starts `/usr/bin/prlimit` with:

- virtual-address limit 2 GiB; descriptors 64; core dumps and file size zero;
- CPU limit 10 seconds;
- `/usr/local/bin/node --permission` with read permission for the exact worker;
- old-space 32 MiB, semi-space 2 MiB, and string code generation disabled.

The child has `env: {}`, fixed working directory and piped stdin/stdout. No shell,
caller-selected executable, inherited proxy/CA/Node flags, credentials or child
process permission are supplied. Stderr is discarded. The worker requires exactly
Node **24.21.0**, matching the Dockerfile. Node 24 has no `--allow-net` flag; its
permission model does not constrain network access. Network destinations are
constrained by trusted worker code and the parent's admission, not by that flag.

The one-shot worker uses real Node `https.request`, never Node fetch or Bun's
`node:https` compatibility layer. Its custom non-proxying Agent disables keepalive
and TLS session caching. Lookup returns only the parent's vetted address; Host and
SNI retain the original hostname. `rejectUnauthorized: true`, minimum TLS 1.2,
authorization and connected-peer checks are explicit. There is no redirect follow
inside the worker. The HTTP parser is strict, with a 16-KiB header cap and 16-KiB
stream high-water mark. Duplicate headers are joined rather than silently
discarded, so ambiguous Content-Type values fail the single-media-type check.
Both modes fix Host, `CRM/1.0`, `Accept-Encoding: identity`, and `Connection: close`.
Document mode sends `Accept: text/html`; robots mode sends `Accept: text/plain`.

## Document-mode packet and response contracts

Input is one compact UTF-8 JSON packet, at most 16 KiB:
`{ version: 1, url, address, family, timeoutMs }`. Types, exact keys, canonical JSON,
URL shape, IP family and deadline range are checked. There are no configurable
headers, TLS flags, proxy, method, browser settings or decompressor options.

Output is one frame: eight lowercase hexadecimal ASCII length bytes, followed by
that many UTF-8 JSON bytes. The cap is `ceil(2 MiB / 3) * 4 + 32768` payload bytes.
The parent checks complete framing, EOF, successful exit, strict packet types and
keys, compact round-tripping JSON without duplicate keys or a BOM, and canonical
base64 with at most two MiB decoded. Prefix validation preserves the high bits of
each byte rather than masking invalid bytes into ASCII. A response packet is
`{ version: 1, kind: "response", status, headers, body }`; headers contain exactly
nullable `contentType`, `contentEncoding`, `contentLength` and `location`. An error
packet is exactly `{ version: 1, kind: "error", code }`. No raw exception messages,
URLs or document contents are returned on refusal. Invalid frames kill the worker.

Only absent Content-Encoding or a single case-insensitive `identity` token is
accepted. Encoding refusal precedes redirect/status handling and body-reader
installation. Nothing is inflated. Only status 200 with `text/html` and no charset
or one UTF-8 charset qualifies. Other media parameters fail closed. Non-200 bodies
are never read. Oversized Content-Length rejects before reading; missing or
understated lengths do not remove the streaming cap. Node can reject inconsistent
HTTP framing earlier than the application byte check.

The worker counts bytes before retaining/decoding a chunk and destroys the request
above two MiB. UTF-8 decoding is fatal, including incomplete final sequences. The
parent repeats type/encoding/byte validation and removes exactly one initial BOM,
while retaining original byte counts and any second BOM as document content.

Success: `{ outcome: "read", html, finalUrl, bytes }`.
Refusal: `{ outcome: "refused", status, reason, retryable }`.

| Condition | Reason | Status | Retryable |
|---|---|---|---|
| Invalid/blocked homepage | `target_invalid` | SKIPPED | false |
| Non-public DNS answer | `address_not_public` | SKIPPED | false |
| Unsafe/unsupported redirect | `redirect_refused` | SKIPPED | false |
| Redirect budget exhausted | `redirect_limit` | SKIPPED | false |
| HTTP 404/410 | `page_missing` | SKIPPED | false |
| HTTP 429/500–599 | `http_unavailable` | FAILED | true |
| Other non-200 | `http_refused` | SKIPPED | false |
| Unsupported media/charset | `media_refused` | SKIPPED | false |
| Unsupported Content-Encoding | `content_encoding_refused` | SKIPPED | false |
| Body cap | `body_too_large` | SKIPPED | false |
| Invalid UTF-8 | `encoding_invalid` | SKIPPED | false |
| Recognized TLS certificate failure | `certificate_invalid` | SKIPPED | false |
| DNS empty/error or recognized pre-TLS connection failure | `transport_failed` | FAILED | true |
| Unknown transport/framing/worker failure | `transport_failed` | SKIPPED | false |
| Error after TLS secure-connect; GET may have reached server | `request_uncertain` | SKIPPED | false |
| Total deadline (stage may be unknown) | `deadline_exceeded` | SKIPPED | false |
| Invalid deadline option | `deadline_invalid` | SKIPPED | false |
| Caller cancellation | `cancelled` | SKIPPED | false |
| Robots disallow | `robots_disallowed` | SKIPPED | false |
| Robots unavailable HTTP response | `robots_unreachable` | FAILED | true |
| Unsupported robots content | `robots_unsupported` | SKIPPED | false |
| GET reservation refusal | `site_get_refused` | PENDING | false |

Other robots refusals retain the existing robots reason and retry classification.
`site_get_refused` covers exhaustion, database errors, and missing reservation authority.
It is not proof of a missing page or a terminal cached skip.
The reader writes no cache. Future integration must retain the pending state for a later authorized read.
The result does not authorize an immediate retry or alter the UTC-day counter.

Retryability is a future scheduler classification. HTTP responses are not retried.
Only recognized transient connection errors **before TLS secure-connect** can try
another already-vetted distinct address, up to three attempts per hop. The worker
tracks this stage before returning a native retryable code such as `ECONNRESET` or
`EPIPE`. After secure-connect Node may already have flushed GET: request errors,
response-stream errors, and the worker's own timer return `REQUEST_UNCERTAIN`.
The reader returns `request_uncertain`, `SKIPPED`, `retryable: false`; neither an
immediate alternate nor a future scheduler retry is authorized by that result.
The parent deadline, invalid IPC, and unknown worker failures cannot prove whether
GET was sent, so they also fail closed without advertising retryability. Deadline
classification is deliberately conservative even if it expires during DNS.
Certificate failures, unknown errors and cancellation do not fall through to another
address, hostname or HTTP. DNS empty/error/timeout is a failure, not proof of a
non-public address.

## Robots resource mode (S3 transport only)

`fetchStaticRobots` shares this worker and parent lifecycle without calling global
fetch. Its request is the existing version-1 packet plus the exact literal
`resource: "robots"`. Omission retains the unchanged document-mode contract;
other resource values or additional keys are invalid. Both ends select a 512-KiB
body cap and `ceil(512 KiB / 3) * 4 + 32768` frame cap for robots. The response
schema is unchanged and strict. No configurable limits or TLS flags cross IPC.

Robots sends `Accept: text/plain`. Successful 2xx bodies require a single
`text/plain` media type with no charset or one UTF-8 charset, except for bodyless 204/205.
Those statuses return no body, install no data reader, and need no Content-Type.
Other non-200 successful statuses retain their rules instead of silently
allowing. Encoding refusal still precedes status handling.
For consumed successful bodies, unsupported or duplicate Content-Type is rejected before attaching a data reader. Discarded
redirect/4xx/5xx bodies are destroyed without parsing their media.
With absent encoding or one case-insensitive `identity` token, 4xx allows and 5xx reports a retryable failure.
Unsupported encodings on 4xx/5xx instead refuse before status handling, without a data reader.
Same-origin redirects and parser behavior remain in `site-robots.ts`.
Native cap/media/encoding errors map to non-retryable robots
refusals. Unknown errors, possible-GET failures and all deadlines cannot authorize
immediate or future blind retries; DNS empty/error and recognized pre-TLS failures
remain retryable. Every redirect hop repeats policy and all-answer DNS checks.

The opt-in `site-robots-runtime.spec.ts` and its shared fixture call the existing
S2f topology/alias/executable preflight before any process or network side effect.
Default tests remain hermetic without Node24, port 443, OpenSSL or aliases.
Native fixtures use real Node24 parent, HTTPS server and worker, replacing only
the executable path and synthetic trust; stderr is piped for telemetry. They
exercise compressed/expanding bodies, duplicate headers, exact/oversized raw
bodies, invalid and incomplete UTF-8, worker stalls, parent kills, resets, certificates and redirects.
A deliberate 64-MiB allocation control checks the live `/proc/<pid>/status`
VmHWM sampler. These are observed resource results, not hard RSS guarantees.
The parent fixture also hosts the synthetic server and allocates fixture payloads
before its baseline; measured parent deltas are not isolated production RSS proof.

The source-copy Eve package gate exercises both document and robots modes with
mocked HTTPS responses through the unchanged start chain. Production has no new
route. Source approvals and unconditional `target_admission_not_wired` remain
unchanged. Final integration review,
deployed-image proof and live integration remain separate gates.

## GET-attempt reservations (S3-H)

The shared document and robots loop calls `reserveSiteGet()` immediately before each worker attempt.
The existing PostgreSQL upsert supplies the installation-wide limit of 60 attempts per UTC day.
Each redirect hop and each distinct alternate address consumes another reservation.
Duplicate addresses and unattempted addresses consume no reservation.
A pre-connect failure still consumes its reservation.
An uncertain GET or later refusal never refunds its reservation.

Exhaustion, database errors and missing database configuration stop before worker creation.
These refusals never enter the alternate-address retry block.
Both readers return non-retryable `site_get_refused` with status `PENDING`.
Cancellation after reservation prevents worker creation and retains the reservation.
This wiring does not authorize source reads or implement page discovery.

The worker requires the exact registered request object and a matching `href` string.
It derives the pinned address, path and query only from the private registered URL string.
It does not trust the caller's hostname or URL string conversion.
The request and its TLS name are immutable.
The worker consumes this private registration before comparing `href`, including mismatches.
A rejected URL check leaves no registration for a later correct-URL retry.
Settlement removes any unused registration.
Direct calls, copied requests, changed URLs, expired registrations and replay cannot start another worker.
The transport copies the caller's target before admission, DNS and reservation.

Legacy policy and IPC tests explicitly install a fake reservation through the internal transport seam.
The seam accepts substitutions only with `NODE_ENV=test` inside an active Bun test runner.
An ordinary Bun process with that environment cannot activate the fake.
A production-mode Bun test also cannot activate it.
No request field or environment value supplies a reservation function.
Legacy Node fixture builds explicitly substitute only the budget module in test-generated bundles.
Those fixture bundles are not production artifacts or budget acceptance evidence.
The shared fake fixture counts reservations and checks restoration against one frozen default snapshot.
Its pre-test check rejects leaked reservation fakes before another test executes.
Its final check verifies restoration of reservation, lookup and fetch functions.
Blocked hosts and unsafe DNS answers assert zero reservations.
Raw robots tests charge only the initial robots GET before refusing unsafe redirects.
Admitted-page tests charge initial robots and document GETs before refusing unsafe document redirects.

`site-static-budget.integration.spec.ts` exercises real PostgreSQL reservations with synthetic transport.
`site-static-budget-runtime.spec.ts` exercises real PostgreSQL and native Node24 HTTPS for both resources.
Its opt-in gate uses the unchanged kernel topology and exact-binary preflight.
It tests success, pre-connect fallback, redirects, uncertain GETs, exhaustion and database write failure.
It also stops alternate-address and redirect attempts when the preceding attempt consumes reservation 60.
The synthetic server records committed counter values when each GET arrives.
Exhaustion and database-error cases assert zero worker starts, connections and GETs.

S3-H evidence: `/opt/data/artifacts/crm-crawl4ai/s3-h/REPORT.md`.

S3-A evidence: `/opt/data/artifacts/crm-crawl4ai/s3-a-single-page/REPORT.md`.
Its pure tests record robots and document GETs separately.
Its native tests use real Node24 HTTPS and a disposable counter database.
They cover path/query decisions, fresh rules, unsafe redirects, cancellation, final URLs, and reservation boundaries.
Older document-only tests supply synthetic robots 404 responses through `test/site-static-document-fixture.ts`.
That helper retains transport reservation steps. It does not ship in the source-copy package.
It does not supply native robots acceptance evidence.

S3 evidence: `/opt/data/artifacts/crm-crawl4ai/s3-robots-transport/REPORT.md`.

## Deadlines and resource limits

`readStaticSite(input, { timeoutMs, signal })` has one maximum five-second budget
covering DNS, redirects, connection and streaming. Positive safe integers can
shorten it. Cancellation before DNS does no lookup; cancellation during DNS prevents
late transport, although the OS lookup itself is not cancellable here. Late stub
bodies are cancelled. Timers/listeners are removed after settlement.

The worker has an internal timer. The parent separately sends SIGKILL on
deadline/cancellation or invalid output, then reaps the process. The parent timer
can kill a wedged worker without waiting for that worker's event loop. The outer
read can settle while asynchronous cleanup completes.

The same outer cancellation signal stops robots transport, body reads, and robots redirects.
Each fresh robots inspection also retains its existing shorter local deadline.

These are **not hard process RSS or universal wall-clock guarantees**. RLIMIT_AS
bounds virtual addresses, not RSS; V8 needed two GiB to start. Stream backpressure
plus the document cap bounds observed response buffering under the measured
adversarial fixture. No cgroup hard-RSS claim is made. A stalled parent delays
its timer; kernel socket buffers are outside worker RSS. CPU rlimits do not bound
sleeping wall time. Local transport review does not remove these limitations.

## Offline evidence and packaging

Evidence: `/opt/data/artifacts/crm-crawl4ai/s2c-node-worker/` contains source/test
snapshots, commands, exit statuses, hashes, loopback TLS and resource measurements,
and canonical suite/type/lint receipts. S2b evidence is historical and no longer
identifies the shipped transport.

The document reader suite retains 134 cases, including four opt-in native cases.
The separate retry-runtime suite contains seven opt-in native cases.
The robots-runtime suite contains 26 opt-in native cases, including two UTF-8 refusals.
These 37 cases require explicit `S2C_REAL_RUNTIME=1`; default tests skip them.
Document and retry-runtime cases cover compressed refusal, raw overflow, stalls, resets, retry limits, and certificate checks.
Robots-runtime coverage is described above. Before any native fixture starts a child, server or
request, a test-only preflight requires Linux with only loopback interfaces,
no forwarding IPv4/IPv6 routes, both public-format fixture pins assigned as
local `/32` loopback aliases, and an explicit absolute `S2C_TEST_NODE` path
whose executable hash matches the reviewed Node 24.21.0 Linux x64 binary.
The native gate also needs OpenSSL and permission to bind loopback port 443.
Do not run it on an ordinary host network. The preflight is a snapshot, not a
production egress boundary or protection against a concurrent local operator
replacing the executable. `S2C_TEST_NODE` selects only the test executable,
never the product executable. Portable tests use a discovered Node executable
and unprivileged IPC fixtures without native HTTPS egress.
Default malformed-input tests set only the fixture's Node version identity.
They test packet validation, not the production runtime or permission flags.
Node-parent tests check bounded framing, cancellation, deadlines, process errors, and child reaping.
Synthetic trust and executable substitutions exist only in test preloads.
Product worker trust cannot be configured through a request or environment.

Separate resource probes use a Node TLS server and the actual Bun parent/Node
worker under a route-free network namespace. The public-format pin address is
assigned locally to that namespace's loopback interface; it is not a public-site
request. Probes include 64-MiB raw and compressed bodies, deliberate worker stalls,
wrong-name/untrusted certificates, blocked/off-origin redirects and proxy canaries.
A trust-only test preload permits the synthetic CA without changing production TLS
flags. No installed service or Crawl4AI instance is contacted.

The Dockerfile pins Node 24.21.0 and Bun 1.3.12 and copies the complete source tree.
The worker lives at `apps/agent/runtime/site-static-worker.mjs` outside Eve's authored `lib/` discovery.
The vocabulary lives at `apps/agent/data/site-vocabulary.json`. Both moves preserve the original bytes.
The parent resolves `runtime/site-static-worker.mjs` from the agent package working directory.
Eve starts the built server with that directory. Module-relative URLs do not survive bundling here.
Source copies remain required. Shipping only `.output/` does not include the worker.

Run these separate packaging gates from `apps/agent`:

```sh
bun scripts/check-static-build.ts
bun scripts/check-static-package.ts
```

The first runs the actual production Eve build.
The second builds copied source with a synthetic channel that retains the otherwise-unwired reader.
It runs the unchanged package start script through Bun, Eve, and Node 24.
It checks the worker path, exact worker bytes, empty environment, and a framed synthetic document.
Only test preloads substitute the local Node path and HTTPS response. No public site is requested.
`CRM_STATIC_PACKAGE_EVIDENCE` optionally retains this fixture's generated output and copied source.
The production build leaves the reader unwired and removes it from the server bundle.
This verifies the compilation boundary without adding a production route or selector entry.

S2d evidence lives at `/opt/data/artifacts/crm-crawl4ai/s2d-runtime-build/`.
The S2c resource measurements describe the historical Bun parent, not new Node-parent memory measurements.
No image build, deployment, installed-service change, or live-read approval is claimed.

S2e retry evidence lives at `/opt/data/artifacts/crm-crawl4ai/s2e-retry/`.
Its separate real Node24 parent/worker gate uses locally assigned public-format
pins in a route-free namespace and a native HTTPS server. Only the synthetic CA
and the local Node executable path are supplied by test preloads; HTTPS is not
replaced. It checks GET-then-reset, partial-response reset, deadline uncertainty,
pre-connect fallback, Host/SNI, wrong-name and untrusted certificates. These are
synthetic local-runtime results, not deployed-image or new memory-limit proof.
S2f test-only preflight evidence lives at
`/opt/data/artifacts/crm-crawl4ai/s2f-test-egress/`. Its route-free RED/GREEN
and full local suite verify that the opt-in native tests refuse without the
local aliases and exact test executable; this does not authorize a production
read or attest the deployed image. The production selector remains unwired and
source approvals remain empty.
