import { lookup } from "node:dns/promises";
import { processEnv } from "../runtime.ts";
import { dohLookup, type LookupHost } from "./resolve.ts";

const systemLookup: LookupHost = async (host) => (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);
const PROXIES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"];

/**
 * For hosts that run on Node or Bun (pi, the stdio MCP server): their fetch asks this machine's resolver, which sees what
 * DNS over HTTPS cannot (/etc/hosts, a VPN's internal names), so a stranger's URL is checked with it too. Behind a proxy
 * the proxy resolves the name, and this machine may know no public ones: only then, and only for a name it does not
 * know, DNS over HTTPS answers. Never imported by a reader, which must also run on workerd.
 */
export async function resolveHost(host: string, { system = systemLookup, doh = dohLookup, env = processEnv() }: { system?: LookupHost; doh?: LookupHost; env?: Record<string, string | undefined> } = {}): Promise<string[]> {
  try {
    return await system(host);
  } catch (error) {
    const unknown = ["ENOTFOUND", "EAI_AGAIN"].includes(String((error as { code?: unknown }).code));
    if (!unknown || !PROXIES.some((name) => env[name])) throw error;
    return doh(host);
  }
}

export const nodeLookup: LookupHost = (host) => resolveHost(host);
