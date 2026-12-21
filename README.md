# IMRON AI

IMRON AI is a responsive dark AI workspace built with Node.js and plain HTML, CSS, and JavaScript. It has no runtime dependencies or build step.

## Project structure

```text
IMRON-AI/
├── server.js          # Node.js server, Cloudflare Workers AI proxy, and .env loader
├── package.json       # project metadata and npm start script
├── .env.example       # safe template with empty credential fields
├── netlify.toml       # Netlify publish directory, function routes, and Node version
├── netlify/functions/ # Netlify serverless API endpoints
│   ├── health.js      # safe provider readiness status
│   └── chat.js        # server-side Cloudflare AI chat proxy
├── public/
│   ├── index.html     # responsive workspace and module navigation
│   ├── styles.css     # dark nebula theme and responsive layout
│   ├── app.js         # mode switching, local history, attachments, and API client
│   └── nebula.svg     # local background artwork
└── README.md
```

## Run locally

Requires Node.js 20 or newer. No packages need to be installed.

```powershell
node server.js
```

Open [http://localhost:3000](http://localhost:3000). To use `npm start`, the existing package script runs the same server.

## Cloudflare Workers AI setup

The server calls the official model endpoint for `@cf/zai-org/glm-4.7-flash`. The Account ID and API Token are read only by `server.js`; the browser receives status and answer text, never credentials. `/api/health` reports the provider, model, and readiness booleans without returning secrets.

1. If `.env` does not already exist, copy `.env.example` to `.env` in the project root. If it exists, update the Cloudflare variables in your local editor without replacing other settings.
2. Enter `CLOUDFLARE_ACCOUNT_ID` and a Cloudflare API Token with the `Workers AI Read` or `Workers AI Write` permission in the local `.env` file. Do not paste credentials into chat, source files, or `public/`.
3. Keep `CLOUDFLARE_AI_ENABLED=false` while reviewing the configuration. Change it to `true` only when you are ready to send model requests, then restart the server.

The application does not change Cloudflare billing settings or enable a paid plan. Cloudflare documents 10,000 free Neurons per day, and its GLM-4.7 Flash page lists token-based unit pricing. On an account with Workers Paid billing, usage beyond the free allocation can be billed. Check the account’s quota and billing settings before enabling inference; this project makes no model request until the server is explicitly enabled.

## Working features

- AI Chat, AI Coder PRO, AI Writer, and AI Study send the selected mode and the current conversation to the same server-side model endpoint.
- The model applies a server-controlled instruction for each mode. It does not execute code or claim that code was tested.
- Chat history is saved in the current browser’s localStorage; it is not synced to a server or shared between devices.
- Text and code attachments are read in the browser and added to the prompt. Up to three files are accepted, at 12 KB per file and 18,000 combined text characters.
- Microphone input uses the browser’s Web Speech API when available. Recognition support and permission are controlled by the browser.
- Shared-use limits for a small group: 10 requests per browser per UTC day, 150 requests for the whole site per UTC day, and at most 2 requests per browser per minute. Requests are counted when sent, including requests that later fail at Cloudflare. The quota notice appears above the composer.
- Quota counts are saved in `data/quotas.json`, outside the public folder. This works across restarts of one Node server process. The browser cookie is an anonymous convenience ID, not an account or strong anti-abuse identity; clearing it can reset an individual browser quota. The global 150/day quota is reliable only when traffic goes to this single Node instance. A multi-instance/serverless deployment needs a shared atomic quota store.
- Requests are validated by mode, role, message length, and total context. The server sends at most the latest 40 messages and limits each message to 12,000 characters and the combined context to 48,000 characters. Generated output is capped at 1,024 tokens. Cloudflare errors and quota responses are returned as safe user-facing messages.

Image generation and web search are not connected in this Cloudflare integration. No paid provider is called by the interface.

## Publishing notes

The static interface and API are served from one Node process. For a host that requires public binding, set `HOST=0.0.0.0` and use the `PORT` supplied by the host. Keep Cloudflare credentials in the hosting provider’s secret environment settings and use HTTPS.

The project now also includes a Netlify Functions version of the API. It keeps Cloudflare credentials server-side and does not apply the local browser/site request quotas; Cloudflare's own daily account limit still applies. Deploy Functions through a Git-connected Netlify build or the Netlify CLI with a build: `npx netlify-cli login`, then `npx netlify-cli deploy --build --prod`. A direct manual Drop publishes static files and does not package Functions, so the chat will not work through Drop alone. Set `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and `CLOUDFLARE_AI_ENABLED=true` in Netlify's server environment settings. Never put the token in `netlify.toml`, browser code, or `.env` inside the published folder.

Netlify's Free plan currently has a hard monthly credit limit; projects pause when it is exhausted and resume after the next cycle. Review usage before inviting people. Keep automatic paid add-ons disabled unless you choose them.

The local Node server enforces 10 requests per browser and 150 per site per UTC day. The Netlify Functions version does not enforce those application quotas, but Cloudflare limits still apply. Neither setup is a login system.
