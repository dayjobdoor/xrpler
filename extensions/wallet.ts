import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { arr, bool, compile, nullable, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-schema";
import { type Component, Text } from "@earendil-works/pi-tui";
import { type ClassicAddress, parseClassicAddress } from "xrp-dev/address";
import { NETWORK_PRESETS } from "xrp-dev/client";
import { Wallet } from "xrp-dev/wallet";
import { t } from "./i18n.ts";
import { toggleFooter } from "./footer.ts";
import { nftPanel } from "./nft.ts";
import { addressArgument, readPanel, SUBCOMMANDS } from "./wallet/command.ts";
import { counterSign } from "./wallet/countersign.ts";
import { currentNetwork, setCurrentAddress, setCurrentNetwork } from "./wallet/current.ts";
import { outputSchema, structuredContent, XRPLER } from "./namespace.ts";
import { taxCommand } from "./tax.ts";
import { cleanText, currencyName, groupDigits, shorten } from "./text.ts";
import { accountCard, link } from "./ui/card.ts";
import { isOffline } from "./runtime.ts";
import { clip, type Paint } from "./ui/panel.ts";
import { addressQr } from "./ui/qr.ts";
import {
  explorerUrl,
  findNetwork,
  isMainnet,
  type Ledger,
  NETWORKS,
  nativeOf,
  openLedger,
  readAccount,
  type ReadAccount,
} from "./wallet/ledger.ts";
import { formatDrops, formatNative, formatPreview, type Preview } from "./wallet/preview.ts";
import { multisign } from "./wallet/multisign.ts";
import { type Signer, SignOutcome, signAndSubmit } from "./wallet/sign.ts";

// The seed is taken out of the environment as soon as the package loads, so the bash tool and every process pi starts
// never inherit it, and the model never sees it. It survives /reload and /new in a process-wide slot, never on disk.
const SEED_SLOT = Symbol.for("xrpler.wallet.seed");
type Slot = { seed?: string };
const slot = ((globalThis as Record<symbol, Slot>)[SEED_SLOT] ??= {});
function claimSeed() {
  if (!process.env.XRPL_SEED) return;
  slot.seed = process.env.XRPL_SEED;
  delete process.env.XRPL_SEED;
}
claimSeed();

/** Whether this session can sign: a parsed wallet always comes with its checked address. */
type Key = { status: "none" } | { status: "invalid" } | { status: "ready"; signer: Wallet; address: ClassicAddress };

function loadKey(): Key {
  if (!slot.seed) return { status: "none" };
  try {
    const signer = Wallet.fromSeed(slot.seed);
    return { status: "ready", signer, address: parseClassicAddress(signer.address) };
  } catch {
    // The error text could echo the seed; say only that it did not parse.
    return { status: "invalid" };
  }
}

const isSignOutcome = compile(SignOutcome).check;

const SignParams = obj({
  tx_json: obj({ TransactionType: str() }, { open: true, description: "The unsigned transaction. Account defaults to this wallet. A LoanSet the other party already signed is countersigned as it is." }),
});
const MultisignParams = obj({
  tx_json: obj(
    { TransactionType: str(), Account: str({ description: "The shared account the signers sign for" }) },
    { open: true, description: "The first signer passes it unsigned; every next one passes the tx_json the one before returned, unchanged." },
  ),
});
const EmptyParams = obj({});
// What codemode scripts receive from xrpl_wallet instead of its text.
const WalletOutput = obj({
  network: str(),
  address: nullable(str()),
  status: oneOf(["none", "invalid", "funded", "unfunded", "unknown"], {
    description: "none: no XRPL_SEED; invalid: the seed does not parse; unknown: the account could not be read",
  }),
  balanceDrops: nullable(str()),
  tokens: nullable(arr(obj({ currency: str(), issuer: str(), balance: str() })), { description: "null when there is no wallet, or the trust lines or the account could not be read" }),
  tokensTruncated: bool({ description: "More trust lines than xrpler reads: tokens is only the first ones" }),
  explorer: nullable(str()),
});
const FaucetAnswer = compile(obj({ error: opt(str()) }, { open: true }));

const NO_WALLET = "No wallet. The user can start pi with XRPL_SEED (and XRPL_NETWORK) set; never ask for the seed in chat.";
const INVALID_SEED = "XRPL_SEED is set but is not a valid seed. Ask the user to fix it outside this chat.";
export default function wallet(pi: ExtensionAPI) {
  claimSeed();
  const key = loadKey();
  setCurrentAddress(key.status === "ready" ? key.address : undefined);
  // Every async step reads `ledger` once and keeps that object, so a network switch mid-way cannot mix two networks.
  let ledger: Ledger = openLedger(currentNetwork());
  // pi throws on any use of a ctx after /new or /reload, and a balance read may still be on its way then.
  let ended = false;
  /** The panels on screen, each with the lines it took when last drawn: they share what the editor and footer leave. */
  const panels = new Map<string, number>();
  let reads = 0;

  /** False when it was not on screen. */
  function hide(ctx: ExtensionContext, id: string): boolean {
    if (!panels.delete(id)) return false;
    ctx.ui.setWidget(id, undefined);
    return true;
  }

  /** Puts a panel on screen, or redraws it there. `rows` is what the other panels leave it. */
  function mount(ctx: ExtensionContext, id: string, make: (theme: Theme, rows: () => number) => Component) {
    panels.set(id, panels.get(id) ?? 0);
    ctx.ui.setWidget(id, (tui, theme) => {
      const component = make(theme, () => {
        const others = [...panels].reduce((sum, [other, height]) => (other === id ? sum : sum + height), 0);
        return Math.max(8, tui.terminal.rows - 10 - others);
      });
      return {
        invalidate: () => component.invalidate(),
        render(width: number) {
          const lines = component.render(width);
          if (panels.has(id)) panels.set(id, lines.length);
          return lines;
        },
      };
    });
  }

  /**
   * A widget that `/xrp <name>` shows and the same command hides again; its data is read once when shown. With `show`
   * (the command named what to look at) it is read anew instead of hidden.
   */
  async function toggleWidget(ctx: ExtensionContext, id: string, load: () => Promise<(theme: Paint, width: number) => string[]>, { show = false } = {}) {
    if (!show && hide(ctx, id)) return;
    const draw = await load();
    mount(ctx, id, (theme, rows) => ({ invalidate() {}, render: (width) => clip({ theme, lines: draw(theme, width), width, rows: rows() }) }));
  }

  async function refresh({ address, here = ledger, ctx }: { address: ClassicAddress; here?: Ledger; ctx?: ExtensionContext }): Promise<ReadAccount> {
    const read = ++reads;
    const account = await readAccount({ client: here.client, address });
    if (read < here.accountRead) return account;
    here.account = account;
    here.accountRead = read;
    if (ctx && !ended && here === ledger) {
      showStatus(ctx);
      if (panels.has("xrp")) showCard(ctx);
    }
    return account;
  }

  function showStatus(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    const { network, account } = ledger;
    const mark = isMainnet(network) ? "●" : "◆";
    if (key.status === "none") return ctx.ui.setStatus("xrp", `${mark} ${network}`);
    if (key.status === "invalid") return ctx.ui.setStatus("xrp", `${mark} ${network} · ${t({ en: "XRPL_SEED did not parse", ja: "XRPL_SEED を読めません" })}`);
    const balance =
      account.status === "funded"
        ? groupDigits(formatNative({ drops: account.balance, native: nativeOf(network) }))
        : account.status === "unfunded"
          ? t({ en: "unfunded", ja: "未入金" })
          : "…";
    ctx.ui.setStatus("xrp", `${mark} ${network} · ${shorten(key.address)} · ${balance}`);
  }

  function showCard(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    const { network, account } = ledger;
    mount(ctx, "xrp", (theme) => accountCard({ theme, network, wallet: key, account }));
  }

  function noWallet(): Error {
    return new Error(
      key.status === "invalid"
        ? t({ en: "XRPL_SEED did not parse: fix it and restart pi.", ja: "XRPL_SEED を読めません。直して pi を起動し直してください。" })
        : t({ en: "No wallet: start pi with XRPL_SEED set.", ja: "ウォレットがありません。XRPL_SEED を設定して pi を起動してください。" }),
    );
  }

  function showQr(ctx: ExtensionContext) {
    if (key.status !== "ready") throw noWallet();
    const { network } = ledger;
    const { address } = key;
    mount(ctx, "xrp-qr", (theme) => addressQr({ theme, address, network }));
  }

  /** The address a command names, else the wallet's. */
  function accountOf({ word, arg }: { word: string; arg: string | undefined }): ClassicAddress {
    if (arg) return addressArgument(arg);
    if (key.status === "ready") return key.address;
    throw new Error(t({ en: `Give an address: /xrp ${word} r…`, ja: `アドレスを指定してください: /xrp ${word} r…` }));
  }

  async function fund(): Promise<string> {
    if (key.status !== "ready") throw noWallet();
    const here = ledger;
    const faucet = isMainnet(here.network) ? undefined : NETWORK_PRESETS[here.network].faucet;
    if (!faucet) throw new Error(t({ en: `${here.network} has no faucet.`, ja: `${here.network} には faucet がありません。` }));
    const before = await refresh({ address: key.address, here });
    const response = await fetch(faucet, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ destination: key.address }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(t({ en: `The faucet answered ${response.status}.`, ja: `faucet の応答: ${response.status}` }));
    // Xahau's faucet answers a rate limit with 200 and {"error": "you must wait 60 seconds ..."}.
    const answer = FaucetAnswer.validate(await response.json().catch(() => ({})));
    const refusal = answer.ok ? cleanText(answer.value.error, 200) : undefined;
    if (refusal) throw new Error(t({ en: `The faucet: ${refusal}`, ja: `faucet: ${refusal}` }));
    // Return only once the payment is in a validated ledger: signing before that can use a Sequence one short.
    for (let i = 0; i < 30; i++) {
      const now = await refresh({ address: key.address, here });
      if (now.status === "funded" && (before.status !== "funded" || now.balance !== before.balance)) return t({ en: `Funded ${key.address} on ${here.network}.`, ja: `${here.network} で ${key.address} に入金しました。` });
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return t({
      en: `Asked the ${here.network} faucet to fund ${key.address}; it has not validated within 30 s.`,
      ja: `${here.network} の faucet に入金を頼みましたが、30 秒以内に確定しませんでした。`,
    });
  }

  pi.on("session_shutdown", async () => {
    ended = true;
  });

  pi.on("session_start", async (_event, ctx) => {
    showStatus(ctx);
    // PI_OFFLINE asks for no network traffic at startup; the balance is read on first use instead.
    if (key.status === "ready" && !isOffline()) void refresh({ address: key.address, ctx });
  });

  pi.registerCommand("xrp", {
    description: t({
      en: "XRPL / Xahau: /xrp (card), qr, fund, price, markets [usd|jpy|eur], book [XRP RLUSD], amm [XRP RLUSD], lending [id], positions [r…], tax [year|on|off|questions|own|import|export], news [filings|media|coinpost|google], nfts [r…], did [r…], amendments, validators, footer, refresh, network <name>",
      ja: "XRPL / Xahau: /xrp (カード), qr, fund, price, markets [usd|jpy|eur], book [XRP RLUSD], amm [XRP RLUSD], lending [id], positions [r…], tax [年|on|off|questions|own|import|export], news [filings|media|coinpost|google], nfts [r…], did [r…], amendments, validators, footer, refresh, network <名前>",
    }),
    getArgumentCompletions: (prefix) => {
      // Nothing typed yet: no list, so Enter runs the bare command instead of accepting the first suggestion.
      // The same for a word already typed in full.
      if (!prefix || SUBCOMMANDS.some(({ value }) => value === prefix)) return null;
      const items = SUBCOMMANDS.filter(({ value }) => value.startsWith(prefix));
      return items.length ? items : null;
    },
    handler: async (args, ctx) => {
      const [word = "", ...rest] = args.trim().split(/\s+/);
      const arg = rest[0];
      try {
        if (arg === "off" && (word === "nfts" || word === "did")) {
          hide(ctx, "xrp-nfts");
          hide(ctx, "xrp-did");
          return;
        }
        const reader = readPanel({ word, args: rest, network: ledger.network, account: () => accountOf({ word, arg }) });
        if (reader) return await toggleWidget(ctx, reader.id, reader.load, { show: reader.show });
        switch (word) {
          case "network": {
            const next = arg ? findNetwork(arg) : undefined;
            if (!next) {
              const names = NETWORKS.join(", ");
              ctx.ui.notify(
                arg
                  ? t({ en: `Unknown network ${arg}. Use one of ${names}.`, ja: `${arg} というネットワークはありません。次から選んでください: ${names}` })
                  : t({ en: `On ${ledger.network}. Switch with /xrp network <name>: ${names}`, ja: `いまは ${ledger.network} です。/xrp network <名前> で切り替え: ${names}` }),
                arg ? "error" : "info",
              );
              return;
            }
            if (
              isMainnet(next) &&
              !(await saysYes(
                ctx,
                t({ en: `Switch to ${next}?`, ja: `${next} に切り替えますか？` }),
                t({ en: "Transactions you approve will move real funds.", ja: "承認した取引で実際の資金が動きます。" }),
              ))
            ) {
              return;
            }
            ledger = openLedger(next);
            setCurrentNetwork(next);
            showStatus(ctx);
            if (panels.has("xrp")) showCard(ctx);
            if (panels.has("xrp-qr")) showQr(ctx);
            break;
          }
          case "fund":
            ctx.ui.notify(await fund(), "info");
            break;
          case "nfts": {
            const { network } = ledger;
            if (!arg && hide(ctx, "xrp-nfts")) return;
            const account = accountOf({ word, arg });
            ctx.ui.notify(t({ en: `Reading NFTs of ${account} on ${network}…`, ja: `${network} の ${account} の NFT を読み込み中…` }), "info");
            mount(ctx, "xrp-nfts", await nftPanel({ network, account }));
            return;
          }
          case "tax": {
            if (!arg && hide(ctx, "xrp-tax")) return;
            const draw = await taxCommand({ args: rest, ctx });
            if (draw) await toggleWidget(ctx, "xrp-tax", async () => draw, { show: true });
            return;
          }
          case "footer":
            ctx.ui.notify(toggleFooter(ctx) ? t({ en: "xrpler footer on.", ja: "xrpler のフッターを表示しました。" }) : t({ en: "pi's footer restored.", ja: "pi のフッターに戻しました。" }), "info");
            return;
          case "qr":
            if (!hide(ctx, "xrp-qr")) showQr(ctx);
            return;
          case "refresh":
            break;
          case "":
            if (!hide(ctx, "xrp")) showCard(ctx);
            break;
          default: {
            const names = [...new Set(SUBCOMMANDS.map(({ value }) => value.split(" ")[0]!))].join(", ");
            throw new Error(t({ en: `No /xrp ${word}. There is: ${names}`, ja: `/xrp ${word} はありません。使えるのは: ${names}` }));
          }
        }
        if (key.status === "ready") await refresh({ address: key.address, ctx });
      } catch (error) {
        ctx.ui.notify((error as Error).message, "error");
      }
    },
  });

  pi.registerTool({
    name: "xrpl_wallet",
    label: "XRPL wallet",
    description: "The user's own wallet in this session, on the XRPL or Xahau: its address, balance and trust-line tokens, and the network. The seed is never available to you.",
    promptSnippet: "This session's XRPL / Xahau wallet: network, address, balances",
    namespace: XRPLER,
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: EmptyParams,
    outputSchema: outputSchema(WalletOutput),
    async execute(_id, _params: Static<typeof EmptyParams>, _signal, _onUpdate, ctx) {
      const here = ledger;
      if (key.status !== "ready") {
        const out: Static<typeof WalletOutput> = { network: here.network, address: null, status: key.status, balanceDrops: null, tokens: null, tokensTruncated: false, explorer: null };
        return { content: [{ type: "text" as const, text: key.status === "invalid" ? INVALID_SEED : NO_WALLET }], details: undefined, structuredContent: out };
      }
      const state = await refresh({ address: key.address, here, ctx });
      const native = nativeOf(here.network);
      const balance =
        state.status === "funded"
          ? formatDrops({ drops: state.balance, native })
          : state.status === "unfunded"
            ? "not funded yet (testnet: /xrp fund)"
            : `unknown (${state.error})`;
      const tokens = state.status === "funded" ? state.tokens : state.status === "unfunded" ? [] : null;
      const partial = state.status === "funded" && state.partial;
      const explorer = explorerUrl({ network: here.network, kind: "account", id: key.address });
      const tokenLines =
        tokens === null
          ? state.status === "funded"
            ? " not read (the node would not list the trust lines)"
            : " not read"
          : tokens.map((token) => `\n  ${token.balance} ${currencyName(token.currency)} (issuer ${token.issuer})`).join("") + (partial ? "\n  … and more, not read" : "") || " none";
      const out: Static<typeof WalletOutput> = {
        network: here.network,
        address: key.address,
        status: state.status,
        balanceDrops: state.status === "funded" ? state.balance.toString() : null,
        tokens,
        tokensTruncated: partial,
        explorer,
      };
      return {
        content: [{ type: "text" as const, text: `Network: ${here.network}\nAddress: ${key.address}\nBalance: ${balance}\nTokens:${tokenLines}\nExplorer: ${explorer}` }],
        details: undefined,
        structuredContent: out,
      };
    },
  });

  pi.registerTool({
    name: "xrpl_sign_and_submit",
    // Run in parallel, a second approval dialog would replace the first just as the user presses Enter.
    executionMode: "sequential",
    label: "XRPL sign and submit",
    promptSnippet: "Sign and submit a transaction from this session's wallet, after the user approves it in pi",
    promptGuidelines: [
      "Send XRPL / Xahau transactions only through xrpl_sign_and_submit; never sign in code or ask for a seed.",
      "Before calling xrpl_sign_and_submit, tell the user in one line what the transaction does and on which network.",
    ],
    namespace: XRPLER,
    // Moving funds cannot be undone: permission extensions should treat it as destructive whatever xrpler's own dialog does.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description:
      "Sign an unsigned transaction with this session's wallet (XRPL or Xahau, whichever it is on) and submit it. The user sees a full preview and must approve it in pi; nothing is signed otherwise. Fee, Sequence, LastLedgerSequence and Xahau's NetworkID are filled in. Returns the validated result; for a LoanSet that the other party must also sign, nothing is submitted and the signed terms to hand over come back.",
    parameters: SignParams,
    outputSchema: outputSchema(SignOutcome),
    async execute(_id, params: Static<typeof SignParams>, signal, _onUpdate, ctx) {
      const session = signing(ctx, signal);
      const result = await signAndSubmit({
        ...session,
        tx: params.tx_json,
        assertFunded: async () => {
          if ((await refresh({ address: session.signer.address, here: session.here, ctx })).status === "unfunded") throw new Error(`${session.signer.address} is not in a validated ledger yet (testnet: /xrp fund).`);
        },
      });
      return signResult({ result, address: session.signer.address, here: session.here, ctx });
    },
    renderResult: (result, _options, theme) => renderOutcome(result, theme),
  });

  pi.registerTool({
    name: "xrpl_multisign",
    executionMode: "sequential",
    label: "XRPL multisign",
    promptSnippet: "Add this wallet's signature to a transaction several accounts sign together; submits at the quorum",
    promptGuidelines: ["Pass a multisigned tx_json on exactly as xrpl_multisign returned it; any change breaks the signatures already on it."],
    namespace: XRPLER,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    exposure: "deferred",
    description:
      "Sign for a shared account with a signer list (SignerListSet), one signer after another. The first signer passes the unsigned transaction with the shared account in Account; each next signer passes the tx_json the previous one got back. xrpler checks the signatures so far and the signer list, dry-runs the transaction, asks this user to approve, adds their signature, and submits once the weights reach the quorum. Before that nothing is submitted.",
    parameters: MultisignParams,
    outputSchema: outputSchema(SignOutcome),
    async execute(_id, params: Static<typeof MultisignParams>, signal, _onUpdate, ctx) {
      const session = signing(ctx, signal);
      return signResult({ result: await multisign({ ...session, tx: params.tx_json }), address: session.signer.address, here: session.here, ctx });
    },
    renderResult: (result, _options, theme) => renderOutcome(result, theme),
  });

  /** What every signature needs: a wallet, a network it may sign on, and a user to ask. */
  function signing(ctx: ExtensionContext, signal: AbortSignal | undefined) {
    if (key.status !== "ready") throw new Error(key.status === "invalid" ? INVALID_SEED : NO_WALLET);
    const here = ledger;
    // An env seed is readable by the agent's own shell (`ps eww`), so real funds need the user's explicit opt-in.
    if (isMainnet(here.network) && process.env.XRPLER_ALLOW_MAINNET !== "1") {
      throw new Error(`Signing on ${here.network} with an XRPL_SEED wallet is off. The user can allow it by starting pi with XRPLER_ALLOW_MAINNET=1.`);
    }
    if (!ctx.hasUI) throw new Error("Signing needs the user's approval, and this pi session has no UI to ask in.");
    // The preview rows keep XRPLF's English layout on purpose: the same fields in the same place every time.
    const title = isMainnet(here.network)
      ? t({ en: `Sign on ${here.network}? Real funds move.`, ja: `${here.network} で署名しますか？ 実際の資金が動きます。` })
      : t({ en: `Sign on ${here.network}?`, ja: `${here.network} で署名しますか？` });
    const { signer: wallet, address } = key;
    const signer = {
      address,
      publicKey: wallet.publicKey,
      sign: (tx, options) => wallet.sign(tx, options),
      counterSign: (tx) => counterSign({ seed: slot.seed!, publicKey: wallet.publicKey, tx }),
    } satisfies Signer;
    return { here, signer, network: here.network, client: here.client, approve: (shown: Preview) => saysYes(ctx, title, formatPreview(shown), signal), signal };
  }

  function signResult({ result, address, here, ctx }: { result: SignOutcome; address: ClassicAddress; here: Ledger; ctx: ExtensionContext }) {
    if (result.status === "validated") void refresh({ address, here, ctx });
    return { content: [{ type: "text" as const, text: outcomeText(result) }], details: result, structuredContent: structuredContent(result) };
  }
}

/**
 * pi's confirm opens on Yes and takes focus, so an Enter meant for the editor would approve: this one opens on No.
 * Same title layout and blocked kind as confirm.
 */
async function saysYes(ctx: ExtensionContext, title: string, message: string, signal?: AbortSignal): Promise<boolean> {
  return (await ctx.ui.select(`${title}\n${message}`, ["No", "Yes"], { signal, blockedKind: "permission" })) === "Yes";
}

function renderOutcome(result: { content: { type: string; text?: string }[]; details?: unknown }, theme: Theme): Text {
  const details = result.details;
  if (!isSignOutcome(details)) return new Text(result.content.map((part) => part.text ?? "").join(""), 0, 0);
  if (details.status === "declined") return new Text(theme.fg("muted", t({ en: "declined · nothing signed", ja: "却下 · 署名していません" })), 0, 0);
  if (details.status === "awaiting counterparty") {
    return new Text(theme.fg("warning", t({ en: `◐ signed · waiting for ${details.counterparty}`, ja: `◐ 署名済み · ${details.counterparty} の署名待ち` })), 0, 0);
  }
  if (details.status === "awaiting signers") {
    return new Text(theme.fg("warning", t({ en: `◐ signed · weight ${details.weight} of ${details.quorum}`, ja: `◐ 署名済み · 重み ${details.weight}/${details.quorum}` })), 0, 0);
  }
  const ok = details.transactionResult === "tesSUCCESS";
  return new Text(`${theme.fg(ok ? "success" : "error", `${ok ? "✓" : "✗"} ${details.transactionResult}`)}  ${link({ text: details.hash, url: details.explorer })}`, 0, 0);
}

function outcomeText(outcome: SignOutcome): string {
  if (outcome.status === "declined") return "The user declined. Nothing was signed.";
  if (outcome.status === "awaiting counterparty") {
    return [
      `Signed, not submitted. ${outcome.counterparty} must countersign this exact transaction before ledger ${outcome.lastLedgerSequence} on ${outcome.network}: with xrpler, by passing it to xrpl_sign_and_submit in their session.`,
      JSON.stringify(outcome.tx_json),
    ].join("\n");
  }
  if (outcome.status === "awaiting signers") {
    return [
      `Signed for ${outcome.account}, not submitted: weight ${outcome.weight} of ${outcome.quorum}. Any of ${outcome.missing.join(", ")} can sign next, before ledger ${outcome.lastLedgerSequence} on ${outcome.network}: with xrpler, by passing this exact transaction to xrpl_multisign.`,
      JSON.stringify(outcome.tx_json),
    ].join("\n");
  }
  const { transactionResult, network, ledgerIndex, hash, explorer } = outcome;
  return `${transactionResult} (validated on ${network}${ledgerIndex === null ? "" : ` in ledger ${ledgerIndex}`})\nHash: ${hash}\nExplorer: ${explorer}`;
}
