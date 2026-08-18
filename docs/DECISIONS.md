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

---

## D008 — `execFile` instead of `execa`

**Context.** The spec suggests `execa` for invoking ffmpeg. Running the seed
script under Node's `react-server` resolution condition (needed so `server-only`
does not throw in a plain script) broke on a transitive dependency of `execa`
that has no CommonJS entry point.

**Decision.** Replaced it with a thin `runCommand` wrapper over Node's built-in
`child_process.execFile`, in `src/server/video/run-command.ts`.

**Trade-off.** None worth noting, and two small wins: one fewer dependency, and
one fewer package needing `serverExternalPackages`. The security property the
spec actually cares about is unchanged — `execFile` never spawns a shell, so
arguments are passed verbatim and a filename can never become a command.

---

## D009 — Keyset pagination rather than a fixed cap

**Context.** The spec allows "pagination or a reasonable limit, roughly 24–40
items". The first implementation returned a `nextCursor` that no caller ever
used, which is worse than either option: a half-built feature that silently
truncates.

**Decision.** Implemented real keyset pagination in `src/server/db/cursor.ts`.
The cursor carries the last row's sort value plus its `_id` as a tie-break, and
`_id` is always part of the sort so the ordering is total. Both list endpoints
accept it, and the project and asset lists render a "Load more" control.

**Trade-off.** Slightly more code than a hard cap, but skip/limit would drift
whenever a row was inserted between pages, and an unusable cursor field in the
API response would be a trap for the next person.

---

## D010 — Standalone output is opt-in

`output: "standalone"` makes `next start` warn, which affects the E2E suite. It
is now gated behind `BUILD_STANDALONE=1`, which only the Dockerfile sets. Local
development and E2E use the normal server; Docker gets the self-contained
bundle it needs.

---

## D011 — Two environment fixes needed to drive the app from a browser

Both were found by actually running the flows, and both are development-only:

1. **`allowedDevOrigins`.** Next 16's dev server returned 403 for every static
   chunk when the page was loaded from `127.0.0.1`, which silently prevented
   hydration — forms fell back to native GET submissions. `next.config.ts` now
   lists both `localhost` and `127.0.0.1`.
2. **Auth trusted origins.** Better Auth rejected sign-up from `127.0.0.1` while
   configured for `localhost`. Outside production, the localhost/127.0.0.1 twin
   of each configured URL is now trusted as well; production trusts only what is
   configured.
