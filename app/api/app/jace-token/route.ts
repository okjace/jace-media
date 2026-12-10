import { NextResponse, type NextRequest } from "next/server";
import { readJson } from "@/lib/auth";
import { JaceBanned, JaceUnauthorized, getUserInfo } from "@/lib/jace";
import { syncProfile } from "@/lib/profiles";
import { APP_SESSION_HEADER, parseAccounts, seal, withAccount } from "@/lib/session";

/**
 * Automatic sign-in for Jace Media inside Jace for iPhone: the Jace app sends the Jace
 * account it's signed in with ({ token }), Jace confirms it, and the answer is a Jace Media
 * session ({ session }) with that account in use (other accounts already on the phone stay).
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const { token } = await readJson(req);
  if (typeof token !== "string" || token.length < 10 || token.length > 4096) {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  try {
    const info = await getUserInfo(token);
    if (info.banned) throw new JaceBanned();
    await syncProfile(info);
    const accounts = parseAccounts(req.headers.get(APP_SESSION_HEADER) ?? undefined);
    const next = withAccount(accounts, { sub: info.sub, token, iat: Date.now() });
    return NextResponse.json({ session: seal(next) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof JaceUnauthorized) return NextResponse.json({ error: "Jace didn't accept that sign-in." }, { status: 401 });
    if (err instanceof JaceBanned) return NextResponse.json({ error: "This Jace account is banned." }, { status: 403 });
    return NextResponse.json({ error: "Jace is unavailable. Try again." }, { status: 503 });
  }
}
