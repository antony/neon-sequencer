# Neon Sequencer

A web-based, multi-user music sequencer you can drive by hand, from Claude via MCP, or from the in-app prompt box. Built with SvelteKit (Svelte 5), Tone.js and pnpm 11.

## Run it

```bash
cp .env.example .env   # add ANTHROPIC_API_KEY for the in-app assistant
pnpm install
pnpm dev
```

Open http://localhost:5173, register an account and create a project.

## How it fits together

- **Song format** (`src/lib/song/schema.ts`): one JSON document per song. Time is in beats, pitch is MIDI, drums use the General MIDI map. Import and export as JSON or YAML.
- **Tools** (`src/lib/server/tools.ts`): one set of editing tools (`create_project`, `get_song`, `add_track`, `write_notes`, `write_drum_pattern`, `assign_sample`...). They are exposed:
  - as an MCP server at `/mcp` (Streamable HTTP, authenticated with a personal API token from Settings)
  - to Claude via the Claude API for the in-app prompt box (`src/lib/server/assistant.ts`)
- **Live updates**: every change is versioned and broadcast over server-sent events, so edits made from Claude appear in the open editor immediately.
- **Audio** (`src/lib/audio/engine.ts`): Tone.js playback with synth presets, built-in synthesized drums, and imported samples.
- **Online samples** (`src/lib/server/online-samples.ts`, `src/lib/server/providers/freesound.ts`): search Freesound from the Samples panel or let Claude do it (`search_online_samples`, `add_online_sample`). Searches use the song as context: loops are matched to its tempo, and optionally to the key estimated from its notes. Every online sample keeps its author, licence and link, and `/api/projects/<id>/credits` lists what a song needs to credit.
- **Connections** (Settings): per-user accounts for sample providers. Credentials are encrypted at rest. Freesound works three ways:
  - the app's own API key: search plus 128 kbps MP3 previews for everyone
  - a user's own API key
  - "Connect account" (OAuth with PKCE): original-quality files
- **Hum a melody** (`src/lib/audio/mic.ts`, `src/lib/audio/pitch.ts`): record the mic with a count-in, detect pitch in the browser (YIN), split and quantize to notes on the song grid, then add them to a track or hand them to Claude as a starting point. Unit tests: `pnpm test`.

## Connect Claude via MCP

Create a token in **Settings**, then:

```bash
claude mcp add --transport http neon-sequencer http://localhost:5173/mcp --header "Authorization: Bearer <token>"
```

For Claude Desktop, use `mcp-remote` (snippet shown in Settings).

## Infrastructure abstractions

| Concern | Local | Production | Where |
|---|---|---|---|
| Database | libSQL file (`file:./data/app.db`) | Bunny Database (`libsql://...`); Postgres also supported | `src/lib/server/db` (Kysely, portable migrations run on startup) |
| Sample storage | Local disk | Bunny storage zone attached to the app (HTTP API); any S3 store also supported | `src/lib/server/storage.ts`, `src/lib/server/bunny-storage.ts` |
| Live events | In-memory | In-memory on each instance, plus database polling across instances | `src/routes/api/projects/[id]/events` |
| Hosting | `pnpm dev` | Bunny Magic Containers (Docker, linux/amd64) | `Dockerfile`, `.github/workflows/deploy.yml` |

## Not built yet

- Sharing projects between users
- OAuth for MCP (currently personal bearer tokens)

## Deploying to Bunny

Production runs as a Docker container on **Magic Containers**, with **Bunny Database** (libSQL) and samples in a **Bunny storage zone** attached to the app. Settings live in env vars, listed in `.env.example`.

### One-off setup in the Bunny dashboard
1. **Samples**: attach a storage zone to the Magic Containers app. Bunny injects `STORAGE_ZONE`, `STORAGE_ACCESS_KEY`, `STORAGE_HOSTNAME` and `STORAGE_REGION`, and the app switches to the zone automatically. S3 compatibility isn't needed.
2. **Database**: create a database. Under Access, generate a full-access token.
3. **Magic Containers**: create an app from the image `ghcr.io/<owner>/<repo>:<tag>`:
   - Endpoint: CDN, container port **3000**
   - Health checks: Readiness and Liveness, HTTP GET `/healthz` on port 3000. It returns 503 if the database or the storage zone can't be reached.
   - Environment variables:
     ```
     ORIGIN=https://<your public hostname>
     ANTHROPIC_API_KEY=...
     CONNECTIONS_SECRET=<long random string>
     FREESOUND_API_KEY=...
     FREESOUND_CLIENT_ID=...
     ```
   - On Freesound, set the API credential's callback URL to `https://<your public hostname>/settings/connections/freesound/callback`.
   - Database: link the database to the app, which injects `BUNNY_DATABASE_URL` and `BUNNY_DATABASE_AUTH_TOKEN`. Or set `DATABASE_URL` and `DATABASE_AUTH_TOKEN` yourself.
   - The schema migrates itself on first start.

Check the connections from your machine before deploying, with the production values in `.env`:

```bash
pnpm check:bunny
```

### Continuous deploys
`.github/workflows/deploy.yml` runs `pnpm check` and `pnpm test`, builds a linux/amd64 image and pushes it to GitHub Container Registry. It then calls Bunny's `container-update-image` action to roll the app to the new tag.

The repo needs:
- a variable `BUNNY_APP_ID`
- a variable `BUNNY_CONTAINER_NAME`, the name of the container inside the app (defaults to `app`)
- a secret `BUNNY_API_KEY` (account API key)

If the GHCR package is private, also add a GitHub registry credential under Magic Containers > Image Registries.

If the app ever starts without a linked database or attached storage zone, it logs a warning at startup: it would then be using files inside the container, which are lost on redeploy.

### Running more than one instance
The app is safe to scale out:
- Sessions and projects live in the database, and samples in the storage zone, so every instance sees the same data.
- Live updates reach every instance by polling the project version (`LIVE_POLL_MS`, default 1.5s).

The in-app assistant keeps its HTTP response alive while Claude works, so Bunny's 60-second header timeout doesn't cut long replies short.

### Things to know
- Bunny Database is in **public preview**, so expect changes.
- The Freesound API is free for **non-commercial** use only. A commercial product needs an agreement with Freesound. Its limits are 60 requests a minute and 2,000 a day, and original downloads 30 a minute and 500 a day.
- Bunny Database's public-preview limit is 1 GB per database.
- I haven't tested the app against real Bunny services yet. Run `pnpm check:bunny` first.
- The Docker build installs pnpm from the npm registry tarball, verified against its SHA-512, because `npm install -g` fails inside `node:26` images.
