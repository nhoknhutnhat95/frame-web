"use client";

import { createAuthClient } from "better-auth/react";
import { usernameClient } from "better-auth/client/plugins";

/** Browser-side auth client. Talks to /api/auth on the same origin. */
export const authClient = createAuthClient({ plugins: [usernameClient()] });

export const { signIn, signUp, signOut, useSession } = authClient;
