// The runtime-neutral readers in a Worker. `tsc -p test/workerd` (part of `bun run check`) type-checks everything
// imported here against Workers types without Node or Bun, so a Node or Bun API reaching these modules fails the
// check; nothing is bundled. `bun run test:workerd` bundles it and runs it live on workerd.
import { parseClassicAddress } from "xrp-dev/address";
import { parseAsset } from "../../extensions/defi/asset.ts";
import { readAmm } from "../../extensions/defi/amm.ts";
import { readBook } from "../../extensions/defi/book.ts";
import { readLending } from "../../extensions/defi/lending.ts";
import { readPositions } from "../../extensions/defi/positions.ts";
import { simulate } from "../../extensions/defi/simulate.ts";
import { lookupTx, readDefinitions, runningRelease } from "../../extensions/evidence/node.ts";
import { readMacro } from "../../extensions/evidence/source.ts";
import { findXls, xlsRepo } from "../../extensions/evidence/xls.ts";
import { readAccountView } from "../../extensions/ledger/account.ts";
import { readSupply } from "../../extensions/ledger/supply.ts";
import { readToken } from "../../extensions/ledger/token.ts";
import { readDerivatives } from "../../extensions/market/derivatives.ts";
import { readEcosystem } from "../../extensions/market/ecosystem.ts";
import { fetchNews } from "../../extensions/market/news.ts";
import { fetchQuotes } from "../../extensions/market/price.ts";
import { readPrices } from "../../extensions/market/report.ts";
import { compareVenues } from "../../extensions/market/venues.ts";
import { readNetworkReport } from "../../extensions/network/amendments.ts";
import { loadDid, loadNft } from "../../extensions/nft/load.ts";
import { readHistory } from "../../extensions/tax/history.ts";
import { readQuote } from "../../extensions/tax/prices.ts";
import mcp from "../../mcp/worker.ts";
// Typed here so that they stay free of Node and Bun; pure, so there is nothing to call.
import "../../extensions/tax/engine.ts";
import "../../extensions/tax/export.ts";
import "../../extensions/tax/import.ts";
import "../../extensions/tax/questions.ts";
import "../../extensions/tax/suggest.ts";

// Humy of the Ouroboros #3351, an XLS-20 NFT on XRPL mainnet with ipfs:// metadata (also read in test/nft.test.ts).
const HUMY = "001813882AB8D1C4955C6D22C663D962592946373D5D040C76FE235D066EB7C2";

const network = "xrpl:mainnet";
const [XRP, RLUSD] = [parseAsset({ text: "XRP", network }), parseAsset({ text: "RLUSD", network })];

/** The status, when it is the one that means something was read. */
function found(status: string, wanted: string): string {
  if (status !== wanted) throw new Error(`${status}, not ${wanted}`);
  return status;
}

/** The list, when it holds something and nothing failed beside it. */
function read<T>(items: T[], failed: unknown[] = []): T[] {
  if (failed.length) throw new Error(`failed: ${JSON.stringify(failed)}`);
  if (!items.length) throw new Error("nothing read");
  return items;
}

const checks: Record<string, () => Promise<unknown>> = {
  book: async () => (await readBook({ network, base: XRP, quote: RLUSD })).mid,
  amm: async () => found((await readAmm({ network, asset: XRP, asset2: RLUSD })).status, "pool"),
  lending: async () => {
    const { amendments } = await readLending({ network: "xrpl:devnet" });
    return read(amendments, amendments.filter(({ enabled }) => enabled === null));
  },
  taxHistory: async () => {
    const history = await readHistory({ network: "xahau:mainnet", account: "rkaitorikdDbpW6eNrxET4T4cGVz1kFk6" });
    if (!history.complete) throw new Error("incomplete: the node did not have every ledger");
    return read(history.entries).length;
  },
  taxQuote: async () => (await readQuote({ asset: "XRP", time: "2026-06-10T03:00:00Z", priceSource: "bitbank", cache: new Map() }))?.yen,
  // It throws on a failed read, and an account without offers is an answer: only the ledger it read shows that it did.
  positions: async () => (await readPositions({ network, account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J" })).ledgerIndex,
  account: async () => (await readAccountView({ network: "xahau:mainnet", address: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh" })).hooks?.length,
  token: async () => {
    const report = await readToken({ text: "RLUSD", network });
    if (report.kind !== "issued" || report.failed.length) throw new Error(JSON.stringify(report));
    return found(report.issuer.identity, "confirmed");
  },
  supply: async () => {
    const { escrow, failed } = await readSupply({ network });
    if (!escrow?.allWalletsRead) throw new Error(JSON.stringify([...failed, ...(escrow?.wallets ?? []).flatMap(({ name, error }) => (error ? [`${name}: ${error}`] : []))]));
    return escrow.wallets.length;
  },
  derivatives: async () => {
    const { perps, failed } = await readDerivatives();
    return read(perps, failed).length;
  },
  ecosystem: async () => {
    const { chains, failed } = await readEcosystem();
    return read(chains ?? [], failed);
  },
  simulate: async () => (await simulate({ network, tx: { TransactionType: "AccountSet", Account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J" } })).result,
  price: async () => (await fetchQuotes({ assets: ["XRP"], fiats: ["usd"] })).quotes,
  prices: async () => {
    const { quotes, amm } = await readPrices({ assets: ["XRP"], fiats: ["usd"], amm: true });
    return [found(quotes.status, "fulfilled"), found(amm.status, "fulfilled")];
  },
  markets: async () => (await compareVenues({ fiats: ["usd", "jpy", "eur"] })).markets.map(({ fiat, venues, failed }) => ({ fiat, venues: read(venues, failed).length })),
  media: async () => {
    const { headlines, failed } = await fetchNews({ source: "media", lang: "en", limit: 1 });
    return read(headlines, failed)[0]!.title;
  },
  official: async () => {
    const { headlines, failed } = await fetchNews({ source: "official", limit: 3 });
    // GitHub's hourly limit for this IP says nothing about the reader.
    return read(headlines, failed.filter((reason) => !reason.includes("GitHub's keyless limit")))[0]!.title;
  },
  report: async () => {
    const report = await readNetworkReport({ network: "xrpl:mainnet" });
    return { ledger: report.ledger.ledgerIndex, unl: read(report.unl.validators, report.unl.lists.filter(({ ok }) => !ok)).length, votes: found(report.votes.status, "read") };
  },
  tx: async () => {
    const { notFound, errors } = await lookupTx({ hash: "0".repeat(64), networks: ["xrpl:testnet"] });
    return read(notFound, errors);
  },
  definitions: async () => (await readDefinitions({ network: "xrpl:mainnet" })).buildVersion,
  release: async () => (await runningRelease({ platform: "xrpl" })).ref,
  macro: async () => (await readMacro({ platform: "xrpl", ref: "develop" })).entries.length,
  xls: async () => findXls({ repo: await xlsRepo(), id: "XLS-20" })?.title,
  nft: async () => {
    const { item } = await loadNft({ network: "xrpl:mainnet", id: HUMY });
    if (item.metadata.status !== "read") throw new Error(JSON.stringify(item.metadata));
    return item.metadata.metadata.name;
  },
  did: async () => {
    const view = await loadDid({ network: "xrpl:mainnet", account: parseClassicAddress("r3E25CzRmwMRNmT15mD3s8tLP9fZHbmN7B") });
    return view.did && { uri: view.did.uri?.text, document: view.uriDocument };
  },
};

export default {
  async fetch(request: Request): Promise<Response> {
    // The MCP server (mcp/worker.ts) at POST /mcp; every other path runs the reader checks.
    if (new URL(request.url).pathname === "/mcp") return mcp.fetch(request);
    const names = Object.keys(checks);
    const results = await Promise.allSettled(names.map((name) => checks[name]!()));
    // A reader that found nothing did not work: every check asks for something that exists.
    const body = Object.fromEntries(
      results.map((r, i) => [names[i], r.status === "rejected" ? { error: String(r.reason) } : r.value == null ? { error: "answered nothing" } : { ok: r.value }]),
    );
    return Response.json(body);
  },
};
