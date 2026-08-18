# Implementation status

Each phase from the spec against what is built and verified.

Legend: ✅ done and verified · ⚠️ built but not executed here · ⬜ not started

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Bootstrap, tooling, design tokens, guardrails | ✅ |
| 1 | MongoDB, auth, workspace, permissions | ✅ |
| 2 | Dashboard and project CRUD | ✅ |
| 3 | Storage and chunked upload | ✅ |
| 4 | Metadata, poster, asset browser | ✅ |
| 5 | Video review player | ✅ |
| 6 | Timeline comments | ✅ |
| 7 | Drawing annotations | ✅ |
| 8 | Fields, search, share links | ✅ |
| 9 | Hardening, Docker, docs, polish | ✅ (Docker ⚠️) |

## Definition of Done (spec §30)

| Condition | Status |
| --- | --- |
| `pnpm lint` passes with no warnings | ✅ |
| `pnpm typecheck` passes | ✅ |
| `pnpm test` passes | ✅ 165 tests |
| `pnpm build` passes | ✅ no warnings |
| E2E core flows pass | ✅ 3/3 |
| Project survives reload | ✅ |
| Upload does not buffer the whole file | ✅ streamed both ends |
| Upload progress, cancel and retry work | ✅ |
| Video seeks over HTTP Range | ✅ 206 verified in tests and browser |
| Poster and metadata are generated | ✅ ffprobe + ffmpeg |
| Comment timestamps accurate to ~100–250 ms | ✅ stored exactly, asserted |
| Clicking a comment seeks correctly | ✅ E2E asserts within 250 ms |
| Timeline markers render correctly | ✅ |
| Drawings save and reload | ✅ |
| Annotations do not drift on resize or fullscreen | ✅ E2E asserts <2% drift |
| Undo/redo work before submit | ✅ |
| Fields panel shows real metadata | ✅ |
| Public share view, comment and revoke work | ✅ E2E |
| Authorization blocks cross-workspace access | ✅ unit + integration |
| Docker Compose keeps DB and media across restart | ⚠️ written, not executed |
| README gets a new dev running in 10–15 minutes | ✅ four commands |
| No mock data, dead buttons or placeholder routes | ✅ |

## Environment notes

- **Docker Compose was not executed here.** The development machine had the
  Docker CLI but no reachable daemon, so the persistence claim in the Definition
  of Done is unverified locally. The Dockerfile and Compose file are written to
  spec: named volumes for `/data/db` and `/data/media`, a Mongo healthcheck the
  app waits on, an app healthcheck against `/api/health`, non-root user, and
  ffmpeg installed in the runtime image.
- Everything else ran against a host MongoDB service and winget-installed
  ffmpeg 9.0.

## Deliberately out of scope

Per spec §2.3: transcoding, object storage, realtime collaboration, version
stacks, nested folders, approval workflows, SSO/SCIM, DRM and AI features.

## Known gaps worth naming

- The role system is implemented and tested end to end, but there is no
  invitation UI, so in practice every workspace has one owner.
- Guest comment rate limiting is per-process, which is correct for the
  single-instance target but not for multiple replicas.
- Comment lists are not paginated; an asset loads all of its comments up to a
  2000 cap, which is far past anything a review session reaches. Project and
  asset lists do page properly, 32 at a time with a "Load more" control.
