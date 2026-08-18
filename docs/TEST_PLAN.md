# Test plan

## Layers

| Layer | Runner | Location | What it covers |
| --- | --- | --- | --- |
| Unit | Vitest (node) | `src/**/*.test.ts` | Pure helpers: time formatting, range parsing, path safety, annotation geometry, Zod limits |
| Component | Vitest (jsdom) | `src/**/*.dom.test.tsx` | Interactive pieces that carry real logic |
| Integration | Vitest (node) | `src/**/*.int.test.ts` | Repositories, permissions and services against a real MongoDB |
| E2E | Playwright | `e2e/*.spec.ts` | The three core user journeys against a production build |

## Commands

```bash
pnpm test          # unit + component + integration
pnpm test:e2e      # Playwright
pnpm validate      # lint + typecheck + test + build
```

Integration tests use a separate database (`MONGODB_DB=frame_review_test`) and
drop their own collections; E2E uses `frame_review_e2e` and `./storage-e2e`.

## Required unit coverage (spec §29.1)

- [x] `formatStandardTime`
- [x] `formatFrameNumber`
- [x] `formatTimecode`
- [x] FPS fraction parser
- [x] Range header parser
- [x] Filename / path sanitisation
- [ ] Permission matrix
- [x] Annotation coordinate normalisation and mapping
- [x] Annotation Zod limits
- [ ] Share token hash and expiry

## Required integration coverage (spec §29.2)

- [ ] Project create / list / update / archive
- [ ] Cross-workspace project access is denied
- [ ] Create upload session
- [ ] Chunk upload is idempotent
- [ ] Complete upload with a small fixture
- [ ] Range stream returns correct 206 and content length
- [ ] Comment create / edit / delete / resolve
- [ ] Comment timestamp beyond duration is rejected
- [ ] Public share view and comment permissions
- [ ] Revoked share link is unusable

## Required E2E flows (spec §29.3)

- [ ] Flow 1 — sign up, create project, upload, review, comment, reload, seek
- [ ] Flow 2 — drawing annotation survives resize and fullscreen
- [ ] Flow 3 — public share link comment and revoke
