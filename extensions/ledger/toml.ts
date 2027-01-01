import { isValidClassicAddress } from "xrp-dev/address";
import { type LookupHost, safeFetch } from "../nft/resolve.ts";
import { cleanText, hexToText } from "../text.ts";

// An account can put any Domain in its settings, and fakes copy real ones. Only the way back proves anything: the
// xrp-ledger.toml that domain serves must name the address (https://xrpl.org/docs/references/xrp-ledger-toml).

const MAX_BYTES = 512_000;
const MAX_LINE = 2_000;

/** The host of an account's Domain field (hex), which often comes with a scheme or a path; undefined when it names no host. */
export function domainOf(hex: string): string | undefined {
  const text = hexToText(hex)?.trim();
  if (!text) return undefined;
  try {
    const { hostname, username, password } = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    // "ripple.com@evil.example" is evil.example with a user name that reads like someone else.
    return hostname.includes(".") && !username && !password ? hostname : undefined;
  } catch {
    return undefined;
  }
}

export interface IssuerToml {
  /** Where it was read, after redirects. */
  url: string;
  accounts: { address: string; name: string | undefined }[];
  tokens: { currency: string; issuer: string; name: string | undefined; description: string | undefined }[];
}

type Table = Record<string, string>;

/**
 * The arrays of tables of a TOML file with their quoted strings: all that xrp-ledger.toml's lists use. Anything else
 * (numbers, dates, multi-line values, nested tables) is skipped rather than guessed.
 */
export function tomlTables(text: string): Map<string, Table[]> {
  const tables = new Map<string, Table[]>();
  let table: Table | undefined;
  for (const raw of text.split("\n")) {
    // Any account's Domain can point here, and no timeout interrupts a regex: each line is short, trimmed, and matched
    // by patterns whose neighbouring parts cannot match the same character.
    if (raw.length > MAX_LINE) continue;
    const line = raw.trim();
    if (line.startsWith("[")) {
      const name = /^\[\[\s*([A-Za-z0-9_-]+)\s*\]\]\s*(?:#.*)?$/.exec(line)?.[1]?.toUpperCase();
      table = name ? {} : undefined;
      if (name && table) {
        const list = tables.get(name);
        if (list) list.push(table);
        else tables.set(name, [table]);
      }
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
    if (pair && table) table[pair[1]!.toLowerCase()] = pair[3] ?? pair[2]!.replace(/\\(["\\])/g, "$1");
  }
  return tables;
}

/** What `domain` says about the ledger; throws when it serves no such file. */
export async function readIssuerToml({ domain, signal, lookupHost }: { domain: string; signal?: AbortSignal; lookupHost?: LookupHost }): Promise<IssuerToml> {
  const { url, bytes } = await safeFetch({
    url: `https://${domain}/.well-known/xrp-ledger.toml`,
    // Servers send any type for it; a page means there is no such file.
    accept: (mime) => mime !== "text/html",
    maxBytes: MAX_BYTES,
    signal,
    lookupHost,
  });
  // A redirect may leave https, and then anyone on the way can write the file (the toml's spec says not to trust it).
  if (!url.startsWith("https://")) throw new Error("the domain serves its xrp-ledger.toml over plain HTTP, which proves nothing");
  const tables = tomlTables(new TextDecoder().decode(bytes));
  // An address or code reaches the model as written, so only real addresses and cleaned codes are kept.
  const accounts = [...(tables.get("ACCOUNTS") ?? []), ...(tables.get("ISSUERS") ?? [])];
  return {
    // The host chose where it redirects to, so its path is a stranger's text too.
    url: cleanText(url, 200)!,
    accounts: accounts.flatMap(({ address, name, desc }) => (address && isValidClassicAddress(address) ? [{ address, name: cleanText(name ?? desc, 100) }] : [])),
    tokens: [...(tables.get("TOKENS") ?? []), ...(tables.get("CURRENCIES") ?? [])].flatMap(({ currency, code, issuer, name, desc }) => {
      const written = cleanText(currency ?? code, 40);
      return written && issuer && isValidClassicAddress(issuer) ? [{ currency: written, issuer, name: cleanText(name, 100), description: cleanText(desc, 300) }] : [];
    }),
  };
}

/** Whether the toml names the address anywhere: the proof that whoever runs the domain claims the account too. */
export const claims = ({ toml, address }: { toml: IssuerToml; address: string }): boolean =>
  toml.accounts.some((account) => account.address === address) || toml.tokens.some((token) => token.issuer === address);
