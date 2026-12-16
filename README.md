# QueueMed

> **An AI-native clinic platform: patients and staff do their tasks by asking in plain language.**
> Booking, cancelling, queue position, wait-time estimates, doctor and clinic search: an LLM agent does them through MCP tools, with the same permissions as the person who asks.

<p>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React_18-149ECA?logo=react&logoColor=white">
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=white">
  <img alt="Model Context Protocol" src="https://img.shields.io/badge/MCP-tool_calling-7C3AED">
  <img alt="Monorepo" src="https://img.shields.io/badge/Turborepo-pnpm-EF4444">
</p>

QueueMed manages clinic queues and bookings for clinics in Morocco (patients, staff and clinic owners; French, Arabic and English). Its AI assistant is not a chat on top of the app: it is a second way to use it.

**AI skills shown here**

- **Agent with tool calling.** An LLM agent drives 12 MCP tools: doctor and clinic search, availability, booking and cancelling, queue position and schedule, patient appointments, and an ML wait-time estimate.
- **Same actions as the UI.** The tools call the same domain services as the web app, so the agent cannot do anything the UI cannot.
- **Safe by design.** Each tool runs with the signed-in user's own token, and Postgres row-level security decides what it may read or change, not the prompt. An agent cannot act beyond the user's permissions, even if the user tries to trick it with a prompt.
- **Evaluated.** A deterministic eval checks every role against every tool. Irreversible actions ask the user to confirm first.

The design reasoning is in [`STRATEGY.md`](./STRATEGY.md).

---

## Highlights — what this project demonstrates

- **An AI agent that's a front-end to real operations, not a toy.** The chatbot drives the *same* domain operations as the UI through [Model Context Protocol](https://modelcontextprotocol.io) tools. Its blast radius is provably ⊆ the signed-in user's: every tool runs with the user's own JWT and is gated by Postgres **Row-Level Security**, so the LLM can never exceed the user's permissions. ([why this matters →](./STRATEGY.md#2-the-ai-agent-is-not-a-privileged-actor--it-has-tool-parity-with-the-web-app))
- **Hexagonal architecture (Ports & Adapters), enforced.** All business logic lives in `@queuemed/core` and depends only on interfaces; Supabase/Auth/messaging are swappable adapters wired at one composition root. A boundary **test fails CI** if a core service ever imports infrastructure.
- **Security thinking, explicit.** Per-request JWT scoping, role-based tool visibility (`tools/list` only returns tools the caller may use), human-in-the-loop confirmation on irreversible actions, and a documented analysis of the LLM "lethal trifecta."
- **Real product surface.** Doctor-first discovery with live typeahead + IP geolocation, slotted / fluid / hybrid queue modes, ML wait-time estimates, trilingual UI with full RTL Arabic, and a clinic console (queue, calendar, consultations, prescriptions).
- **Tested & typed.** Vitest unit suites across web / core / server, a deterministic **RBAC matrix eval** for the agent's authorization, and a fully type-checked monorepo.

---

## Demo

- ▶️ **Live demo:** _add your deployed URL here_ (see [Deployment](#deployment-public-showcase)) — or run the whole stack locally with one command (see [Local development](#local-development)).
- The assistant runs in **mock mode without any API key**, so the full UI + tool plumbing is explorable offline; add a free Groq key for live, tool-powered answers.

### Landing — doctor-first search with IP-based location

![Landing page: doctor search and auto-detected location](docs/screenshots/01-landing.png)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/02-typeahead.png" alt="Live doctor typeahead grouped by specialty"><br><sub><b>Live typeahead</b> — debounced doctor search with a specialty group; selecting a result deep-links straight to booking.</sub></td>
    <td width="50%"><img src="docs/screenshots/06-location.png" alt="Country selector with live city autocomplete"><br><sub><b>Location picker</b> — IP-prefilled country + live city autocomplete (geocoded), so the user confirms their location explicitly.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/03-doctors.png" alt="Doctor directory"><br><sub><b>Doctor directory</b> — providers across clinics, filterable by city & specialty.</sub></td>
    <td width="50%"><img src="docs/screenshots/04-clinics.png" alt="Clinic directory"><br><sub><b>Clinic directory</b> — ratings, open/closed status, and one-tap booking.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/05-chat.png" alt="QueueMed AI assistant"><br><sub><b>AI assistant</b> — natural-language access to the same permission-checked tools as the UI.</sub></td>
    <td width="50%"></td>
  </tr>
</table>

---

## Architecture

```
┌──────────────┐     Supabase JWT      ┌───────────────┐   MCP (HTTP)   ┌────────────────┐
│   apps/web    │ ───── data ─────────▶ │   Supabase     │               │  apps/mcp-server│
│ React SPA     │                       │ Postgres+Auth  │               │  11 RBAC tools  │
│ (Vite)        │ ── chat (JWT) ──┐     └───────────────┘        ┌──────▶ │  Streamable HTTP│
└──────────────┘                 │                              │        └────────────────┘
                                  ▼                              │ forwards JWT → per-user
                          ┌────────────────┐   AI SDK agent      │ guardrails (assertToolAccess)
                          │ apps/chat-api   │ ── tool calls ──────┘
                          │ Vercel AI SDK   │
                          │ (Groq default)  │
                          └────────────────┘
```

- **`apps/web`** — React SPA. Talks directly to Supabase for data; talks to `chat-api` for the AI assistant.
- **`apps/chat-api`** — the AI chatbot agent. Validates the user's Supabase JWT, runs a Vercel AI SDK tool-calling loop (provider-agnostic; **Groq** by default, with a mock fallback so it runs without a key), and drives the MCP tools.
- **`apps/mcp-server`** — Model Context Protocol server exposing 11 domain tools (clinic search, availability, booking, queue position/schedule/call-next, patient profile/appointments, ML wait-time). Runs over **Streamable HTTP** (and stdio for desktop MCP clients). Validates the forwarded JWT and **enforces role-based access per tool** — `tools/list` only returns tools the caller may use, and every call is checked with `assertToolAccess`.
- **`packages/core`** — shared business logic / contracts used by web + mcp-server.

### Auth guardrails (the important part)
The chatbot can only ever do what the **signed-in user** is allowed to do:
1. The browser sends the Supabase session JWT to `chat-api`.
2. `chat-api` forwards it to the MCP server on every tool request.
3. The MCP server resolves the JWT → `AuthContext` (role, clinic, patient) and gates each tool. Anonymous callers see **3 public tools**; authenticated users see the tools their role permits. There is no path for the LLM to exceed the user's permissions.

---

## Local development

Prereqs: Docker, and a Supabase project (hosted, or local via the Supabase CLI).

```bash
cp .env.example .env       # fill in SUPABASE_* and (optionally) GROQ_API_KEY
docker compose up --build
```

| Service     | URL                         | Notes                                  |
|-------------|-----------------------------|----------------------------------------|
| web         | http://localhost:8080       | React SPA (hot reload)                 |
| chat-api    | http://localhost:8787       | `/health`, `POST /api/chat`            |
| mcp-server  | http://localhost:3001       | `/health`, `POST /mcp`                 |

Without `GROQ_API_KEY` the chatbot runs in **mock mode** (the UI and tool plumbing still work). Add a key (free at [console.groq.com](https://console.groq.com)) to enable live, tool-powered answers.

### Run services individually (no Docker)
```bash
pnpm install
pnpm --filter @queuemed/mcp-server dev:http   # :3001
pnpm --filter @queuemed/chat-api  dev          # :8787
pnpm --filter @queuemed/web       dev          # :8080
```

---

## Environment

See [`.env.example`](./.env.example). Key variables:

| Variable | Service | Purpose |
|----------|---------|---------|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | web | Supabase client (anon) |
| `VITE_CHAT_API_URL` | web | Where the chat widget posts |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | mcp-server | Server-side data + JWT validation |
| `GROQ_API_KEY` / `LLM_PROVIDER` | chat-api | LLM (else mock mode) |
| `MCP_SERVER_URL` | chat-api | MCP endpoint to drive |

---

## Deployment (public showcase)

**Backend → DigitalOcean App Platform** (both Node services from one spec):
```bash
doctl apps create --spec .do/app.yaml
```
Set `SUPABASE_SERVICE_KEY` and `GROQ_API_KEY` as encrypted secrets, and `FRONTEND_ORIGIN` to your frontend URL. `chat-api` is public; `mcp-server` is internal-only and reached via its private URL.

**Frontend → Vercel / Netlify** (static):
- Build: `pnpm --filter @queuemed/web build` → output `apps/web/dist`
- Set build-time `VITE_*` vars, including `VITE_CHAT_API_URL` = the deployed chat-api URL.

---

## Testing

```bash
pnpm typecheck                                   # all workspaces
pnpm --filter @queuemed/web test                  # web unit tests (vitest)
pnpm --filter @queuemed/chat-api exec tsx scripts/smoke-mcp.mts   # MCP transport + RBAC scoping
```

---

## Tech stack

React 18 · Vite · TypeScript · Tailwind · Radix UI · TanStack Query · Supabase (Postgres/Auth/RLS) · Model Context Protocol · Vercel AI SDK · Groq · Express · Turborepo · pnpm · Docker.

---

## Project layout

```
apps/
  web/         React SPA (patient + clinic console)
  chat-api/    AI agent — Vercel AI SDK tool-calling loop over MCP
  mcp-server/  MCP server — RBAC-gated domain tools (Streamable HTTP + stdio)
packages/
  core/        @queuemed/core — hexagonal business logic (services + ports)
supabase/      Postgres schema, RLS policies, migrations, RPCs
STRATEGY.md    Technical north star (architecture decisions & consolidation plan)
```

---

## Author

Built by **Sami Agourram**. Architecture & engineering notes in [`STRATEGY.md`](./STRATEGY.md).
This repository is a personal portfolio / showcase project.
