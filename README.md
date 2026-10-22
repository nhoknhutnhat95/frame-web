# Frame Review

A self-hosted video review tool. Upload video into projects, watch it in a
frame-accurate player, and leave time-stamped comments and drawings that anyone
on the team — or anyone holding a share link — can act on.

Content moves through a two-stage approval: the team reviews internally, then
the client decides. A client who does not answer inside the agreed window has
the version approved automatically, by a worker, on the record.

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
- **Search** — a workspace-wide command palette over projects and videos,
  scoped to what the viewer may actually open.
- **Share links** — public review links with view or comment permission, an
  optional expiry, and revocation.

Added in Phase 2:

- **Videos and versions** — a video is one piece of content; each upload is a
  numbered version of it. History, the change summary, and which version was
  approved all stay attached to the video, not scattered across files.
- **Two-stage approval** — upload → internal review → client review → approved,
  with change requests at either stage. Finishing an upload is what sends it. Nobody signs off their own upload, and a
  client decision is impossible before internal review has passed.
- **Seven roles** — workspace owner and admin, project admin, content creator,
  internal reviewer, client reviewer, viewer. A client reviewer is a first-class
  role, not a restricted viewer: they never receive internal versions, internal
  comments or internal activity.
- **Deadlines and automatic approval** — each review, internal and then the
  client's, has three days. If nobody decides in time, a worker passes the
  version on and records that the system did it.
- **Tags, filter, group and sort** — all held in the URL, so a filtered view is
  a link you can send.
- **Dashboards, activity and notifications** — role-aware queues, an append-only
  activity log per project, and in-app notifications with an unread count.
- **Invitations and membership** — invite by login name, picked from the
  installation's accounts or typed for one that does not exist yet, assign
  several roles, and suspend or remove a member.

### Not in this version

No transcoding (upload browser-playable files), no object storage, no realtime
multi-user cursors, no nested folders, no SSO, no email delivery. See
[Known limitations](#15-known-limitations).

---

## 2. Tech stack

| Layer      | Choice                                         |
| ---------- | ---------------------------------------------- |
| Framework  | Next.js 16.3 (App Router), React 19.2          |
| Language   | TypeScript 5.9, strict                         |
| Styling    | Tailwind CSS v4, shadcn/ui, dark-first tokens  |
| Database   | MongoDB 7.x driver, official `mongodb` package |
| Auth       | Better Auth, login name + password, MongoDB    |
| Validation | Zod 4 at every boundary                        |
| Media      | ffmpeg / ffprobe, invoked with argument arrays |
| Tests      | Vitest (unit + integration), Playwright (E2E)  |
| Deployment | Docker Compose, Node 24                        |

---

## 3. Prerequisites

- **Node.js 24 LTS** (Node 20.9+ works; 24 is what this was built and tested on)
- **pnpm 11** — `corepack enable` or `npm i -g pnpm`
- **MongoDB 6+** reachable on `localhost:27017`
- **ffmpeg and ffprobe** on `PATH`, or absolute paths in `.env.local`

Docker alone is enough if you would rather not install MongoDB and ffmpeg
locally — jump to [Docker deployment](#14-docker-deployment).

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

Or seed a whole cast — one account per role, sharing a workspace, with videos
sitting at every stage of the workflow. This is the one to use for trying the
review process out, because most of it only means anything between people:

```bash
pnpm seed:demo
```

| Login name     | Role              | What they can do                                       |
| -------------- | ----------------- | ------------------------------------------------------ |
| `admin`        | administrator     | Accounts, the audit log, the workers, and this project |
| `projectadmin` | project admin     | Members, roles, tags, overrides — in this project only |
| `creator`      | content creator   | Uploads, which sends for review; cannot approve        |
| `creator2`     | content creator   | A second creator                                       |
| `reviewer`     | internal reviewer | Approves internally, or asks for changes               |
| `reviewer2`    | internal reviewer | A second reviewer                                      |
| `client`       | client reviewer   | Sees only what passed internal review                  |
| `viewer`       | viewer            | Reads internal work, comments on nothing               |

The password is `1` for all of them. It is set by hashing it directly rather
than through sign-up, which enforces a minimum length — fine for a throwaway
local database, and the script refuses to run with `NODE_ENV=production`. Set
`DEMO_ROLE_PASSWORD` to use something else.

`pnpm seed:demo --reset` deletes the demo workspace and rebuilds it. Running it
without `--reset` tops up what is missing and leaves existing videos alone.

Three things worth doing once it is running:

- Sign in as `client`. Three of the five videos are simply absent — not greyed
  out, not "no permission", absent.
- Sign in as `creator` and try to approve your own upload. There is no button,
  and the API refuses it too.
- Sign in as `reviewer` to see a review queue that is not empty.

Start the dev server:

```bash
pnpm dev
```

And, in a second terminal, the review deadline worker — client reviews never
auto-approve without it:

```bash
pnpm worker:review-deadlines
```

Open <http://localhost:3000>. Sign up, or sign in with the seeded account
(`demo` / `Demo1234!` by default).

Upgrading a database created by the MVP? See
[Migrating an MVP database](#12-migrating-an-mvp-database) before signing in.

---

## 5. Environment variables

| Variable                                          | Required | Default                | Purpose                                                                                    |
| ------------------------------------------------- | -------- | ---------------------- | ------------------------------------------------------------------------------------------ |
| `NODE_ENV`                                        | no       | `development`          | Standard Node environment                                                                  |
| `NEXT_PUBLIC_APP_NAME`                            | no       | `Frame Review`         | Product name in the UI                                                                     |
| `MONGODB_URI`                                     | **yes**  | —                      | MongoDB connection string                                                                  |
| `MONGODB_DB`                                      | no       | `frame_review`         | Database name                                                                              |
| `BETTER_AUTH_SECRET`                              | **yes**  | —                      | Session signing key, 16+ characters                                                        |
| `BETTER_AUTH_URL`                                 | **yes**  | —                      | Origin the auth endpoints are served from                                                  |
| `PUBLIC_APP_URL`                                  | **yes**  | —                      | Origin used to build share links                                                           |
| `STORAGE_ROOT`                                    | no       | `./storage`            | Media root; must be outside `public/`                                                      |
| `MAX_UPLOAD_BYTES`                                | no       | `5368709120`           | Per-file upload limit (5 GB)                                                               |
| `UPLOAD_CHUNK_BYTES`                              | no       | `8388608`              | Chunk size (8 MiB)                                                                         |
| `UPLOAD_SESSION_TTL_HOURS`                        | no       | `24`                   | How long a resumable upload lives                                                          |
| `ALLOWED_VIDEO_MIME`                              | no       | `video/mp4,video/webm` | Accepted upload types                                                                      |
| `FFMPEG_PATH`                                     | no       | `ffmpeg`               | ffmpeg binary                                                                              |
| `FFPROBE_PATH`                                    | no       | `ffprobe`              | ffprobe binary                                                                             |
| `COMMENT_POLL_INTERVAL_MS`                        | no       | `10000`                | Comment refresh interval                                                                   |
| `MOBILE_APP_SCHEME`                               | no       | `framer://`            | Deep-link scheme the React Native app sends as its Origin                                  |
| `REVIEW_DEADLINE_INTERVAL_SECONDS`                | no       | `45`                   | How often the worker sweeps. Operational only — it does not change the three-day deadlines |
| `AUTH_SIGNIN_MAX` / `AUTH_SIGNUP_MAX`             | no       | `8` / `5`              | Auth attempts per window. Raise only for automated test runs                               |
| `DEMO_LOGIN` / `DEMO_PASSWORD` / `DEMO_USER_NAME` | no       | see `.env.example`     | Seed account: its login name, password and display name                                    |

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

Better Auth handles sign-up, sign-in and sessions by login name and password, with
`HttpOnly` cookies, `SameSite=Lax`, `Secure` in production, and rate limiting on
the sign-in and sign-up endpoints. The first sign-up creates a personal
workspace and a `workspace_owner` membership.

**Two levels.** A workspace role says what you are in the organisation; a
project role says what you may do in one project. A plain `workspace_member`
can see nothing until they appear in `project_members`. Workspace owners and
admins reach every project without being listed in one.

Project roles:

|                                    | viewer | client reviewer | internal reviewer | content creator | project admin |
| ---------------------------------- | :----: | :-------------: | :---------------: | :-------------: | :-----------: |
| View internal versions             |   ✅   |        —        |        ✅         |       ✅        |      ✅       |
| View client-visible versions       |   ✅   |       ✅        |        ✅         |       ✅        |      ✅       |
| Internal comments                  |   —    |        —        |        ✅         |       ✅        |      ✅       |
| Client comments                    |   —    |       ✅        |         —         |        —        |      ✅       |
| Upload a version                   |   —    |        —        |         —         |       ✅        |      ✅       |
| Internal approve / request changes |   —    |        —        |        ✅         |        —        |      ✅       |
| Client approve / request changes   |   —    |       ✅        |         —         |        —        |      ✅       |
| Assign existing tags               |   —    |        —        |         —         |       ✅        |      ✅       |
| Manage tags, members, settings     |   —    |        —        |         —         |        —        |      ✅       |
| Reopen, reissue, override          |   —    |        —        |         —         |        —        |      ✅       |

The matrix lives in `src/server/permissions/role-definitions.ts` as data, and
every check goes through `permission-service.ts`. There is one permission model
in the codebase, not one per feature.

**A client reviewer is not a viewer with things removed.** Their capability set
is built separately and deliberately excludes `version.viewInternal`,
`comment.internal` and `activity.viewInternal`. A version that was never handed
to them answers `404` — a draft, one in internal review, and one replaced before
it got that far alike — on the page, on the versions API, on the comments API,
and on the stream and poster routes, because all of them go through the same
`requireAssetAccess` door.

While the team revises a version the client asked changes on, the client keeps
it: their board, the review page and the versions list stand on the newest
version that reached them, marked "Đang sửa", and they may go on commenting on
it — the team is told when they do. The newer version shows up for them once it
passes internal review.

Authorization lives in the data layer, not in the UI or a proxy. Helpers
(`requireWorkspaceContext`, `requireProjectContext`, `requireVideoContext`,
`requireAssetAccess`, `requireVersionAccess`, `resolvePublicReviewAccess`)
re-derive the workspace from the stored document rather than trusting an id from
the request, which is what prevents reading another tenant's project by guessing
an id. A non-member gets `404`, not `403`, so ids stay unguessable.

Share tokens are 32 random bytes, base64url encoded. MongoDB stores only their
SHA-256, compared in constant time, and the raw token is never logged. Revoked
and expired links answer `410` with an explanation; an unknown token answers
`404`.

---

## 10. The review workflow

A **video** is a piece of content. A **version** is one upload of it. Decisions,
comments and deadlines attach to a version; the title, tags and reviewers belong
to the video.

```text
                                       internal approve            client approve
  upload ────────────────▶ pending ──────────────────▶ pending ──────────────────▶ approved
    ▲                      internal                    client        ▲
    │                       review                     review        │  auto-approve
    │                          │                          │          │  (deadline passed)
    │      request changes     │       request changes    │          │
    │◀── internal_changes ◀────┘       client_changes ◀───┘          │
    │        requested                    requested                  │
    └──────────────── new version, or admin reopen ──────────────────┘
```

There is no step between the two: a version goes to internal review the
moment its upload finishes, sent by whoever uploaded it. A version still waiting
there is replaced by the next upload, which takes its place in the queue; one
with the client is not, because what the client is reviewing must not change
under them. A draft is what is left when nothing could be sent — the file could
not be read, or an admin reopened an approved version — and it waits for the
next upload.

Rules the state machine enforces, in
`src/server/workflow/transition-policy.ts`:

- **No self-approval.** Whoever uploaded a version cannot approve it or request
  changes on it, even holding the reviewer role. An admin override does not lift
  this — it is the entire point of a two-person check.
- **Approved work stays approved.** A version the client signed off will not
  accept a new version uploaded over it. Resuming work on it is an admin
  reopening the video with a written reason, so that starting another round is a
  decision somebody made rather than a side effect of an upload.
- **No skipping internal review.** A client decision on a version with no
  recorded internal approval is refused.
- **Assignment narrows, it does not grant.** When a video names reviewers for a
  stage, only they decide. When it names nobody, anyone with the role may. At
  the internal stage an admin can step in either way, with a written reason that
  is stored on the decision. At the client's stage the project's admin decides
  as the client's reviewers do, with no reason asked — it is how a decision the
  client gave by phone gets written down. The client is still the one told when
  the stage opens.
- **First valid decision wins.** Transitions are a conditional update on
  `{_id, workflowStatus, workflowRevision}`, so two reviewers clicking at once
  produce one transition and one `409`, never two.
- **Decisions are immutable.** Each is an append-only record with a derived
  idempotency key, so a retried request records nothing new.

The bar above the player shows the current status, the deadline, and only the
actions the viewer may actually take. There are no disabled buttons standing in
for permissions the viewer does not have.

---

## 11. Deadlines and the worker

Each review has three days, with nothing to choose. Internal review counts from
the moment a version finishes uploading; when it passes, a client review request opens
and the client's three days start. The client is reminded four hours before
their deadline.

The client is considered to have responded when an **assigned** client reviewer
comments in the client thread, approves, or requests changes — before the
deadline. Opening the link, watching, or a comment from anyone else does not
count. The first such action atomically flips the request to `responded` and
cancels automatic approval; the version stays in client review until they decide.

If the client's deadline passes with no response, the worker approves the
version and records the decision with `source: "system"`; if internal review's
does, it approves internally and hands the version to the client. The screen says **Auto-approved**,
not "Approved" — an approval nobody looked at is not the same event.

```bash
pnpm worker:review-deadlines     # long-running, sweeps every 45s
pnpm review-deadlines:once       # a single pass, for cron
```

The worker claims each due request atomically before acting, so running two
copies, or restarting mid-pass, still produces exactly one approval and one
notification. A pass also sends due reminders, reconciles versions left in
`pending_client_review` with no live request, and writes a heartbeat that
`/api/health` reports as `ok`, `stale` or `unknown`.

**This service is required, not optional.** The three-day windows are a product
rule. Without the worker running, an unanswered request simply never resolves.

---

## 12. Migrating an MVP database

Phase 2 adds videos, versions, project members, tags, activity and
notifications. A database from the MVP is migrated in place:

```bash
pnpm migrate:phase2             # dry run: reports what would change
pnpm migrate:phase2 -- --apply  # perform it
pnpm migrate:phase2 -- --verify # check the result
```

It is idempotent — running it twice changes nothing the second time — and it
wraps each asset in a video of its own, maps legacy workspace roles onto their
Phase 2 equivalents, and backfills the fields the workflow needs.

**It never assigns `client_reviewer`.** No MVP role means "outside the company",
so inferring one would be guessing about who may see internal work. The report
lists every member and their new roles so an owner can assign client reviewers
deliberately.

Rolling back: the migration only adds documents and fields, so the MVP code
still reads a migrated database. Restore from a `mongodump` snapshot taken
before `--apply` if you need the original shape back.

---

## 13. Tests

```bash
pnpm test        # unit + integration (Vitest)
pnpm test:e2e    # end-to-end (Playwright)
pnpm a11y        # accessibility sweep (needs a server on :3210)
pnpm validate    # lint + typecheck + test + build
```

- **Unit** — time formatting, FPS fraction parsing, HTTP Range parsing, path
  containment and filename sanitisation, annotation coordinate mapping, Zod
  limits, the capability matrix, the transition policy (every allowed and
  refused transition, self-approval, stage order, assignment, override reasons,
  deadline arithmetic), share token hashing and expiry.
- **Integration** — run against a real MongoDB (`frame_review_test`) and a real
  filesystem: a full chunked upload of the checked-in fixture through assembly,
  ffprobe and poster generation; the workflow including concurrent decisions and
  idempotency; the deadline worker including exactly-once auto-approval; reviewer
  assignment; and search visibility.
- **E2E** — the five journeys from the spec: upload → comment → reload → seek;
  draw → resize → verify the annotation is still on the same part of the
  picture; share → guest comment → revoke; internal review → client review →
  versioning across four signed-in browsers; RBAC and privacy, checking the raw
  payloads rather than the rendered page; and three-day auto-approval, which
  runs the real worker script as a subprocess against the same database.

Integration tests read `.env.test` if present. The E2E suite builds and starts
the app on port 3100 against `frame_review_e2e` and `./storage-e2e`, so it never
touches development data.

The Playwright fixture is a 5-second test pattern generated with ffmpeg. No
copyrighted media is used anywhere in this repository.

Last full run: **299 unit and integration tests**, **8 E2E specs**, all passing,
with `pnpm lint` and `pnpm typecheck` clean and a successful production build.

---

## 14. Docker deployment

```bash
export BETTER_AUTH_SECRET=$(openssl rand -base64 32)
docker compose up -d --build
```

Three services come up: `mongo`, `app`, and `worker` — the review deadline
sweeper, built from the same repository as a second target in the Dockerfile. It
runs the TypeScript sources through `tsx`, so there is one copy of the worker
logic and it is the one the tests exercise. Without it, automatic approval never
happens; see [Deadlines and the worker](#11-deadlines-and-the-worker).

Tune the sweep with `REVIEW_DEADLINE_INTERVAL_SECONDS` (default 45). It does not
change the three-day deadlines, only how late an approval may land.

The app is on <http://localhost:3000>. Two named volumes hold the state:

- `mongo_data` → `/data/db`
- `media_data` → `/data/media`

Both survive `docker compose down` and a rebuild; back up `media_data` and take
`mongodump` snapshots of `mongo_data`. Only `docker compose down -v` destroys
them.

The app waits for Mongo's healthcheck before starting and has its own
healthcheck against `/api/health`, which reports the state of MongoDB, storage,
ffprobe and the deadline worker without revealing connection strings or paths. A
stale worker degrades the report but does not fail the probe — restarting the
app container would not fix the worker.

To create indexes and seed inside the running container:

```bash
docker compose exec app node -e "require('./server.js')"
```

For a fresh database, `pnpm db:indexes` from the host against the same
`MONGODB_URI` is usually simpler.

> **Note.** The Compose file is validated by `docker compose config`, and the
> worker's entrypoint was run directly against a real database on the
> development machine. The images themselves were not built: the Docker daemon
> was not running there. Everything else in this README was run and verified.

---

## 15. Known limitations

- **Single instance.** Local filesystem storage assumes one app container with a
  persistent volume. Running several replicas needs shared storage and
  coordination — replace `LocalMediaStorage` first.
- **Only H.264 in an MP4 plays as uploaded.** Everything else that is accepted
  — HEVC, AV1, VP9, VP8, a WebM, a QuickTime file — is kept as the original and
  played from an H.264 copy the transcode worker makes, so it cannot be watched
  until that copy exists. How long that takes depends on the video and the
  machine: a 97-minute 1080p60 AV1 file took 19 minutes on a desktop CPU. The
  upload dialog says so before the file is sent. A codec nothing here can decode
  is refused, with a message naming what is accepted.
- **Polling, not realtime.** Comments refresh every 10 seconds while the tab is
  visible. Fine for a handful of reviewers; not a live collaboration tool.
- **Guest rate limiting is in-process.** The public comment limit is held in
  memory, so it is per-instance. A multi-instance deployment needs Redis.
- **Variable frame rate videos** show approximate frame numbers and timecode,
  derived from the average rate. The player labels these `VFR`.
- **No email.** Invitations produce a link to copy and send by hand, and every
  notification is in-app only. Nothing leaves the server. The link is not the
  only way in: an invitation also waits on the projects page of whoever it was
  addressed to, with its own Accept button, so a link that was never passed on
  is not a dead end.
- **The notification bell is scoped to one workspace.** Being invited into a
  workspace you do not belong to yet therefore cannot reach it — that is what
  the invitation banner on the projects page is for. An invitation to another
  project in a workspace you are already in does show in the bell.
- **One decision completes a stage.** A single valid decision from an assigned
  reviewer finishes that stage. Quorum, multi-reviewer voting and parallel
  approval are out of scope.
- **Deadlines ignore the calendar.** Evenings, weekends and holidays all count
  toward the three days. There is no business-hours mode.
- **The worker is a single sweeper.** It is safe to run several copies — claims
  are atomic — but there is no queue, so a very large backlog is processed in
  interval-sized batches.

---

## 16. Upgrading to object storage and transcoding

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

## 17. Project layout

```text
src/
  app/                 routes: (auth), (app)/w/[workspaceSlug], review/[token], api/
  components/          app-shell, projects, workflow, upload, review, comments,
                       annotations, share, common, ui
  server/              auth, db, permissions, workflow, videos, projects, tags,
                       activity, notifications, workers, storage, upload, video,
                       comments, share, search, migrations, http
  lib/                 env, errors, logger, formatting, timecode, annotation math
  schemas/             Zod schemas for every API boundary
  hooks/               video clock, drawing state, element size, local storage
  test/                fixtures and integration helpers
scripts/               create-indexes, seed, cleanup-uploads, reconcile-storage,
                       migrate-phase2, process-review-deadlines
e2e/                   Playwright journeys
docs/                  DECISIONS, IMPLEMENTATION_STATUS, TEST_PLAN, screenshots
```

Maintenance scripts:

```bash
pnpm a11y                         # accessibility sweep over the real screens
pnpm cleanup:uploads              # expire abandoned uploads, fail stuck versions
pnpm reconcile:storage            # dry run: DB vs disk drift
pnpm reconcile:storage -- --apply # actually fix it
pnpm seed:demo                    # nine role accounts, one workspace, five videos
pnpm migrate:phase2               # dry run: MVP → Phase 2 data migration
pnpm review-deadlines:once        # one deadline sweep, for cron
```
