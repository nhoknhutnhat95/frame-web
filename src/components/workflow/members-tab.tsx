"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2, Mail, MoreHorizontal, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { invalidateReviewerCache } from "@/components/workflow/reviewer-picker";
import { PROJECT_ROLE_DESCRIPTIONS, PROJECT_ROLE_LABELS } from "@/lib/constants";
import { apiFetch, messageFor } from "@/lib/api-client";
import { formatAbsoluteDate, initialsOf } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  InvitationSummaryDto,
  ProjectMemberSummaryDto,
  ProjectRoleDto,
} from "@/types/workflow-dto";

/**
 * Members and invitations.
 *
 * Role checkboxes carry their meaning inline, because "internal reviewer" and
 * "client reviewer" decide who can see unfinished work — not a choice to make
 * from a bare label.
 */

const ROLE_LABELS: Record<ProjectRoleDto, string> = PROJECT_ROLE_LABELS;
const ROLE_DESCRIPTIONS: Record<ProjectRoleDto, string> = PROJECT_ROLE_DESCRIPTIONS;

const ALL_ROLES = Object.keys(ROLE_LABELS) as ProjectRoleDto[];

interface MembersTabProps {
  projectId: string;
  members: ProjectMemberSummaryDto[];
  invitations: InvitationSummaryDto[];
  /**
   * Whether the viewer may change who is in the project. Everyone sees the
   * roster; without this the controls that alter it are absent rather than
   * present and refused, and the page hands over no invitations to show.
   */
  canManage: boolean;
  /** Whose row to mark as their own, so a long list has a place to start. */
  viewerId: string | null;
}

export function MembersTab({
  projectId,
  members,
  invitations,
  canManage,
  viewerId,
}: MembersTabProps) {
  const router = useRouter();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectMemberSummaryDto | null>(null);

  async function removeMember(member: ProjectMemberSummaryDto) {
    try {
      await apiFetch(`/api/projects/${projectId}/members/${member.id}`, { method: "DELETE" });
      toast.success(`Đã gỡ ${member.name}`);
      // Membership decides who can be named as a reviewer.
      invalidateReviewerCache(projectId);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không gỡ được thành viên đó"));
    }
  }

  async function revokeInvitation(invitation: InvitationSummaryDto) {
    try {
      await apiFetch(`/api/projects/${projectId}/invitations/${invitation.id}`, {
        method: "DELETE",
      });
      toast.success("Đã thu hồi lời mời");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không thu hồi được lời mời đó"));
    }
  }

  const pending = invitations.filter((invitation) => invitation.status === "invited");

  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-medium">Thành viên</h3>
          {canManage ? (
            <Button size="sm" onClick={() => setInviteOpen(true)}>
              <UserPlus aria-hidden />
              Mời
            </Button>
          ) : null}
        </div>

        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {members.map((member) => {
            // Everyone reads this list looking for themselves first: to check
            // what they hold here, or to find their own line among thirty.
            const isSelf = member.userId === viewerId;

            return (
              <div
                key={member.id}
                data-self={isSelf ? "true" : undefined}
                className={cn("flex items-center gap-3 px-4 py-3", isSelf && "bg-panel-elevated")}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                  {initialsOf(member.name)}
                </span>

                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <span className="truncate">{member.name}</span>
                    {isSelf ? (
                      <Badge variant="secondary" className="text-[10px]">
                        Bạn
                      </Badge>
                    ) : null}
                    {/* No admin badge: it read "Workspace admin", a tier that
                      stopped existing, and it was drawn from
                      `roles.includes("project_admin")` — which the roles line
                      directly below already spells out. */}
                    {member.status === "suspended" ? (
                      <Badge variant="destructive" className="text-[10px]">
                        Bị tạm ngưng
                      </Badge>
                    ) : null}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {member.username ?? "Không có tên đăng nhập"}
                    {member.roles.length > 0
                      ? ` · ${member.roles.map((role) => ROLE_LABELS[role]).join(", ")}`
                      : ""}
                  </p>
                </div>

                {canManage && member.roles.length > 0 ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      aria-label={`Thao tác với ${member.name}`}
                    >
                      <MoreHorizontal className="size-4" aria-hidden />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditing(member)}>
                        Đổi vai trò
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => removeMember(member)}>
                        <Trash2 aria-hidden />
                        Gỡ khỏi dự án
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {canManage && pending.length > 0 ? (
        <section>
          <h3 className="mb-3 text-sm font-medium">Lời mời đang chờ</h3>
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {pending.map((invitation) => (
              <div key={invitation.id} className="flex items-center gap-3 px-4 py-3">
                <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{invitation.username}</p>
                  <p className="text-xs text-muted-foreground">
                    {invitation.roles.map((role) => ROLE_LABELS[role]).join(", ")} · hết hạn{" "}
                    {formatAbsoluteDate(invitation.expiresAt)}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => revokeInvitation(invitation)}>
                  Thu hồi
                </Button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {canManage ? (
        <InviteDialog
          projectId={projectId}
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          onDone={() => router.refresh()}
        />
      ) : null}
      <RolesDialog
        projectId={projectId}
        member={editing}
        onOpenChange={(open) => !open && setEditing(null)}
        onDone={() => {
          setEditing(null);
          router.refresh();
        }}
      />
    </div>
  );
}

function RoleCheckboxes({
  selected,
  onToggle,
}: {
  selected: Set<ProjectRoleDto>;
  onToggle: (role: ProjectRoleDto) => void;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      {ALL_ROLES.map((role) => (
        <label key={role} className="flex cursor-pointer items-start gap-2.5">
          <Checkbox
            checked={selected.has(role)}
            onCheckedChange={() => onToggle(role)}
            className="mt-0.5"
          />
          <span className="min-w-0">
            <span className="block text-sm">{ROLE_LABELS[role]}</span>
            <span className="block text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function InviteDialog({
  projectId,
  open,
  onOpenChange,
  onDone,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [username, setUsername] = useState("");
  const [roles, setRoles] = useState<Set<ProjectRoleDto>>(new Set(["viewer"]));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);

  async function submit() {
    setIsSubmitting(true);
    try {
      const created = await apiFetch<{ url: string }>(`/api/projects/${projectId}/invitations`, {
        method: "POST",
        body: { username: username.trim(), roles: [...roles] },
      });
      // Nothing here sends it, so the link is handed over directly.
      setInviteUrl(created.url);
      onDone();
    } catch (error) {
      toast.error(messageFor(error, "Không tạo được lời mời"));
    } finally {
      setIsSubmitting(false);
    }
  }

  function toggle(role: ProjectRoleDto) {
    setRoles((current) => {
      const next = new Set(current);
      if (next.has(role)) next.delete(role);
      else {
        // A client reviewer cannot also hold an internal role.
        if (role === "client_reviewer") next.clear();
        else next.delete("client_reviewer");
        next.add(role);
      }
      return next.size === 0 ? new Set<ProjectRoleDto>(["viewer"]) : next;
    });
  }

  /**
   * Closing, and forgetting everything the dialog was holding.
   *
   * One function because there are two ways out and they do not meet: Radix
   * calls the dialog's own `onOpenChange` when it closes itself — Escape, the
   * overlay, the X — while the footer button set the parent's state directly
   * and never reached it. So a dialog dismissed with "Xong" kept the link it
   * had just shown, and pressing "Mời" again re-opened on somebody else's
   * invitation instead of an empty form.
   *
   * The roles go back to the default as well. They were never cleared by
   * either path, so inviting an administrator left the next invitation
   * pre-ticked as one, which is a quieter version of the same bug and a worse
   * one to ship.
   */
  function close() {
    onOpenChange(false);
    setInviteUrl(null);
    setUsername("");
    setRoles(new Set(["viewer"]));
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mời vào dự án này</DialogTitle>
          <DialogDescription>
            Người được mời phải đăng nhập bằng đúng tên này thì mới tham gia được. Họ chưa có tài
            khoản cũng mời được: lời mời chờ sẵn cho tới khi tên đó được tạo.
          </DialogDescription>
        </DialogHeader>

        {inviteUrl ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-panel p-3">
            <p className="text-xs font-medium">Gửi link này cho họ. Link chỉ hiện một lần.</p>
            <div className="flex gap-2">
              <Input readOnly value={inviteUrl} className="font-mono text-xs" />
              <Button
                variant="outline"
                size="icon"
                aria-label="Chép link lời mời"
                onClick={async () => {
                  await navigator.clipboard.writeText(inviteUrl).catch(() => undefined);
                  toast.success("Đã chép link");
                }}
              >
                <Copy className="size-4" aria-hidden />
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="invite-username">Tên đăng nhập</Label>
              <Input
                id="invite-username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="Ví dụ: khach01"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Vai trò</legend>
              <RoleCheckboxes selected={roles} onToggle={toggle} />
            </fieldset>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {inviteUrl ? "Xong" : "Huỷ"}
          </Button>
          {!inviteUrl ? (
            <Button onClick={submit} disabled={isSubmitting || username.trim().length === 0}>
              {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Tạo lời mời
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RolesDialog({
  projectId,
  member,
  onOpenChange,
  onDone,
}: {
  projectId: string;
  member: ProjectMemberSummaryDto | null;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [roles, setRoles] = useState<Set<ProjectRoleDto>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Nothing ticked yet means "show me what this person already holds". The
  // content unmounts when the dialog closes, but this state does not, so an
  // edit that was abandoned rather than saved has to be cleared on the way
  // out — see `close`. Left behind, it was read as the next person's roles.
  const seeded = member ? new Set(member.roles) : new Set<ProjectRoleDto>();
  const current = roles.size > 0 ? roles : seeded;

  async function submit() {
    if (!member) return;
    setIsSubmitting(true);
    try {
      await apiFetch(`/api/projects/${projectId}/members/${member.id}`, {
        method: "PATCH",
        body: { roles: [...current] },
      });
      toast.success("Đã cập nhật vai trò");
      invalidateReviewerCache(projectId);
      setRoles(new Set());
      onDone();
    } catch (error) {
      toast.error(messageFor(error, "Không đổi được các vai trò đó"));
    } finally {
      setIsSubmitting(false);
    }
  }

  /**
   * Closing, and dropping the edit rather than carrying it to somebody else.
   *
   * The same two ways out as the invite dialog, and the same gap between them:
   * the footer set the parent's state directly while only Radix's own path ran
   * anything else. Saving cleared the ticks; cancelling did not, so opening
   * one person's roles, ticking something, backing out and opening the next
   * person showed that abandoned set as theirs — and saving it would have
   * written it to them.
   */
  function close() {
    onOpenChange(false);
    setRoles(new Set());
  }

  return (
    <Dialog open={member != null} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Vai trò của {member?.name}</DialogTitle>
          <DialogDescription>
            Đổi vai trò có hiệu lực ngay, kể cả với những phiên đang mở.
          </DialogDescription>
        </DialogHeader>

        <RoleCheckboxes
          selected={current}
          onToggle={(role) =>
            setRoles(() => {
              const next = new Set(current);
              if (next.has(role)) next.delete(role);
              else {
                if (role === "client_reviewer") next.clear();
                else next.delete("client_reviewer");
                next.add(role);
              }
              return next.size === 0 ? new Set<ProjectRoleDto>(["viewer"]) : next;
            })
          }
        />

        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Huỷ
          </Button>
          <Button onClick={submit} disabled={isSubmitting}>
            {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Lưu vai trò
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
