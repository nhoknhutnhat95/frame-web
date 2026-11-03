# Deploying

Ubuntu, PM2, and a reverse proxy. The Docker path is at the end; Windows Server
has [its own guide](DEPLOY-WINDOWS.md).

## What has to be running

Four things, and the last two are the ones that get forgotten.

|                                |                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| **MongoDB**                    | Standalone is enough. Nothing here uses change streams or transactions.                   |
| **The web server**             | `next start`. Serves the app and streams media through handlers that check who is asking. |
| **The review deadline worker** | Auto-approves an unanswered review and sends the reminders before it.                     |
| **The transcode worker**       | Builds the smaller copies of an upload. Runs `ffmpeg`.                                    |

The two workers are not optional and they are not background niceties. The
review timeouts are a **product rule** — each review passes on its own after
three days, internal and then the client's — and the countdown on the screen is a
drawing of that rule, not the thing itself. With no worker awake, the card
counts down to zero and stays there. Nothing errors, and the board looks
correct.

## Prerequisites

```bash
sudo apt update && sudo apt install -y ffmpeg git curl
```

`ffmpeg` brings `ffprobe`, which the app uses for metadata and posters and the
transcoder uses for the renditions.

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs
```

```bash
sudo npm install -g pnpm@11.22.0
```

Pinned to the version in `package.json`'s `packageManager`. Installed rather
than enabled through corepack: corepack is not in every Node build, and where
it is, it fetches pnpm on first use — which makes the first deployment depend
on one more network call than it needs to. A mismatched pnpm will warn on
`--frozen-lockfile`, and can refuse outright if the lockfile format has moved.

```bash
sudo npm install -g pm2
```

MongoDB 8 from the official apt repository, or a URI pointing at one elsewhere.

## First deployment

**1. Get the code and its dependencies.**

```bash
git clone <repo> /srv/frame-review && cd /srv/frame-review
```

```bash
pnpm install --frozen-lockfile
```

**2. Write `.env`.** Not `.env.local` — that name is for a developer's machine.
`.env.example` documents every variable; these are the ones with no useful
default:

```ini
NODE_ENV=production
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB=frame_review
BETTER_AUTH_SECRET=<openssl rand -base64 32>
BETTER_AUTH_URL=https://review.example.com
PUBLIC_APP_URL=https://review.example.com
STORAGE_ROOT=/srv/frame-review/storage
```

`STORAGE_ROOT` **must be absolute.** It is resolved against the working
directory of whichever process reads it, so a relative path can mean three
different directories to the web server and the two workers — the upload lands
somewhere the transcoder never looks, and none of them reports a problem. It
must also never be under `public/`: media is streamed through route handlers
that check permissions, and anything under `public/` is served by Next without
them.

Inside the repository is fine — `/storage*` is already in `.gitignore` — as
long as nothing in your deploy runs `git clean -fdx`. That flag exists to
delete ignored files, and it will take every asset with it while leaving the
database full of rows that point at nothing.

If the app answers to a second name — a subdomain in front of the same server,
a tunnel, a staging alias — add it. Both the auth endpoints and Next's asset
check refuse an origin they were never told about:

```ini
EXTRA_TRUSTED_ORIGINS=review.example.com,staging.example.com
```

**3. Make the storage directory**, owned by whoever runs PM2.

```bash
mkdir -p /srv/frame-review/storage
```

**4. Build.** The build reads `.env` — several modules validate configuration
at import — but it does not connect to MongoDB, so this works before the
database is reachable.

```bash
pnpm build
```

Changing a variable later almost never means building again. Everything the
server reads goes through `env()`, which parses `process.env` when it runs, so
`MONGODB_URI`, `PUBLIC_APP_URL`, `BETTER_AUTH_URL` and the rest take effect on
`pm2 restart all`. The exception is anything prefixed `NEXT_PUBLIC_` — Next
replaces those with their value at build time, so `NEXT_PUBLIC_APP_NAME` is the
one variable here that needs a rebuild.

**5. Create the indexes.**

```bash
pnpm db:indexes
```

**This step is not optional and nothing else performs it.** There is no startup
hook; `createIndexes` is called by the seeds and by the test helper and by
nothing in the running app. Skip it and the installation comes up perfectly
with no unique constraints at all — two tags with the same name, two folders
beside each other, two ratings from one person — and the collated indexes
missing, so A–Z quietly falls back to byte order. It also runs the migrations
that have to precede an index, which is why it is a step rather than a
convenience.

It is idempotent and prints what it created — 56 lines at the time of writing.
It is also the best smoke test at this point: it loads `.env` through `env.ts`,
which fails fast and names every variable that is missing or malformed, and
then it connects. If this passes, the configuration and the database are both
good.

**6. Start the processes.**

```bash
pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
```

`ecosystem.config.cjs` defines all three and pins their working directory. Read
it before changing it — the comments explain why each is separate.

## Reverse proxy

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 16m;
    proxy_read_timeout 300s;
}
```

`client_max_body_size` **must exceed `UPLOAD_CHUNK_BYTES`**, which defaults to
8 MiB. Nginx defaults to 1 MiB, so left alone every upload fails on its first
chunk — and the refusal comes from nginx, so nothing appears in the
application's logs to explain it.

## The first administrator

Sign up through the interface, then promote that account by hand, by the
login name it signed up with:

```bash
mongosh frame_review --eval 'db.user.updateOne({username:"you"},{$set:{isAdmin:true}})'
```

The collection is `user`, singular — `COLLECTION_NAMES.authUsers` in
`src/server/db/collections.ts`, which is what the app itself reads.

There is no in-app path for this, deliberately. The only code that writes
`isAdmin` is `scripts/set-default-passwords.ts`, and it refuses to run under
`NODE_ENV=production` — it gives every account the same short password, which
is a development convenience and would be an incident anywhere else.

## Verifying

```bash
curl -s localhost:3000/api/health | jq
```

Read the JSON rather than the exit code. The probe reports four checks by name
and only two of them decide the status code:

```json
{
  "status": "ok",
  "checks": {
    "mongodb": "ok",
    "storage": "ok",
    "ffprobe": "ok",
    "reviewDeadlineWorker": "ok"
  }
}
```

`mongodb` and `storage` failing return 503. **`ffprobe` and the worker can both
say `error` while the endpoint returns 200**, because the app still serves and
restarting it would not fix either. So a passing `curl -f` is not a passing
deployment — look at the fields.

`storage: ok` means the directory exists and is writable by the web process. It
does not mean the workers agree about where it is; that is what an absolute
`STORAGE_ROOT` is for.

**The transcode worker is not in this probe at all** — `reviewDeadlineWorker`
is the only one reported. A dead transcoder leaves every check above saying
`ok`.

Then the admin area's **worker page**, which answers the question a heartbeat
cannot: not only whether each worker is alive, but whether it is running the
rules this build asks for. It is the one place that catches a worker that has
been up for a week enforcing a deadline the app no longer has.

```bash
pm2 logs frame-transcodes --lines 20
```

If `ffmpeg` is missing from `PATH`, this is where it says so — that worker dies
on its first pass while the web process stays green.

## Every deployment after

```bash
git pull && pnpm install --frozen-lockfile && pnpm build && pnpm db:indexes && pm2 restart all
```

`pm2 restart all`, not `pm2 restart frame-web`. **A worker holds the code it
loaded when it started.** Change a review deadline, restart only the web
process, and the screen will call a version overdue while the worker sweeps for
a timeout that no longer exists — with a heartbeat reading `ok` the whole time.
That has happened here; the worker page in the admin area exists because of it,
and will tell you when it happens again.

Run `pnpm db:indexes` on every deployment, not only the first. Index
definitions change with the code, and a stale index is not an error — it still
exists, it is still chosen by the planner, and it quietly stops doing its job.

## What goes wrong, and what it looks like

| Symptom                                                | Cause                                                                                                                                          |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Uploads fail immediately, nothing in the app's logs    | `client_max_body_size` below `UPLOAD_CHUNK_BYTES`                                                                                              |
| Reviews never auto-approve, countdown sits at zero     | Deadline worker not running                                                                                                                    |
| Videos play but never at a lower resolution            | Transcode worker not running, or `ffmpeg` missing — or `LIGHTER_COPIES=false` or `TRANSCODE=false`, which ask for exactly that                 |
| A MOV or HEVC upload plays in one browser, not another | `TRANSCODE=false`: nothing makes the H.264 copy that plays everywhere, so the original is streamed as it is                                    |
| Duplicate tags and folders can be created              | `pnpm db:indexes` never ran                                                                                                                    |
| Names sort with capitals first, accents last           | Same — the collated indexes are missing                                                                                                        |
| Sign-in refused on a second domain                     | That name is not in `PUBLIC_APP_URL` or `EXTRA_TRUSTED_ORIGINS`                                                                                |
| Uploads succeed but never finish processing            | The workers resolve `STORAGE_ROOT` differently from the web process                                                                            |
| Screen and worker disagree about a deadline            | Worker not restarted after a deploy — see the admin worker page                                                                                |
| Workers report "never seen" and their logs are empty   | PM2 is loading the `tsx` shim as JavaScript. It needs `exec_mode: "fork"` and `interpreter: "none"`, both of which `ecosystem.config.cjs` sets |
| Every write takes about two seconds, reads are instant | The replica set is acknowledging majority writes only on its heartbeat. Compare `w:1` against `w:majority` directly before blaming the app     |

## Accounts from before login names

An account signs in with a login name — `tuan`, `ngoc.anh` — not an address.
An installation that ran before that has accounts keyed on the address they
signed up with, and `pnpm db:indexes` names them the first time it runs on the
new build: each gets the part of its address before the `@`, the older account
keeping the name where two would share it. It prints what it did, once:

```text
Gave a login name to 3 account(s) made before there were any:
  tuan    was tuan@congty.vn  (Tuấn A)
  tuan2   was tuan@khach.vn  (Tuấn B)
  ngoc    was ngoc@congty.vn  (Ngọc)
  The old address still signs each of them in.
```

Keep that output, or read the names off the admin area's user list afterwards.
Nobody is locked out in the meantime: the address somebody has saved in their
browser goes on working at sign-in, for those accounts only. Everything on
screen calls them by the new name, and it is the name to type to invite them.

Invitations were made out to an address too. One whose address had an account
now waits for that account under its new name. An open one whose address had
none is revoked, because the name its invitee will pick cannot be known —
invite those people again, by login name.

## Docker instead

`docker-compose.yml` describes the same shape: MongoDB, the app, both workers,
and a one-shot `indexes` service the other three wait on.

```bash
BETTER_AUTH_SECRET=$(openssl rand -base64 32) PUBLIC_APP_URL=https://review.example.com docker compose up -d --build
```

Media lives in the `media_data` volume — that is the one to back up. The
transcoder mounts it writable; the deadline worker mounts it read-only, because
it decides things and does not produce files.

## Uploads not every player plays

Only H.264 in an MP4 is streamed as uploaded. Anything else — HEVC, which an
iPhone records by default, AV1, VP9, VP8, a WebM, a QuickTime file — is
accepted, kept exactly as uploaded, and never streamed. The transcode worker
makes H.264 copies from it, at the clip's own height when it is smaller than
the ladder, and those are what plays. Until the first copy exists the card says
"đang dựng bản phát được" and the review page shows a stage saying the same, so
**such an upload that sits there is the transcode worker not running** — the
symptom table above has it as "videos play but never at a lower resolution";
for these it is "videos do not play at all".

An installation that ran before this existed has HEVC uploads marked as refused.
Rescue them once, after deploying:

```bash
pnpm backfill:transcodable
```

It flips each refused version to ready, makes the poster the refusal skipped,
and queues the worker. Idempotent: a second run finds nothing left to do.

An installation from before D138 streams AV1, VP9 and VP8 uploads, and anything
in a WebM, as they arrived — which plays in Chrome and not on an iPhone before
the 15 Pro. Queue their copies once, after deploying:

```bash
pnpm backfill:playable-copies
```

It marks each such version as not streamed and queues the worker, keeping any
copies it already has to play from meanwhile. A version with none cannot be
watched until the worker has made one, and a long one takes a while on a small
server, so `--limit 5` first shows the cost. A version a worker is encoding at
that moment is left for the next run. Idempotent: a second run finds nothing
left to do.
