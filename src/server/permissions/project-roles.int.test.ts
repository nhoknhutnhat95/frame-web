import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearTestDatabase, ensureTestDatabase, makeOwner, makeProject } from "@/test/helpers/db";
import { addProjectMember, nameUser } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import { authUsersCollection, type ProjectDocument } from "@/server/db/collections";
import {
  listClientOnlyProjectIds,
  listProjectIdsWithCapability,
  projectRolesIn,
  projectRolesOf,
} from "@/server/permissions/permission-service";

/**
 * The roles somebody holds in a project, with no request in hand.
 *
 * What a page asks through `requireProjectContext`, asked by the upload
 * pipeline for whoever started an upload, after the request that started it has
 * gone (D143). Both read this one function, so an administrator of the
 * installation is the project's admin in either, member or not.
 */
describe("the roles a person holds in a project", () => {
  let project: ProjectDocument;

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    project = await makeProject((await makeOwner()).userId);
  });

  async function administrator(): Promise<string> {
    const userId = new ObjectId().toHexString();
    await nameUser(userId, "Admin");
    const users = await authUsersCollection();
    await users.updateOne({ _id: ObjectId.createFromHexString(userId) } as never, {
      $set: { isAdmin: true },
    });
    return userId;
  }

  it("is the member's own roles, and no admin's", async () => {
    const member = await addProjectMember(project, ["content_creator", "internal_reviewer"]);

    expect(await projectRolesOf(project._id, member.userId)).toEqual({
      roles: ["content_creator", "internal_reviewer"],
      isProjectAdmin: false,
    });
  });

  it("is nothing at all for somebody who is not in the project", async () => {
    expect(await projectRolesOf(project._id, new ObjectId().toHexString())).toEqual({
      roles: [],
      isProjectAdmin: false,
    });
  });

  it("gives the same answers for a whole list of projects at once", async () => {
    // The projects page asks this of every card. It once read the membership
    // table alone, and drew no menu on a project the administrator had not
    // been added to (D147).
    const other = await makeProject((await makeOwner()).userId, "Other");
    const member = await addProjectMember(project, ["content_creator"]);
    const admin = await administrator();
    await addProjectMember(other, ["viewer"], admin);
    const ids = [project._id, other._id];

    const forMember = await projectRolesIn(ids, member.userId);
    expect(forMember.get(project._id.toHexString())).toEqual(["content_creator"]);
    expect(forMember.get(other._id.toHexString())).toEqual([]);

    const forAdmin = await projectRolesIn(ids, admin);
    expect(forAdmin.get(project._id.toHexString())).toEqual(["project_admin"]);
    expect(forAdmin.get(other._id.toHexString())).toEqual(["viewer", "project_admin"]);
  });

  it("lists every project as one an administrator of the installation may act in", async () => {
    // Where the upload rail may send a file, and which projects the overview
    // covers: both lists, and both left out every project the administrator
    // had not been added to (D147).
    const other = await makeProject((await makeOwner()).userId, "Other");
    const member = await addProjectMember(project, ["content_creator"]);
    const admin = await administrator();

    const sorted = (ids: { toHexString(): string }[]) => ids.map((id) => id.toHexString()).sort();
    const everything = sorted([project._id, other._id]);

    expect(sorted(await listProjectIdsWithCapability(admin, "version.upload"))).toEqual(everything);
    expect(sorted(await listProjectIdsWithCapability(admin, "project.members.manage"))).toEqual(
      everything,
    );
    // A member, by what they were given, where they were given it.
    expect(sorted(await listProjectIdsWithCapability(member.userId, "version.upload"))).toEqual([
      project._id.toHexString(),
    ]);
    expect(await listProjectIdsWithCapability(member.userId, "project.members.manage")).toEqual([]);
  });

  it("never treats an administrator of the installation as only a client", async () => {
    // Search and activity strip internal work from a project where somebody
    // is only a client. An administrator added that way still runs the
    // project, as the project's own pages already said.
    const client = await addProjectMember(project, ["client_reviewer"]);
    const admin = await administrator();
    await addProjectMember(project, ["client_reviewer"], admin);

    expect(await listClientOnlyProjectIds(client.userId)).toEqual(
      new Set([project._id.toHexString()]),
    );
    expect(await listClientOnlyProjectIds(admin)).toEqual(new Set());
  });

  it("makes an administrator of the installation the project's admin, member or not", async () => {
    const outside = await administrator();
    expect(await projectRolesOf(project._id, outside)).toEqual({
      roles: ["project_admin"],
      isProjectAdmin: true,
    });

    // A member already, as something less: the admin role is added, not
    // swapped in, so what they hold here still counts.
    const inside = await administrator();
    await addProjectMember(project, ["viewer"], inside);
    expect(await projectRolesOf(project._id, inside)).toEqual({
      roles: ["viewer", "project_admin"],
      isProjectAdmin: true,
    });
  });
});
