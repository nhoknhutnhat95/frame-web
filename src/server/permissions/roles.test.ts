import { describe, expect, it } from "vitest";
import {
  actionsForRole,
  roleCan,
  roleCanActOn,
  roleForSharePermission,
  WORKSPACE_ROLES,
  type Action,
} from "@/server/permissions/roles";
import type { WorkspaceRole } from "@/server/db/collections";

/**
 * The matrix is asserted exhaustively: a permission widened by accident should
 * fail a test rather than quietly ship.
 */
const EXPECTED: Record<Action, WorkspaceRole[]> = {
  "workspace.view": ["owner", "editor", "commenter", "viewer"],
  "workspace.manage": ["owner"],

  "project.view": ["owner", "editor", "commenter", "viewer"],
  "project.create": ["owner", "editor"],
  "project.update": ["owner", "editor"],
  "project.archive": ["owner", "editor"],
  "project.delete": ["owner"],

  "asset.view": ["owner", "editor", "commenter", "viewer"],
  "asset.upload": ["owner", "editor"],
  "asset.update": ["owner", "editor"],
  "asset.delete": ["owner", "editor"],

  "comment.view": ["owner", "editor", "commenter", "viewer"],
  "comment.create": ["owner", "editor", "commenter"],
  "comment.updateOwn": ["owner", "editor", "commenter"],
  "comment.updateAny": ["owner", "editor"],
  "comment.deleteOwn": ["owner", "editor", "commenter"],
  "comment.deleteAny": ["owner", "editor"],
  "comment.resolveOwn": ["owner", "editor", "commenter"],
  "comment.resolveAny": ["owner", "editor"],

  "share.view": ["owner", "editor"],
  "share.manage": ["owner", "editor"],
};

describe("permission matrix", () => {
  it.each(Object.entries(EXPECTED) as Array<[Action, WorkspaceRole[]]>)(
    "grants %s to exactly the expected roles",
    (action, allowedRoles) => {
      for (const role of WORKSPACE_ROLES) {
        expect(roleCan(role, action), `${role} -> ${action}`).toBe(allowedRoles.includes(role));
      }
    },
  );

  it("gives a viewer read-only access", () => {
    const actions = actionsForRole("viewer");
    expect(actions).toHaveLength(4);
    expect(actions.every((action) => action.endsWith(".view"))).toBe(true);
  });

  it("lets a commenter comment but never change a project", () => {
    expect(roleCan("commenter", "comment.create")).toBe(true);
    expect(roleCan("commenter", "project.create")).toBe(false);
    expect(roleCan("commenter", "asset.upload")).toBe(false);
    expect(roleCan("commenter", "asset.delete")).toBe(false);
  });

  it("reserves hard delete for the owner", () => {
    expect(roleCan("editor", "project.delete")).toBe(false);
    expect(roleCan("owner", "project.delete")).toBe(true);
  });

  it("gives the owner a superset of every other role", () => {
    for (const role of WORKSPACE_ROLES) {
      for (const action of actionsForRole(role)) {
        expect(roleCan("owner", action), `owner should allow ${action}`).toBe(true);
      }
    }
  });

  it("returns false for an unknown role", () => {
    expect(roleCan("stranger" as WorkspaceRole, "project.view")).toBe(false);
  });
});

describe("roleCanActOn", () => {
  it("lets a commenter edit only their own comment", () => {
    expect(roleCanActOn("commenter", "comment.updateOwn", "comment.updateAny", true)).toBe(true);
    expect(roleCanActOn("commenter", "comment.updateOwn", "comment.updateAny", false)).toBe(false);
  });

  it("lets an editor edit anyone's comment", () => {
    expect(roleCanActOn("editor", "comment.updateOwn", "comment.updateAny", false)).toBe(true);
  });

  it("never lets a viewer edit a comment, even their own", () => {
    expect(roleCanActOn("viewer", "comment.updateOwn", "comment.updateAny", true)).toBe(false);
  });

  it("applies the same rule to resolve and delete", () => {
    expect(roleCanActOn("commenter", "comment.resolveOwn", "comment.resolveAny", true)).toBe(true);
    expect(roleCanActOn("commenter", "comment.resolveOwn", "comment.resolveAny", false)).toBe(
      false,
    );
    expect(roleCanActOn("owner", "comment.deleteOwn", "comment.deleteAny", false)).toBe(true);
  });
});

describe("roleForSharePermission", () => {
  it("maps a share permission onto the matching restricted role", () => {
    expect(roleForSharePermission("view")).toBe("viewer");
    expect(roleForSharePermission("comment")).toBe("commenter");
  });

  it("never grants a guest more than commenting", () => {
    for (const permission of ["view", "comment"] as const) {
      const role = roleForSharePermission(permission);
      expect(roleCan(role, "asset.upload")).toBe(false);
      expect(roleCan(role, "project.update")).toBe(false);
      expect(roleCan(role, "share.manage")).toBe(false);
      expect(roleCan(role, "comment.updateAny")).toBe(false);
    }
  });
});
