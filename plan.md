# AGENT SPEC — Xây dựng ứng dụng review video kiểu Frame.io (MVP + Phase 2)

> Tên tạm của sản phẩm: **Frame Review**.  
> Mục tiêu: tạo một ứng dụng review video có trải nghiệm gần giống các ảnh tham chiếu, nhưng dùng tên, logo và tài sản thiết kế riêng; không sao chép thương hiệu hoặc asset độc quyền của Frame.io.

---

## 0. Cách agent phải làm việc

Agent phải đọc toàn bộ file này trước khi sửa code.

1. Thực hiện lần lượt theo các phase ở cuối tài liệu.
2. Sau mỗi phase phải chạy đầy đủ `lint`, `typecheck`, test liên quan và sửa hết lỗi trước khi chuyển phase.
3. Không dừng ở mock UI. Các chức năng bắt buộc phải lưu thật vào MongoDB và filesystem.
4. Không để `TODO`, nút giả, dữ liệu hard-code hoặc API giả cho các hạng mục thuộc Definition of Done.
5. Khi có điểm chưa rõ nhưng không chặn tiến độ, tự chọn phương án hợp lý, ghi quyết định vào `docs/DECISIONS.md`, rồi tiếp tục.
6. Chỉ hỏi lại người dùng khi có quyết định thật sự không thể đảo ngược hoặc ảnh hưởng trực tiếp đến bảo mật/dữ liệu production.
7. Nếu repository đã có code, ưu tiên giữ cấu trúc tốt đang có; không rewrite vô lý.
8. Nếu Git khả dụng, tạo commit nhỏ theo phase, thông điệp rõ ràng.
9. Không dùng phiên bản canary/beta trừ khi thư viện bắt buộc và đã ghi rõ lý do trong `docs/DECISIONS.md`.
10. Trước khi bàn giao phải chạy production build và E2E smoke test.

---

## 1. Baseline công nghệ

Khởi tạo bằng phiên bản stable mới nhất tại thời điểm agent thực thi và khóa phiên bản trong lockfile.

- **Next.js App Router**, TypeScript strict. Tại thời điểm viết spec, baseline stable là Next.js 16.3.
- **React** theo phiên bản đi kèm Next.js stable.
- **Node.js 24 LTS** khuyến nghị. Không thấp hơn minimum chính thức của Next.js.
- **pnpm** qua Corepack.
- **Tailwind CSS v4**.
- **shadcn/ui** bằng CLI `shadcn@latest`.
- **MongoDB** với official `mongodb` Node.js driver; không bắt buộc Mongoose.
- **Better Auth** với MongoDB adapter cho email/password session.
- **Zod** cho validation ở mọi boundary.
- **FFmpeg/ffprobe** cài ở hệ điều hành để đọc metadata và tạo poster; MVP chưa cần transcoding.
- **Vitest + Testing Library** cho unit/component test.
- **Playwright** cho E2E.
- **Docker + Docker Compose** cho local và self-hosted deployment.

### 1.1. Lệnh scaffold đề xuất

```bash
corepack enable
pnpm create next-app@latest frame-review \
  --typescript \
  --tailwind \
  --eslint \
  --app \
  --src-dir \
  --import-alias "@/*"

cd frame-review
pnpm dlx shadcn@latest init -d
```

Thêm các component shadcn cần thiết:

```bash
pnpm dlx shadcn@latest add \
  alert-dialog avatar badge button card checkbox command dialog \
  dropdown-menu input label popover progress scroll-area select \
  separator sheet skeleton slider sonner switch tabs textarea tooltip
```

Dependency gợi ý:

```bash
pnpm add \
  mongodb zod better-auth @better-auth/mongo-adapter \
  react-dropzone file-type execa nanoid date-fns

pnpm add -D \
  vitest jsdom @testing-library/react @testing-library/jest-dom \
  @playwright/test tsx prettier prettier-plugin-tailwindcss
```

Nếu tên package hoặc export của Better Auth MongoDB adapter đã thay đổi, dùng tài liệu chính thức mới nhất tại thời điểm thực thi, giữ nguyên mục tiêu kiến trúc của spec này.

---

## 2. Phạm vi sản phẩm

### 2.1. Chức năng bắt buộc của MVP

1. Đăng ký, đăng nhập, đăng xuất bằng email/password.
2. Tạo workspace mặc định cho người dùng đầu tiên.
3. Xem danh sách project dạng grid/list.
4. Tạo, đổi tên, archive và xóa project.
5. Upload một hoặc nhiều video vào project với thanh tiến độ.
6. Upload theo chunk, không buffer toàn bộ video vào RAM.
7. Lưu video trực tiếp trên filesystem của Next.js server.
8. Lấy metadata video và tạo poster bằng ffprobe/ffmpeg.
9. Xem danh sách video trong project.
10. Mở trang review với custom video player.
11. Seek, play/pause, volume, playback speed, fullscreen.
12. Hiển thị thời gian theo Standard, Frames và Timecode.
13. Comment gắn với thời điểm hiện tại của video.
14. Marker comment trên timeline; click comment phải seek đúng vị trí.
15. Vẽ lên video bằng freehand, line, arrow và rectangle.
16. Undo/redo drawing trước khi gửi comment.
17. Lưu annotation dạng vector JSON và hiển thị đúng khi resize.
18. Edit/delete/resolve comment theo quyền.
19. Tab `Comments` và tab `Fields` giống bố cục ảnh tham chiếu.
20. Search project/video trong workspace.
21. Tạo public review link với quyền view hoặc comment.
22. Giao diện dark, desktop-first, responsive gần giống ảnh tham chiếu.
23. Docker Compose với volume bền vững cho MongoDB và media.
24. Unit, integration và E2E test cho luồng chính.

### 2.2. Tính năng tự bổ sung vì cần thiết

Các phần sau được coi là yêu cầu của MVP dù người dùng chưa nói trực tiếp:

- Authentication và authorization.
- Workspace và role cơ bản.
- Upload chunked/resumable.
- HTTP Range streaming để seek video ổn định.
- Validation MIME, extension, kích thước và path traversal.
- Poster, duration, resolution và FPS.
- Public share token lưu dạng hash.
- Cleanup upload dở dang và file orphan.
- Empty state, loading state, error state.
- Responsive và accessibility.
- Health check, seed script và Docker deployment.

### 2.3. Ngoài phạm vi MVP

Không làm trong MVP trừ khi còn thời gian sau khi toàn bộ Definition of Done đã đạt:

- Transcoding đa bitrate/HLS/DASH.
- CDN hoặc object storage như S3/R2.
- Realtime WebSocket nhiều người cùng lúc.
- Version stack và compare hai phiên bản video.
- Folder lồng nhau.
- Advanced approval workflow.
- Enterprise SSO, SCIM, audit log đầy đủ.
- DRM, watermark động, chống quay màn hình.
- Mobile app native.
- AI transcript hoặc AI summary.

---

## 3. Các giả định đã chốt

Agent không cần hỏi lại các điểm dưới đây, trừ khi repository hiện tại mâu thuẫn rõ ràng:

1. Deployment mục tiêu là **self-hosted Node/Docker với persistent disk**, một app instance cho MVP.
2. Không deploy kiểu serverless có filesystem tạm thời cho media production.
3. Video mặc định hỗ trợ: MP4 H.264/AAC và WebM VP8/VP9.
4. Kích thước video tối đa mặc định: 5 GB, cấu hình qua ENV.
5. Chunk size mặc định: 8 MiB, server trả về cho client khi tạo upload session.
6. Chưa transcoding; video codec không tương thích phải báo lỗi rõ ràng.
7. Comment sync bằng polling nhẹ khoảng 10 giây; không cần WebSocket.
8. Desktop là ưu tiên; tablet/mobile vẫn dùng được.
9. UI dùng tiếng Anh ngắn gọn như ảnh tham chiếu; code và database field dùng tiếng Anh.
10. Dữ liệu thời gian lưu UTC; API trả ISO 8601.
11. Project archive là thao tác mặc định; hard delete cần xác nhận riêng.
12. Public share link chỉ thấy comment có `visibility = public`.
13. Không render HTML do người dùng nhập; comment chỉ là plain text.

---

## 4. Kiến trúc tổng thể

### 4.1. Kiến trúc runtime

```text
Browser
  ├─ Server Components: dashboard, project page, initial review data
  ├─ Client Components: uploader, video player, comments, annotation
  └─ Route Handlers: auth, upload chunks, stream, comments, share links

Next.js Node server
  ├─ Auth/authorization
  ├─ MongoDB repositories
  ├─ Local media storage adapter
  ├─ ffprobe metadata extraction
  ├─ ffmpeg poster generation
  └─ Range streaming

MongoDB
  ├─ auth collections
  ├─ workspaces / members
  ├─ projects / assets
  ├─ comments / share_links
  └─ upload_sessions

Persistent filesystem
  ├─ original video
  ├─ poster image
  └─ temporary upload chunks
```

### 4.2. Nguyên tắc tách lớp

- Server Components được phép gọi repository trực tiếp.
- Client Components tuyệt đối không import MongoDB, filesystem hoặc secret.
- Route Handler chỉ orchestration; business logic đặt ở `src/server/*`.
- Storage phải qua interface để tương lai đổi sang S3 không sửa toàn bộ app.
- Authorization phải kiểm tra ở data/action layer, không chỉ dựa vào `proxy.ts` hoặc UI.
- Dữ liệu private không dùng cache công khai; tránh vô tình static render dữ liệu người dùng.
- Không dùng API nội bộ qua HTTP từ Server Component nếu có thể gọi repository trực tiếp.

---

## 5. Cấu trúc thư mục đề xuất

```text
src/
  app/
    (auth)/
      sign-in/page.tsx
      sign-up/page.tsx
    (app)/
      layout.tsx
      w/[workspaceSlug]/page.tsx
      w/[workspaceSlug]/projects/[projectId]/page.tsx
      w/[workspaceSlug]/projects/[projectId]/assets/[assetId]/page.tsx
    review/[token]/page.tsx
    api/
      auth/[...all]/route.ts
      health/route.ts
      search/route.ts
      projects/route.ts
      projects/[projectId]/route.ts
      projects/[projectId]/assets/route.ts
      uploads/route.ts
      uploads/[uploadId]/route.ts
      uploads/[uploadId]/chunks/[chunkIndex]/route.ts
      uploads/[uploadId]/complete/route.ts
      assets/[assetId]/route.ts
      assets/[assetId]/stream/route.ts
      assets/[assetId]/poster/route.ts
      assets/[assetId]/comments/route.ts
      comments/[commentId]/route.ts
      comments/[commentId]/resolve/route.ts
      share-links/route.ts
      share-links/[shareLinkId]/route.ts
      review/[token]/stream/route.ts
      review/[token]/comments/route.ts
    error.tsx
    global-error.tsx
    not-found.tsx
    globals.css
  components/
    app-shell/
    auth/
    projects/
    assets/
    upload/
    review/
    comments/
    annotations/
    share/
    common/
    ui/
  server/
    auth/
    db/
      mongodb.ts
      indexes.ts
      collections.ts
      repositories/
    permissions/
    storage/
      media-storage.ts
      local-media-storage.ts
      paths.ts
    upload/
      upload-service.ts
      chunk-service.ts
    video/
      metadata.ts
      poster.ts
      compatibility.ts
    comments/
    share/
    search/
  lib/
    api-client.ts
    env.ts
    format.ts
    ids.ts
    timecode.ts
    annotation.ts
    constants.ts
  schemas/
    project.ts
    upload.ts
    asset.ts
    comment.ts
    annotation.ts
    share-link.ts
  types/
  hooks/
  test/
    fixtures/
    helpers/
scripts/
  seed.ts
  create-indexes.ts
  cleanup-uploads.ts
  reconcile-storage.ts
docs/
  DECISIONS.md
  IMPLEMENTATION_STATUS.md
  TEST_PLAN.md
  screenshots/
storage/                 # local dev only, gitignored
Dockerfile
docker-compose.yml
.env.example
```

---

## 6. Data model MongoDB

Dùng `ObjectId` cho domain collections. ID từ Better Auth có thể là string; giữ nhất quán qua helper chuyển đổi. Không trả trực tiếp `ObjectId` cho client; serialize thành string.

### 6.1. `workspaces`

```ts
interface WorkspaceDocument {
  _id: ObjectId
  name: string
  slug: string
  ownerId: string
  createdAt: Date
  updatedAt: Date
}
```

Indexes:

- unique `{ slug: 1 }`
- `{ ownerId: 1, updatedAt: -1 }`

### 6.2. `workspace_members`

```ts
type WorkspaceRole = "owner" | "editor" | "commenter" | "viewer"

interface WorkspaceMemberDocument {
  _id: ObjectId
  workspaceId: ObjectId
  userId: string
  role: WorkspaceRole
  createdAt: Date
  updatedAt: Date
}
```

Indexes:

- unique `{ workspaceId: 1, userId: 1 }`
- `{ userId: 1, updatedAt: -1 }`

Quyền:

- `owner`: toàn quyền.
- `editor`: tạo/sửa project, upload/xóa asset, comment.
- `commenter`: xem và comment.
- `viewer`: chỉ xem.

### 6.3. `projects`

```ts
type ProjectStatus = "active" | "archived"

interface ProjectDocument {
  _id: ObjectId
  workspaceId: ObjectId
  name: string
  description: string
  status: ProjectStatus
  accent: string
  coverAssetId: ObjectId | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
  archivedAt: Date | null
}
```

Validation:

- `name`: 1–80 ký tự.
- `description`: tối đa 500 ký tự.
- `accent`: chọn từ palette nội bộ, không nhận CSS tùy ý.

Indexes:

- `{ workspaceId: 1, status: 1, updatedAt: -1 }`
- text index cho `name`, `description`.

### 6.4. `assets`

```ts
type AssetStatus =
  | "uploading"
  | "assembling"
  | "processing"
  | "ready"
  | "error"
  | "deleted"

interface AssetDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  uploadedBy: string

  displayName: string
  originalName: string
  safeExtension: "mp4" | "webm"
  mimeType: string
  byteSize: number
  sha256: string | null

  storageKey: string | null
  posterKey: string | null

  status: AssetStatus
  errorCode: string | null
  errorMessage: string | null

  durationMs: number | null
  width: number | null
  height: number | null
  fps: number | null
  isVariableFrameRate: boolean | null
  videoCodec: string | null
  audioCodec: string | null
  hasAudio: boolean | null

  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
}
```

Indexes:

- `{ projectId: 1, status: 1, updatedAt: -1 }`
- `{ workspaceId: 1, updatedAt: -1 }`
- text index cho `displayName`, `originalName`.

### 6.5. `upload_sessions`

```ts
type UploadSessionStatus =
  | "created"
  | "uploading"
  | "assembling"
  | "completed"
  | "cancelled"
  | "expired"
  | "error"

interface UploadSessionDocument {
  _id: ObjectId
  assetId: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  userId: string

  fileName: string
  mimeType: string
  byteSize: number
  chunkSize: number
  totalChunks: number
  receivedChunks: number[]
  receivedBytes: number

  status: UploadSessionStatus
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}
```

Indexes:

- TTL `{ expiresAt: 1 }`
- `{ assetId: 1 }`
- `{ userId: 1, status: 1, updatedAt: -1 }`

### 6.6. `comments`

```ts
type CommentVisibility = "project" | "public"
type CommentStatus = "open" | "resolved"

type CommentAuthor =
  | { type: "user"; userId: string }
  | { type: "guest"; name: string }

interface CommentDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  assetId: ObjectId

  author: CommentAuthor
  body: string
  timeMs: number
  visibility: CommentVisibility
  status: CommentStatus
  annotation: AnnotationDocument | null

  createdAt: Date
  updatedAt: Date
  editedAt: Date | null
  resolvedAt: Date | null
  resolvedBy: string | null
}
```

Indexes:

- `{ assetId: 1, timeMs: 1, createdAt: 1 }`
- `{ assetId: 1, status: 1, updatedAt: -1 }`
- `{ author.userId: 1, updatedAt: -1 }`

### 6.7. Annotation document

Tất cả tọa độ phải normalize từ `0` đến `1` theo **actual rendered video rectangle**, không theo toàn bộ container có letterbox.

```ts
interface NormalizedPoint {
  x: number
  y: number
}

type AnnotationShape =
  | {
      id: string
      type: "freehand"
      points: NormalizedPoint[]
      color: string
      strokeWidth: number
    }
  | {
      id: string
      type: "line" | "arrow"
      start: NormalizedPoint
      end: NormalizedPoint
      color: string
      strokeWidth: number
    }
  | {
      id: string
      type: "rect"
      start: NormalizedPoint
      end: NormalizedPoint
      color: string
      strokeWidth: number
    }

interface AnnotationDocument {
  version: 1
  shapes: AnnotationShape[]
}
```

Server validation:

- Tối đa 200 shape/comment.
- Tối đa 5.000 point/comment.
- Mọi số phải finite.
- `x`, `y` trong `[0, 1]`.
- `strokeWidth` trong `[1, 20]`.
- Color chỉ thuộc palette cho phép.
- Không nhận SVG/XML/HTML thô từ client.

### 6.8. `share_links`

```ts
type SharePermission = "view" | "comment"

interface ShareLinkDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  assetId: ObjectId
  createdBy: string

  tokenHash: string
  permission: SharePermission
  expiresAt: Date | null
  revokedAt: Date | null

  createdAt: Date
  updatedAt: Date
}
```

Yêu cầu:

- Token raw tạo bằng `crypto.randomBytes(32).toString("base64url")`.
- MongoDB chỉ lưu SHA-256 hash của token.
- Không log raw token.
- Token hết hạn hoặc revoked phải trả 404/410 phù hợp.

---

## 7. Environment variables

Tạo `.env.example` đầy đủ:

```dotenv
NODE_ENV=development
NEXT_PUBLIC_APP_NAME=Frame Review

MONGODB_URI=mongodb://localhost:27017
MONGODB_DB=frame_review

BETTER_AUTH_SECRET=replace-with-a-long-random-secret
BETTER_AUTH_URL=http://localhost:3000

STORAGE_ROOT=./storage
MAX_UPLOAD_BYTES=5368709120
UPLOAD_CHUNK_BYTES=8388608
UPLOAD_SESSION_TTL_HOURS=24

ALLOWED_VIDEO_MIME=video/mp4,video/webm
FFMPEG_PATH=ffmpeg
FFPROBE_PATH=ffprobe

PUBLIC_APP_URL=http://localhost:3000
COMMENT_POLL_INTERVAL_MS=10000

DEMO_EMAIL=demo@local.test
DEMO_PASSWORD=Demo1234!
DEMO_USER_NAME=Demo User
```

`src/lib/env.ts` phải parse ENV bằng Zod và fail fast khi thiếu biến bắt buộc.

Không commit `.env`, secret hoặc media.

---

## 8. Local media storage

### 8.1. Không lưu media trong `public/`

Không đặt video vào `public/uploads` vì sẽ bỏ qua authorization. Tất cả media phải nằm ngoài public root và được phục vụ qua route handler có kiểm tra quyền.

### 8.2. Cấu trúc file

```text
${STORAGE_ROOT}/
  tmp/
    uploads/
      {uploadId}/
        000000.part
        000001.part
        ...
  workspaces/
    {workspaceId}/
      projects/
        {projectId}/
          assets/
            {assetId}/
              original.mp4
              poster.jpg
```

Không dùng filename người dùng làm path. Chỉ dùng ID do server sinh và extension đã whitelist.

### 8.3. Storage abstraction

```ts
interface MediaStorage {
  ensureUploadSession(uploadId: string): Promise<void>
  writeChunk(input: WriteChunkInput): Promise<WriteChunkResult>
  getChunkInfo(uploadId: string, index: number): Promise<ChunkInfo | null>
  finalizeUpload(input: FinalizeUploadInput): Promise<FinalizeUploadResult>
  stat(storageKey: string): Promise<StorageStat>
  createReadStream(storageKey: string, range?: ByteRange): NodeJS.ReadableStream
  deleteAssetDirectory(input: DeleteAssetInput): Promise<void>
  deleteUploadSession(uploadId: string): Promise<void>
}
```

MVP chỉ implement `LocalMediaStorage`.

### 8.4. Quy tắc an toàn filesystem

- Resolve mọi path từ `STORAGE_ROOT` và kiểm tra path cuối vẫn nằm trong root.
- Không nối trực tiếp input người dùng vào path.
- Chunk write dùng file tạm và atomic rename nếu cần.
- Finalize tạo file `.assembling`, concatenate tuần tự, tính SHA-256, `fsync`, sau đó rename thành `original.ext`.
- Hai request complete đồng thời phải được chặn bằng atomic status transition trong MongoDB.
- Chunk PUT phải idempotent. Nếu chunk đã tồn tại đúng size, trả success; nếu khác size, trả conflict.
- Cleanup upload hết hạn tối thiểu mỗi ngày.

---

## 9. Upload protocol

Không dùng `request.formData()` cho video lớn vì dễ buffer toàn file trong memory.

### 9.1. Tạo upload session

`POST /api/uploads`

Request:

```json
{
  "projectId": "...",
  "fileName": "demo.mp4",
  "mimeType": "video/mp4",
  "byteSize": 123456789,
  "lastModified": 1700000000000
}
```

Response:

```json
{
  "uploadId": "...",
  "assetId": "...",
  "chunkSize": 8388608,
  "totalChunks": 15,
  "receivedChunks": [],
  "expiresAt": "..."
}
```

Server phải:

- Kiểm tra user có quyền upload vào project.
- Validate size và MIME.
- Sanitize display name.
- Tạo asset status `uploading`.
- Tạo upload session TTL 24 giờ.
- Tạo temp directory.

### 9.2. Upload chunk

`PUT /api/uploads/{uploadId}/chunks/{chunkIndex}`

- Body là raw `application/octet-stream`.
- Gửi `Content-Length`.
- Có thể gửi `Content-Range` để server validate.
- Route phải dùng `runtime = "nodejs"`.
- Stream `request.body` trực tiếp vào file bằng pipeline, không `arrayBuffer()` toàn chunk nếu có thể.
- Chỉ cho phép 2–3 chunk upload đồng thời từ client.
- Retry exponential backoff tối đa 3 lần.
- Hiển thị progress theo tổng byte đã upload.

### 9.3. Resume

`GET /api/uploads/{uploadId}` trả trạng thái và danh sách chunk đã có.

Sau reload, browser có thể yêu cầu người dùng chọn lại đúng file; so sánh `name`, `size`, `lastModified`, sau đó chỉ upload chunk thiếu.

### 9.4. Hoàn tất upload

`POST /api/uploads/{uploadId}/complete`

Server phải:

1. Atomic transition `uploading -> assembling`.
2. Kiểm tra đủ chunk và tổng byte.
3. Concatenate theo thứ tự.
4. Tính SHA-256.
5. Xác định file type bằng magic bytes và ffprobe; không chỉ tin MIME client.
6. Chuyển asset thành `processing`.
7. Chạy ffprobe lấy metadata.
8. Kiểm tra codec/container có thể phát trong browser.
9. Tạo `poster.jpg` bằng ffmpeg.
10. Chuyển asset thành `ready` hoặc `error` với mã lỗi rõ ràng.
11. Xóa temp chunks.

MVP có thể chờ bước metadata/poster hoàn tất trong request complete vì self-hosted, nhưng phải có timeout hợp lý và status rõ ràng. Không dùng shell interpolation; gọi `execa`/`spawn` với args array.

### 9.5. Cancel

`DELETE /api/uploads/{uploadId}`:

- Chỉ owner của upload hoặc project editor được cancel.
- Update status `cancelled`.
- Xóa chunks.
- Mark asset `deleted` hoặc xóa asset placeholder.

---

## 10. Video metadata và poster

### 10.1. ffprobe

Lấy tối thiểu:

- duration
- width, height
- avg frame rate và real frame rate
- video codec
- audio codec
- có audio hay không

Parse fraction FPS an toàn, ví dụ `30000/1001`.

Nếu frame rate thay đổi, đặt `isVariableFrameRate = true`; Frames/Timecode có thể hiển thị gần đúng dựa trên average FPS và tooltip giải thích.

### 10.2. Poster

- Lấy frame tại `min(max(duration * 0.1, 0.5), 3)` giây.
- Scale poster chiều rộng tối đa khoảng 1280 px, giữ aspect ratio.
- JPEG chất lượng hợp lý.
- Nếu video cực ngắn, lấy frame đầu có thể đọc.

### 10.3. Codec hỗ trợ MVP

- MP4: H.264 video; AAC hoặc không audio.
- WebM: VP8/VP9 video; Opus/Vorbis hoặc không audio.

Nếu container/codec không tương thích:

- Không xóa file ngay.
- Mark asset `error` với `UNSUPPORTED_CODEC`.
- UI giải thích cần upload MP4 H.264/AAC hoặc WebM.
- Tùy chọn “Delete upload” để dọn file.

---

## 11. HTTP Range streaming

### 11.1. Authenticated stream

`GET /api/assets/{assetId}/stream`

Bắt buộc:

- Kiểm tra session và quyền project.
- Đọc header `Range` dạng `bytes=start-end`.
- Nếu có range hợp lệ: trả `206 Partial Content`.
- Headers:
  - `Accept-Ranges: bytes`
  - `Content-Range: bytes start-end/total`
  - `Content-Length`
  - `Content-Type`
  - `Cache-Control: private, no-store`
- Nếu range sai: trả `416` và `Content-Range: bytes */total`.
- `HEAD` trả metadata không stream body.
- Abort stream khi request bị hủy.
- Không đọc toàn bộ file vào RAM.

### 11.2. Public review stream

`GET /api/review/{token}/stream`

- Resolve token hash.
- Check expiry/revocation.
- Chỉ stream đúng asset liên kết.
- Cùng logic Range với authenticated stream.
- Đặt `Referrer-Policy: no-referrer` trên review page.

### 11.3. Unit test bắt buộc

Test parser cho:

- `bytes=0-99`
- `bytes=100-`
- `bytes=-100`
- range vượt file
- malformed range
- full request không range

---

## 12. Authentication và authorization

### 12.1. Auth

Dùng Better Auth email/password với MongoDB adapter.

Yêu cầu:

- Sign up, sign in, sign out.
- Password policy tối thiểu 8 ký tự.
- Session cookie `HttpOnly`, `Secure` ở production, `SameSite=Lax` hoặc chặt hơn.
- Rate limit login cơ bản.
- Không lộ thông tin “email tồn tại hay không” qua lỗi quá chi tiết.
- Sau sign-up đầu tiên, tự tạo workspace và membership role `owner`.

### 12.2. Route protection

- Dùng server layout/loader để redirect chưa đăng nhập.
- Có thể dùng `proxy.ts` cho coarse redirect.
- Mọi mutation và data read vẫn phải gọi permission helper.

Permission helpers tối thiểu:

```ts
requireSession()
requireWorkspaceMember(workspaceId)
requireWorkspaceRole(workspaceId, allowedRoles)
requireProjectAccess(projectId, action)
requireAssetAccess(assetId, action)
resolvePublicReviewAccess(token)
```

Không tin `workspaceId` hoặc `projectId` do client gửi nếu chưa verify quan hệ.

---

## 13. API conventions

### 13.1. Error format

```json
{
  "error": {
    "code": "PROJECT_NOT_FOUND",
    "message": "Project not found",
    "details": null
  }
}
```

HTTP status dùng đúng nghĩa:

- 400 malformed request
- 401 chưa đăng nhập
- 403 không có quyền
- 404 không tồn tại hoặc cố tình che resource private
- 409 conflict/idempotency issue
- 413 file quá lớn
- 416 range sai
- 422 validation fail
- 429 rate limited
- 500 lỗi server

### 13.2. Validation

- Tất cả route input qua Zod.
- Không nhận unknown keys nếu không cần.
- Trim string.
- ID phải parse được.
- Comment body tối đa 5.000 ký tự.
- Comment có thể body rỗng nếu có drawing; không cho cả hai cùng rỗng.
- `timeMs` phải từ 0 đến gần `durationMs` của asset.

### 13.3. Data serialization

- Date -> ISO string.
- ObjectId -> string.
- Không gửi `storageKey`, `tokenHash`, filesystem path hoặc internal error stack ra client.

---

## 14. Routes và hành vi

### 14.1. Project routes

`GET /api/projects?workspaceId=&status=&sort=&cursor=`

`POST /api/projects`

```json
{
  "workspaceId": "...",
  "name": "Demo Project",
  "description": "",
  "accent": "violet"
}
```

`PATCH /api/projects/{projectId}` cho rename, description, status.

`DELETE /api/projects/{projectId}` là hard delete, yêu cầu payload xác nhận chính xác tên project hoặc `confirm: true` qua dialog.

### 14.2. Assets

`GET /api/projects/{projectId}/assets?sort=&cursor=`

`PATCH /api/assets/{assetId}` cho đổi display name.

`DELETE /api/assets/{assetId}` xóa comments, share links và file liên quan. Nếu filesystem delete fail, ghi log và để reconciliation script xử lý.

### 14.3. Comments

`GET /api/assets/{assetId}/comments?sort=timeline|newest&status=open|all`

`POST /api/assets/{assetId}/comments`

```json
{
  "body": "Logo appears too late",
  "timeMs": 39150,
  "visibility": "public",
  "annotation": {
    "version": 1,
    "shapes": []
  }
}
```

`PATCH /api/comments/{commentId}` chỉ author hoặc owner/editor.

`DELETE /api/comments/{commentId}` chỉ author hoặc owner/editor.

`POST /api/comments/{commentId}/resolve` toggle resolve; commenter chỉ được resolve comment của chính mình, editor/owner được resolve mọi comment trong project.

### 14.4. Share links

`POST /api/share-links`

```json
{
  "assetId": "...",
  "permission": "comment",
  "expiresAt": null
}
```

Response chỉ trả raw token đúng một lần cùng URL share.

`DELETE /api/share-links/{shareLinkId}` revoke link.

Public review comment:

`POST /api/review/{token}/comments`

```json
{
  "guestName": "Client A",
  "body": "Please trim this shot",
  "timeMs": 12500,
  "annotation": null
}
```

Chỉ cho phép nếu share permission là `comment`.

---

## 15. UI/UX gần giống ảnh tham chiếu

### 15.1. Nguyên tắc thương hiệu

- Không dùng logo Frame.io, tên Frame.io hoặc asset độc quyền.
- Dùng tên tạm `Frame Review` hoặc tên riêng khác.
- Giữ cảm giác dark professional review tool, không clone pixel-perfect.

### 15.2. Design tokens

Dùng CSS variables trong `globals.css`, không rải hex khắp component.

Gợi ý dark palette:

```css
--background: #0d1018;
--sidebar: #090b11;
--panel: #151925;
--panel-elevated: #1d2230;
--border: #292f3f;
--muted: #949dad;
--foreground: #f5f7fb;
--primary: #6758ff;
--primary-hover: #786aff;
--danger: #ef4444;
```

- Font: Geist hoặc Inter-like system font.
- Radius: 8–12 px.
- Border mảnh, shadow nhẹ.
- Hover/active có transition 120–180 ms.
- Dark mode là default; light mode không bắt buộc.

### 15.3. App shell

Desktop:

- Icon rail bên trái rộng khoảng 56 px, nền tối hơn body.
- Top search nằm giữa hoặc gần giữa, rộng khoảng 320–420 px.
- Account avatar ở cuối rail.
- Main content có top header 64–80 px.
- Dùng `min-h-svh`.

Icon rail functional tối thiểu:

- Home/projects.
- Search command palette.
- Upload vào project hiện tại hoặc dialog chọn project.
- Help/about đơn giản.
- Account menu/sign out.

### 15.4. Workspace dashboard

Bố cục gần ảnh thứ hai:

- Header: avatar vuông màu nổi + `Account Name`.
- Bên phải: member icon, `+ New Project`, overflow menu.
- Toolbar: grid/list toggle, filter Active/Archived, sort Name/Updated.
- Project card khoảng 190–220 px rộng.
- Cover tím gradient khi chưa có video.
- Nếu có asset, dùng poster của asset cover.
- Card có tên project, workspace/team, updated time, overflow menu.
- Có card `New Project` riêng với dấu cộng.
- Empty state phải có CTA tạo project.

### 15.5. Project page

- Breadcrumb trên cùng.
- Project title, số lượng asset, upload button.
- Dropzone khi trống.
- Grid/list toggle.
- Asset card có poster 16:9, tên file, duration, resolution, size, status.
- `processing` hiển thị skeleton/progress.
- `error` hiển thị lý do và nút delete/retry phù hợp.
- Drag-and-drop file vào khu vực content để upload.
- Upload queue ở góc dưới hoặc panel nhỏ, có progress/cancel/retry.

### 15.6. Review page

Desktop layout:

```text
Top bar
┌───────────────────────────────────────┬───────────────┐
│                                       │ Comments      │
│              Video stage              │ / Fields      │
│                                       │               │
│                                       │ comment list  │
├───────────────────────────────────────┤               │
│          custom player controls       │ composer      │
└───────────────────────────────────────┴───────────────┘
```

- Top bar cao khoảng 48 px.
- Breadcrumb: project / filename.
- Hiển thị vị trí asset `1 of N`, nút prev/next.
- Share button màu tím.
- Search nhỏ bên phải.
- Video stage nền đen.
- Comment panel khoảng 340–380 px.
- Player controls nằm dưới stage.
- Khi viewport nhỏ hơn khoảng 1024 px, comment panel chuyển thành Sheet/Drawer.

### 15.7. Comments panel

Gần ảnh tham chiếu:

- Tabs `Comments` và `Fields`.
- Header `All comments`.
- Search icon, filter, sort timeline/newest.
- Empty state icon bong bóng chat + `No comments yet`.
- Composer cố định dưới panel.
- Composer có timestamp chip, textarea, drawing button, emoji optional, visibility selector, send button.
- `Ctrl/Cmd + Enter` gửi comment.
- Comment item gồm avatar, author, time label, body, edit state, resolve state.
- Click time label hoặc comment seek video và select annotation.
- Selected comment có background/border khác.

### 15.8. Fields panel

Hiển thị:

- Filename.
- File type.
- File size.
- Duration.
- Resolution.
- Frame rate.
- Video codec.
- Audio codec.
- Uploaded by.
- Uploaded at.
- Status.
- SHA-256 rút gọn, có copy full hash trong popover nếu cần.

### 15.9. Drawing toolbar

Khi bật drawing:

- Pause video và lock timestamp hiện tại.
- Toolbar nổi phía dưới/trái tương tự ảnh.
- Tools: back/exit, arrow, line, rectangle, freehand.
- Palette: magenta, yellow, green, orange, white.
- Undo, redo, clear.
- Pointer cursor rõ ràng.
- Video không play khi đang draw.
- `Esc` thoát drawing, hỏi xác nhận nếu draft chưa lưu.

---

## 16. Custom video player

### 16.1. Component boundary

`VideoReviewPlayer` là Client Component. Tách thành:

- `VideoStage`
- `AnnotationOverlay`
- `VideoControls`
- `Timeline`
- `TimeDisplay`
- `TimeFormatMenu`
- `PlaybackRateMenu`
- `FullscreenButton`

### 16.2. Native video element

```tsx
<video
  ref={videoRef}
  src={streamUrl}
  preload="metadata"
  playsInline
  controls={false}
/>
```

- `object-fit: contain`.
- Không re-render toàn bộ review page theo từng `timeupdate`.
- Dùng ref và update UI ở tần suất hợp lý, khoảng 4–10 lần/giây.
- Dùng `requestVideoFrameCallback` khi browser hỗ trợ; fallback `timeupdate`/`requestAnimationFrame`.

### 16.3. Controls bắt buộc

- Play/pause.
- Scrub timeline.
- Buffered range cơ bản.
- Volume/mute.
- Playback speed: 0.5, 0.75, 1, 1.25, 1.5, 2.
- Standard time.
- Frames.
- Timecode.
- Fullscreen.
- Prev/next asset.
- Comment markers.
- `HD` badge nếu width >= 1280, nhưng quality menu chỉ có `Original` trong MVP.

### 16.4. Time format

Helpers pure function, có unit test:

```ts
formatStandardTime(ms: number): string
formatFrameNumber(ms: number, fps: number): string
formatTimecode(ms: number, fps: number): string
```

- Standard: `MM:SS` hoặc `HH:MM:SS`.
- Frames: current frame / total frame.
- Timecode: `HH:MM:SS:FF`.
- FPS không có thì fallback 30 và hiển thị cảnh báo nhỏ.

### 16.5. Keyboard shortcuts

Không trigger khi focus trong input/textarea/contenteditable.

- `Space`: play/pause.
- `ArrowLeft`/`ArrowRight`: -/+ 5 giây.
- `Shift + ArrowLeft/Right`: -/+ 1 frame.
- `M`: mute.
- `F`: fullscreen.
- `C`: focus comment composer.
- `D`: toggle drawing.
- `Esc`: thoát drawing hoặc deselect comment.
- `[` và `]`: previous/next asset.

---

## 17. Timeline comments

### 17.1. Tạo comment

Khi người dùng focus composer hoặc bật drawing:

- Pause video.
- Capture `lockedTimeMs` từ `video.currentTime`.
- Hiển thị timestamp trong composer.
- Nếu người dùng seek trước khi submit và chưa bật lock thủ công, update timestamp.
- Khi drawing bắt đầu, timestamp luôn lock cho đến khi submit/cancel.

### 17.2. Marker

- Vị trí marker: `timeMs / durationMs * 100%`.
- Marker có hit target tối thiểu 16 px dù chấm hiển thị nhỏ.
- Hover cho tooltip author + time + đoạn comment.
- Click seek và scroll comment vào view.
- Nhiều marker rất gần nhau có thể stack nhẹ hoặc cùng hit group; không cần clustering phức tạp.

### 17.3. Polling

- Refetch comment mỗi `COMMENT_POLL_INTERVAL_MS` khi tab visible.
- Dừng polling khi tab hidden.
- Sau mutation dùng optimistic UI rồi reconcile response.
- Không duplicate comment khi poll.

---

## 18. Annotation overlay

### 18.1. Dùng SVG overlay

Ưu tiên SVG thay vì canvas library để giảm dependency và lưu vector dễ hơn.

```text
video stage container (position: relative)
  video
  svg annotation overlay (position: absolute)
```

### 18.2. Xử lý letterbox

Phải tính actual video rectangle trong container:

- Lấy intrinsic ratio `videoWidth / videoHeight`.
- So với container ratio.
- Tính `renderedWidth`, `renderedHeight`, offset X/Y.
- Chỉ nhận pointer trong rendered rectangle.
- Chuyển pointer sang tọa độ normalized 0–1.
- Khi render lại, map normalized point về rendered rectangle hiện tại.

Đây là acceptance criterion quan trọng. Drawing không được lệch khi đổi kích thước cửa sổ hoặc fullscreen.

### 18.3. Tool behavior

- Freehand: thu points theo pointer move, giảm sample nếu khoảng cách quá nhỏ.
- Line: start/end.
- Arrow: line + marker-end.
- Rectangle: normalize start/end khi render.
- Undo/redo bằng command stack client-side.
- Clear thêm một command để có thể undo.
- Chỉ serialize shape final, không serialize DOM/SVG markup.

### 18.4. Hiển thị annotation đã lưu

- Khi click comment có annotation, seek video và hiện annotation.
- Annotation selected giữ nguyên đến khi deselect hoặc play.
- Có thể tự ẩn khi playback chạy quá timestamp khoảng 1–2 giây.
- Public review page cũng render annotation.

---

## 19. Search

Global search trong workspace:

- Debounce 250–350 ms.
- Search project name/description và asset display/original name.
- Command dialog gần search bar ảnh tham chiếu.
- Kết quả group `Projects` và `Videos`.
- Chỉ search trong workspace user có quyền.
- Giới hạn khoảng 10 kết quả/group.
- Escape regex hoặc dùng Mongo text index an toàn.
- Empty state và keyboard navigation.

---

## 20. Public share review

### 20.1. Share dialog

- Chọn permission `View only` hoặc `Can comment`.
- Expiry: Never, 1 day, 7 days, 30 days, custom date.
- Create link.
- Copy link.
- Danh sách link đang hoạt động.
- Revoke link.

### 20.2. Public page

- Không hiển thị internal workspace navigation.
- Hiển thị tên project và asset tối thiểu.
- Stream qua token route.
- Chỉ hiển thị comment `public`.
- Nếu permission `comment`, guest nhập display name trước lần comment đầu.
- Guest name lưu localStorage để tiện dùng lại nhưng vẫn validate server-side.
- Public comment luôn `visibility = public`.
- Rate limit guest comment cơ bản theo token + IP nếu dễ triển khai.

---

## 21. Project CRUD và dashboard behavior

### 21.1. Create project

Dialog fields:

- Name required.
- Description optional.
- Accent/cover color.

Sau create:

- Toast success.
- Navigate vào project hoặc thêm card ngay bằng optimistic update.
- Không tạo duplicate do double submit.

### 21.2. Rename/archive/delete

- Rename inline hoặc dialog.
- Archive đưa project khỏi filter Active.
- Archived project có thể restore.
- Hard delete dùng AlertDialog và yêu cầu xác nhận rõ.
- Hard delete cascade assets, comments, upload sessions, share links và filesystem.

### 21.3. Grid/list preference

- Persist preference trong localStorage.
- Filter/sort reflected trong URL search params nếu hợp lý.
- Sort: Name A–Z, Name Z–A, Recently updated, Oldest updated.

---

## 22. Security checklist

Bắt buộc kiểm tra trước bàn giao:

- Không path traversal.
- Không IDOR: mọi resource phải scope theo workspace/project access.
- Không lưu raw public token trong DB.
- Không log secret/token/password.
- Không render raw HTML comment.
- Không shell interpolate filename/path khi gọi ffmpeg.
- MIME client không được coi là nguồn sự thật.
- Giới hạn file size, chunk size, total chunks.
- Giới hạn annotation payload.
- Stream route auth đúng.
- Share route chỉ đúng asset của token.
- Cookies secure ở production.
- CSRF/same-origin behavior của auth được giữ đúng.
- Rate limit auth và public comment cơ bản.
- Production error không lộ stack.
- `STORAGE_ROOT` không nằm trong public folder.
- `.gitignore` loại media, temp, env.
- Upload session complete phải idempotent và chống race.
- Không cache dữ liệu private bằng public cache.

---

## 23. Accessibility

- Tất cả icon button có accessible name/tooltip.
- Tab order hợp lý.
- Focus visible rõ.
- Player controls dùng keyboard được.
- Slider có label và value text.
- Không chỉ dùng màu để thể hiện resolved/error.
- Contrast đủ trên dark background.
- Tôn trọng `prefers-reduced-motion`.
- Dialog/Sheet trap focus đúng qua shadcn primitives.
- Comment timestamp là button thật, không phải `div` clickable.

---

## 24. Performance

- Không đưa MongoDB hoặc Node-only package vào client bundle.
- Review page chỉ clientize phần player/comments/annotation cần tương tác.
- Lazy load poster.
- Không cập nhật React state 60 lần/giây cho toàn page.
- Upload chunk concurrency tối đa 3.
- Project/assets list có pagination hoặc limit hợp lý, khoảng 24–40 item/lần.
- Range streaming không đọc toàn file.
- Comment polling dừng khi tab hidden.
- Annotation freehand có point sampling để payload không quá lớn.
- Production build không có warning nghiêm trọng.

---

## 25. Error/loading/empty states

Phải có UI rõ cho:

- MongoDB mất kết nối.
- Storage không writable.
- Video file bị xóa khỏi disk.
- Unsupported codec.
- Upload network fail.
- Upload session expired.
- Project không có asset.
- Asset processing.
- Không có comment.
- Share link expired/revoked.
- Permission denied.
- 404 resource.

Không để màn hình trắng hoặc chỉ `console.error`.

---

## 26. Logging và health

### 26.1. Logging

Log server dạng structured object hoặc JSON tối thiểu:

- request/action name
- resource id
- user id nếu có
- duration
- result/error code

Không log body comment đầy đủ, password, token raw hoặc filesystem path nhạy cảm.

### 26.2. Health route

`GET /api/health`

Response ví dụ:

```json
{
  "status": "ok",
  "checks": {
    "mongodb": "ok",
    "storage": "ok",
    "ffprobe": "ok"
  }
}
```

Không trả connection string hoặc path tuyệt đối.

---

## 27. Scripts bắt buộc

`package.json` tối thiểu:

```json
{
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "lint": "eslint . --max-warnings=0",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "playwright test",
    "db:indexes": "tsx scripts/create-indexes.ts",
    "seed": "tsx scripts/seed.ts",
    "cleanup:uploads": "tsx scripts/cleanup-uploads.ts",
    "reconcile:storage": "tsx scripts/reconcile-storage.ts",
    "validate": "pnpm lint && pnpm typecheck && pnpm test && pnpm build"
  }
}
```

`seed.ts` phải idempotent. Trong development có thể tạo:

- demo user
- workspace `Demo Account`
- project `Demo Project`
- optional synthetic 3–5 second test video bằng ffmpeg nếu ffmpeg có sẵn

Không dùng video có bản quyền làm fixture.

---

## 28. Docker deployment

### 28.1. Dockerfile

- Base `node:24-bookworm-slim` hoặc Node LTS stable hiện tại.
- Cài `ffmpeg` ở runtime image.
- Dùng multi-stage build.
- Bật `output: "standalone"` trong Next config.
- Chạy non-root user.
- `STORAGE_ROOT=/data/media`.
- Expose 3000.

### 28.2. Docker Compose

Services:

- `app`
- `mongo`

Volumes:

- `mongo_data:/data/db`
- `media_data:/data/media`

Yêu cầu:

- Restart app không làm mất video.
- Restart Mongo không làm mất dữ liệu.
- App chờ Mongo healthy hoặc retry connection.
- Có healthcheck.

### 28.3. Hạn chế cần ghi rõ trong README

Local filesystem MVP phù hợp một app instance có persistent volume. Không scale ngang nhiều replica trừ khi dùng shared filesystem và coordination. Bước production tiếp theo nên thay `LocalMediaStorage` bằng object storage.

---

## 29. Testing strategy

### 29.1. Unit tests bắt buộc

- `formatStandardTime`.
- `formatFrameNumber`.
- `formatTimecode`.
- FPS fraction parser.
- Range header parser.
- Filename/path sanitization.
- Permission matrix.
- Annotation normalization/map coordinates.
- Annotation Zod limits.
- Share token hash/expiry.

### 29.2. Integration tests bắt buộc

- Create/list/update/archive project.
- Không thể truy cập project workspace khác.
- Create upload session.
- Upload chunk idempotent.
- Complete upload với fixture nhỏ.
- Stream range trả đúng 206/content length.
- Create/edit/delete/resolve comment.
- Comment timestamp ngoài duration bị reject.
- Public share view/comment permission.
- Revoked share link không dùng được.

### 29.3. E2E Playwright bắt buộc

Luồng 1:

1. Sign up/sign in.
2. Tạo project.
3. Upload synthetic MP4 nhỏ.
4. Chờ asset ready.
5. Mở review page.
6. Seek khoảng 1 giây.
7. Tạo text comment.
8. Reload.
9. Click comment và verify video seek gần đúng timestamp.

Luồng 2:

1. Mở drawing mode.
2. Vẽ rectangle hoặc arrow.
3. Gửi comment.
4. Resize viewport hoặc fullscreen rồi thoát.
5. Chọn comment.
6. Verify annotation vẫn bám đúng vùng video.

Luồng 3:

1. Tạo public share link `Can comment`.
2. Mở link trong browser context chưa đăng nhập.
3. Nhập guest name.
4. Gửi public comment.
5. Quay về authenticated page và thấy comment.
6. Revoke link.
7. Verify link không còn truy cập.

### 29.4. Visual check

Chụp screenshot ở ít nhất:

- Dashboard 1440×900.
- Project page 1440×900.
- Review page 1440×900.
- Review page mobile khoảng 390×844.

Lưu vào `docs/screenshots/` để so với bố cục tham chiếu.

---

## 30. Definition of Done

Chỉ coi là hoàn thành khi tất cả điều kiện sau đúng:

- `pnpm lint` pass, không warning.
- `pnpm typecheck` pass.
- `pnpm test` pass.
- `pnpm build` pass.
- E2E core flows pass.
- Tạo project và reload vẫn còn dữ liệu.
- Upload video không buffer toàn file vào memory.
- Upload progress/cancel/retry hoạt động.
- Video stream hỗ trợ seek qua HTTP Range.
- Poster và metadata được tạo.
- Comment lưu timestamp chính xác trong sai số khoảng 100–250 ms.
- Click comment seek đúng.
- Timeline markers hiển thị đúng.
- Drawing freehand/line/arrow/rect lưu và reload được.
- Annotation không lệch khi resize/fullscreen.
- Undo/redo hoạt động trước khi submit.
- Fields panel hiển thị metadata thật.
- Public share view/comment và revoke hoạt động.
- Authorization ngăn truy cập chéo workspace/project.
- Docker Compose restart vẫn giữ DB và video.
- README đủ để một dev mới chạy trong khoảng 10–15 phút.
- Không còn mock data bắt buộc, nút chết hoặc route placeholder trong luồng chính.

---

## 31. Implementation phases

### Phase 0 — Bootstrap và guardrails

- Scaffold Next.js stable mới nhất, TypeScript, Tailwind v4, shadcn.
- Cấu hình ESLint, Prettier, Vitest, Playwright.
- Tạo `env.ts`, `.env.example`, `.gitignore`.
- Tạo app shell dark cơ bản.
- Tạo `docs/DECISIONS.md`, `docs/IMPLEMENTATION_STATUS.md`, `docs/TEST_PLAN.md`.
- Chạy baseline lint/typecheck/build.

Exit criteria: app boot được, dark shell render, toàn bộ quality command pass.

### Phase 1 — MongoDB, auth, workspace, permission

- Mongo singleton an toàn với hot reload.
- Better Auth email/password + Mongo adapter.
- Sign-in/sign-up/sign-out pages.
- Auto-create workspace/membership.
- Permission helpers và tests.
- Create indexes script.

Exit criteria: user đăng ký, đăng nhập, workspace persist, route private được bảo vệ.

### Phase 2 — Dashboard và project CRUD

- Icon rail, top search placeholder functional shell.
- Workspace header.
- Grid/list project view.
- Create/rename/archive/restore/delete project.
- Sort/filter URL state.
- Empty/loading/error states.

Exit criteria: project CRUD thật trong MongoDB, reload vẫn đúng, UI gần ảnh dashboard.

### Phase 3 — Storage và chunk upload

- `MediaStorage` interface và `LocalMediaStorage`.
- Upload session API.
- Chunk PUT streaming.
- Resume/status/cancel/complete.
- Atomic assembly, SHA-256, magic byte validation.
- Upload queue UI.
- Cleanup script.

Exit criteria: upload file lớn theo chunk, progress/cancel/retry, không buffer toàn file.

### Phase 4 — Metadata, poster và asset browser

- ffprobe metadata.
- ffmpeg poster.
- Codec compatibility.
- Asset grid/list.
- Processing/error status.
- Rename/delete asset.
- Fields data model.

Exit criteria: upload xong có poster, duration, resolution, fps và card asset.

### Phase 5 — Video review player

- Review route/layout.
- Authenticated Range stream.
- Custom controls.
- Time format menu.
- Keyboard shortcuts.
- Prev/next asset và `1 of N`.
- Responsive comment panel shell.

Exit criteria: video phát/seek/fullscreen ổn định, Range tests pass, UI gần ảnh player.

### Phase 6 — Timeline comments

- Comment API/repository/validation.
- Comments panel/composer.
- Marker trên timeline.
- Seek khi click comment.
- Edit/delete/resolve.
- Visibility project/public.
- Polling nhẹ.

Exit criteria: comment persist, marker sync, reload vẫn đúng.

### Phase 7 — Drawing annotations

- SVG overlay.
- Rendered video rectangle mapping.
- Freehand, line, arrow, rectangle.
- Palette, undo, redo, clear.
- Lưu annotation trong comment.
- Render annotation selected/public.
- Resize/fullscreen tests.

Exit criteria: annotation không lệch ở mọi kích thước kiểm thử.

### Phase 8 — Fields, search và share links

- Fields tab hoàn chỉnh.
- Global search command.
- Share dialog.
- Token hash/expiry/revoke.
- Public review page và guest comments.

Exit criteria: search và public review flow E2E pass.

### Phase 9 — Hardening, Docker, docs, polish

- Security checklist.
- Health route.
- Reconcile storage script.
- Dockerfile + Compose persistent volumes.
- Responsive/mobile polish.
- Accessibility pass.
- Screenshots.
- README.
- Full validate + E2E.

Exit criteria: toàn bộ Definition of Done đạt.

---

## 32. README bắt buộc phải có

README cuối cùng phải giải thích:

1. Product overview.
2. Tech stack.
3. Prerequisites: Node LTS, pnpm, MongoDB, ffmpeg hoặc Docker.
4. Local setup từng lệnh.
5. ENV variables.
6. Seed demo account.
7. Storage layout.
8. Upload protocol.
9. Range streaming.
10. Auth/permission model.
11. Test commands.
12. Docker deployment.
13. Known MVP limitations.
14. Hướng nâng cấp sang S3/R2 và transcoding trong tương lai.

---

## 33. Acceptance notes cho visual review

Khi tự đánh giá UI, ưu tiên các điểm sau:

- Nền rất tối, panel tách rõ bằng border nhẹ.
- Rail trái hẹp và cố định.
- Dashboard có nhiều khoảng trống, project card không quá lớn.
- Primary action màu tím.
- Player chiếm phần lớn viewport.
- Comment panel cố định bên phải trên desktop.
- Bottom player controls màu đen.
- Time format menu có `Frames`, `Standard`, `Timecode`.
- Comment composer có drawing button và visibility selector.
- Drawing toolbar nổi, compact, tương tự ảnh tham chiếu.
- Không cố copy từng pixel; ưu tiên tính nhất quán, accessibility và responsive.

---

## 34. Kết quả bàn giao mong đợi

Agent phải bàn giao repository chạy được gồm:

- Source code hoàn chỉnh.
- MongoDB indexes.
- Persistent local media storage.
- Auth và permission.
- Project CRUD.
- Chunked video upload.
- Video metadata/poster.
- Range streaming player.
- Timeline comments.
- Vector drawing annotations.
- Search.
- Public share links.
- Tests.
- Docker Compose.
- README và docs quyết định.

Không bàn giao chỉ bằng mockup, wireframe hoặc danh sách TODO.

---

# PHẦN II — PRODUCT PHASE 2: CONTENT WORKFLOW & COLLABORATION

> MVP ở Phần I được xem là baseline đã hoàn thành. Phase 2 mở rộng sản phẩm từ một công cụ upload/review video thành hệ thống quản lý quy trình sản xuất nội dung có phân quyền, duyệt hai cấp, quản lý phiên bản, dashboard, activity log và thông báo.

## 35. Mục tiêu Phase 2

Phase 2 phải bổ sung đầy đủ các năng lực sau:

1. Một workspace có thể có nhiều project; một project có nhiều video.
2. Mỗi video là một nội dung logic và có một hoặc nhiều phiên bản file.
3. Nội dung bắt buộc đi qua hai bước duyệt theo đúng thứ tự:
   - Internal review.
   - Client review.
4. Feedback yêu cầu chỉnh sửa phải tạo phiên bản mới; không ghi đè file của phiên bản cũ.
5. Có các vai trò riêng cho admin, content creator, internal reviewer và client reviewer.
6. Admin quản lý project, thành viên và việc gán vai trò.
7. Video có thể gắn nhiều tag, filter và group theo tag.
8. Có activity log theo workspace, project, video và version.
9. Có dashboard theo vai trò, hiển thị công việc cần xử lý và tiến độ duyệt.
10. Có thông báo trong ứng dụng cho các sự kiện quan trọng.
11. Client review có hai loại yêu cầu: `standard` trong 24 giờ và `urgent` trong 5 giờ.
12. Nếu hết thời hạn mà khách hàng chưa phản hồi, version được hệ thống tự động duyệt.
13. Giữ tương thích với video, comment, share link và storage đã có từ MVP.

Phase 2 không được làm suy giảm các chức năng đã hoàn thành ở MVP.

---

## 36. Thuật ngữ và quyết định nền tảng

### 36.1. Phân biệt video và version

- **Video** là nội dung logic trong project, ví dụ `TVC Summer Campaign 30s`.
- **Video version** là một file cụ thể của video, ví dụ `v1`, `v2`, `v3`.
- Collection `assets` hiện có của MVP tiếp tục đại diện cho file vật lý và được mở rộng để trở thành version của một video.
- Collection `videos` mới quản lý tên nội dung, project, tag, version hiện tại và version đã được duyệt.
- Không overwrite file của version cũ.
- Comment, annotation, quyết định duyệt và feedback luôn gắn với đúng `assetId`/version mà người dùng đã xem.

### 36.2. Hai cấp duyệt cố định

Quy trình chuẩn của Phase 2 là:

```text
Draft
  → Pending internal review
    → Internal changes requested → New version → Pending internal review
    → Pending client review
      → Client changes requested → New version → Pending internal review
      → Client approved
      → Auto-approved when deadline expires without client response
```

Mọi version mới, kể cả version tạo ra từ feedback của khách hàng, đều phải quay lại internal review. Không cho phép bỏ qua internal review để gửi thẳng lại khách hàng.

Trong Phase 2, mỗi stage chỉ cần một quyết định hợp lệ từ một reviewer đang được gán cho video để hoàn tất stage. Action quyết định đầu tiên thắng bằng atomic transition; quorum, biểu quyết nhiều người và approval song song nằm ngoài phạm vi Phase 2.

### 36.3. Phạm vi vai trò

- `workspace_owner` và `workspace_admin` có phạm vi workspace.
- `project_admin`, `content_creator`, `internal_reviewer`, `client_reviewer` và `viewer` có phạm vi project.
- Một người dùng có thể có nhiều role trong cùng một project.
- Quyền thực thi được tính từ tập permission của các role, nhưng các quy tắc chống tự duyệt vẫn được áp dụng.
- Role hệ thống là cố định trong Phase 2; admin được thêm thành viên, gỡ thành viên và gán/bỏ role, chưa cần trình tạo custom role.

### 36.4. Client reviewer và public share

- `client_reviewer` là thành viên được mời vào project và phải đăng nhập để đưa ra quyết định duyệt chính thức.
- Public review link của MVP vẫn dùng được để xem hoặc comment.
- Guest qua public share link không được approve hoặc request changes trong workflow chính thức.
- Client reviewer không được thấy internal-only comment, internal decision note hoặc version draft chưa gửi khách hàng.

---

## 37. Vai trò và permission matrix

### 37.1. Các role hệ thống

| Role | Mục đích |
| --- | --- |
| `workspace_owner` | Chủ workspace, toàn quyền và là vai trò được bảo vệ. |
| `workspace_admin` | Quản lý project, thành viên, phân quyền và cấu hình workspace. |
| `project_admin` | Quản trị một project cụ thể, thành viên, tag và workflow của project đó. |
| `content_creator` | Tạo nội dung, upload version, cập nhật metadata và gửi internal review. |
| `internal_reviewer` | Kiểm duyệt nội bộ, comment nội bộ, yêu cầu chỉnh sửa hoặc chuyển bản đạt sang client review. |
| `client_reviewer` | Xem version đã qua internal review, comment phía khách hàng, yêu cầu chỉnh sửa hoặc approve. |
| `viewer` | Chỉ xem các nội dung/version được phép thấy, không được thay đổi workflow. |

### 37.2. Permission matrix bắt buộc

| Hành động | Owner/Admin | Project admin | Creator | Internal reviewer | Client reviewer | Viewer |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| Tạo project | ✓ | — | — | — | — | — |
| Sửa/archive project | ✓ | ✓ project được gán | — | — | — | — |
| Quản lý thành viên workspace | ✓ | — | — | — | — | — |
| Quản lý thành viên/role trong project | ✓ | ✓ | — | — | — | — |
| Tạo video | ✓ | ✓ | ✓ | — | — | — |
| Upload version mới | ✓ | ✓ | ✓ | — | — | — |
| Sửa metadata video | ✓ | ✓ | ✓ khi chưa submit | — | — | — |
| Gán tag có sẵn | ✓ | ✓ | ✓ | — | — | — |
| Quản lý danh mục tag | ✓ | ✓ | — | — | — | — |
| Gửi internal review | ✓ | ✓ | ✓ | — | — | — |
| Comment nội bộ | ✓ | ✓ | ✓ | ✓ | — | viewer nội bộ nếu được bật |
| Request internal changes | override có lý do | ✓ | — | ✓ | — | — |
| Approve internal / gửi khách hàng | override có lý do | ✓ | — | ✓ | — | — |
| Xem client-visible version | ✓ | ✓ | ✓ | ✓ | ✓ | nếu được gán |
| Comment phía khách hàng | ✓ | ✓ | — | — | ✓ | — |
| Request client changes | override có lý do | — | — | — | ✓ | — |
| Client approve | override có lý do | — | — | — | ✓ | — |
| Xem activity log | ✓ | ✓ | theo resource được xem | theo resource được xem | client-visible event | read-only event |

### 37.3. Quy tắc bảo vệ workflow

- Người upload version không được tự internal approve version đó, kể cả khi đồng thời có role `internal_reviewer`.
- Một `client_reviewer` không được duyệt version khi version chưa có internal approval hợp lệ.
- Admin override chỉ dùng khi cần khôi phục vận hành; bắt buộc nhập lý do và ghi activity log riêng.
- Không cho gỡ `workspace_owner` cuối cùng.
- Không cho admin tự hạ quyền nếu việc đó khiến workspace không còn owner/admin hoạt động.
- Thay đổi role phải có hiệu lực ngay ở server; không chỉ ẩn/hiện nút ở UI.
- Mọi repository/action vẫn phải kiểm tra workspace, project membership và permission để chống IDOR.

---

## 38. Workflow duyệt nội dung

### 38.1. Trạng thái version

```ts
type VideoVersionWorkflowStatus =
  | "draft"
  | "pending_internal_review"
  | "internal_changes_requested"
  | "pending_client_review"
  | "client_changes_requested"
  | "approved"
  | "superseded"
  | "archived"
```

Trạng thái upload/processing của MVP vẫn tách riêng khỏi trạng thái workflow. Chỉ asset có processing status `ready` mới được submit review.

### 38.2. Transition table

| Trạng thái hiện tại | Action | Role | Trạng thái tiếp theo | Side effects bắt buộc |
| --- | --- | --- | --- | --- |
| `draft` | Submit internal review | Creator | `pending_internal_review` | Lock file/metadata cần thiết, tạo event và notify internal reviewers. |
| `pending_internal_review` | Request changes | Internal reviewer | `internal_changes_requested` | Lưu decision/note, notify creator. |
| `pending_internal_review` | Approve internal | Internal reviewer | `pending_client_review` | Tạo client review request theo loại đã chọn, tính deadline, lưu decision và notify client reviewers. |
| `internal_changes_requested` | Create new version | Creator | Version mới là `draft` | Version cũ giữ nguyên; version mới trỏ về version nguồn. |
| `pending_client_review` | Request changes | Client reviewer | `client_changes_requested` | Lưu decision/note, notify creator và internal reviewers. |
| `pending_client_review` | Approve | Client reviewer | `approved` | Lưu decision, set `approvedVersionId`, notify project team. |
| `pending_client_review` | Deadline expired without response | System worker | `approved` | Lưu auto-approval decision, set `approvedVersionId`, ghi activity và notify client/project team. |
| `client_changes_requested` | Create new version | Creator | Version mới là `draft` | Version mới bắt buộc quay lại internal review. |
| `approved` | Create new version | Creator/Admin | Version mới là `draft` | Giữ lịch sử version đã duyệt; nội dung hiện có bản mới chưa duyệt. |

### 38.3. Quy tắc transition

- Transition chạy trong transaction MongoDB khi deployment hỗ trợ replica set; nếu local standalone thì dùng atomic conditional update và idempotency key.
- Request phải gửi `expectedStatus` hoặc revision number để chống hai reviewer quyết định đồng thời trên trạng thái cũ.
- Một action retry không được tạo hai decision, hai notification hoặc hai activity event.
- Chỉ version mới nhất của video được submit vào workflow.
- Version đang review là read-only đối với file và các metadata ảnh hưởng nội dung.
- Rename tiêu đề video logic vẫn cho phép với admin; thay đổi này phải được log.
- Khi một reviewer mở version cũ, UI phải hiển thị rõ `Previous version` và chặn action workflow.
- `approved` là approval của một version cụ thể, không có nghĩa mọi version tương lai tự động được duyệt.
- Client decision hợp lệ từ cả trạng thái request `pending` và `responded`; trạng thái `responded` chỉ có nghĩa khách hàng đã phản hồi và auto-approval đã bị hủy.
- Deadline được tính và thực thi bằng thời gian UTC của server, không tin timestamp hoặc đồng hồ từ client.

### 38.4. Decision record

Mỗi quyết định phải là bản ghi immutable:

```ts
type ReviewStage = "internal" | "client"
type ReviewDecisionType =
  | "approved"
  | "auto_approved"
  | "changes_requested"
  | "admin_override"

interface ReviewDecisionDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  videoId: ObjectId
  assetId: ObjectId
  versionNumber: number
  stage: ReviewStage
  decision: ReviewDecisionType
  note: string | null
  decisionSource: "user" | "system"
  decidedBy: string | null
  idempotencyKey: string
  createdAt: Date
}
```

Indexes:

- unique `{ idempotencyKey: 1 }`
- `{ assetId: 1, stage: 1, createdAt: -1 }`
- `{ projectId: 1, createdAt: -1 }`

Không update hoặc delete decision thông thường. Nếu quyết định bị vô hiệu hóa do admin can thiệp, tạo decision/event mới tham chiếu record cũ.

### 38.5. Hai loại yêu cầu client review

```ts
type ClientReviewRequestType = "standard" | "urgent"

const CLIENT_REVIEW_TIMEOUT_HOURS: Record<ClientReviewRequestType, number> = {
  standard: 24,
  urgent: 5,
}
```

- `standard` (`Thường`): deadline đúng 24 giờ sau khi version được gửi sang client review.
- `urgent` (`Urgent`): deadline đúng 5 giờ sau khi version được gửi sang client review.
- Đây là giờ trôi qua thực tế, tính cả buổi tối, cuối tuần và ngày lễ. Business calendar nằm ngoài phạm vi Phase 2.
- Deadline bắt đầu tại `clientSubmittedAt`, không bắt đầu khi tạo draft hoặc submit internal review.
- `standard` là giá trị mặc định.
- Creator chọn loại yêu cầu khi submit internal review; internal reviewer nhìn thấy loại đã chọn trước khi approve.
- Workspace owner/admin hoặc project admin có thể đổi loại trong lúc còn internal review.
- Sau khi đã gửi khách hàng, request type và deadline là immutable. Muốn đổi phải cancel/reissue bằng quyền admin, nhập lý do và tạo activity event; không được âm thầm kéo dài deadline.
- Reissue tạo `requestNumber` mới và deadline mới tính từ thời điểm reissue. Việc cancel request đang active phải atomically đi kèm reissue hoặc reopen version; không để version `pending_client_review` mà không có active request.
- UI luôn hiển thị label loại yêu cầu, deadline tuyệt đối theo timezone người xem và countdown còn lại.

### 38.6. Định nghĩa “khách hàng đã phản hồi”

Một client review request được xem là đã có phản hồi khi một `client_reviewer` đang được gán thực hiện ít nhất một trong các action sau trước deadline:

- Tạo comment có `audience = client` trên đúng version.
- Chọn `Request changes`.
- Chọn `Approve`.

Các hành vi sau không được tính là phản hồi:

- Chỉ mở link, xem video hoặc download.
- Comment của creator/internal reviewer/admin.
- Comment của guest qua public share link.
- Comment trên version khác.

Comment đầu tiên của client reviewer phải atomically chuyển review request từ `pending` sang `responded`, lưu `firstClientResponseAt` và hủy điều kiện auto-approval. Version vẫn ở `pending_client_review` cho tới khi client reviewer đưa ra quyết định `Approve` hoặc `Request changes`.

### 38.7. Tự động duyệt khi hết hạn

- Chỉ client review mới có auto-approval; internal review không bao giờ tự động duyệt.
- Khi `dueAt <= serverNow` và request vẫn là `pending`, worker tự động chuyển version sang `approved`.
- Auto-approval phải tạo `ReviewDecisionDocument` với `decision = auto_approved`, `decisionSource = system`, `decidedBy = null`.
- `video.approvedAssetId` phải trỏ tới version vừa được tự động duyệt, giống manual approval.
- Activity log và UI phải ghi rõ `Automatically approved after no client response`, không giả mạo tên client reviewer.
- Client reviewer, creator, internal reviewer và project admin đều nhận notification về kết quả tự động duyệt.
- Nếu server/worker downtime qua deadline, worker phải catch up ngay khi chạy lại và duyệt các request đủ điều kiện theo deadline gốc.
- Không backdate `createdAt` của decision; lưu cả deadline gốc và thời điểm worker thực thi để đo độ trễ vận hành.
- Nếu client response và worker chạy đồng thời tại deadline, mutation đầu tiên thắng bằng conditional update/transaction. Nếu response thắng thì không auto-approve; nếu auto-approval thắng thì response sau đó không tự đảo ngược approval.
- Client vẫn có thể comment trên version đã auto-approved nếu quyền comment còn hiệu lực, nhưng comment đó không hủy approval. Chỉ admin/project admin có thể reopen và phải nhập lý do.

---

## 39. Quản lý phiên bản video

### 39.1. Tạo version mới

Creator có thể tạo version mới khi:

- Version hiện tại đang ở `internal_changes_requested`.
- Version hiện tại đang ở `client_changes_requested`.
- Video đã `approved` nhưng cần phát hành bản cập nhật mới.
- Admin/project admin chủ động reopen nội dung và ghi lý do.

Form upload version mới bắt buộc có:

- File video.
- `changeSummary`: mô tả ngắn thay đổi so với version trước.
- `basedOnAssetId`: version nguồn; server phải xác nhận cùng video.

### 39.2. Tính bất biến

- File gốc, checksum, version number và người upload của version đã tạo không được sửa.
- Version number tăng tuần tự `1, 2, 3...` theo từng video.
- Dùng atomic counter/transaction để hai upload đồng thời không tạo trùng version number.
- Storage path tiếp tục dùng ID server, không dùng tên video/version từ người dùng.
- Xóa video mặc định là soft delete toàn bộ video logic; không cho xóa riêng version đã tham gia review nếu không có quyền admin đặc biệt.

### 39.3. Feedback qua các version

- Comment/annotation không tự động chuyển sang version mới vì timestamp và khung hình có thể đã thay đổi.
- Creator có màn hình checklist feedback của version nguồn khi tạo version mới.
- Creator có thể đánh dấu từng feedback là `addressed`, `not_addressed` hoặc `not_applicable` trên version mới và thêm note.
- Bản ghi liên kết feedback không sửa comment gốc.
- Internal reviewer phải nhìn thấy change summary và checklist này khi review version mới.
- Client reviewer chỉ thấy feedback/client comment của họ và trạng thái xử lý tương ứng; không thấy internal feedback.

```ts
interface FeedbackResolutionDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  videoId: ObjectId
  sourceAssetId: ObjectId
  targetAssetId: ObjectId
  sourceCommentId: ObjectId
  resolution: "addressed" | "not_addressed" | "not_applicable"
  note: string | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}
```

### 39.4. UI version history

Trang review phải có version selector:

- Hiển thị `v1`, `v2`, `v3` cùng status và ngày tạo.
- Version hiện tại có badge `Current`.
- Version được khách hàng duyệt có badge `Approved`.
- Chuyển version phải tải đúng video, comment, annotation và decision của version đó.
- Version cũ là read-only đối với workflow action.
- Có panel `Changes in this version` hiển thị `changeSummary` và feedback resolution.
- Side-by-side visual compare không bắt buộc trong Phase 2.

---

## 40. Data model mở rộng

### 40.1. `videos`

```ts
type VideoLifecycleStatus = "active" | "archived" | "deleted"

interface VideoDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId

  title: string
  description: string
  lifecycleStatus: VideoLifecycleStatus
  tagIds: ObjectId[]

  internalReviewerIds: string[]
  clientReviewerIds: string[]

  currentAssetId: ObjectId | null
  approvedAssetId: ObjectId | null
  latestVersionNumber: number

  createdBy: string
  createdAt: Date
  updatedAt: Date
  archivedAt: Date | null
  deletedAt: Date | null
}
```

Indexes:

- `{ projectId: 1, lifecycleStatus: 1, updatedAt: -1 }`
- `{ projectId: 1, tagIds: 1, updatedAt: -1 }`
- `{ projectId: 1, internalReviewerIds: 1, updatedAt: -1 }`
- `{ projectId: 1, clientReviewerIds: 1, updatedAt: -1 }`
- text index cho `title`, `description`.

`currentAssetId` chỉ được phép là `null` trong lúc video vừa được khởi tạo nhưng upload đầu tiên chưa tạo được asset. Video rỗng quá thời gian cleanup phải được reconcile/xóa. Reviewer được gán phải là project member active có role tương ứng; nếu form không chọn riêng thì lấy từ reviewer mặc định của project.

### 40.2. Mở rộng `assets` thành video version

Thêm các field sau vào `AssetDocument` hiện có:

```ts
interface VideoVersionFields {
  videoId: ObjectId
  versionNumber: number
  basedOnAssetId: ObjectId | null
  changeSummary: string
  workflowStatus: VideoVersionWorkflowStatus
  workflowRevision: number

  internalSubmittedAt: Date | null
  internalApprovedAt: Date | null
  internalApprovedBy: string | null
  clientSubmittedAt: Date | null
  clientApprovedAt: Date | null
  clientApprovedBy: string | null
  activeClientReviewRequestId: ObjectId | null
}
```

Indexes bổ sung:

- unique `{ videoId: 1, versionNumber: 1 }`
- `{ projectId: 1, workflowStatus: 1, updatedAt: -1 }`
- `{ videoId: 1, createdAt: -1 }`

### 40.3. Mở rộng `workspace_members`

```ts
type Phase2WorkspaceRole = "workspace_owner" | "workspace_admin"
```

- Mỗi workspace phải luôn có ít nhất một `workspace_owner` active.
- Workspace role không được cấp qua API project membership.
- Owner có thể promote/demote admin; chỉ owner được chuyển quyền owner.
- Project permission của owner/admin được suy ra ở server, không cần tạo duplicate `project_members` cho mọi project.

### 40.4. `project_members`

```ts
type ProjectRole =
  | "project_admin"
  | "content_creator"
  | "internal_reviewer"
  | "client_reviewer"
  | "viewer"

interface ProjectMemberDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  userId: string
  roles: ProjectRole[]
  status: "active" | "suspended"
  invitedBy: string
  createdAt: Date
  updatedAt: Date
}
```

Indexes:

- unique `{ projectId: 1, userId: 1 }`
- `{ userId: 1, status: 1, updatedAt: -1 }`
- `{ projectId: 1, roles: 1 }`

### 40.5. `project_invitations`

```ts
interface ProjectInvitationDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  emailNormalized: string
  roles: ProjectRole[]
  tokenHash: string
  invitedBy: string
  expiresAt: Date
  acceptedAt: Date | null
  revokedAt: Date | null
  createdAt: Date
}
```

- Token raw không lưu DB và không log.
- Invitation hết hạn mặc định sau 7 ngày.
- Accept invitation phải xác nhận email tài khoản trùng email được mời.
- Client reviewer chỉ được cấp quyền trên project đã mời, không tự động trở thành workspace member có thể duyệt project khác.

### 40.6. Mở rộng `comments`

Thay `visibility = project | public` bằng mô hình tương thích sau:

```ts
type CommentAudience = "internal" | "client" | "public"
```

- Comment MVP có `visibility = project` migrate thành `audience = internal`.
- Comment MVP có `visibility = public` migrate thành `audience = public`.
- Internal reviewer và creator có thể tạo `internal` comment.
- Client reviewer tạo `client` comment.
- Guest share link tạo `public` comment.
- Client reviewer chỉ đọc `client` comment và các `public` comment được project admin cho phép hiển thị.
- Không dựa vào client filter để giấu internal comment; query/repository phải lọc ở server.

### 40.7. Mở rộng `projects`

```ts
type Phase2ProjectStatus = "active" | "on_hold" | "completed" | "archived"

interface ProjectPhase2Fields {
  status: Phase2ProjectStatus
  clientName: string | null
  dueAt: Date | null
  defaultInternalReviewerIds: string[]
  defaultClientReviewerIds: string[]
}
```

- `dueAt` là optional, dùng để ưu tiên dashboard; chưa có scheduler phức tạp.
- Default reviewer giúp prefill người nhận thông báo, không thay thế kiểm tra role thực tế.

### 40.8. `review_requests`

Mỗi lần một version được gửi sang client review phải có một request riêng để lưu loại yêu cầu, deadline và trạng thái phản hồi. Không suy ra deadline động từ `updatedAt`.

```ts
type ClientReviewRequestStatus =
  | "pending"
  | "responded"
  | "approved"
  | "changes_requested"
  | "auto_approved"
  | "cancelled"

interface ClientReviewRequestDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  videoId: ObjectId
  assetId: ObjectId
  requestNumber: number

  requestType: ClientReviewRequestType
  timeoutHours: 24 | 5
  status: ClientReviewRequestStatus

  requestedBy: string
  submittedAt: Date
  dueAt: Date
  firstClientResponseAt: Date | null
  completedAt: Date | null
  autoApprovedAt: Date | null

  cancelledBy: string | null
  cancelledAt: Date | null
  cancellationReason: string | null

  workflowRevisionAtSubmit: number
  createdAt: Date
  updatedAt: Date
}
```

Indexes:

- unique `{ assetId: 1, requestNumber: 1 }`
- `{ status: 1, dueAt: 1 }` để worker scan request đến hạn.
- `{ projectId: 1, status: 1, dueAt: 1 }` cho review queue/dashboard.
- `{ videoId: 1, createdAt: -1 }` cho request history.

`timeoutHours` là snapshot của rule tại lúc gửi để lịch sử không thay đổi nếu product policy tương lai đổi. Chỉ request `pending` mới đủ điều kiện auto-approval; `responded` bắt buộc chờ manual decision.

---

## 41. Project management

### 41.1. Admin quản lý project

Workspace owner/admin phải có trang quản trị project cho phép:

- Tạo project.
- Sửa tên, mô tả, client, màu, due date và status.
- Archive/restore project.
- Xem số lượng video theo workflow status.
- Gán project admin.
- Thêm/gỡ thành viên và gán nhiều role.
- Thiết lập internal reviewer/client reviewer mặc định.
- Xem activity gần nhất của project.

Project admin chỉ thao tác trong project được gán.

### 41.2. Member management

- Tìm thành viên hiện có trong workspace để thêm vào project.
- Mời người mới bằng email.
- Hiển thị trạng thái `Invited`, `Active`, `Suspended`, `Expired`.
- Resend/revoke invitation.
- Gán nhiều role bằng checkbox có mô tả permission rõ ràng.
- Mọi thay đổi membership/role đều cần confirmation khi làm mất quyền đang có và phải ghi activity log.
- Không để client reviewer nhìn thấy danh sách thành viên nội bộ ngoài tên tác giả trên comment được phép hiển thị.

### 41.3. Project overview

Project page có các tab:

- `Videos`: danh sách tất cả video logic, không lặp card cho từng version.
- `Review queue`: group theo `Internal review`, `Client review`, `Changes requested`, `Approved`.
- `Activity`: activity stream của project.
- `Members`: chỉ admin/project admin.
- `Settings`: chỉ admin/project admin.

---

## 42. Tags và tổ chức video

### 42.1. `tags`

```ts
interface TagDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId
  name: string
  nameNormalized: string
  color: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
  archivedAt: Date | null
}
```

Indexes:

- unique partial index `{ projectId: 1, nameNormalized: 1 }` với tag chưa archive.
- `{ projectId: 1, updatedAt: -1 }`.

### 42.2. Quy tắc tag

- Tag thuộc một project, không dùng chéo project trong Phase 2.
- Một video có thể có nhiều tag.
- Project admin/admin tạo, rename, recolor và archive tag.
- Content creator được gán tag có sẵn vào video mình có quyền sửa.
- Xóa tag là archive; phải gỡ khỏi filter mặc định nhưng không làm mất lịch sử activity.
- `name`: 1–40 ký tự, unique case-insensitive trong project.
- `color`: chỉ chọn từ palette hệ thống.

### 42.3. List, filter và group

Video browser phải hỗ trợ:

- Search theo title/description.
- Filter theo một hoặc nhiều tag.
- Filter theo workflow status.
- Filter theo creator/reviewer nếu người xem có quyền thấy thông tin đó.
- Sort theo recently updated, name, created date, due date gần nhất.
- Group by tag hoặc workflow status.
- Video có nhiều tag xuất hiện trong từng group liên quan khi group by tag; UI phải cho biết đây là cùng một video, không tạo record duplicate.
- Có group `Untagged`.
- Filter/group/sort được phản ánh trên URL search params để có thể copy link.

---

## 43. Activity log

### 43.1. Mục tiêu

Activity log trả lời được: ai đã làm gì, trên project/video/version nào, vào thời điểm nào và workflow thay đổi từ đâu sang đâu.

### 43.2. `activity_logs`

```ts
interface ActivityLogDocument {
  _id: ObjectId
  workspaceId: ObjectId
  projectId: ObjectId | null
  videoId: ObjectId | null
  assetId: ObjectId | null

  actor:
    | { type: "user"; userId: string }
    | { type: "guest"; name: string }
    | { type: "system" }

  action: string
  entityType: "workspace" | "project" | "member" | "video" | "version" | "comment" | "review" | "tag"
  entityId: string
  summary: string
  metadata: Record<string, string | number | boolean | null>
  createdAt: Date
}
```

Indexes:

- `{ workspaceId: 1, createdAt: -1 }`
- `{ projectId: 1, createdAt: -1 }`
- `{ videoId: 1, createdAt: -1 }`
- `{ actor.userId: 1, createdAt: -1 }`

### 43.3. Event bắt buộc

Ghi activity tối thiểu cho:

- Project create/update/status/archive/restore.
- Member invited/joined/removed/suspended.
- Role assigned/removed.
- Video create/rename/archive/restore.
- Version uploaded/processing failed/ready.
- Version submitted for internal review.
- Internal changes requested/internal approved.
- Version sent to client review, kèm request type và deadline.
- Client gửi phản hồi đầu tiên làm dừng auto-approval timer.
- Client review request bị cancel/reissue hoặc đổi type trước khi gửi.
- Client changes requested/client approved.
- Version được hệ thống auto-approved và độ trễ so với deadline.
- Admin override/reopen.
- Tag create/update/archive và tag assigned/removed.
- Comment create/edit/delete/resolve.
- Public share link create/revoke.

### 43.4. Quy tắc an toàn và hiển thị

- Activity record là append-only với luồng ứng dụng thông thường.
- Không lưu token, email đầy đủ trong metadata không cần thiết, comment body đầy đủ, secret hoặc path filesystem.
- `summary` do server tạo từ action + entity snapshot an toàn, không nhận HTML từ client.
- Client reviewer chỉ nhận các event liên quan version/client feedback được phép thấy.
- Internal role có thể thấy event nội bộ trong project được gán.
- Workspace activity page có pagination cursor; không tải toàn bộ log một lần.
- Project page và video page có activity feed đã scope.
- Activity log Phase 2 là product history, chưa tuyên bố là enterprise compliance audit log bất biến ở cấp hạ tầng.

---

## 44. Thông báo

### 44.1. Kênh Phase 2

Phase 2 bắt buộc có in-app notification. Email notification, push notification và Slack integration nằm ngoài phạm vi bắt buộc.

### 44.2. `notifications`

```ts
interface NotificationDocument {
  _id: ObjectId
  recipientId: string
  workspaceId: ObjectId
  projectId: ObjectId | null
  videoId: ObjectId | null
  assetId: ObjectId | null
  actorId: string | null

  type: string
  title: string
  body: string
  href: string
  dedupeKey: string | null

  readAt: Date | null
  archivedAt: Date | null
  createdAt: Date
}
```

Indexes:

- `{ recipientId: 1, readAt: 1, createdAt: -1 }`
- `{ recipientId: 1, createdAt: -1 }`
- partial/TTL index cho notification đã archive nếu áp dụng retention.

### 44.3. Trigger bắt buộc

| Sự kiện | Người nhận |
| --- | --- |
| Được thêm vào project hoặc đổi role | Thành viên bị tác động. |
| Version được submit internal review | Internal reviewer được gán/default reviewer. |
| Internal changes requested | Creator của version và project admin. |
| Internal approved/sent to client | Creator và client reviewer; notification phải ghi `Standard/Urgent`, deadline và countdown. |
| Client review sắp hết hạn | Client reviewer; gửi trước 4 giờ với Standard và trước 1 giờ với Urgent, idempotent. |
| Client comment mới | Creator, internal reviewer liên quan và project admin. |
| Client changes requested | Creator, internal reviewer và project admin. |
| Client approved | Creator, internal reviewer và project admin. |
| Version được auto-approved | Client reviewer, creator, internal reviewer và project admin. |
| Được mention trong comment | Người được mention nếu có quyền xem comment. |
| Upload/processing thất bại | Người upload và project admin. |
| Due date sắp đến | Project admin và creator liên quan, nếu có scheduled job. |

### 44.4. Hành vi UI/API

- Bell ở app shell hiển thị unread count.
- Popover hiển thị notification gần nhất; trang `Notifications` có lịch sử đầy đủ.
- Click notification mark read và điều hướng đúng project/video/version/comment.
- Hỗ trợ mark one read/unread và mark all read.
- Notification không được trỏ tới resource người nhận đã mất quyền; route đích vẫn kiểm tra authorization.
- Dedupe các event lặp do retry; comment liên tiếp có thể group theo video trong khoảng ngắn.
- Polling 15–30 giây và dừng khi tab hidden là đủ cho Phase 2; chưa bắt buộc WebSocket.
- Có preference mute notification theo project, nhưng vẫn giữ các thông báo bảo mật/thay đổi quyền quan trọng.
- Notification client review phải dùng `dueAt` do server trả về; countdown trên client chỉ để hiển thị và không quyết định auto-approval.
- Reminder deadline và auto-approval notification không bị tắt bởi project mute để tránh khách hàng bị tự duyệt mà không có cảnh báo.

Preference có thể lưu trong collection riêng để không làm phình user/session document:

```ts
interface NotificationPreferenceDocument {
  _id: ObjectId
  userId: string
  workspaceId: ObjectId
  mutedProjectIds: ObjectId[]
  createdAt: Date
  updatedAt: Date
}
```

Unique index `{ userId: 1, workspaceId: 1 }`. Giới hạn và validate mọi project ID thuộc workspace trước khi lưu.

---

## 45. Dashboard Phase 2

### 45.1. Dashboard theo người dùng

Dashboard mặc định là `My work`, chỉ tổng hợp resource người dùng có quyền:

- `Drafts to submit`: draft do người dùng tạo.
- `Internal review`: version đang chờ người dùng kiểm duyệt nội bộ.
- `Client review`: version đang chờ người dùng kiểm duyệt khách hàng.
- `Client review due soon`: request Standard/Urgent sắp hết hạn, sort theo `dueAt` tăng dần.
- `Client responded`: khách hàng đã comment nhưng chưa đưa ra quyết định; auto-approval đã dừng.
- `Changes requested`: nội dung cần creator cập nhật.
- `Recently approved`: version vừa được approve.
- `Auto-approved`: version được hệ thống duyệt do quá hạn không phản hồi.
- `Due soon`: video/project có due date gần nhất nếu có.
- `Recent activity`: activity liên quan project của người dùng.

### 45.2. Dashboard admin

Owner/admin có thêm workspace overview:

- Tổng project active/on hold/completed.
- Tổng video theo workflow status.
- Số nội dung đang tắc ở internal review và client review.
- Số client review Standard/Urgent đang pending, sắp hết hạn và đã quá hạn chưa được worker xử lý.
- Số nội dung bị changes requested.
- Số version auto-approved trong 7/30 ngày.
- Approval throughput theo 7/30 ngày ở mức đếm đơn giản.
- Project có activity gần nhất.
- Project sắp đến due date.

Không biến dashboard thành hệ thống BI phức tạp trong Phase 2. Mọi con số phải lấy từ dữ liệu thật, có loading/error/empty state và scope đúng permission.

### 45.3. Dashboard query

- Tạo service/repository riêng cho dashboard aggregation.
- Không query N+1 theo từng card.
- Dùng Mongo aggregation và index theo `projectId`, `workflowStatus`, `updatedAt`.
- API nhận filter `projectId`, `tagId`, `status`, `dateRange` đã validate.
- Counts của client reviewer không được bao gồm draft/internal review mà họ không được thấy.
- Card phải link tới list đã filter tương ứng.
- Countdown và filter deadline phải dựa trên `review_requests.dueAt`; không lấy từ activity hoặc notification.

---

## 46. UI/UX Phase 2

### 46.1. Điều hướng đề xuất

```text
Workspace
  Dashboard
  Projects
    Project overview
      Videos
      Review queue
      Activity
      Members
      Settings
  Notifications
  Admin
    Projects
    Members & roles
    Workspace settings
```

### 46.2. Project video card/row

Mỗi video card chỉ đại diện một video logic và hiển thị:

- Poster của current version.
- Title.
- `vN` hiện tại.
- Workflow status badge.
- Tags.
- Creator.
- Reviewer/assignee liên quan nếu có.
- Updated time.
- Due date của project nếu có.
- Unresolved feedback count.

### 46.3. Review page

Review page Phase 2 bổ sung:

- Version selector/history.
- Workflow status ở header.
- CTA theo role và trạng thái: `Submit for internal review`, `Request changes`, `Approve internal`, `Request client changes`, `Approve`.
- Confirmation dialog cho decision; request changes bắt buộc có note hoặc ít nhất một unresolved comment.
- Tab/filter comment theo audience mà người dùng có quyền.
- Panel change summary và feedback resolution.
- Decision history theo version.
- Activity timeline rút gọn.
- Banner rõ ràng khi đang xem version cũ.
- Loại yêu cầu `Standard · 24h` hoặc `Urgent · 5h`, deadline tuyệt đối và countdown khi ở client review.
- Cảnh báo rõ `This version will be automatically approved if no response is received before the deadline`.
- Badge riêng `Auto-approved` để phân biệt với approval thủ công.

### 46.4. Client experience

- Client reviewer vào thẳng danh sách `Waiting for my review`.
- UI không hiển thị internal navigation, internal comments, internal member management hoặc draft version.
- Ngôn ngữ CTA đơn giản: `Request changes`, `Approve version`.
- Trước khi quyết định, UI hiển thị rõ version number và project/video title.
- Approval confirmation phải nói rõ họ đang approve version nào.
- Review queue ưu tiên Urgent trước, sau đó sort theo deadline gần nhất.
- Khi client tạo comment đầu tiên, UI xác nhận auto-approval timer đã dừng nhưng vẫn nhắc họ cần chọn `Approve version` hoặc `Request changes` để hoàn tất review.
- Khi deadline đã qua và worker chưa cập nhật xong, action phải refetch server state trước khi nhận decision; không dựa vào countdown client để tự đổi trạng thái.

---

## 47. API và service boundary Phase 2

### 47.1. Routes đề xuất

```text
GET    /api/dashboard

GET    /api/projects/[projectId]/members
POST   /api/projects/[projectId]/members
PATCH  /api/projects/[projectId]/members/[memberId]
DELETE /api/projects/[projectId]/members/[memberId]

POST   /api/projects/[projectId]/invitations
POST   /api/projects/[projectId]/invitations/[invitationId]/resend
DELETE /api/projects/[projectId]/invitations/[invitationId]
POST   /api/invitations/[token]/accept

GET    /api/projects/[projectId]/videos
POST   /api/projects/[projectId]/videos
GET    /api/videos/[videoId]
PATCH  /api/videos/[videoId]
DELETE /api/videos/[videoId]

GET    /api/videos/[videoId]/versions
POST   /api/videos/[videoId]/versions
GET    /api/videos/[videoId]/versions/[assetId]

POST   /api/versions/[assetId]/submit-internal
POST   /api/versions/[assetId]/internal-decision
POST   /api/versions/[assetId]/client-decision
POST   /api/versions/[assetId]/reopen
GET    /api/versions/[assetId]/client-review-request
POST   /api/versions/[assetId]/client-review-request/reissue
POST   /api/client-review-requests/[requestId]/cancel

GET    /api/projects/[projectId]/tags
POST   /api/projects/[projectId]/tags
PATCH  /api/tags/[tagId]
DELETE /api/tags/[tagId]

GET    /api/activity
GET    /api/notifications
PATCH  /api/notifications/[notificationId]
POST   /api/notifications/mark-all-read
```

Route naming có thể điều chỉnh theo code hiện tại, nhưng domain boundary và hành vi phải được giữ.

### 47.2. Service bắt buộc

```text
src/server/
  videos/
    video-service.ts
    version-service.ts
  workflow/
    workflow-service.ts
    decision-service.ts
    transition-policy.ts
    review-request-service.ts
    review-deadline-service.ts
  permissions/
    permission-service.ts
    role-definitions.ts
  projects/
    project-member-service.ts
    invitation-service.ts
  tags/
    tag-service.ts
  activity/
    activity-service.ts
  notifications/
    notification-service.ts
  dashboard/
    dashboard-service.ts
```

- Route Handler chỉ validate/orchestrate.
- Workflow transition, decision, activity và notification phải được điều phối trong service layer.
- Không rải logic trạng thái ở Client Component.
- Event side effect phải idempotent và có test.
- Internal approval request phải nhận `clientReviewRequestType` đã validate hoặc dùng giá trị đã lưu khi submit internal; server tự tính `dueAt`.
- Không expose endpoint công khai để caller tùy ý kích hoạt auto-approval. Deadline worker gọi service nội bộ dùng cùng transition policy.

### 47.3. Deadline worker

Thêm process nền riêng, có thể chạy cùng image với app:

```text
scripts/
  process-review-deadlines.ts

src/server/workers/
  review-deadline-worker.ts
```

Scripts đề xuất:

```json
{
  "scripts": {
    "worker:review-deadlines": "tsx scripts/process-review-deadlines.ts --watch",
    "review-deadlines:once": "tsx scripts/process-review-deadlines.ts --once"
  }
}
```

- Docker Compose Phase 2 thêm service `worker` dùng cùng code/image/env với app, phụ thuộc Mongo healthy.
- Worker scan mỗi 30–60 giây; poll interval có thể cấu hình vận hành nhưng timeout 24h/5h là product rule.
- Worker xử lý catch-up ngay khi startup trước khi chờ interval tiếp theo.
- Query theo index `{ status: 1, dueAt: 1 }`, batch có giới hạn và tiếp tục bằng cursor.
- Nhiều worker chạy đồng thời vẫn an toàn nhờ atomic claim/conditional transition và idempotency key theo review request.
- Health endpoint phải báo `reviewDeadlineWorker` degraded nếu heartbeat quá hạn; không trả secret hoặc hostname nội bộ.
- Reminder notification và auto-approval có dedupe key ổn định theo `requestId + eventType`.

---

## 48. Migration từ MVP

Migration phải idempotent, có dry-run và backup hướng dẫn rõ ràng.

### 48.1. Dữ liệu video

Với mỗi MVP asset chưa có `videoId`:

1. Tạo một `videos` record tương ứng.
2. Gán asset đó thành `versionNumber = 1`.
3. Set `video.currentAssetId = asset._id`.
4. Set `workflowStatus = draft` trừ khi có rule migration được admin xác nhận.
5. Giữ nguyên storage key, poster, metadata, comment và share link.

Không copy hoặc di chuyển file media nếu không cần thiết.

### 48.2. Member/role

Mapping mặc định:

| MVP role | Phase 2 mapping |
| --- | --- |
| `owner` | `workspace_owner` |
| `editor` | `project_admin` + `content_creator` trên các project hiện có |
| `commenter` | `internal_reviewer` trên các project hiện có |
| `viewer` | `viewer` trên các project hiện có |

Migration phải xuất report để owner kiểm tra lại role sau nâng cấp. Không tự gán `client_reviewer` từ role MVP.

### 48.3. Comment

- `project` visibility → `internal` audience.
- `public` visibility → `public` audience.
- Giữ nguyên author, timestamp, annotation, status và asset reference.

### 48.4. Rollout

- Chặn app mutations trong khoảng migration hoặc dùng maintenance mode.
- Chạy dry-run và in số lượng workspace/project/asset/member/comment sẽ thay đổi.
- Chạy migration thật với checkpoint.
- Tạo indexes mới sau khi backfill field bắt buộc.
- Chạy reconcile script xác nhận mọi asset có video cha và version number unique.
- Có hướng rollback DB; media không bị chỉnh sửa nên không cần rollback file.

---

## 49. Security, privacy và consistency Phase 2

- Client reviewer không bao giờ nhận internal comment/activity qua Server Component payload, API response, search index hoặc notification body.
- Không cho quyết định review bằng public share token.
- Invitation token và notification link nhạy cảm phải được xử lý như share token: đủ entropy, hash trong DB, hết hạn và revoke được.
- Role update cần revalidate session/permission cache ngay.
- Workflow transition dùng conditional update theo `workflowRevision` để chống lost update.
- Decision, activity và notification side effect không được tạo duplicate khi client retry.
- Validate mọi `projectId`, `videoId`, `assetId`, `tagId` thuộc cùng workspace/project.
- Không nhận `versionNumber`, `approvedBy` hoặc workflow status tùy ý từ client.
- Admin override bắt buộc reason 10–500 ký tự.
- Không log nội dung comment/feedback đầy đủ trong activity metadata hoặc server log.
- Dashboard aggregation và global search phải áp dụng permission trước khi trả kết quả.
- Member bị suspend/remove mất quyền ngay, kể cả khi còn mở tab cũ.
- Download/stream của draft/internal version phải từ chối client reviewer.
- Thêm rate limit cho invitation accept, comment, mention và workflow decision.
- `requestType`, `submittedAt`, `dueAt`, `status`, `firstClientResponseAt` và `autoApprovedAt` là server-owned; client không được gửi giá trị tùy ý.
- Chỉ comment từ assigned active `client_reviewer` trên đúng asset mới được atomically ghi nhận là client response.
- Public share activity không được dùng để vô hiệu hóa auto-approval.
- Cancel/reissue request sau khi gửi chỉ dành cho owner/workspace admin/project admin, bắt buộc lý do và activity log.
- Manual decision, client comment đầu tiên và auto-approval phải dùng cùng concurrency boundary để không vừa changes requested vừa approved.

---

## 50. Performance và vận hành Phase 2

- Video list dùng cursor pagination, mặc định 24–40 item.
- Activity và notification dùng cursor pagination.
- Dashboard không aggregate toàn workspace sau mỗi render; có thể cache ngắn theo user + filter nhưng phải invalidate sau workflow mutation.
- Không embed toàn bộ member/activity/version history vào project document.
- `tagIds` có thể embed trong video vì tập nhỏ; giới hạn tối đa 20 tag/video.
- Version selector chỉ tải metadata trước, comment được tải khi chọn version.
- Notification polling dừng khi tab hidden.
- Activity write failure không được làm mất quyết định workflow; cần retry/outbox hoặc transaction phù hợp.
- Với deployment Mongo replica set, ưu tiên transaction/outbox cho workflow decision + activity + notification.
- Nếu local Mongo standalone, dùng idempotent event record và background reconciliation để hoàn tất side effects.
- Thêm health check cho notification/activity worker nếu có background worker.
- Deadline worker dùng batch nhỏ, atomic claim và retry có backoff; một request lỗi không chặn các request đến hạn khác.
- Worker metrics/log tối thiểu gồm số request scanned, auto-approved, skipped/responded, failed và execution delay so với `dueAt`.
- Có reconciliation query cho request `pending` đã quá hạn nhưng version không còn `pending_client_review`; phải log và sửa trạng thái request an toàn, không tự duyệt version sai state.

---

## 51. Testing strategy Phase 2

### 51.1. Unit tests bắt buộc

- Permission matrix cho mọi role và scope.
- Union permission khi một user có nhiều role.
- Người upload không thể tự internal approve.
- Workflow transition hợp lệ/không hợp lệ.
- `workflowRevision` chống transition trên trạng thái cũ.
- Deadline Standard chính xác `submittedAt + 24 giờ`.
- Deadline Urgent chính xác `submittedAt + 5 giờ`.
- Deadline dùng elapsed time UTC và không bị ảnh hưởng bởi timezone/DST của client.
- Client comment hợp lệ chuyển request `pending → responded`; internal/public comment không chuyển.
- Review request `responded` không đủ điều kiện auto-approval.
- Deadline worker chỉ auto-approve request `pending` đã đến hạn.
- Race giữa client response/manual decision/auto-approval chỉ có một transition thắng.
- Auto-approval decision có source `system`, không giả mạo `decidedBy`.
- Version number allocation đồng thời.
- Client visibility filter cho comment/activity/version.
- Tag normalization và duplicate case-insensitive.
- Notification recipient calculation và dedupe key.
- Dashboard count không lộ resource ngoài quyền.

### 51.2. Integration tests bắt buộc

- Admin tạo project, mời thành viên và gán role.
- Project admin không quản lý project khác.
- Creator tạo video và upload v1.
- Creator submit internal review.
- Creator không thể tự internal approve v1.
- Internal reviewer request changes.
- Creator upload v2 từ v1, kèm change summary/feedback resolution.
- v2 phải qua internal review trước khi client thấy.
- Client reviewer không thấy draft, internal comment hoặc internal activity.
- Client reviewer request changes trên v2.
- Creator upload v3; v3 quay lại internal review.
- Client reviewer approve v3; `approvedAssetId` trỏ đúng v3.
- Standard request lưu deadline 24 giờ và Urgent request lưu deadline 5 giờ.
- Request hết hạn không có client activity được auto-approved đúng version.
- Client comment trước hạn dừng auto-approval nhưng vẫn cho phép manual approve/request changes.
- Comment từ guest public share không dừng auto-approval.
- Worker retry hoặc hai worker đồng thời chỉ tạo một decision/activity/notification auto-approved.
- Worker startup catch-up xử lý request quá hạn trong thời gian downtime.
- Comment và annotation của v1/v2/v3 không trộn lẫn.
- Gắn nhiều tag và query group/filter đúng.
- Activity và notification được tạo một lần khi retry action.
- Member bị remove không stream được video ở request kế tiếp.
- Public guest comment được nhưng không thể gọi approval endpoint.

### 51.3. E2E Playwright bắt buộc

Luồng 1 — Internal review:

1. Admin tạo project.
2. Admin mời creator và internal reviewer.
3. Creator upload v1 và submit.
4. Internal reviewer nhận notification.
5. Internal reviewer comment và request changes.
6. Creator thấy changes requested trên dashboard.
7. Creator upload v2 và đánh dấu feedback đã xử lý.
8. Internal reviewer approve v2.

Luồng 2 — Client review và versioning:

1. Client reviewer chỉ thấy v2 sau internal approval.
2. Client reviewer comment và request changes.
3. Creator upload v3.
4. Verify client chưa thấy v3 khi đang draft/internal review.
5. Internal reviewer approve v3.
6. Client reviewer approve v3.
7. Verify video hiển thị `Approved v3` và history v1–v3 đầy đủ.

Luồng 3 — RBAC và privacy:

1. Client reviewer cố mở URL version draft và nhận 403/404 phù hợp.
2. Client reviewer không thấy internal comment trong HTML/RSC/API payload.
3. Creator không thấy member settings nếu không có admin role.
4. Project admin không truy cập project khác.

Luồng 4 — Tags/dashboard/activity/notification:

1. Admin tạo hai tag và gắn vào nhiều video.
2. Filter/group theo tag trả đúng dữ liệu.
3. Workflow action cập nhật đúng dashboard count.
4. Activity feed có actor/action/version đúng.
5. Notification mark read và unread count cập nhật sau reload.

Luồng 5 — Standard/Urgent và auto-approval:

1. Creator submit nội dung với loại `Standard`; internal reviewer approve.
2. Verify client queue hiển thị deadline sau 24 giờ và cảnh báo auto-approval.
3. Dùng fake clock/test worker đưa request qua deadline mà không có client response.
4. Verify version được `Auto-approved`, decision source là system và mọi bên nhận notification đúng một lần.
5. Lặp lại với `Urgent` và verify deadline sau 5 giờ.
6. Tạo một Urgent request khác, client comment trước deadline.
7. Chạy worker sau deadline và verify request không auto-approved, dashboard hiển thị `Client responded`.
8. Client chọn manual approve và verify workflow hoàn tất bình thường.

---

## 52. Implementation phases cho Product Phase 2

Các phase dưới đây nối tiếp MVP nhưng dùng prefix `P2` để tránh nhầm với `Phase 2 — Dashboard và project CRUD` trong kế hoạch MVP.

### P2.0 — Audit baseline và migration foundation

- Xác nhận toàn bộ MVP test/build đang pass.
- Đọc schema/repository thực tế trước khi thay đổi.
- Tạo migration framework có dry-run/checkpoint.
- Thêm feature flag/maintenance mode cho rollout.
- Tạo `videos` và backfill quan hệ asset → video version.

Exit criteria: migration chạy idempotent trên fixture snapshot, không làm đổi/mất media/comment/share link.

### P2.1 — RBAC và project membership

- Role definitions và permission service.
- Project members/invitations.
- Admin member/role UI.
- Server-side scope/privacy tests.
- Migrate member role từ MVP và xuất report.

Exit criteria: admin phân quyền thật, client reviewer chỉ truy cập đúng project và internal data không bị lộ.

### P2.2 — Video aggregate và version management

- Video logical model.
- Version numbering/immutable version metadata.
- Upload new version flow.
- Version selector/history.
- Change summary và feedback resolution.

Exit criteria: một video có nhiều version, reload vẫn đúng, comment/annotation bám đúng từng version.

### P2.3 — Two-stage approval workflow

- State machine và transition policy.
- Internal review actions.
- Client review actions.
- Standard 24h/Urgent 5h review request và deadline calculation.
- Client response tracking.
- Deadline worker và auto-approval transition.
- Immutable decisions.
- Admin override/reopen.
- Concurrency/idempotency tests.

Exit criteria: không thể skip internal review, tự duyệt hoặc quyết định trên stale state; request Standard/Urgent có deadline đúng và request không phản hồi được auto-approved idempotently.

### P2.4 — Tags và project organization

- Tag CRUD/archive.
- Assign/unassign tag.
- Video filter, sort và group.
- Review queue theo workflow status.
- Project overview/settings polish.

Exit criteria: project nhiều video quản lý được bằng tag và queue với URL state ổn định.

### P2.5 — Activity log và notifications

- Activity event model/service/feed.
- Notification model/recipient rules/dedupe.
- Deadline warning, reminder và auto-approval notification.
- Bell, unread badge, notification page.
- Polling và preference mute project.
- Privacy filtering cho client.

Exit criteria: sự kiện workflow/membership quan trọng có activity và notification đúng người, không duplicate.

### P2.6 — Dashboard theo vai trò

- My work dashboard.
- Admin workspace overview.
- Filter và deep-link vào queue.
- Aggregation/index optimization.
- Empty/loading/error states.

Exit criteria: mọi dashboard count khớp dữ liệu thật và không lộ resource ngoài quyền.

### P2.7 — Hardening, migration rehearsal và release

- Chạy migration rehearsal trên bản sao DB.
- Security/privacy checklist.
- Full unit/integration/E2E.
- Accessibility/responsive pass.
- Docker/README/operations update.
- Deadline worker health, catch-up và failure recovery drill.
- Production build và rollback drill.

Exit criteria: toàn bộ Phase 2 Definition of Done đạt và có release/migration guide cho dữ liệu MVP.

---

## 53. Definition of Done Phase 2

Chỉ coi Phase 2 hoàn thành khi:

- Một project có thể quản lý nhiều video logic.
- Một video có thể có nhiều version immutable.
- Feedback từ internal/client có thể dẫn tới version mới với change summary.
- Comment, annotation, decision và feedback resolution bám đúng version.
- Mọi version mới bắt buộc qua internal review rồi mới tới client review.
- Client reviewer không thấy draft/internal-only data.
- Creator không thể tự internal approve version mình upload.
- Client approval xác định rõ version được duyệt.
- Client review có đúng hai loại yêu cầu: Standard 24 giờ và Urgent 5 giờ.
- Deadline được tính từ thời điểm gửi sang client review bằng server UTC và hiển thị rõ cho client.
- Client comment/decision hợp lệ trước hạn được ghi nhận là phản hồi và ngăn auto-approval.
- Nếu không có client response, request hết hạn được worker auto-approved đúng một lần.
- Auto-approval lưu decision source `system`, cập nhật `approvedAssetId`, activity và notification đầy đủ.
- Internal review, public share comment hoặc activity trên version khác không vô hiệu hóa auto-approval.
- Worker restart/downtime vẫn catch up request quá hạn và health check phản ánh tình trạng worker.
- Admin quản lý project, invitation, member và role thật trong DB.
- Server-side permission chặn truy cập chéo workspace/project.
- Tag CRUD, assign, filter và group hoạt động với dữ liệu thật.
- Dashboard hiển thị đúng queue/count theo vai trò.
- Activity log ghi đúng actor/action/resource/version.
- Notification gửi đúng người, mark read persist và không duplicate khi retry.
- Migration MVP → Phase 2 idempotent, giữ nguyên file/comment/share link.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` pass.
- E2E cho internal review, client review, versioning, RBAC/privacy, tags/dashboard/activity/notification pass.
- Docker deployment restart vẫn giữ DB, media, version history, activity và notification.
- README có hướng dẫn role/workflow, migration, vận hành và rollback.
- Không còn mock data, nút workflow giả, TODO hoặc route placeholder trong luồng Phase 2.

---

## 54. Ngoài phạm vi bắt buộc của Phase 2

Chỉ làm sau khi toàn bộ Definition of Done Phase 2 đã đạt:

- Custom role builder và custom permission editor.
- Workflow tùy biến nhiều hơn hai cấp duyệt.
- Cho phép bỏ qua internal review theo project.
- Side-by-side hoặc overlay compare hai version.
- Realtime presence/WebSocket collaborative review.
- Email, mobile push, Slack/Teams notification.
- Folder lồng nhau hoặc taxonomy tag toàn workspace.
- Task/subtask, time tracking và resource planning đầy đủ.
- Automated SLA escalation phức tạp.
- Custom SLA, pause timer, business-hours calendar và loại review request ngoài Standard/Urgent.
- AI transcript, AI summary, auto tagging hoặc moderation.
- Enterprise SSO/SCIM và compliance audit/WORM storage.
- Object storage/CDN/transcoding/HLS nếu chưa được tách thành phase hạ tầng riêng.

---

## 55. Kết quả bàn giao Phase 2

Agent phải bàn giao thêm trên baseline MVP:

- RBAC theo workspace/project và màn hình admin phân quyền.
- Project membership/invitation.
- Video aggregate có nhiều version.
- Workflow internal review → client review.
- Client review request Standard 24h/Urgent 5h.
- Deadline worker và cơ chế auto-approval khi khách hàng không phản hồi.
- Immutable review decision và version history.
- Change summary/feedback resolution giữa các version.
- Tag management, filter và group video.
- Project review queue.
- Dashboard theo vai trò.
- Activity log.
- In-app notifications.
- Migration scripts/report từ schema MVP.
- Unit, integration và E2E cho toàn bộ luồng Phase 2.
- README/release guide/rollback guide đã cập nhật.

Không bàn giao Phase 2 dưới dạng chỉ cập nhật UI; workflow, role, version, activity và notification đều phải lưu thật và được authorization ở server.
