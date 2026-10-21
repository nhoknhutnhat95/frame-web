import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearTestDatabase, ensureTestDatabase, makeOwner, makeProject } from "@/test/helpers/db";
import { addProjectMember, nameUser } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import { authUsersCollection, type ProjectDocument } from "@/server/db/collections";
import { projectRolesOf } from "@/server/permissions/permission-service";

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
