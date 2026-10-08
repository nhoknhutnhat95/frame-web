import "server-only";
import { randomUUID } from "node:crypto";

/**
 * The address an account is given because Better Auth will not make one
 * without.
 *
 * An account here is known by its login name. Better Auth's user still has a
 * required, unique `email`, and its sign-up checks the shape of one, so every
 * new account gets an address that is nobody's: random, so that it never
 * collides and says nothing about the account, and under `.invalid`, which is
 * reserved for names that must never resolve. Nothing reads it back, nothing is
 * sent to it, and no screen shows it.
 *
 * Accounts made before login names keep the address they were made with. That
 * one is still accepted at sign-in, so nobody is locked out by having learnt
 * the old thing to type.
 */
export function placeholderAddress(): string {
  return `${randomUUID()}@login.invalid`;
}
