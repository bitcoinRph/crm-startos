# Freehold AI CRM

## Documentation

- [Upstream README](https://github.com/trycompai/crm#readme) — how the CRM and its research agent work, and the Google and Microsoft OAuth walkthroughs.
- [Security policy](https://github.com/trycompai/crm/blob/release/SECURITY.md) — what the CRM assumes about who runs it and who signs in.
- [Model Context Protocol](https://modelcontextprotocol.io/) — the protocol the MCP interface speaks.

## What you get on StartOS

One service runs the web app, the API, the research agent and a PostgreSQL database. Your data stays on your server. The **Web UI** interface is where you work; the **MCP** interface is where an AI coding agent such as Claude Code, Codex or Hermes Agent connects with an API key.

Password sign-in is on, so nothing outside your network is needed to get in. Google or Microsoft sign-in, which also read your mailbox and calendar into the CRM, are optional and need a public address.

## Getting set up

Package 1.24.0:1 builds the same CRM with StartOS SDK 5.0.1, which fixes security advisories in the SDK. It needs StartOS 0.4.3 or later. Package 1.24.0:0 is Freehold AI CRM. Search ignores accents and finds full names, and months and due dates follow the workspace time zone you set in **Settings → Currencies**. Research a person asks for runs on that person's Codex connection, and AI agents on the MCP interface can archive and restore records. It also records every change to a record with who made it, with undo on the record's **Changes** tab, a review queue for sales proposals, and the REST API with its OpenAPI document on the web interface. Back up before you update. The update runs seven database migrations on start. Downloading a package does not update an installed service.

1. Run **Set Sign-in Credentials**. Enter the email address you will use and leave the password empty to generate one. Copy both; the password is shown once.
2. Start the service and open the **Web UI** interface. Sign in with the email and password from step 1. The first account to sign in owns the workspace.
3. Complete the onboarding: name the workspace and enter your website. Research integrations remain optional and can be configured later.
4. Select one inference route:
   - Install **Ollama** from the marketplace, open its Ollama API interface and pull a model (for example `ollama pull qwen3.5:4b`). Then run **Configure Local Inference** and enter that model ID. The CRM finds the Ollama service on its own; there is no address to type.
   - Or run **Configure Research Agent** and provide a Vercel AI Gateway key for explicit legacy mode.
   - Leave both unset to keep inference disabled while the CRM remains available.

## Using Freehold AI CRM

### Web interface

Companies, contacts and deals live in the sidebar. Every record has an **Agent** tab where you can ask the research agent about that record and watch it work.

### Signing in with Google or Microsoft

Run **Configure Sign-in** and paste the client ID and secret of a Google OAuth client or a Microsoft Entra app registration. Google refuses `.local` addresses, so set **Public URL** to a real domain of this server and add `<Public URL>/api/auth/callback/google` (or `/api/auth/callback/microsoft`) to the provider's redirect URIs. Reps who sign in this way get their mail and calendar synced every five minutes.

### Letting other people in

**Configure Sign-in** has the allow-list: your email domain, or single addresses. Someone on the list signs in with Google or Microsoft once those are configured. For a password account, run **Set Sign-in Credentials** again with their address; this replaces the stored credentials, so your own account keeps working only if you already signed in with it once and the password was applied.

### Connecting an AI agent over MCP

1. In the web app, open **Settings → API keys** and create a key. Copy it; it is shown once.
2. Copy the address of the **MCP** interface.
3. Give both to your agent. The endpoint accepts the key in an `x-api-key` header or as `Authorization: Bearer <key>`.

Claude Code:

```sh
claude mcp add --transport http crm https://<your-crm-address>/api/mcp \
  --header "Authorization: Bearer crm_..."
```

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.crm]
url = "https://<your-crm-address>/api/mcp"
bearer_token_env_var = "CRM_API_KEY"
```

Hermes Agent, in `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  crm:
    url: "https://<your-crm-address>/api/mcp"
    headers:
      Authorization: "Bearer crm_..."
```

The agent gets tools to search the CRM, read and update companies, contacts and deals, log notes and tasks, and queue research. It acts as the user who created the key. If your client does not trust your server's certificate, use the address's `http` form on your own network.

### Connecting a tool over REST (OpenAPI)

1. In the web app, open **Settings → API keys** and create a key with the narrowest access the tool needs. Copy it; it is shown once.
2. Copy the address of the **REST API** interface. It ends in `/openapi.json`.
3. Give the tool that address as an OpenAPI tool server, and the key as the `x-api-key` header or as `Authorization: Bearer <key>`.

The tool calls the paths under `/rest` on the same address. A call without a key gets `401`. A key without the access a call needs gets `403`.

### Using your ChatGPT plan (Codex)

1. Open **Settings → General** and find **Codex (your ChatGPT plan)**.
2. Select **Connect ChatGPT**. The CRM shows a code. Open the link, sign in to ChatGPT and enter the code. If OpenAI refuses, turn on device code login in your ChatGPT security settings.
3. Choose a model. New research conversations you start now run on that model. Conversations you already had keep their model.
4. To let an agent such as Hermes use your plan for CRM work, have it file sales requests with profile `crm-codex`. The CRM runs them on your connection and you approve or reject the result on the **Sales proposals** page. Your sign-in never leaves the CRM.

You can connect an OpenAI API key instead; it is billed per token on your OpenAI Platform account. **Disconnect** removes the connection and revokes the sign-in at OpenAI.

### Actions

- **Set Sign-in Credentials** — create or reset the password account. Takes effect on the next start.
- **Configure Sign-in** — the allow-list, the public URL, and Google or Microsoft sign-in.
- **Configure Research Agent** — explicit legacy Gateway mode and optional Perplexity, GitHub and Vercel Blob keys, plus telemetry. Contact photos and logos are kept on your server and included in backups, so the Vercel Blob key is not needed.
- **Configure Local Inference** — the model ID pulled in the Ollama service and the output token cap. Leave the model ID empty to turn local inference off. While a model is set, the Ollama service is a required dependency and the CRM does not start without it.

## Limitations

- Local inference uses the verified 4096-token profile and supports fixed sales extraction. Builder and runner workflows require explicit legacy Gateway mode.
- Local configuration never falls back to cloud inference. A model failure becomes a visible failure.
- The agent's own shell runs in a pure-JavaScript sandbox with no real binaries, because StartOS has no Docker for it. Its research still works; scripts it writes for itself may not.
- The research agent reads web pages you did not choose. A page can carry text written to give the agent new instructions, and the agent can act on it with your CRM data. Give the agent a key only if you accept that.
- Sign-in tokens for Google and Microsoft, and any third-party keys you enter, are stored as plain text in the service's database. Codex sign-ins are encrypted with a key kept in the service's settings. Your backups carry all of them, and the key. Keep backups private.
- Codex uses the ChatGPT backend that the Codex CLI uses. OpenAI has not published that backend for other applications, so OpenAI can change or stop it. Use only your own account.
