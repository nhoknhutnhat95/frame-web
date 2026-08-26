"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Plus, ShieldCheck, UserPlus } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiFetch, messageFor } from "@/lib/api-client";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AdminUser } from "@/server/admin/admin-service";
import type { ActivityDto } from "@/server/activity/activity-service";

/**
 * Administration of the installation: the accounts, and the record of what was
 * done to them.
 *
 * This is the one screen that is not about a project. Creating an account and
 * reading the whole audit log belong to nobody inside one, which is why the
 * role that opens this page is the only role that is not a project role.
 */

type Tab = "users" | "audit";

export function AdminScreen({
  users,
  activity,
  viewerId,
}: {
  users: AdminUser[];
  activity: ActivityDto[];
  viewerId: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("users");
  const [isCreating, setIsCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetting, setResetting] = useState<AdminUser | null>(null);

  async function toggleAdmin(user: AdminUser) {
    setBusyId(user.id);
    try {
      await apiFetch(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        body: { isAdmin: !user.isAdmin },
      });
      toast.success(user.isAdmin ? `${user.name} is no longer an administrator` : `${user.name} is an administrator`);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not change that role"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="admin-screen">
      <div className="flex flex-wrap items-center gap-3 px-6 pt-6 pb-4">
        <h1 className="text-2xl font-semibold tracking-tight">Administration</h1>
        <Button size="sm" className="ml-auto" onClick={() => setIsCreating(true)}>
          <UserPlus aria-hidden />
          New user
        </Button>
      </div>

      <div className="flex gap-1 border-b border-border px-6">
        {(
          [
            ["users", `Users ${users.length}`],
            ["audit", "Audit log"],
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
                        Admin
                      </span>
                    ) : null}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {user.email}
                    {user.memberships.length > 0
                      ? ` · in ${user.memberships.length} project${user.memberships.length === 1 ? "" : "s"}`
                      : " · in no projects yet"}
                  </span>
                </span>

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setResetting(user)}
                  aria-label={`Set a new password for ${user.name}`}
                >
                  <KeyRound aria-hidden />
                  Password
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
                      ? "You cannot take your own administrator role away"
                      : undefined
                  }
                >
                  {user.isAdmin ? "Remove admin" : "Make admin"}
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {activity.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted-foreground">Nothing has happened yet.</p>
            ) : (
              activity.map((entry) => (
                <div key={entry.id} data-testid="audit-row" className="px-4 py-3">
                  <p className="text-sm">{entry.summary}</p>
                  <p className="text-xs text-muted-foreground">
                    {entry.actorName} · {formatRelativeTime(entry.createdAt)} · {entry.action}
                  </p>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <CreateUserDialog open={isCreating} onOpenChange={setIsCreating} />
      <PasswordDialog user={resetting} onClose={() => setResetting(null)} />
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
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [makeAdmin, setMakeAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  function close() {
    setName("");
    setEmail("");
    setPassword("");
    setMakeAdmin(false);
    setError(null);
    onOpenChange(false);
  }

  async function submit() {
    setError(null);
    setIsSaving(true);
    try {
      await apiFetch("/api/admin/users", {
        method: "POST",
        body: { name, email, password, isAdmin: makeAdmin },
      });
      toast.success(`${email} can sign in now`);
      close();
      router.refresh();
    } catch (caught) {
      setError(messageFor(caught, "Could not create that account"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New user</DialogTitle>
          <DialogDescription>
            They can sign in as soon as this is saved. Add them to a project from that project&apos;s
            members tab.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="admin-name">Name</Label>
            <Input id="admin-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="admin-email">Email</Label>
            <Input
              id="admin-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              maxLength={320}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="admin-password">Password</Label>
            <Input
              id="admin-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              maxLength={200}
            />
            <p className="text-xs text-muted-foreground">
              Shown here because you are the one handing it over. They can change it later.
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={makeAdmin}
              onCheckedChange={(next) => setMakeAdmin(next === true)}
              aria-label="Make this person an administrator"
            />
            Make them an administrator
          </label>

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={isSaving}>
            <Plus aria-hidden />
            Create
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
      toast.success(`${user.name} has a new password`);
      setPassword("");
      onClose();
    } catch (caught) {
      setError(messageFor(caught, "Could not set that password"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Dialog
      open={user != null}
      onOpenChange={(next) => {
        if (!next) {
          setPassword("");
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New password</DialogTitle>
          <DialogDescription>
            For {user?.name}. The old one stops working immediately.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <Label htmlFor="admin-new-password">Password</Label>
          <Input
            id="admin-new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={200}
          />
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={isSaving || password.length === 0}>
            Set password
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
