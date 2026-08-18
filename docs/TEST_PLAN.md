# Test plan

## Layers

| Layer | Runner | Location | Covers |
| --- | --- | --- | --- |
| Unit | Vitest (node) | `src/**/*.test.ts` | Pure logic: time formatting, range parsing, path safety, annotation geometry, Zod limits, permission matrix, share tokens |
| Integration | Vitest (node) | `src/**/*.int.test.ts` | Services against a real MongoDB and a real filesystem |
| E2E | Playwright | `e2e/*.spec.ts` | The three core journeys against a production build |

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

## Required E2E flows (spec §29.3)

- [x] **Flow 1** — sign up, create project, upload, open review, seek, comment,
      reload, click the comment and assert the video seeks back within 250 ms
- [x] **Flow 2** — draw a rectangle, submit, resize the viewport twice, and
      assert the annotation stays within 2% of the same place on the picture
- [x] **Flow 3** — create a "Can comment" share link, open it signed out, verify
      team-only comments are absent, post a guest comment, see it in the app,
      revoke, and verify the link stops resolving

## Visual checks (spec §29.4)

Captured by `pnpm exec tsx scripts/screenshots.ts` into `docs/screenshots/`:

- `sign-in-1440x900.png`
- `dashboard-1440x900.png`
- `project-1440x900.png`
- `review-1440x900.png`
- `review-drawing-1440x900.png`
- `review-fields-1440x900.png`
- `review-mobile-390x844.png`

## Not covered by automated tests

- Docker Compose persistence across restart — no Docker daemon was available on
  the development machine.
- Resume after a browser reload. The server side is covered (session status
  returns the received chunks, and re-sending a chunk is idempotent), but the
  browser half needs the user to re-select the file, which Playwright cannot
  drive faithfully.
- Real 5 GB uploads. The chunking maths and streaming are covered with a small
  fixture; sustained large-file behaviour has not been measured.
