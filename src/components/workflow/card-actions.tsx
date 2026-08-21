"use client";

import type { LucideIcon } from "lucide-react";
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

/**
 * One action list, rendered by either menu.
 *
 * The `⋯` button and the right-click menu offer the same things on the same
 * card, and the only way to keep that true as actions come and go is to define
 * them once. Each surface then differs in how it opens, not in what it holds.
 */

export interface CardAction {
  key: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  variant?: "default" | "destructive";
  disabled?: boolean;
  /** Draws a rule above this item, grouping what follows. */
  separatorBefore?: boolean;
}

export function CardActionList({
  actions,
  surface,
  heading,
}: {
  actions: CardAction[];
  surface: "dropdown" | "context";
  /** Names what the actions apply to. Worth it on right-click, where the
   *  menu appears away from the thing that was clicked. */
  heading?: string;
}) {
  const Item = surface === "context" ? ContextMenuItem : DropdownMenuItem;
  const Separator = surface === "context" ? ContextMenuSeparator : DropdownMenuSeparator;
  const Label = surface === "context" ? ContextMenuLabel : DropdownMenuLabel;

  return (
    <>
      {heading ? (
        <>
          <Label className="max-w-56 truncate">{heading}</Label>
          <Separator />
        </>
      ) : null}
      {actions.map((action, index) => {
        const Icon = action.icon;
        return (
          <div key={action.key} className="contents">
            {action.separatorBefore && index > 0 ? <Separator /> : null}
            <Item
              variant={action.variant}
              disabled={action.disabled}
              onSelect={() => action.onSelect()}
            >
              <Icon aria-hidden />
              {action.label}
            </Item>
          </div>
        );
      })}
    </>
  );
}
