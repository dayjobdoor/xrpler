import type { ToolNamespace } from "@earendil-works/pi-coding-agent";
import type { Schema } from "@earendil-works/pi-schema";

/** pi types `outputSchema` as TypeBox's TSchema but checks it as JSON Schema, which pi-schema's builders produce. */
export const outputSchema = (schema: Schema): never => schema as never;

/** A value one of our own output schemas describes, as pi's JSON type, which cannot follow `unknown` and generic members. */
export const structuredContent = (value: unknown): never => value as never;

/**
 * xrpler's tools as one group: codemode lists them together and scripts can find them with `api("xrpler")`, and tool
 * search ranks them by this description.
 */
export const XRPLER: ToolNamespace = {
  name: "xrpler",
  aliases: ["xrpl", "xahau"],
  description:
    "XRP Ledger and Xahau: this session's wallet, any account, tokens and their issuers, XRP supply, prices, news, derivatives, the ecosystem, the DEX, AMMs, vaults and loans, transaction dry runs, NFTs and DIDs, amendments and validators, XLS standards, transaction lookup, network definitions and source permalinks, and yen records for Japanese tax.",
  instructions:
    "Read the xrpler skill before XRPL or Xahau work. Never ask for, read or print a seed. Transactions are signed only by xrpl_sign_and_submit and xrpl_multisign, after the user approves them in pi.",
};
