# Offline Crawl4AI raw-inline processor

This adapter processes prefetched documents through synthetic loopback mocks.
It does not fetch websites.
It does not enable the production SITE selector.
Context.dev person and research behavior stays unchanged.

## Official-package boundary

The selected package is Start9 Community Crawl4AI `0.9.4:3`, package commit `14f6694`, upstream `v0.9.4`.
The source audit identifies a no-browser `raw:` path with browser-trigger fields and link previews absent.
Source inspection is not runtime egress proof.
S1 does not contact the installed service or execute an official image.
The disposable no-egress package test remains a separate gate.
A shared bearer token still permits unsafe routes outside this CRM client.

## Access boundary

The private factory binds reader identity through a WeakMap inside `site-live-read.ts`.
Both exported constructors retain the shared access boundary.
`crawl4aiReaderAccess` always retains `target_admission_not_wired`.
The shipped approved-reader list remains frozen and empty.
Environment approval does not enable health, direct reads, or inline processing.
Neither constructor connects to `selectedBrandSource` or StartOS configuration.

`read(URL)` refuses direct URL mode through both constructors.
It never sends a crawl request.
`offlineCrawl4aiReaderAccess` permits inline processing only inside an active Bun test with `NODE_ENV=test`.
Every operation rechecks this condition.
An ordinary child process cannot activate this seam through an environment value.
The test seam accepts only canonical HTTPS `.test` attribution addresses.
Configuration accepts exactly a literal HTTP loopback origin and a token.
Only canonical `127.0.0.1` and `[::1]` spellings are accepted.
Unknown configuration keys fail before transport.
Tests supply ephemeral mock origins and synthetic credentials.

## Future static-fetcher seam

`processInline({ fetchedUrl, html })` accepts one document, not a crawl target.
`fetchedUrl` identifies the already-fetched final HTTPS document for result attribution only.
The adapter never sends this field to Crawl4AI.
It requires a canonical address without credentials or fragments.
The API cannot prove that a caller fetched the document.
A later CRM static fetcher must establish admission, TLS, redirects, robots, and budgets before calling this seam.
S1 does not implement that fetcher or grant network approval.

The strict input schema rejects unknown fields, arrays, missing fields, and non-string fields.
Callers cannot supply browser options, hooks, link previews, executable fields, waits, screenshots, PDF, or streaming settings.
HTML must contain valid Unicode and stay within 2 MiB of UTF-8 bytes.
The JSON request body must stay within 10 MiB after serialization.
Escaped control characters count toward the serialized limit.
An input containing the adapter credential fails before transport.

## Fixed request contract

Only `GET /health` and `POST /crawl` exist.
The private transport constructs this exact crawl envelope:

```json
{
  "urls": ["raw:<opaque constant HTML comment><supplied HTML>"],
  "browser_config": {},
  "crawler_config": { "type": "CrawlerRunConfig", "params": {} }
}
```

The `urls` array always contains one `raw:` item.
The transport accepts HTML, never a caller-provided target or request envelope.
A constant 135-character opaque HTML comment precedes the original HTML.
The first 100 target characters contain no page content or attribution address.
This prefix protects the source-audited `/monitor` target preview.
It does not prove that the service stores no other page data.
Embedded HTML URLs remain document text, not crawl configuration.

Every request retains the 30-second deadline across headers and body.
The process admits at most three concurrent requests across adapter instances.
A busy adapter returns a retryable failure without queuing.
Responses stay within 5 MiB of decoded transport bytes.
The echoed HTML allows the fixed prefix plus 2 MiB of original document bytes.
Cleaned HTML stays within 2 MiB and is not returned.
HTTP redirects fail without contacting their destinations.

## Response and extraction contract

The parser requires one result and the recorded seven result fields, with optional `markdown.raw_markdown`.
A page requires both success flags, status 200, an empty error message, and a null `redirected_url`.
The echoed `url` must equal the complete prefixed `raw:` input exactly.
The echoed `html` must equal the complete prefixed HTML exactly.
Changed, truncated, unprefixed, or substituted documents fail.
The result contains the original supplied HTML and the attribution address.
The offline research seam also returns supplied `markdown.raw_markdown` as `markdown`.
Markdown must contain valid Unicode and stay within 64 KiB of UTF-8 bytes.
Credential echoes in markdown refuse the response.
The adapter never returns the echoed raw target, prefix, cleaned HTML, or unrelated service metadata.
The pure CRM brand extractor receives the original document bytes, not markdown.
Markdown remains untrusted research input, not independent fact authority.
This offline output does not enable production reads or authorize a model call.

HTTP 429, 503, and 504 failures retain retryable classification.
Malformed JSON, invalid UTF-8, schema failures, and contradictory successful status values fail explicitly.
Failures contain fixed messages, not service bodies, addresses, page data, or credentials.
Credential echoes refuse output.
Reader cleanup failures also return a fixed failure and release the concurrency permit.
The adapter writes no logs or evidence rows.
Health reports HTTP reachability with `version: null`, never package identity or approval.

## Fixture evidence

The unchanged fixture records sanitized inline output from December 4, 2026.
Its original SHA-256 is `75bcc976eeb3478bdb0b9b8d9772ce0708170fdb53503f680195c0c3af9ea9e5`.
Its compact JSON data hash is `df157a1ad06d274a73d01727c555f300f14feab8fcc13c5488f150aff29b4295`.
The repository formats the JSON without changing its data.
Successful mock responses derive their raw address and HTML from that fixture.
They add the new opaque prefix to both echoed fields.
They are synthetic derived fixtures, not measured prefixed-package responses.
Replaying the original unprefixed envelope fails the exact-input check.

## Holds

Production reads remain off.
Static fetching, per-URL admission, robots, atomic budgets, outcome rows, and selector integration remain separate slices.
Official-image no-egress runtime proof and package-version checks remain incomplete.
S1 does not establish deployed identity, browser egress containment, or safe public-site crawling.
No custom package, installed-service request, credential change, release, sideload, or backup work belongs to S1.
