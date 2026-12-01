"use server";
import { requireContext } from "@/server/auth/request";
import { toResult } from "@/server/errors";
import { checkAuthorizeRequest, issueCode } from "@/server/mcp/oauth";

/** Consent granted: returns the client's redirect URL carrying the single-use code. */
export async function authorizeMcpClientAction(query: Record<string, string>, scopes: string[], maxRole: string, baseIds: string[]) {
  return toResult(async () => {
    const ctx = await requireContext();
    const { client } = await checkAuthorizeRequest(query);
    const code = await issueCode(ctx, { clientId: client.clientId, redirectUri: query.redirect_uri, codeChallenge: query.code_challenge, scopes, maxRole, baseIds });
    const u = new URL(query.redirect_uri);
    u.searchParams.set("code", code);
    if (query.state) u.searchParams.set("state", query.state);
    return u.toString();
  });
}
