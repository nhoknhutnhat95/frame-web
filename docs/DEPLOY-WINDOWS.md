# Deploying on Windows Server

Windows Server 2022, three Windows services, and a reverse proxy.
[DEPLOY.md](DEPLOY.md) is the Linux guide, and its first section — what has to
be running, and why the two workers are not optional — holds here unchanged.
This one is about what Windows does differently.

Claims marked _measured_ were checked on Windows against the same Node 24,
pnpm 11.22.0, MongoDB 8.0 and ffmpeg this repository is developed with. The
steps that need a server of their own — registering the services, IIS, Caddy,
win-acme — follow their vendors' documentation and have not yet been run end to
end here. Watch those the first time.

## What Windows changes

- **Services instead of PM2.** `pm2 startup` supports no Windows init system,
  on Windows PM2 can only stop a process by killing it outright, and
  `ecosystem.config.cjs` could not start the workers anyway: it runs them
  through `node_modules/.bin/tsx`, which pnpm writes as a `/bin/sh` script on
  Windows too (_measured_). Each process here is a Windows service kept by
  [WinSW](https://github.com/winsw/winsw), running `node.exe` directly.
- **Stop, then build.** On Linux the build runs beside the live server and PM2
  restarts it afterwards. Here the services stop first; the reasons are under
  [Every deployment after](#every-deployment-after).
- **The app runs as LocalService**, a built-in account with almost no rights —
  not as SYSTEM, and not as the administrator who deploys it. Two steps exist
  only to make that work: folder permissions, and where pnpm keeps packages.
- **`.env` has traps of its own**: the encoding it is saved in, backslashes
  inside double quotes, and `$`.
- **The proxy has to pass on the client's address**, and IIS's default form of
  it breaks the sign-in rate limit for everybody.

## Before you start

- **Windows Server 2022.** It is the Windows Server release MongoDB 8.0
  supports. Others may run; MongoDB does not support them.
- **An elevated PowerShell** for every command below. In Windows PowerShell
  5.1, which is what the server ships, `sc` means `Set-Content` and `curl` means
  `Invoke-WebRequest` (_measured_) — so type `sc.exe` and `curl.exe`.
- **Outbound HTTPS while installing and building**: the npm registry, your git
  remote, and Google Fonts. `next/font` downloads the Geist font during
  `next build`, and a build that cannot reach it fails.
- **A short path for the app.** The deepest file in an installed checkout sits
  212 characters below its root (_measured_), and Windows' default limit for a
  whole path is 260, which leaves about 45 for the folder itself.
  `C:\apps\frame-review` is 20.
- **Disk for the transcoded copies as well as the uploads.** D041 records one
  upload that went from 126 MB to 335 MB once its copies existed.

The paths used throughout. Change one and change it everywhere:

| Path                      | Holds                                            |
| ------------------------- | ------------------------------------------------ |
| `C:\apps\frame-review`    | The repository                                   |
| `C:\apps\.pnpm-store`     | pnpm's package store — see step 2                |
| `C:\apps\frame-services`  | WinSW, the three service definitions, and `logs` |
| `D:\frame-review\storage` | `STORAGE_ROOT`: every upload and its copies      |
| `C:\tools\ffmpeg\bin`     | `ffmpeg.exe` and `ffprobe.exe`                   |

## Prerequisites

Install these, then open a new elevated PowerShell so it sees the new `PATH`.

- **Git for Windows.**
- **Node.js 24 LTS**, the x64 `.msi`. Leave "Automatically install the
  necessary tools" unticked: every native package this app uses ships prebuilt
  for Windows x64, so there is nothing to compile.
- **pnpm**, pinned to `packageManager` exactly as on Linux:

  ```powershell
  npm install -g pnpm@11.22.0
  ```

- **MongoDB 8.0 Community**, the `.msi`, installed as a service with its
  defaults: service name `MongoDB`, running as Network Service. Point its data
  directory at the data disk. Leave `bindIp` at `127.0.0.1` — nothing but this
  server needs the database. Standalone is enough.
- **mongosh** and the **MongoDB Database Tools**, two more `.msi` files; the
  server installer includes neither. The shell is for the first administrator,
  the tools are `mongodump` and `mongorestore`.
- **ffmpeg**: `ffmpeg-release-essentials.zip` from gyan.dev, which includes
  libx264. Unzip it so that `C:\tools\ffmpeg\bin\ffmpeg.exe` exists. **Not**
  `winget install` in your own session: that puts it under your user profile,
  which the services cannot read. And **not an LGPL build** — BtbN's `-lgpl`
  zips, or a copy some other program brought with it. They leave libx264 out,
  so every encode fails while everything else about ffmpeg works. Check before
  relying on one; this prints a line starting `V....D libx264`, or nothing:

  ```powershell
  C:\tools\ffmpeg\bin\ffmpeg.exe -hide_banner -encoders | Select-String libx264
  ```

- **WinSW v2.12.0**, the file `WinSW.NET461.exe` from its GitHub releases. It
  runs on the .NET Framework 4.8 that Windows Server 2022 already has. Version 3
  is still a prerelease.

## First deployment

**1. Make the folders, and decide who may touch them.**

```powershell
New-Item -ItemType Directory -Force C:\apps\frame-services\logs, D:\frame-review\storage | Out-Null
icacls C:\apps /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-19:(OI)(CI)RX"
icacls C:\apps\frame-services\logs /grant "*S-1-5-19:(OI)(CI)M"
icacls D:\frame-review /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-19:(OI)(CI)M"
```

The three SIDs are Administrators, SYSTEM and LocalService, written as SIDs so
the commands work on a server installed in any language. LocalService gets read
and execute on the code, and modify on the logs and the media — which is all it
needs. The web server writes nothing under the repository while it runs
(_measured_: a snapshot of `.next` and the working tree was identical before and
after a round of pages, redirects, not-founds, scripts and sign-ins).

The lock matters more than it looks. The root of `C:` gives every signed-in
account modify rights on anything created beneath it (_measured_). Without the
lock, the app's own account could rewrite `package.json`, and the next
deployment would run what it wrote — as an administrator.

**2. Keep pnpm's package store beside the app.**

```powershell
pnpm config set store-dir C:\apps\.pnpm-store
```

Before the first install, and for every account that will ever deploy. The
files in `node_modules` are not copies but hard links into pnpm's store
(_measured_: `fsutil hardlink list` shows one file in the store and in every
project using it), and a hard-linked file has one set of permissions wherever
it appears. Left to its default, pnpm keeps the store inside the installing
administrator's profile, which LocalService cannot read — so neither can the
services read `node_modules`. The setting lands in that account's global
`config.yaml` (_measured_).

**3. Get the code.**

```powershell
git clone <repo> C:\apps\frame-review
cd C:\apps\frame-review
```

**4. Write `.env`**, with the same variables as on Linux, and still not named
`.env.local`:

```powershell
Copy-Item .env.example .env
notepad .env
```

```ini
NODE_ENV=production
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB=frame_review
BETTER_AUTH_SECRET=<see below>
BETTER_AUTH_URL=https://review.example.com
PUBLIC_APP_URL=https://review.example.com
STORAGE_ROOT=D:\frame-review\storage
FFMPEG_PATH=C:\tools\ffmpeg\bin\ffmpeg.exe
FFPROBE_PATH=C:\tools\ffmpeg\bin\ffprobe.exe
```

A secret, from the Node you just installed:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

`127.0.0.1` rather than `localhost`, because MongoDB listens on IPv4 only.
`FFMPEG_PATH` and `FFPROBE_PATH` are absolute because a service starts with the
environment Windows had when it booted: a `PATH` changed later does not reach
it until the next restart.

Three traps, each _measured_ with both of the loaders that read this file —
Next's, for the web server, and dotenv, for the workers:

- **Save it as UTF-8.** Notepad does. Windows PowerShell's `>` and `Out-File`
  write UTF-16, which both loaders read as an empty file, so the required
  variables are reported missing however plainly they sit there.
- **Never put a Windows path in double quotes.** `"D:\new\storage"` comes out
  with a line break where `\n` was. Unquoted is literal; forward slashes work
  too.
- **No `$` in any value.** Next's loader expands `$name` as a variable and
  dotenv does not: `abc$def` is `abc` to the web server and `abc$def` to the
  workers, and nothing reports the disagreement. The secret above never
  contains one; in a MongoDB password, write `%24` instead.

**On a small server, consider `LIGHTER_COPIES=false`.** The lighter copies — a
720p and a 480p of every 1080p upload — are the most CPU this app spends. Off,
the worker makes a copy only of what is not H.264 in an MP4 — a MOV, a WebM,
HEVC, AV1, VP9 — and only one, at the master's own size with the short side at
most 1080; an H.264 MP4 is left alone and nothing is queued for it.
`TRANSCODE=false` goes further and makes nothing at all: every video is
streamed as it was uploaded, and a MOV, WebM, HEVC or AV1 plays only where the
viewer's browser decodes it. `.env.example` has the details.

**5. Build.**

```powershell
pnpm install --frozen-lockfile
pnpm build
```

The build reads `.env` but does not connect to MongoDB, as on Linux. It took 23
seconds on the development machine (_measured_); a small VM will take longer.

**6. Create the indexes.**

```powershell
pnpm db:indexes
```

Not optional, for the reasons [DEPLOY.md](DEPLOY.md#first-deployment) gives,
and still the best smoke test: it reads `.env` the way the app does, names
anything missing or malformed, and then connects.

**7. Install the services.**

Three copies of `WinSW.NET461.exe` go in `C:\apps\frame-services`, one per
service, each with its definition beside it: `frame-web.exe` reads
`frame-web.xml`, and that is how WinSW finds it.

```powershell
cd C:\apps\frame-services
foreach ($name in 'frame-web', 'frame-deadlines', 'frame-transcodes') {
    Copy-Item "$HOME\Downloads\WinSW.NET461.exe" "$name.exe"
}
Unblock-File *.exe
```

`frame-web.xml`, written in Notepad beside `frame-web.exe`:

```xml
<service>
  <id>frame-web</id>
  <name>Frame Review web</name>
  <description>next start on 127.0.0.1:3000, behind the reverse proxy.</description>
  <executable>C:\Program Files\nodejs\node.exe</executable>
  <arguments>node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000</arguments>
  <workingdirectory>C:\apps\frame-review</workingdirectory>
  <env name="NODE_ENV" value="production"/>
  <depend>MongoDB</depend>
  <onfailure action="restart" delay="10 sec"/>
  <logpath>%BASE%\logs</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>8</keepFiles>
  </log>
</service>
```

`frame-deadlines.xml` and `frame-transcodes.xml` are the same file with four
lines changed:

```xml
  <id>frame-deadlines</id>
  <name>Frame Review deadline worker</name>
  <description>Auto-approves unanswered reviews and sends the reminders before it.</description>
  <arguments>--conditions=react-server --import tsx scripts/process-review-deadlines.ts --watch</arguments>
```

```xml
  <id>frame-transcodes</id>
  <name>Frame Review transcode worker</name>
  <description>Makes the smaller copies of every upload with ffmpeg.</description>
  <arguments>--conditions=react-server --import tsx scripts/process-transcodes.ts --watch</arguments>
```

What the arguments do:

- `-H 127.0.0.1` keeps the web server off every other interface (_measured_: it
  listens on `127.0.0.1:3000` and nowhere else), so only the proxy can reach it
  and the firewall does not have to be right about port 3000.
- `--import tsx` loads TypeScript inside the one Node process the service
  watches, where the `tsx` command would start a second. Both workers and the
  index script run this way (_measured_).
- `--conditions=react-server` lets the workers import the server-only modules,
  as on Linux; without it the first import throws.
- `--watch` comes **after** the script, where it is the script's own flag: keep
  going. Before the script it would be Node's file watcher, which is something
  else entirely.

Then install them, and move them to LocalService:

```powershell
foreach ($name in 'frame-web', 'frame-deadlines', 'frame-transcodes') {
    & ".\$name.exe" install
    sc.exe config $name obj= "NT AUTHORITY\LocalService"
}
Start-Service frame-deadlines, frame-transcodes, frame-web
```

No password: LocalService has none, and Windows PowerShell would drop an empty
`password= ""` before `sc.exe` saw it anyway (_measured_). `<depend>` starts
them after MongoDB on every boot; if the database lives on another machine,
delete that line.

How they stop: WinSW sends Ctrl+C, waits up to 15 seconds, then ends the
process. Node reports Ctrl+C as SIGINT, which all three already listen for — a
Ctrl+C sent the way WinSW sends it reached a worker as SIGINT (_measured_).
There is no SIGTERM on Windows.

## Reverse proxy

Whatever sits in front must pass the client's address as **one bare IP in
`X-Forwarded-For`**. Sign-in is rate limited per address — `AUTH_SIGNIN_MAX`,
eight a minute — and that is only a limit per person if every person arrives
with an address of their own:

- A proxy that sends no header leaves Next to fill in the proxy's own address,
  so everybody is one person.
- Better Auth reads a single bare IP and nothing else. `203.0.113.7:51234`,
  which is what IIS sends by default, or a list of two, is no address at all,
  and every such request shares one allowance.

Measured, with the limit set to three: four different clients sending
`ip:port` got 401, 401, 401, 429, and four sending bare addresses got four
401s. Behind a wrong proxy, the whole installation shares eight sign-ins a
minute, and anybody can use them up.

Nothing else from the proxy matters to the app: its redirects are relative
(_measured_), and its absolute links come from `PUBLIC_APP_URL`.

### Caddy, when nothing else holds ports 80 and 443

It obtains and renews the certificate itself, runs as a Windows service
natively, passes `Host`, sets `X-Forwarded-For` to the client's address while
discarding any the client sent, and puts no limit on request bodies and no
timeout on reads. There is nothing else to tune.

Unzip the `windows_amd64` release to `C:\caddy` and write `C:\caddy\Caddyfile`
in Notepad:

```caddyfile
review.example.com {
	reverse_proxy 127.0.0.1:3000 {
		flush_interval -1
	}
}
```

`flush_interval -1` sends a page while it renders; Next's self-hosting guide
asks proxies not to buffer. With DNS already pointing at the server:

```powershell
New-NetFirewallRule -DisplayName "Caddy HTTP/HTTPS" -Direction Inbound -Protocol TCP -LocalPort 80,443 -Action Allow
C:\caddy\caddy.exe validate --config C:\caddy\Caddyfile
sc.exe create caddy start= auto binPath= "C:\caddy\caddy.exe run --config C:\caddy\Caddyfile"
Start-Service caddy
```

### IIS, when the server already runs it

Install IIS, then **URL Rewrite 2.1** and **Application Request Routing 3.0**
from Microsoft:

```powershell
Install-WindowsFeature Web-Server -IncludeManagementTools
```

Turn the proxy on, and set what this app needs from it:

```powershell
& "$env:windir\system32\inetsrv\appcmd.exe" set config -section:system.webServer/proxy /enabled:true /includePortInXForwardedFor:false /preserveHostHeader:true /timeout:00:05:00 /responseBufferLimit:0 /commit:apphost
```

| Setting                      | Default   | Why it changes                                                     |
| ---------------------------- | --------- | ------------------------------------------------------------------ |
| `enabled`                    | `false`   | ARR does nothing until it is on                                    |
| `includePortInXForwardedFor` | `true`    | `ip:port` is no address to the rate limiter                        |
| `preserveHostHeader`         | `false`   | Next sees the public name rather than `127.0.0.1:3000`             |
| `timeout`                    | 2 minutes | An 8 MiB chunk over a slow uplink can take longer; 5 matches Linux |
| `responseBufferLimit`        | 4096 KB   | ARR holds that much of a response before sending any; 0 streams    |

These are server-wide: every site on this IIS that proxies gets them.

Then a site whose folder holds nothing but its `web.config`. Never point IIS at
the repository.

```powershell
New-Item -ItemType Directory -Force C:\inetpub\frame-review | Out-Null
notepad C:\inetpub\frame-review\web.config
New-IISSite -Name frame-review -PhysicalPath C:\inetpub\frame-review -BindingInformation "*:80:review.example.com"
```

```xml
<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <rule name="acme-challenge" stopProcessing="true">
          <match url="^\.well-known/acme-challenge/.*$" />
          <action type="None" />
        </rule>
        <rule name="https-only" stopProcessing="true">
          <match url="(.*)" />
          <conditions>
            <add input="{HTTPS}" pattern="^OFF$" />
          </conditions>
          <action type="Redirect" url="https://{HTTP_HOST}/{R:1}" redirectType="Permanent" />
        </rule>
        <rule name="frame-review" stopProcessing="true">
          <match url="(.*)" />
          <action type="Rewrite" url="http://127.0.0.1:3000/{R:1}" />
        </rule>
      </rules>
    </rewrite>
    <security>
      <requestFiltering>
        <requestLimits maxAllowedContentLength="67108864" />
      </requestFiltering>
    </security>
  </system.webServer>
</configuration>
```

- The first rule keeps certificate challenges out of the proxy, which
  win-acme's documentation asks of any site using URL Rewrite.
- `maxAllowedContentLength` is 64 MiB, the largest `UPLOAD_CHUNK_BYTES` the app
  accepts. IIS's own default, about 28.6 MiB, covers the default 8 MiB chunk;
  over it, IIS answers **404.13**, and the upload panel says "Mảnh 1 thất bại
  với mã 404".

Then a certificate: download win-acme (the `x64.trimmed` zip), run `wacs.exe`,
choose **N**, and pick the site. It adds the `https` binding and a scheduled
task that renews it. IIS adds firewall rules for ports 80 and 443 when it
installs; make sure both are enabled.

### nginx for Windows

nginx calls its Windows build a beta, it runs as a console program rather than
a service, and its certificates are yours to renew. If you use it anyway —
wrapped in WinSW like the app, with PEM files from win-acme — the Linux block
needs one line more:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    client_max_body_size 16m;
    proxy_read_timeout 300s;
}
```

`client_max_body_size` has to stay above `UPLOAD_CHUNK_BYTES`: raise it with
the chunk size, or every upload fails on its first chunk with a 413.

### Behind Cloudflare

With the public name proxied by Cloudflare (orange cloud), three limits come
from Cloudflare rather than from anything configured here:

- **125 seconds.** Cloudflare stops waiting for a response after that and
  answers 524; only Enterprise can raise it. The server carries on regardless,
  so the request is done even though the browser is told otherwise. Finishing
  a large upload on a slow server has taken longer than this, and the web
  upload tray now waits it out (D136). The mobile app does not, and reports
  such an upload as failed when it has in fact arrived.
- **100 MB per request** on the Free and Pro plans. `UPLOAD_CHUNK_BYTES` is at
  most 64 MiB, so a chunk always fits.
- **The visitor's address** reaches the origin in `CF-Connecting-IP`. Whatever
  stands between Cloudflare and Next must put that address, alone, in
  `X-Forwarded-For` — its own peer is a Cloudflare edge that many visitors
  share, and sign-in would share one allowance among them.

## The first administrator

Sign up through the interface, then, with the login name it signed up with:

```powershell
mongosh frame_review --eval "db.user.updateOne({username:'you'},{`$set:{isAdmin:true}})"
```

The backtick stops PowerShell from reading `$set` as one of its own variables.
Do not paste the command from DEPLOY.md: Windows PowerShell 5.1 strips the
double quotes inside its single-quoted argument before mongosh sees them
(_measured_), and it fails as a syntax error.

## Verifying

```powershell
Get-Service MongoDB, frame-web, frame-deadlines, frame-transcodes
curl.exe -s http://127.0.0.1:3000/api/health
```

All four `Running`. Then read the health JSON field by field, as
[DEPLOY.md](DEPLOY.md#verifying) explains: `ffprobe` and the worker can say
`error` while the status code is 200. On Windows an `ffprobe` error is usually
a wrong `FFPROBE_PATH`, or one that LocalService cannot read.

Then sign in once through the public address, and ask the database what
address it saw:

```powershell
mongosh frame_review --quiet --eval "db.session.find({},{ipAddress:1,_id:0}).sort({createdAt:-1}).limit(1)"
```

Your own public address means the proxy is right. `127.0.0.1` means it sends no
`X-Forwarded-For`; an empty string means it sends a port, or a list. This is
recorded from the same value the rate limiter reads.

The logs are in `C:\apps\frame-services\logs`: `<service>.out.log`,
`<service>.err.log`, and `<service>.wrapper.log`, which is WinSW's own record
of starts, stops and restarts. `-Wait` follows one the way `tail -f` would:

```powershell
Get-Content C:\apps\frame-services\logs\frame-transcodes.out.log -Tail 20 -Wait
```

And the admin area's worker page, for the question a service status cannot
answer: whether each worker is running the rules this build asks for.

## Every deployment after

```powershell
cd C:\apps\frame-review
git rev-parse HEAD
git pull
Stop-Service frame-web, frame-deadlines, frame-transcodes
pnpm install --frozen-lockfile
pnpm build
pnpm db:indexes
Start-Service frame-deadlines, frame-transcodes, frame-web
```

Why stopped first, when Linux builds beside the running server:

- **The install.** The running web server keeps Next's native compiler module
  loaded (_measured_: `next-swc.win32-x64-msvc.node`), and Windows will not
  delete or replace a loaded module, so an update to Next cannot finish beside
  it.
- **The build.** It completes beside a live server (_measured_), but it deletes
  the previous build's scripts before writing its own (_measured_: a file left
  in `.next/static/chunks` was gone afterwards). A server kept up through it
  hands out pages that point at scripts which are no longer there.

The site is down from `Stop-Service` to `Start-Service`, about as long as the
build. If the build fails, the services stay stopped: `git checkout` the commit
that `git rev-parse` printed, and run the same steps again.

All three restart every time, for the reason
[DEPLOY.md](DEPLOY.md#every-deployment-after) gives: a worker keeps the code it
started with.

**The first deployment with login names** names every existing account when
`pnpm db:indexes` runs, and prints the names it gave — once. Read
[Accounts from before login names](DEPLOY.md#accounts-from-before-login-names)
before that deployment: the output is what tells you what to tell people.

**An encode in progress** is abandoned by the stop, not failed. Ctrl+C reaches
the worker but not the ffmpeg it started, so the video is left claimed rather
than marked broken, and the worker takes it back once the claim goes stale —
within an hour of when the encode began. That rests on one option:
`run-command.ts` starts ffmpeg with `windowsHide`, which keeps it off the
worker's console (_measured_ both ways: without the option, the same Ctrl+C
ended ffmpeg with code 255, which the worker records as a failed encode). To
avoid even the wait, pause the transcode worker on the admin worker page before
deploying, wait until this prints `0`, and resume it afterwards:

```powershell
mongosh frame_review --quiet --eval "db.assets.countDocuments({renditionStatus:'running'})"
```

## Backups

Three things: the database, `STORAGE_ROOT`, and `.env`. Without the
`BETTER_AUTH_SECRET` it holds, a restored installation signs every browser out.

```powershell
New-Item -ItemType Directory -Force D:\backups | Out-Null
mongodump --db frame_review --gzip "--archive=D:\backups\frame_review-$(Get-Date -Format yyyyMMdd-HHmm).gz"
robocopy D:\frame-review\storage \\backup-host\frame-review\storage /E /XD tmp /R:1 /W:1
```

`robocopy /E` copies what is new or changed and never deletes anything at the
destination; an exit code below 8 is success. `tmp` holds unfinished uploads.
Task Scheduler can run both every night.

## Moving an installation from Linux

On the Linux server, stop the three processes by name — other apps may share
that PM2 — then dump the database and pack the media:

```bash
pm2 stop frame-web frame-deadlines frame-transcodes
mongodump --db frame_review --gzip --archive=frame_review.gz
tar -czf storage.tgz -C /srv/frame-review/storage .
```

Use whatever `STORAGE_ROOT` says there. Then on Windows, with the three
services stopped — `scp` and `tar` both ship with Windows Server 2022:

```powershell
scp user@linux-host:frame_review.gz D:\
scp user@linux-host:storage.tgz D:\
mongorestore --gzip --archive=D:\frame_review.gz
tar -xzf D:\storage.tgz -C D:\frame-review\storage
cd C:\apps\frame-review
pnpm db:indexes
```

Nothing needs rewriting. Every file the database refers to is stored as a
relative, slash-separated key — `projects/<id>/assets/<id>/original.mp4` —
made only by the helpers in `src/server/storage/paths.ts`, and turned into a
Windows path at the moment it is used.

Carry `BETTER_AUTH_SECRET` over from the old `.env`, or every browser signs in
again. Keep the public name if you can, by pointing DNS at the new server: the
mobile app reaches the server by that name, and a new one means a new build of
the app.

If the Linux side never ran `pnpm backfill:transcodable`, run it here once; see
[DEPLOY.md](DEPLOY.md#uploads-not-every-player-plays).

## Encodes that failed

A failed encode is not tried again. The video keeps `renditionStatus: 'error'`
until somebody queues it, and if its original is not H.264 in an MP4, the app
tells its uploader to export it again — even when the file was never the
problem. Once the cause is fixed, and the transcode worker restarted so it
reads `.env` again:

```powershell
mongosh frame_review --quiet --eval "db.assets.updateMany({renditionStatus:'error'},{`$set:{renditionStatus:'pending',renditionClaimedAt:null,renditionQueuedAt:new Date(),renditions:[]}})"
```

The worker takes them one at a time, oldest first. _Measured_: a video left at
`error`, queued by exactly this command as Windows PowerShell 5.1 passes it on,
came out of one pass with its 720 and 480 copies.

## Files anyone with the link can download

A file in `public\` is served at the root of the site to anyone, signed in or
not, with no rebuild and no restart: `public\app.apk` is
`https://review.example.com/app.apk` (_measured_: 200,
`application/vnd.android.package-archive`, the same bytes). Copy it in rather
than committing it. It reaches Next through the proxy like every other request,
so neither Caddy nor IIS needs to know the file type.

## What goes wrong, and what it looks like

| Symptom                                                       | Cause                                                                                                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Variables reported missing that are plainly in `.env`         | Saved as UTF-16, by `>` or `Out-File` in Windows PowerShell. Save it again as UTF-8                                                                                 |
| A path read from `.env` has a line break in it                | A Windows path in double quotes. Leave it unquoted                                                                                                                  |
| The web server and the workers disagree about a setting       | The value contains `$`                                                                                                                                              |
| Sign-in answers "Too many requests" to everybody              | The proxy's `X-Forwarded-For`; check it as under [Verifying](#verifying)                                                                                            |
| Uploads fail on the first chunk: "Mảnh 1 thất bại với mã 404" | IIS's request limit is below `UPLOAD_CHUNK_BYTES`, and it answers 404.13                                                                                            |
| A service starts and stops straight away                      | `<service>.err.log` says why; usually `.env`, or `pnpm build` has not run                                                                                           |
| A service will not start and writes no log at all             | LocalService cannot write `C:\apps\frame-services\logs`: step 1, third line                                                                                         |
| `EPERM` or `EACCES` on a file under `node_modules`            | pnpm's store is in somebody's profile. Step 2, then `cmd /c rmdir /s /q node_modules` and install again                                                             |
| `pnpm install` fails with `EPERM` or `EBUSY`                  | A service is still running                                                                                                                                          |
| Health says `ffprobe: error`, or the copies are never made    | `FFMPEG_PATH` or `FFPROBE_PATH` is wrong, or ffmpeg sits in a user profile                                                                                          |
| The transcode log says `Unknown encoder 'libx264'`            | An LGPL ffmpeg. Install one with libx264, point `FFMPEG_PATH` and `FFPROBE_PATH` at it, restart the three, then [queue the failures again](#encodes-that-failed)    |
| An older AV1 or WebM video will not play on an iPhone         | Uploaded before D138, when those were streamed as they arrived. Run `pnpm backfill:playable-copies` once; see [DEPLOY.md](DEPLOY.md#uploads-not-every-player-plays) |
| `git pull` says "detected dubious ownership"                  | Another account cloned it: `git config --global --add safe.directory C:/apps/frame-review`                                                                          |
| `pnpm build` fails fetching a font                            | No outbound HTTPS to Google Fonts                                                                                                                                   |
| "running scripts is disabled on this system"                  | The execution policy: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or run `pnpm.cmd` instead                                                              |
| `sc config` fails with an error about a positional parameter  | `sc` is `Set-Content` in Windows PowerShell; type `sc.exe`                                                                                                          |
| mongosh reports a SyntaxError for the command from DEPLOY.md  | Windows PowerShell 5.1 stripped its inner quotes; use the form above                                                                                                |
