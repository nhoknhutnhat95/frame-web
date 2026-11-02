// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminScreen } from "@/components/admin/admin-screen";
import type { AdminUser, DeletedAdminUser } from "@/server/admin/admin-service";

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
    isClient: false,
    createdAt: "2026-10-23T00:00:00.000Z",
    memberships: [],
    ...overrides,
  };
}

const gone: DeletedAdminUser = {
  id: "cu",
  name: "Tên cu",
  username: "cu",
  isAdmin: true,
  deletedAt: "2026-10-23T00:00:00.000Z",
  deletedByName: "Tên quantri",
};

function screenFor(viewerId = "quantri", deletedUsers: DeletedAdminUser[] = []) {
  render(
    <AdminScreen
      users={[user("quantri", { isAdmin: true }), user("lan")]}
      deletedUsers={deletedUsers}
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

describe("restoring an account (D158)", () => {
  it("lists the deleted apart, saying when and by whom, each with a way back", () => {
    screenFor("quantri", [gone]);

    const row = screen.getByTestId("deleted-user-row");
    expect(row).toHaveTextContent("bởi Tên quantri");
    expect(within(row).getByRole("button", { name: "Khôi phục tài khoản Tên cu" })).toBeTruthy();
    // Not among the people who are here.
    expect(screen.getAllByTestId("admin-user-row").map((r) => r.textContent)).not.toContain(
      expect.stringContaining("Tên cu"),
    );
  });

  it("asks first, saying what comes back and what does not, then restores", async () => {
    apiFetch.mockResolvedValue({ ok: true });
    screenFor("quantri", [gone]);

    await userEvent.click(screen.getByRole("button", { name: "Khôi phục tài khoản Tên cu" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("đăng nhập lại được bằng mật khẩu cũ");
    expect(dialog).toHaveTextContent("kể cả quyền quản trị");
    expect(dialog).toHaveTextContent("Người duyệt trên các thẻ thì cần gán lại");
    expect(apiFetch).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole("button", { name: "Khôi phục" }));
    expect(apiFetch).toHaveBeenCalledWith("/api/admin/users/cu/restore", { method: "POST" });
  });

  it("has no such list when nobody was deleted", () => {
    screenFor();

    expect(screen.queryByTestId("deleted-users")).toBeNull();
  });
});

describe("marking a client's account (D160)", () => {
  it("marks one from its row", async () => {
    apiFetch.mockResolvedValue({ ok: true });
    screenFor();

    expect(within(rowOf("Tên lan")).queryByText("Khách hàng", { exact: true })).toBeNull();
    await userEvent.click(
      within(rowOf("Tên lan")).getByRole("button", { name: "Đánh dấu khách hàng" }),
    );
    expect(apiFetch).toHaveBeenCalledWith("/api/admin/users/lan", {
      method: "PATCH",
      body: { isClient: true },
    });
  });

  it("labels one as a client's, and unmarks it from its row", async () => {
    apiFetch.mockResolvedValue({ ok: true });
    render(
      <AdminScreen
        users={[user("quantri", { isAdmin: true }), user("ha", { isClient: true })]}
        activity={[]}
        viewerId="quantri"
      />,
    );

    const row = rowOf("Tên ha");
    expect(within(row).getByText("Khách hàng", { exact: true })).toBeTruthy();
    await userEvent.click(within(row).getByRole("button", { name: "Bỏ đánh dấu khách hàng" }));
    expect(apiFetch).toHaveBeenCalledWith("/api/admin/users/ha", {
      method: "PATCH",
      body: { isClient: false },
    });
  });

  it("makes a client's account as it is created, when ticked", async () => {
    apiFetch.mockResolvedValue({});
    screenFor();

    await userEvent.click(screen.getByRole("button", { name: "Người dùng mới" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Họ tên"), "Hà");
    await userEvent.type(within(dialog).getByLabelText("Tên đăng nhập"), "ha");
    await userEvent.type(within(dialog).getByLabelText("Mật khẩu"), "1");
    await userEvent.click(
      within(dialog).getByRole("checkbox", { name: "Đây là tài khoản khách hàng" }),
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Tạo" }));

    expect(apiFetch).toHaveBeenCalledWith("/api/admin/users", {
      method: "POST",
      body: { name: "Hà", username: "ha", password: "1", isAdmin: false, isClient: true },
    });
  });
});
