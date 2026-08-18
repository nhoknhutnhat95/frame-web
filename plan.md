# AGENT SPEC — Xây dựng ứng dụng review video kiểu Frame.io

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