"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LogOut, User } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { authClient } from "@/server/auth/client";
import { initialsOf } from "@/lib/format";
import { cn } from "@/lib/utils";

interface AccountMenuProps {
  name: string;
  username: string;
  className?: string;
}

export function AccountMenu({ name, username, className }: AccountMenuProps) {
  const router = useRouter();
  const [isSigningOut, setIsSigningOut] = useState(false);

  async function handleSignOut() {
    setIsSigningOut(true);
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
  }

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger
            className={cn(
              "flex size-8 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground ring-offset-rail transition-colors",
              "hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none",
              className,
            )}
            aria-label={`Menu tài khoản của ${name || username}`}
          >
            {initialsOf(name || username)}
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">Tài khoản</TooltipContent>
      </Tooltip>

      <DropdownMenuContent align="end" side="right" className="w-56">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="truncate text-sm font-medium">{name || "Tài khoản"}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">{username}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>
          <User aria-hidden />
          Thiết lập hồ sơ
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={handleSignOut} disabled={isSigningOut} variant="destructive">
          <LogOut aria-hidden />
          {isSigningOut ? "Đang đăng xuất…" : "Đăng xuất"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
