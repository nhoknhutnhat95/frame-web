"use client";

import { useEffect, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { apiFetch } from "@/lib/api-client";
import { matchesSearch } from "@/lib/search-fold";
import { isLoginName, normalizeLoginName } from "@/schemas/auth";
import type { InviteCandidateDto } from "@/types/workflow-dto";

/**
 * The login name an invitation is made out to, typed or picked (D145).
 *
 * One field, and it is the answer. Typing a name works as it always did,
 * including a name nobody has yet; the accounts underneath are a way to fill
 * it in without knowing the name by heart. Typing narrows them by name or
 * login name, marks ignored, and picking one writes its login name into the
 * field. The line below says who the invitation will reach.
 */

interface InviteAccountFieldProps {
  projectId: string;
  /** What the field is called, on screen and to a screen reader. */
  label: string;
  value: string;
  onChange: (next: string) => void;
}

export function InviteAccountField({ projectId, label, value, onChange }: InviteAccountFieldProps) {
  const [loaded, setLoaded] = useState<{ items: InviteCandidateDto[] | null; failed: boolean }>({
    items: null,
    failed: false,
  });

  // Asked each time the dialog opens, which is when this mounts: somebody
  // invited a moment ago should already read as invited.
  useEffect(() => {
    let active = true;
    apiFetch<{ items: InviteCandidateDto[] }>(`/api/projects/${projectId}/invite-candidates`)
      .then((body) => {
        if (active) setLoaded({ items: body.items, failed: false });
      })
      .catch(() => {
        if (active) setLoaded({ items: [], failed: true });
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  const typed = normalizeLoginName(value);
  const chosen = loaded.items?.find((candidate) => candidate.username === typed) ?? null;

  return (
    // Free to shrink: a long login name in the list otherwise widened the box
    // past the dialog's own padding on a phone.
    <div className="flex min-w-0 flex-col gap-2">
      {/* The input is named by cmdk, from a label it renders and hides, and an
          id it gives the input itself — so a <label for> here would point at
          nothing. This caption is what a sighted reader sees, and is not read
          a second time. */}
      <span aria-hidden className="text-sm leading-none font-medium">
        {label}
      </span>
      <Command
        label={label}
        // Marks ignored and every word needed, in any order: "ngoc anh" finds
        // "Nguyễn Thị Ngọc Ánh". The item's value is its login name, and its
        // display name rides along as a keyword.
        filter={(itemValue, search, keywords) =>
          matchesSearch([itemValue, ...(keywords ?? [])].join(" "), search) ? 1 : 0
        }
        className="rounded-lg border border-border bg-panel"
      >
        <CommandInput
          value={value}
          onValueChange={onChange}
          placeholder="Gõ tên hoặc tên đăng nhập"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <CommandList className="max-h-48" label="Tài khoản">
          <CommandEmpty className="px-3 py-4 text-xs text-muted-foreground">
            {loaded.items == null
              ? "Đang tải danh sách tài khoản…"
              : loaded.failed
                ? "Không tải được danh sách tài khoản. Gõ tên đăng nhập vẫn mời được."
                : "Không có tài khoản nào khớp."}
          </CommandEmpty>
          <CommandGroup>
            {(loaded.items ?? []).map((candidate) => (
              <CommandItem
                key={candidate.id}
                value={candidate.username}
                keywords={[candidate.name]}
                // Listed so the admin can see they are here already, and not
                // offered, since inviting a member invites nobody new.
                disabled={candidate.isMember}
                data-checked={candidate.username === typed}
                onSelect={() => onChange(candidate.username)}
              >
                {/* Takes the free space, so what follows sits at the right. */}
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="truncate">{candidate.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    @{candidate.username}
                  </span>
                </span>
                {candidate.isMember || candidate.isInvited ? (
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {candidate.isMember ? "Đã ở trong dự án" : "Đã có lời mời"}
                  </span>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>

      <p className="text-xs text-muted-foreground" data-testid="invite-target">
        {describeTarget(typed, chosen, loaded.items != null)}
      </p>
    </div>
  );
}

/** The line under the field: whom the invitation will reach, or what to do next. */
function describeTarget(
  typed: string,
  chosen: InviteCandidateDto | null,
  isLoaded: boolean,
): string | null {
  if (typed.length === 0) {
    return "Chọn một tài khoản, hoặc gõ tên đăng nhập của người chưa có tài khoản.";
  }
  if (chosen) {
    return chosen.isMember
      ? `${chosen.name} đã ở trong dự án này.`
      : `Sẽ mời ${chosen.name} (@${chosen.username}).`;
  }
  if (!isLoaded) return null;
  // Most likely still searching: what is typed is no login name at all — a
  // name with its marks, or two words — so the way on is the list.
  if (!isLoginName(typed)) return "Chọn một tài khoản ở trên.";
  return `Chưa có tài khoản nào tên “${typed}”. Lời mời sẽ chờ tới khi tên đó được tạo.`;
}
