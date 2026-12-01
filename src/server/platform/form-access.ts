import "server-only";
/** Builds a form AccessInput from the current request: session, password-proof cookie and signed link. */
import { cookies } from "next/headers";
import { getContext } from "../auth/request";
import type { AccessInput } from "./forms";

export const passwordCookie = (token: string) => `bof_pw_${token.slice(0, 16)}`;
export async function requestAccess(token: string, link?: string | null): Promise<AccessInput> {
  const jar = await cookies();
  return { session: await getContext(), passwordProof: jar.get(passwordCookie(token))?.value ?? null, link: link ?? null };
}
