# Frame Review

A self-hosted video review tool. Upload video into projects, watch it in a
frame-accurate player, and leave time-stamped comments and drawings that anyone
on the team — or anyone holding a share link — can act on.

Built as a working application, not a mockup: every feature listed below reads
and writes real data in MongoDB and on disk.

---

## 1. What it does

- **Projects** — create, rename, archive, restore and hard-delete, in grid or
  list view with filter and sort held in the URL.
- **Chunked upload** — drag and drop MP4 or WebM. Files upload in 8 MiB chunks
  with live progress, cancel, retry and resume. A 5 GB file never lands in
  memory, on the client or the server.
- **Metadata and posters** — ffprobe reads duration, resolution, frame rate and
  codecs; ffmpeg renders a poster frame.
- **Review player** — play, scrub, volume, playback speed, loop, fullscreen, and
  time shown as Standard, Frames or Timecode.
- **Timeline comments** — comments attach to an exact timestamp, appear as
  markers on the scrubber, and seek the video when clicked. Edit, delete and
  resolve are governed by role.
- **Drawing annotations** — freehand, line, arrow and rectangle with a colour
  palette, undo, redo and clear. Drawings are stored as vectors and stay pinned
  to the picture across window resize and fullscreen.
- **Search** — a workspace-wide command palette over projects and videos.
- **Share links** — public review links with view or comment permission, an
  optional expiry, and revocation.

### Not in this version

No transcoding (upload browser-playable files), no object storage, no realtime
multi-user cursors, no version stacks, no nested folders, no SSO. See
[Known limitations](#12-known-limitations).

---

## 2. Tech stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16.3 (App Router), React 19.2 |
| Language | TypeScript 5.9, strict |
| Styling | Tailwind CSS v4, shadcn/ui, dark-first tokens |
| Database | MongoDB 7.x driver, official `mongodb` package |
| Auth | Better Auth, email + password, MongoDB adapter |
| Validation | Zod 4 at every boundary |
| Media | ffmpeg / ffprobe, invoked with argument arrays |
| Tests | Vitest (unit + integration), Playwright (E2E) |
| Deployment | Docker Compose, Node 24 |

---

## 3. Prerequisites

- **Node.js 24 LTS** (Node 20.9+ works; 24 is what this was built and tested on)
- **pnpm 11** — `corepack enable` or `npm i -g pnpm`
- **MongoDB 6+** reachable on `localhost:27017`
- **ffmpeg and ffprobe** on `PATH`, or absolute paths in `.env.local`

Docker alone is enough if you would rather not install MongoDB and ffmpeg
locally — jump to [Docker deployment](#11-docker-deployment).

---

## 4. Local setup

```bash
pnpm install
```

```bash
cp .env.example .env.local
```

Edit `.env.local` and set at minimum:

- `BETTER_AUTH_SECRET` — generate one with `openssl rand -base64 32`
- `MONGODB_URI` — if MongoDB is not on `localhost:27017`
- `FFMPEG_PATH` / `FFPROBE_PATH` — if the binaries are not on `PATH`

Create the indexes:

```bash
pnpm db:indexes
```

Optionally seed a demo account, project and a generated sample clip:

```bash
pnpm seed
```

Start the dev server:

```bash
pnpm dev
```

Open <http://localhost:3000>. Sign up, or sign in with the seeded account
(`demo@local.test` / `Demo1234!` by default). The whole path from a clean clone
to a running app is four commands.

---

## 5. Environment variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | Standard Node environment |
| `NEXT_PUBLIC_APP_NAME` | no | `Frame Review` | Product name in the UI |
| `MONGODB_URI` | **yes** | — | MongoDB connection string |
| `MONGODB_DB` | no | `frame_review` | Database name |
| `BETTER_AUTH_SECRET` | **yes** | — | Session signing key, 16+ characters |
| `BETTER_AUTH_URL` | **yes** | — | Origin the auth endpoints are served from |
| `PUBLIC_APP_URL` | **yes** | — | Origin used to build share links |
| `STORAGE_ROOT` | no | `./storage` | Media root; must be outside `public/` |
| `MAX_UPLOAD_BYTES` | no | `5368709120` | Per-file upload limit (5 GB) |
| `UPLOAD_CHUNK_BYTES` | no | `8388608` | Chunk size (8 MiB) |
| `UPLOAD_SESSION_TTL_HOURS` | no | `24` | How long a resumable upload lives |
| `ALLOWED_VIDEO_MIME` | no | `video/mp4,video/webm` | Accepted upload types |
| `FFMPEG_PATH` | no | `ffmpeg` | ffmpeg binary |
| `FFPROBE_PATH` | no | `ffprobe` | ffprobe binary |
| `COMMENT_POLL_INTERVAL_MS` | no | `10000` | Comment refresh interval |
| `DEMO_EMAIL` / `DEMO_PASSWORD` / `DEMO_USER_NAME` | no | see `.env.example` | Seed account |

`src/lib/env.ts` parses these with Zod and fails fast on boot when a required
value is missing or malformed. Never commit `.env`, secrets or media.

---

## 6. Storage layout

Media is deliberately **not** in `public/`: anything there would be served
without an authorization check. Files live under `STORAGE_ROOT` and are streamed
through route handlers that verify access first.

```text
${STORAGE_ROOT}/
  tmp/uploads/{uploadId}/000000.part …     # chunks in flight
  workspaces/{workspaceId}/
    projects/{projectId}/
      assets/{assetId}/
        original.mp4                        # or original.webm
        poster.jpg
```

Every path segment is a server-generated ObjectId and every extension comes
from a whitelist, so a user-supplied filename never reaches the filesystem. Each
resolved path is checked to still be inside `STORAGE_ROOT`, which defeats `..`
traversal, absolute paths and null bytes.

---

## 7. Upload protocol

`request.formData()` is never used for video: it would buffer the whole file in
memory. Uploads run in four steps.

**1. Create a session** — `POST /api/uploads`

```json
{ "projectId": "…", "fileName": "demo.mp4", "mimeType": "video/mp4", "byteSize": 123456789 }
```

Returns `uploadId`, `assetId`, `chunkSize`, `totalChunks` and any
`receivedChunks` already held.

**2. Upload chunks** — `PUT /api/uploads/{uploadId}/chunks/{index}`

Raw `application/octet-stream`, streamed straight to disk. The client runs at
most 3 chunks concurrently and retries with exponential backoff up to 3 times.
Chunk writes are **idempotent**: re-sending a chunk the server already holds at
the same size succeeds without rewriting, and a different size returns 409.

**3. Resume** — `GET /api/uploads/{uploadId}`

Returns which chunks landed. After a reload the client re-selects the file and
sends only what is missing.

**4. Complete** — `POST /api/uploads/{uploadId}/complete`

The server transitions `uploading → assembling` with a conditional update, so
two concurrent completes cannot both assemble. It then concatenates the chunks
through a file handle while computing SHA-256, fsyncs, and renames into place.
Only after that does it check magic bytes, run ffprobe, verify the codec is
browser-playable, and render a poster. An incompatible file is kept and marked
`error` with `UNSUPPORTED_CODEC` and a message explaining what to upload
instead — it is never silently discarded.

`DELETE /api/uploads/{uploadId}` cancels and removes the chunks.

---

## 8. Range streaming

`GET /api/assets/{assetId}/stream` checks the session and project access, then
serves the file with HTTP Range support:

- `206 Partial Content` with `Content-Range` and `Content-Length` for a valid range
- `200` with `Accept-Ranges: bytes` when no range is requested
- `416` with `Content-Range: bytes */total` for an unsatisfiable range
- `HEAD` returns headers with no body
- `Cache-Control: private, no-store`, so a shared cache never holds private media

Only the requested byte window is read, so seeking inside a 5 GB file costs a
few hundred kilobytes. The stream is destroyed as soon as the client aborts.
`GET /api/review/{token}/stream` does the same for share links, resolving the
token to exactly one asset.

The range parser is pure and unit-tested against `bytes=0-99`, `bytes=100-`,
`bytes=-100`, over-long ranges, inverted ranges, multi-range headers and
malformed input.

---

## 9. Auth and permissions

Better Auth handles email/password sign-up, sign-in and sessions, with
`HttpOnly` cookies, `SameSite=Lax`, `Secure` in production, and rate limiting on
the sign-in and sign-up endpoints. The first sign-up creates a personal
workspace and an `owner` membership.

Roles and what they may do:

| | viewer | commenter | editor | owner |
| --- | :-: | :-: | :-: | :-: |
| View projects, videos, comments | ✅ | ✅ | ✅ | ✅ |
| Comment, edit/delete/resolve **own** | — | ✅ | ✅ | ✅ |
| Create/rename/archive projects | — | — | ✅ | ✅ |
| Upload, rename, delete videos | — | — | ✅ | ✅ |
| Edit/delete/resolve **any** comment | — | — | ✅ | ✅ |
| Create and revoke share links | — | — | ✅ | ✅ |
| Hard-delete a project | — | — | — | ✅ |

Authorization lives in the data layer, not in the UI or a proxy. Helpers
(`requireWorkspaceMember`, `requireProjectAccess`, `requireAssetAccess`,
`resolvePublicReviewAccess`) re-derive the workspace from the stored document
rather than trusting an id from the request, which is what prevents reading
another tenant's project by guessing an id. A non-member gets `404`, not `403`,
so ids stay unguessable.

Share tokens are 32 random bytes, base64url encoded. MongoDB stores only their
SHA-256, compared in constant time, and the raw token is never logged. Revoked
and expired links answer `410` with an explanation; an unknown token answers
`404`.

---

## 10. Tests

```bash
pnpm test        # unit + integration (Vitest)
pnpm test:e2e    # end-to-end (Playwright)
pnpm validate    # lint + typecheck + test + build
```

- **Unit** — time formatting, FPS fraction parsing, HTTP Range parsing, path
  containment and filename sanitisation, annotation coordinate mapping, Zod
  limits, the permission matrix, share token hashing and expiry.
- **Integration** — run against a real MongoDB (`frame_review_test`) and a real
  filesystem, including a full chunked upload of the checked-in fixture through
  assembly, ffprobe and poster generation.
- **E2E** — the three journeys from the spec: upload → comment → reload → seek;
  draw → resize → verify the annotation is still on the same part of the
  picture; and share → guest comment → revoke.

Integration tests read `.env.test` if present. The E2E suite builds and starts
the app on port 3100 against `frame_review_e2e` and `./storage-e2e`, so it never
touches development data.

The Playwright fixture is a 5-second test pattern generated with ffmpeg. No
copyrighted media is used anywhere in this repository.

---

## 11. Docker deployment

```bash
export BETTER_AUTH_SECRET=$(openssl rand -base64 32)
docker compose up -d --build
```

The app is on <http://localhost:3000>. Two named volumes hold the state:

- `mongo_data` → `/data/db`
- `media_data` → `/data/media`

Both survive `docker compose down` and a rebuild; back up `media_data` and take
`mongodump` snapshots of `mongo_data`. Only `docker compose down -v` destroys
them.

The app waits for Mongo's healthcheck before starting and has its own
healthcheck against `/api/health`, which reports the state of MongoDB, storage
and ffprobe without revealing connection strings or paths.

To create indexes and seed inside the running container:

```bash
docker compose exec app node -e "require('./server.js')"
```

For a fresh database, `pnpm db:indexes` from the host against the same
`MONGODB_URI` is usually simpler.

> **Note.** The Compose stack is written to spec but was not executed on the
> development machine, which had no Docker daemon. Everything else in this
> README was run and verified.

---

## 12. Known limitations

- **Single instance.** Local filesystem storage assumes one app container with a
  persistent volume. Running several replicas needs shared storage and
  coordination — replace `LocalMediaStorage` first.
- **No transcoding.** Upload MP4 (H.264 / AAC) or WebM (VP8 / VP9 with Opus or
  Vorbis). Anything else is stored but marked `UNSUPPORTED_CODEC`.
- **Polling, not realtime.** Comments refresh every 10 seconds while the tab is
  visible. Fine for a handful of reviewers; not a live collaboration tool.
- **Guest rate limiting is in-process.** The public comment limit is held in
  memory, so it is per-instance. A multi-instance deployment needs Redis.
- **Variable frame rate videos** show approximate frame numbers and timecode,
  derived from the average rate. The player labels these `VFR`.
- **One workspace per user.** There are no invitations yet; the role system is
  in place and tested, but has no UI to assign roles.

---

## 13. Upgrading to object storage and transcoding

Both are contained changes, by design.

**Object storage (S3 / R2).** Everything that touches media goes through the
`MediaStorage` interface in `src/server/storage/media-storage.ts`. Add an
`S3MediaStorage` implementing the same nine methods and return it from
`getMediaStorage()`. Chunk uploads map onto S3 multipart uploads almost
one-to-one, `createReadStream` becomes a ranged `GetObject`, and the streaming
route can either proxy or hand out presigned URLs. Nothing above that interface
changes.

**Transcoding.** Today `completeUpload` probes and posters inline. For
transcoding, enqueue a job after assembly instead, leave the asset in
`processing`, and let a worker write renditions and flip it to `ready`. The
status field, the processing UI and the polling that already refreshes the
project page all work as-is. Adding an HLS rendition means storing a playlist
key alongside `storageKey` and pointing the player at it when present.

---

## 14. Project layout

```text
src/
  app/                 routes: (auth), (app)/w/[workspaceSlug], review/[token], api/
  components/          app-shell, projects, assets, upload, review, comments,
                       annotations, share, common, ui
  server/              auth, db, permissions, storage, upload, video, comments,
                       share, search, http
  lib/                 env, errors, logger, formatting, timecode, annotation math
  schemas/             Zod schemas for every API boundary
  hooks/               video clock, drawing state, element size, local storage
  test/                fixtures and integration helpers
scripts/               create-indexes, seed, cleanup-uploads, reconcile-storage
e2e/                   Playwright journeys
docs/                  DECISIONS, IMPLEMENTATION_STATUS, TEST_PLAN, screenshots
```

Maintenance scripts:

```bash
pnpm cleanup:uploads              # expire abandoned uploads, remove orphan chunks
pnpm reconcile:storage            # dry run: DB vs disk drift
pnpm reconcile:storage -- --apply # actually fix it
```
