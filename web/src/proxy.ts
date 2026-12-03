import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { demoAccountFor, demoDecision } from "@/lib/demo-account";

/**
 * The one gate in front of every request, for demo accounts only
 * (src/lib/demo-account.ts). Everyone else passes straight through: a request
 * with no session, or a session that is not a demo account, is untouched.
 *
 * A demo account gets its short allowlist of pages and API calls; any other
 * page sends it to its home, any other API call is a 403, and past its expiry
 * the session cookie is cleared and it lands on the login page.
 *
 * If the session cannot be read at all, the request passes: the server's own
 * gates still apply, and a demo account is a LEARNER, which holds no more than
 * any account anyone can register.
 */

const SESSION_COOKIES = [
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
];

export async function proxy(req: NextRequest) {
  let email: string | null = null;
  try {
    const token = await getToken({ req });
    email = typeof token?.email === "string" ? token.email : null;
  } catch {
    return NextResponse.next();
  }
  const account = demoAccountFor(email);
  if (!account) return NextResponse.next();

  const { pathname } = req.nextUrl;
  const decision = demoDecision(account, req.method, pathname);
  switch (decision.kind) {
    case "allow":
      return NextResponse.next();
    case "deny":
      return NextResponse.json(
        { error: "The demo account can't do this." },
        { status: decision.status },
      );
    case "redirect":
      return NextResponse.redirect(new URL(decision.to, req.url));
    case "expired": {
      const res = decision.api
        ? NextResponse.json(
            { error: "This demo account has expired." },
            { status: 401 },
          )
        : NextResponse.redirect(new URL("/login", req.url));
      for (const name of SESSION_COOKIES) res.cookies.delete(name);
      return res;
    }
  }
}

export const config = {
  // Every page and API route; never the build's static files or images.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|icon.svg).*)"],
};
