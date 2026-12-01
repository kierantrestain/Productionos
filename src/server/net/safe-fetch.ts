/**
 * Outbound HTTP for destinations that customers control (sync sources, approved webhooks, SSO issuers,
 * REST integrations). Defends against SSRF:
 *  - https only (http only when ALLOW_INSECURE_OUTBOUND=true for local development);
 *  - the IP is validated at CONNECT time via a custom DNS lookup, so DNS rebinding can't swap in a
 *    private address after a check;
 *  - private, loopback, link-local, CGNAT, multicast, reserved and cloud-metadata ranges are refused;
 *  - redirects are followed manually (max 3) and every hop is re-validated; credentials never cross hosts;
 *  - timeouts and a response-size cap bound resource use.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

export class OutboundBlockedError extends Error {}

const V4_BLOCKS: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4], ["255.255.255.255", 32],
];
const v4ToInt = (ip: string) => ip.split(".").reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
function v4Blocked(ip: string) {
  const n = v4ToInt(ip);
  return V4_BLOCKS.some(([base, bits]) => { const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0; return (n & mask) === (v4ToInt(base) & mask); });
}
export function isBlockedAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return v4Blocked(ip);
  if (!net.isIPv6(ip)) return true;
  const x = ip.toLowerCase();
  if (x === "::" || x === "::1") return true;
  const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (mapped) return v4Blocked(mapped[1]);
  return /^(fc|fd)/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x) || x.startsWith("64:ff9b:") || x.startsWith("2001:db8") || x.startsWith("100:");
}

type Lookup = (hostname: string, options: object, cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void) => void;
/** DNS lookup that refuses blocked addresses — applied to the socket that is actually opened. */
const guardedLookup: Lookup = (hostname, options, cb) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err, "", 4);
    const list = (addresses as LookupAddress[]).filter((a) => !isBlockedAddress(a.address));
    if (!list.length) return cb(Object.assign(new OutboundBlockedError(`Refusing to connect to a private or reserved address for ${hostname}`), { code: "EBLOCKED" }), "", 4);
    if ((options as { all?: boolean }).all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
};

export type SafeResponse = { status: number; ok: boolean; headers: Record<string, string>; text: () => Promise<string>; json: () => Promise<unknown> };
export type SafeInit = { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; maxBytes?: number; maxRedirects?: number };

export function validateOutboundUrl(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new OutboundBlockedError("That isn't a valid URL."); }
  const insecureOk = process.env.ALLOW_INSECURE_OUTBOUND === "true";
  if (u.protocol !== "https:" && !(insecureOk && u.protocol === "http:")) throw new OutboundBlockedError("Only https:// URLs are allowed.");
  if (u.username || u.password) throw new OutboundBlockedError("URLs must not contain credentials.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && isBlockedAddress(host)) throw new OutboundBlockedError("Private or reserved addresses aren't allowed.");
  if (/^(localhost|metadata\.google\.internal)$/i.test(host) || host.endsWith(".localhost") || host.endsWith(".internal")) throw new OutboundBlockedError("Internal hostnames aren't allowed.");
  return u;
}

function once(u: URL, init: SafeInit): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request(u, { method: init.method ?? "GET", headers: init.headers, lookup: guardedLookup as never, timeout: init.timeoutMs ?? 15_000 }, (res) => {
      const chunks: Buffer[] = []; let size = 0; const cap = init.maxBytes ?? 10 * 1024 * 1024;
      res.on("data", (c: Buffer) => { size += c.length; if (size > cap) { req.destroy(new OutboundBlockedError(`Response larger than ${Math.round(cap / 1024 / 1024)} MB`)); return; } chunks.push(c); });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v ?? "")])), body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("The remote server took too long to respond.")));
    req.on("error", reject);
    if (init.body) req.write(init.body);
    req.end();
  });
}

export async function safeFetch(url: string, init: SafeInit = {}): Promise<SafeResponse> {
  let u = validateOutboundUrl(url);
  const origin = u.host;
  let headers = { ...(init.headers ?? {}) };
  for (let hop = 0; ; hop++) {
    const r = await once(u, { ...init, headers });
    if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
      if (hop >= (init.maxRedirects ?? 3)) throw new OutboundBlockedError("Too many redirects.");
      u = validateOutboundUrl(new URL(r.headers.location, u).toString());
      // Never forward credentials to a different host.
      if (u.host !== origin) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^(authorization|cookie|x-api-key|proxy-authorization)$/i.test(k)));
      if (r.status === 303) init = { ...init, method: "GET", body: undefined };
      continue;
    }
    const text = r.body.toString("utf8");
    return { status: r.status, ok: r.status >= 200 && r.status < 300, headers: r.headers, text: async () => text, json: async () => JSON.parse(text) };
  }
}

/** Adapter with the same shape as the injectable fetchers used across integrations. */
export const safeFetcher = async (url: string, init?: RequestInit): Promise<Response> => {
  const r = await safeFetch(url, { method: init?.method, headers: init?.headers as Record<string, string> | undefined, body: typeof init?.body === "string" ? init.body : init?.body ? String(init.body) : undefined });
  return new Response(await r.text(), { status: r.status, headers: r.headers });
};
