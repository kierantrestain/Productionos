/** SSRF guard: address classification, URL validation and connect-time refusal (no external network used). */
import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import { isBlockedAddress, safeFetch, validateOutboundUrl } from "@/server/net/safe-fetch";

afterEach(() => { delete process.env.ALLOW_INSECURE_OUTBOUND; });

describe("address classification", () => {
  it("blocks private, loopback, link-local, metadata, CGNAT and IPv6 internal ranges", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "224.0.0.1"])
      expect(isBlockedAddress(ip), ip).toBe(true);
  });
  it("allows public addresses", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"]) expect(isBlockedAddress(ip), ip).toBe(false);
  });
});

describe("URL validation", () => {
  it("requires https, refuses credentials and internal hostnames", () => {
    expect(() => validateOutboundUrl("http://example.com")).toThrow(/https/);
    expect(() => validateOutboundUrl("https://user:pw@example.com")).toThrow(/credentials/);
    expect(() => validateOutboundUrl("https://localhost/x")).toThrow(/Internal/);
    expect(() => validateOutboundUrl("https://metadata.google.internal/")).toThrow(/Internal/);
    expect(() => validateOutboundUrl("https://169.254.169.254/latest/meta-data")).toThrow(/Private/);
    expect(() => validateOutboundUrl("https://[::1]/")).toThrow(/Private/);
    expect(validateOutboundUrl("https://example.com/a").hostname).toBe("example.com");
  });
});

describe("connect-time enforcement", () => {
  it("refuses to connect to a loopback server even when plain http is allowed for development", async () => {
    const server = http.createServer((_req, res) => res.end("secret")).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as { port: number }).port;
    process.env.ALLOW_INSECURE_OUTBOUND = "true";
    await expect(safeFetch(`http://127.0.0.1:${port}/`)).rejects.toThrow(/Private|reserved/);
    server.close();
  });
});
