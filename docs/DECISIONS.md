# Decisions

Running log of the judgement calls made while building Frame Review, and why.
Each entry records what was ambiguous in the spec, what was chosen, and the
trade-off accepted.

---

## D001 — Application lives at the repository root

**Context.** The spec's scaffold snippet creates a `frame-review/` directory, but
the working directory handed over already _was_ the project directory (it held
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

| Package        | Version |
| -------------- | ------- |
| Next.js        | 16.3.1  |
| React          | 19.2.8  |
| Tailwind CSS   | 4.3.3   |
| TypeScript     | 5.9.3   |
| MongoDB driver | 7.5.0   |
| better-auth    | 1.6.29  |
| Zod            | 4.4.3   |
| Vitest         | 4.1.10  |
| Playwright     | 1.62.1  |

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

---

# Phase 2 — content workflow and collaboration

---

## D012 — One permission system, not an MVP one and a Phase 2 one

**Context.** The MVP had a four-role matrix in `permissions/roles.ts`. Phase 2
specifies seven roles across two levels. Keeping both would have meant two
answers to "may this person do this".

**Decision.** Delete the MVP matrix. `role-definitions.ts` holds the capability
sets as plain data and `permission-service.ts` is the only thing that reads
them. The MVP's resource-shaped helpers (`requireProjectAccess`,
`requireAssetAccess`) still exist with their old signatures, but they now
delegate. Legacy role names map onto their Phase 2 equivalents, so an
unmigrated database still behaves sensibly.

**Trade-off.** A larger diff than adding a second layer, in exchange for there
being exactly one place a permission question is answered.

---

## D013 — A client reviewer is not a viewer with capabilities removed

**Context.** The obvious implementation is `CLIENT_REVIEWER = [...VIEWER, ...]`
minus a few entries. Every other role in the matrix is built that way.

**Decision.** Build it separately, from the base set up. `VIEWER` includes
`version.viewInternal` and `activity.viewInternal`; a client reviewer must never
hold either. Deriving from `VIEWER` means a capability added to viewers later
silently reaches clients too.

**Trade-off.** Some duplication in the matrix, in exchange for a privacy
boundary that cannot be widened by an unrelated edit.

---

## D014 — Assignment narrows who decides; it does not grant permission

**Context.** The spec says a stage completes on one valid decision from "a
reviewer assigned to the video", and that reviewers come from the form or from
the project defaults. It does not say what happens when a video names nobody —
which is every video in a project that has never set defaults.

**Decision.** Role grants the permission; assignment narrows it. When a video
names reviewers for a stage, only they may decide. When it names nobody, anyone
holding the role may. A workspace admin can always step in, but that is an
override and needs a written reason stored on the decision.

**Trade-off.** A project that never configures reviewers is slightly more
permissive than a strict reading of the spec. The alternative — refusing every
decision until someone is assigned — would deadlock existing projects and every
migrated one, with no UI affordance explaining why.

---

## D015 — Reviewer assignment is an admin action; creators inherit the defaults

**Context.** A creator needs their video to reach a reviewer, but listing
project members is an admin-only capability, so a creator cannot see who to
pick.

**Decision.** Project settings gained a "Default reviewers" section, and a new
video inherits it. The per-video reviewer pickers appear only for someone who
can manage members. `GET /api/projects/[id]/reviewers` returns ids and display
names only — no email, no role list, no invitations — gated on
`video.updateMetadata`, which excludes client reviewers and plain viewers.

**Trade-off.** A creator cannot redirect one video to a different reviewer
without an admin. In exchange, the member roster stays admin-only and there is
no second, weaker door onto it.

---

## D016 — Only an assigned client reviewer stops the auto-approval clock

**Context.** The first implementation treated any comment from someone whose
only role is `client_reviewer` as the client's response.

**Decision.** Check the video's `clientReviewerIds`. Someone holding the client
role on the project but not named on this video is a bystander.

**Trade-off.** None worth naming. The alternative lets any client-side account
in the project stall every review in it, indefinitely, by commenting once.

---

## D017 — An admin acting within their role is not an override

**Context.** The first version treated "workspace admin without the project
role" as an override for every transition. A workspace owner submitting their
own draft for review got a 403 demanding an override reason.

**Decision.** Each transition declares whether an admin acting without the role
needs one. True for the four review decisions — stepping into a reviewer's place
is an exception worth recording. False for submitting and reopening, which are
ordinary parts of running a workspace.

**Trade-off.** One more field on each rule, in exchange for an override log that
only contains real overrides.

---

## D018 — Comment audience is decided in one place, and filtered in the query

**Context.** The review page filtered comments by audience while the API the
player polls did not. Verified by fetching it as a client reviewer: internal
notes arrived within one poll interval.

**Decision.** `comments/comment-audience.ts` answers three questions — which
audiences a viewer may read, which audience a write is stored with, and whether
a comment counts as a client response — and both the page and the API call it.
The read filter is part of the Mongo query, not a `.filter()` after it: anything
filtered at render time still ships in the RSC stream.

**Trade-off.** None. This was a bug, and the module exists so it cannot recur in
one path but not the other.

---

## D019 — The client-visibility rule lives in `requireAssetAccess`

**Context.** `requireVersionAccess` enforced it for `/api/versions/*`, but
`/api/assets/*` — stream, poster, comments, metadata — used `requireAssetAccess`,
which only checked project membership. A client reviewer who knew a draft's id
could watch it.

**Decision.** Apply the rule inside `requireAssetAccess`, which every one of
those routes already goes through. A version with no workflow status predates
the migration and is treated as not client-visible.

**Trade-off.** One extra field read per asset request, in exchange for the rule
holding on every door rather than on the ones someone remembered.

---

## D020 — Search is a listing, and obeys listing visibility

**Context.** Search ran on workspace membership alone and returned every asset
name in the workspace, including drafts, to anyone signed in — and returned one
row per version, linking to a route Phase 2 had removed.

**Decision.** Scope results to the projects the viewer can open, hide
non-client-visible videos from client-only members per project, return one row
per video, and link to the review screen.

**Trade-off.** An over-fetch of three pages before the visibility filter, so a
viewer who can see everything still gets a full page of results.

---

## D021 — A card links out only once the file is playable

**Context.** Phase 2's video cards linked to the review screen immediately after
upload, before ffprobe had run, so the player opened on a version that could not
start.

**Decision.** The card carries the current version's processing state, shows
"Processing…" or "Processing failed", and only becomes a link at `ready`. The
project screen keeps polling while any card is unready, not only while the
browser-side upload queue is busy.

**Trade-off.** One more field on the video summary DTO.

---

## D022 — Auto-approved is a different word from approved

**Context.** Auto-approval leaves the version in `approved`, the same status a
client approval produces. The screen read "Approved" either way, because the
request that carried the distinction was no longer _active_ and the page only
loaded active requests.

**Decision.** The page loads the latest request for the version, whatever its
outcome, and the badge reads "Auto-approved" with its own icon. The decision
record stores `source: "system"`.

**Trade-off.** One more query on the review page, in exchange for never
presenting "nobody looked at this" as "the client approved this".

---

## D023 — The worker is a second image, not a second process

**Context.** The runtime image contains only the standalone Next server, which
has no `tsx` and no `scripts/`, so the deadline worker could not run in it.

**Decision.** A `worker` target in the same Dockerfile, sharing the build's
`node_modules` and running the TypeScript sources through `tsx`. Compose runs it
as its own service with `restart: unless-stopped`.

**Trade-off.** A larger image than a compiled bundle, and `tsx` in production. In
exchange there is one copy of the worker logic, and it is the one the tests
exercise — a separately compiled worker could drift from what was tested.

---

## D024 — Migration defaults an unclassifiable comment to internal

**Context.** Found during the migration rehearsal: the audience backfill only
handled comments with a `visibility` of `project` or `public`. Anything else was
counted as backfilled and left with no audience at all — which then reads as
"not visible to anyone" in every query.

**Decision.** Map what can be mapped, then resolve the rest from the author. A
guest could only ever have arrived through a public share link, so that one is
not a guess. Everything else becomes `internal`. The report now counts what was
actually written, and names how many fell through to the fallback.

**Trade-off.** A signed-in author's comment with corrupt data becomes internal
rather than public. That is the direction to err: the other one publishes
something that was never meant to leave the team.

---

## D025 — The review grid shows the whole frame; small thumbnails still crop

**Context.** A card's poster was reported as partly hidden. Measuring it found
two separate causes. The poster and the card share an aspect ratio to within
0.2%, so `object-cover` was taking almost nothing off a 16:9 video — but off a
vertical one it would have taken most of the frame, leaving a strip of the
middle. The visible loss was the chrome: three chips on the picture, of which
the "Approved" pill alone was 74px across a 279px thumbnail.

**Decision.** The review grid uses `object-contain`, so a thumbnail is a true
preview of the framing the way the player shows it, letterboxed on the panel
colour. The approved mark drops its label and becomes the icon on its own,
keeping its title and `aria-label`. Approval was already stated twice more on
the card — the green ring, and the status panel underneath in words — so the
label was the third telling and the only one charging picture area for it.

**Trade-off.** Anything not 16:9 now shows bars instead of filling the tile,
which looks emptier. That is the honest result for a surface people judge
framing on. The 36–40px thumbnails on the dashboard, the project list and the
project cover keep `object-cover`: at that size a contained vertical video is a
sliver, and those images identify a row rather than being reviewed.

---

## D026 — Deleting a folder lifts its contents instead of destroying them

**Context.** Folders need a delete, and the obvious implementation is the one
every file manager uses: recursive. In a review tool that means one click on a
container can destroy approved deliverables, their comment history and their
decisions, and nothing on screen at the time says how much is inside.

**Decision.** Deleting a folder removes the folder and re-parents what it held
one level up: child folders keep their own subtrees, videos move to the parent.
The confirmation says so in words, and it names the count. If a lifted name
collides with a sibling it is suffixed rather than refused, because the delete
is already under way and stopping half-done leaves a worse tree than `(2)` does.

**Trade-off.** Emptying a deep structure takes several deletes instead of one,
and the contents reappear a level up rather than vanishing, which is briefly
surprising. That is the right surprise to have: the other one is unrecoverable.
Deleting a video is still its own action, unchanged.

---

## D027 — Folders carry their whole ancestor chain

**Context.** Folders nest, so every read has to answer "what is under this" —
the breadcrumb, a folder's item count and size, the subtree a move carries, and
the check that stops a folder being dropped inside itself.

**Decision.** Each folder stores `ancestorIds`, outermost first, alongside
`parentFolderId`. Every one of those questions becomes a single indexed query.
A move rewrites the chain for the subtree it carries, which is the one write
that has to be right: get it wrong and folders still exist but are unreachable
from the root, so that path is what the tests concentrate on.

**Trade-off.** Denormalised state that a move must maintain, rather than a
parent pointer that cannot drift. Chosen because the alternative is a recursive
walk on every board render, and because the failure mode is testable in one
place rather than latent in every reader.

---

## D028 — A folder reports only what the viewer may see

**Context.** A folder card shows an item count, a size and a few posters. A
client reviewer only ever sees versions that reached the client stage, and the
straightforward implementation counts everything in the folder.

**Decision.** Counts, sizes and posters are computed from the ids the viewer is
allowed to see, resolved by the same rule the video list uses. A folder holding
nothing but internal drafts reports `0 Items` and no size to a client reviewer.

**Trade-off.** A folder they cannot see into looks empty rather than locked,
which is slightly less informative. That is the point: "3 Items" would disclose
that internal work exists and roughly how much of it, which is exactly what the
client-visibility rule is for. An E2E test asserts the zero.

---

## D029 — The E2E database gets the indexes a deployment gets

**Context.** The E2E setup drops its database for determinism and never rebuilt
the indexes. The folder tests found it: two folders of the same name were
accepted, because the rule against that is enforced by a unique index which no
longer existed. The suite had been agreeing with a schema nobody runs.

**Decision.** Global setup now runs `pnpm db:indexes` against the E2E database
after the drop — the same script a deployment runs, as a subprocess, because
the module behind it is `server-only`. Separately, the name rule is also
checked in code before the insert, so the refusal is a sentence rather than a
driver error and the rule holds on a database whose indexes are missing. The
unique index remains the authority under a race.

**Trade-off.** A read before each folder write, and a few seconds added to the
suite. Both are cheap next to a constraint that only exists in one environment.

---

## D030 — A card drag is a move; only files are an upload

**Context.** Dragging a video card produced "1 file skipped. Only MP4 and WebM
video can be uploaded." The card's poster and its link were both draggable, so
the browser started a drag of its own, and Chrome hands a dragged image over as
an image file — which the page's upload dropzone accepted as a real drop and
then rejected for its type. Nothing distinguished a card leaving its place from
a picture arriving from the desktop.

**Decision.** Cards carry a MIME type of their own,
`application/x-frame-board-items`. The poster and the link are no longer
draggable, so the card is the only drag source and the payload is exactly what
it writes. The upload dropzone ignores any drag that does not announce `Files`,
and the file picker — which fires a change event with no `dataTransfer` at all
— is still treated as an upload.

Since the gesture now starts cleanly, it does something: dropping a card on a
folder moves it there, and dropping it on a breadcrumb moves it out, which is
otherwise impossible by dragging. Dragging a card that is part of a selection
takes the whole selection.

**Trade-off.** A custom MIME type means the drag is meaningless outside this
page — dropping a card into another window does nothing. That is the right
outcome: the alternative was a URL that only the app can interpret anyway.

---

## D031 — The E2E suite builds before it runs

**Context.** `test:e2e` was `playwright test`, and the web server is
`next start`, which serves whatever was last built. Verifying that a new test
actually fails when the code under it is broken gave a pass, because the
mutation was never compiled. A suite that can silently test yesterday's build
is worse than one test fewer.

**Decision.** `test:e2e` is now `next build && playwright test`.

**Trade-off.** A couple of seconds per run, against a class of false green that
is hard to notice and impossible to trust once you have seen it once.

---

## D032 — Uploading a folder rebuilds the folders that held something

**Context.** "Upload folder" hands back a flat list of files, each carrying the
path it had on disk. Rebuilding the shape is the whole feature, and the obvious
reading — mirror every directory — creates folders for the stills, the project
files and the scratch directories that came along for the ride.

**Decision.** Only directories that end up holding a video, at any depth,
become folders. `Rushes/Stills/notes.txt` contributes nothing;
`A/B/C/deep.mp4` creates all three. Folders are created shallowest first so a
parent always exists before its child, and one that already exists is reused
rather than reported as a clash — the person asked for this shape to exist, not
for it to be new. The count of skipped files is reported rather than hidden.

**Trade-off.** An empty directory the person deliberately made will not appear,
and they have to create it by hand. Better than the reverse: a tree of folders
nobody wanted, which has to be deleted one at a time.

The planning is a pure function over the file list, tested directly, because
putting a file in the wrong folder is a failure that looks exactly like success.

---

## D033 — Download is the same access check as playing

**Context.** The card menu needed a download. The bytes are already served for
playback, so the only real question is who may save them.

**Decision.** The download route runs `requireAssetAccess(id, "video.view")` —
the identical check the stream uses. A version somebody may not watch is one
they may not download, and a client reviewer still only reaches what reached
the client stage. The response is the same stream with a `Content-Disposition`,
delivered by an anchor click rather than a router navigation, so the browser
saves it instead of trying to render it as a page.

**Trade-off.** No separate "download" permission, so anyone who can review can
keep a copy. That matches what the product already allows — they can play it,
and a screen recorder is not a meaningful obstacle — and inventing a second
permission would imply a protection that does not exist.

The filename header is its own hazard: `Content-Disposition` is Latin-1 and
almost every title here has diacritics, so the real name goes in RFC 5987's
`filename*` with an ASCII fallback beside it, and quotes, backslashes and
newlines are folded so a title cannot become header syntax.

---

## D034 — A creator may delete their own work, until somebody else is holding it

**Context.** Delete was project-admin only, so a content creator could not
remove a file they had just uploaded by mistake. Loosening it wholesale would
let anyone who can upload destroy an approved deliverable along with its
comments and decisions.

**Decision.** A new capability, `video.deleteOwnDraft`, on content creator and
above. The capability alone does not decide it: `mayDeleteVideo` in
`src/lib/video-deletion.ts` also asks whose video it is and how far it has
gone. A creator may delete a video they uploaded while it is at draft, at
either changes-requested, or has no finished version at all. Anything with a
reviewer or a client on it, anything approved, and anything somebody else
uploaded stays an admin's call. Archive is untouched and remains admin-only.

The rule is one client-safe function that the route enforces and the card reads
before drawing the button, on the pattern of `workflow-stage.ts`. The last time
a rule like this lived in two places they drifted, and the screen offered an
action the server refused, which reads as a broken app rather than a rule.

**Trade-off.** A creator can still destroy their own unreviewed work with no
undo beyond the soft-delete flag. That is the point of the exception, and the
window closes the moment anybody else is involved.

**Verified both halves.** The menu hides it, and the DELETE route refuses it
with a reason naming the actual obstacle — tested by calling the endpoint
directly, because a check that only drives the menu would miss a bypass.

---

## D035 — Dragging says four things, not one

**Context.** Dragging a card worked but read as nothing happening. The browser's
default drag image is a translucent snapshot of the whole element — thumbnail,
title, byline and status panel — a slab tall enough to cover the folder being
aimed at. The board it left showed no sign anything had gone, the target lit up
with a grey ring, and the confirmation named a folder that was now off screen.

**Decision.** Four separate signals, each answering a different question.

_What am I carrying_ — a 96px chip of the poster keeping the version badge and
the duration, handed to `setDragImage`. It has to be a real laid-out node, so
it is parked off-screen rather than hidden: `display:none` and `opacity:0` are
both unpaintable and produce nothing. A multi-selection shows its count instead.

_Where did it come from_ — the source card drops to 40% while it is in flight.

_Will this take it_ — the folder fills with colour and its item count is
replaced by the words "Move to folder". Colour alone would be the only signal,
and the count line is the natural place to say what happens instead.

_Where did it go_ — the confirmation carries a "Go to folder" action.

**On the outline.** `ring` draws on an element's box, and a folder's tab lives
outside the card's box, so a ring left the tab hanging outside the highlight —
which reads as a rendering bug, not a style. Four offset drop-shadows follow the
alpha silhouette of the card and its tab together, so the line goes up and over
the tab. That requires an opaque fill, which is why the tint is a `color-mix`
rather than `bg-primary/15`.

**Trade-off.** `filter` makes an element the containing block for fixed-position
descendants and pulls them into the silhouette, so the drag chip is rendered as
a sibling of the card rather than inside it. That also keeps the card's own text
free of a duplicate title, which a folder card had picked up.

**Verified by mutation.** Removing the `setDragImage` call and removing the
label swap each fail the E2E, so neither assertion is decorative. The drag image
itself is composited by the OS and cannot be screenshotted, so the test measures
the node handed over instead.

---

## D036 — The scrubber previews frames from one sprite sheet

**Context.** Hovering the timeline gave a timecode and nothing else, so finding
a moment meant seeking repeatedly and waiting for each seek to land.

**Decision.** Processing builds a storyboard: up to 100 frames, 160px wide,
tiled into one JPEG, alongside the geometry needed to index into it. Hovering
offsets the background to the right cell — no request per frame, so dragging
along the bar is immediate. The sheet is fetched the first time somebody
reaches for the timeline rather than on page load, because most visits never
scrub and it is the largest thing this screen could ask for that nobody looks
at. Until it arrives, and for any version without one, the timeline shows the
timecode alone, exactly as it did before.

**On the interval.** One frame per hundredth of the duration, with a floor of
half a second — without the floor a five-second clip is sliced into a hundred
near-identical frames for no benefit. A 23-minute video and a one-minute video
both produce 100 tiles; a five-second one produces ten.

**On the decode.** Sampling keyframes only is roughly thirty times faster — 0.5s
against 17s for a 23-minute file — but the five-second fixture has exactly one
keyframe, and every tile would be the same picture. So: full decode below three
minutes, where it costs a second or two, and keyframes above it, where the file
is long enough for its keyframes to be dense. Measured, not assumed.

**On the cell size.** ffmpeg rounds a scaled height to an even number, so the
sheet is probed after it is written rather than predicted. Predicting it wrongly
does not fail loudly: the preview shows the seam between two frames, which reads
as a rendering glitch rather than a wrong number.

**Trade-off.** Roughly 250ms added to processing and a few hundred kilobytes per
version. Generation is best-effort in the same way the poster is — a failure
costs the preview, never the upload. `pnpm backfill:storyboards` builds them for
versions uploaded before this existed; it is re-runnable and skips what it
cannot read.

---

## D037 — Download asks which version only when there is a choice

**Context.** A video can have several versions, and Download always took the
current one. Somebody wanting the cut the client approved, or the one before
the notes, had no way to reach it from the board.

**Decision.** Download becomes a submenu listing every version the viewer may
fetch, newest first, each with its size and a marker for the current and the
approved one. With a single version it stays a single click: picking is only a
question when there is something to pick between, and asking anyway would put a
step in front of the common case.

The version list is filtered by the same client-visibility rule as everything
else. Listing an internal cut for a client reviewer would disclose it as surely
as showing the cut itself — even the count is a disclosure.

**On the query.** The list and the byte total come from one pass over the
versions of everything on the page, replacing the aggregate that only summed
sizes. Same cost, two answers.

**On availability.** Download is no longer gated on the current version being
playable. When a re-upload fails processing the older versions are still there
and still worth saving, and hiding the action would strand them.

**Verified per row.** A submenu that lists three versions and always fetches
the newest looks entirely correct until somebody opens the file, so the E2E
collects the URL each row actually requests and asserts they differ. Making
every row fetch the current version fails it.

---

## D038 — A card thumbnail scrubs under the pointer

**Context.** Finding which cut has the shot you remember meant opening cards one
at a time. The storyboard built for the timeline already holds the frames; the
board just was not using them.

**Decision.** Moving across a card's thumbnail scrubs the video: the frame
follows the horizontal position, with a playhead line under the cursor. Leaving
puts the poster back rather than freezing on the last frame. A version without a
storyboard, or one still processing, keeps its poster and does not pretend.

**On what is state and what is not.** The playhead follows the pointer, and
re-rendering per pixel would repaint the sprite underneath it, so its position
is written straight to a CSS variable through a ref. The frame changes only when
the tile does — a few times across a card — so that one is React state. Both in
one component, kept out of the card, which is already long.

**On the fit.** The poster is `object-contain`, for the reason in D025: a
thumbnail that reshapes the picture is lying about the framing. A sprite cell is
a background, where `object-fit` does not apply, so the same result is chosen
rather than declared — the card's aspect is fixed, so a wider cell fills the
width and a taller one fills the height. Getting this wrong stretches every
frame of anything that is not 16:9, which is exactly the case the poster was
already careful about.

**Trade-off.** Sweeping across a grid fetches a sheet per card hovered — a few
hundred kilobytes each, cached afterwards. Loading them with the board would
cost that for every card nobody looks at, so the fetch waits for the first
approach.

---

## D039 — A card uploads its own next version

**Context.** Adding a version meant going to "New video", switching a select to
"a new version of an existing video", then finding the video in a list — from a
card that already knew which video it was.

**Decision.** The card menu offers `Upload v{n+1}`, opening the same dialog
already aimed at that video. The two selects that ask which video are left out
rather than shown disabled: a question with one possible answer is not a
question. Everything else about the dialog is unchanged, including that a note
is still required — a version with no note is one nobody can review against the
last one.

**On the rule.** When a video can take a new version now lives in
`@/lib/video-versioning`, read by three callers: the server that enforces it,
the dialog that lists what can be picked, and this menu. It was already in two
places; a third copy is how a rule drifts until the screen offers what the
request refuses. A test asserts the server's entry point agrees with it for
every status there is.

The row is shown disabled with the reason rather than hidden, where the video
exists but cannot take one — "Approved", "In review". A greyed-out item with no
reason is worse than no item: the reader is left guessing whether it is broken
or forbidden.

**Found by the test.** The first version of this offered the row to an internal
reviewer, who may open a card's menu but may not upload at all — the server
would have refused them. Gating on the handler existing is not the same as
gating on the capability, and the E2E that checks a reviewer is never offered it
is what caught the difference.

---

## D040 — Appearance follows the person; what is fetched follows the link

**Context.** The board needed layout, card size, aspect, thumbnail scale, a
card-info toggle, title lines and folder flattening. Filters and the folder you
are standing in already live in the URL, so that a filtered view opens the same
way for a colleague.

**Decision.** Six of the seven are personal and live in localStorage: they
change how the board looks, not what it shows, and nobody wants a shared link to
impose their neighbour's card size. Flattening folders goes in the URL with the
filters, because it changes which videos are fetched — the server stops scoping
to a folder — and a link to a flattened board should stay flattened.

**On reading storage back.** localStorage holds whatever an older release wrote
and whatever somebody typed into devtools, so every field is validated on its
own and falls back on its own. One unreadable value costs that setting rather
than the board.

**On the two layouts.** Grid and list are one component, not two. A row and a
tile share every menu, the drag, the selection and the dialogs; splitting them
would mean two places to keep in step, which is how the ⋯ menu and the
right-click menu drifted apart the first time.

**Found while wiring it.** Turning card info off took the ⋯ button with it,
because the button lived beside the title — leaving the actions reachable only
by right-clicking, which nobody is told about. It now moves onto the thumbnail
instead of disappearing.

**On fit and fill.** Cropping is offered but is not the default, for the reason
in D025: a thumbnail that crops is misstating the framing. `fitTile` now takes
the card's aspect rather than assuming 16:9, and inverts its comparison for
fill — both modes out of one decision, with tests for each.

---

## D041 — Renditions are made by a worker, and the original is never replaced

**Context.** Reviewers on poor connections had only the master to stream, and an
AV1 master does not play on a Mac without hardware support at all.

**Decision.** After processing, a version is queued for a worker that encodes
every ladder step strictly below the source height — 1080/720/480 — in one
ffmpeg pass, and the player gets a quality picker. Measured on a twenty-three
minute 1080p AV1 master: **1m45s** for 720p and 480p together, one decode
feeding both scalers. Far too long to sit inside an upload, which is why it is
a worker and why a version is playable from its master the whole time.

Every rendition is H.264 in MP4 whatever the source was. That matters as much as
the size: a reviewer should not have to care what the master was mastered in.

**Strictly below the source.** A rendition at or above the source height is
either an upscale, which invents detail, or a re-encode of the same frame that
spends a minute of CPU and some quality to produce nothing better. A 360p source
gets nothing and the picker is not drawn at all — a control with one option is a
dead end.

**On the queue.** Claimed with an atomic `findOneAndUpdate`, so two workers
never encode the same file; a claim older than an hour is taken back, so a
worker killed mid-encode does not strand its asset. A failure is written to the
asset and the queue moves on — renditions are a convenience, and one unencodable
file must not block the rest.

**On switching.** Changing the source reloads the element from zero, paused.
Nobody asked to go back to the beginning, so the position and play state are
captured before the swap and restored once the new file can seek. The E2E
asserts a reviewer paused at 2.5s is still at 2.5s afterwards; removing the
restore fails it.

**Measured, and worth saying plainly.** On this AV1 master the 720p H.264 copy
is _larger_ than the original (137 MB against 126 MB), because AV1 at 714 kbps
is extremely efficient. Renditions save bandwidth against a high-bitrate camera
or NLE master, which is the normal case here; against an already-squeezed AV1
download they buy compatibility and cheaper decoding, not smaller bytes. They
are kept anyway: discarding one for being large would remove the compatibility
exactly where it is needed.

**Trade-off.** Storage on this file went from 126 MB to 335 MB, 2.7×. That is
the price of the feature and it should be budgeted for, not discovered.

---

## D042 — An action menu is as wide as its own labels

**Context.** "Open in new tab" wrapped onto two lines in a card's menu. The
dropdown primitive carried shadcn's default `w-(--radix-dropdown-menu-trigger-width)`,
which sizes a menu to whatever opened it. That is right for a select, where the
menu is the field. For a 24px `⋯` button it left the menu on its 128px
min-width, and nine call sites had already worked around it by setting explicit
widths — which is the smell that says the default is wrong rather than the
callers.

**Decision.** Menus size to their contents, with a 160px floor, and an item is
one line whatever the menu. Fixed in the primitive rather than in the card, so
every menu in the app is fixed at once and the next one added inherits it.

**Trade-off.** A menu with an unusually long label now grows instead of
wrapping. That is the better failure: a wide menu is readable, a wrapped one
looks broken. The one label that could be arbitrarily long — the video title on
the right-click menu's heading — was already capped and truncated.

**Regression covered.** The E2E measures item heights and fails on anything
taller than a single line; restoring the old sizing fails it.

---

## D043 — A queue nobody is working on says so

**Context.** Transcoding looked like it took forever. It did not: a 27-second
1080p clip encodes in 1.9s and a twenty-three minute one in under two minutes.
Nothing was running the worker, so versions sat `pending` indefinitely while the
quality menu spun "Making smaller versions…" — a promise about something that
was never going to happen.

**Decision.** Three things, in order of importance.

The menu stops claiming to work. A version queued for longer than fifteen
minutes — generously long next to two seconds of actual encoding — reports "No
smaller versions yet" instead of a spinner. It cannot tell "nobody started a
worker" from "the worker is busy ahead of you", and it does not pretend to: it
says the copies are not there, which is true either way. The master is still
playable, which is why this is a disappointment rather than a failure.

`pnpm dev` now runs the web server and both workers together, output prefixed
per process. They stay separate processes in production, which is right; but a
development setup that silently omits half the system teaches the wrong thing
about how it works, and this one had also left review deadlines unswept — the
first run auto-approved a request sixteen hours overdue.

`pnpm dev:web` still runs the server alone.

**Trade-off.** Fifteen minutes is a guess dressed as a threshold. Too short and
a legitimately long queue reads as broken; too long and the lie persists. It is
set from the measured work rather than from taste: nothing in the ladder takes
minutes, so anything past a quarter of an hour is not progress.

---

## D044 — Two flaws the flake hunt turned up

**Context.** After the above, one E2E hung for its full five-minute timeout in a
full run while passing on its own.

**The one that was found first and was not the cause.** Seven specs never closed
their actors, so a full run ended holding around sixty browser contexts, each
with a live page. `createActor` now registers every context and closes it after
the test that opened it, so no spec can forget.

**The actual cause.** The test clicked the quality trigger to reopen the menu
without waiting for the previous menu to finish closing. Clicking a trigger
while its menu is open toggles it shut — correct behaviour — so the item never
appeared. It only showed under load, which is what made it look like a product
bug rather than a racing test. The test now waits for the menu to be gone first.

**Worth recording because of how it was found.** Reasoning about it produced
three wrong theories. One temporary diagnostic — print whether a menu is open
just before clicking — settled it in a single run.

---

## D045 — The page asks, because there is nothing to push

**Context.** A worker finishing left the open review page unaware: the quality
picker kept the state it was rendered with, so the smaller copies only appeared
after a reload — which nobody thinks to try.

**Decision.** A five-second poll of one small endpoint while a version is
waiting, and one `router.refresh()` when the answer changes. Asking stops the
moment it is answered, and a hidden tab does not ask at all.

**Why not SSE or long polling, which is what was asked for.** The database is a
standalone rather than a replica set, so there are no change streams: the server
cannot be told the worker wrote anything. An SSE endpoint would poll exactly
these rows internally and hold a connection open per viewer to deliver, at most,
one message per version — the same database work, plus connection lifetime,
heartbeats, reconnection and proxies that buffer. The event here is rare,
coarse, and expected within a couple of minutes of an upload, which is where a
poll that stops beats a stream that waits.

That reasoning would invert with a replica set and a live feed of events —
comments arriving, presence, anything continuous. It is worth revisiting then.

**Found while building it.** The stall threshold measured from the asset's
`createdAt`, which is when it was _uploaded_. Anything re-queued after a fix, or
picked up by a backfill, was therefore "stalled" the instant it was queued — and
a stalled version does not poll, so it would never have noticed the worker at
all. There is now a `renditionQueuedAt`, and the wait is measured from it.

**Verified in both directions.** With the watcher disabled the page still says
"Making smaller versions…" after the worker has finished, which is the reported
bug exactly; with it enabled the copies appear on their own. The E2E asserts the
second and fails when the watcher is removed.

---

## D046 — One gear for how the video is shown

**Context.** Quality had its own button, speed had another, and zoom and guides
did not exist. Four questions of the same kind — "how am I watching this" —
spread across a control bar that is otherwise about playing.

**Decision.** One settings menu: Quality, Speed, Guides, Zoom, plus saving the
frame on screen. The bar keeps play, loop, volume, time and fullscreen, which
are about the playing itself. The standalone speed button is gone rather than
duplicated: two controls for one setting is worse than either alone.

Every row does something. "View on Asset" from the reference is not here,
because there is nothing in this product it would mean — the version selector
already covers moving between cuts.

**On zoom and the drawings.** The transform wraps the picture _and_ the
annotation overlay, so a comment's drawing stays pinned to the frame rather than
sliding off it. That makes the overlay's box twice its own coordinate space at
2×, so every pointer position is divided back down — without which a stroke made
at the centre of a magnified frame is recorded near the corner. Nothing on
screen shows that at the time; it surfaces when somebody opens the comment.

**On the still and the thumbnail.** Downloading a still reads the video element,
so it is exactly what is on screen, at the quality being played. Setting the
thumbnail sends only a timestamp and lets the server cut the frame from the
master — a card should not show a still lifted from a 480p copy. Only somebody
who may edit the video may change its card, and the row is absent rather than
disabled for everybody else.

---

## D047 — Two defects the settings menu turned up

**A menu did not own the keyboard.** Arrowing through the settings menu also ran
the player's shortcuts, so opening a submenu with ArrowRight seeked the video
five seconds. The player's handler now ignores keys whose target is inside a
menu, dialog or listbox. Found because the E2E drove the menu by keyboard and
the video ended up at its last frame.

**A shortcut hint was part of an item's name.** `DropdownMenuShortcut` rendered
inside the item, so "Zoom in" was announced as "Zoom in plus". It is now
`aria-hidden`, with the binding on the item as `aria-keyshortcuts` where it
belongs.

**And a test that tested nothing.** The first version of the zoom-drawing check
re-implemented the coordinate arithmetic inside `page.evaluate` and asserted the
formula against itself — it passed with the component's own division removed.
It now draws a real rectangle at 2× and reads the stored annotation back out of
the database, which is the number a reviewer sees tomorrow. That version fails
when the division is removed.

---

## D048 — Audio and images, and one word that decides everything

The app held video. It now holds audio and images as well, which touches the
probe, the compatibility check, the processing pipeline, the card and the review
screen. The decision that shapes all of it is where the branching lives.

**One discriminator, read everywhere.** `AssetDocument.kind` is `video`,
`audio` or `image`, settled from the MIME type when the upload session is
created and recorded on the asset. `src/lib/media-kind.ts` is the only place a
format is declared, and the only place a kind is worked out.

**Branch on capability, not on kind.** The module exports
`capabilitiesOf(kind)` — `hasTimeline`, `hasPicture`, `hasRenditions`,
`hasStoryboard`, `hasWaveform` — and callers ask those questions rather than
asking "is this a video". A screen that asks whether there is a timeline keeps
working when a fourth kind arrives; a screen that asks whether it is a video
quietly does the wrong thing. The upload pipeline reads capabilities to decide
what to generate.

**The names stay.** The collection is still `videos`, the route is still
`/videos/[videoId]`, and `VideoDocument` still means "a piece of content with
versions". Renaming across 157 files, a URL scheme and a database would have
been a large, risky change worth nothing to anybody using the app.

**`ALLOWED_VIDEO_MIME` became `ALLOWED_UPLOAD_MIME`, and stopped being the
source of truth.** It was a second list of formats living in the environment,
which could only ever disagree with the table the probe and player read. It is
now an optional narrowing: empty means everything the app supports, and a
deployment can set it to accept less.

## D049 — What ffprobe says about a photograph

ffprobe describes a still image as a one-frame video stream, and reports a
duration for some of them: a JPEG comes back as `mjpeg 800x600` lasting 0.04
seconds, while a PNG reports no duration at all. Read without being told what it
is looking at, that gives a photograph a forty-millisecond timeline and a codec
no browser lists as playable — so `checkCompatibility` would have rejected every
JPEG uploaded. `probeMedia(path, kind)` therefore interprets the same ffprobe
output differently per kind, discarding everything about time for an image and
everything about picture for audio.

The integration test uses the JPEG fixture rather than the PNG on purpose. PNG
reports no duration, so it would pass whether the guard existed or not; the JPEG
fails with "expected 40 to be null" when the guard is removed.

**PCM depends on the container.** Uncompressed audio plays perfectly from a WAV
and not at all from an MP4, so the accepted audio codecs are two lists —
`SUPPORTED_AUDIO_CODECS` for a track inside a video, and
`SUPPORTED_STANDALONE_AUDIO_CODECS`, which adds PCM and FLAC, for an audio file
in its own right.

**Magic bytes now ask about agreement, not admission.** The old check compared
the detected type against a literal list of three video MIME types. It now maps
the detected type to a kind — falling back to the top-level type, which is what
lets WebM through when detection reports it as `video/x-matroska` — and requires
that kind to match what was declared. The format gate has already decided what
is accepted; this only catches a file whose contents are something else.

## D050 — A waveform is what audio has instead of a storyboard

Video puts frames along the scrubber. Audio gets one wide PNG of its waveform,
drawn white on transparent so the screen can tint it to either theme, generated
by `showwavespic` and stored beside the poster and storyboard. Without it an
audio timeline is a featureless bar and the only way to find the moment worth
commenting on is to listen for it.

**Amplitude is scaled by square root, which was measured rather than guessed.**
Linear is the honest mapping and the wrong one: a voiceover recorded at -18 dB —
which is to say a normal one — draws as a hairline. Logarithmic overcorrects and
saturates nearly everything into a solid block. Rendering the same quiet-then-
loud signal four ways showed `sqrt` is the only setting where quiet material
becomes visible _and_ loud still reads as clearly louder.

**Nothing is queued that no worker will act on.** Audio and images have no
rendition ladder, so they are written `renditionStatus: "done"` on arrival
rather than `"pending"`. A spinner for work that is not happening is worse than
no spinner. The storyboard backfill script excludes them for the same reason —
audio has a duration and no frames, and would have cost a minute per file
asking ffmpeg for pictures that are not there.

**A latent bug fixed on the way.** `completeUpload` derived the storage
extension by testing whether the filename ended in `.webm`, defaulting to
`.mp4`. Harmless while two formats existed; across a dozen it would store a
FLAC as `original.mp4`. It now uses the extension settled when the session was
created.

---

## D051 — What the review screen drops, per kind

Everything that does not apply is **absent**, not disabled. A still has no
scrubber, no play button, no clock, no timecode chip on the composer and no
timecode on a saved comment — every one of those would read 0:00 and seek to a
moment that does not exist. Sound has no zoom, no guides, no drawing tool and
no "download still", because there is nothing to point them at. A row of dead
controls only invites people to press them.

**Stills share the video stage.** Zoom, panning, guides and the annotation
overlay are identical for a photograph and a frame of video, so the branch is
one element wide — an `img` where a `video` would be — and everything around it
is the same code. Marking up an image was the whole reason to accept images.

**Audio gets its own stage.** It shares nothing with the other two: no picture,
no overlay, no zoom. The waveform stands in for the picture, tinted up to the
playhead.

**The element that plays audio is a `video` tag.** It looks wrong and is
deliberate: a video element plays an audio-only file perfectly well, so the
clock, seeking, volume, playback rate and every keyboard shortcut stay one
implementation instead of two that drift apart. It is invisible either way,
because our own controls drive it.

**The waveform lives on the stage, not the timeline.** Video puts its picture
on the stage and keeps a thin scrubber below; audio does the same, with the
waveform as its picture. Drawing it in both places would be the same
information twice at two different widths.

## D052 — ffmpeg exits 0 having written nothing

Asked to seek to `-ss 0` in a single-frame image, ffmpeg prints "Output file is
empty, nothing was encoded" and **exits 0**. `generatePoster` treated the exit
code as proof, recorded a `posterKey`, and every image card pointed at a file
that was never written — visible in the logs as
`asset.poster resultCode=STORAGE_FILE_MISSING`.

Two fixes, and the second matters more than the first:

1. A still is cut with no `-ss` at all. There is nothing at or after time zero
   in a one-frame input to seek to.
2. **Success is now measured by the file, not the exit code.** `generatePoster`
   stats the output and only reports success when it has bytes; `generateWaveform`
   does the same. This closes the general hole rather than the one case that
   happened to expose it.

Found by reading the E2E server log rather than by a failing assertion — every
test passed, because they all checked that the _key_ was recorded. The
integration test now stats the actual file, and fails when the `-ss` behaviour
is put back.

---

## D053 — A drawing belongs to the moment it was drawn on

Selecting a comment showed its drawing, and the drawing then stayed on screen
over every frame the reviewer moved to afterwards. The rule only hid it _while
playing_ — so for anybody paused, which is exactly what clicking a comment
leaves you, it never went away at all, and pausing after playing past it
brought it back.

That is worse than showing nothing: a shape pinned over a frame nobody drew on
reads as feedback about whatever happens to be underneath it.

The rule is now a window around the comment's timestamp rather than a playback
state. Paused, it is only wide enough to absorb a seek landing a fraction off
the requested moment (250 ms) — land on the moment and the drawing appears,
move off it and it goes. Playing, it lingers 1500 ms, which is the old grace
kept for its original reason: snapping the drawing away the instant playback
starts makes it impossible to see in motion.

A still has no moment to be on or off, so its drawing shows whenever its
comment is selected.

`AnnotationShapes` now returns null for an empty shape list instead of an empty
`<g>`, so "there is a drawing on screen" is a question the document can answer.

---

## D054 — The whole comment is the target, not the timecode chip

Selecting a comment — which seeks to its moment and puts its drawing on screen
— was only possible by hitting the small timecode chip. The card now takes the
click anywhere on it.

Its own controls keep their clicks: the menu, the editor, and the buttons
inside are skipped by checking what the click actually landed on, so opening
the menu does not also move the playhead out from under whoever opened it. A
click that ends a text selection is skipped too — somebody highlighting a
comment to copy it has not asked to go anywhere.

**This also closes a regression from D051.** Removing the timecode chip from a
still left an image comment with no way to be selected at all, so its drawing
could only ever be seen in the moment after it was drawn — a reload put it out
of reach. The card click restores it, and the "Drawing" badge is now a button
as well, which gives every comment carrying a drawing a keyboard path back to
it regardless of kind.

**A note on what the older tests were really checking.** Two E2E tests clicked
a comment "so its annotation renders", and passed — but a freshly posted
comment is already selected, so the click was doing nothing and the assertions
held either way. The new test reloads first, which is what makes the click the
thing under test.

---

## D055 — A client reviewer could read a draft by id

The project listing hides a video from a client-only member until its current
version has passed internal review; `GET /api/videos/{id}` did not. Naming the
id returned 200 and the whole record: the title, `workflowStatus: "draft"`, the
duration and pixel size, the byte size, the storyboard geometry, who uploaded
it, who the work is waiting on — and `capabilities.canDecideClient: true`.

The version list inside the DTO was correctly filtered to empty, which is
probably why this survived: the obvious leak was closed and the record around
it was not.

**Severity is not "they have to guess a 24-hex id".** The realistic path is a
video the client legitimately saw — approved, then reopened for rework. They
already have that id, from a link or a bookmark, and could poll it to watch
internal progress: new version numbers, status changes, who it is waiting on.

**Fixed in the guard, not the route.** `requireAssetAccess` and
`requireVersionAccess` both already refused a non-client-visible record with a
404; `requireVideoContext` was the sibling that did not. Putting it there
covers all seven call sites — the API route, the versions list, the review page
and the legacy redirect page — instead of one.

The refusal is a 404 rather than a 403, like its siblings: answering
"forbidden" would confirm that a draft exists.

## D056 — Two tests that were not testing what they said

**`page.request` sends no session.** Better Auth names its cookie
`__Secure-frame-review.session_token`, and a `__Secure-` cookie only travels
over HTTPS. A browser treats 127.0.0.1 as a secure context and sends it for an
in-page `fetch`; Playwright's separate HTTP client applies the rule strictly
and sends nothing. Every request arrived unauthenticated and came back 401 —
which, in an authorization suite full of "expect a refusal", is indistinguishable
from the code working. The suite drives the API through `page.evaluate(fetch)`
for that reason.

**A creator refused for the wrong reason.** The first version of the
self-approval test used a plain `content_creator`, who is turned away by the
capability check before the workflow is consulted at all — the response says
"You do not have permission to do that", not "You cannot review a version you
uploaded yourself". Testing the two-person rule takes somebody who genuinely
may review: a person holding both `content_creator` and `internal_reviewer`,
and separately a workspace admin, each reviewing their own upload. Both are
refused, and a stated override reason does not buy either of them past it.

**And `uploadMedia` returns the wrong id after the board reorders.** It reads
the first card, and the board sorts by recent activity — so submitting an older
video for review moves it to the front and the helper hands back _that_ one.
The authorization suite reads the id from the database instead.

---

## D057 — The thing on the board is an asset, not a video

The button said "New video" and the dialog behind it said "Upload a video",
"Video file", "A new video". The board holds photographs and voiceovers now, so
the words were telling people something the app had stopped meaning.

Renamed across the affordance and everything attached to it: both "New asset"
buttons, the dialog title and description, the file label and its validation
messages, the mode picker, the picker for an existing asset, the empty state,
and the rail's upload action — which opens the same dialog by another door.

**The tab label changed too, and its key did not.** "Videos" with a filmstrip
sat inches from the new button while showing a board of images. It reads
"Assets" now, keyed on `videos` as before, so the URL and the collection are
untouched. Renaming those would be D048 all over again: a large, risky change
worth nothing to anybody using the app.

**What the icon says is now what was picked.** The file row always showed a
filmstrip; it shows the icon for the kind of file actually chosen, and the
neutral upload glyph for one the app does not recognise — which is also the
file the server is about to refuse. The kind-to-icon table moved to
`components/media/kind-icon.tsx` now that the card and the dialog both need it.

**Deliberately left alone**, because they are outside the affordance and worth
deciding as a set: search placeholders, the card's delete and archive prompts,
the review screen's previous/next and error wording, the drawing tool's label,
the public share page, and the help and sign-in copy.

---

## D058 — Finishing the rename, server messages included

D057 renamed the affordance; this renames the rest. Roughly sixty strings: the
drawing tool, search and its result heading, previous/next, the delete and
archive prompts, the share dialog, the upload target picker, asset settings,
the status panel, the review queue, the public share page, the project delete
confirmation, the project card, help, sign-in, and the page metadata.

**The server messages mattered more than the screens.** `"Video not found"`
appeared seventeen times and is the 404 a person actually sees; it now reads
"Asset not found", matching the `ASSET_NOT_FOUND` code it has always carried.
The same for the comment refusals, the timestamp bound, the reviewer-assignment
refusals, and the content creator's role description — all of which reach the
screen as toasts and none of which were in the first sweep, because that sweep
only looked at `src/components` and `src/app`.

**Kept as "video", deliberately:** the `Video codec` field, which is a real
technical field and now only appears for video; `describeKind` returning
"a video", which is the name of that kind; and the sentences that deliberately
enumerate video, audio and images.

**One thing fixed that was not wording.** The fields panel showed every
attribute for every kind, so an MP3 reported a blank frame rate and a video
codec of "Unknown", and a photograph reported a blank duration. Each field is
now shown only where the kind has it — the same rule as the transport controls
and the settings menu.

**A duplicate worth collapsing later.** "This version is approved. An admin has
to reopen it…" exists twice: once in `lib/video-versioning.ts` for the screen
and once in `server/videos/version-service.ts` for the route. Both were updated
so they still agree, but that is the arrangement this codebase avoids
everywhere else, and the neighbouring refusals in the two files already word
the same rule differently.

---

## D059 — One answer to "why can this not take a new version"

`assertCanCreateVersionFrom` carried its own three status branches, duplicating
`versionRefusalReason` in `lib/video-versioning.ts` — and not word for word.
The locked case told you to "wait for a decision" from the server and "wait for
their decision, or ask an admin to cancel the request" on screen. Same rule,
two answers, and the screen's was the more useful one.

The server now calls `versionRefusalReason`. What stays there is the part the
lib does not model: whether the version belongs to this asset at all, and
whether it is the newest one.

`canCreateNewVersionFrom` in `transition-policy` is now called only from tests.
It stays: it is a deliberate seam, and the test asserting it agrees with
`mayUploadNewVersion` is what guards the delegation.

## D060 — "Waiting on you" was counting the wrong things, twice

Read against a real project, every single item in the count was a draft, and
the one version genuinely in review counted for nobody. Two separate faults
pulling in opposite directions.

**Drafts were counted.** A draft is the uploader's own unsubmitted work: it
blocks nobody, and the review queue — which is where the count's button
leads — has no group that could display one. `inFlight`, a dozen lines away in
the same file, already excluded drafts on exactly that ground with the comment
"drafts are nobody's turn yet". The two disagreed.

**An unassigned review counted for nobody.** `waitingOn` returns the assigned
reviewer list, which is empty by default, and the badge asked
`waitingOnIds.includes(viewerId)` — false for everyone. But the workflow policy
says an unassigned stage is open to anyone holding the role, and the status
panel has always said so in words: "any internal reviewer". Only the count read
the empty list as "nobody".

**Answered on the server now.** `isWaitingOnViewer` is computed in
`decorateVideos`, because whether an unassigned stage is your turn depends on
the roles you hold, and the screen does not carry them. The three surfaces that
asked the question themselves — the header count, the queue row, the status
panel — read the flag instead.

**`waitingOn` itself is unchanged, and that was a correction.** The first
attempt removed drafts from it and broke a test named "puts the ball back with
the uploader on a draft or a change request" — the behaviour was deliberate and
documented. The card is right to name the uploader on a draft; it is the badge
that had no business counting it. Removing the wrong thing would have been a
worse bug than the one being fixed.

---

## D061 — The list layout is a table

The list layout was a row of flex cards. It is a table now: Name, Status, Date
Uploaded, Uploader, Comments, Rating, File Size, Notes — with folders as rows in
the same grid, showing an em dash for the columns that only apply to an asset.

**One grid template, three components.** The heading, the asset row and the
folder row all read `ASSET_COLUMNS`. Nothing in the type system makes them
agree, so the E2E compares the _computed_ `grid-template-columns` of the header
against a row rather than trusting that all three import the constant.

**A grid, not a `table`.** Each row is already a card: it drags, it takes a
context menu, it owns dialogs. Wrapping that in `tr`/`td` would fight every one
of those.

**The heading is drawn once, above the groups.** Repeating it per group would
push each group's first row further from the one above it.

**The thumbnail shrank to 56px and its overlays went.** At list widths the
version chip, the duration and the approved tick were drawn over a picture too
small to read them on — and every one of those facts now has a column.

## D062 — A rating is one score per person, shown as an average

Each person's score is a row of its own in `ratings`, unique on
`(videoId, userId)`. What a row shows is the mean; what the stars highlight and
what clicking changes is your own.

A single shared field would have been less work and would let whoever rated
last quietly replace everyone before them — which, in a tool where a client and
an internal reviewer look at the same cut, is exactly the disagreement worth
keeping. Every other judgement here is attributed: comments, review decisions,
feedback resolutions.

**On the video, not the version.** A rating is what people think of the piece of
content; resetting it whenever somebody uploads a new cut would throw away the
thing being asked for.

**Withdrawing deletes the row rather than storing a zero**, so "nobody rated
this" and "somebody rated it nothing" stay different and a withdrawal does not
drag the average down. Clicking the star you already gave is what withdraws it;
without that a mistaken score is permanent.

**Gated on `video.rate`**, which everyone who may leave an opinion holds —
including the client, whose score is the point. A read-only viewer sees the
stars drawn and gets a 403 from the route behind them.

## D063 — A dropzone was disabling the entire project screen

`useDropzone({ disabled: !canUpload })` wraps the whole project screen, and
react-dropzone answers `disabled` by putting `aria-disabled="true"` on its
root:

```js
...disabled ? { "aria-disabled": true } : {},
```

So for everybody who may not upload — every internal reviewer, every client
reviewer, every viewer — the entire project announced itself as disabled.
Assistive technology reads every button, link and menu inside it as
unavailable, and so does anything else that respects ARIA.

The root props are now attached only for somebody who may actually drop
something.

**How it surfaced, and how long it took.** A rating test could not click a star
on a reviewer's page: "element is not enabled", against a button whose own
`disabled` was false. Three measured hypotheses died first — the saving flag
(no `disabled` mutation ever fired), a Radix tooltip wrapping the buttons
(removed, still failed), and a 14-pixel hit target (widened, still failed). The
turn came from dropping the subject entirely and clicking an _unrelated_ button
in the same row: the row menu failed too, so it was never about ratings.

Two things cost time and are worth naming. The ancestor dump that "proved"
there was no `aria-disabled` walked six levels; the dropzone root is higher
than that, so the evidence was truncated by hand and then trusted. And the
failure was blamed on a polluted test environment until a clean run reproduced
it exactly.

**Nothing caught this before because every existing E2E drives the project
screen as somebody who can upload.** Reviewers and clients were only ever used
on the review screen.

---

## D064 — Work starts from a script

An asset now begins as words. A card's first version is a `.docx`, it goes
through the same two-stage review as anything else, and the video, audio or
images made from it arrive as later versions on the same card.

**Enforced at the point a card would be created**, before `resolveUploadTarget`
brings one into existence — otherwise refusing leaves an empty card to clean up.
The rule is "the first version of a card is a script", which is the smallest
statement that makes every card have one.

**Said in two places, from one constant.** The server is the authority and the
browser repeats it before any bytes move, both reading `SCRIPT_FIRST_REFUSAL`.

**Only `.docx`.** `.doc` is a different format, and the one JavaScript reader
for it has been untouched since 2021 — not what should be parsing binaries
uploaded by other people. Word has written `.docx` by default since 2007, so
the refusal names the fix.

**`mayUploadNewVersion` had to learn what it was looking at.** Approving a video
ends it; approving a _script_ is the moment the work it describes can start. A
status-only rule left the only way forward being an admin reopening the
approval that had just been given.

**Every asset records the script it came from**, in `scriptAssetId`, resolved
when the version is linked. Derived would have been enough until the first
rewrite: a cut made from the approved v2 must not start claiming v5 because
somebody revised the words afterwards. The approved script wins over a newer
draft, and `null` is the honest answer for everything that predates this.

## D065 — Comments on a stretch of text

A script is stored as ordered plain-text blocks, extracted once at upload.
Re-parsing on each view would let a change in the parser shift every offset in
every comment ever left, with nothing to compare against.

A comment carries `{ blockIndex, start, end, quote }`. The **quote is the part
that lasts**: offsets only mean anything against the exact text they were taken
from, so when a later draft says something else the comment can still show what
was highlighted rather than pointing at whatever now sits in that range.

**Blocks are plain text on purpose.** Bold and italics survive in the original,
which stays downloadable, but a paragraph rendered as one text node means a
selection offset _is_ a character offset.

**And the offset is still counted by walking text nodes.** A block stops being
one node the moment an earlier comment is highlighted inside it. Reading
`anchorOffset` alone is correct until the first comment and silently wrong
afterwards.

**Overlaps clip rather than nest.** Two people highlighting the same sentence
produce two adjacent marks, not marks inside marks. The first test written for
this expected the second highlight to be dropped; the code keeps it, trimmed,
which loses nobody's comment from the page it is about — so the test was wrong,
not the code.

## D066 — What the script rule did to the tests

Twelve E2E tests failed, none of them because anything was broken. They encoded
an assumption that had stopped being true: that the cut is v1. With a script
there, every number moves — "Upload v2" is v3, three versions in the submenu are
four, and a card with one version is a card that is still only its script.

Two changes were more than renumbering. A card is named after the file that
created it, which is now the script, so tests filtering on the video's filename
found nothing. And **a folder of raw footage no longer creates any cards at
all** — the same rule seen from a directory upload, which now accepts scripts
only and says so before uploading rather than refusing file by file.

**The helper was not allowed to cheat.** Seeding a script straight into MongoDB
would have turned all twelve green immediately and left them exercising a flow
nobody can use. `uploadMedia` walks the real one: the script makes the card, the
media follows as the next version, through the dialog a person would use.

## D067 — A line of versions per kind

The rule "the client approved it, so no new version" was already written down,
and the app still offered the upload. The reason was not the rule but the
numbering: one counter per card meant a video uploaded onto a card whose script
was approved arrived as _v2 of the script_, and every question asked about it —
may this be revised, what is it based on, is it the newest — was answered about
the wrong thing.

So a card now holds **one line of versions per kind**. The script has its own
v1, v2; the cut made from it has its own v1. Nothing on one line is described as
a revision of anything on another.

**`mayUploadNewVersion` stopped taking a kind.** It used to make an exception —
an approved _script_ still allowed an upload — which was this same confusion
written as a special case: the thing it wanted to allow was a video, on a
different line, and saying so on the script's line meant an approved script
could be overwritten. Approved is finished, whatever it is. Starting a new line
is a different question, asked in `resolveUploadTarget`.

**Four rules, one place each.** Approved locks; awaiting review locks; draft and
changes-requested are open; and a kind that has no line yet waits for the script
to be approved. The first three live in `mayUploadNewVersion`, read by the
server, the card menu and the upload dialog. The fourth is `assertScriptApproved`,
which only fires for the first version of a kind.

**The screen could not work this out.** A card has one status, and one status
cannot say "closed to another script" and "open to a first video" at once. So
the server answers it: `acceptsKinds` on the card DTO, which the dialog filters
by the kind of file actually picked.

## D068 — What per-kind numbering broke underneath

Three things assumed version numbers were unique within a card.

**A unique index on `(videoId, versionNumber)`.** A script v1 and an image v1
collide on it. The write failed inside `linkVersion`, which logs and swallows —
so the upload reported success, the file was stored and probed, and it attached
itself to nothing. The index is now `(videoId, kind, versionNumber)`.

**Sorting by `versionNumber` to find the newest.** Across kinds the numbers tie,
so the order was arbitrary and the card showed its script as the newest thing on
it minutes after a cut was uploaded. Lists that span kinds order by creation now;
within one kind the two orders agree anyway.

**Allocating by counting the line.** Deleting a version in the middle of a line
lowered the count and handed out a number already in use. It takes the highest
number reached instead.

**The swallowed error cost the most.** `linkVersion` logged `error.name` and
nothing else — "MongoServerError", which is a whole class of causes. Four rounds
of diagnosis went to reconstructing what one log line already knew. It logs the
message now.

## D069 — The project is the top of the tree

Workspaces are gone. A project is the largest thing there is, and membership of
one is the whole of access: `project_members` is the only membership table, and
somebody who has no row in a project cannot tell it apart from a project that
does not exist.

**The admin tier moved down, and only partly.** `workspace_admin` held every
project inside its workspace without appearing in `project_members`, plus a set
of capabilities. `project_admin` inherits `project.delete` and nothing else from
it. The client-facing ones — `review.clientDecision`, `comment.client` — were
deliberately left behind: whoever runs the project still may not approve in the
client's place, and a test asserting exactly that is what caught the first
attempt at this. A client who goes quiet is handled by the review deadline.

**Nobody sees everything now.** `listAccessibleProjectIds` used to answer "all"
for an administrator; there is no longer anyone who holds every project at once,
so it returns a list and the dashboard sums the projects the viewer is in. The
admin overview covers the projects they administer.

**Losing the last admin became unrecoverable, so it is refused.** There used to
be a tier above every project that could always step in. Without it, a project
with no `project_admin` can never again have a member added, a role changed, or
itself deleted — so demoting, suspending or removing the last one is a conflict,
checked before the write.

**Per-project answers replaced one global one.** Edit and delete are on each
project row, and the upload rail asks which projects accept an upload, because a
single yes or no would be right for at most one of them.

**Everything else was mechanical**: `/w/[workspaceSlug]/…` became `/projects/…`,
storage keys lost their leading `workspaces/{id}` segment, and `workspaceId`
came off 18 collections. `dropWorkspaces` migrates an existing database, and its
first step is the one that matters: an administrator's implicit access is
written down as real membership _before_ the evidence for it is deleted.

## D070 — The file already knows what kind of upload this is

The New Asset dialog asked "is this a new asset, or a new version of something
already here?" — a question the script rule had already answered for everything
but a script. Nothing is made before the words are signed off, so a video, a
sound or a picture always joins a script that exists; it can never open a card
of its own. Only a script is genuinely ambiguous, and only a script is still
asked about.

**The remaining question is named for what it is.** Not "Asset" but "Made from
the script" — attaching a cut is not picking a row out of a list, it is saying
which script it came from. Cards are named after the script that created them,
so two runs at the same script produce two rows with one name; each option also
says what is already on it.

**A refusal became a question.** Dropping a cut on the board ended at a toast
stating the rule, which is true and is not a way forward. The file now goes into
the dialog with the list of scripts that can take it. A whole directory still
gets the toast: dozens of files cannot each be routed through one dialog.

**"Upload v2" was wrong twice.** It named a number only the picked file decides,
and it described making a cut as revising the script it came from. A card whose
script is approved and which holds nothing else offers "Add video, audio, image".

## D071 — What the end-to-end run found

Two of these were real, and neither would have shown up as a failure anywhere
else.

**Accepting an invitation stopped letting you in.** The handler read
`if (result.workspaceSlug)` before navigating. Once the API stopped returning
that field the condition was never true, so accepting joined the project and
left the person staring at the list they were already on. Nothing threw; a
branch simply went dead. It navigates unconditionally now — accepting is for
getting in, so it goes in.

**The project name appeared twice** on the invitation banner, because the line
that used to carry the workspace was given the project name instead. There is
nothing above a project to name there any more, so the line carries the roles.

**Two rows numbered v1.** Version history listed a card's script and its first
cut as "v1" and "v1". The download submenu had already been fixed this way and
the selector had not: both lead with the kind now. This is the standing cost of
per-kind numbering — anywhere a list crosses lines, the number alone is not a
name.

**A menu that offered the one thing that was locked.** A card whose cut is in
review still takes sound and stills: they are their own lines and were never in
anybody's queue. The row said "Upload a new version", naming exactly what could
not be uploaded. It asks which lines are open and names those — "Add audio,
image" — rather than asking whether the card has media at all.

**Two helper waits were satisfied by the wrong thing.** "A ready card exists" is
already true on a board that has one, so the second upload in a test sailed past
it and approved the previous card's current version — which was a cut, not a
script. The helper counts before and waits for the count after. And a dialog
step that no longer exists was waited on for five minutes in four specs: the
suite's slowest failures were all the same removed control.

## D072 — Four ways a dialog kept the last person's work

One symptom, four causes, and only the first was new.

**Cancel reached past the clearing.** It called the `onOpenChange` prop
directly; the reset lived in the `<Dialog>` wrapper's own handler. Closing by X,
Escape or a click outside cleared the form and closing by the button did not,
which is why it read as intermittent. Every exit goes through one `close()` now,
so a new way out cannot be added that skips it.

**`reset()` had drifted behind the form.** It cleared what existed when it was
written. The codec warning added later outlived the file it was about, and the
client review deadline made an urgent choice the default for everything after
it. A reset that names fields one by one is a reset that goes stale; this one is
at least now beside the state it clears.

**The file input keeps its own value, and React cannot clear it.** After a reset
that only touched state, choosing the _same_ file again fired no change event —
so the dialog stayed empty and Upload refused a file the person had just picked.
It clears `inputRef.current.value` too.

## D073 — One gesture, one outcome

The drop overlay said "Drop a script to start something. A Word document. The
video, audio and images come after it." Every kind is welcome on the board —
what differs is where it lands — so to somebody already holding a video that
read as a refusal of the file in their hand. It says what actually happens now:
a script opens a new asset, video, audio and images join one.

**And the same drag had two outcomes.** A script uploaded itself straight into
the queue; anything else opened a dialog. The gesture was identical and the
result depended on what was inside the file, which is not something you can
predict before letting go. One dragged file opens the dialog whatever kind it
is — which is also the only place a name and a note can be given, and the
straight-to-queue path never offered either.

**Scoped to drags, not to the picker.** Both land in the same `onDrop`, and a
change event carries no `dataTransfer` — which is what `isDragEvent` reads. The
picker is the quick path and going straight to the queue is the point of it;
several files at once are a batch, and a dialog can only ask about one.

**The reported symptom was not a bug.** A real dragged-file test proves the
dialog opens with the file in it, and did before this change. What was wrong was
the sentence over the top of it, which is why the page looked like a dead end.

## D074 — Dropping files onto the board is gone

Three attempts, three reports that it still did not work. Removed rather than
fixed again.

**Why it probably failed, unconfirmed.** The invitation overlay was
`fixed inset-0` — the whole viewport, rail and header included — while the only
thing that could accept a drop was the board beneath it. A drop a few pixels
outside that region landed on nothing: react-dropzone never saw it, and
`dragleave` never fired on its root either, so the invitation stayed on screen.
"It stops right here" describes that exactly. This was not proven, because the
feature went instead of the fix.

**The test was worse than useless.** It dispatched `dragenter` and `drop`
straight at the dropzone root, so it walked the one path that worked and never
touched the path a person takes. It passed three times while the feature was
broken in front of the user. A test that drives the thing you built rather than
the thing somebody does is a test that certifies your own assumption.

**What is left is enough.** "New asset" opens the dialog, which is the only
place a title, a note and a script can be chosen anyway; the board menu's
"Upload asset" opens a picker that hands its file to the same dialog; and
directory upload is untouched. Dragging cards between folders is a different
protocol and was never involved.

**`getRootProps` went with it.** With nothing to drop on, react-dropzone is here
for its file input and the `open()` that triggers it. The root had been a
liability of its own: react-dropzone answers `disabled` by putting
`aria-disabled="true"` on it, and on a root wrapping the whole screen that
announced every control inside the project as disabled.

## D075 — A behaviour removed on a guess, and put back

"Upload asset" on the board menu opens a file picker, and for a few minutes its
file went to the New Asset dialog. That was never committed: it was written and
then narrowed, within the same change, to drags only — on the reasoning that the
picker is the quick path and a dialog would slow it down. A dev server
recompiles on save, so the user was working in exactly that window, found the
dialog useful, and lost it when drag-and-drop went.

**The reasoning was wrong on its own terms.** Straight to the queue is only
quick when the file is a script; anything else is refused there, with a toast
and no next step. The dialog is the only place a title, a note and a parent
script can be given, so for every kind but one it was the _shorter_ path, not
the longer one.

**One file goes to the dialog; several stay a batch.** A dialog can only ask
about one of them, and picking a folder's worth of scripts is a different
intent from picking one file.

**What made it invisible.** Narrowing a behaviour a few minutes after writing it
leaves nothing in the history to review — the diff that ships is already the
narrowed one. There is now a test that walks the menu, the picker and the
dialog, so the path has a name in the suite rather than living in the gap
between two edits.

## D076 — Adding the shoot is not a version of anything

A card whose script is approved and which holds nothing else was offering
"Add video, audio, image" — and opening a dialog headed "Upload a new version"
that demanded to know what had changed. Nothing had. There was no previous cut
for anything to have changed from.

**The card menu opens the ordinary upload form.** Same dialog, same fields, with
the script it was started from already chosen in the picker. Not a different
form with the answer hidden: the picker still shows, so a card opened by mistake
can be corrected without closing anything.

**A version form only where there is a version.** `forVideo` is passed now only
when the kind's line already has something on it. That is also what makes
"What changed" required — it is asked when there is a previous version to
compare against, and offered as optional notes when there is not.

**Three places were working this out separately.** The card menu, the dialog and
the project screen each decided whether an upload starts a line or revises one,
and they disagreed — which is how a row saying "Add video" opened a dialog
saying "new version". It lives in `version-lines.ts` now, with its own tests,
and all three read it.

**The first fix was a rename.** Retitling the dialog left every other part of it
still asking version questions. Changing what something is called, when the
complaint is about what it does, moves the inconsistency rather than removing it.

## D077 — One card, one asset

A card used to hold a script, the cut made from it, the voiceover and the
stills, each on its own line of version numbers inside it. Every asset has a
card of its own now, and a card made from a script points back at it through
`scriptVideoId`.

**This removed more than it added.** Per-kind lines were the source of a week of
defects: two versions on one card both numbered v1, a unique index that rejected
the second of them while the error was swallowed, every list that crossed lines
having to spell out the kind before the number, `acceptsKinds` as an array that
each screen had to interpret, and a card menu whose label had to guess which
kind the person meant. All of it is gone. Numbering is max-plus-one on the card.
`acceptsVersion` is a boolean. The version selector shows "v2" again.

**Two acts, not one row that renames itself.** "Upload a new version" revises
this asset. "Make an asset from this" appears only on an approved script and
produces a card of its own. They were one menu item that changed its wording,
which is what let a row saying "Add video" open a dialog saying "new version".

**The board groups by script by default.** That is the shape the work has: the
words, and everything made from them. Grouping by tag, by status or not at all
is still there.

**One consequence nearly shipped.** The board disabled selection, drag-to-move
and the New folder button whenever grouping was on, so making script grouping
the default turned folders off for everybody. The rule's reason only applies to
grouping by tag, where a card carrying two tags is listed under both; by script
or by status each card appears exactly once. Only tag grouping narrows now.

**And one link broke silently.** `resolveScriptSourceFor` looked for the script
on the same card. With the script on a card of its own it found nothing, so
every new asset recorded no source at all — losing the one thing the script rule
exists to guarantee. It follows `scriptVideoId` now.

## D078 — Tests that point at a position, not at a thing

Nearly every E2E failure in this change was a test selecting the wrong card
rather than the product behaving wrongly. They reached for `.first()`, or
filtered on the file name — position and appearance, not identity. Grouping by
script puts the script first, so `.first()` silently became "the script" in a
dozen places, and some of those kept passing while asserting about the wrong
object.

The card carries `data-kind` and `data-video-id` now, and the helpers are
`cardOfKind` and `cardById`. The clearest case: a test filtered on
`hasText: "sample-script"` to find the asset it had just submitted — but every
card is named after the file that created it, so all four matched, and it
asserted `approved` on a script instead of `internal` on the cut.

## D079 — The board: a name is a heading, and folders are not uploaded

**A script group heading is a name, not a label.** Group headings were
`text-xs` muted throughout, which is right for "Hero", "Draft" or "Untagged" —
categories. Grouping by script names a piece of work, so that one is a real
heading. Sized between the page title and a card title, with the count left
muted so the name leads.

**Uploading a folder is gone.** It had been nearly useless since the script
rule: it filtered out everything but `.docx` and reported the rest as skipped,
so picking a real folder of footage created no cards at all. Its test had to
copy `sample-script.docx` into subdirectories and name the copies `wide.docx`
and `close.docx` to have anything to assert — a test of a situation nobody is
in. Removed rather than kept as a shape that looks supported. Creating folders
by hand and dragging cards into them is untouched.

## D080 — Both reviews count down, and both pass the version on

Every stage that waits on somebody now carries a live countdown, and both
deadlines act when they run out.

**Internal review got a deadline of its own** — `INTERNAL_REVIEW_TIMEOUT_HOURS`,
24 hours, beside the client's rule rather than computed in the browser. Reaching
zero does what a reviewer clicking approve does: the version goes to the client,
and the client's clock starts.

**Said plainly, because the consequence compounds.** An unattended version now
reaches _approved_ about 48 hours after submission with nobody having opened it:
24 internal, then 24 more on the client's side. That is what the two rules mean
together, and the comment on the constant says so.

**`internalApprovedBy` stays null.** Nobody decided, so the record does not name
anybody; the decision is stored as `auto_approved` from `system`, distinct from
a person's `approved` and from `admin_override`.

**The claim is the write itself.** The client side claims a request row; the
internal side has none, so `applyStatusChange`'s conditional update — matching
the status _and_ the revision read at the start — is what stops two workers, or
a worker racing a reviewer, from approving twice.

**One rule had to be widened, and only in one direction.** `evaluateTransition`
hard-coded "the system may only `auto_approve`". It now allows either automatic
action — and still refuses both to a person, for the same reason it allows them
to the system: nobody decided, so the record must not name somebody.

**None of it happens without the worker.** `pnpm worker:review-deadlines`, or
`review-deadlines:once` from cron. The web app never auto-approves anything; a
deadline with no worker behind it passes in silence.

## D081 — A script is rendered as the document it is

Scripts were read as plain text: mammoth converted the `.docx` to semantic HTML
at upload, `blocksFromHtml` reduced that to `{type, text}` blocks, and the screen
drew them. Reviewers were reading a flattened version of what somebody wrote.

**The loss was in two places, and only one of them was mammoth's.** Mammoth
already emitted `<strong>`, `<em>`, lists and tables; the extraction threw them
away. Beneath that, mammoth by design produces _semantic_ HTML — no fonts, no
sizes, no alignment, no page breaks — so no amount of using it better would have
given the document's shape.

**The reason for flattening had expired.** Blocks were plain text so a
paragraph would be one text node and a selection offset would be the character
offset. But `offsetWithin` has walked text nodes for a while now — it had to,
because a paragraph stops being one node the moment a comment is highlighted in
it. The constraint that justified the flattening was gone and the flattening
stayed.

**`docx-preview` draws the original file in the browser**, imported on demand so
its zip reader is not in every other page's bundle. Pages, fonts, spacing,
tables and images.

**Highlights are cut into a DOM we do not own.** No React tree to slice a string
into: text nodes are collected, split and wrapped in `mark`. The hard case is a
selection crossing a bold run, which is where this kind of feature starts
pointing at the wrong words; it has a test, in jsdom, along with overlap
clipping and an anchor running past the end of a paragraph.

**Anchors are the same shape, over different blocks.** Paragraph index plus a
character range, now counted over what `docx-preview` renders rather than over
extracted blocks. The indices do not correspond, so the existing script comments
were deleted rather than left pointing at the wrong lines — one comment, on a
development database, with the owner's agreement.

**The extraction stays, as the check it now is.** The blocks are no longer sent
to the browser, but running the document through a parser at upload is what
refuses a file nobody can open at the moment it is uploaded, rather than a
reviewer finding a blank page days later.

## D082 — Choosing a comment travels to the passage

Clicking a highlight selected its comment; the reverse did nothing. On a script
long enough to scroll, a comment named a passage the reader then had to find.

**It scrolls rather than jumps.** A page that arrives somewhere else instantly
leaves the reader working out where they are. `prefers-reduced-motion` turns the
journey off, because for the people who set it the travelling is the problem.

**`block: "nearest"`, so a highlight already on screen does not move.** This is
for finding the passage, not for recentring the page on it.

**Once per choice.** The marking pass also runs while somebody types a comment;
without remembering what it last travelled to, every keystroke dragged the
document out from under them.

## D083 — The marking pass had no way to run late

Comments almost always arrive before the document does: they come with the page,
and `docx-preview` renders after a fetch. The pass that draws them ran once, saw
nothing rendered, returned — and had no reason to run again, so a page opened on
a comment showed no highlights at all.

The reload test covered exactly this and passed anyway, on luck: React
re-rendered for an unrelated reason and the pass happened to run a second time.
A test that passes because something else moved is not covering the thing it
names.

The render now calls the marking pass when it finishes, through a ref, so the
order the two arrive in stops mattering.

## D084 — The review queue says what each row is

A queue mixes kinds, and a card is named after the file that created it — so a
row reading `IMG_7402` did not say whether opening it would give a script or a
cut. The kind tag sits beside the name, the same one the cards carry.

**The queue had no end-to-end coverage at all.** Not this addition — the whole
screen. A test now walks to it from the submit step that was already there, and
it fails when the tag is removed. Still thin, but it exists.

The dashboard lists assets the same way and has the same gap. Left alone: it is
a different screen, and nobody asked for it yet.

## D085 — One role that is not a project role

Creating an account and reading the whole audit log do not happen inside a
project, so no project role can grant them. An administrator of the
_installation_ is a single flag on the account, and there is nothing above it —
the owner tier the demo cast still carried had become a second name for project
admin the moment workspaces went.

**An administrator runs every project.** Otherwise creating an account and then
putting somebody into a project would be two things nobody could do in sequence.
This is deliberately the readmission of "one person sees everything", which
removing workspaces had taken away; it is now a named role rather than a
side effect of tenancy.

**The last one cannot be removed.** There is nobody above an administrator to
put the role back, so an installation with none is one where no account can
ever be created again. Refused at the server; the screen also disables the
button on your own row, because that is the one case where the control looks
available.

**Passwords are written through Better Auth's own hasher**, bypassing sign-up.
Sign-up enforces a minimum length, and that rule is about a person choosing
their own password — not about an administrator handing somebody their first
one. It is why a three-character password is accepted here and nowhere else.

**Administration is on the record.** Creating an account, granting the role and
setting a password are written to the same activity log as everything else, with
no project attached — and the admin audit view is the only reader that sees
them, because every other feed is scoped to projects and skips them.

**`pnpm users:default-passwords`** sets one password across every account and
promotes the oldest if no administrator exists. It refuses to run in production:
handing every account in a live system the same three characters is not a
migration.

**What the tests assert is the account, not the row.** Creating a user is proved
by signing in as them in a second browser context; a name appearing in a list
proves nothing about whether anybody can get in. And the refusal is checked at
the API, because the missing link in the rail is a courtesy rather than a
control.

## D086 — Deleting a user leaves the rest of them behind

Better Auth splits a person across three collections: `user` is who they are,
`account` is each way they can sign in, and `session` is each time they did.
Removing a row from `user` removes none of the others — nothing joins them back,
so what is left is unreachable rather than dangerous, but it accumulates. On the
development database, thirteen people had accumulated thirty-one sign-in rows
and fifty-eight sessions belonging to nobody.

**`pnpm users:prune-orphans` reports; `--apply` deletes.** A script that removes
rows should have to be asked twice, and the count it prints first is the thing
worth reading before agreeing.

**Sessions go with the accounts.** A session pointing at a deleted user is the
same leftover for the same reason, and pruning one without the other leaves the
job half done.

## D087 — Ticking a card bought nothing

Every asset and folder card carried a checkbox, and the section headings carried
a select-all. They were built for actions that do not exist: there is no bulk
edit and no bulk delete, so the only thing a selection could do was move — and
moving is already on each card's own menu.

**The checkboxes are gone, and so is the bar that counted them.** With that bar
went its **Move to…** for several items at once, and the drag that carried a
whole selection. Moving still works both ways it always did, one card at a time:
the card's own menu, and dragging the card onto a folder. The drag chip loses
its “N items” face for the same reason — no drag can carry more than one now.

**`isNarrowed` stays, for a different reason.** It used to switch selection off
in views where one card can appear twice; now it only hides the folder path and
**New folder**, because a filtered or tag-grouped board has no single “here” for
a new folder to go in. `BoardDragPayload` keeps its arrays: the move API takes
lists, and narrowing the wire format to a single id would be churn for a shape
that wants the plural back on the day bulk actions arrive.

## D088 — Delete meant the card, even when it should have meant the upload

A v1 came back rejected, a v2 went up to answer it, and deleting that v2 took
the whole card: v1, the comments on it and the decision that asked for the
change. Delete had only ever had one meaning, because until versions could be
peeled off there was only one thing to delete.

**One route, and the server decides which of the two it is.** `DELETE
/api/videos/:id` removes the newest version when there is an earlier one to
fall back to, and the card itself when there is not. The screen reads the same
rule — the menu says **Delete v3**, and the dialog says what goes — but the
count it reads comes from the server, because a card's own version list holds
only the downloadable ones and a v2 still processing is missing from it. When
the two disagree, the server's answer is the less destructive one, and the
toast reports what actually happened rather than what was offered.

**Only the newest, for the same reason only the newest can be revised.** The
versions below are what later ones were built on and what the feedback
resolutions point at. Pulling one out of the middle would break the trail
rather than shorten it.

**The status underneath is derived, not stored.** Uploading v2 overwrites v1's
status with `superseded`, so putting the card back on v1 needs the status it
had before — and left as `superseded` it would be a current version nothing can
be done with: no new version, no submission, no way forward. A decision record
is immutable and already says what a stage concluded about that exact version,
so the status is read back from the decisions. Recording it a second time on
the version would be another copy to hold in step, and it would be missing from
every row written before the field existed. A version nobody decided on was
never reviewed, which makes it a draft.

**A deleted number is never handed out again.** `allocateVersionNumber` already
said it took “the highest number reached, not how many survive”, but it was
filtering deleted rows out of the very query that answers that. It never showed,
because nothing could delete a numbered version until now. v2 was announced and
reviewed under that name; a different file wearing it later would make every
record of the first one ambiguous. Deleting v2 leaves a gap, and the gap is the
honest shape of what happened.

**Deleting a version cancels the client review it was sitting in.** Left
pending, the request would keep counting down towards auto-approving a file
that is not there.

**The card sends the version it is showing, and a stale one is refused.** An
upload that landed while the page sat open would otherwise be deleted in place
of the version somebody meant. Two deletes at once are settled by the
conditional update, and the loser is told rather than left reporting a removal
it did not make.

## D089 — The script, floating over the thing made from it

A cut is reviewed against the words it came from, and until now reading them
meant leaving the page. Every asset that is not a script carries a **Script**
button, and it opens the document over the player.

**Not a modal, which is the whole design.** An overlay would grey out the
player and a focus trap would stop the scrubbing — and reading the script
_while_ watching the cut is the entire reason to have it on screen. It floats,
it is dragged by its title strip, and everything underneath keeps working. The
E2E asserts exactly that by clicking a control behind it, because “not a modal”
is a claim about what still works, not about how it looks.

**It moves by writing `left`/`top` onto the node, not through state.** The
document is expensive to render and `docx-preview` owns that DOM; putting the
position in React would re-render it on every pointer move and fight the
renderer for the same paragraphs. The position is remembered in module scope, so
moving it aside once holds for the session — it is a property of the window
arrangement, not of any one asset.

**It opens on the left.** Something has to be covered: the right holds the
comment rail and its composer, and covering a control somebody is reaching for
is worse than covering part of a picture they can see around. The first
arrangement opened on the right and sat squarely on the comment box.

**Which script is the one it was made from, not the newest.** Read from the
version's own `scriptAssetId`, recorded at upload and deliberately frozen. A
cut made from the approved v2 must not start showing v5 because somebody
rewrote the words afterwards — the reviewer would be marking it against a
document nobody shot from. The panel's header says which version it is showing
and whether that version is approved, so it never has to be guessed. Anything
uploaded before the link existed falls back to resolving the card's approved
script.

**Read-only, and a client reviewer only sees a script that reached them.** The
panel links to the script's own page rather than carrying a composer: comments
belong to the thing being reviewed. The client visibility check is the same one
the review page already applies to versions — opening a panel onto an internal
draft would disclose it just as surely as showing the document would.

## D090 — A page wider than its box lost its left half

The script panel showed paragraphs beginning mid-word, with no way to reach the
start of the line. `docx-preview` centres the page with `align-items: center`,
and a flex item centred in a box too small for it overflows **both** ways — the
half hanging off the left cannot be scrolled to. Not a rendering glitch:
content, silently gone.

**An auto inline margin on the page is the whole fix.** On a flex item it beats
`align-items`, centres the page while there is room to spare, and resolves to
zero when there is not — leaving the page against the start edge with every line
reachable. Overriding `align-items` as well changed nothing, which a mutation of
that rule proved; it was removed rather than left in looking load-bearing. The
same applies to widening `overflow-y` to `overflow`: CSS already promotes the
other axis to `auto`, so that line is for the reader, not the browser.

**The page is drawn to fit what holds it.** `zoom`, not `transform: scale` — a
transform leaves the layout box at full size, so the panel would keep a
page-height of empty room below a document drawn half that tall. Never enlarged
on its own: a document with room to spare is drawn the size it was written.

**Zoom in and out, stepping from fitted.** The percentage is also the way back:
100% is the page fitted to the panel, and clicking the number returns to it. The
panel opens at 720px rather than 560, because an A4 page in a 560px window
fitted to something too small to read.

## D091 — The script fixture was not a Word document anybody would recognise

`sample-script.docx` carried an empty `<w:sectPr/>` — a section declaring no
paper size at all. Every real `.docx` states one, and without it `docx-preview`
renders a fluid column that resizes with its container instead of a page.

That is why the overflow above was never caught: the fixture **could not**
overflow, and a zoom test written against it measured a page that got _smaller_
as it zoomed in, because the text was reflowing into a box the zoom had
narrowed. The fixture now declares A4 with one-inch margins, and the whole
script suite runs against something shaped like the files people actually
upload.

## D092 — The matrix was a claim about data, not about the running system

`role-definitions.test.ts` asserts the capability table exhaustively, and it
passed the whole time. What nothing asked was whether the routes _enforce_ that
table: a handler that forgets its `assertCan`, or reaches for the wrong
capability, satisfies every unit test in the repo.

**`permission-matrix.spec.ts` drives 26 guarded routes with five real sessions,
one per role.** The assertion is about refusal, not success — a permitted role
may still be turned away by state (409 for the wrong status, 422 for a rule
about the file), and what must never happen is a 403. Refused roles get 403, or
404 where the resource is hidden from them entirely, which is the same answer
said more quietly.

**Mutation proved it bites**: removing `assertCan` from the tags route, handing
`version.upload` to client reviewers, and swapping `folder.manage` for
`project.view` were each caught, naming the exact roles that slipped through.

**The first draft reported two findings that were not there.** A tag colour is a
named enum, not a hex, and the reviewers route has no `PUT` — so both probes were
answered with 400 and 405 _before any guard ran_, and my classifier read
"not 403" as "allowed", for all five roles at once. That is precisely how an
audit reports a clean bill of health it never took. Those statuses now fail the
audit on their own terms instead of being counted as findings about the
application.

**The board is checked against the same matrix**, because a screen that offers a
button the server refuses reads as a broken app, and one that hides an action
somebody is entitled to is a feature they never find.

**Result: the application was already correct.** Twenty-six routes and twenty
board controls agree with the published matrix, and nothing in `src` had to
change. The one thing that did was a test helper: `grantRoles` still upserted a
`workspace_members` row and stamped a `workspaceId`, recreating a collection the
workspace migration dropped on every E2E run.

## D093 — The app reads fields no type checker on this side can see

The mobile app lives in another repository and mirrors these DTOs by hand. Its
type checker proves its own copy is consistent; nothing proves the server still
sends what the copy claims. A field renamed or dropped here type-checks
perfectly on both sides and breaks a screen on somebody's phone.

**`mobile-contract.spec.ts` asserts the real responses carry the keys the app
reads** — the board's list, the viewer's detail, and the script route. It checks
presence and shape rather than values, because what breaks an app is a missing
key, not a different number.

**A mutation proved the gap is real.** Dropping `capabilities.canRate` — a field
nothing on the web reads — left the web build entirely green, and the contract
test caught it. Dropping `rating` was caught by `tsc` first, because the web
does read that one; the two guards cover different halves.

**`GET /api/videos/:id/script`** exists because the app has no server render to
resolve the script during. It answers from `scriptSourceFor`, the same resolver
the web review page uses, so neither client can drift from the other about which
script a cut belongs to. 404 rather than an empty body when there is none.

**`capabilities.canRate`** was added for the same reason `isAdmin` reached the
session: the app decides whether to draw a control before it calls anything, and
learning the answer from a 403 is a poor way to find out.

## D094 — Six features, and the one route nothing called

An audit of what is actually built end to end — rating, tags, members, share
links, asset details, and the project itself — against what the permission
matrix proves is _reachable_. Being enforced correctly is not the same as being
offered anywhere.

**Everything was built except one thing: `PATCH /api/tags/:id` had no caller.**
The route has existed since tags did, with a schema taking both a name and a
colour, and the settings screen only ever offered archive. A tag named wrongly
could only be archived and made again — which takes it off every video it was
on. The tag rows now edit in place.

**Archiving and deleting a project moved into the project's own settings**, next
to where they already were on the projects list. They were only on the list,
which meant the way to put a project away was to leave it first, and the
settings of a thing are where people look for what to do with the thing. The
confirmation is the same component the list uses — its prop narrowed from
`ProjectDto` to `{ name, assetCount }` so both callers can hand it what they
have, rather than a second dialog drifting into understating what it is about
to do.

**Five flows had no test at all**: renaming a tag, archiving one, changing
somebody's roles, and archiving or deleting the project. Deleting a project is
the most destructive act in the application and was the least covered of them.
`project-settings.spec.ts` drives all five through the screens, and mutation
confirms each bites — dropping the colour from the tag PATCH, stubbing out the
delete call, and sending back a fixed role list were each caught.

**The count in the delete confirmation is the project's real total**, from
`assetCountFor`, not the page of videos the screen happens to have loaded.
"Delete 20 assets" in front of a project holding two hundred is a worse lie than
saying nothing.

## D095 — A tag you could only add after the fact

Making an asset and saying what it is were two separate acts: the upload form
had no tags, so a card arrived bare and was filed afterwards through `Edit
details` — a dialog opened to change one thing. The board groups and filters by
tag, so the card also moved under the reader a moment after appearing.

**The upload names its tags**, carried through `createUploadSessionSchema` to
the `createVideo` that the session already performs, so the card exists filed
rather than being filed a moment later. A version does not ask: it joins a card
that is already filed.

**The card's own menu toggles them**, one row per tag with a tick on the ones it
carries. `Edit details` still edits everything at once; this is for the case
that was reaching for that dialog to change a single thing.

**The chips became `TagPicker`.** Two forms asking the same question have to
look the same answering it, and the second was about to be a copy of the first.

**The menu stays open while tags are toggled**, which is what turned up a bug
the test caught: each toggle sends the whole list, and the props behind it only
catch up after the route refreshes — so a second toggle in the same open menu
was computed from the state before the first, and adding one tag then removing
another sent the removal as if the addition had never happened. The card now
holds its own belief while the menu is open and drops it when the menu closes.

## D096 — Filing is everybody's, and the log should say what was filed

Three things about tags, from one report: anybody should be able to add them,
the log only ever said `Updated "IMG_7402"`, and there was no way to make a tag
where you were trying to use one.

**`tag.assign` moved into `BASE_VIEW`, so every role has it — viewer and client
reviewer included.** A tag is how somebody finds their way back to a piece of
work, and the person who needs to find it is not always the person allowed to
rename it. This does mean a viewer is no longer strictly read-only; it touches
no content, and the alternative is a reader who cannot file what they are
reading and so cannot find it again.

**Making a tag rides on `tag.assign` too.** You cannot file under a label that
does not exist yet. Renaming and archiving stay `tag.manage`, because those
reach across every asset the tag is already on.

**The PATCH route picks its capability from what the request actually changes.**
A tags-only change asks for `tag.assign`; it used to ask for
`video.updateMetadata`, which meant tagging quietly required the right to
rename.

**`describeVideoChange` writes what happened**: `Tagged "IMG_7402" Hero`,
`Took Hero off "IMG_7402"`, `Renamed "IMG_7402" to "Hero cut"`. Neither the feed
nor the audit log stores the old values, so a line that does not say what
changed can never be made to say it afterwards — and two identical `Updated`
lines, which is exactly what putting two tags on produced, told a reader
nothing.

**Two bugs the tests caught, both mine.** The card computed each toggle from its
props, which only catch up after the route refreshes — so a second toggle in the
same open menu was worked out from the state before the first. And the "New tag"
chip sat inside the _else_ of "are there any tags", hiding it in the one case
that most needs it: a project with none.

## D097 — The log keeps the sentence and nothing else

Neither the activity feed nor the audit log stores old values, field names or
anything a vague line could be expanded from later. The wording _is_ the record.
Half of it was written as if something else would fill in the rest.

**What was there:** `Changed a member's roles to content_creator` — which member?
`Set a member to suspended` — who? `Removed a member from "Project"` — who?
`Invited someone to "Project"` — the email was right there. `Renamed a tag to
"Hero cut"` — from what, and it said nothing about a recolour. `Set a new
password on that account` — whose? `Cancelled the client review request for v2`
— of what? `Moved "IMG_7402"` — where to?

**Every one of those now names its subject**, in the words the screens use
rather than the keys the database stores: `Changed Chris Creator from Viewer to
Content creator`, `Renamed the tag "Hero" to "Hero cut" and recoloured it
amber`, `Moved "IMG_7402" into "Cutdowns"`.

**`server/activity/wording.ts` holds the phrasing** — `listed`, `namedRoles`,
`describeTagChange` — because a sentence improvised at each call site is how
`content_creator` reaches a reader in one place and `Content creator` in
another.

**Reading the old value is now part of making the change.** `memberRoles` runs
before `updateMemberRoles`; `setMemberStatus` and `removeProjectMember` hand
back the member they touched instead of `void`; `setPassword` reads the account
first. None of that is recoverable afterwards, which is the whole argument for
doing it before.

**Every rewritten line says nothing when nothing changed** — `Left the tag
"Hero" as it was` — rather than claiming an edit that did not happen.

## D098 — Nineteen names, and nobody writing them

`ActivityAction` lists what the application is supposed to record. Nineteen of
its forty-eight names had no writer at all, and the most destructive act in the
product — deleting a project — had no _name_, so it could not be recorded even
in principle. Creating a project, renaming one, archiving one: all silent.

A declared action nothing writes is worse than a missing one. It reads as
coverage: somebody auditing the union ticks it off, and the event goes
unrecorded anyway.

**Now written:** `project.created`, `project.updated`, `project.archived`,
`project.restored`, the new `project.deleted`, `share.created`, `share.revoked`,
`comment.created`, `comment.updated`, `comment.deleted`, `comment.resolved`,
`video.restored`, `version.processing_failed`, `review.admin_override`.

**The deletion line is written before the cascade**, and counts what it is about
to remove. Afterwards there is nothing left to count, and "deleted a project" on
its own is the least useful line in the log. The entry survives because the
cascade takes assets, comments, share links and uploads — deliberately not the
record of what happened.

**A share link is the one act that reaches outside the system**: it works for
whoever holds it, account or not, and it had no line at all. So does revoking
it, which is what closes that door again.

**An admin standing in for the client is now its own action.** The decision
record already distinguished an override; the activity log said the same
sentence for both, in the one place where it matters most that they read
differently.

**Four names were removed rather than given writers**: `project.status_changed`
duplicated the archive/restore pair, `version.ready` said nothing the upload row
did not, `review.internal_approved` was a second name for
`review.sent_to_client`, and `review.request_reissued` described a feature that
does not exist.

**`every-action-is-written.test.ts` fails on the next orphan.** Two mutations
proved the E2E bites — but only after the first pair did not: I mutated the
`action` field while asserting on the summary text, so the row still matched and
both mutations passed. A test that survives the wrong mutation has proved
nothing about the right one.

## D099 — A board opens A→Z

The board opened in "recently updated", which reorders itself while somebody is
reading it: every upload, comment and decision moves a card to the front, so the
one they were reaching for has left the place they saw it. A board is scanned by
name — somebody wants one particular asset and goes looking for it — so that is
the order it opens in.

**One constant, `DEFAULT_ASSET_SORT`, read by the screen and by `listVideos`.**
A screen ordered one way while the API answers another is a bug nobody sees
until the second page arrives out of order.

**Two indexes keyed on `title` came with it.** Every existing `videos` index was
keyed `updatedAt: -1`, so the most-loaded query in the product would otherwise
sort in memory on every visit.

**Known limitation, shipped deliberately: the order is case-sensitive.** Mongo's
default binary collation puts every capital before every lowercase, so
`IMG_7402` and `Zebra` sort before `apple`. Fixing it needs a collated index and
the same collation on the keyset comparison in `cursor.ts` — and the listing
filter uses `$regex` for search, whose interaction with a non-simple collation is
not obvious enough to change untested at the end of a session. It is the first
thing to do to this feature.

## D100 — The test harness was throttling itself

Three specs kept failing late in a full run with "We could not create that
account", which reads as a broken sign-up and was the suite hitting its own
limiter: 158-plus sign-ups inside Better Auth's 300-second window, against a
ceiling of 200, in a run that takes about 300 seconds. It was invisible until
the suite grew past it, and then it moved between runs — the worst shape a
failure can have. The E2E ceiling is now 1000. That limiter exists to slow down a
stranger on the internet; nothing in the suite is a stranger.

**Two lessons about running the suite, both learned the expensive way today.**
A second Playwright run against the same port and the same database — a
subagent's and mine, at the same time — makes both meaningless: `globalSetup`
drops `frame_review_e2e`, so each run deletes the other's fixtures. My own full
run reported 30 failures that were entirely this. And `reuseExistingServer`
means a server left over from an earlier run keeps serving, carrying its old
environment and its accumulated in-memory counters; the raised ceiling did not
take effect until that process was killed.

## D101 — One clock on a card, for whichever stage is running

A card counted down only the client's deadline. Internal review has one too, and
it is the more consequential of the two: reaching zero there does not merely go
late, it approves the version and hands it to the client, whose own deadline can
then approve it outright with nobody having opened it. So the half of the
workflow where running out of time does the most damage was the half a board
said nothing about.

`clientReview` on the card is replaced by `reviewClock`: `stage`, `dueAt`,
`isOverdue`, `msRemaining`, `hasResponded`. One field, computed on the server,
because the screen sees one status per card and cannot work out which stage owns
which timer — the mobile app had already written that reasoning out by hand in
`ReviewStrip`, which is one client deciding for itself what the server knows.
That fallback is gone, and `isPast` with it: the server says whether a deadline
has passed, on the same field as the deadline.

A card at a stage that waits on a person rather than a clock — a draft, changes
requested, an approval — carries `null`. Inventing a deadline for those would be
a number nothing acts on.

**Known, and not changed here:** internal review is a fixed 24 hours whatever
pace was asked for, so an urgent asset can sit a day in internal review before
its 5-hour client clock starts. That is a policy question, not a defect, and
changing it silently would move real deadlines.

## D102 — The pace is on the card from upload, not from submission

Grouping a board by urgent and standard needs every card to have an answer,
including the ones nobody has submitted yet. The pace is already chosen at
upload and stored on the version as `requestedClientReviewType`; it was simply
never sent to a screen. `reviewPriority` sends it, reading the version first and
the live request only as a fallback — a field that existed only while the work
was with the client would empty the urgent group at exactly the moment the
urgency still mattered.

The mark is drawn on the card while the work is in flight and dropped once it is
approved, superseded or archived, where a red badge reads as a problem with the
asset rather than a note about its schedule.

Grouping is client-side, like grouping by tag, status and script before it.
Mobile gets the field and the mark on its cards; it has no group picker to add
it to, and building one was not what was asked for.

## D103 — A countdown may not be rendered by the server's clock

Hydration mismatch, reported from the browser: the deadline tooltip said
`Due 21:34 27 thg 8, 2026` on one side and `Due Aug 27, 2026, 9:34 PM` on the
other. `new Intl.DateTimeFormat(undefined, …)` reads the locale and timezone of
whatever process runs it, and a client component runs in two.

The locale was the half that showed. The other half was quieter and worse:
`useState(() => dueAt - Date.now())` runs during the server render too, so every
countdown on the site was one minute boundary away from tearing its subtree off
at hydration — it just usually landed on the same string.

Three changes. `useNow` returns `null` on the server and a ticking time in the
browser, via `useSyncExternalStore`, which is the shape that says "there is no
server answer to this" — and one interval for the whole board instead of one per
card. `reviewClock.msRemaining` gives the server render and the first hydration
pass a real number to draw from the props. The absolute time is written only
once there is a reader to write it for.

Two tests hold it. `video-status-panel.test.tsx` renders the same card at two
moments eighteen months apart and demands identical bytes — the server pass must
be a pure function of its props, which is exactly what hydration requires.
`no-implicit-locale.test.ts` fails on any `Intl` formatter or `toLocale*String`
built without naming a locale, anywhere under `src`. That found one more, on the
invitation page: a server component quietly showing every reader the server's
idea of when their invitation expires.

## D104 — Urgent shortens both stages, not just the last one

Recorded in D101 as a policy question and answered here: internal review was a
flat 24 hours whatever pace was asked for, so "Urgent · 5h" meant a five-hour
deadline queued behind a twenty-four hour one. An urgent asset could sit a full
day waiting for an internal decision before its urgent clock started. Internal
review now runs on the same two windows as the client stage — 24 and 5 — so a
pace means one thing at both ends of the workflow.

The hours are **snapshotted onto the version** at submit, as
`internalTimeoutHours`, the way a client request has always snapshotted its own:
once a review is counting, changing the policy must not move it. A version
submitted before the field existed carries nothing and is read as the flat 24
hours it was actually running under, so no deadline moves under anybody and no
migration is needed.

`internalDueAtOf` is now the only place the deadline is worked out — the card,
the version DTO, the worker's lag figure and the sweep all call it. It used to
be `submittedAt + constant`, written out in four places, which is fine while the
constant is a constant.

**The sweep needed rethinking.** One cutoff no longer separates due from
not-due, so the query casts as wide as the shortest window and each candidate is
then measured against its own deadline — the shape `findRequestsNeedingReminder`
already used. That query names no project, so `assets.byWorkflow` could never
serve it and it had always been a collection scan; `assets.byInternalDeadline`
is a partial index on `internalSubmittedAt` over the one status it asks about.
`explain` confirms an `IXSCAN` with no sort stage.

Three screens said the wrong thing afterwards and were changed with it: both
pace pickers called it the "Client review deadline" and said it applied when the
version reached the client, and the app's sheet said the same. The hours are per
stage, and the wording now says so.

## D105 — The interface is Vietnamese, and a test says so

Everything a person reads is now Vietnamese: the screens, the toasts, the
`aria-label`s, the activity and audit summaries, the notification titles and
bodies, the Zod messages and every `AppError` the API returns. Comments stay
English — they explain the code to whoever maintains it, and that is a
different audience from the one using the app.

**No i18n layer, deliberately.** Nobody asked for a language switch, and the
team using this reads Vietnamese. A dictionary and a `t()` at every call site
would put an indirection in front of every string in the codebase to serve a
second locale that does not exist. If English is ever wanted back, that is the
job to do then, and it starts from a codebase where every string has already
been found once.

Three things changed shape rather than just wording:

`pluralize` is gone. Its entire job was appending an "s", and Vietnamese does
not inflect for number, so its eight call sites now read `${n} tài sản`. A
helper that cannot be right in the language the app speaks is worse than none.

`formatRelativeTime` and `formatAbsoluteDate` name `"vi"` instead of `"en"`,
and the short units became `g`/`p`/`ng`. The locale stays explicit, so
`no-implicit-locale.test.ts` (D103) still holds.

`PROJECT_ROLE_LABELS` existed twice — once in `lib/constants.ts` for the
screens and once in `server/permissions/role-definitions.ts` for the activity
log — and the two had already drifted in their descriptions. Translating them
separately would have made the drift visible in production, so the server copy
is deleted and `wording.ts` reads the one in `constants.ts`. The server's
`PROJECT_ROLE_DESCRIPTIONS` went with it; nothing imported it.

**`interface-is-vietnamese.test.ts` is the part that lasts.** It fails on any
row of text under `src/components` or `src/app` that carries an English
function word and no Vietnamese diacritic. Written as a two-word rule first, it
still passed with `Download the current version` on a menu — so it is a
one-word rule, and at that setting it found nine messages the manual sweep had
missed, including every folder and project activity summary. What it cannot
catch is a label with no function word at all; that is stated in the file
rather than left for somebody to discover.

**The E2E suite selects on visible text**, so 250 selectors across 26 files
moved with the copy. The map was built from `git diff` rather than by hand —
every English literal that left `src` is a candidate, and anything a spec still
quoted was a selector about to find nothing. Fixture data was deliberately left
alone: `Hero`, `Teaser` and the like are tag names the tests create, and
`approved`, `content_creator`, `script` are values rather than words.

## D106 — What translating the copy did to the E2E suite

D105 said 250 selectors moved with the wording. That was the easy half. Getting
from 5 passing to 95 took six runs, and every round found a shape the previous
sweep had not looked at:

- **selectors by visible name** — `getByRole("button", { name: "Create" })`
- **regex selectors** — `name: /^Actions for/`, and regexes passed in through a
  variable, which never sit on the same line as the call
- **an `aria-label` used as a CSS selector** — `nav[aria-label="Folder path"]`
- **assertions on what the API answered** — `toContain("cannot review a version
you uploaded")`
- **single words matched against a menu's rows** — `toContain("Zoom")`, and
  `not.toContain("Quality")`, which passes for the wrong reason once the label
  moves
- **a `data-` attribute built out of copy** — `[data-label="Internal review"]`

Two of them were not about naming at all.

**An accessible name matches on a substring.** `getByRole("heading", { name:
"Tải lên" })` also matches "Đang tải lên 1 tệp", so the helper that waits for an
upload to finish returned the moment one started, and every assertion after it
read a board that had not caught up. English hid this — "Uploads" is not inside
"Uploading 1 file" — and Vietnamese shares stems constantly. The wait is now
`exact`. A sweep for loose selectors with a longer match in the app found four
more; the rest are scoped to a dialog or a menu, and an ambiguous one there
fails immediately with "resolved to N elements" rather than hanging.

**Some assertions depended on English word order.** `getByText(/left$/)` matched
"4h 12m left"; the Vietnamese is "còn 4g 12p" and leads with the word. And
`getByText("automatically approved")` matched a contiguous phrase that becomes
"tự động **được** duyệt" — a word lands in the middle of it. Neither can be
found by comparing strings; only a run finds them.

The one thing that made this tractable was building the check from `git diff`
rather than by hand, and then, when `name: "Create"` still slipped through
because `CreateUserDialog` contains it, rebuilding the haystack out of _what the
app can render_ — string literals and JSX text — rather than out of every
character in the source.

## D107 — A worker page that reports the rules, not just the pulse

A review sat seven hours past an urgent deadline with nothing happening. The
worker was running. Its heartbeat said `ok` every forty-five seconds. It was
also holding the code it had loaded before internal review became pace-
dependent (D104), so it was sweeping for a flat twenty-four hours while the
screen, on the new rule, called the same version overdue.

Nothing about liveness could have shown that, and a monitor that only answered
"is it running" would have been green throughout. So every heartbeat now
carries the **rules the process actually loaded**, read from the policy rather
than written out again, and the admin page compares them with the rules this
server is running. A worker that needs restarting says so itself, and names
which rule it disagrees about.

Three smaller things came with it:

**The transcode worker had no heartbeat at all**, so nothing could tell whether
it was alive. A dead one leaves uploads on "đang xử lý" forever, which is a
worse silence than a late deadline. It writes one on every pass now, including
the empty ones — a worker with nothing to do and a worker that died look
identical otherwise.

**Late is measured against each worker's own interval**, four missed turns. The
transcode loop wakes four times as often as the deadline one; a single
threshold would either call the slow one late or let the fast one be dead for
minutes. The first version of that test asked `lateAfterMs` where its own
boundary was and checked it agreed — it passed against a hard-coded five
minutes, so it is written in real numbers now.

**The list is of the workers this installation has**, not of what has written a
heartbeat. A table built from what reported can never show the one that never
started, which is the state most worth seeing.

`clearTestDatabase` was a hand-kept list of collections and had fallen two
behind — `ratings` and `worker_heartbeats` survived every reset, so one suite's
rows were another's starting state. It reads the name map now.

## D108 — Pausing a worker is a flag it reads, not a signal to a process

The question behind the monitor page was whether an administrator can freely
stop and start a worker. The obvious reading — a button that kills the process
and spawns a new one — is the one thing that screen must not do.

The web server does not own those processes. They are started outside it, by
`scripts/dev.ts` or by hand, possibly on another machine; an HTTP handler that
tried to signal one would be guessing at a pid it has no claim on, and would be
wrong the first time somebody ran the worker somewhere else. Worse, a route
that spawns processes on request is a way in — the kind of thing that is only
ever admin-only until it isn't.

What an administrator actually wants is rarely "end that process". It is _stop
it acting_: while a rule is being changed, while a migration runs, while
somebody works out why it approved something it should not have. That is a
smaller thing and it can be done honestly.

So pausing writes a flag, and each worker reads it at the top of every pass,
**before it claims anything**. It keeps running, keeps reporting, and does
nothing. Read fresh each pass rather than cached: a switch that needed a
restart to take effect would be no better than restarting it in the first
place.

Two details the tests pin down:

**An unreadable switch means "not paused".** If the database cannot be reached,
the worker works. The alternative is a worker that quietly stops whenever the
control collection hiccups, which is the exact failure this whole area exists
to prevent — silence that looks like health.

**The page says pausing does not fix stale code.** A paused worker resumed is
the same process with the same rules it booted with. Without that sentence the
button becomes a trap for D107's problem: the one case where somebody reaches
for it hardest is the one case it cannot help.

Two of the tests written for this were tautologies and only the mutation pass
found them. `lateAfterMs` is covered in D107; the other asked whether resuming
clears `pausedBy` by reading the sanitised DTO, which reports a running worker
identically either way — it could not have failed. It asserts on the stored
document now.

The panel calls `router.refresh()` after the switch, because the audit tab
beside it is server-rendered: pausing the deadline worker writes a line saying
so, and a log that was a snapshot from whenever the page opened is the wrong
thing on a screen whose entire subject is what is true right now. That one was
found by an E2E test failing on the audit assertion — and the fix belonged in
the page, not the test.

## D109 — The language test could not see inside a template literal

Eleven strings were still in English after the sweep D105 describes, and the
three rules it added were each blind to them for the same reason: every one of
those rules reads a double-quoted string or a run of text between two tags.
A template literal is neither.

They were not marginal. A client waiting on a review got a notification titled
"Review closing soon"; the activity log said "Client approved v3"; naming a tag
that already existed answered in English. The strings most likely to be written
as templates are exactly the ones with a name or a number in them, which is to
say the ones a person is most likely to read.

The fourth rule strips the `${…}` holes and asks whether what is left reads as
prose: two or more words, one of them six letters or longer — the same length
argument D105 makes about Vietnamese syllables. A path, a dedupe key or a mongo
field is one run of characters with no space in it and never qualifies, which
is what keeps `/videos/?version=` and `reminder:` out of it.

Style values had to be named as an exception. `translate(${x}px, ${y}px)` is
two words with a nine-letter one among them and is not a sentence; a CSS
function or unit is what tells it apart from copy.

It runs over every root, not just the two with JSX in them, because more than
half of what it found was on the server — refusals, notification bodies, and
log summaries that reach a reader through the API rather than through a
component.

## D110 — Fifteen more clocks the server had no business reading

D103 fixed the countdown and left every other relative time alone. They were
all the same shape — `formatRelativeTime(x)` with the `now` parameter defaulted
to `new Date()` — so each one silently read the clock of whichever process ran
it. In a client component that is two processes, and the reported mismatch was
an asset card whose HTML said "16g trước" and whose first frame said "4g
trước": twelve hours apart, because the HTML was that much older than the
browser reading it.

The formatter itself was never wrong. `formatRelativeTime` is a pure function
of `(date, now)`; the defaulted argument was the whole bug, and a default is
the kind of convenience that hides exactly this.

So there is one `RelativeTime` component. It holds `useNow`, renders a dash on
the server pass and on the first client pass — which is what makes the two
identical — and the real distance after that. The absolute date goes in its
title for the same reason D103 gives: a timezone only means something once
there is a reader in one.

Two things enforce it, and they are different in kind. The `now` parameter is
required now, so the accidental version is a type error. A rule in
`no-implicit-locale.test.ts` keeps the call itself inside the two files that
own a clock, so the deliberate version — a component passing `new Date()`
itself — is a failing test.

The component's own tests are in two halves, because the first half alone is
satisfied by a component that renders a dash for ever: the server pass must be
identical twelve hours apart, and the browser pass must actually say "12g
trước".

Still outstanding, and worth naming: `formatAbsoluteDate` has the same problem
one layer down. It names its locale but not its timezone, so a server component
formatting a date shows every reader the server's zone. It matches today only
because this machine runs both halves. That is a separate decision about what
an absolute time should say before the browser has spoken, and it has not been
made.

## D111 — The app is written in Vietnam time, and says so

D110 left this open and it is now settled: every date this app renders is in
`Asia/Ho_Chi_Minh`, whoever is reading and wherever the server is.

The alternative was to defer to the reader's own zone, which is what `Intl`
does when nobody names one. It sounds more considerate and is wrong here for
two reasons. The deadlines this app enforces are agreed in Vietnam time — a
review due "cuối ngày thứ sáu" is a Vietnamese Friday, not the reader's — so a
date shown in another zone is not a translation but a different fact. And an
unnamed zone is not the reader's zone anyway: it is whichever process ran the
formatter, which for a client component is the server for the HTML and the
browser for the hydration.

One constant, `TIME_ZONE`, in the one place that formats an absolute date. The
guard sits beside the locale rule it belongs with: an `Intl.DateTimeFormat`
built without a `timeZone` in its options fails the test, and only as far as
those options close — a `timeZone` further down the file belongs to some other
call.

The test moves the process to UTC and then to Los Angeles and demands the same
answer. The instant it uses is 17:34 UTC, which is half past midnight the
following day in Hanoi: the day and the time both have to move for it to pass,
so a formatter left on the server's zone cannot slip through by agreeing about
one of them. Without the pin it reads "17:34 27 thg 8" on a UTC server and
"10:34" on an American one.

This does not touch what is stored. Every instant in the database is UTC and
stays that way; the zone is a fact about how it is written down.

## D112 — A second name for the same installation

`mbcap.plusstudio.vn` needed to reach an app that derives everything it trusts
from the two URLs it is configured with. Both places that check an origin —
the auth endpoints and Next's dev asset check — refuse a name they were never
told about, and neither had anywhere to be told.

The tempting fix is one line with the hostname in it. That puts one
deployment's name in every deployment's source, and the next one needs a second
line. So it is configuration: `EXTRA_TRUSTED_ORIGINS`, comma separated, read by
both.

A bare hostname is taken as https, because that is the only way a second public
name is served and the scheme is exactly what somebody leaves out. The parsing
is shared rather than written twice: the two readers run at different moments —
`env.ts` when the app boots, `next.config.ts` before the app exists — and two
copies would be two chances for a name to be trusted by one and refused by the
other, which presents as an intermittent login failure.

`trustedOriginsFor` moved out of `auth.ts` on the way. It decides who may talk
to the endpoint that hands out sessions, and that is worth being able to read
and test without standing up an auth instance to ask. The tests pin both
failure directions: too short locks a real deployment out of its own login
page, too long is a cross-origin hole in the one endpoint where it matters most
— so production still trusts nothing that was not named, loopback included.

## D113 — A→Z means the Vietnamese alphabet

The limitation D099 shipped knowingly, now closed. Mongo compares strings by
byte value unless told otherwise, and bytes are not an alphabet: every capital
sorts before every lowercase, so `IMG_7402` and `Zebra` came before `apple`,
and every Vietnamese letter sorts after the whole of ASCII, so `Ánh` landed
past `Zebra` at the end of a board somebody was scanning alphabetically. The
second half was the worse one and D099 did not mention it.

`{ locale: "vi", strength: 2 }`, named once as `NAME_COLLATION`. **`vi` rather
than `en`**, because Vietnamese has letters English does not: `đ` follows `d`
as a letter of its own, not as a decorated `d`, and so do `ă`, `â`, `ê`, `ô`,
`ơ` and `ư`. An English collation sorts them as variants of their base letter,
which is a different alphabet from the one on the screen. **Strength 2**
compares base letters and diacritics but not case, which is what A→Z means to
somebody scanning a list.

**Applied only to sorts by name.** A collation changes every string comparison
in a query, equality matches on status fields included, so an index built
without it stops serving them — asking for it on a query sorted by date would
trade a date index for a collection scan. The sort option carries a `byName`
flag rather than the query working it out, because what it decides is which
indexes can answer.

**D099's two worries both turned out to be unfounded, and testing them took ten
minutes.** `$regex` works under a non-simple collation — the search filter was
the reason this was deferred. And the keyset cursor needed nothing: the
collation covers the whole query, so the `>` that finds the next page is made
in the same alphabet as the sort.

What the collation does change is that two names can now be _equal_ — `apple`
and `Apple` — which makes the cursor's `_id` tie-break load-bearing on this
board for the first time. Without it, `> "apple"` excludes `Apple` and a row
falls between two pages, each of which is in order on its own. There is a test
that pages one at a time across exactly that pair.

**Two things came out of writing it.** The in-memory sort in
`reviewer-assignment` used `localeCompare` with no locale, which is the same
failure as an unnamed timezone one layer along — not the reader's locale, the
server's. It goes through `compareNames` now, the `Intl` spelling of the same
alphabet, and the implicit-locale rule has grown a clause for it.

And the two indexes D099 added to stop the board sorting in memory **were not
stopping it**. `sortSpec` always appends `_id` so the ordering is total, and an
index keyed only as far as `title` is chosen for the scan and then sorted on
top of. Both now end in `_id`, and the four shapes the board asks for — first
page, next page, Z→A, one folder — plan as an index scan with no sort stage.

The same was true of every other listing index in that file; D114 finishes it.

`createIndex` refuses rather than migrates when a definition changes, and that
refusal is worst here: an index with the wrong collation still exists, so
nothing looks broken while the query it was built for quietly stops using it.
So a conflict is now a drop and a rebuild, and the two indexes that were
replaced are retired by name.

## D114 — Every listing index answers the sort it was built for

The sweep D113 deferred. Each listing index stopped one key short of the sort
it existed for: `sortSpec` appends `_id` so that rows sharing a sort value
still come back in one order, so the sort is `{ updatedAt, _id }` and an index
keyed as far as `updatedAt` cannot supply it. Mongo picked those indexes,
scanned them, and sorted the result in memory anyway.

That is the part worth naming. A missing index shows up as a slow page. An
index one key short shows up as nothing at all — it is chosen, it appears in
the plan, and it is not helping. Only `explain` says so, which is why the
finding is now a test rather than a paragraph: fourteen listing shapes, each
asserted to plan as a scan of the intended index with no `SORT` stage. It runs
against empty collections on purpose, because what is being asserted is the
plan, and the planner reads the query and the indexes rather than the rows.

The `_id` runs the same direction as the key in front of it, so one index
serves both directions by being read backwards — the board's "oldest first" is
the same index as "newest first".

**Four indexes were removed rather than fixed.** Three were keyed on
`workspaceId`, a field the `drop-workspaces` migration removes and nothing has
queried since; the fourth was keyed on who acted, which no screen filters by.
A dead index is not inert — it is written on every update and offered to the
planner on every read. A test now fails if one keyed on `workspaceId` comes
back.

**The project list gets no index, and that was measured rather than assumed.**
Its filter is an explicit `_id: { $in: … }` of what the viewer may open, which
is selective enough that the planner takes `_id_` and sorts on top of it
whatever else is available — candidates keyed on status, `updatedAt` and name
were each offered and each ignored. The sort is over the projects one person
can see. What was there was keyed on `workspaceId` and had never answered that
query at all.

**The project list was also still sorting by byte value.** D113 collated the
asset board and the folder tree and missed this one, which has `name-asc` and
`name-desc` of its own — so `Ánh sáng` sat at the bottom of one screen and
among the As on the other. The `byName` flag moved onto `CursorField`, where
both services read it from.

Found while reading for this: `listActivity` loses its cursor to the
client-visibility rule. D115 has it — and it turned out not to be alone.

## D115 — Two `$or`s in one filter, and the one that lost was the cursor

`listActivity` built its filter by spreading `cursorFilter(...)` — which returns
an `$or` — and then assigned `filter.$or` again for the client-visibility rule.
The second assignment replaced the first. Any viewer with a client-only project
lost the keyset entirely, so "load more" returned the first page, and then the
first page again.

Reading for it turned up a second one on a busier screen: `listVideos` does the
same thing with its search, which is an `$or` across the title and the
description. A board that has been searched could not be paged past its first
page either.

**What makes this shape dangerous is that it looks right.** A filter missing its
keyset still returns a page, still in perfect order, still respecting every
other condition. Nothing errors and nothing is out of place. The only way to see
it is to page all the way through and ask whether you saw each row once — which
is what both new tests do, bounded, because the bug does not terminate.

`allOf` sits next to `cursorFilter` in the same file, because that is where the
hazard comes from: it is the function whose return value gets overwritten. It
drops empty conditions and returns a single one unwrapped, so a first page with
no search is still a plain filter rather than an `$and` of one thing.

A rule in `cursor.test.ts` fails on an assignment to `.$or` or `.$and` in any
file that uses a cursor. Both offenders would have been caught by it on the day
they were written.

**One of the tests here was written weak and then rewritten.** The check that a
client reviewer still cannot see internal events recorded one and asserted it
was absent — but the feed is newest first, so a freshly written row lands on the
first page, and the first page is the one page a broken combination still
filters correctly. It survived the mutation that drops the visibility rule
entirely. Dated back so the second page has to reach it, it fails as it should.
The test was asking its question on the only page that could not answer it.

## D116 — One row of preferences per person, and an index that says so

The last `workspaceId` left in the index file, and the only one that was not
simply dead weight: `notification_preferences` was unique on
`{ userId, workspaceId }`, so what it enforced was one row per person _per
workspace_ — in a product that has no workspaces, over a document type that no
longer declares the field.

It was not wrong, and that is the uncomfortable part. Every row it guards has
`workspaceId` missing, and missing compares equal to missing, so the constraint
happens to mean "one row per person" today. An accident is a poor thing to
leave holding the only rule that keeps a person's notification settings from
splitting in two.

Keyed on the person alone it says what the code already assumes.
`getMutedProjectIds` reads one row by `userId`; `setMutedProjectIds` upserts
one. Neither can see a second row — it would just mean the muting somebody set
applies on some page loads and not others.

**The duplicates are merged, not resolved by picking one.** `drop-workspaces`
unset the field but left the rows it had allowed, so somebody with preferences
in two workspaces can still have two. A muted project is a choice a person
made, and the union of the two lists keeps all of them; choosing a survivor
would quietly un-mute whatever was only on the loser.

The merge runs before the index is created, because the index cannot be built
over duplicates — and a `createIndex` that throws leaves the old constraint in
place, so nothing looks wrong and nothing has changed.

Its tests have to take the unique index off before they can set up the state
the migration exists for, which is the clearest statement of what the index is
worth: with it in place, the rows it repairs cannot be written.

Also checked this sitting, at the request of the parallel session: the
`"video.create"` in `activity-service.int.test.ts` was real for a few minutes
and is fixed — the union member is `"video.created"` and typecheck is clean. It
was not pre-existing; that file was written earlier the same day.

## D117 — What a deployment has to run, written down where it runs

Deploying on Ubuntu under PM2 turned up three things the repository assumed
somebody knew.

**Nothing creates the indexes.** `createIndexes` is called by the seeds and by
the test helper, and by nothing else — there is no `instrumentation.ts` and no
startup hook. A deployment that skips `pnpm db:indexes` comes up perfectly and
has no unique constraints at all: two tags with the same name, two folders
beside each other, two ratings from one person. The collated indexes are absent
too, so A–Z quietly reverts to byte order. `docker-compose.yml` now runs it as
a one-shot the app and both workers wait on — a step in an entrypoint would run
once per replica, and a failure would be swallowed by a container that carries
on starting.

**There are two workers and compose defined one.** The transcode worker was
missing entirely. It is a separate service rather than a second process beside
the deadline worker because it is a different kind of work — ffmpeg for minutes
at a time against a loop that wakes, reads and sleeps — and neither should be
able to starve or crash the other. It also needs a writable media volume, where
the deadline worker is mounted read-only, and it needs ffmpeg, which the
`worker` stage does not install. Hence a `transcoder` stage: the deadline image
would otherwise carry a hundred megabytes it never calls, and one shared image
would let a transcoder be built from a stage that cannot transcode — a failure
that arrives at the first job rather than at build time.

**`ALLOWED_VIDEO_MIME` is not a name the app reads.** The variable is
`ALLOWED_UPLOAD_MIME`, so the restriction that line looked like it was applying
had never been applied. Left commented out rather than corrected in place: the
app has grown past video since that line was written, and switching it on now
would refuse the audio and images it also handles.

`ecosystem.config.cjs` says the same three processes for a PM2 deployment, and
says in its own comments why all three restart together. A worker holds the
code it loaded at boot — the lesson of D107 — so restarting only the web
process leaves the screen and the sweep disagreeing about a rule, with a
heartbeat reading "ok" throughout.

Two things a deployment still has to do by hand, and they are worth naming
because neither is discoverable from inside the app. Nginx needs
`client_max_body_size` above `UPLOAD_CHUNK_BYTES`, or every upload fails on its
first chunk with an error that comes from nginx and never reaches the app's
logs. And the first administrator has to be set in the database:
`set-default-passwords` is the only code that writes `isAdmin`, and it refuses
to run under `NODE_ENV=production` — correctly, since handing every account the
same password is not a migration.

Verified as far as this machine allowed: `docker compose config` parses and
interpolates the whole file, and the PM2 config resolves to the three intended
commands. The `transcoder` stage has not been built — the Docker daemon was not
running, and an earlier "exit 0" from the build was the exit code of the `tail`
it was piped into rather than of the build.

## D118 — The process manager config that silently ran nothing

`ecosystem.config.cjs` shipped with both workers disabled, and it took a
production deployment to notice. They were never started successfully once.

Two mistakes, each enough on its own, and neither wrote a single line to a log.

**`instances: 1` puts PM2 into cluster mode.** It reads as "run one copy",
which is what it does — by going through Node's `cluster` module, which forks
JavaScript. `node_modules/.bin/tsx` is a `/bin/sh` shim, so it died instantly.

**Fork mode alone does not fix it.** PM2 still `require()`s the script into a
Node wrapper, and Node reads the shim's first shell comment as a syntax error.
`interpreter: "none"` is what makes PM2 execute the file the way a shell would.

`frame-web` survived both, which is why the mistake was invisible: Next's
binary happens to start `#!/usr/bin/env node`, so cluster mode could fork it
and `require()` could load it. One of three processes being a real Node file
made the other two look like a different problem.

**The admin worker page was right and I doubted it.** It reported "chưa từng
chạy" — never seen — which is exactly the state it exists to show, and the
state a table built from heartbeats could never show. I read it as a missing
`tsx`, then as a missing dependency, and only found the real cause by reading
the process manager's own error log. The screen had been correct from the
first minute.

Also learned on that server, and worth writing down because it is invisible
from inside the app: **every write needing a secondary's acknowledgement cost
exactly 2000ms**, one heartbeat interval, on a healthy three-member set with no
lag. `w: 1` cost 2ms. Creating a project does three writes, so it took six
seconds while every other layer measured clean — the app, nginx, TLS, the
network, and the connection string were each ruled out before the write concern
was. `DEPLOY.md` carries the symptom now.

## D119 — An upload no browser plays is a wait, not a refusal

`compatibility.ts` opened with "nothing is transcoded on the way in, so an
incompatible file is stored but marked `error`". That was true when it was
written and stopped being true the day the transcode worker arrived — and
nobody went back. So every iPhone clip, which is HEVC by default, was refused
with instructions to re-export it, while a process one collection away could
have made it playable in about a minute. The two halves were built at
different times and never introduced.

**Three answers where there were two.** A codec is playable, transcodable, or
refused. Transcodable is the new middle: ffmpeg reads it, browsers do not, and
the copies the worker makes are what gets played. HEVC was the list's only
member at first; D120 adds `prores` and `mpeg4`, and explains why only one of
the two can actually arrive.

**The original is kept and never streamed.** `originalPlayable` is stored on
the version, and every rule downstream keys off it rather than off the codec
name — the stream routes, the plan, the player, the quality menu — so the codec
list can grow without any of them learning a new word. Absent on old rows,
which were all refused unless playable, so absent reads as playable.

**The rendition plan inverts.** "Strictly smaller than the source" is right
when the source plays: a copy at its own height is a wasteful re-encode. When
it does not play, that same copy is the only playable frame there will be, so
the ladder may reach the source height and a source below the whole ladder
gets one copy at its own size. A 360p phone clip still has to play somewhere.

**The player waits instead of failing.** With no playable source it mounts no
video element at all — a `<video>` handed HEVC fails silently, and silent looks
broken — and shows a stage that says what is happening, says something
different when it has stopped happening, and swaps itself for the copy through
the same rendition watch that already existed. "Gốc" is never on the menu for
such a master. The card says "đang dựng bản phát được", which is not "không
phát được", and the board keeps polling until it is.

**The dialog stopped refusing first.** The client-side probe had its own
verdict, `refused`, that greyed out the upload button — the server-side change
alone would have fixed nothing for a file that never left the browser. It
gained `transcode`, styled as information rather than as a warning, because a
conversion is not a caveat to weigh.

**A defect the first real test found in ten milliseconds.** The worker planned
`[360]` correctly and the encode still produced nothing: `generateRenditions`
re-derived its own plan from the height, without the flag, and returned before
running ffmpeg. The plan was decided in two places and only one had been
taught. It is decided in one now — the worker passes the plans it holds — which
is the right fix rather than teaching the second place too.

**A slip in the tooling, recorded because it will recur.** The helper that
appends a test before a file's closing brace assumes one top-level `describe`;
`video-status-panel.test.tsx` has two, and the block landed nested inside the
wrong one. The typecheck caught it; nothing else would have.

Existing refused uploads are rescued by `pnpm backfill:transcodable`. The work
is `readyTranscodableUploads` in `src/server/migrations`, a function over a
`Db` in the shape `merge-notification-preferences` set, so the thing that
touches real footage runs against the test database first — flipping only the
rows still carrying the refusal, making the poster the error path skipped,
leaving a row with no file behind it refused, and finding nothing on a second
run. The script is the environment, the `--limit` flag, and the summary.

The audio rule is unchanged for a playable picture: H.264 with PCM is still
refused, because the original is what plays for those. For a transcodable one
the audio track is not asked about at all — the copy carries AAC whatever the
source had. That asymmetry is deliberate and is the next thing to revisit if
the transcodable list grows.

## D120 — Two more codecs, and the container that stops one of them

`mpeg4` and `prores` join the transcodable list. They are not the same case,
and saying so is the point of this entry.

**MPEG-4 Part 2 works today.** It is what an older phone or camera wrote into
an `.mp4`, the upload gate accepts `.mp4`, ffprobe reports it as `mpeg4`, and
the worker encodes it exactly as it does HEVC. It is proven at the same three
layers: the compatibility verdict, an upload through the real pipeline, and a
real encode of a 180p fixture to a 180p copy.

**ProRes is in the list and cannot arrive.** Nobody exports ProRes into an
`.mp4`; it comes in `.mov`, and the upload gate accepts two video containers,
`.mp4` and `.webm`. So the codec is recognised everywhere it can be — the
client probe now knows every ProRes profile's sample-entry type, not just two,
and the verdict is `transcode` — and no file will reach either until `.mov` is
accepted. That is deliberately not done here. Accepting `.mov` is a container
change across the format table, the magic-byte check, the storage extension
list and the picker, and it carries a decision the codec list does not: an
iPhone also writes H.264 into `.mov`, browsers disagree about playing it, and a
`.mov` should therefore probably be transcoded whatever it contains. That
question deserves its own entry.

The ProRes fixture is not committed. A two-second Proxy-profile file is nearly
three megabytes against eighty kilobytes for every other fixture, and the probe
test already sets the precedent of asking ffmpeg for a file at test time.

## D121 — QuickTime is accepted, and always transcoded

`.mov` joins the upload table, and it is the first container with a rule of
its own: whatever it holds, it is kept as uploaded, never streamed, and the
worker's MP4 is what plays. D120 deferred this because the rule needed
deciding; this is the decision.

**Why the container and not the codec.** An iPhone writes H.264 into `.mov` —
the one codec every browser plays, in the one container they disagree about.
Chrome plays some QuickTime files and not others depending on how the atoms
are laid out; Firefox refuses the container outright. A file that plays on the
uploader's Mac and not on the client's laptop is exactly the failure a review
tool exists to prevent, and no codec check can see it, because the codec is
fine.

**Why the extension carries it.** ffprobe reports a `.mov` and an `.mp4` with
the same format string, so the container has to come from the extension the
upload settled on. `checkCompatibility` gained an `options.container`, applied
after the codec verdict: a decodable codec in a `.mov` becomes transcodable
and not playable; an undecodable one stays refused. The dialog's probe mirrors
the rule so the person hears about the wait before uploading, not from the
card afterwards.

**What the table change did on its own.** Storage extensions, the picker's
`accept`, and the magic-byte cross-check all derive from `MEDIA_FORMATS`, and
`file-type` already names a `.mov` as `video/quicktime`. Adding one row was
most of the plumbing; the rule was the work.

Proven at the layers the rule crosses: the verdict, a `.mov` holding H.264
through the real upload pipeline, a real encode from a `.mov` master, the
dialog notice, and an E2E from the picker to a playing 360p copy with no
"Gốc" on offer. ProRes, which D120 left unreachable, now arrives.

## D122 — The gear menu sizes to its longest label, and a test measures the clip

The player's gear menu had a fixed width of 224px, and its content clips
overflow for the sake of the open/close animation, so "Đặt khung này làm ảnh
đại diện" lost its last letters at the edge. Nothing noticed, because the E2E
read the rows with `innerText`, which returns the whole string whether or not
all of it is painted.

**Two changes, not one.** The label is now "Đặt khung làm ảnh đại diện", the
wording that was asked for; the menu belongs to the player, so "this" frame is
the only frame there is and the word said nothing. And the width became a
minimum: the menu stays 224px until a label needs more, then grows instead of
cutting.

**Measured, not estimated.** The "one gear" E2E now asserts that no row has
`scrollWidth` above its `clientWidth`. On the state that was reported — old
label, fixed width — it fails and names that label. With the new label at the
fixed width it passes on Chromium under Windows, so on that machine the
shorter text alone would have done; the minimum width is insurance against the
font on someone else's machine, and against the next label someone writes,
and the assertion is what keeps that honest.

## D123 — Every screen is measured at three widths, and what the measuring found

**Why a spec and not a look.** The app was built desktop-first: a 56px rail,
forty-odd responsive classes across twenty files, and no way of knowing what a
phone saw short of holding one. `e2e/responsive.spec.ts` now walks every
screen — sign-in, sign-up, an invitation, a share link, the dashboard, the
project list, a project and each of its tabs, the review screen, admin — at
375, 768 and 1280px, and measures three things a screenshot cannot say in
words: whether the page scrolls sideways, which elements end outside the
viewport with no scrollable ancestor to excuse them, and which text an
`overflow: hidden` cuts without an ellipsis being asked for. Every assertion is
soft, so one run reports the whole app. With `RESPONSIVE_SHOTS` set it also
leaves a full-page screenshot per screen and width, for eyes: a layout can fit
the numbers and still be wrong.

**What the measuring itself got wrong first.** Three blind spots, each found
by putting the numbers next to the pictures. A vertical scroller excused
everything inside it, because CSS turns `overflow-y: auto` into
`overflow-x: auto` as well — the very mechanism by which one row that is too
wide lets a whole page wiggle sideways — so the check now reads the class
list (every layout here is Tailwind) and only a declared `overflow-x-auto` or
`overflow-auto` excuses its children, while a vertical scroller that scrolls
sideways is reported by how many pixels. Visually hidden text is one pixel
square and clipped on purpose. A drag ghost parked at −9999px is fixed and
entirely out of view, so it and everything under it are skipped.

**What it found at 375px, and the fixes.**

- The dashboard's list cards were wider than their grid column and made the
  main area scroll 42px sideways, pushing every badge off the right edge. Grid
  items default to `min-width: auto`; `min-w-0` on the card lets the
  `truncate` inside it do its job.
- The project's five tabs ran off the end of the strip; the last three could
  not be reached at all. The strip now scrolls sideways under a thumb, with no
  scrollbar. Two details: the active tab's underline is drawn a few pixels
  below its trigger and would be clipped by the scroll box, so the wrapper
  keeps that much bottom padding and takes it back with a negative margin; and
  a link that opens `?tab=settings` scrolls its tab into view, or the reader
  would see a strip with nothing lit.
- The review screen's header cut off "Kịch bản", "Thay đổi & quyết định" and
  "Chia sẻ". The header wraps: the breadcrumb takes what is left of the first
  row and the actions drop to a second row as one unit. Below `sm` their
  labels give way to icons — a phone's second row is not wide enough for four
  words per button either — with the words kept for screen readers, which is
  also why the E2E that finds those buttons by name did not change. The
  breadcrumb has a floor of 128px, so a tablet, where everything fit on one
  row only by squeezing the title to "sa…", gets two rows and a readable
  title instead. Not more: at 160px a 375px phone pushed the version pill
  onto a row of its own.
- The settings tab's new-tag form squeezed the name field to forty pixels. It
  wraps now, name first.

**Left as they are.** The 56px rail on a phone: a bottom bar would be a
different design, and at 36px per icon it works. Two English strings the
language guard never saw — "waiting on you" and "1 of 2" — were fixed on the
way, because the rows they live in were being rewritten; why the guard missed
them is a separate question.

## D124 — The language guard reads text nodes with holes in them, and "of" joins its list

**What slipped.** Two English strings reached the screen through one gap:
`{count} waiting on you` on the project header and `{position} of {total}`
in the review header. Both are JSX text nodes that share their node with an
expression. The sentence rule refuses any run of text with a brace in it, so
one hole hid the whole node; the label rule wants a capital letter right after
the `}`, and what follows a count is lowercase; the two string rules read
quotes, and a text node has none. Replayed against the old sources with the
guard's own patterns, both JSX rules returned nothing — though the word list
already held "you".

**The fifth rule.** The node between two tags with its holes blanked, read
two ways: for a function word, as any sentence is; and, as the expression rule
reads a label, for an undiacriticked ASCII word of six letters, which is what
a count is followed by when there is no function word ("items waiting"). "of"
joins the function words: "1 of 2" has nothing else in it, and unlike "in",
"on", "to" and "at", no identifier or class name has an "of" standing on its
own.

**What the rule got wrong before it was right.** Allowing braces took away
the accident that had protected the sentence rule from a `>` that is not a
tag's. First the rule read every `onClick={() => …}` as a text node — 389 of
them — until a `>` after `=` (an arrow) or after a space (a comparison) was
ruled out. Then it read what follows a generic's `>` — `ComponentProps<typeof
X>) { return (` — until a brace, an equals sign or a semicolon left after the
blanking was taken for what it is: code, never copy. And it stopped at
"worker" in the admin panel's rule-difference row, a term the app uses in both
languages and already lists — but as a whole string, and cased; the long-word
clause now skips a listed word wherever it stands.

**What "of" found on its own.** Two more, both real: the scrubber's
`aria-valuetext`, "00:01 of 00:05", which a screen reader says aloud — now
"00:01 trên 00:05" — and the API's refusal of a chunk index outside its
session, now a Vietnamese sentence like the refusals around it.

Verified by mutation: each old string put back turns the guard red and names
its file; a count followed by a plain English word does too; and with "of"
taken out of the list, "1 of 2" passes again, which is what the word is there
for.

## D125 — The E2E suite uploads in chunks, because a production upload failed on the second one

**The report.** "Mảnh 1 thất bại với mã 404" on every video: the second
chunk, sent alongside the first, refused with a 404 while the first was
accepted. Read against the code, a 404 on that route can only be the session
lookup — missing, expired, another user's — or a `findOneAndUpdate` that
found nothing; the container and the codec never enter into it, since a
refused format is a 422 before any chunk is sent.

**What reproduction said.** A 20 MB `.MOV` through the real upload dialog
against the current build: three chunks, sent three at a time, each 200, the
assembly 200. The code path is sound. The 404 is the server's, and with no
SSH the likeliest shape is a `frame-web` cluster in which one instance serves
a build that was replaced under it — the chunks are shared round-robin, and
whichever lands on that instance is refused.

**What the report exposed anyway.** No test had ever sent a second chunk.
Every fixture is under 100 KB except the 720p clip, and at the default 8 MiB
every upload in the suite was one chunk: the code that receives chunk one
while chunk zero is still landing had no coverage at all. The E2E server now
takes 256 KiB chunks, the floor `env.ts` allows, which makes the 720p clip
three chunks; the spec that uploads it checks the session completed with all
three, and with the config line removed that check fails on `totalChunks`.
No new fixture, and every upload test in the suite keeps its old shape.

## D126 — A drawing is mapped through the picture the browser shows, in every fit and every turn

**The question.** Whether a drawing made on one screen sits on the same part
of the picture on another. Measured rather than reasoned: a rectangle drawn at
20%/20% of the picture as the browser shows it — the element's own
`videoWidth` and `videoHeight`, fitted the way the browser fits them — and
read back on screen at four sizes, in fill framing, and on a phone's portrait
clip. For an ordinary clip in the "Vừa khung" fit the answer was already yes,
to three decimals, from 375px to 1920px. Two cases said no.

**A portrait clip.** A phone held upright records a landscape frame and a
display matrix that turns it. Every player turns it; ffprobe's `width` and
`height` describe the frame as stored, and the probe handed those on. So the
overlay letterboxed a landscape frame over a portrait picture, and a rectangle
drawn at 20%/20% was stored at 36%/5% — on the same screen the round trip
hides it, on any other the drawing wanders: 8% at 1920×1080, 36% at 375×812.
Two fixes, because two things were wrong. The probe now reads the rotation
from the side data (and the older `rotate` tag) and swaps the sides for a
quarter turn, which also puts the rendition ladder and the resolution field
right. And the stage trusts the element's measurement over the database's
once it has one — the element knows what it is showing, turned frame or
rendition — so rows written before this, and a rendition whose encoder turned
the frame for real, are drawn on correctly too. A measurement is tagged with
its source so a new rendition or version is never mapped through the old one.

**Fill framing.** "Lấp đầy" draws the video with `object-fit: cover` and left
the overlay mapping through the contain rectangle. The centre agrees in both;
everything else drifts by the ratio between the two scales — three times, in
a tall stage — and by a different amount on every screen. `computeRenderedRect`
now takes the fit, and the stage passes cover while filling; the guides
follow, since they read the same rectangle.

**What is not fixed.** Drawings stored on portrait clips before this were
stored through the wrong rectangle, and the rectangle depended on the stage
size at the time, which was not kept. They cannot be re-projected exactly; on
test data that is nothing, on real data it would be a note to whoever drew
them. The probe still does not read a photograph's EXIF orientation — the
element's own measurement covers the display, since browsers orient images
before reporting their size.

Proven by `e2e/drawing-alignment.spec.ts` at the layers the answer crosses:
the stored numbers, the on-screen rectangle at four widths, fill at three
stage shapes, the probe's answer for a turned fixture, and a row whose stored
dimensions are deliberately wrong. Each fix taken out alone turns its test
red.

## D127 — Reading the roster and changing it are two different permissions

**What was wrong.** `project.members.manage` gated both, so anybody who was
not a project administrator could not see who else was on the project at all:
the tab was absent, and the endpoint answered 403. The comment on that guard
explains why it was drawn there — "a client reviewer must not be handed the
internal team roster" — and the guard it reached for was the only one to hand.
The cost was paid by everyone else. A reviewer wondering who to raise
something with, a creator checking whether the client had been added yet, and
a viewer trying to work out who owns the project were all told the same thing:
there is nothing here.

**The split.** `project.members.view` sits in `BASE_VIEW`, so every role in the
project holds it, and `project.members.manage` keeps what it always had:
inviting, changing roles, removing people. The controls that alter membership
are absent rather than present and refused, and the pending-invitation queue
stays with the administrator — those people are not members yet, and the queue
is a pipeline rather than a roster. The page does not even load invitations
without the manage capability.

**The client reviewer, and what changed my mind.** The first cut of this put
the capability in `BASE_VIEW`, which every role builds on, so the client
reviewer got the roster too — they are a member of the project, after all.
`rbac-privacy-flow` failed, and it was right to: it asserts the endpoint
answers a client 403, labelled "the internal team roster", and that is the
same rule as the comment on the route and as `CLIENT_REVIEWER` being built
on `BASE_VIEW` rather than on `VIEWER`. Three separate expressions of one
deliberate decision about people outside the company, and no reason to
reverse it while widening something else. So the capability lives in
`VIEWER`: project admin, content creator, internal reviewer and viewer all
hold it, the client does not, and their tab is absent rather than empty. Reversed the
same day, by decision of the owner: see D128.

**The badge.** The project header now names what the viewer holds here, every
role of the several somebody may hold, with the role descriptions on hover.
Until now the only way to learn what you could do in a project was to notice
which buttons were missing, which is not a thing anybody should have to infer.
An installation administrator sees "Quản trị dự án" for the same reason they
can act: the context injects that role.

Two tests already asserted the old rule from opposite sides, and both were
rewritten rather than deleted: the permission matrix now expects every role to
reach the endpoint and see the tab, and the settings spec, which checked that a
creator is offered none of the administration, now checks that they are offered
the roster and none of its controls.

## D128 — The client sees the roster too, and everybody's own row is marked

**The reversal, and whose it is.** D127 kept `project.members.view` out of the
client reviewer's hands because three places in the code said to: the comment
on the route, `CLIENT_REVIEWER` being built on `BASE_VIEW` rather than
`VIEWER`, and a 403 asserted in `rbac-privacy-flow` under the heading "the
internal team roster". That was the right thing to raise and the wrong thing
to keep: the owner's answer is that a client is a member of the project, and
who else is on it is not internal material. The capability moves to
`BASE_VIEW`, and the privacy spec now asserts a 200 on that one endpoint with
the reason written next to it.

**What did not move.** Everything the privacy spec exists for: a client still
cannot see a draft, its media, its comments or its activity, still cannot post
into the internal thread, and still cannot change the roster. The line that
was redrawn is "who is on this project", not "what is on it".

**Your own row.** The list marks the reader's own line with a tint and a "Bạn"
badge, keyed on the viewer's user id, which the screen already knew. Everyone
opening this list is looking for themselves first — to check what they hold
here, or to find their own line among thirty — and scanning a column of names
for your own is a small tax paid by everyone, every time.

## D129 — The two-person rule on internal review is gone

**What it was.** Whoever uploaded a version could not decide on it at the
internal stage, even holding the reviewer role, and no admin override lifted
it. The screen said so in as many words: "Bạn tải bản này lên, nên người khác
phải duyệt nó." It was enforced in three places — the transition policy, the
capability the review screen draws its buttons from, and that sentence.

**Why it went.** By decision: on a small team the editor and the internal
reviewer are one person, and the rule left the work waiting for a second pair
of eyes that does not exist. Holding `review.internalDecision` is now the whole
question at that stage.

**What still narrows it.** Assignment, which is the honest place for this. A
video that names its internal reviewers is decided by those people and nobody
else, so a team that wants two people on every version gets two people by
naming somebody other than the uploader — a rule that fits the team rather than
one imposed on every team. And the role itself: a content creator holds no
internal decision capability and is refused exactly as before, which is what
the remaining "still refuses" tests assert.

**What was removed rather than left dead.** `SELF_APPROVAL` as a denial code,
and `versionUploadedBy` from the policy's input, which existed only to feed
that guard. `isUploader` stays on the capabilities DTO because it is a fact
about the version rather than a rule, and the mobile app reads it.

Six tests asserted the old rule and were rewritten rather than deleted: four in
the policy unit tests, two in the workflow integration tests, and the
"wearing both hats" E2E, which now walks the same route to a 200. A new E2E
drives it from the screen, which is where the sentence was: one person uploads,
submits, finds the notice gone and the buttons there, and approves.

## D130 — The server refuses in Vietnamese, including the words nobody wrote

**What was still English.** A sweep of every string the backend hands to an
error constructor, a zod validator, a notification or an activity summary
found eleven, of which two were on the first screen of the app: the sign-in
form parses with zod in the browser and renders `issue.message` verbatim under
the field, so a mistyped address answered "Enter a valid email address" and a
short password "Use at least 8 characters". The rest were quieter — a 500's
body, a malformed-JSON refusal, a share token, an id, a project name, two
annotation constraints — and one belonged to the client half: the sentence
`api-client` invents when a refusal arrives with no body to read.

**The half that was not in the source at all.** Zod writes its own message
wherever none was given, and those were English too: "Too big: expected string
to have <=80 characters" under the name field, "Invalid email address" for
`z.email()`. No sweep of the repository could have found them. Zod 4 ships a
Vietnamese locale, and the configuration is read when an issue is created
rather than when a schema is built, so it only has to run before the first
parse. `src/schemas/zod.ts` configures it and re-exports `z`; every schema and
every route with a schema of its own imports the validator from there, which
is what makes "before the first parse" a fact rather than a hope.

`src/lib/env.ts` keeps plain zod and its English messages on purpose: it
refuses to start the process when the configuration is wrong, and the only
person who ever reads that is the one deploying it.

**Why the guard did not catch any of this.** Its five rules ask whether a
string looks English — a function word, a six-letter undiacriticked word, a
label between two tags. "Enter a valid email address" carries no word from the
list, and none of it is JSX. So a sixth rule asks the opposite question of a
much smaller set: a string handed to an error constructor, a zod validator, a
notification or an activity summary is always a sentence somebody reads, so it
must carry a Vietnamese diacritic. No word list, no sentence shape. A
notification `title` needs two words before it counts, because a Mongo index
is declared with `title: "text"`.

The locale itself is held by `src/schemas/zod.test.ts`, which reads the
messages back out rather than the source — the only way to test words that are
not written anywhere.

## D131 — A notification goes to whoever may act, not only to whoever was named

**The report.** Administrators saw notifications; internal reviewers and client
reviewers saw none.

**The cause, in the codebase's own words.** `video-service.ts` says of the
reviewer lists: "An empty list is meaningful rather than missing: at the review
stages it says the video names nobody, so anyone holding the role may act. The
card renders that as 'any internal reviewer' instead of pretending it knows a
name." `mayDecideAtStage` enforces exactly that, and the card says exactly
that. The notifications did not: every recipient list was the assignment list
itself, and an empty list is nobody. A project is created with no default
reviewers, so until somebody sets them — which is every project until somebody
does — a submission told the reviewers nothing, a hand-off told the client
nothing, and the deadline reminder that a mute is not allowed to suppress went
to no one at all. The reason an admin still saw traffic is that the other half
of each recipient list is the uploader, and the admin is usually the one who
uploaded.

**The fix.** `reviewersToNotify` answers the same question `mayDecideAtStage`
does: the named reviewers, or, when nobody is named, everyone in the project
whose roles carry the capability that decides at that stage. Seven call sites
now ask it. The capability is the deciding one rather than a
notification-shaped one, so the people told are exactly the people who can act:
a client reviewer is not told a version is waiting for internal review, and an
internal reviewer is not told to sign for the client.

Membership rows only. An administrator of the installation may act in every
project without being written into any of them, and a notification to every
admin about every submission in every project is not what that tier is for.

**Found while there.** `title: approved ? "Client approved" : "Client
requested changes"` — a notification title in English, which D130's new rule
missed because it read the string after the colon and this one is behind a
ternary. That rule now reads the whole line, so both branches count.

**Noted, not changed.** `notification.receiveInternal` is declared, granted to
three roles, and read by nothing. It is the capability this fix might have been
expected to use; it is not, because it includes content creators, who cannot
decide. Removing it is a separate piece of work.

## D132 — A dialog has two ways out, and only one of them was cleaning up

**The report.** Invite somebody, press "Xong", press "Mời" again: the same
invitation link is still on screen, offered as though it were a new one.

**The cause.** The reset lived in the `Dialog`'s own `onOpenChange`, which
Radix calls when it closes itself — Escape, the overlay, the X in the corner.
The footer button did not go through it: it called the parent's setter
directly, so the dialog closed with nothing cleared. Closing with the X worked
and closing with the button did not, which is why this survived: the button is
the one people press.

**Its twin, one function below.** `RolesDialog` reads "nothing ticked yet" as
"show what this person already holds", and cleared the ticks on save but not on
cancel. Same shape, worse outcome: start changing one person's roles, back out,
open the next person, and the abandoned set was shown as theirs — with a Save
button beside it that would have written it to them. Nobody reported that one;
it came out of the mutation for the first.

**The fix.** One `close` per dialog, called by the footer and by Radix's own
handler, which does the closing and the forgetting together. The invite dialog
also clears the roles, which neither path ever did: inviting an administrator
left the next invitation pre-ticked as one.

Both are held by E2E rather than a component test, because the defect is in
how the dialog is closed rather than in what it renders — and each mutation
reproduces the reported symptom exactly: the old link on reopening, and one
person's edit on another person's dialog.

## D133 — The rest of the dialogs, read for the fault D132 fixed

**The sweep.** Fifteen components render a dialog, a sheet or an alert dialog.
Each was read for the shape behind the reported bug: state that outlives a
close, and a footer button that closes by setting the parent's state rather
than through the handler where the cleaning up lives. Three more had it.

- **The admin password dialog.** The worst of them. A password typed for one
  person, then abandoned through "Huỷ", was still in the field when the next
  person's dialog opened, with "Đặt mật khẩu" enabled beside it. One click
  from setting somebody's password to a string meant for somebody else.
- **The video settings dialog.** No path cleared it at all, and the card keeps
  it mounted beside the menu that opens it, so a title changed and abandoned
  was waiting there next time under a "Lưu" button. Saving deliberately still
  does not reset: what is on screen after a save is what was written.
- **The move dialog.** The reset was in Radix's handler and the footer went
  round it, so a destination picked and abandoned stayed picked — offered for
  whatever was being moved next, beside a "Chuyển" button.

**Verified clean, and why.** The project dialogs, the new-tag dialog and the
workflow decision dialog keep their state in a component that is mounted
inside the dialog content or rendered only while open, so Radix unmounting it
is the reset — the project dialogs even say so in a comment. The folder and
delete-folder dialogs hold nothing that outlives a close. The new-version
dialog and the admin create-user dialog already funnel every exit through one
`close`, which is the pattern the four fixes now follow. The share dialog
keeps its permission and expiry between opens, which is a preference rather
than somebody else's data, and clears the created token through the only exit
it has.

**Where the tests sit.** One spec, `e2e/dialog-reset.spec.ts`, because this is
one fault with several addresses rather than three unrelated bugs. Each
mutation reproduces its own leak exactly: the password in the next person's
field, the abandoned title, the abandoned destination.

## D134 — Windows Server runs the app as three services under LocalService, and stops them to build

**The ask.** A deployment guide for Windows Server, now
`docs/DEPLOY-WINDOWS.md`. DEPLOY.md's reasoning about what has to run holds
unchanged. What changed is how the processes are kept, stopped, updated and
permitted, and each change rests on something measured on Windows.

**Services, through WinSW.** PM2 has no startup support on Windows, can only
kill a process there — Node's `process.kill` is unconditional termination on
Windows — and could not run the ecosystem file's workers anyway: pnpm writes
`node_modules/.bin/tsx` as a `/bin/sh` script on Windows too. Each service runs
`node.exe` directly, the workers as `node --conditions=react-server --import tsx
<script>`, which is how both workers and the index script were run here. WinSW
over NSSM because its latest stable release (v2.12.0, 2023) is newer than
NSSM's (2014), its stop sequence is documented, and Jenkins ships with it.

**Stopping.** WinSW stops a service with Ctrl+C, then ends it after 15 seconds.
Ctrl+C sent the way WinSW sends it — attach to the child's console, generate
the event — reached a Node process as SIGINT, which all three already handle.
It did not reach the ffmpeg that process had started, because `run-command.ts`
passes `windowsHide`. With the option removed, the same Ctrl+C ended ffmpeg with
code 255, which the transcode worker records as a failed encode: for an HEVC
upload, a video nobody can play. So `windowsHide` is load-bearing on Windows
rather than cosmetic. With it, a stop mid-encode leaves the claim to go stale
and be taken back.

**Stop, then build.** The running web server keeps
`next-swc.win32-x64-msvc.node` loaded, and Windows will not replace a loaded
module. The build itself completed beside a running server, in 23 seconds, but
`next build` deletes the previous build's chunks first — a probe file left in
`.next/static/chunks` did not survive one — so a server kept up through a build
serves pages that point at scripts which are gone. The workers load no native
module (checked), and restart anyway, for DEPLOY.md's reason.

**LocalService, and what it costs.** A snapshot of `.next` and the working tree
was identical before and after a round of pages, redirects, not-founds, scripts
and sign-ins, so the web server needs only read access to the code; modify goes
on the media and the logs alone. Two consequences had to be designed for.
`node_modules` files are hard links into pnpm's store, and a hard link has one
set of permissions: pnpm's default store on the system drive is inside the
deploying administrator's profile, which LocalService cannot read. The guide
moves the store under `C:\apps` with `pnpm config set store-dir`, which writes
`storeDir` to that account's global `config.yaml` — tried against an isolated
config, not this machine's. And the root of `C:` grants every signed-in account
modify on what is created beneath it, so without locking `C:\apps` the service
account could rewrite scripts that an administrator runs on the next deploy.

**`.env`, read by two loaders.** Next's for the web server, dotenv for the
workers. A file written by Windows PowerShell's `Out-File` is UTF-16, and both
read it as empty. A Windows path in double quotes gains a line break at `\n` in
both. `$` is expanded by Next's loader and not by dotenv, so `abc$def` is two
different values. The UTF-8 byte order mark that `Set-Content -Encoding UTF8`
writes is harmless to both.

**The proxy.** Sign-in's rate limit keys on `X-Forwarded-For`. Next fills a
missing header with the socket's address, and Better Auth 1.6.29 reads only a
single bare IP, so a proxy that sends nothing and IIS's default `ip:port` both
put every user in one bucket. With the limit at three, four clients sending
`ip:port` got 401, 401, 401, 429; four sending bare addresses got four 401s.
Nothing else from the proxy matters: redirects are relative, and nothing reads
the host or the scheme from a request. Caddy is the first choice because its
defaults are already right. IIS is for servers that already run it, with
`includePortInXForwardedFor` off and the other attributes checked against ARR's
schema. nginx for Windows is described but not recommended: nginx calls its
Windows build a beta.

**PowerShell 5.1.** It strips the inner double quotes from DEPLOY.md's
`mongosh --eval` argument, and drops an empty `""` argument outright, so the
guide's commands are written for it.

**Not run here.** Registering the services, IIS, ARR, Caddy and win-acme need
a server, and the development machine is not one to register services on.
Those steps follow their vendors' documentation, and the guide says so.

**Found for Linux, not changed.** DEPLOY.md's nginx block sends no
`X-Forwarded-For`, which by the measurement above gives every user of that
installation one shared allowance of eight sign-ins a minute.
`proxy_set_header X-Forwarded-For $remote_addr;` is the fix; applying it to a
running server is the operator's call.

## D135 — The lighter copies can be switched off, leaving only the copy that plays

**The ask.** Keep transcoding, but only to make a video watchable — no more
lighter copies. The server is small, the videos are long, and the ladder is the
most CPU this app spends: a 1080p upload is decoded once and encoded twice.

**The switch.** `LIGHTER_COPIES`, on by default so no other installation
changes under it. Off, `planRenditions` returns nothing for a master a browser
plays, and exactly one copy for one it does not — any MOV, and HEVC. The upload
reads the same answer, so a playable video is finished on arrival instead of
queued for a worker that will do nothing with it; and a queue filled before the
switch was turned off drains the same way, each playable row finished without
ffmpeg being run.

**The size of that one copy.** Its own, not a ladder step: nothing is being
made smaller, only playable. The short side stops at 1080, which is the
ladder's top and what a review screen shows. Measured on the short side because
the ladder is not: it reads a portrait iPhone clip at 1080 × 1920 as taller than
1080p and makes 608 × 1080, and a copy whose only job is to play the original
should not lose half of it. Rounded down to an even height, since x264 will not
encode 4:2:0 at an odd one and down means never a pixel above the source.
Compression follows the ladder step of the same class.

**Seen by the worker page.** The heartbeat reports the mode the worker is
running, and the page computes the mode the web process is running; set the
switch and restart only one of them, and the page says they disagree — the same
guard that catches a stale deadline rule.

**Tested.** The plan in unit tests, both directions and both orientations; the
worker against real files — a playable row finished with no encode, which the
missing source file proves, and a 720p master made into one 1280 × 720 copy
where the ladder makes two; the upload's queue decision in a file of its own,
because the switch comes from an environment parsed once per process. Five
mutations — no off branch, height instead of short side, odd heights, the
upload ignoring the switch, the heartbeat ignoring it — each turned its own test
red. E2E runs with the default, so the ladder specs are unchanged.

## D136 — The upload tray waits out a gateway that stopped waiting

**The report.** On the server, a large upload finished its chunks and then
showed "Thất bại — Có lỗi xảy ra. Hãy thử lại."; the console said the
`/complete` request got a 524. A reload showed the file there, finished.

**The cause.** The public name is proxied by Cloudflare — its addresses in
DNS, `Server: cloudflare` on every response — and 524 is Cloudflare's origin
timeout: it stops waiting after 125 seconds, and only Enterprise can change
that. `/complete` does the slow part of an upload in one request, assembling
and hashing the chunks, probing the file and cutting its poster and
storyboard. Next carries on after the client has gone, so the server finished
the upload while the browser was told it had failed — and the retry the tray
offered would have sent the whole file again as a second card.

**Why the server took that long is not settled here.** The same file — 1.36
GB, 96 minutes of 1080p60 AV1 — finishes in 3.7 seconds on the development
machine, measured with the app's own functions: 1.7 to assemble, hash and
fsync, 1.7 for the storyboard. The server took more than 125. Its disk, an
antivirus scanning a freshly written 1.4 GB file every time a step opens it,
or a transcode running at the same time would each account for it. The fix
does not depend on which.

**The fix, in the web client.** `finishUpload` treats a lost answer — a
dropped connection, a 502–504, any of Cloudflare's 520–527 — as a question
still open. It reads the session, which is the server's own record, and asks
`/complete` again, which is safe to repeat: a completed session hands back the
same asset, and one still at work answers 409 with `UPLOAD_SESSION_STATE`. A
session that has ended — error, cancelled, expired — stops the wait with a
pointer to the card, where the reason is shown. A refusal from the app itself
is reported at once, as before. After half an hour it gives up, saying the
server may still finish.

**Why not make `/complete` asynchronous.** That is the fix that would cover the
mobile app too, but it changes the API the app calls, the app is not changed
from here, and a finish moved off the request needs recovering when the
process dies halfway through it. The client-side wait needs neither, and
fixes what was reported. The mobile app still reads a 524 as a failure.

**Tested.** Eight unit cases with `fetch` scripted step by step, and an E2E
spec that reproduces the edge exactly: every upload's first `/complete` is
passed through to the real server and carried out in full, and the browser is
then answered 524. Mutations: the old one-shot `/complete` turned the E2E spec
red; treating every lost answer as a failure turned three unit cases red; and
dropping the check for an ended session turned its own case red.

## D137 — The frame strip is gone

**The ask.** The storyboard — the strip of frames the timeline previewed under
the cursor, and that a card's thumbnail flicked through on hover — is not
wanted. It is removed, screens and all.

**What it cost.** Every video upload cut the sheet inside `/complete`, the
request D136 is about: one more ffmpeg pass over the whole file before the
answer. Measured on the development machine with the app's own functions, on a
96-minute 1080p60 file: 1.9 seconds for the AV1 original and 12.1 for the same
video as H.264, against 0.3 for the probe and the poster together — on a
server that has already taken more than 125 seconds over a finish that takes
3.7 here. H.264 is the slow case because the keyframes-only pass still hands every
packet to the decoder. `-discard nokey` on the input made the same sheet in 0.9
seconds, which is the thing to reach for if a strip is ever wanted back.

**What went.** Generation on upload, and in the migration that readies refused
HEVC uploads; the `/api/assets/[assetId]/storyboard` route; `storyboard` on
`AssetDto` and on the video summary; the `hasStoryboard` capability; the
timeline's sprite and the card's `ThumbnailScrubber`; `probeImageSize`,
`storyboardKey` and `ASPECT_RATIO`, which existed only for it; and
`pnpm backfill:storyboards`.

**What stays.** Hovering the timeline shows the time under the cursor, which is
what a version without a sheet always showed, and a card shows its poster. The
time used to be centred on the cursor, and at either end of the bar it hung
half off the player, over the sidebar or the comment panel. Now that it is the
whole of the hover it slides by as much of its own width as the cursor is along
the bar: centred in the middle, flush with the bar at its ends, with nothing
measured.
Audio keeps its waveform: it is the only thing on an audio timeline, and it is
made in a pass of its own.

**Existing data.** Versions uploaded before this still carry `storyboardKey`
and `storyboard`, and their sheet is still on disk beside the original. Nothing
reads either. The file goes when the asset is deleted, because deletion removes
the asset's whole directory, and `reconcile:storage` looks at directories, so it
does not report them. Deleting them all now would free a few hundred kilobytes
per video, which is not worth a script that deletes media files. The mobile app
never read the field, so taking it out of the API changes nothing there.

**Tested.** The integration test for a video upload now asserts that the
asset's directory holds exactly the original and the poster, and that neither
the document nor the DTO has a storyboard. Three mutations — a file written
beside the poster, the fields written as null, the field kept in the DTO as
null — each turned it red. An E2E spec uploads a video, checks that no strip
was made and that the route answers 404, then puts a strip back on record the
way an old version has one, sweeps the card and the timeline, and fails on any
request for it. A second hovers both ends of the bar and fails if the time
leaves it; put back to centring on the cursor, it went red at the start. The
old scrub-preview spec, the scrubber's unit tests and the storyboard's own
tests went with the code.

## D138 — Only H.264 in an MP4 is streamed as uploaded

**The report.** A video would not play in the mobile app, on the phone it was
being reviewed on. It was a download, MP4 by name and AV1 inside — 1080p at
59.94 frames a second, 97 minutes — and the person who uploaded it took it for
H.264.

**Why it played for some and not others.** AV1 was on the list of codecs
streamed as uploaded, because Chrome, Firefox and Edge decode it in software.
Apple decodes it only in hardware, which means an iPhone 15 Pro or later or an
M3 Mac; the app plays through AVPlayer, so on an older phone it had nothing to
show, and neither did Safari on an M1 or M2. The upload dialog used to warn
about Safari and let it through. With `LIGHTER_COPIES` off (D135) there was no
H.264 copy of it at all; with them on there was, but the player never switched
to it by itself.

**The rule now.** H.264 in an MP4 is streamed as uploaded. Every other accepted
video — HEVC, AV1, VP9, VP8, anything in a WebM or a QuickTime file — is kept as
the original and played from the H.264 copy the worker makes, as HEVC already
was. The container rule that copied every `.mov` now covers every container but
MP4. The dialog says so before the file is sent, without promising a speed. The
mobile app did not change: it asks for the stream without a height, and for a
master that is not streamed the server answers with the largest copy.

**The cost.** Nothing plays until the copy exists, in the browsers that would
have played the original too. Measured with the app's own command on the
development machine (i5-14600KF, 20 threads): the 97-minute file became a
1080p H.264 copy in 18 minutes 45 seconds, 5.2 times faster than real time, and
1.93 GB against the original's 1.33. A smaller server takes longer.

**Long encodes.** ffmpeg had thirty minutes for any encode, which that file
would not fit on a server a couple of times slower than the development
machine. The limit is now four times the video's length, never under an hour,
and six hours when the length is unknown. Three other things assumed encodes
were short. The claim was written once and taken back after an hour, so a
second worker could have started the same encode over the same files. The
heartbeat was written only between encodes, so the admin page called the
worker late for exactly as long as it was busiest. And the review page called
any copy queued a quarter of an hour ago stalled, and stopped watching for it.
While ffmpeg runs the worker now renews its claim and its heartbeat every
thirty seconds; the server reports "running" only while the claim is under
three minutes old, and a claim left by a worker that died reads as pending; the
page trusts "running" for as long as it hears it. The watch also stopped
re-rendering the page every five seconds for the whole of an encode.

**Versions from before.** `pnpm backfill:playable-copies` puts every version
still streamed from its original to the question an upload is asked now, and
queues the worker for those whose answer has changed, keeping any copies they
already have to play from meanwhile. A version a worker is encoding is left for
the next run, and one whose file is gone is reported and left alone; a second
run finds nothing. Until it has been run, an old AV1 version that fails in a
browser says that uploading it again gets it a copy.

**Not changed.** The thirty seconds ffprobe has at upload: the
`MEDIA_PROBE_FAILED` seen on the server has not been diagnosed yet, and a
longer limit helps only if it turns out to be the timeout. And H.264 that is
10-bit or 4:2:2 is still streamed as uploaded, although phones do not decode
that either; the rule reads the codec, not the profile.

**Tested.** Unit: the verdict for each codec and container, the encode limit,
the reported status, the progress rule and the serializer. Integration: an AV1
and a VP9 WebM upload queued rather than streamed; real encodes of both; a pass
handing ffmpeg the limit its video's length allows; a claim renewed during a
real encode and released after it; a stopped renewal that stays stopped and
never revives a released claim; and the backfill's choices. E2E: the HEVC spec
now runs for an AV1 clip and a VP9 WebM too. Mutations — AV1 streamed again,
the container rule back to `.mov` alone, the dialog forgetting WebM, the worker
dropping the limit, never renewing, renewing released claims, "running" timed
out like the queue, any running claim trusted, a limit equal to the length, the
serializer passing the raw status, and four in the backfill — each turned its
test red.

## D139 — What you sign in with is called a login name

**The ask.** Say "tên đăng nhập" instead of "Email" on the sign-in form, on the
form an administrator makes an account with, and wherever else the interface
names the same thing.

**Why it reads right.** Nothing here sends mail: an invitation is a link
somebody copies, and a password is one an administrator hands over. So to the
people using the app the address was never somewhere to be reached, only what
they type to get in — and on an installation where an administrator makes
every account, it is whatever the administrator made up.

**What changed.** The label on sign-in and sign-up, in the administrator's
new-user dialog, and in the invitation dialog. And the sentences that named the
field: both failures on the sign-in form, the invitation dialog's description,
the two states of the invitation page that tell you which account to use, the
member row with nothing to show, and the server's three refusals.

**What did not.** It is still an address. Better Auth keys an account on one
and refuses anything else at `/sign-in/email`, an invitation finds its account
by it, and the field is `email` in the API, in the database and in the mobile
app, which signs in through the same endpoints and still labels it "Email" —
that repository was not touched. A name with no `@` in it would be a different
piece of work: Better Auth's username plugin, sign-in in both apps, and
invitations keyed on something else.

**The trap a label sets.** "Tên đăng nhập" invites `tuan`, and `tuan` is
refused. Under the old label the reason was obvious; under the new one it has
to be said, so every refusal of a malformed name is now one sentence,
`LOGIN_NAME_SHAPE` — "Tên đăng nhập phải có dạng ban@congty.com" — rather than
a name called invalid. Two paths never got as far as saying it. The new-user
route and the invitation route refused a malformed address in their schemas,
and a schema's refusal reaches a dialog as "Dữ liệu không hợp lệ"; and the
invitation dialog kept its button dead until an `@` had been typed, with
nothing to say why. Both routes now pass the name through and the services
judge it, by the schema sign-in itself uses, and the button wakes as soon as
anything is typed. That is also tighter than the services were on their own:
they asked only for an `@`, so `tuan@congty` — which sign-in refuses — could be
invited, and made into an account nobody could get into, by anything that
reached them without the route. The new-user dialog shows the shape as a
placeholder, as the other two forms already did.

**Tested.** Unit: the sign-in and sign-up schemas refuse `tuan`, `tuan@congty`
and a string that is no address in that one sentence. Integration: the
administrator's service refuses a bare name, one with no domain ending and an
empty one, and makes no account; takes a name however it was typed; and calls
the conflict a login name. The invitation service refuses the same and stores
no invitation. E2E: every spec finds the three fields by the new label; sign-in
shows the sentence under its field; the new-user dialog shows it and keeps what
was typed; the invitation dialog shows it and makes no link. Mutations — the
sentence back to "không hợp lệ", either service asking only for an `@`, the
administrator's service keeping the name as typed, the conflict and the
invitation's refusal in their old words, either route refusing in its schema
again, and the invitation button waiting for an `@` — each turned its test
red. No label was put back as a mutation: the specs find the fields by it, the
sign-up helper every spec starts with among them, so nothing could pass.

## D140 — An account signs in with a login name, not an address

**The ask.** D139 changed what the field is called and kept an address under
it. The answer to that was that an address is still misread — as something
that has to be real, has to be somebody's, has to be reachable — and that the
thing should simply be a login name. So it is one now, and most of what D139
says did not change no longer holds.

**What an account is known by.** `username` on the Better Auth user, written by
its username plugin and read everywhere an account is named: the session, the
account menu, the administrator's list, the member list, the audit log. Two to
thirty of unaccented letters, digits, dot, underscore and hyphen, stored
lowered, so `Tuan` and `tuan` are one account. Unaccented on purpose: a name
with a diacritic can be typed two ways that look identical and compare unequal,
and the person locked out by that cannot see why. One function decides,
`isLoginName`, and the sign-up form, the two services that make or invite a
name and the plugin's own check at the door all call it. A name one of them
let through and another refused would be an account nobody can get into.

**The address that is left.** Better Auth's user has a required, unique
`email`, and its sign-up checks the shape of one. Every new account gets
`<uuid>@login.invalid`: random, so it says nothing about the account and never
collides, under a top-level domain reserved for names that must not resolve.
A hook on `/sign-up/email` writes it over whatever the request carried and
refuses a request with no login name, so neither a real address nor a nameless
account can be made through the API. Nothing of ours reads it back and no
screen shows it; Better Auth's own session response still carries it, as it
carries the rest of the user.

**Signing in.** `/sign-in/username`, and the form asks only that something was
typed: a name that does not exist is told so in the words a wrong password
gets. One exception is kept on purpose. A login name cannot contain an `@`, so
a value that does can only be the address an older account was made with, and
the form sends it to `/sign-in/email`, which still answers. Without that, the
first thing the new build would do is refuse everybody whose browser has the
old address saved — the administrator included, who would then have no way in
to find out what their login name had become.

**Not the holder's to change.** The plugin lets a signed-in account take a new
name through `/update-user`. Invitations are made out to a name and the audit
log calls accounts by one, so the same hook refuses it.

**Invitations.** Made out to a login name, in a field called `username`. The
name may be nobody's yet, as an address could be: the invitation waits and the
account that signs up under it finds it. That is the trust there always was —
addresses were never verified, so whoever signed up under one got what was
sent to it.

**Installations that already have people in them.** `pnpm db:indexes` runs a
migration before it builds the unique index on the name, because the index
cannot be built over accounts that share one and an account with none cannot
be invited. Each existing account gets the part of its address before the `@`;
where two would share it the older keeps it and the newer gets a number. The
address is left in place, which is what the exception above signs in with. An
invitation whose address was an account's is made out to that account's new
name. One whose address was nobody's is not guessed at — the guess would hand
it to whoever happens to hold that name — so it keeps the address as written,
which no account can have, and is revoked if it was still open. The script
prints every name it gave, once; a second run finds nothing.

**What callers see.** `username` where the API said `email`: the
administrator's user list and create request, the member and invitation lists,
the invitation request and preview. `DEMO_EMAIL` is `DEMO_LOGIN`. The mobile
app was left alone, as asked. It posts to `/sign-in/email` after its own check
for an address, so it goes on signing in the accounts made before this and
cannot sign in one made after, and its member list reads a field that is no
longer sent.

**Not done.** Changing a login name. There is no screen for it, as there was
none for changing an address; a name the migration numbered can be changed
only in the database until there is. And a session cached in its cookie across
the deployment carries no name for up to five minutes: it is shown blank and
matches no invitation, which is the reason an empty name is never compared.

**Tested.** Unit: what is and is not a login name, that it is lowered, that the
sentence refusing one states every part of the rule, and the two forms'
schemas. Integration, through `auth.api` so that the hooks and handlers are
Better Auth's own: sign-up by name; the address in the request thrown away;
sign-up refused with no name or with an address for one; a taken name refused
whatever the capitals; sign-in by name; every name the rule allows taken at the
door; an older account signed in by its new name and by its old address; a
rename refused while a change of display name still goes through. The
administrator's service: an account that signs in through the endpoint, its
placeholder address, the refusals, the list. Invitations: the refusals, the
lowering, and an account with no name offered nothing, even by a row made out
to nothing. The migration: the names, a shared name, a name already taken, the
fallbacks, a second run, the unique index built over the result and refusing a
duplicate, and each of the three things that can happen to an invitation. The
script itself was run twice over a throwaway database of old-style accounts: it
named them and printed the names, and said nothing the second time. E2E: every
spec signs up and signs in by name; a wrong name and a wrong password get the
same words; capitals do not matter; the sign-up form refuses an address; an old
address signs its account in and the menu inside shows the name and not the
address; the administrator's dialog and the invitation dialog refuse an address
and say what a name is.

Mutations — a name allowed an `@`, or one letter, or kept as typed; sign-up
keeping the address it was sent, or not asking for a name; an account allowed
to rename itself; the administrator's service giving an address made from the
name, or not checking the name is free, or not checking its shape; the list
answering with the address; an invitation made out to anything; two empty names
counted a match; an account with no name asked what was waiting for it; the
migration guessing a name for an invitation nobody owned, leaving one open,
letting the newer account keep a shared name, forgetting names already taken,
replacing the old address, following the spelling instead of the account,
leaving the old field behind; the index not unique; index creation skipping the
migration; the plus-tag dropped; and the form no longer taking an old address —
each turned a test red. One did not at first: with the plugin's own validator
in place of ours every test still passed, because none used a hyphen or a
two-letter name at the door. A test that does was added, and it catches that
and the plugin's own minimum length.

## D141 — Nothing has to come from a script

**The ask.** A video, a sound or a picture no longer has to wait for a script:
anything can be uploaded, whenever.

**What the rule was.** D064 made a script the first version of every card;
D070 and D077 turned that into "media is made from a script the client has
approved, as a card of its own pointing back at it". It was enforced twice. The
upload route refused any file that named no card and was not a script, before
`resolveUploadTarget` could make one; and `resolveUploadTarget` refused to make
anything from a script whose newest version was not approved. The screen
repeated both: the dialog required a script and, with none approved, said
"Chưa có kịch bản nào ở đây được duyệt" over a disabled button; a batch from the
picker uploaded its scripts and refused the rest in a toast.

**What it is now.** Any file starts a card of its own, a batch included. Saying
what a cut was made from is optional: the dialog asks "Làm ra từ kịch bản (không
bắt buộc)", starts at "Không gắn kịch bản", and is not shown at all on a board
with no script on it.

**Approval stopped gating the link too.** That was a judgement, not part of the
ask in so many words. Keeping it would have left a cut whose script is still in
review two choices: wait, which is the rule the ask removed, or go up unlinked —
and nothing links a card to a script afterwards. So every script offers "Tạo nội
dung từ cái này", the picker lists every script with where its review stands,
and `canStartAssets` means "is a script". What the link records is unchanged
since D064: the approved version of the words if there is one, otherwise the
newest, which is the draft the cut was made from.

**The board.** Still grouped by script unless asked otherwise. A card with no
script used to key a group of its own, named after itself — harmless while the
only such cards predated D064, a heading over every card on a board of footage
now. They share one group, "Không gắn kịch bản", placed last and drawn as a
category the way "Chưa gắn thẻ" is, rather than as a name. "Làm ở nơi khác", the
heading for work whose script is filed elsewhere, is a category too and is drawn
as one now.

**What the rule had been doing on the side.** The route's refusal ran before
`resolveUploadTarget`, which can create a card, so a file of no supported kind
never got far enough to make one. Without it, such a file naming no card made a
card, the session then refused the file, and the card stayed on the board empty
— `discardEmptyVideo` exists and nothing calls it. The checks the session makes
— size, kind, the configured narrowing — are now `assertAcceptableFile`, which
the route calls before resolving the card and the session still calls itself.
That also closes the same hole for an oversized script and for media made from
a script, which had it all along.

**Not changed.** Scripts are uploaded, read, commented on and reviewed as
before. A sound filed under a video's card is still refused: only a script is
something other work is made from. The version rules are untouched. The E2E
helper `uploadMedia` still goes through an approved script, because the specs
that use it were written against that board and several count what is waiting
on somebody; uploading with no script has a spec of its own. The mobile app was
not touched.

**Tested.** Integration, through `resolveUploadTarget` and the card summary: a
video, a sound and a picture each start a card with no script; a cut is filed
under a script at each of six review stages; a sound under a video's card is
still refused; every script offers to start something and no other kind does.
E2E: a batch of a video, a sound and a picture goes up as three cards with no
script, under one "Không gắn kịch bản" heading and no heading per file; a file
of no supported kind, and one over the size limit, are refused by the route
with no card left behind; the dialog takes "none" with a script on the board,
then files a second cut under a script still in draft and records that draft;
the board menu's upload goes straight up when there is no script anywhere; and
a script offers "Tạo nội dung từ cái này" in draft and in client review, the cut
made after approval recording the approved version. Mutations — a cut waiting
for an approved script again; only an approved script offering; every card
offering; a sound filed under a video; a card from no card refused unless it is
a script; and, in a build each, the route's old refusal, the file judged after
the card exists, a batch of scripts only, the dialog insisting on a script, a
card with no script heading a group of its own, the dialog dropping the script
it was given — each turned a test red.

## D142 — Three days a review, with nothing to choose

**The ask.** Automatic approval defaults to three days, and nobody should have
to pick a deadline.

**What it was.** Two paces, standard and urgent — 24 hours and 5 — chosen in
the upload dialog, again when sending a version to internal review, and again
by the reviewer approving it on to the client. D102 put the choice on the card
from upload, D104 made it shorten both stages, and the board could group by it.

**What it is now.** `REVIEW_TIMEOUT_HOURS`, 72, for each stage: internal review
passes on its own three days after it begins, and the client's three days after
that. Asked which stage the three days meant, the answer was each, so an
unattended version is approved about six days after its internal review began.
The hours are still written onto the version at submission and onto the
client's request when it opens, so a later change to the rule cannot move a
review that is already counting; the reminder is timed from the deadline the
request holds, four hours before it, as the standard pace had it.

**What went.** The pace itself, rather than a choice with one answer left in
it: the type, the request's `requestType`, the version's
`requestedClientReviewType`, the session's `clientReviewType`, the card's
`reviewPriority`, the "Gấp" mark on a card, the board's grouping by priority,
the dashboard's urgent count, and the field in all three dialogs that asked for
it. The upload dialog says the rule in a sentence instead. Notifications and the
review screen name the window from the hours the request recorded — "3 ngày" —
so one opened under an older rule would say its own.

**The worker page.** The deadline worker reports one rule, `reviewHours`. A
worker still running the old code reports the four rules of the two paces and
not this one, which the page shows as a difference — the case it exists for.

**Not kept for anyone.** The installation's database is being cleared, so
nothing reads old rows. The mobile app sends a pace when it submits and groups
its board by `reviewPriority`; neither is there now, and it was not changed.

**Tested.** The policy: three days, the reminder from the deadline, the
internal deadline from the hours the version recorded and today's rule when it
recorded none, both stages the same. The workflow: the client's request records
72 hours and a deadline three days on, the version records its hours at
submission, the hand-off notification names "3 ngày". The worker: a review an
hour past its three days is taken and one an hour short is not, the lag is
measured against the deadline, the reminder goes inside the four hours. The
worker page: a different value and the four old rules both read as stale. The
card: the clock three days out at either stage, and no pace marked. E2E: the
three dialogs ask nothing about a deadline, the upload dialog says it, the
client's request stores 72 hours, the worker page names the rule. Mutations —
a day a stage, no hours recorded on the version, the request recording other
hours than the rule, a reminder at the deadline, the internal deadline ignoring
recorded hours, the worker reporting old rules, the window always said in hours
— each turned a test red. One did not: dropping the internal sweep's cutoff
changes nothing anybody can see, because each candidate is measured against its
own deadline afterwards; the cutoff only keeps the query small.

## D143 — Uploading is sending

**The ask.** Take out the step of sending a version to internal review — the
step, not the review: asked, the answer was "bỏ bước gửi duyệt nội bộ chứ không
phải duyệt nội bộ".

**What it was.** An upload made a draft. Its creator, or an admin, then pressed
"Gửi duyệt nội bộ" on the review screen and confirmed it in a dialog, and only
then did the internal reviewers hear of it and their three days start. The
dashboard kept a list of drafts waiting to be sent.

**What it is now.** When an upload finishes and the version is ready, it is sent
on as whoever uploaded it, through the same transition the button used: the
policy still has its say, the activity names the uploader rather than the
system, the reviewers are told, the three days start. A failure there is logged,
not thrown — the upload itself has succeeded either way. The route
`POST /api/versions/:id/submit-internal`, the `review.submitInternal`
capability, `canSubmitInternal`, the button and its dialog, and the dashboard's
list are gone. The upload dialog says, in its note, that finishing the upload is
what puts the version in front of the internal reviewers.

**A new upload over one still waiting.** Asked whether a corrected file may be
uploaded while the previous version is still in internal review, the answer was
yes, in its place: the waiting version is superseded and the new one takes its
seat in the queue, which is how a mistake is caught now that there is no draft
to catch it in. The dialog says beforehand which version it will replace. The
client's stage still refuses a new version — what the client is reviewing must
not change under them — and the card now says "Khách đang duyệt" rather than
the "Đang duyệt" both stages shared.

**What is still a draft.** A version that could not be sent: its file could not
be read, so there is nothing to review, or its uploader lost the right to send
it between starting the upload and finishing it. And an approved version an
admin reopens. Each waits for the next upload, the review bar says so, the
dashboard lists it with the work that wants a new version, and the reopen dialog
now says that is where reopening leads.

**Deleting, decided along the way.** A creator could delete their own work only
while it was a draft, and there are no drafts left to delete — a wrong file
would have needed an administrator every time. So a creator may now also delete
their own version while it waits on internal review, which is to say until a
reviewer has decided something about it. A reviewer may already have commented,
and deleting takes those comments too; that is the price. The refusal past that
point says "Bản này đã qua tay người duyệt".

**Deleting the version that replaced one.** The version underneath used to come
back a draft, because nobody had decided on it. A draft would be stuck now, so
it goes back into internal review — with three days from the moment it returns,
not what was left of its first three: that clock kept running while the other
version stood in its place, and if it had run out the worker would have passed
the version to the client on its next round without anybody looking. One that
was never sent still comes back a draft.

**Seeds.** Both seed scripts send their uploads the same way, so the demo has no
draft video any more. `pnpm seed` had been uploading as somebody who was not a
member of the project it uploaded into; it makes them its admin first, since
sending is refused to a stranger.

**Not kept for anyone.** The mobile app calls the submit route and reads
`canSubmitInternal`; neither is there now, and the app was not changed. Finding
no field, it draws no button, which is the right answer.

**Tested.** The upload pipeline, driven from session to chunks to completion: a
finished upload is in internal review with three days on it, its activity names
the uploader, the reviewer the card names is told; a second upload takes the
first one's place and leaves one version waiting; the client's stage still
refuses one; an uploader who lost the right to send leaves a draft and a
successful upload. The roles the pipeline asks for: a member's own, a
stranger's none, an installation administrator the project's admin, added to
what they already hold. The version rule: internal review takes a new version,
the client's stage does not, and says the client has it. The delete rule: a
pending upload is the creator's to take back, one with the client is not.
Deleting a replacement: the version underneath goes back into review with a
fresh three days and the reply says so, one never sent comes back a draft, and
one not going back into review keeps its clock. The dashboard: a draft is
listed with the work that wants a new version, and a sent version is the
reviewer's, not its creator's. E2E: no draft and no button after an upload, in
every flow that used to press one; the dialog naming the version it will
replace; the note saying the upload is what sends; a reopened draft saying what
it waits for; a creator taking back a pending upload and refused once a
reviewer passed it on; the version underneath back in review after its
replacement is deleted; the old route answering 404; the mobile contract's
clock running from the upload. Mutations — nothing sent after an upload, the
claim never noted, the version sent as nobody, a failure to send thrown into
the upload, an installation administrator not raised to the project's admin or
raised in place of their own roles, internal review refusing uploads, the
client's stage taking them, a creator refused their pending upload, the
replaced version left waiting, the version underneath restored as a draft or
put back in review though never sent, its old clock kept or every restored
clock reset, the reply missing the new clock, the dashboard leaving drafts out,
and, in a build, the dialog never naming what it replaces, the note not saying
that uploading sends, the draft's line gone from the review bar — each turned a
test red. One did not: dropping the check that the file is ready before sending
changes nothing anybody can see, because the policy refuses an unplayable
version anyway; the check only saves a failed attempt and its log line.

## D144 — The admin decides at the client's stage

**The ask.** "Quản trị dự án và admin có thể duyệt luôn ở bước khách duyệt" —
the project's admin, and the installation's administrator, may approve straight
away at the client's stage.

**What it was.** D069 kept the client's decision from whoever runs the project:
`review.clientDecision` was the client reviewer's alone, so that a client who
went quiet was left to the deadline rather than signed for. An admin could stand
in only through the override route, with a written reason — and no screen
offered that route, so in practice only the API could.

**What it is now.** The project's admin holds `review.clientDecision`, and the
transition table lists them beside the client reviewer for approving and for
asking for changes. At the client's stage they decide as the client's reviewers
do: no reason asked, whoever the stage names. Writing down what a client said on
the phone is not stepping past them, and asking why every time would only teach
people to type something. The review screen shows the admin the client's two
buttons. An administrator of the installation is the project's admin in every
project, member or not, so all of this is theirs too.

**What did not move.** The internal stage: an admin deciding past the reviewers
a video names still gives a reason. The override route is still there and still
records an override, reason and all, for whoever asks for one. Writing in the
client's thread and the client's view of the activity stay the client's. A
client decision still waits for internal review to pass.

**Said in words.** The decision record already names who decided. The activity
log and the team's notification now say it too — "Quản trị viên duyệt thay
khách v2 …", "Đã duyệt thay khách" — instead of "Khách đã duyệt" over a decision
the client never touched. A client reviewer's own decision reads as before.

**Who is told.** A stage's notifications go to whoever may decide there, which,
taken literally, would now tell every admin each time a version reached a
client and again before its deadline ran out. They are not told: the stage
waits on the client — the card and the dashboard already count it that way —
and an admin deciding there is recording the client's answer, not reviewing
alongside them. So the client's stage tells its client reviewers, named or not,
and nobody else.

**Tested.** The policy: the admin approves and asks for changes at the client's
stage with no reason asked, whoever the stage names; it still waits for
internal review; an override through the override route is still an override,
reason and all; at the internal stage an admin past the named reviewers still
gives a reason; nobody else gets the client's stage. The capability table: the
admin holds the client's decision and neither the client's thread nor the
client's activity. The workflow: an admin's approval at the client's stage is
not an override, approves the card, names the admin on the decision and says
so in the log and in the team's notification; a client's request for changes
still reads as the client's; the client is told the stage opened, the admin is
not; the worker reminds the client and not the admin. E2E: the admin asks for
changes through the route on a card that names its client, and an
installation administrator who was never added approves another; the
permission matrix lets the admin through; the admin approves from the review
screen and the activity says "thay khách". Mutations — the capability taken
back, approving or asking for changes not the admin's, the named client still
binding the admin, the exception reaching the internal stage or anybody at the
client's, the admin's decision worded as the client's and the client's as the
admin's, admins told when the stage opens, the client's recipients chosen by
capability, the role lookup ignoring the role — each turned a test red.

## D145 — Picking the account to invite

**The ask.** "ở modal thêm thành viên thì cho chọn tài khoản or tìm kiếm tài
khoản" — in the dialog that adds somebody to a project, let them choose an
account, or search for one. Asked whether choosing should put the person in at
once, the answer was that it still makes an invitation.

**What it was.** One field for a login name, typed from memory. An invitation
could be made out to a name nobody had yet, and waited for it.

**What it is now.** The same field, with the installation's accounts listed
under it: each by name and login name, marked when it is already in the
project or already has an invitation open here. Typing narrows the list by
name or login name, with the marks on Vietnamese letters ignored and the words
in any order — "ngoc anh" finds "Nguyễn Thị Ngọc Ánh". Picking an account
writes its login name into the field, and a line under it says whom the
invitation will reach, or that no account has that name yet and the invitation
will wait for one. A name typed by hand works as before. What follows is
unchanged: an invitation, a link to pass on, and a notification when the
account already exists.

**Who sees the list.** Only somebody who may change who is in the project: its
admins, and so the installation's administrators. A project's roster is
everyone's to read; the installation's accounts are more than that, so the list
goes to the people who need it to invite anybody, and carries a name and a
login name — no address, no roles held elsewhere, no other projects. Up to 500
accounts, as many as the administration page lists; past that, typing the
login name still reaches anybody.

**A member is not invited again.** A member is listed, marked as already here,
and not offered; a member's name typed by hand is refused by the server, with a
sentence pointing at the roster. Accepting an invitation replaces the roles it
finds, so a second invitation for a member was a way to change their roles past
every check the roster makes — including the one that keeps a project from
losing its last admin.

**Two things found on the way.** cmdk names its own input, from a label it
renders and hides, and gives the input an id of its own — so the dialog's
`<label for>` would have pointed at nothing, and the field would have had no
name. The field takes the label as a prop and hands it to cmdk instead. And
with uploads going straight to review (D143) an admin nearly always has
something waiting, so the project header's "đang chờ bạn" count, beside the
role badge and the upload button, ran past the edge of a phone and squeezed the
project's name out; on a phone the count drops its words and the button keeps
only its plus.

**Tested.** The list: accounts by name and login name only, in Vietnamese
order; a member marked; an open invitation marked and a revoked, expired,
declined or accepted one not, nor one into another project; an account with no
login name left out. Inviting: a member refused, however the name is cased,
with nothing stored; an account that belongs to another project, and a name
nobody has, still invited. Searching: case and marks ignored, every word
needed, in any order. E2E: a member listed, disabled and refused by the server
when typed anyway; "anh ngoc" finding "Nguyễn Thị Ngọc Ánh"; picking writing the
login name and the line saying whom it reaches; the invitation made; the
account marked as invited on the next opening; a reviewer refused the list; the
permission matrix giving it to admins alone; every screen still fitting a
phone. Mutations — nobody marked as a member, revoked, accepted, declined,
expired or other projects' invitations counted as open, accounts with no login
name offered, the list unsorted, the address sent along, a member invited
again, members of other projects refused, the marks or "đ" kept, the whole
phrase needed rather than each word, and, in builds, the route asking nobody,
a member offered, the search blind to marks, picking writing nothing — each
turned a test red.

## D146 — A project's menu on right-click

**The ask.** Right-clicking a project on the projects page should offer what
its `⋯` button offers: rename, archive, delete.

**What it is now.** The card in the grid and the row in the list both open, on
right-click, the same menu as their `⋯` button, headed with the project's name
because it opens wherever the pointer was. The list is built once
(`projectActions`) and rendered by both menus through `CardActionList`, as the
board's cards already do, so the two cannot drift. While either menu is open
the card's cover is outlined, or the row stays lit, so it is plain which
project it is about. Somebody who may change nothing about a project gets no
menu from either, and right-clicking it still gives the browser's own.

**What right-click no longer gives.** The browser's menu on the card's link —
"open in new tab" and the like — is replaced where a menu of ours appears.
Ctrl-click and middle-click still open a new tab. The board's video cards made
up for it with "Mở ở tab mới"; this menu holds exactly the `⋯` button's rows,
as asked.

**Tested.** Without E2E, at the user's word that small things need none:
Vitest with jsdom. The list: rename, archive and delete for full rights;
"Khôi phục" for an archived project; nothing the viewer may not do, and
nothing at all without rights; each action handed the project it was opened
on. The card and the row: right-click opens the menu named for the project
with the three rows, and picking one acts; the `⋯` button opens the same rows;
a project nobody may change opens nothing of ours. Mutations — an archived
project offered archiving, delete or edits without the right, rename handed
nothing, no right-click menu, an empty one, the menu unnamed, the card or the
row left unwrapped, the button dropping a row — each turned a test red.

## D147 — The administrator runs every project, on every screen

**The ask.** Right-click opened a menu on some projects and not on others.
Asked why, the answer was that the projects page decided from membership; the
user said "admin thì full quyền đi, ko cần thiết phải chủ sở hữu" — the
administrator has every right, whether or not they own the project.

**What it was.** Every route already treated an administrator of the
installation as the admin of every project, through `projectRolesOf`. Four
lists did not, and read the membership table alone: the projects page, which
drew no `⋯` and no right-click menu on a project the administrator had not
been added to; the upload rail's list of projects to upload into; the
dashboard's overview, which covered only the projects they had been made admin
of — and did not appear at all for an administrator added to none; and search
and activity, which hid internal work in a project they had been added to as a
client.

**What it is now.** The rule is written once, in the permission service, and
each of them comes through it: the single-project answer, a list form for the
projects page, the list of projects where someone may do a given thing (every
project, for an administrator), and the list of projects where someone is only
a client (never, for an administrator). The dashboard's own copy of the admin
and client-only rules is gone; it asks the permission service.

**What did not move.** The dashboard's queues — what is waiting on you — still
go by the roles a person was given in the projects they are in. An
administrator may act anywhere, and nothing waits on them because of it: the
line D144 drew at the client's stage. Notifications likewise still go to
members only.

**Tested.** With Vitest alone, as the user asked of small changes. The roles:
for a whole list of projects at once, a member's own and an administrator's
with the project's admin added, member or not. The lists: every project for an
administrator, by capability; a member's only where their role allows it; an
administrator never only a client. The projects page: an administrator may
rename and delete a project they were never added to, its admin still may, and
somebody who only makes things in it may not. The dashboard: an
administrator's overview counts every project, a project admin's only theirs,
and a client still named as an internal reviewer on a card is shown nothing
from internal review. Mutations — nobody raised, the admin role swapped in for
a member's own, the list form or the client-only list not raised, the
capability list skipping the projects an administrator is not in or ignoring
the capability, the projects page asking about nothing, the overview or the
dashboard's client-only rule read from membership again — each turned a test
red. The last needed a test of its own: a client still named on a card was the
only place that rule was visible.

## D148 — The client keeps what they asked changes on

**The ask.** A client asks for changes on a version; the team uploads a new
one; the old one vanishes for the client until the new one reaches them.
"Không ổn lắm" — the user proposed that the client keep seeing the version they
asked changes on, and be told it is being revised ("đang sửa") while the new
one has not passed internal review. Asked whether the client may go on
commenting on it meanwhile, the answer was yes.

**What it was.** Every client-facing check asked one question of the video's
newest version: is its status one a client may see? Once a new version was
uploaded it was the newest, it was in internal review, and the answer was no —
for the whole video. The card left the client's board, the link answered
"không tìm thấy", and the version they had been reviewing went with it.

**What it is now.** A client is shown the newest version that reached them.
While a newer one is with the team — in internal review, or sent back there —
that is the version they asked changes on: on their board, on the review page
and in the versions list, marked "Đang sửa" where its status would be, with a
line above the player saying the team is revising it and the new one will
appear when it is ready for them. They may comment on it, and the team is told
when they do: whoever uploaded the newest version, and whoever made the card,
get "Khách góp ý thêm". Nothing of the newer version reaches them — not its
number, its file, its size or its status — until it passes internal review,
when the card moves to it and both versions are in their list, as before. A
version an admin reopens after the client approved it reads the same way.

**A leak closed on the way.** "Superseded" counted as client-visible, whatever
the version had been before it was replaced. A cut the internal reviewers
turned down, then replaced, became visible to the client the moment its
successor reached them — in the versions list, and by its URL. Whether a client
has had a version is now read from the record of its hand-off: live at the
client's stage by its status, and replaced or reopened only if it was ever
handed to them. One rule, used by every door a client knocks on — the video,
one version, its files, folders, search and scripts — where the old one was
copied into eleven places.

**What did not move.** Nothing changes for the team, who see the newest version
as ever. A video nothing of which ever reached the client stays out of their
sight entirely. Their dashboard's queue of things to decide is unchanged: a
version being revised has nothing in it for them to decide.

**Tested.** The rule: what reached a client, by status and hand-off, for every
status; the version a client stands on, and when it is being revised. The
doors, with a client's session: the video and the version they asked changes
on open while the team revises, the newer version and its files answer 404, a
version replaced before it reached them answers 404, a video nothing of which
reached them answers 404; their comment on the version being revised is taken
and the team is told. The listings: a client's card stands on the version they
had, with its number, size and versions list and nothing of the newer one, and
moves on once the newer one reaches them; a version never sent is left out of
their list even when replaced; a video they never had is not on their board;
a reopened version reads as being revised; a folder counts the one being
revised and not one they never had; search finds it by the version they have.
The team is told of a comment on a version being revised and not of one on a
version still in front of the client. The capabilities: their own version is
not an old one to them, so the comment box stays; an earlier one still is; the
team's newest is theirs as before. The screen: "Đang sửa" on the card with the
line saying the team has it, the note above the player, and the card in their
queue among the changes they asked for. Mutations — every superseded version
the client's, a reopened one not theirs, nothing ever being revised, the video
judged by its newest version, files ignoring the hand-off, any version opening,
the client's list unfiltered, the card on the newest version, versions current
by the card's pointer, old judged by that pointer, folders counting what never
reached them, search by the newest, the team told of every client comment or
never told, the badge, the note, the queue and the card's line each ignoring
the revision — each turned a test red. The full E2E suite ran on top.

## D149 — A comment reaches whoever it concerns

**The ask.** "Bình luận chưa có thông báo nhỉ? Thêm thông báo cho các thành
viên liên quan đi nhé!" A comment told nobody; tell the members it concerns.

**What it was.** A comment rang the bell in two cases only: a client's first
answer in a review round ("Khách đã góp ý", to the internal reviewers and
whoever made the card) and, since D148, a client's note on a version being
revised ("Khách góp ý thêm"). A reviewer's note to the editor, the editor's
reply, a client's second comment, a guest's note on a share link — none of
them told anyone, so nobody knew to look.

**What it is now.** Every comment on a version is announced, once, to the
people it concerns:

- whoever uploaded the version, and whoever made the card;
- everyone who has already commented on that version. Comments are flat, with
  no threads, so a version's comments are one conversation, and a reply
  reaches the person it answers;
- whoever the version is waiting on: its internal reviewers while it is in
  internal review, its client reviewers while it is with the client. They are
  found as they were when told it was waiting on them, so a card that names
  nobody asks everyone holding the role — and, at internal review, the
  project's admins, who may decide there;
- on a client's first answer in a round, the internal reviewers too, as
  before: that answer stopped the auto-approval clock;
- on a version being revised, whoever uploaded the newer one, where the work
  now is. D148 did this for a client's notes; it now holds for anyone's, since
  a note on the old cut matters to whoever is making the new one.

The line in the bell, and the toast, say who wrote on which version of which
card, and quote the comment on one line, cut at 100 characters:
`Lan bình luận về v2 của "Phim quảng cáo": “Cắt ngắn đoạn mở”`. The title
says what it is: "Bình luận mới" from the team, "Khách bình luận" from a
client, "Khách đã góp ý" for a client's first answer (still ending on the
clock being stopped), "Khách góp ý thêm" on a version being revised, "Góp ý
qua link chia sẻ" from a guest, who is named by the name they typed. It opens
the version commented on.

**Who is never told.** Nobody hears of a comment they could not read. An
internal note never reaches a client, even one already in the conversation; a
client hears nothing of a version never handed to them, even one they wrote on
before they became a client; someone who has left the project hears nothing.
As with every notification, the author is not told of their own comment, a
project mute silences it, and one comment tells one person once.

**Judgement calls.**

- One notification per comment per person, sent from one place. The two old
  cases moved into it rather than running beside it, so a client's first
  answer tells the internal reviewers once — not once as an answer and again
  as a comment. `recordClientResponse` now only stops the clock, and says
  whether it did.
- Viewers are not told: they neither made the work nor are asked to review
  it. Nor is the installation administrator, unless a rule above names them —
  D147's full rights are what they may do, not a feed of every comment in
  every project.
- A client reviewer is asked while the version waits on them. Once they have
  answered, a later note reaches them through the conversation if they wrote
  in it, as it would anyone.
- Editing, resolving or deleting a comment tells nobody.

**What did not move.** The comment itself: written, stored and shown as
before, and a notification that fails is logged rather than failing it. The
workflow's own notifications — submitted, sent to the client, approved,
changes asked — are as they were.

**Tested.** Against a real database: the version's uploader and the card's
maker are told, each when they differ, and so is everyone already in the
conversation; the internal reviewers in internal review and the client
reviewers in client review — and, on a card that names none, everyone holding
the role, with the project's admin at internal review; never the author, nor a
viewer. A client is never told of an internal note though in the conversation,
nor of a version never handed to them though they wrote on it, nor asked once
they have answered; someone who left the project is not told. A client's first
answer goes to the internal reviewers with the clock note; a later one reads
"Khách bình luận"; a note on a version being revised, the client's or the
team's, reaches whoever uploaded the newer one, a reopened version reads the
same, and neither holds once the newer version reached the client. A guest's
comment is announced under their name with no actor; a retry tells nobody
twice; a long comment is quoted on one line, cut short. Through the routes,
with a session: a member's comment, a client's first answer in a round driven
through the workflow, and a guest's comment on a share link. Mutations — the
internal-note or the never-sent filter dropped, people who left told, the
conversation, the uploader or the maker left out, internal or client reviewers
never asked or asked at every stage, a card naming nobody asking nobody at
either stage, the first answer kept from the internal reviewers, the reviser
never told, revising whatever the newer version's state, a reopened version
not revising, the newer version never found, the author told of their own
comment, a retry told again, the team's, the first answer's, the revising and
the guest's wording each swapped, the quote across lines or never cut, the
clock note dropped, either route announcing nothing, the route dropping the
first answer or calling a client the team — each turned a test red.
The full E2E suite ran on top.

## D150 — Default reviewers, hidden for now

**The ask.** The "Người duyệt mặc định" section in a project's settings: "ẩn
đi, chưa cần".

**What changed.** The section is gone from the settings tab, and the page no
longer hands the tab the defaults. Nothing else moved. Each card still names
its reviewers in its own settings; a card that names nobody leaves each stage
to everyone holding the role, which is where new content starts on a project
that never saved defaults; and the server is as it was — the project still
stores defaults, and an upload still takes any saved before the section was
hidden.

**Judgement call.** Hidden, not removed. Defaults saved earlier keep applying,
out of sight now; switching them off as well would change how uploads work,
which was not asked. Bringing the section back is reverting the commit that
hid it.

**Tested.** The settings tab renders without the section, its two pickers and
its button, and with the tags and the project's own section; a mutation
putting the heading back turned it red.

## D151 — The board is not grouped unless asked

**The ask.** The "Không gắn kịch bản" heading over the board: "bỏ đi vì giờ ko
cần theo kịch bản nào nữa".

**What it was.** D141 let work start without a script but kept the board
grouped by script unless asked otherwise, gathering everything made from no
script under one "Không gắn kịch bản" heading. With scripts no longer how work
starts, that heading sat over most boards and said nothing.

**What it is now.** The board is not grouped unless asked: its cards sit under
the board's own count, as they always did under "Không nhóm", which now leads
the menu. "Nhóm theo kịch bản" is still there for a project that keeps its
work with its words, and grouped that way the loose files still share the one
heading. A grouping the URL names but the board does not know is shown, and
now labelled, as no grouping.

**Judgement call.** The default changed rather than the heading going: a board
grouped by script with its loose files under no heading would read as if they
belonged to the last script above them. Nothing about scripts themselves
changed — uploading, reviewing, and starting work from one are as they were.

**Tested.** The board, rendered: no heading about scripts and the plain count
by default, with the menu saying "Không nhóm"; grouped by script when asked,
the loose files under "Không gắn kịch bản"; an unknown grouping shown and
labelled as none. Mutations — the default back to script, an unknown grouping
labelled as script, the loose files' heading dropped — each turned a test red.
The E2E spec for uploads with no script now checks the plain board by default
and the one heading when grouped by script, and passes.

## D152 — A deleted version keeps its place in the history

**The ask.** The version history read v3 then v1 once v2 had been deleted: "V2
bị xóa thì hiện đã xóa nhé, chứ v1 xong đến v3 thì hơi kỳ".

**What it was.** Deleting a version marks its row deleted and keeps its number
taken, so the next upload is v3 rather than a second v2. The history listed
only what remained, so the number simply went missing, and the picker's count,
v3/2, said the same thing the other way round.

**What it is now.** A deleted version is listed where it stood, "v2 · Đã xoá"
with when it went, and cannot be opened; the count includes it, v3/3. Nothing
of it is shown but its number and that time: its file, comments and decisions
stay out of reach, as before.

**Judgement call.** A client is shown a deleted version only if it had reached
them. One the team kept to itself and then deleted stays as unknown to them as
every version they never had, so a client's history can still skip a number —
the privacy D148 holds. The versions API the mobile app reads is unchanged.

**Tested.** Against a real database: the deleted version is listed by number
and time while only what remains can be opened; a client is told of a deleted
version that had reached them and not of one that never did. The picker,
rendered: the deleted version between its neighbours, marked, and not to be
opened while the others still are; counted in the history's length; and the
list as before on a card nothing was deleted from. Mutations — a client told
of every deleted version or of none, deleted versions never found, one that can
be picked, the count without it, deleted versions put last, the mark dropped —
each turned a test red.

## D153 — A comment says who can read it

**The ask.** "Bình luận thêm tag đâu là công khai đâu là nội bộ nhé."

**What it is now.** Beside each comment's time, the team sees who can read it:
"Nội bộ" with a lock, "Công khai" with a globe — the composer's own words and
icons for the two it offers — and "Khách" for the client's conversation.
Hovering says who that is: only the internal team; the client reviewers but
not a share link; or anyone with a public share link as well.

**Judgement calls.** Three tags, not two: a client's comment, and a note the
team sends into the client's thread, are neither internal nor public — they
never appear on a share link — and calling them either would mislead. The
tags are for the team only, the same people the composer's audience picker is
for: a client and a guest on a share link only ever see what is meant for
them, where a tag would say nothing. The third was "Với khách" at first;
"Khách thôi" — the one word.

**Tested.** Rendered: each audience with its word, its hint and its own mark;
nothing said when the reader only sees their own; every comment in the list
tagged as its own. Mutations — tags shown to everyone, the list not passing the
choice on, the client's thread called public, the hint dropped — each turned a
test red.

## D154 — A script link is a card that opens somewhere else

**The ask.** "Link kịch bản" on the board's right-click menu, beside "Tải nội
dung lên" and "Thư mục mới": "nó cũng giống như 1 asset bình thường nhưng chỉ
là 1 đường link, ấn vào asset link đó thì nhảy sang tab mới".

**What it is.** A card with an address and no file. It sits on the board like
any other — in a folder, dragged between them, renamed, tagged, archived,
deleted — tagged "Link" and captioned with the site it points at, and a click
on it opens the address in a new tab, handing that page nothing of this one:
no `window.opener`, no referrer. Its menu opens or copies the address and edits
its name and address; it has nothing to download, revise, review or score, so
none of that is offered. It is added from the board's own menu, "Link kịch
bản…", by anybody who may add content, into the folder being looked at. An
address typed without `https://` gets it, and a link left unnamed is named
after its site.

**How it is kept.** On the card, as `link.url`, with no versions — and having
no versions is what keeps the rest of the app away from it. A client never
sees one: their board and a card's own route go by versions that reached
them, and a link has none. No review queue, dashboard count or notification
meets one. Only http and https addresses are taken, at most 2,048 characters,
so a card can never put a `javascript:` or a `data:` address behind something
people click; the server checks, whatever the dialog sent.

**What had to learn about it.** The clean-up of abandoned uploads deletes any
card that has gone an hour without a version, which a link does by design: the
first nightly run would have taken every link on the server. Both places that
discard empty cards now leave links alone, and the script's step moved into a
function with tests of its own. Grouping the board by status only placed cards
that have a status; links get a "Link" group of their own rather than
vanishing.

**Judgement calls.**

- A card rather than a record of its own: folders, moving, dragging, tags,
  archiving, deleting and the client's privacy all came with it.
- The team's only. A script link is how the team keeps its working document to
  hand; showing one to a client would need a way of sending it, which a link
  does not have.
- Not in the global search, which finds work by its versions; the board's own
  search finds a link by its name.
- The mobile app was not changed, and will show a link as a card with nothing
  to open.

**Tested.** Through the routes, against a real database: a link is added with
its name and its site and no version, and the log says what it is; a
`javascript:`, a `data:` and an `ftp:` address, one with no scheme and one past
the length limit are each refused; somebody who may not add content is refused;
a client is shown none on their board and a 404 by its own address; a new
address is kept and logged, and refused on a card that holds a file; whoever
added one deletes it whole; the clean-up of abandoned uploads, and discarding a
card by name, leave a link alone and still clear an upload that never
finished. Rendered: the card opens its address in a new tab with neither opener
nor referrer, says "Link" and its site, has no version number, unfinished-upload
notice or review stage, and offers open, copy, edit, move and delete but
nothing a file has; its menu opens the address; the dialog puts `https://` on an
address typed without it, names a link after its site, edits a name and an
address, and sends nothing without an address; the board's menu offers it to
whoever may add content and to nobody else; grouping by status keeps links
under "Link". Mutations — any scheme or any length taken, the address never
stored, an address put on a file's card, a new one never kept, either clean-up
taking links, the board never told, the log calling it content, a new address
not logged, the card opening in the same tab or handing over its opener, no way
to open it from the menu, a link offered a new version, a review stage drawn on
it, the board never offering it or offering it to anybody, links dropped when
grouped by status, an address taken as typed, a link called a video — each
turned a test red. E2E: a link added from the board's menu opens in a new tab,
and a client on the project sees no card; the full suite ran on top, where the
board menu's list gained its new row.

## D155 — Dropping files into a project, heard on the whole window

**The ask.** "Nếu đang ở trong 1 dự án rồi, thì cho phép kéo thả asset từ ngoài
vào nhé." And then, of the dialog a dropped or picked file opens: "nó bị giật
giật, có thể cho thêm loading, xong ok rồi hiện lên cũng được".

**What D074 left.** Dropping files was removed after three versions that each
passed their test and failed in front of the user. The drop zone was one region
under a full-screen invitation, so a drop a few pixels off landed on nothing,
and nothing then took the invitation down; and the test fired its events at
that region, the one path that worked.

**What it is now.** On a project's screen, files dragged in from the computer
can be let go anywhere — the header, the tabs, the board, a card. The page
listens on the window, so there is no region to miss. One file opens the same
dialog the picker does, where it is named and filed under a script if it came
from one; several go up at once, each a card of its own. Either way they land
in the folder being looked at, which the invitation names. Files the app does
not take are refused in one message, in Vietnamese now, and an old `.doc` gets
the message that says how to save it as `.docx`.

**The invitation cannot stick.** It shows while the browser keeps reporting
the drag, and goes the moment the files are dropped, the moment the drag
leaves the window, and otherwise a second after the browser last reported it —
`dragover` comes every 350 ± 200 ms while anything is held over the page, so a
drag called off with Escape, which tells the page nothing, ends the same way.
It never takes a pointer event itself, so it cannot be what a drop lands on.

**What it leaves alone.** A card on its way to a folder carries the board's own
type and no files, and stays a move (D030). Behind an open dialog, or for
somebody who may not upload, a dropped file is caught — the browser would
otherwise open it in place of the app — and nothing more. A file input still
takes a file dropped on it, as browsers let it.

**The dialog opens once, whole.** A chosen video's header is read before
anything opens — up to 2.5 MB, its last two megabytes searched for `moov`. That
read used to run while the dialog was opening, which is the stutter, and its
answer arrived after the dialog had taken its initial state, so a `.mov` or an
HEVC file was never warned about when it came from the picker or a drop. The
file is now read first and the dialog opens with the answer in it. And the read
itself was the one-to-two-second wait: the search decoded every four bytes it
passed into a string, two million times, which a browser does slowly. It
compares bytes now — seven milliseconds where it took a quarter of a second in
Node. After a drop, the box that invited it turns at once into "Đang đọc
tệp…" with a spinner and the file's name, and the dialog takes its place; after
a pick, the same box shows only for a read slow enough to notice.

**On the way.** A single file chosen through the upload dialog — from the
picker as well as from a drop — went to the top of the project even with a
folder open, while several always went into it. New assets now go where the
board is looking either way; a new version stays on its card, wherever that
is filed.

**Tested.** The drop, rendered: files invite the drop the moment they are over
any element; a drag picked up over one element and let go over another is
taken, and takes the invitation with it; leaving the window takes it at once,
crossing from one element to another does not; it goes once the browser stops
reporting the drag; a card's drag is left to the board; a page that takes no
uploads, or a dialog over it, catches the file and takes nothing; a file input
fills itself. The read: nothing opens until it is done, and then with what it
found; a quick read says nothing, a slow one names the file until it is done,
and a dropped file is named at once; a file that cannot be read still goes on;
an index written last, behind three megabytes of media, is found in well under
a tenth of a second. Mutations — a card's drag taken for
files, the drop refused, the invitation outliving the drag, leaving the window
unheard, every crossing taken for leaving, drops behind a dialog taken, files
taken by a page that takes none, a file input robbed of its drop, the browser
left to open the file, the invitation left up after the drop; the reading named
at once or for ever, named after a quick read, a drop read in silence, an
unreadable file stopping everything, what the read found thrown away, the
search decoding text again — each turned a test red. E2E, in
a browser, with real files in a real `DataTransfer`, each drag picked up over
one part of the page and let go over another: an image dropped across the
header, the tabs and the board goes up through the dialog; a `.mov` opens the
dialog already saying it will be copied; two files dropped inside a folder go
up into that folder; a drag carried out of the window, or called off, takes
its invitation with it and uploads nothing. The card-drag guard from D030 now
looks for this invitation and this refusal. The full suite ran on top.

## D156 — Grouped by day, and no longer by script

**The ask.** Of the board's "Nhóm" menu: "bỏ theo kịch bản, thêm theo ngày".

**What changed.** "Nhóm theo kịch bản" is gone, with the code behind it — the
group a script headed, "Làm ở nơi khác" and "Không gắn kịch bản" on the board.
"Nhóm theo ngày" takes its place in the menu: cards grouped by the day they
were made, newest day first, or oldest first when the board is sorted oldest
first, and within a day in the board's own order. The days are Vietnam's, as
every date in the app is, so a card made at 01:30 belongs to that morning and
not to the evening before, as UTC would have it. A day is headed "Hôm nay",
"Hôm qua", or the date in full — "Thứ Ba, 20/10/2026" — with its count.

**Judgement calls.**

- The day a card was made rather than the day it last changed: a card that
  moved between groups every time somebody renamed it would be hard to find.
- "Hôm nay" and "Hôm qua" belong to the reader's clock, which the server does
  not have, so the page is drawn with dates in full and the words replace them
  once it is in the browser — the same split `RelativeTime` keeps.
- Every group heading is now the small label tag and status groups had; the
  larger heading existed only for a script's name.
- A link that still asks for the script grouping gets the board ungrouped, as
  any grouping the board does not know does (D151).

**Tested.** The day helpers: Vietnam's day either side of UTC's midnight, an
unreadable date, today, yesterday and the full date, and only the full date
without a clock. The board, rendered: the menu offers none, by day, by tag and
by status and nothing by script; cards land under "Hôm nay", "Hôm qua" and the
full date, newest first, and oldest first when so sorted; an old script link
shows the board ungrouped. Mutations — asking for days doing nothing, oldest
first always or newest first always, UTC's day, no "Hôm qua", "Hôm nay" guessed
on the server, the menu without days — each turned a test red. The E2E spec for
uploads with no script checks the day grouping and the old link in a browser.

## D157 — Deleting an account hides it

**The ask.** "Trang admin cho phép xóa người dùng (chỉ là ẩn nó đi thôi nhé,
thêm flag is_delete cũng được)".

**What it does.** Every row on the administration screen but the
administrator's own has "Xoá", which asks first. Deleting marks the account —
`deletedAt` and `deletedBy` on its user record — and erases nothing. From that
moment:

- it is signed out everywhere, browser and app alike: its sessions are
  removed, and a session it still holds is refused on its next request, before
  the copy cached in its cookie would have run out;
- it cannot sign in again — by login name, by an old address, or straight
  after a sign-up — because Better Auth is refused a session for it, and the
  form says what it says to a wrong password, which is all a stranger should
  learn about an account;
- it is gone from the accounts here, from every project's roster and from the
  invitation picker; inviting it by name is refused, and invitations still
  open to its name are revoked;
- its memberships are suspended rather than removed, so its roles are there to
  give back, and like any suspension that takes it off every card's reviewer
  list, so nothing waits on somebody who is gone.

What it did keeps its name: its comments, its uploads, and the log, which
records the deletion too.

**Guards.** An administrator cannot delete their own account, which would end
the session doing it, nor the last administrator. A deleted administrator
administers nothing and is not counted as one who remains — whether the next
one is being demoted or deleted.

**Judgement calls.**

- `deletedAt` rather than a bare `is_delete`: the same flag, carrying when, as
  the app's other deletions (cards, versions) are kept.
- No project's last-admin rule is asked when an account goes: an installation
  administrator runs every project (D147), so none is left without somebody who
  can.
- No "restore" yet. The account and its memberships are all still there, so
  giving one back is clearing the mark and reactivating the memberships — a
  button for it when it is wanted.
- The mobile app was not touched; a deleted account's session there ends with
  the rest.

**Tested.** Against a real database and Better Auth: a deleted account's
sessions are gone, its bearer token finds no session and it cannot sign in; a
session it still held is refused at once, with nothing removed but the mark; it
is missing from the accounts and the log names the deletion while its name
stays on what it did; its memberships are suspended with their roles and it is
off the cards it reviewed, off the roster and the invitation picker, cannot be
invited, and its open invitations are revoked; an administrator cannot delete
themselves or the last administrator, a deleted one is no administrator and is
not counted as one remaining; a second deletion finds nothing; only an
administrator may ask. The screen: "Xoá" on every row but one's own, a dialog
that says what goes and what stays before anything is sent, and nothing sent
when called off. Mutations — a deleted account signing in, its sessions left
open, a held session living on, still listed, left in its projects, still on a
roster, still offered or invited, its invitations left open, an administrator
deleting themselves, a deleted administrator counted or still one, the last
administrator deleted, anybody allowed to delete, "Xoá" on one's own row, a
deletion without asking — each turned a test red. E2E: an administrator deletes
a signed-in person, who is sent to sign in on their next page and refused
there with the words a wrong password gets, while the record stays in the
database; the full suite ran on top.

## D158 — A deleted account can be given back

**The ask.** "Thêm nút khôi phục tài khoản đã xoá nhé."

**What it does.** Below the accounts on the administration screen, folded away,
is "Tài khoản đã xoá" with their number: each deleted account, when it went and
who deleted it, most recent first, with "Khôi phục". Asked first, restoring
takes the mark off, so the account signs in again with its old password and is
listed again; the memberships its deletion suspended are active again with the
roles they had; an administrator is one again. The log records it.

**What does not come back.** Invitations the deletion revoked, which can be
sent again, and the account's place on cards as a named reviewer, which
nobody kept a record of — the work has moved on since in any case. The dialog
says both, and says when administrator rights come back with the account.

**Judgement call: only the deletion's own suspensions.** Deleting an account
now marks each membership it suspends. A membership a project's admin had
suspended before the account went stays suspended when it comes back: lifting
it would undo somebody else's decision. An account deleted before the marker
existed comes back with its memberships still suspended, for its projects'
admins to reactivate.

**Tested.** Against a real database and Better Auth: a restored account signs in
with its old password, is listed again and not among the deleted, and the log
names the restoring; the memberships its deletion suspended are active with
their roles and the marker gone, while one suspended beforehand stays
suspended, and the roster shows it again; the deleted are listed most recent
first with who deleted them; an administrator is one again; an account never
deleted is not restored; only an administrator may ask. The screen: the deleted
listed apart with when and by whom, a dialog that says what comes back and what
does not before anything is sent, and no such list when nobody was deleted.
Mutations — the mark left on, the projects not given back, every suspension
lifted, the deletion's suspensions unmarked, the marker left behind, the oldest
first, nobody named as the deleter, an account never deleted restored, anybody
allowed to restore, a restore without asking, admin rights given back unsaid —
each turned a test red. E2E: the person deleted in the deletion spec is given
back from the folded list and signs in with their old password.

## D159 — An open project brings in what others change

**The ask.** "Khi đang ở trang dự án thì thêm auto polling để nhận được thay đổi
của dự án nhé."

**What it does.** While a project's page can be seen, it is drawn again from the
server every ten seconds: a card someone added, a version reviewed, a
comment, a folder moved arrive without a reload. Coming back to its tab draws
it at once, since it may be minutes old by then; a hidden tab asks nothing.
Drawn again rather than patched — the server already knows how to draw the
page — so what the person has typed or chosen on it stays as it was.

**Judgement calls.**

- Not as it opens: the page was drawn a moment ago, and asking again then is a
  second render for nothing. `useVisiblePoll` takes `atStart: false` for this;
  the bell and the invitations keep asking as they open.
- Not under somebody's hands: while a dialog, a confirmation or a menu is open,
  or a card is being dragged, the turn is skipped and the next one catches up,
  so nothing moves while it is being used.
- Ten seconds — fifteen at first, then "để 10s thôi nhé" — between the
  bell's twenty and the four the page already uses while an upload is
  processing, which goes on as it was.

**Tested.** The poll: no ask as the page opens, then one an interval, and one at
once on coming back to the tab. The project: drawn again once an interval and
not as it opens; waiting while a dialog, a confirmation, a menu or a dragged
card is open and catching up after; not held up by a card lying still; stopped
in a hidden tab and drawn at once on return. Mutations — drawn as it opens,
drawn under somebody's hands, a drag not waited for, the first ask never
skipped, no ask on coming back — each turned a test red. In a browser, once: a
card one person added appeared on another's open board fifteen seconds later,
with no reload (at the first interval of fifteen).

## D160 — A client's account opens what it starts to the team

**The ask.** "giờ tài khoản có thêm 1 cái đó là admin có thể đánh dấu đâu là tk
khách hàng, mọi dự án mà khách hàng tạo thì mọi người đều có thể xem được và
tải về được nhé" — and, asked who "mọi người" is, every account but the other
clients'.

**What it does.** An administrator marks an account as a client's: ticking
"Đây là tài khoản khách hàng" as it is made, or "Đánh dấu khách hàng" on its
row afterwards, and "Bỏ đánh dấu khách hàng" to take the mark off. The row
says "Khách hàng", and each change is a line in the audit log. Every project a
client's account starts is then open to every account that is not a client's:
on their projects page with a "Khách hàng" label, open to watch, and every file
in it downloadable — with nobody invited. Other clients see none of it: it is
not listed for them, and asked for by id it is a 404, unless they are invited
like anybody else.

**How.** In one place. `effectiveRoles` in the permission service adds the
project's viewer role ("Người xem") for somebody a client's project is open
to, the way it already adds the project's admin role for an administrator of
the installation (D147). The single-project answer and every list — the
projects somebody can open, those where they may do one thing, those where
they are only a client — come through it, so the projects page, search,
activity, the project and video pages, the stream and the download agree
without each being told.

**Judgement calls.**

- "Mọi người" is every account that is not a client's — asked, and answered:
  clients do not see each other's projects.
- Watching and downloading is the viewer role that already existed, not a new
  one: it sees every version and the activity, and cannot comment, upload,
  review or change anything — except putting tags on, which every role that
  opens a project may (`BASE_VIEW`). The card menu offers no upload to it.
- On top of what somebody holds there, never instead: an account that is not
  a client's and was added as a client reviewer views the project whole, as
  the rest of the team does, rather than less for having been invited.
- Live from the mark rather than stamped on the project: marking an account
  opens what it started before as well, and taking the mark off closes all of
  it again; the project's own members keep their places either way.
- A client's account that is deleted (D157) leaves its projects open: what it
  sent in is still the team's to use.
- Opened to, not a member of: nobody is notified about it, put on its roster,
  offered as a reviewer or given its queue for being able to open it — as an
  administrator of the installation is not counted either.
- The mark and the administrator flag are independent; an administrator holds
  every project already and is given nothing more.
- Not the account holder's to set. Better Auth takes only the fields it is told
  of, and it is not told of this one, so sign-up and update-user drop it.
- The mobile app was not touched.

**Tested.** Against a real database: a client's project is open to an account
that is not a client's, as its viewer; closed to another client, as a 404;
its creator and an administrator get what they had and nothing more; the
team's own projects stay closed. The viewer may watch and download — the
check the stream and the download make — and may not comment, upload, review
or change it. It is listed on their projects page, labelled a client's, and
counted where they may watch but not where they may upload. Somebody added to
it is never given less than somebody who was not. The mark is followed live,
for projects started before it too, and a deleted client's projects stay
open. Marking: at creation and afterwards, each a line in the log, a repeated
ask writing nothing, an unknown account refused, through the routes only by an
administrator, and never by sign-up or update-user. The screen: the label and
the toggle on the rows, the tick in the new-account dialog, the label on
project cards and list rows. Mutations — nothing ever open, open to other
clients too, openness never becoming a role, a page of projects or a list
ignoring it, a member given less than a non-member, an administrator given the
viewer too, a deleted client's projects closing, never labelled, asked twice
and logged twice, the log saying the opposite, made without the mark, an
unknown account marked silently, either route forgetting the mark, the row or
the dialog sending the wrong thing, a label missing or on every card — each
turned a test red. E2E: an administrator makes a client's account; it starts a
project and uploads a file; somebody on the team who was never invited finds
it labelled, opens it, is offered no upload and downloads the file; another
client finds nothing and is refused by id; with the mark taken off, the
teammate is refused and the client still has it. The full suite ran on top.

## D161 — The client label is for the team

**The ask.** "nếu khách xem thì ko cần thấy tag này … còn mọi người khác thì vẫn
thấy nhé" — about the "Khách hàng" label on a project's card.

**What it does.** The label says why somebody who was never invited can see a
project (D160), which only the team needs to know. An account marked as a
client's no longer sees it: not on the projects it started, nor on another
client's it was invited to, in the grid or in the list. Everybody else sees it
as before, its tooltip included.

**How.** The server decides it for whoever is looking, as it already decides
what they may do to each project: the projects page and the rows "Tải thêm dự
án" brings in say who is looking, and a client is given no label. A caller
that does not say who is looking gets none either, as it gets no edit or
delete — the project's own route is one, and nothing it feeds shows the label.
Starting a project answers with no label too: the one reading the answer made
it, and is either a client or somebody whose project is not a client's.

**Judgement calls.**

- A client is an account an administrator marked as one (D160). Somebody who is
  not marked and was invited as a client reviewer is the team here, as in D160,
  and sees the label.
- Only the label changes: who may open what, and what a client may do there,
  are as D160 left them.

**Tested.** Against a real database: the team and an administrator are shown the
label; the client that started the project, another client invited to it and a
client whose session carries Better Auth's id are not; nor is anybody when the
server is not told who is looking; starting a project answers with no label,
while the team sees one on it. Mutations — the label for whoever looks, for
nobody, when nobody says who looks, hidden from its creator alone, given on
starting a project, a client known by one of its ids only — each turned a test
red. No E2E for a label; the D160 spec's check that the team sees it is
unchanged, and was not run again.

## D162 — Transcoding can be switched off

**The ask.** "thêm vào trong env 1 biến để bật tắt transcode nhé, t đang muốn
tắt transcode đi" — and, asked what then becomes of a video that is not H.264
in an MP4, which until now played only from the copy the worker made: stream
the original as it is.

**The switch.** `TRANSCODE`, on by default so no other installation changes
under it. Off, nothing is transcoded and every video is streamed as it was
uploaded. An H.264 MP4 plays everywhere, as it always did. A MOV, a WebM, HEVC,
AV1 or VP9 plays wherever the viewer's browser decodes it — Chrome, Edge and
Safari take most MOV and WebM files; HEVC and AV1 depend on the browser and the
machine — and can be downloaded where it does not. `LIGHTER_COPIES` is read
only while it is on.

**How.** Decided where a version is written rather than where it is read, as
the lighter copies are (D135). An upload made while it is off is finished on
arrival with nothing queued, and marked as streamed from its original: the
shape a version uploaded before D138 already has, which the player, both
stream routes, the cards and the mobile app all play without being told
anything new. The worker, with it off, runs no ffmpeg; what was queued before
the switch is finished the same way when it comes round, so nothing waits for
a copy that will not come.

**Judgement calls.**

- Streamed, not refused — asked, and answered. The other way was to accept
  only H.264 MP4 while it is off.
- A version that has a copy already keeps playing it rather than its
  original: the copy plays everywhere, and it was paid for.
- A copy that failed before the switch stays failed and says so: its original
  is what ffmpeg could not read, and the way out is still a re-export.
- Turned back on, what was uploaded meanwhile is not queued by itself, or the
  worker would take on all of it at once and each version would stop playing
  until its copy was made. `pnpm backfill:playable-copies` queues them when
  wanted, and refuses to run while the switch is off, when the worker would
  only put each one back.
- Posters, waveforms and the read of a file's codec are not transcoding, and go
  on as before.
- Said wherever it shows. The upload dialog no longer promises an H.264 copy
  while it is off, but says the original is what plays and where it may not.
  The admin worker page says the worker is off and only clears its queue, and
  flags a worker still running the other setting. The player's message for an
  original this browser cannot decode now advises downloading it or exporting
  an H.264 MP4, which is right either way; it used to promise a copy on a
  second upload.
- The E2E server and the worker it starts are pinned to it on, as they are to
  the lighter copies, so a developer's `.env` with it off does not fail the
  suite.
- The mobile app was not touched; it plays what the server says is streamed
  from its original.

**Tested.** Through the environment, in a file of its own: an H.264 MP4 and an
HEVC file and a QuickTime file are each finished on arrival with nothing
queued, streamed from their originals — what both stream routes serve is the
original itself; a version queued before the switch is finished by the worker
with nothing made, though its source would encode; the admin page describes
the worker as off and finds it agreeing. The worker asked directly: a master
no browser is trusted with is streamed as uploaded, a playable one's lighter
copies are dropped, one with a copy keeps it, an abandoned claim is taken back
the same way, a failed copy is left alone, and the heartbeat says it is off.
The rules, and the upload dialog's words for both settings, read in the
server's terms by the board's reader and by the dialog's own picker.
Mutations — the upload queueing, waiting for a copy, or never reading the
switch; the worker transcoding, draining without streaming the original,
dropping a copy it had, or never reading the switch; the heartbeat, the rules
or the admin page ignoring it, or the page describing the old job; the notice,
the reader or the dialog ignoring it, or the reader keeping the first answer
it saw — each turned a test red. The three lines carrying it from the page to
the board and its dialog are checked only by the type checker: each survived
its mutation. E2E with the default, unchanged.

## D163 — A card being uploaded says so, and only its sender sees how far

**The ask.** A card whose upload had not finished was drawn red — "Tải lên
chưa xong", and underneath that no version had been saved — "trạng thái kiểu
này dễ gây hiểu nhầm là lỗi, sửa lại cho t", "lúc đang tải mà hiển kiểu này thì
chết dở". Then: "chỉ cần hiện % ở người tải lên thôi, người khác thì hiện đang
tải lên là được".

**Why it looked like that.** A card is made the moment its upload starts, and
given its version only once the last byte is in and the file has been read. In
between it had no version, and a card with none was listed as unplayable — the
failed state — for exactly as long as the upload was going well. The board
redraws itself every few seconds (D159), so everybody in the project saw it.

**What it does.** While the file goes up the card says "Đang tải lên…", in the
grey of any other wait. The person sending it sees how far it has got —
"Đang tải lên 37%", and a bar along the foot of the picture — from their own
browser, which knows to the byte. Everybody else sees only that it is on its
way. With every byte in it says "Đang xử lý…" until the version appears. An
upload that stopped — cancelled, refused, or gone quiet — says "Tải lên bị gián
đoạn" in amber rather than red, with the way on: upload into the card again,
or delete it. A card whose upload is long forgotten says "Chưa có tệp". A
version that cannot be played is still red: that is a fault in the file.

**How.** The server lists each card without a version with the state of its
newest upload session — uploading, processing or interrupted — and never a
percentage, so nobody but the sender can show one. The sender's browser tells
the board how far each of its own uploads has got, by card, through a context
the cards read; the upload learns which card it fills from the answer that
opens its session, since that is when a new card is made.

**Judgement calls.**

- Gone quiet is stopped. A closed browser leaves its session reading
  "uploading" until it expires a day later, so one that no chunk has reached
  for ten minutes is called interrupted. Ten and not two: a chunk is several
  megabytes with three in flight, and calling a slow upload stopped is the
  mistake this undoes. A server reading a finished upload is given thirty.
- The sender's own word beats the server's: their browser knows to the byte,
  and a board drawn a few seconds ago may not. A send that fails shows as
  stopped on the sender's card at once, as their upload panel already says.
- Amber, not red, for a stopped upload: nothing is wrong with the file, it
  never all arrived.
- No index for the lookup: sessions expire a day after they open, so the
  collection holds a day of uploads at most.
- A new version on its way changes nothing on a card that already plays.
- The mobile app was not touched; it reads the card as a wait now rather than
  a failure, and ignores the new field.

**Tested.** The state from a session: going however slowly, gone quiet,
expired, being read, finished, read for too long, cancelled or expired or
refused, and none. Against a real database: a card being uploaded is a wait;
it has stopped once quiet too long, or cancelled; it is being read once every
byte is in; it goes by its newest upload; it says nothing once it has a
version; it has nothing coming with no session; and a link has no upload. The
card: the sender sees the percentage and the bar, everybody else only the
words; the sender's word beats an older one from the server; being read;
stopped, in amber, with the way on; no file; stopped at once when the send
fails there; a version that cannot play still red on the picture and under it,
and one still processing still a wait. The upload says which card it fills
from the moment the server made it. Mutations — a quiet upload never
stopping, an expired one going on, reading never stopping, a finished upload
read as stopped, a cancelled one as going, the board never asking or calling a
stopped upload a wait, the oldest upload winning, the sender's or the
server's word ignored, a failed send read as going, everybody shown the
percentage or the bar, a stopped upload in red on the picture or under it, a
failed version shown as a stopped upload, the panel forgetting the first
upload, the upload never learning its card — each turned a test red. The line
that hands the sender's uploads to the board is checked only by the type
checker, and survived its mutation. No E2E, being a change to what a card
says.

## D164 — Media is streamed without `Readable.toWeb`

**The report.** The production log, over and over: `TypeError: Invalid state:
Controller is already closed`, code `ERR_INVALID_STATE`, each one followed by
the same error as an `uncaughtException`.

**Why.** Every file the app serves — a video or its copies, a sound, a poster,
a waveform, a download — went out through `Readable.toWeb`, Node's adapter from
a file stream to a response body. That adapter hands on each chunk the file
stream emits without asking whether the response is still open. A video player
abandons requests constantly — a seek, a change of quality, a closed tab — and
when a chunk is already on its way as it does, the adapter enqueues it into a
stream that is closed. The enqueue throws, from inside a stream event, where
nothing can catch it. It is a known bug in Node (nodejs/node#62773, still open;
the other half of it, #54205, was fixed), and the adapter in the Node this was
checked on, 24.18, has no guard against it.

**What it does.** The file is turned into a response body by a few lines of
our own: a chunk is handed on only while the response is open, the file stops
being read the moment the client goes away or the response is cancelled, no
more than one chunk is read ahead of the client, and a file that fails or stops
short fails the response instead of leaving it hanging.

**Judgement calls.**

- Our own lines rather than waiting for Node: the fix upstream is not released,
  and the server runs whatever Node is installed.
- Guarded twice. A chunk after the end is dropped, and should an enqueue throw
  anyway it is caught and the file closed. Either alone would do today.
- Read-ahead stays where it was: one chunk, which for a file stream is the
  sixty-four kilobytes Node's adapter allowed, so memory per open response does
  not change.
- Not reproduced against the build here, by two hundred abandoned requests and
  a hundred and twenty slowed or stalled ones on Node 24.18; reproduced exactly
  against the adapter itself, with a chunk arriving while the stream closes. So
  whether production was on another Node or simply saw the timing the loopback
  never gives, the cause is the same and is gone.

**Tested.** A body that hands on every byte in order and ends, and a real file
whole; a chunk arriving after the client has gone, and one coming out while the
file closes, both dropped rather than thrown; the file destroyed the moment the
client leaves; reading paused one chunk ahead and resumed when the client
takes it; a read error and a file cut short each failing the response.
Mutations — `Readable.toWeb` back, a late chunk enqueued regardless, no
backpressure, the client leaving ignored, a read error taken for the end, a
file cut short left hanging, a cancel that reads on, settling only after
closing the file — each turned a test red. The full E2E ran on top (130),
with no such error in the server's log. Against the build: two hundred
abandoned requests and four hundred and eighty slowed or stalled ones, no error
logged, no handle left open (344 before, 342 after), and a whole thirty-megabyte
file still served byte for byte.
