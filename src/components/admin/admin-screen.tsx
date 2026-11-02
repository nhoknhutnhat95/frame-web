"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Handshake,
  KeyRound,
  Loader2,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WorkerPanel } from "@/components/admin/worker-panel";
import { apiFetch, messageFor } from "@/lib/api-client";
import { RelativeTime } from "@/components/common/relative-time";
import { cn } from "@/lib/utils";
import { LOGIN_NAME_MAX } from "@/schemas/auth";
import type { AdminUser, DeletedAdminUser } from "@/server/admin/admin-service";
import type { ActivityDto } from "@/server/activity/activity-service";

/**
 * Administration of the installation: the accounts, and the record of what was
 * done to them.
 *
 * This is the one screen that is not about a project. Creating an account and
 * reading the whole audit log belong to nobody inside one, which is why the
 * role that opens this page is the only role that is not a project role.
 */

type Tab = "users" | "audit" | "workers";

export function AdminScreen({
  users,
  deletedUsers = [],
  activity,
  viewerId,
}: {
  users: AdminUser[];
  /** Accounts deleted by hiding them, to give back from (D158). */
  deletedUsers?: DeletedAdminUser[];
  activity: ActivityDto[];
  viewerId: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("users");
  const [isCreating, setIsCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetting, setResetting] = useState<AdminUser | null>(null);
  const [deleting, setDeleting] = useState<AdminUser | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [restoring, setRestoring] = useState<DeletedAdminUser | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);

  /** Gives a deleted account back: it signs in again, in its old projects (D158). */
  async function restoreAccount(user: DeletedAdminUser) {
    setIsRestoring(true);
    try {
      await apiFetch(`/api/admin/users/${user.id}/restore`, { method: "POST" });
      toast.success(`Đã khôi phục tài khoản ${user.username || user.name}`);
      setRestoring(null);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không khôi phục được tài khoản đó"));
    } finally {
      setIsRestoring(false);
    }
  }

  /** Hides the account: it stops signing in, and nothing it did is lost (D157). */
  async function deleteAccount(user: AdminUser) {
    setIsDeleting(true);
    try {
      await apiFetch(`/api/admin/users/${user.id}`, { method: "DELETE" });
      toast.success(`Đã xoá tài khoản ${user.username || user.name}`);
      setDeleting(null);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không xoá được tài khoản đó"));
    } finally {
      setIsDeleting(false);
    }
  }

  async function toggleAdmin(user: AdminUser) {
    setBusyId(user.id);
    try {
      await apiFetch(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        body: { isAdmin: !user.isAdmin },
      });
      toast.success(
        user.isAdmin
          ? `${user.name} không còn là quản trị viên`
          : `${user.name} đã là quản trị viên`,
      );
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không đổi được vai trò đó"));
    } finally {
      setBusyId(null);
    }
  }

  /** Marks a client's account, whose projects open to everybody else (D160). */
  async function toggleClient(user: AdminUser) {
    setBusyId(user.id);
    try {
      await apiFetch(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        body: { isClient: !user.isClient },
      });
      toast.success(
        user.isClient
          ? `${user.name} không còn là tài khoản khách hàng`
          : `${user.name} đã là tài khoản khách hàng`,
      );
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không đổi được việc đó"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="admin-screen">
      <div className="flex flex-wrap items-center gap-3 px-6 pt-6 pb-4">
        <h1 className="text-2xl font-semibold tracking-tight">Quản trị</h1>
        <Button size="sm" className="ml-auto" onClick={() => setIsCreating(true)}>
          <UserPlus aria-hidden />
          Người dùng mới
        </Button>
      </div>

      <div className="flex gap-1 border-b border-border px-6">
        {(
          [
            ["users", `Người dùng ${users.length}`],
            ["audit", "Nhật ký kiểm toán"],
            ["workers", "Worker"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm transition-colors duration-150",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              tab === value
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {tab === "users" ? (
          <>
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {users.map((user) => (
                <div
                  key={user.id}
                  data-testid="admin-user-row"
                  className="flex flex-wrap items-center gap-3 px-4 py-3"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-medium">{user.name}</span>
                      {user.isAdmin ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                          <ShieldCheck className="size-3" aria-hidden />
                          Quản trị
                        </span>
                      ) : null}
                      {user.isClient ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-warning">
                          <Handshake className="size-3" aria-hidden />
                          Khách hàng
                        </span>
                      ) : null}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {user.username}
                      {user.memberships.length > 0
                        ? ` · ở ${user.memberships.length} dự án`
                        : " · chưa ở dự án nào"}
                    </span>
                  </span>

                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setResetting(user)}
                    aria-label={`Đặt mật khẩu mới cho ${user.name}`}
                  >
                    <KeyRound aria-hidden />
                    Mật khẩu
                  </Button>

                  {/* Somebody removing their own last power is the one case worth
                    stopping here rather than at the server, because the button
                    is the thing that looks available. */}
                  <Button
                    variant={user.isAdmin ? "outline" : "ghost"}
                    size="sm"
                    disabled={busyId === user.id || (user.isAdmin && user.id === viewerId)}
                    onClick={() => void toggleAdmin(user)}
                    title={
                      user.isAdmin && user.id === viewerId
                        ? "Bạn không thể tự gỡ quyền quản trị của chính mình"
                        : undefined
                    }
                  >
                    {user.isAdmin ? "Gỡ quyền quản trị" : "Cho quyền quản trị"}
                  </Button>

                  {/* Whose projects these are (D160): what a client's account
                    starts opens to everybody who is not a client. */}
                  <Button
                    variant={user.isClient ? "outline" : "ghost"}
                    size="sm"
                    disabled={busyId === user.id}
                    onClick={() => void toggleClient(user)}
                    title={
                      user.isClient
                        ? undefined
                        : "Dự án tài khoản này tạo sẽ mở cho mọi tài khoản không phải khách hàng xem và tải về"
                    }
                  >
                    {user.isClient ? "Bỏ đánh dấu khách hàng" : "Đánh dấu khách hàng"}
                  </Button>

                  {/* Not on your own row: deleting the account in use would end
                    the session doing it. */}
                  {user.id === viewerId ? null : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeleting(user)}
                      aria-label={`Xoá tài khoản ${user.name}`}
                    >
                      <Trash2 aria-hidden />
                      Xoá
                    </Button>
                  )}
                </div>
              ))}
            </div>

            {/* Folded away: what is wanted here is the people who are here, and
              the deleted are looked for only to be given back. */}
            {deletedUsers.length > 0 ? (
              <details className="mt-6" data-testid="deleted-users">
                <summary className="cursor-pointer text-sm font-medium text-muted-foreground transition-colors duration-150 select-none hover:text-foreground">
                  Tài khoản đã xoá {deletedUsers.length}
                </summary>
                <div className="mt-3 divide-y divide-border overflow-hidden rounded-xl border border-border">
                  {deletedUsers.map((user) => (
                    <div
                      key={user.id}
                      data-testid="deleted-user-row"
                      className="flex flex-wrap items-center gap-3 px-4 py-3"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-muted-foreground">
                          {user.name}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {user.username} · xoá <RelativeTime value={user.deletedAt} />
                          {user.deletedByName ? ` bởi ${user.deletedByName}` : ""}
                        </span>
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setRestoring(user)}
                        aria-label={`Khôi phục tài khoản ${user.name}`}
                      >
                        <RotateCcw aria-hidden />
                        Khôi phục
                      </Button>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </>
        ) : tab === "workers" ? (
          <WorkerPanel />
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {activity.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted-foreground">Chưa có gì xảy ra.</p>
            ) : (
              activity.map((entry) => (
                <div key={entry.id} data-testid="audit-row" className="px-4 py-3">
                  <p className="text-sm">{entry.summary}</p>
                  <p className="text-xs text-muted-foreground">
                    {entry.actorName} · <RelativeTime value={entry.createdAt} /> · {entry.action}
                  </p>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <CreateUserDialog open={isCreating} onOpenChange={setIsCreating} />
      <PasswordDialog user={resetting} onClose={() => setResetting(null)} />

      <AlertDialog open={deleting != null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xoá tài khoản {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.username} sẽ không đăng nhập được nữa, kể cả trên app, và không còn trong
              danh sách người dùng, thành viên dự án hay người duyệt. Bình luận, nội dung đã tải lên
              và nhật ký vẫn giữ nguyên tên họ.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Huỷ</AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                // Up until the request settles, so a failure is said here.
                event.preventDefault();
                if (deleting) void deleteAccount(deleting);
              }}
            >
              {isDeleting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Xoá tài khoản
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={restoring != null} onOpenChange={(open) => !open && setRestoring(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Khôi phục tài khoản {restoring?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {restoring?.username} đăng nhập lại được bằng mật khẩu cũ và trở lại các dự án với vai
              trò như trước{restoring?.isAdmin ? ", kể cả quyền quản trị" : ""}. Người duyệt trên
              các thẻ thì cần gán lại, và lời mời đã huỷ thì gửi lại.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRestoring}>Huỷ</AlertDialogCancel>
            <AlertDialogAction
              disabled={isRestoring}
              onClick={(event) => {
                // Up until the request settles, so a failure is said here.
                event.preventDefault();
                if (restoring) void restoreAccount(restoring);
              }}
            >
              {isRestoring ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Khôi phục
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CreateUserDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [makeAdmin, setMakeAdmin] = useState(false);
  const [makeClient, setMakeClient] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  function close() {
    setName("");
    setUsername("");
    setPassword("");
    setMakeAdmin(false);
    setMakeClient(false);
    setError(null);
    onOpenChange(false);
  }

  async function submit() {
    setError(null);
    setIsSaving(true);
    try {
      await apiFetch("/api/admin/users", {
        method: "POST",
        body: { name, username, password, isAdmin: makeAdmin, isClient: makeClient },
      });
      toast.success(`${username.trim().toLowerCase()} đã đăng nhập được`);
      close();
      router.refresh();
    } catch (caught) {
      setError(messageFor(caught, "Không tạo được tài khoản đó"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Người dùng mới</DialogTitle>
          <DialogDescription>
            Lưu xong là họ đăng nhập được ngay. Thêm họ vào dự án từ tab thành viên của dự án đó.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="admin-name">Họ tên</Label>
            <Input
              id="admin-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="admin-username">Tên đăng nhập</Label>
            <Input
              id="admin-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ví dụ: nguyenvana"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={LOGIN_NAME_MAX}
            />
            <p className="text-xs text-muted-foreground">
              Họ gõ đúng tên này để đăng nhập. Chữ không dấu, số, dấu chấm, gạch dưới, gạch nối.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="admin-password">Mật khẩu</Label>
            <Input
              id="admin-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              maxLength={200}
            />
            <p className="text-xs text-muted-foreground">
              Hiện ra ở đây vì chính bạn là người đưa nó cho họ. Sau này họ đổi được.
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={makeAdmin}
              onCheckedChange={(next) => setMakeAdmin(next === true)}
              aria-label="Cho người này quyền quản trị"
            />
            Cho họ quyền quản trị
          </label>

          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={makeClient}
                onCheckedChange={(next) => setMakeClient(next === true)}
                aria-label="Đây là tài khoản khách hàng"
              />
              Đây là tài khoản khách hàng
            </label>
            <p className="pl-6 text-xs text-muted-foreground">
              Dự án họ tạo sẽ mở cho mọi tài khoản không phải khách hàng xem và tải về.
            </p>
          </div>

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Huỷ
          </Button>
          <Button onClick={() => void submit()} disabled={isSaving}>
            <Plus aria-hidden />
            Tạo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PasswordDialog({ user, onClose }: { user: AdminUser | null; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function submit() {
    if (!user) return;
    setError(null);
    setIsSaving(true);
    try {
      await apiFetch(`/api/admin/users/${user.id}`, { method: "PATCH", body: { password } });
      toast.success(`${user.name} đã có mật khẩu mới`);
      setPassword("");
      onClose();
    } catch (caught) {
      setError(messageFor(caught, "Không đặt được mật khẩu đó"));
    } finally {
      setIsSaving(false);
    }
  }

  /**
   * Closing, and forgetting what was typed.
   *
   * This dialog stays mounted between opens, and only Radix's own path
   * cleared it — the footer called `onClose` directly. A password typed for
   * one person and then abandoned was still in the field when the next
   * person's dialog opened, with "Đặt mật khẩu" enabled beside it.
   */
  function close() {
    setPassword("");
    setError(null);
    onClose();
  }

  return (
    <Dialog
      open={user != null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mật khẩu mới</DialogTitle>
          <DialogDescription>
            Cho {user?.name}. Mật khẩu cũ ngừng hoạt động ngay lập tức.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <Label htmlFor="admin-new-password">Mật khẩu</Label>
          <Input
            id="admin-new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={200}
          />
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Huỷ
          </Button>
          <Button onClick={() => void submit()} disabled={isSaving || password.length === 0}>
            Đặt mật khẩu
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
