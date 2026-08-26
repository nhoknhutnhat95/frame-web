import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

/**
 * Sends a signed-out visitor to sign in, remembering where they were going.
 *
 * This is routing, not authorization. It only checks that a session cookie is
 * present — it does not validate it, and it must never be the thing that keeps
 * anybody out. Every page and route handler still resolves the session and
 * re-checks permissions on the server; a forged cookie gets past this and is
 * refused there.
 *
 * What it buys is the return path. A page guard can send somebody to sign-in
 * with `?next=`, but the app layout renders alongside the page and redirects
 * first, and it only knows the section, not the deep link inside
 * it. Here the whole URL is still in hand, so following a notification link while signed out
 * lands on the thing the notification was about rather than on the home page.
 */
export function middleware(request: NextRequest) {
  if (getSessionCookie(request, { cookiePrefix: "frame-review" })) {
    return NextResponse.next();
  }

  const signIn = new URL("/sign-in", request.url);
  signIn.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(signIn);
}

export const config = {
  // Only the signed-in surfaces. Public review links, the invitation page and
  // the auth pages themselves have to stay reachable while signed out.
  matcher: ["/projects/:path*", "/dashboard", "/videos/:path*"],
};
