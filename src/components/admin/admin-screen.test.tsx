// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminScreen } from "@/components/admin/admin-screen";
import type { AdminUser } from "@/server/admin/admin-service";

/**
 * Deleting an account from the administration screen (D157): asked first,
 * never offered on the administrator's own row.
 */

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/api-client", () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  messageFor: (_error: unknown, fallback: string) => fallback,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  apiFetch.mockReset();
});

function user(id: string, overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id,
    name: `Tên ${id}`,
    username: id,
    isAdmin: false,
    createdAt: "2026-10-23T00:00:00.000Z",
    memberships: [],
    ...overrides,
  };
}

function screenFor(viewerId = "quantri") {
  render(
    <AdminScreen
      users={[user("quantri", { isAdmin: true }), user("lan")]}
      activity={[]}
      viewerId={viewerId}
    />,
  );
}

const rowOf = (name: string) =>
  screen.getAllByTestId("admin-user-row").find((row) => row.textContent?.includes(name))!;

describe("deleting an account", () => {
  it("is offered on everybody's row but the administrator's own", () => {
    screenFor();

    expect(
      within(rowOf("Tên lan")).getByRole("button", { name: "Xoá tài khoản Tên lan" }),
    ).toBeTruthy();
    expect(
      within(rowOf("Tên quantri")).queryByRole("button", { name: /^Xoá tài khoản/ }),
    ).toBeNull();
  });

  it("asks first, saying what goes and what stays, then deletes", async () => {
    apiFetch.mockResolvedValue({ ok: true });
    screenFor();

    await userEvent.click(screen.getByRole("button", { name: "Xoá tài khoản Tên lan" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("không đăng nhập được nữa");
    expect(dialog).toHaveTextContent("vẫn giữ nguyên tên họ");
    expect(apiFetch).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole("button", { name: "Xoá tài khoản" }));
    expect(apiFetch).toHaveBeenCalledWith("/api/admin/users/lan", { method: "DELETE" });
  });

  it("deletes nothing when called off", async () => {
    screenFor();

    await userEvent.click(screen.getByRole("button", { name: "Xoá tài khoản Tên lan" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByText("Huỷ"));

    expect(apiFetch).not.toHaveBeenCalled();
  });
});
