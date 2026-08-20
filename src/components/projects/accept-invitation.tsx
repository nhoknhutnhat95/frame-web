"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch, messageFor } from "@/lib/api-client";

/**
 * Redeems the invitation and drops the person straight into the project.
 *
 * The server is the authority on whether this is allowed — the page only knows
 * what was true when it rendered, and an admin could have revoked the
 * invitation since. So a refusal is shown as it comes back rather than being
 * guessed at here.
 */
export function AcceptInvitation({ token, projectHref }: { token: string; projectHref: string }) {
  const router = useRouter();
  const [isAccepting, setIsAccepting] = useState(false);

  async function accept() {
    setIsAccepting(true);
    try {
      await apiFetch(`/api/invitations/${token}/accept`, { method: "POST" });
      toast.success("You have joined the project");
      router.push(projectHref);
      // Membership decides what the shell renders, so the cached tree has to go.
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not accept this invitation"));
      setIsAccepting(false);
    }
  }

  return (
    <Button onClick={accept} disabled={isAccepting} className="w-full">
      {isAccepting ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Check aria-hidden />
      )}
      Accept invitation
    </Button>
  );
}
