# Implementation status

Each phase from the spec against what is built and verified.

Legend: ✅ done and verified · ⚠️ built but not executed here · ⬜ not started

| Phase | Scope                                         | Status         |
| ----- | --------------------------------------------- | -------------- |
| 0     | Bootstrap, tooling, design tokens, guardrails | ✅             |
| 1     | MongoDB, auth, workspace, permissions         | ✅             |
| 2     | Dashboard and project CRUD                    | ✅             |
| 3     | Storage and chunked upload                    | ✅             |
| 4     | Metadata, poster, asset browser               | ✅             |
| 5     | Video review player                           | ✅             |
| 6     | Timeline comments                             | ✅             |
| 7     | Drawing annotations                           | ✅             |
| 8     | Fields, search, share links                   | ✅             |
| 9     | Hardening, Docker, docs, polish               | ✅ (Docker ⚠️) |

## Phase 2 — content workflow and collaboration

| Phase | Scope                                         | Status                |
| ----- | --------------------------------------------- | --------------------- |
| P2.1  | Data model, permissions, migration foundation | ✅                    |
| P2.2  | Video and version model                       | ✅                    |
| P2.3  | Two-stage approval workflow                   | ✅                    |
| P2.4  | Tags and project organisation                 | ✅                    |
| P2.5  | Activity log and notifications                | ✅                    |
| P2.6  | Role-aware dashboards                         | ✅                    |
| P2.7  | Hardening, migration rehearsal, release       | ✅ (Docker images ⚠️) |

## Definition of Done — MVP (spec §30)

| Condition                                        | Status                               |
| ------------------------------------------------ | ------------------------------------ |
| `pnpm lint` passes with no warnings              | ✅                                   |
| `pnpm typecheck` passes                          | ✅                                   |
| `pnpm test` passes                               | ✅ 310 tests                         |
| `pnpm build` passes                              | ✅ no warnings                       |
| E2E core flows pass                              | ✅ 9/9 specs                         |
| Project survives reload                          | ✅                                   |
| Upload does not buffer the whole file            | ✅ streamed both ends                |
| Upload progress, cancel and retry work           | ✅                                   |
| Video seeks over HTTP Range                      | ✅ 206 verified in tests and browser |
| Poster and metadata are generated                | ✅ ffprobe + ffmpeg                  |
| Comment timestamps accurate to ~100–250 ms       | ✅ stored exactly, asserted          |
| Clicking a comment seeks correctly               | ✅ E2E asserts within 250 ms         |
| Timeline markers render correctly                | ✅                                   |
| Drawings save and reload                         | ✅                                   |
| Annotations do not drift on resize or fullscreen | ✅ E2E asserts <2% drift             |
| Undo/redo work before submit                     | ✅                                   |
| Fields panel shows real metadata                 | ✅                                   |
| Public share view, comment and revoke work       | ✅ E2E                               |
| Authorization blocks cross-workspace access      | ✅ unit + integration                |
| Docker Compose keeps DB and media across restart | ⚠️ written, not executed             |
| README gets a new dev running in 10–15 minutes   | ✅ four commands                     |
| No mock data, dead buttons or placeholder routes | ✅                                   |

## Definition of Done — Phase 2 (spec §53)

| Condition                                                                                              | Status                                                                                  |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| A project manages several logical videos                                                               | ✅ videos tab, tags, filter, group, sort                                                |
| A video has several immutable versions                                                                 | ✅ version selector and history                                                         |
| Feedback leads to a new version with a change summary                                                  | ✅ upload dialog, changes panel                                                         |
| Comments, annotations, decisions and resolutions follow the version                                    | ✅ keyed per version, remounted on switch                                               |
| Every new version passes internal review before client review                                          | ✅ policy + integration test                                                            |
| A client reviewer never sees draft or internal-only data                                               | ✅ page, versions API, comments API, stream and poster; asserted on raw payloads in E2E |
| A creator cannot internally approve their own upload                                                   | ✅ policy, no admin override                                                            |
| Client approval identifies the approved version                                                        | ✅ `approvedAssetId`                                                                    |
| One deadline, three days a stage, with nothing to choose (D142; was Standard 24h / Urgent 5h)          | ✅                                                                                      |
| The deadline is computed in server UTC from the hand-off, and shown                                    | ✅ absolute time + countdown                                                            |
| A valid client comment or decision before the deadline counts as a response                            | ✅ assigned client reviewer only                                                        |
| An expired request auto-approves exactly once                                                          | ✅ atomic claim; asserted under a second pass                                           |
| Auto-approval stores `source: system`, updates `approvedAssetId`, activity and notifications           | ✅                                                                                      |
| Internal review, a share-link comment, or activity on another version does not stop auto-approval      | ✅                                                                                      |
| The worker catches up after downtime, and health reflects it                                           | ✅ catch-up on start; `/api/health` reports ok/stale/unknown                            |
| Admin manages projects, invitations, members and roles in the database                                 | ✅ members tab, invitation tokens                                                       |
| Server-side permissions block cross-workspace and cross-project access                                 | ✅ 404 rather than 403                                                                  |
| Tag CRUD, assign, filter and group work on real data                                                   | ✅ settings tab, video dialog, URL state                                                |
| Dashboards show the right queue and counts per role                                                    | ✅ asserted to move by exactly one in E2E                                               |
| Activity records actor, action, resource and version                                                   | ✅                                                                                      |
| Notifications reach the right people, mark-read persists, no duplicates on retry                       | ✅ dedupe keys                                                                          |
| The MVP → Phase 2 migration is idempotent and keeps files, comments and share links                    | ✅ rehearsed on a seeded MVP database, plus 11 integration tests                        |
| `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` pass                                          | ✅                                                                                      |
| E2E for internal review, client review, versioning, RBAC/privacy, tags/dashboard/activity/notification | ✅ 9 specs                                                                              |
| Docker restart keeps DB, media, version history, activity and notifications                            | ⚠️ Compose validated, images not built                                                  |
| README documents roles, workflow, migration, operations and rollback                                   | ✅ §9–§12, §14                                                                          |
| No mock data, fake workflow buttons, TODOs or placeholder routes in Phase 2                            | ✅                                                                                      |

Also part of P2.7:

| Check                                                     | Result                                                                                                                    |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Security sweep: every API route has an authorization gate | ✅ 41 routes; the only two without one are Better Auth's own handler and `/api/health`, which reports states and no paths |
| Page-level visibility sweep                               | ✅ project listings scoped to membership; a 404 renders not-found, not an error                                           |
| Signed-out and bad-URL routing                            | ✅ deep links go to sign-in and come back; a malformed id is a missing page                                               |
| Accessibility pass                                        | ✅ `pnpm a11y`, 14/14 screens clean                                                                                       |
| Responsive pass                                           | ✅ review screen captured and swept at 390 px                                                                             |
| Migration rehearsal on a copy of an MVP database          | ✅ found and fixed one real bug                                                                                           |
| Worker catch-up and failure recovery                      | ✅ integration tests plus a live run                                                                                      |

## Environment notes

- **Docker images were not built here.** The development machine had the Docker
  CLI but no reachable daemon. What was verified: `docker compose config` parses
  the three-service stack, and the worker container's exact entrypoint —
  `tsx --conditions react-server scripts/process-review-deadlines.ts` — was run
  directly against a real database and completed a pass. What was not verified:
  the images themselves, and persistence across `docker compose restart`.
- Everything else ran against a host MongoDB service and winget-installed
  ffmpeg 9.0.

## Deliberately out of scope

Per spec §2.3 and §54: transcoding, object storage, realtime collaboration,
nested folders, workspace-wide tag taxonomy, SSO/SCIM, DRM, AI transcripts and
auto-tagging, email delivery, quorum approval and business-hours deadlines.

## Known gaps worth naming

- **No email.** Invitations produce a link the admin copies and sends by hand;
  every notification is in-app. Nothing leaves the server.
- Guest comment rate limiting is per-process, which is correct for the
  single-instance target but not for multiple replicas.
- Comment lists are not paginated; a version loads all of its comments up to a
  2000 cap, which is far past anything a review session reaches. Project,
  video, activity and notification lists page properly with a cursor.
- The deadline worker is a single sweeper. Several copies are safe — claims are
  atomic — but there is no queue, so a very large backlog drains in
  interval-sized batches.
- Reviewer assignment is exposed to project admins. A content creator can edit a
  video's title, description and tags, but picks reviewers only through the
  project defaults an admin sets, because the member roster is admin-only.
