import type { Metadata } from "next";
import Link from "next/link";
import { CircleAlert, Clock, FileQuestion, MailOpen, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AcceptInvitation } from "@/components/projects/accept-invitation";
import { getSessionUser } from "@/server/auth/session";
import {
  previewInvitation,
  type InvitationPreview,
} from "@/server/projects/project-member-service";
import { PROJECT_ROLE_LABELS } from "@/lib/constants";

export const metadata: Metadata = { title: "Project invitation" };

// The token decides everything on this page; nothing here may be cached.
export const dynamic = "force-dynamic";

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(iso),
  );
}

export default async function InvitationPage({ params }: PageProps<"/invitations/[token]">) {
  const { token } = await params;
  const session = await getSessionUser();
  const preview = await previewInvitation(
    token,
    session ? { id: session.id, email: session.email } : null,
  );

  return (
    <main className="flex min-h-svh flex-col items-center justify-center px-6 py-12">
      <div className="flex w-full max-w-md flex-col gap-5 rounded-2xl border border-border bg-panel p-6">
        <Body preview={preview} token={token} />
      </div>
    </main>
  );
}

function Body({ preview, token }: { preview: InvitationPreview; token: string }) {
  const { state, detail } = preview;

  if (state === "invalid" || !detail) {
    return (
      <Shell
        icon={<FileQuestion className="size-6 text-muted-foreground" aria-hidden />}
        title="This invitation is not valid"
        description="The link may have been mistyped, or the invitation was withdrawn. Ask whoever invited you to send a new one."
      >
        <Button asChild variant="outline" className="w-full">
          <Link href="/home">Go to Frame Review</Link>
        </Button>
      </Shell>
    );
  }

  const roles = detail.roles.map((role) => PROJECT_ROLE_LABELS[role] ?? role).join(", ");
  const invitedBy = detail.invitedByName ? ` by ${detail.invitedByName}` : "";
  const projectHref = `/w/${detail.workspaceSlug}/projects/${detail.projectId}`;
  // Come back here after signing in, so the link is not spent for nothing.
  const returnTo = encodeURIComponent(`/invitations/${token}`);

  if (state === "revoked" || state === "expired") {
    return (
      <Shell
        icon={<Clock className="size-6 text-warning" aria-hidden />}
        title={
          state === "revoked" ? "This invitation was withdrawn" : "This invitation has expired"
        }
        description={
          state === "revoked"
            ? `The invitation to "${detail.projectName}" was revoked. Ask for a new one if you still need access.`
            : `The invitation to "${detail.projectName}" expired on ${formatDate(detail.expiresAt)}. Ask for a new one.`
        }
      >
        <Button asChild variant="outline" className="w-full">
          <Link href="/home">Go to Frame Review</Link>
        </Button>
      </Shell>
    );
  }

  if (state === "accepted") {
    return (
      <Shell
        icon={<MailOpen className="size-6 text-muted-foreground" aria-hidden />}
        title="This invitation has already been used"
        description={`If that was you, "${detail.projectName}" is already in your projects.`}
      >
        <Button asChild className="w-full">
          <Link href={projectHref}>Open {detail.projectName}</Link>
        </Button>
      </Shell>
    );
  }

  if (state === "signed_out") {
    return (
      <Shell
        icon={<UserPlus className="size-6 text-primary" aria-hidden />}
        title={`You have been invited to "${detail.projectName}"`}
        description={`Invited${invitedBy} as ${roles}. Sign in as ${detail.email} to accept — the invitation only works for that address.`}
      >
        <div className="flex flex-col gap-2">
          <Button asChild className="w-full">
            <Link href={`/sign-in?next=${returnTo}`}>Sign in</Link>
          </Button>
          <Button asChild variant="outline" className="w-full">
            <Link href={`/sign-up?next=${returnTo}`}>Create an account</Link>
          </Button>
        </div>
      </Shell>
    );
  }

  if (state === "wrong_account") {
    return (
      <Shell
        icon={<CircleAlert className="size-6 text-destructive" aria-hidden />}
        title="This invitation is for a different account"
        description={`It was sent to ${detail.email}. Sign in with that address to join "${detail.projectName}".`}
      >
        <Button asChild variant="outline" className="w-full">
          <Link href="/home">Back to your projects</Link>
        </Button>
      </Shell>
    );
  }

  return (
    <Shell
      icon={<UserPlus className="size-6 text-primary" aria-hidden />}
      title={`Join "${detail.projectName}"`}
      description={`You have been invited${invitedBy} to ${detail.workspaceName} as ${roles}.`}
    >
      <dl className="flex flex-col gap-2 rounded-lg border border-border p-3 text-xs">
        <Row label="Project" value={detail.projectName} />
        <Row label="Your role" value={roles} />
        <Row label="Invitation expires" value={formatDate(detail.expiresAt)} />
      </dl>

      <AcceptInvitation token={token} projectHref={projectHref} />
    </Shell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}

function Shell({
  icon,
  title,
  description,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex size-12 items-center justify-center rounded-xl bg-panel-elevated">
          {icon}
        </div>
        <h1 className="text-lg font-semibold text-balance">{title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </>
  );
}
