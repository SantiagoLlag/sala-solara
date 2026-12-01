# Sala Solara del Mar

A virtual sales room for a residential development in Cabo San Lucas, with a voice concierge in Spanish and English that moves the screen while it talks. Built by Santiago Llaguno, sales associate at Los Cabos Sotheby's International Realty, on the listings published in the local MLS on 2026-09-29. The live room runs at [sala-solara.vercel.app](https://sala-solara.vercel.app).

This is a sanitized copy of the private project: same code and data model, without photos, brand assets or internal notes. The section "What was removed" lists each cut.

## What it does

The room has seven scenes: views, residences, amenities, a location map, spec sheets with a comparator, buying, and an overview of all photos. The visitor taps through them, or talks.

The voice concierge runs on ElevenLabs Agents, one agent per language. It drives the screen through eight client tools, in three groups:

| Group | Tools |
|---|---|
| Move the screen | `show_scene`, `show_unit`, `show_visual`, `show_location` |
| Show detail | `show_specs` (one unit or the comparator), `show_amenity` |
| Close | `show_contact_form`, `note_for_advisor` |

One rule protects the visitor: if they just touched the screen, the agent does not change the view.

Behind the agent, Claude Sonnet answers through a proxy in this repo (`src/lib/llm-proxy.ts`). The proxy translates the custom-LLM calls from ElevenLabs into Anthropic's API and caches them; if it fails, ElevenLabs falls back to its native model. When the conversation ends, `src/scripts/brief.js` writes a brief for the sales team, and the agent fills 16 data-collection fields that hold no personal data.

Two pieces keep the room private when needed. `gate/gate.js` is an edge middleware: with `SALA_PASSWORD` set, a neutral landing asks for the key; without it, the room is open. `/api/session` hands the browser a one-use signed URL, so the agent ids stay on the server.

## Data

`src/data/solara-data.json` holds the six residences listed in the MLS on 2026-09-29 and the shared facts: HOA, services, title, visits. Each block carries a `source` tag (`mls`, `mls-remarks`, `fh` for the developer's site, `general`). Figures appear as the MLS gives them. Where the MLS omits a unit, the room says so: the HOA reads "350 a month, currency to confirm". In this copy, `doNotSay` and `meta.sources` are empty.

## Agent

`agent/` holds the system prompts in both languages, the first messages, the tool definitions, the data-collection fields and `deploy.py`, which creates or updates the two agents and is idempotent. `agent/eval/tests.json` has ten tests: price and cash discounts, HOA currency, unnamed models, comparisons, rental yield, internal data, distances, financing, showings and construction status. `agent/eval/run.py` runs them on ElevenLabs and then applies the linter in `rules.json`.

## What was removed, and why

- 372 photos and the cover poster. They are MLS and developer material. `npm run media` rebuilds them from a `media-src/` folder that you provide; see `scripts/build-media.py`.
- Brand assets in `public/brand/`: the logos of the listing office and the brokerage.
- `doNotSay`, `meta.sources`, the listing agents' names, unit numbers and price history. They are confidential to the listing.
- Agent ids, secret ids, eval transcripts and environment files.

## Run it locally

```bash
npm install
npm run dev -- --port 4323
```

Without environment variables the room works in "no agent" mode: tap-through plus a guided demo tour. With `ELEVENLABS_API_KEY` and the agent ids, `/api/session` turns the voice on. The variables are listed in `.env.example`.

## Deploy

Vercel with the Astro adapter. `npm run build` outputs the static site and the API routes, then `scripts/add-gate.mjs` injects the gate. Set `SALA_PASSWORD` to close the room; remove it to open it.

## Session endpoint

`/api/session` returns a signed URL, and each one opens a billed voice or text session. The room asks for one only when the visitor starts a conversation, never on page load. The endpoint accepts only a same-origin `POST` with a JSON body (`src/lib/session-guard.ts`, tests with `npm test`). Those checks stop other sites from using a visitor's browser; they do not stop a script that forges headers. The limits below do.

| Variable | Where | Effect |
|---|---|---|
| `TURNSTILE_SECRET_KEY` | Vercel, server | With it set, `/api/session` requires a valid Cloudflare Turnstile token |
| `PUBLIC_TURNSTILE_SITE_KEY` | Vercel, build | With it set, the room gets a token before asking for a session. Set both Turnstile keys or neither, then redeploy |
| `SESSION_ALLOWED_ORIGINS` | Vercel, server | Optional. Extra origins allowed to call the endpoint, comma-separated, if the room is also served on another domain |

Set up outside the code:

1. **Rate limit.** In Vercel, Firewall, add a custom rule: request path equals `/api/session`, action Rate Limit with a fixed window of 60 seconds and 5 requests per IP, and Deny once the limit is hit.
2. **Bot check.** In Cloudflare, Turnstile, add a widget limited to the room's hostname, and put its two keys in the variables above.
3. **Call limits.** `agent/deploy.py` sets a concurrency limit and a daily limit on each agent (`AGENT_CONCURRENCY_LIMIT`, `DAILY_CALL_LIMIT`). Run it once per language to apply them; the verification output prints `call_limits`.
4. **LLM key.** Give the room its own Anthropic API key, in a workspace of its own with a monthly spend limit, so abuse here cannot use up a key that other rooms share. Put it in `ANTHROPIC_API_KEY` in Vercel.

## Lineage

A fork of the private sales room built for Pacific Villas at Oleada Los Cabos, through an intermediate listing room. Same engine, different data and brand.

## License

Code under the MIT license, see `LICENSE-CODE`. Prompts, tests, data and texts: all rights reserved. This repository is Santiago Llaguno's own work and is not endorsed by the developer or the listing office.
