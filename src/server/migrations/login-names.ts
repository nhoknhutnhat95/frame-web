import "server-only";
import type { Db, ObjectId } from "mongodb";
import {
  COLLECTION_NAMES,
  PHASE2_COLLECTION_NAMES,
  type AuthUserDocument,
} from "@/server/db/collections";
import { LOGIN_NAME_MAX, LOGIN_NAME_MIN, isLoginName } from "@/schemas/auth";

/**
 * Gives every account made before login names one, and makes its invitations
 * out to it.
 *
 * An account used to be known by the address it signed up with. It is known by
 * a login name now, and an account without one cannot be invited, is listed
 * with nothing under its name, and can only sign in the old way. So each gets
 * the part of its address before the `@`, which is what most people would have
 * picked and what the administrator can guess without being told. Where two
 * accounts would land on the same name the older keeps it and the newer gets a
 * number, because the older is the one more people already know by it.
 *
 * The address itself is left where it is. Sign-in still accepts it, so the
 * person who has it saved in their browser is not locked out by this.
 *
 * Invitations were made out to an address too. One whose address belongs to an
 * account is made out to that account's new name, so it is still waiting for
 * the same person. One whose address belongs to nobody cannot be: the name its
 * invitee will pick is not knowable, and guessing would hand it to whoever
 * signs up under the guess. It keeps the address as written — which no account
 * can ever have as a name, so it can never be redeemed by the wrong one — and
 * if it was still open it is revoked, so the link says to ask for a new
 * invitation rather than naming an account nobody can sign in to.
 *
 * Idempotent by construction: it looks only at accounts with no login name and
 * invitations still carrying the old field, and leaves neither behind.
 *
 * Runs before the unique index on the name is built, and reports what it named
 * so whoever is deploying can tell people.
 */

export interface LoginNamesReport {
  /** Accounts named by this run, oldest first. */
  named: Array<{ id: string; name: string; address: string | null; username: string }>;
  invitations: {
    /** Made out to the account its address belonged to. */
    matched: number;
    /** Open, addressed to nobody's account, and revoked. */
    revoked: number;
    /** Already closed and addressed to nobody's account: left as written. */
    kept: number;
  };
}

/** A login name out of whatever an account was known by. */
export function loginNameFrom(source: string): string {
  return (
    source
      .split("@")[0]
      .toLowerCase()
      // Diacritics off rather than letters dropped: "nguyễn" is "nguyen", not "nguyn".
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      // A space or a plus-tag separates two words; a dot keeps them apart.
      .replace(/[\s+]+/g, ".")
      .replace(/[^a-z0-9._-]/g, "")
      .slice(0, LOGIN_NAME_MAX)
  );
}

/** `base`, or `base` with the first number that makes it nobody else's. */
function firstFree(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = String(n);
    const candidate = base.slice(0, LOGIN_NAME_MAX - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

interface LegacyInvitation {
  _id: ObjectId;
  emailNormalized: string;
  username?: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  declinedAt?: Date | null;
}

export async function giveAccountsLoginNames(db: Db): Promise<LoginNamesReport> {
  const users = db.collection<AuthUserDocument>(COLLECTION_NAMES.authUsers);
  const report: LoginNamesReport = {
    named: [],
    invitations: { matched: 0, revoked: 0, kept: 0 },
  };

  const taken = new Set(
    (
      await users
        .find({ username: { $type: "string", $ne: "" } }, { projection: { username: 1 } })
        .toArray()
    ).map((user) => user.username as string),
  );

  const NO_NAME = { $or: [{ username: { $exists: false } }, { username: null }, { username: "" }] };
  const unnamed = await users
    .find(NO_NAME as never)
    .sort({ createdAt: 1, _id: 1 })
    .toArray();

  for (const user of unnamed) {
    const fromAddress = user.email ? loginNameFrom(user.email) : "";
    const fromName = user.name ? loginNameFrom(user.name) : "";
    const base = [fromAddress, fromName, "user"].find(
      (candidate) => candidate.length >= LOGIN_NAME_MIN && isLoginName(candidate),
    ) as string;
    const username = firstFree(base, taken);

    // Only if it still has none: a sign-up landing between the read and this
    // write has its own name, and must keep it.
    const result = await users.updateOne({ _id: user._id, ...NO_NAME } as never, {
      $set: { username, displayUsername: username },
    });
    if (result.modifiedCount !== 1) continue;

    taken.add(username);
    report.named.push({
      id: user.id ?? String(user._id),
      name: user.name ?? "",
      address: user.email ?? null,
      username,
    });
  }

  const invitations = db.collection<LegacyInvitation>(PHASE2_COLLECTION_NAMES.projectInvitations);
  const addressed = await invitations.find({ emailNormalized: { $type: "string" } }).toArray();
  const now = new Date();

  for (const invitation of addressed) {
    const owner = await users.findOne(
      { email: invitation.emailNormalized },
      { projection: { username: 1 } },
    );

    if (owner?.username) {
      await invitations.updateOne(
        { _id: invitation._id },
        { $set: { username: owner.username }, $unset: { emailNormalized: "" } },
      );
      report.invitations.matched += 1;
      continue;
    }

    const open =
      !invitation.acceptedAt &&
      !invitation.revokedAt &&
      !invitation.declinedAt &&
      invitation.expiresAt.getTime() > now.getTime();

    await invitations.updateOne(
      { _id: invitation._id },
      {
        $set: { username: invitation.emailNormalized, ...(open ? { revokedAt: now } : {}) },
        $unset: { emailNormalized: "" },
      },
    );
    if (open) report.invitations.revoked += 1;
    else report.invitations.kept += 1;
  }

  return report;
}
