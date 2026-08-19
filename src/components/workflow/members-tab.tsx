"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2, Mail, MoreHorizontal, ShieldCheck, Trash2, UserPlus } from "lucide-react";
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
import { apiFetch, messageFor } from "@/lib/api-client";
import { formatAbsoluteDate, initialsOf } from "@/lib/format";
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

const ROLE_LABELS: Record<ProjectRoleDto, string> = {
  project_admin: "Project admin",
  content_creator: "Content creator",
  internal_reviewer: "Internal reviewer",
  client_reviewer: "Client reviewer",
  viewer: "Viewer",
};

const ROLE_DESCRIPTIONS: Record<ProjectRoleDto, string> = {
  project_admin: "Manages members, tags and settings, and can override the workflow.",
  content_creator: "Creates videos, uploads versions and submits them for review.",
  internal_reviewer: "Reviews internally before anything reaches the client.",
  client_reviewer: "Sees only what passed internal review. Cannot see drafts or internal notes.",
  viewer: "Read-only access to internal content.",
};

const ALL_ROLES = Object.keys(ROLE_LABELS) as ProjectRoleDto[];

interface MembersTabProps {
  projectId: string;
  members: ProjectMemberSummaryDto[];
  invitations: InvitationSummaryDto[];
}

export function MembersTab({ projectId, members, invitations }: MembersTabProps) {
  const router = useRouter();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectMemberSummaryDto | null>(null);

  async function removeMember(member: ProjectMemberSummaryDto) {
    try {
      await apiFetch(`/api/projects/${projectId}/members/${member.id}`, { method: "DELETE" });
      toast.success(`${member.name} was removed`);
      // Membership decides who can be named as a reviewer.
      invalidateReviewerCache(projectId);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not remove that member"));
    }
  }

  async function revokeInvitation(invitation: InvitationSummaryDto) {
    try {
      await apiFetch(`/api/projects/${projectId}/invitations/${invitation.id}`, {
        method: "DELETE",
      });
      toast.success("Invitation revoked");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not revoke that invitation"));
    }
  }

  const pending = invitations.filter((invitation) => invitation.status === "invited");

  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-medium">Members</h3>
          <Button size="sm" onClick={() => setInviteOpen(true)}>
            <UserPlus aria-hidden />
            Invite
          </Button>
        </div>

        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {members.map((member) => (
            <div key={member.id} className="flex items-center gap-3 px-4 py-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                {initialsOf(member.name)}
              </span>

              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <span className="truncate">{member.name}</span>
                  {member.isWorkspaceAdmin ? (
                    <Badge variant="secondary" className="gap-1 text-[10px]">
                      <ShieldCheck className="size-3" aria-hidden />
                      Workspace admin
                    </Badge>
                  ) : null}
                  {member.status === "suspended" ? (
                    <Badge variant="destructive" className="text-[10px]">
                      Suspended
                    </Badge>
                  ) : null}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {member.email ?? "No email"}
                  {member.roles.length > 0
                    ? ` · ${member.roles.map((role) => ROLE_LABELS[role]).join(", ")}`
                    : member.isWorkspaceAdmin
                      ? " · Access through workspace administration"
                      : ""}
                </p>
              </div>

              {member.roles.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    aria-label={`Actions for ${member.name}`}
                  >
                    <MoreHorizontal className="size-4" aria-hidden />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setEditing(member)}>
                      Change roles
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => removeMember(member)}>
                      <Trash2 aria-hidden />
                      Remove from project
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      {pending.length > 0 ? (
        <section>
          <h3 className="mb-3 text-sm font-medium">Pending invitations</h3>
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {pending.map((invitation) => (
              <div key={invitation.id} className="flex items-center gap-3 px-4 py-3">
                <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{invitation.email}</p>
                  <p className="text-xs text-muted-foreground">
                    {invitation.roles.map((role) => ROLE_LABELS[role]).join(", ")} · expires{" "}
                    {formatAbsoluteDate(invitation.expiresAt)}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => revokeInvitation(invitation)}>
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <InviteDialog
        projectId={projectId}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        onDone={() => router.refresh()}
      />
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
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<Set<ProjectRoleDto>>(new Set(["viewer"]));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);

  async function submit() {
    setIsSubmitting(true);
    try {
      const created = await apiFetch<{ url: string }>(`/api/projects/${projectId}/invitations`, {
        method: "POST",
        body: { email: email.trim(), roles: [...roles] },
      });
      // Email delivery is out of scope, so the link is handed over directly.
      setInviteUrl(created.url);
      onDone();
    } catch (error) {
      toast.error(messageFor(error, "Could not create the invitation"));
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

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setInviteUrl(null);
          setEmail("");
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invite to this project</DialogTitle>
          <DialogDescription>
            They will need to sign in with this email address to accept.
          </DialogDescription>
        </DialogHeader>

        {inviteUrl ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-panel p-3">
            <p className="text-xs font-medium">Send them this link. It is shown only once.</p>
            <div className="flex gap-2">
              <Input readOnly value={inviteUrl} className="font-mono text-xs" />
              <Button
                variant="outline"
                size="icon"
                aria-label="Copy invitation link"
                onClick={async () => {
                  await navigator.clipboard.writeText(inviteUrl).catch(() => undefined);
                  toast.success("Link copied");
                }}
              >
                <Copy className="size-4" aria-hidden />
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="invite-email">Email</Label>
              <Input
                id="invite-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="client@agency.com"
              />
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Roles</legend>
              <RoleCheckboxes selected={roles} onToggle={toggle} />
            </fieldset>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {inviteUrl ? "Done" : "Cancel"}
          </Button>
          {!inviteUrl ? (
            <Button onClick={submit} disabled={isSubmitting || !email.includes("@")}>
              {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Create invitation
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

  // Seeded per open: the dialog content unmounts when closed.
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
      toast.success("Roles updated");
      invalidateReviewerCache(projectId);
      setRoles(new Set());
      onDone();
    } catch (error) {
      toast.error(messageFor(error, "Could not change those roles"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={member != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Roles for {member?.name}</DialogTitle>
          <DialogDescription>
            Changing roles takes effect immediately, including on open sessions.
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
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={isSubmitting}>
            {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Save roles
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
