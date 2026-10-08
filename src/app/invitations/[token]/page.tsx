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
import { formatAbsoluteDate } from "@/lib/format";

export const metadata: Metadata = { title: "Lời mời vào dự án" };

// The token decides everything on this page; nothing here may be cached.
export const dynamic = "force-dynamic";

export default async function InvitationPage({ params }: PageProps<"/invitations/[token]">) {
  const { token } = await params;
  const session = await getSessionUser();
  const preview = await previewInvitation(
    token,
    session ? { id: session.id, username: session.username } : null,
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
        title="Lời mời này không hợp lệ"
        description="Có thể link bị gõ sai, hoặc lời mời đã bị thu hồi. Hãy nhờ người mời gửi lại một lời mời mới."
      >
        <Button asChild variant="outline" className="w-full">
          <Link href="/projects">Vào Frame Review</Link>
        </Button>
      </Shell>
    );
  }

  const roles = detail.roles.map((role) => PROJECT_ROLE_LABELS[role] ?? role).join(", ");
  const invitedBy = detail.invitedByName ? ` bởi ${detail.invitedByName}` : "";
  const projectHref = `/projects/${detail.projectId}`;
  // Come back here after signing in, so the link is not spent for nothing.
  const returnTo = encodeURIComponent(`/invitations/${token}`);

  if (state === "revoked" || state === "expired" || state === "declined") {
    return (
      <Shell
        icon={<Clock className="size-6 text-warning" aria-hidden />}
        title={
          state === "revoked"
            ? "Lời mời này đã bị thu hồi"
            : state === "declined"
              ? "Lời mời này đã bị từ chối"
              : "Lời mời này đã hết hạn"
        }
        description={
          state === "revoked"
            ? `Lời mời vào "${detail.projectName}" đã bị thu hồi. Hãy xin một lời mời mới nếu bạn vẫn cần vào.`
            : state === "declined"
              ? `Lời mời vào "${detail.projectName}" đã được từ chối trong ứng dụng. Hãy xin một lời mời mới nếu bạn đổi ý.`
              : `Lời mời vào "${detail.projectName}" đã hết hạn lúc ${formatAbsoluteDate(detail.expiresAt)}. Hãy xin một lời mời mới.`
        }
      >
        <Button asChild variant="outline" className="w-full">
          <Link href="/projects">Vào Frame Review</Link>
        </Button>
      </Shell>
    );
  }

  if (state === "accepted") {
    return (
      <Shell
        icon={<MailOpen className="size-6 text-muted-foreground" aria-hidden />}
        title="Lời mời này đã được dùng rồi"
        description={`Nếu đó là bạn thì "${detail.projectName}" đã nằm trong danh sách dự án của bạn.`}
      >
        <Button asChild className="w-full">
          <Link href={projectHref}>Mở {detail.projectName}</Link>
        </Button>
      </Shell>
    );
  }

  if (state === "signed_out") {
    return (
      <Shell
        icon={<UserPlus className="size-6 text-primary" aria-hidden />}
        title={`Bạn được mời vào "${detail.projectName}"`}
        description={`Được mời${invitedBy} với vai trò ${roles}. Đăng nhập bằng tên ${detail.username} để tham gia — lời mời chỉ dùng được với tên đăng nhập đó.`}
      >
        <div className="flex flex-col gap-2">
          <Button asChild className="w-full">
            <Link href={`/sign-in?next=${returnTo}`}>Đăng nhập</Link>
          </Button>
          <Button asChild variant="outline" className="w-full">
            <Link href={`/sign-up?next=${returnTo}`}>Tạo tài khoản</Link>
          </Button>
        </div>
      </Shell>
    );
  }

  if (state === "wrong_account") {
    return (
      <Shell
        icon={<CircleAlert className="size-6 text-destructive" aria-hidden />}
        title="Lời mời này dành cho một tài khoản khác"
        description={`Nó dành cho tên đăng nhập ${detail.username}. Hãy đăng nhập bằng tên đó để vào "${detail.projectName}".`}
      >
        <Button asChild variant="outline" className="w-full">
          <Link href="/projects">Về danh sách dự án của bạn</Link>
        </Button>
      </Shell>
    );
  }

  return (
    <Shell
      icon={<UserPlus className="size-6 text-primary" aria-hidden />}
      title={`Tham gia "${detail.projectName}"`}
      description={`Bạn được mời${invitedBy} vào ${detail.projectName} với vai trò ${roles}.`}
    >
      <dl className="flex flex-col gap-2 rounded-lg border border-border p-3 text-xs">
        <Row label="Dự án" value={detail.projectName} />
        <Row label="Vai trò của bạn" value={roles} />
        <Row label="Lời mời hết hạn" value={formatAbsoluteDate(detail.expiresAt)} />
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
