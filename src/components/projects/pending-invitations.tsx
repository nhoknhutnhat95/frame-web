"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, MailOpen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch, messageFor } from "@/lib/api-client";
import { PROJECT_ROLE_LABELS } from "@/lib/constants";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import type { ProjectRoleDto } from "@/types/workflow-dto";

/**
 * Invitations waiting for the signed-in account, with a way to accept them.
 *
 * The link in an invitation is not enough on its own: nothing is emailed, so it
 * has to be passed on by hand and can be lost, forwarded to the wrong person or
 * never sent. This is the copy of the invitation that cannot go missing — it
 * finds you as long as you can sign in with the address it was sent to.
 *
 * Accepting here goes by invitation id rather than token, because only the hash
 * of the token is stored. The server still checks that the address matches the
 * session, so an id is not a way in.
 *
 * It asks again while the page is open, at the bell's pace: an invitation made
 * while somebody sat on this page used to wait for them to reload it, and one
 * revoked meanwhile stayed on offer until they did.
 */

/** As often as the bell asks: an invitation is somebody else's doing, never urgent. */
export const INVITATION_POLL_MS = 20_000;

export interface PendingInvitation {
  id: string;
  projectId: string;
  projectName: string;
  roles: ProjectRoleDto[];
  invitedByName: string | null;
  expiresAt: string;
}

export function PendingInvitations({ invitations }: { invitations: PendingInvitation[] }) {
  const router = useRouter();
  const [accepting, setAccepting] = useState<string | null>(null);
  // Accepted rows leave immediately rather than waiting for the refresh.
  const [done, setDone] = useState<Set<string>>(new Set());

  // The latest answer, kept with the list the page had when it was asked for.
  // A reload hands down a new list, and that wins over an answer to an older
  // one without an effect to clear it.
  const [asked, setAsked] = useState<{
    basis: PendingInvitation[];
    items: PendingInvitation[];
  } | null>(null);
  const current = asked && asked.basis === invitations ? asked.items : invitations;

  const askAgain = useCallback(async () => {
    try {
      const answer = await apiFetch<{ items: PendingInvitation[] }>("/api/invitations/pending");
      setAsked({ basis: invitations, items: answer.items });
    } catch {
      // A failed ask is not worth interrupting anyone for; the next may land.
    }
  }, [invitations]);

  useVisiblePoll(askAgain, INVITATION_POLL_MS);

  const visible = current.filter((invitation) => !done.has(invitation.id));
  if (visible.length === 0) return null;

  async function accept(invitation: PendingInvitation) {
    setAccepting(invitation.id);
    try {
      const result = await apiFetch<{ projectId: string }>(
        `/api/invitations/pending/${invitation.id}`,
        { method: "POST" },
      );
      setDone((current) => new Set(current).add(invitation.id));
      toast.success(`Bạn đã tham gia "${invitation.projectName}"`);

      // Accepting is for getting in, so it goes in. This used to be conditional
      // on a workspace slug coming back; once that stopped being returned the
      // condition was never true and accepting left you where you started.
      router.push(`/projects/${result.projectId}`);
      // Membership decides what the shell renders, so the cached tree has to go.
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không chấp nhận được lời mời đó"));
    } finally {
      setAccepting(null);
    }
  }

  return (
    <section
      aria-label="Lời mời đang chờ"
      data-testid="pending-invitations"
      className="mb-5 flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/5 px-4 py-3"
    >
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <MailOpen className="size-4 text-primary" aria-hidden />
        {visible.length === 1 ? "Bạn có một lời mời" : `Bạn có ${visible.length} lời mời`}
      </h2>

      <ul className="flex flex-col gap-2">
        {visible.map((invitation) => (
          <li
            key={invitation.id}
            className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-panel px-3 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{invitation.projectName}</p>
              {/* The name is on the line above. This line used to carry the
                  workspace the project sat in; with nothing above a project,
                  repeating its name here said the same thing twice. */}
              <p className="truncate text-xs text-muted-foreground">
                {invitation.roles.map((role) => PROJECT_ROLE_LABELS[role] ?? role).join(", ")}
                {invitation.invitedByName ? ` · ${invitation.invitedByName} mời` : ""}
              </p>
            </div>

            <Button
              size="sm"
              onClick={() => accept(invitation)}
              disabled={accepting != null}
              className="shrink-0"
            >
              {accepting === invitation.id ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Check aria-hidden />
              )}
              Tham gia
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
