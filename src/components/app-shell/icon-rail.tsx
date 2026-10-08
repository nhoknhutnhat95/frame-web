"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CloudUpload,
  Home,
  LayoutDashboard,
  type LucideIcon,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AccountMenu } from "@/components/app-shell/account-menu";
import { HelpDialog } from "@/components/app-shell/help-dialog";
import { NotificationBell } from "@/components/app-shell/notification-bell";
import { cn } from "@/lib/utils";

/**
 * The fixed 56px navigation rail. Every control is keyboard reachable and
 * carries an accessible name; items only appear once their action is wired up,
 * so the rail never shows a control that does nothing.
 */

interface RailItemProps {
  label: string;
  icon: LucideIcon;
  onClick?: () => void;
  href?: string;
  isActive?: boolean;
}

function RailItem({ label, icon: Icon, onClick, href, isActive }: RailItemProps) {
  const className = cn(
    "flex size-9 items-center justify-center rounded-lg transition-colors duration-150",
    "text-muted-foreground hover:text-foreground hover:bg-panel-elevated",
    "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
    isActive && "bg-panel-elevated text-foreground",
  );

  const icon = <Icon className="size-[18px]" aria-hidden />;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Link
            href={href}
            className={className}
            aria-label={label}
            aria-current={isActive ? "page" : undefined}
          >
            {icon}
          </Link>
        ) : (
          <button type="button" onClick={onClick} className={className} aria-label={label}>
            {icon}
          </button>
        )}
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

interface IconRailProps {
  user: { name: string; username: string };
  homeHref: string;
  dashboardHref: string;
  /** Administration of the installation: absent for everybody else. */
  canAdminister?: boolean;
  onOpenSearch?: () => void;
  onOpenUpload?: () => void;
}

export function IconRail({
  user,
  homeHref,
  dashboardHref,
  canAdminister,
  onOpenSearch,
  onOpenUpload,
}: IconRailProps) {
  const pathname = usePathname();
  const isHome = pathname === homeHref;
  const isDashboard = pathname === dashboardHref;

  return (
    <nav
      aria-label="Điều hướng chính"
      className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-border bg-rail py-3"
    >
      <RailItem
        label="Tổng quan"
        icon={LayoutDashboard}
        href={dashboardHref}
        isActive={isDashboard}
      />
      <RailItem label="Dự án" icon={Home} href={homeHref} isActive={isHome} />
      {canAdminister ? (
        <RailItem
          label="Quản trị"
          icon={ShieldCheck}
          href="/admin"
          isActive={pathname === "/admin"}
        />
      ) : null}
      <NotificationBell />
      {onOpenSearch ? <RailItem label="Tìm kiếm" icon={Search} onClick={onOpenSearch} /> : null}
      {onOpenUpload ? (
        <RailItem label="Tải nội dung lên" icon={CloudUpload} onClick={onOpenUpload} />
      ) : null}

      <div className="flex-1" />

      <HelpDialog />

      <div className="mt-2">
        <AccountMenu name={user.name} username={user.username} />
      </div>
    </nav>
  );
}
