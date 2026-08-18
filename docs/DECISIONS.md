# Decisions

Running log of the judgement calls made while building Frame Review, and why.
Each entry records what was ambiguous in the spec, what was chosen, and the
trade-off accepted.

---

## D001 — Application lives at the repository root

**Context.** The spec's scaffold snippet creates a `frame-review/` directory, but
the working directory handed over already *was* the project directory (it held
`plan.md` and the reference screenshots).

**Decision.** Scaffold into a temporary `frame-review/` folder and hoist its
contents to the repository root. Reference screenshots moved to
`docs/reference/`.

**Trade-off.** Slightly more setup work once, in exchange for a repository where
`pnpm dev` works from the root with no nested package.

---

## D002 — Better Auth's MongoDB adapter ships inside `better-auth`

**Context.** The spec suggests installing `@better-auth/mongo-adapter` as a
separate dependency.

**Decision.** Import from `better-auth/adapters/mongodb` instead. In
better-auth 1.6.29 that subpath re-exports `@better-auth/mongo-adapter`, which
arrives as a transitive dependency; adding it to `package.json` directly would
risk a version skew against the core package.

**Trade-off.** None. The spec explicitly allows following current official docs
when package names have moved.

---

## D003 — Pinned toolchain versions

Resolved at implementation time, all stable (no canary/beta):

| Package | Version |
| --- | --- |
| Next.js | 16.3.1 |
| React | 19.2.8 |
| Tailwind CSS | 4.3.3 |
| TypeScript | 5.9.3 |
| MongoDB driver | 7.5.0 |
| better-auth | 1.6.29 |
| Zod | 4.4.3 |
| Vitest | 4.1.10 |
| Playwright | 1.62.1 |

Node.js 24.18.0 and pnpm 11.22.0 were used for development.

---

## D004 — Dark theme is implemented as a fixed palette, not a toggle

**Context.** The spec calls for dark-by-default and does not require light mode.

**Decision.** `:root` and `.dark` carry identical token values in
`globals.css`, and `<html>` always has `class="dark"`. shadcn primitives ship
`dark:` variants, so keeping the class present means those variants resolve
correctly without shipping a theme switcher.

**Trade-off.** Adding light mode later means splitting the two selectors — a
contained change, since no component hard-codes a colour.

---

## D005 — Local development uses a host-installed MongoDB and ffmpeg

**Context.** The target deployment is Docker Compose, but the development
machine had MongoDB running as a Windows service and no Docker daemon.

**Decision.** Develop against the host MongoDB on `localhost:27017` and a
winget-installed ffmpeg 9.0, with `FFMPEG_PATH` / `FFPROBE_PATH` in
`.env.local` pointing at the absolute binary paths. The Docker image installs
`ffmpeg` from the Debian repositories and leaves both variables at their bare
command defaults.

**Trade-off.** The Compose stack is written to spec but was not executed on this
machine — see the note in `IMPLEMENTATION_STATUS.md`.

---

## D006 — `environmentMatchGlobs` replaced by per-file docblocks

Vitest 4 removed `environmentMatchGlobs`. Component tests that need a DOM opt in
with `// @vitest-environment jsdom` at the top of the file; everything else runs
in the faster Node environment.

---

## D007 — Vitest config uses the `.mts` extension

`vitest.config.ts` is loaded as CommonJS by Vite 8's native config loader, which
warns about ESM syntax. Renaming to `vitest.config.mts` resolves it without
switching the whole package to `"type": "module"`, which would affect the Next
build.
