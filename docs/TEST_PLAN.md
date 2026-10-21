# Test plan

## Layers

| Layer       | Runner        | Location               | Covers                                                                                                                                               |
| ----------- | ------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | Vitest (node) | `src/**/*.test.ts`     | Pure logic: time formatting, range parsing, path safety, annotation geometry, Zod limits, the capability matrix, the transition policy, share tokens |
| Integration | Vitest (node) | `src/**/*.int.test.ts` | Services against a real MongoDB and a real filesystem                                                                                                |
| E2E         | Playwright    | `e2e/*.spec.ts`        | The five core journeys against a production build                                                                                                    |

Current totals: **310 unit and integration tests across 17 files**, **9 E2E
specs**. All green.

## Commands

```bash
pnpm test          # unit + integration
pnpm test:e2e      # Playwright
pnpm validate      # lint + typecheck + test + build
```

Integration tests use `frame_review_test` and `./storage-test`; E2E uses
`frame_review_e2e` and `./storage-e2e`. Neither touches development data.
Copy the values in `.env.test` if you want to point them elsewhere.

`fileParallelism` is off: the integration suites share one database and must not
interleave.

## Required unit coverage (spec §29.1)

- [x] `formatStandardTime` — MM:SS / HH:MM:SS, truncation, invalid input
- [x] `formatFrameNumber` — with and without a known duration
- [x] `formatTimecode` — HH:MM:SS:FF, frame field always below the rate
- [x] FPS fraction parser — `30000/1001`, `24000/1001`, `0/0`, malformed
- [x] Range header parser — closed, open-ended, suffix, over-long, inverted,
      multi-range, malformed, empty file, single-byte file
- [x] Filename and path sanitisation — traversal, absolute paths, null bytes,
      Windows reserved names, control characters
- [x] Permission matrix — asserted exhaustively per role and action
- [x] Annotation coordinate normalisation and mapping — letterbox, pillarbox,
      round trip, resize invariance, clamping
- [x] Annotation Zod limits — coordinates, colours, stroke width, shape and
      point caps, unknown keys, smuggled markup
- [x] Share token hash and expiry — length, uniqueness, constant-time compare,
      revoked and expired states

### Phase 2 additions

- [x] Capability matrix per project and workspace role, including that a client
      reviewer is not built on viewer and holds no internal capability
- [x] Transition policy — every allowed and refused status transition
- [x] No self-approval, including when the uploader also holds the reviewer role
      and when they are a workspace admin
- [x] A client decision is refused without a recorded internal approval
- [x] Assignment: assigned decides, unassigned refused, empty list allows anyone
      with the role, admin may step in with a reason
- [x] Override reason length bounds, and which actions need one at all
- [x] Deadline arithmetic — Standard 24h, Urgent 5h, reminder lead times,
      overdue comparison
- [x] Client-visible statuses, version locking, and which statuses a new version
      may be built from
- [x] Comment audience resolution — what each viewer may read, what a client's
      write is forced to, and what counts as a client response

## Required integration coverage (spec §29.2)

- [x] Project create / list / update / archive / restore
- [x] Cross-workspace listing stays scoped
- [x] Cascade delete removes assets, comments and share links
- [x] Cursor pagination pages the whole set with no gaps or repeats
- [x] Create upload session, including size and MIME rejection
- [x] Chunk upload is idempotent; wrong size and out-of-range index rejected
- [x] Complete upload with the real fixture, through ffprobe and poster
- [x] Complete is idempotent when called twice
- [x] Range read returns exactly the requested bytes
- [x] Comment create / edit / delete / resolve
- [x] Comment timestamp beyond duration is rejected
- [x] Own-vs-any permissions on edit, delete and resolve
- [x] Public listing hides team-only comments
- [x] Another user's upload session is hidden behind a 404

### Phase 2 additions

**Workflow** (`workflow-service.int.test.ts`, 25 tests)

- [x] Draft → internal review → client review → approved, end to end
- [x] Self-approval refused, for a creator and for a workspace admin
- [x] A client decision before internal approval is refused
- [x] A client review request is created with the right type and deadline
- [x] An unassigned reviewer is refused; an unassigned admin needs a reason
- [x] A video naming no reviewer still lets anyone with the role decide
- [x] A stale `workflowRevision` produces a 409, not a second transition
- [x] Decisions are immutable and idempotent under a retried request
- [x] Admin override records `admin_override` with the stated reason

**Deadline worker** (`review-deadline-worker.int.test.ts`, 11 tests)

- [x] An overdue request auto-approves exactly once, with `source: "system"`
- [x] A second pass over the same request changes nothing
- [x] A request that is not yet due is untouched
- [x] A client response before the deadline stops auto-approval
- [x] A client reviewer the video is not assigned to does not stop the clock
- [x] Reminders are sent once, at the right lead time
- [x] Catch-up after downtime: a request overdue by days is still processed
- [x] Versions left in `pending_client_review` with no live request are
      reconciled
- [x] The heartbeat reports `ok`, `stale` and `unknown`

**Reviewer assignment** (`reviewer-assignment.int.test.ts`, 14 tests)

- [x] Only an active member holding the matching role may be named
- [x] A suspended member, a wrong-role member, and a member of another project
      are all refused
- [x] One invalid name rejects the whole list rather than being dropped
- [x] The pickable list excludes non-reviewers and suspended members
- [x] Project defaults validate the same way and de-duplicate

**Search** (`search-service.int.test.ts`, 13 tests)

- [x] Regex metacharacters in a query are literal text
- [x] One row per video, not one per version
- [x] A project the viewer is not a member of is invisible
- [x] A client-only member sees no draft or internally reviewed title
- [x] The client rule applies per project, not workspace-wide

**Migration** (`phase2-migration.int.test.ts`, 11 tests)

- [x] A dry run writes nothing
- [x] Each MVP asset becomes a video of its own, at v1
- [x] Storage keys, poster keys, comment bodies and share tokens are untouched
- [x] Comment visibility maps to an audience; unknown visibility resolves from
      the author and never becomes public for a signed-in one
- [x] Legacy workspace roles map, and project membership is derived
- [x] Nobody is made a client reviewer
- [x] A second run changes nothing
- [x] The reconciliation check finds a half-finished run

## Required E2E flows (spec §29.3)

- [x] **Flow 1** — sign up, create project, upload, open review, seek, comment,
      reload, click the comment and assert the video seeks back within 250 ms
- [x] **Flow 2** — draw a rectangle, submit, resize the viewport twice, and
      assert the annotation stays within 2% of the same place on the picture
- [x] **Flow 3** — create a "Can comment" share link, open it signed out, verify
      team-only comments are absent, post a guest comment, see it in the app,
      revoke, and verify the link stops resolving

### Phase 2 flows (spec §52)

- [x] **Flow 1/2 — internal and client review, and versioning**
      (`workflow-flow.spec.ts`). Four signed-in browsers: creator uploads v1,
      which sends it to internal review; the client cannot see it, by URL
      either; the internal reviewer requests changes; the creator sees it on
      their dashboard and uploads v2 with a change summary; internal approval
      sends it to the client; the client approves; history shows both versions.
- [x] **Flow 3 — RBAC and privacy** (`rbac-privacy-flow.spec.ts`). A client
      reviewer is checked against the raw payloads, not the rendered page: the
      HTML including the RSC stream, the comments API the player polls, the
      stream and poster routes, the versions list, the members roster, and an
      attempt to post into the internal thread. An outsider gets 404.
- [x] **Flow 4 — tags, dashboard, activity, notifications**
      (`organization-flow.spec.ts`). Two tags created through the UI and
      assigned to videos; filtering and grouping by tag return the right
      videos and survive a reload of the URL; a workflow action moves the
      dashboard figure by exactly one; the activity feed names the actor and
      the action; the reviewer's unread badge clears on mark-all-read and stays
      cleared after a reload.
- [x] **Signed-out and bad-URL routing** (`auth-routing.spec.ts`). A deep link
      followed while signed out lands on sign-in carrying that exact path, and
      returns to it afterwards. A malformed id anywhere in a URL is a missing
      page, and never mentions MongoDB. Share links, invitation links and the
      auth pages stay reachable signed out.
- [x] **Invitations, in the app** (`invitation-flow.spec.ts`). Invited into a
      workspace they do not belong to yet, the person finds the invitation
      waiting on their own projects page and accepts it there, never seeing the
      link. The banner then clears, and nobody else ever saw it. Invited again
      once they are in the workspace, the notification bell carries it too.
- [x] **Invitations** (`invitation-flow.spec.ts`). An admin invites an address;
      the link explains itself to a signed-out visitor and names the address it
      was sent to; someone signed in as a different account is told so and gets
      no Accept button; the invitee creates an account through the link and is
      returned to it; accepting lands them inside the project; the link then
      reports itself as used, and the admin sees the new member.
- [x] **Flow 5 — Standard/Urgent and auto-approval**
      (`auto-approval-flow.spec.ts`). The deadline is forced past, then the
      **real worker script** runs as a subprocess against the same database:
      the version becomes auto-approved exactly once, a second pass changes
      nothing, and the screen says Auto-approved rather than Approved. Repeated
      with a client comment before the deadline, which must prevent it.

## Visual checks (spec §29.4, §52)

Captured by `pnpm exec tsx scripts/screenshots.ts` into `docs/screenshots/`
(gitignored — regenerate rather than commit them).

The script signs up three accounts and drives a real two-stage review, because
several of these states cannot exist for one person: nobody may approve their
own upload, and the client's view is defined by what it does _not_ contain.

Run it against a production build rather than `next dev` — the dev overlay sits
on top of the page and intercepts clicks:

```bash
pnpm exec next start --port 3210
```

| Screenshot                          | Shows                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------ |
| `sign-in-1440x900`                  | Signed-out entry                                                                     |
| `dashboard-1440x900`                | Admin workspace overview, with live counts                                           |
| `dashboard-reviewer-1440x900`       | "My work" for someone with a review waiting                                          |
| `project-1440x900`                  | Videos tab: cards, tags, filters, grouping                                           |
| `project-statuses-1440x900`         | The same grid with a version in flight: stage track, and who it waits on             |
| `project-queue-1440x900`            | Review queue by workflow status                                                      |
| `project-activity-1440x900`         | Activity feed with actor and action                                                  |
| `project-members-1440x900`          | Members and their roles                                                              |
| `project-settings-1440x900`         | Tags and default reviewers                                                           |
| `video-details-dialog-1440x900`     | Title, description, tag toggles, reviewer pickers                                    |
| `review-1440x900`                   | Player with a timestamped comment                                                    |
| `review-drawing-1440x900`           | Drawing toolbar and a live rectangle                                                 |
| `review-fields-1440x900`            | Fields panel with real ffprobe metadata                                              |
| `review-versions-1440x900`          | Version selector open                                                                |
| `workflow-submit-dialog-1440x900`   | Submitting, with the review-type choice                                              |
| `workflow-internal-review-1440x900` | Internal reviewer's decision actions                                                 |
| `workflow-client-review-1440x900`   | Client's view: deadline, countdown, auto-approval warning — and no internal comments |
| `notifications-1440x900`            | Notification popover with an unread item                                             |
| `review-mobile-390x844`             | Review layout at mobile width                                                        |

## Manual testing

`pnpm seed:demo` creates nine accounts — one per role, plus a second creator and
a second internal reviewer — sharing one workspace and one project, with five
videos: two in internal review, one with internal changes requested, one in
client review with a live deadline, and one approved. None is a draft, because
uploading sends a version on (D143).

Every account was signed into after seeding. What the sign-in check confirms is
not just that the credentials work but that the boundaries hold:

|                                      | Videos visible | Project tabs                                      |
| ------------------------------------ | -------------- | ------------------------------------------------- |
| owner, admin, project admin          | 5              | Videos, Review queue, Activity, Members, Settings |
| creators, internal reviewers, viewer | 5              | Videos, Review queue, Activity                    |
| client reviewer                      | **2**          | Videos, Review queue, Activity                    |

The client sees two because three of the five have not passed internal review.

## Accessibility sweep

`pnpm a11y` walks the real screens in a browser and fails on the things a
keyboard or screen-reader user hits first: an interactive element with no
accessible name, a form control with no label, an image with no `alt`, or a
heading level that skips. It signs up, uploads the fixture and drives a
submission, so it checks what renders rather than what the source suggests.

Run it against a production build — the dev overlay adds its own DOM:

```bash
pnpm exec next start --port 3210
pnpm a11y
```

Last run: **14/14 screens clean** — sign-in, projects, the new-project dialog,
all five project tabs, the video details dialog, the review screen in draft and
in internal review, the submit dialog, the dashboard, and the review screen at
390 px.

The check was verified to actually catch things: planting an unnamed button, an
unlabelled input and an `alt`-less image made it report exactly those three.

## Migration rehearsal

Beyond the integration tests, the migration was rehearsed against a separate
database seeded in the MVP shape (legacy role names, assets with no `videoId`,
comments with no audience, a live share link):

1. Dry run — reported 3 videos and 2 project memberships, wrote nothing.
2. `--apply` — created them; `--verify` reported one inconsistency.
3. That inconsistency was a real bug: comments with no usable `visibility` flag
   were counted as backfilled but left without an audience. Fixed, and covered
   by `phase2-migration.int.test.ts`.
4. Re-run from a fresh seed — clean, and `--verify` reported no issues.
5. Applied a second time — 0 videos created, 3 assets already linked, database
   unchanged.

## Not covered by automated tests

- Docker Compose persistence across restart, and the worker image itself. The
  Compose file passes `docker compose config` and the worker's exact entrypoint
  (`tsx --conditions react-server scripts/process-review-deadlines.ts`) was run
  against a real database, but no Docker daemon was reachable on the development
  machine, so the images were never built.
- Resume after a browser reload. The server side is covered (session status
  returns the received chunks, and re-sending a chunk is idempotent), but the
  browser half needs the user to re-select the file, which Playwright cannot
  drive faithfully.
- Real 5 GB uploads. The chunking maths and streaming are covered with a small
  fixture; sustained large-file behaviour has not been measured.
