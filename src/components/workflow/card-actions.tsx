"use client";

import type { LucideIcon } from "lucide-react";
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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
  /** What the item does. Omitted when it opens a submenu instead. */
  onSelect?: () => void;
  variant?: "default" | "destructive";
  disabled?: boolean;
  /** Draws a rule above this item, grouping what follows. */
  separatorBefore?: boolean;
  /**
   * Turns the item into a submenu. Used where one action has several targets —
   * downloading a video that has more than one version, say — so the common
   * case stays a single click and the choice only appears when there is one.
   */
  items?: CardAction[];
  /** A trailing note on a submenu row, e.g. a file size. */
  hint?: string;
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
  const parts = surface === "context" ? CONTEXT_PARTS : DROPDOWN_PARTS;
  const { Separator, Label } = parts;

  return (
    <>
      {heading ? (
        <>
          <Label className="max-w-56 truncate">{heading}</Label>
          <Separator />
        </>
      ) : null}
      {actions.map((action, index) => (
        <div key={action.key} className="contents">
          {action.separatorBefore && index > 0 ? <Separator /> : null}
          <ActionRow action={action} parts={parts} />
        </div>
      ))}
    </>
  );
}

interface MenuParts {
  Item: typeof DropdownMenuItem | typeof ContextMenuItem;
  Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator;
  Label: typeof DropdownMenuLabel | typeof ContextMenuLabel;
  Sub: typeof DropdownMenuSub | typeof ContextMenuSub;
  SubTrigger: typeof DropdownMenuSubTrigger | typeof ContextMenuSubTrigger;
  SubContent: typeof DropdownMenuSubContent | typeof ContextMenuSubContent;
}

const DROPDOWN_PARTS: MenuParts = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Label: DropdownMenuLabel,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
};

const CONTEXT_PARTS: MenuParts = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  Label: ContextMenuLabel,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
};

function ActionRow({ action, parts }: { action: CardAction; parts: MenuParts }) {
  const { Item, Sub, SubTrigger, SubContent } = parts;
  const Icon = action.icon;

  if (action.items && action.items.length > 0) {
    return (
      <Sub>
        <SubTrigger disabled={action.disabled}>
          <Icon aria-hidden />
          {action.label}
        </SubTrigger>
        <SubContent>
          {action.items.map((item) => (
            <ActionRow key={item.key} action={item} parts={parts} />
          ))}
        </SubContent>
      </Sub>
    );
  }

  return (
    <Item variant={action.variant} disabled={action.disabled} onSelect={() => action.onSelect?.()}>
      <Icon aria-hidden />
      {action.label}
      {action.hint ? (
        <span className="ml-auto pl-3 text-xs text-muted-foreground">{action.hint}</span>
      ) : null}
    </Item>
  );
}
