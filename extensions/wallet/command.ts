import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { type ClassicAddress, isValidClassicAddress } from "xrp-dev/address";
import { readAmm } from "../defi/amm.ts";
import { ASSET_FORMAT, type Asset, assetId, parseAsset, RLUSD_ISSUERS, sameAsset } from "../defi/asset.ts";
import { readBook } from "../defi/book.ts";
import { renderAmm, renderBook } from "../defi/dex-render.ts";
import { readLending } from "../defi/lending.ts";
import { renderLending, renderPositions } from "../defi/lending-render.ts";
import { readPositions } from "../defi/positions.ts";
import { currentLang, t } from "../i18n.ts";
import { DEFAULT_NEWS_SOURCE, fetchNews, formatAge, isNewsSource, NEWS_SOURCES, type NewsSource } from "../market/news.ts";
import { renderPricePanel } from "../market/panel.ts";
import { FIATS } from "../market/price.ts";
import { readPrices } from "../market/report.ts";
import { renderComparison } from "../market/venue-render.ts";
import { compareVenues } from "../market/venues.ts";
import { readNetworkReport } from "../network/amendments.ts";
import { renderAmendments, renderValidators } from "../network/render.ts";
import { didPanel } from "../nft.ts";
import { link } from "../ui/card.ts";
import { type Paint, panel, utcTime, wrapped } from "../ui/panel.ts";
import { isXahau, nativeOf, type Network } from "./ledger.ts";

// What /xrp offers, and its panels that only read: they need the network and an address, not the wallet.

const WORDS: [value: string, description: Parameters<typeof t>[0]][] = [
  ["network", { en: "The current network and the others", ja: "いまのネットワークと一覧" }],
  ["network testnet", { en: "Switch to the XRPL testnet", ja: "XRPL の testnet に切り替え" }],
  ["network devnet", { en: "Switch to the XRPL devnet", ja: "XRPL の devnet に切り替え" }],
  ["network mainnet", { en: "Switch to the XRPL mainnet (asks first)", ja: "XRPL の mainnet に切り替え（確認あり）" }],
  ["network xahau:testnet", { en: "Switch to the Xahau testnet", ja: "Xahau の testnet に切り替え" }],
  ["network xahau:mainnet", { en: "Switch to the Xahau mainnet (asks first)", ja: "Xahau の mainnet に切り替え（確認あり）" }],
  ["fund", { en: "Test funds from the faucet", ja: "faucet からテスト用の資金を受け取る" }],
  ["qr", { en: "Your address as a QR code", ja: "受け取りアドレスの QR コード" }],
  ["refresh", { en: "Read the balance again", ja: "残高を読み直す" }],
  ["price", { en: "Prices and a 24h chart", ja: "価格と 24 時間のグラフ" }],
  ["markets", { en: "XRP's bid and ask across exchanges", ja: "取引所ごとの XRP の気配値" }],
  ["markets usd", { en: "Only the US dollar markets", ja: "米ドルの市場だけ" }],
  ["markets jpy", { en: "Only the yen markets", ja: "円の市場だけ" }],
  ["markets eur", { en: "Only the euro markets", ja: "ユーロの市場だけ" }],
  ["book", { en: "The DEX order book of XRP/RLUSD, or book <asset> <asset>", ja: "DEX の板（XRP/RLUSD。book <通貨> <通貨> で指定）" }],
  ["amm", { en: "The AMM pool of XRP/RLUSD, or amm <asset> <asset>", ja: "AMM のプール（XRP/RLUSD。amm <通貨> <通貨> で指定）" }],
  ["lending", { en: "Vaults and loans, or one by its id", ja: "Vault とローン（ID を付けると詳細）" }],
  ["positions", { en: "Offers, LP tokens, vault shares and loans", ja: "注文・LP・Vault シェア・借入" }],
  ["nfts", { en: "NFTs of the wallet or an address", ja: "ウォレットやアドレスの NFT" }],
  ["did", { en: "The DID of the wallet or an address", ja: "ウォレットやアドレスの DID" }],
  ["news", { en: "Primary sources: xrpl.org blog, releases, XLS, incidents, amendments", ja: "一次情報: xrpl.org ブログ・リリース・XLS・障害・アメンドメント" }],
  ["news filings", { en: "SEC filings and FSA / JVCEA notices", ja: "SEC の提出書類と金融庁・JVCEA のお知らせ" }],
  ["news media", { en: "Headlines from crypto media", ja: "暗号資産メディアの見出し" }],
  ["news coinpost", { en: "CoinPost's XRP articles", ja: "CoinPost の XRP の記事" }],
  ["news google", { en: "Headlines from Google News", ja: "Google ニュースの見出し" }],
  ["amendments", { en: "Amendments being voted on", ja: "投票中のアメンドメント" }],
  ["validators", { en: "The default UNL", ja: "デフォルト UNL のバリデータ" }],
  ["tax", { en: "Yen records for a Japanese tax return", ja: "確定申告のための円の記録" }],
  ["tax questions", { en: "Explain transfers only you know about", ja: "自分にしか分からない送受金を答える" }],
  ["tax own", { en: "Register your other wallet or exchange deposit address: own r…[:tag]", ja: "自分の別のウォレットや取引所の入金先を登録（own r…[:タグ]）" }],
  ["tax import", { en: "Read an exchange's Cryptact file: import <file> <exchange>", ja: "取引所の記録（クリプタクト形式）を取り込む（import <ファイル> <取引所名>）" }],
  ["tax off", { en: "Stop recording", ja: "記録を止める" }],
  ["tax export", { en: "Write the year's files", ja: "その年のファイルを書き出す" }],
  ["footer", { en: "Switch between xrpler's footer and pi's", ja: "フッターを xrpler と pi で切り替え" }],
];
export const SUBCOMMANDS: AutocompleteItem[] = WORDS.map(([value, description]) => ({ value, label: value, description: t(description) }));

export function addressArgument(text: string): ClassicAddress {
  if (!isValidClassicAddress(text)) throw new Error(t({ en: `${text} is not an XRPL address (r…).`, ja: `${text} は XRPL アドレス (r…) ではありません。` }));
  return text;
}

function assetArgument({ text, network }: { text: string; network: Network }): Asset {
  try {
    return parseAsset({ text, network });
  } catch {
    const shown = JSON.stringify(text.slice(0, 80));
    throw new Error(
      t({
        en: `${shown} is not an asset on ${network}. Use ${ASSET_FORMAT}.`,
        ja: `${shown} は ${network} の通貨として読めません。XRP（Xahau では XAH）、RLUSD（XRPL のみ）、CODE.r発行者（USD.rhub8V… など）、または 48 桁 16 進の MPT 発行 ID で指定してください。`,
      }),
    );
  }
}

type Draw = (theme: Paint, width: number) => string[];
/** A panel to toggle. `show`: the command named what to look at, so it is read anew instead of hidden. */
export interface ReadPanel {
  id: string;
  show: boolean;
  load(): Promise<Draw>;
}

/** The panel of a /xrp word that only reads; undefined for the other words. `account` is the address to read: `arg`, else the wallet's. */
export function readPanel({ word, args, network, account }: { word: string; args: string[]; network: Network; account(): ClassicAddress }): ReadPanel | undefined {
  const [arg, second] = args;
  const show = arg !== undefined;
  switch (word) {
    case "price":
      return { id: "xrp-price", show: false, load: () => pricePanel(nativeOf(network)) };
    case "amendments":
    case "validators":
      return { id: `xrp-${word}`, show: false, load: () => networkPanel(word, network) };
    case "news": {
      if (arg && !isNewsSource(arg)) {
        const names = NEWS_SOURCES.join(", ");
        throw new Error(t({ en: `Unknown news source ${arg}. Use one of ${names}.`, ja: `${arg} というニュース源はありません。次から選んでください: ${names}` }));
      }
      const source = arg && isNewsSource(arg) ? arg : DEFAULT_NEWS_SOURCE;
      return { id: "xrp-news", show: false, load: () => newsPanel(source) };
    }
    case "markets": {
      const fiats = FIATS.filter((fiat) => !arg || fiat === arg.toLowerCase());
      if (!fiats.length) throw new Error(t({ en: `Use one of ${FIATS.join(", ")}.`, ja: `次から選んでください: ${FIATS.join(", ")}` }));
      return {
        id: "xrp-markets",
        show,
        load: async () => {
          const view = await compareVenues({ fiats });
          return (theme, width) => renderComparison({ theme, width, view });
        },
      };
    }
    case "book":
    case "amm":
      return { id: `xrp-${word}`, show, load: () => pairPanel({ word, network, base: arg, quote: second }) };
    case "lending":
      return {
        id: "xrp-lending",
        show,
        load: async () => {
          const view = await readLending({ network, id: arg });
          return (theme, width) => renderLending({ theme, width, view });
        },
      };
    case "positions":
      return {
        id: "xrp-positions",
        show,
        load: async () => {
          const view = await readPositions({ network, account: account() });
          return (theme, width) => renderPositions({ theme, width, view });
        },
      };
    case "did":
      return { id: "xrp-did", show, load: async () => didPanel({ network, account: account() }) };
  }
  return undefined;
}

async function pricePanel(native: ReturnType<typeof nativeOf>): Promise<Draw> {
  const report = await readPrices({ assets: [native], fiats: ["usd", "jpy"], amm: native === "XRP", chart: true });
  return (theme, width) => renderPricePanel({ theme, width, report });
}

async function networkPanel(word: "amendments" | "validators", network: Network): Promise<Draw> {
  const render = word === "amendments" ? renderAmendments : renderValidators;
  const report = await readNetworkReport({ network: isXahau(network) ? "xahau:mainnet" : "xrpl:mainnet", unlRequired: word === "validators", dates: word === "amendments" });
  return (theme, width) => render({ theme, width, report });
}

async function pairPanel({ word, network, base: first, quote: second }: { word: "book" | "amm"; network: Network; base: string | undefined; quote: string | undefined }): Promise<Draw> {
  // RLUSD is the pair shown when none is named.
  if (!second && !RLUSD_ISSUERS[network]) {
    throw new Error(t({ en: `Name both assets on ${network}: /xrp ${word} ${nativeOf(network)} USD.r…`, ja: `${network} では両方の通貨を指定してください: /xrp ${word} ${nativeOf(network)} USD.r…` }));
  }
  const base = assetArgument({ text: first ?? nativeOf(network), network });
  const quote = assetArgument({ text: second ?? "RLUSD", network });
  if (sameAsset(base, quote)) throw new Error(t({ en: `Name two different assets; both are ${assetId(base)}.`, ja: `異なる 2 つの通貨を指定してください。どちらも ${assetId(base)} です。` }));
  if (word === "book") {
    const view = await readBook({ network, base, quote });
    return (theme, width) => renderBook({ theme, width, view });
  }
  const view = await readAmm({ network, asset: base, asset2: quote });
  return (theme, width) => renderAmm({ theme, width, view });
}

async function newsPanel(source: NewsSource): Promise<Draw> {
  const { headlines, failed } = await fetchNews({ source, lang: currentLang(), limit: 6 });
  const fetchedAt = new Date();
  return (theme, width) => {
    const lines = headlines.length
      ? headlines.map(
          (h) =>
            `${theme.fg("dim", formatAge(h.published).padStart(4))}  ${link({ text: theme.fg("text", h.title), url: h.url })}${h.source && (source === "google" || source === "media" || source === "filings") ? theme.fg("dim", ` · ${h.source}`) : ""}`,
        )
      : [theme.fg("muted", t({ en: "no headlines", ja: "見出しがありません" }))];
    if (failed.length) lines.push(...wrapped(theme.fg("warning", t({ en: `not read: ${failed.join("; ")}`, ja: `読めなかった情報源: ${failed.join("; ")}` })), width));
    const from = {
      google: "Google News",
      media: t({ en: "crypto media", ja: "暗号資産メディア" }),
      coinpost: "CoinPost",
      official: t({ en: "primary sources", ja: "一次情報" }),
      filings: t({ en: "filings and notices (primary)", ja: "提出書類・お知らせ（一次情報）" }),
    }[source];
    return panel({ theme, title: t({ en: "News", ja: "ニュース" }), right: utcTime(fetchedAt), note: from, lines, width });
  };
}
