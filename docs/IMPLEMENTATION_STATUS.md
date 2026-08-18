# Implementation status

Tracks each phase from the spec against what is actually built and verified.

Legend: ✅ done and verified · 🚧 in progress · ⬜ not started

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Bootstrap, tooling, design tokens, guardrails | ✅ |
| 1 | MongoDB, auth, workspace, permissions | ⬜ |
| 2 | Dashboard and project CRUD | ⬜ |
| 3 | Storage and chunked upload | ⬜ |
| 4 | Metadata, poster, asset browser | ⬜ |
| 5 | Video review player | ⬜ |
| 6 | Timeline comments | ⬜ |
| 7 | Drawing annotations | ⬜ |
| 8 | Fields, search, share links | ⬜ |
| 9 | Hardening, Docker, docs, polish | ⬜ |

## Environment notes

- Docker Compose is written to spec but **was not executed** on the development
  machine: only the Docker CLI is installed, with no reachable daemon. The
  persistence claim in the Definition of Done is therefore unverified locally.
- Everything else runs against a host MongoDB service and a winget-installed
  ffmpeg 9.0.
