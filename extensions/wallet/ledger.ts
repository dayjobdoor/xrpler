import { arr, compile, int, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import type { ClassicAddress } from "xrp-dev/address";
import { ClientError, createRpcClient, NETWORK_PRESETS, type RpcClient } from "xrp-dev/client";
import type { Definitions } from "xrp-dev/codec";
import { XAHAU_DEFINITIONS } from "xrp-dev/xahau";
import { decimalShift } from "../decimal.ts";
import { processEnv } from "../runtime.ts";
import { cleanText, failureText } from "../text.ts";

export const NETWORKS = ["xrpl:testnet", "xrpl:devnet", "xrpl:mainnet", "xahau:testnet", "xahau:mainnet"] as const;
/** The networks the wallet reads and signs on. */
export type Network = (typeof NETWORKS)[number];

/** Where assets have value: the networks the tax records read, and whose default UNL is published. */
export const MAIN_NETWORKS = ["xrpl:mainnet", "xahau:mainnet"] as const satisfies readonly Network[];
export type MainNetwork = (typeof MAIN_NETWORKS)[number];

/** `testnet`, `devnet`, `mainnet` are the XRPL's; Xahau is named in full (`xahau:testnet`, `xahau:mainnet`). */
export function findNetwork(value: string): Network | undefined {
  const key = value.trim();
  const full = key.includes(":") ? key : `xrpl:${key}`;
  return (NETWORKS as readonly string[]).includes(full) ? (full as Network) : undefined;
}

/** XRPL_NETWORK's value, xrpl:testnet when unset. */
export function parseNetwork(value: string | undefined): Network {
  const network = findNetwork(value ?? "xrpl:testnet");
  if (!network) throw new Error(`XRPL_NETWORK=${value}: use one of ${NETWORKS.join(", ")}`);
  return network;
}

/** An error the node itself answered (not a transport failure) with one of these codes (rippled's `error`, such as `actNotFound`). */
export const isNodeError = (error: unknown, ...codes: string[]): boolean =>
  error instanceof ClientError && error.code !== undefined && codes.includes(error.code);

export const isMainnet = (network: Network): boolean => network.endsWith(":mainnet");

/** The native asset: amounts in drops are XAH on Xahau, XRP on the XRPL. */
export type Native = "XRP" | "XAH";
export const isXahau = (network: Network): boolean => network.startsWith("xahau:");
export const nativeOf = (network: Network): Native => (isXahau(network) ? "XAH" : "XRP");

/** Codec tables for signing and decoding: Xahau has its own (hooks, Import, URIToken); undefined is the XRPL's. */
export const definitionsOf = (network: Network): Definitions | undefined => (isXahau(network) ? XAHAU_DEFINITIONS : undefined);

/** xrpl.org's explorers route /accounts/<r…> and /transactions/<hash>; Xahau's (its app.js router) /<r…> and /tx/<hash>. */
export function explorerUrl({ network, kind, id }: { network: Network; kind: "account" | "tx"; id: string }): string {
  const base = NETWORK_PRESETS[network].explorer;
  if (isXahau(network)) return kind === "account" ? `${base}/${id}` : `${base}/tx/${id}`;
  return `${base}/${kind === "account" ? "accounts" : "transactions"}/${id}`;
}

/**
 * One network's connection and what was last read from it. Switching networks makes a new one, so a read still in
 * flight for the old network lands in the old object and never shows under the new network.
 */
export interface Ledger {
  readonly network: Network;
  readonly client: RpcClient;
  account: Account;
  /** Which read `account` came from: an older read answering later must not replace it. */
  accountRead: number;
}

/**
 * The JSON-RPC node to read a network from: its public default, or for the XRPL mainnet `XRPL_MAINNET_RPC`. The default
 * (xrplcluster.com) answers 418 to Cloudflare Workers, so an app that runs there has to name another one.
 */
export function rpcOf(network: Network, env = processEnv()): string {
  const own = network === "xrpl:mainnet" ? env.XRPL_MAINNET_RPC?.trim() : undefined;
  if (!own) return NETWORK_PRESETS[network].rpc;
  // The value is not repeated: it may hold a key.
  if (!URL.canParse(own) || new URL(own).protocol !== "https:") throw new Error("XRPL_MAINNET_RPC must be an https URL");
  return own;
}

/** Waits before each new try, longer together than a ledger takes to close (about 4 s). */
const LAG_WAITS_MS = [1000, 2000, 3000];
/** Further behind the node's validated ledger than servers of one address lag: the node lacks this history for good. */
const LAG_LEDGERS = 20;

const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * A client of one node. A public address is many servers: the one that answers a read pinned to a ledger may not have
 * that ledger yet, though another just named it, so "ledger not found" for a recent numbered ledger is asked again.
 */
export function nodeClient({ url, fetch, timeoutMs, wait = pause }: { url: string; fetch?: typeof globalThis.fetch; timeoutMs?: number; wait?: typeof pause }): RpcClient {
  const client = createRpcClient({ url, fetch, timeoutMs });
  return {
    request: async (method: string, params?: object, options?: { signal?: AbortSignal }) => {
      const index = (params as { ledger_index?: unknown } | undefined)?.ledger_index;
      for (const ms of typeof index === "number" ? LAG_WAITS_MS : []) {
        try {
          return await client.request(method, params, options);
        } catch (error) {
          if (!isNodeError(error, "lgrNotFound")) throw error;
          if (ms === LAG_WAITS_MS[0]) {
            // When the node does not say, the ledger may be recent: keep asking.
            const newest = await client.request("ledger", { ledger_index: "validated" }, options).catch(() => undefined);
            if (Number((newest as { ledger_index?: unknown } | undefined)?.ledger_index) - (index as number) > LAG_LEDGERS) throw error;
          }
          await wait(ms, options?.signal);
          options?.signal?.throwIfAborted();
        }
      }
      return client.request(method, params, options);
    },
  };
}

/**
 * The pages of a paged answer, one after another until the node names no marker. `read` gets the marker to send as a
 * params fragment. Stop early with `break`. Throws when a marker does not advance, which would loop forever.
 */
export async function* followMarkers<P extends { marker?: unknown }>(read: (marker: { marker?: unknown }) => Promise<P>): AsyncGenerator<P, void, undefined> {
  let marker: unknown;
  do {
    const page = await read(marker === undefined ? {} : { marker });
    yield page;
    const next = page.marker ?? undefined;
    if (next !== undefined && JSON.stringify(next) === JSON.stringify(marker)) throw new Error("the node sent the same page marker twice");
    marker = next;
  } while (marker !== undefined);
}

/** A client of the network's node. */
export const clientFor = (network: Network): RpcClient => nodeClient({ url: rpcOf(network) });

export function openLedger(network: Network): Ledger {
  return { network, client: clientFor(network), account: { status: "unread" }, accountRead: 0 };
}

/** An issued-currency balance on a trust line (RLUSD, ...). `currency` is as on the ledger: 3 letters or 40 hex. */
export interface Token {
  currency: string;
  issuer: string;
  balance: string;
}

/** `tokens` is null when the node would not list them; `partial` when there were more than xrpler reads. */
export type ReadAccount = { status: "funded"; balance: bigint; tokens: Token[] | null; partial: boolean } | { status: "unfunded" } | { status: "unknown"; error: string };
export type Account = { status: "unread" } | ReadAccount;

const AccountInfo = compile(obj({ account_data: obj({ Balance: str({ pattern: "^\\d+$" }) }, { open: true }) }, { open: true }));
const AccountLines = compile(
  obj({ lines: arr(obj({ account: str(), currency: str(), balance: str() }, { open: true })), marker: opt(unknown()), ledger_index: opt(int()) }, { open: true }),
);
/** 400 is the most rippled sends a page; 10 pages are far more trust lines than a wallet shows. */
const LINES_PAGE = 400;
const LINES_PAGES = 10;
const LedgerCurrent = compile(obj({ ledger_current_index: int({ minimum: 1 }) }, { open: true }));

/** The account in the last validated ledger. A node's answer is checked before it is believed. */
export async function readAccount({ client, address }: { client: RpcClient; address: ClassicAddress }): Promise<ReadAccount> {
  try {
    const [info, lines] = await Promise.all([
      client.request("account_info", { account: address, ledger_index: "validated" }),
      // Trust lines are extra: an answer the node will not give shows the account without them.
      readLines({ client, address }).catch(() => ({ tokens: null, partial: false })),
    ]);
    const answer = AccountInfo.validate(info);
    if (!answer.ok) return { status: "unknown", error: "unexpected answer" };
    return { status: "funded", balance: BigInt(answer.value.account_data.Balance), ...lines };
  } catch (error) {
    if (isNodeError(error, "actNotFound")) {
      return { status: "unfunded" };
    }
    // A node's error_message reaches the card and the model as it came.
    return { status: "unknown", error: failureText(error) };
  }
}

async function readLines({ client, address }: { client: RpcClient; address: ClassicAddress }): Promise<{ tokens: Token[] | null; partial: boolean }> {
  const tokens: Token[] = [];
  // One ledger for every page: "validated" could move between them.
  let ledgerIndex: number | "validated" = "validated";
  let pages = 0;
  const read = async (marker: { marker?: unknown }) => {
    const answer = AccountLines.validate(await client.request("account_lines", { account: address, ledger_index: ledgerIndex, limit: LINES_PAGE, ...marker }));
    if (!answer.ok) throw new Error("unexpected account_lines answer");
    return answer.value;
  };
  for await (const page of followMarkers(read)) {
    // decimalShift writes rippled's exponent form (5876710967024854e-4) out and throws on what is not a number.
    tokens.push(...page.lines.map((line) => ({ currency: cleanText(line.currency, 40) ?? "?", issuer: line.account, balance: decimalShift(line.balance, 0) })));
    if (++pages === LINES_PAGES) return { tokens, partial: page.marker !== undefined };
    ledgerIndex = page.ledger_index ?? ledgerIndex;
  }
  return { tokens, partial: false };
}

/** The open ledger's index, the next one a transaction can enter: deadlines are set and checked against it. Undefined if the node will not say. */
export async function currentLedger(client: RpcClient): Promise<number | undefined> {
  const answer = LedgerCurrent.validate(await client.request("ledger_current", {}).catch(() => undefined));
  return answer.ok ? answer.value.ledger_current_index : undefined;
}
