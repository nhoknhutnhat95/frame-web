import { z } from "zod";
import { vi } from "zod/locales";

/**
 * Zod, told which language to refuse things in.
 *
 * A schema carries two kinds of message: the ones written here, and the ones
 * Zod produces when nothing was written — "Too big: expected string to have
 * <=80 characters", "Invalid email address". The second kind was English, and
 * it is not hypothetical: the sign-in form renders `issue.message` straight
 * under the field, so a typed address or an over-long name answered in English
 * on the first screen of the app.
 *
 * The locale is read when an issue is created rather than when a schema is
 * built, so this only has to run before the first parse. Re-exporting `z` is
 * what makes that certain: a schema file cannot obtain the validator without
 * passing through here, and `interface-is-vietnamese.test.ts` holds the rest
 * of the codebase to the same route.
 *
 * `src/lib/env.ts` is the deliberate exception. It refuses to start the
 * process when the configuration is wrong, which only whoever is deploying
 * ever reads, and it speaks to them in the language the rest of the code is
 * written in.
 */
z.config(vi());

export { z };
