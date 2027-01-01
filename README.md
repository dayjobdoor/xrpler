<p align="center"><img src="assets/image.jpg" alt="A moonlit sea from a desk: an XRP coin leaning on ledgers, a cup of hot milk, and the words xrpler, the XRP Ledger, for Pi" width="820"></p>

# xrpler

The XRP Ledger, for [Pi](https://pi.dev): an unofficial package by one developer. Ask about any account, token, market or rule of the ledger and get an answer with its source; send a payment and sign it only after you have read it.

```bash
pi install npm:xrpler
```

Lookups need no account and no key. Then ask, in your own words:

- *Is this RLUSD the real one? `RLUSD.rMxCK…`*
- *What would 500 XRP get me in RLUSD right now, on the DEX and on the AMM?*
- *Which amendments are being voted on, and what do they change?*
- *Send 1 XRP to r… on testnet.*

<p align="center"><img src="assets/demo.gif" alt="Pi is asked to send 1 XRP on testnet: xrpler shows the whole transaction, signs only after Yes, and the payment is validated" width="720"></p>

That is a real payment on testnet; only the model's thinking time is cut. What is in the box:

- **Read-only ledger tools** for the XRPL and Xahau: accounts, tokens, supply, order books, AMMs, lending, NFTs, amendments, prices and news.
- **A wallet that asks first.** Every transaction is dry-run and shown in full, and signed only after you say yes. Testnet by default; mainnet stays off until you turn it on.
- **Skills** that teach the model the ledger: XRPLF's own, and ones for the [xrp-dev](https://www.npmjs.com/package/xrp-dev) library.
- **Yen tax records** for Japan, kept on your machine, off until you ask.
- **An MCP server** with the read-only tools, for Claude Code, OpenClaw and your own app.

`/xrp price` and `/xrp amendments` need no wallet either:

<p align="center"><img src="assets/xrp.png" alt="/xrp price and /xrp amendments on the XRPL mainnet" width="720"></p>

From a checkout, run `bun install` in it first (Pi does not install a local package's dependencies), then `pi install ./xrpler`.

## On your machine or in your app

| | On your machine, in Pi | On your machine, in another agent | In your app, on a server |
|---|---|---|---|
| For | You, at the terminal | You, in Claude Code, OpenClaw, ... | Your app's users |
| Set up | `pi install npm:xrpler` | [the `xrpler` MCP server](#mcp-servers) | `bun add --exact xrpler`, then [import the tools](#in-an-app) |
| Lookups | all of them | the ones the [`xrpler` MCP server](#mcp-servers) has | the same |
| Wallet and signing | yes, each signature approved by you | no | no |
| `/xrp` panels, tax records, themes | yes | no | no |
| `XRPL_SEED` | only here | never | never |

Signing stays on your machine because it needs you at the keyboard to approve it. An app lets its users sign in their own wallet, such as Xaman.

### In an app

The `xrpler` MCP server's tools need neither Pi nor Node.js, so they also run on Cloudflare Workers:

```ts
import { compile } from "@earendil-works/pi-schema"; // bun add it too
import { mcpTools } from "xrpler/mcp/tools.ts";

const token = mcpTools.find(({ name }) => name === "xrpl_token")!;
const params = compile(token.parameters);

export default {
  async fetch(request: Request): Promise<Response> {
    const input = { asset: new URL(request.url).searchParams.get("asset") };
    // run() trusts its input: check what a user or a model sends first.
    if (!params.validate(input).ok) return new Response("asset?", { status: 400 });
    try {
      const { structured } = await token.run(input, { network: "xrpl:mainnet", signal: AbortSignal.timeout(20_000) });
      return Response.json(structured);
    } catch (error) {
      // Nothing to answer (XRP has no issuer), or the node did not.
      return Response.json({ error: (error as Error).message }, { status: 502 });
    }
  },
};
```

- On Cloudflare Workers, set `XRPL_MAINNET_RPC` (for example `https://s1.ripple.com:51234/`): the default mainnet node refuses them. A Worker with a `compatibility_date` before 2026-08-04 also needs the `nodejs_compat` flag, or the variable is silently not read.
- The package ships TypeScript, so a bundler (wrangler, Vite) or Bun has to load it; Node refuses to from `node_modules`. `tsc` checks xrpler's source with your app's settings: it needs `allowImportingTsExtensions` (with `noEmit`), and `exactOptionalPropertyTypes` reports errors in it.
- You import xrpler's source files, which can move between versions: keep the exact version.

## Contents

| Path | What |
|---|---|
| `extensions/wallet.ts` | `/xrp`, the `xrpl_wallet`, `xrpl_sign_and_submit` and `xrpl_multisign` tools (XRPL and Xahau), the network/address/balance footer |
| `extensions/tax.ts` | `/xrp tax` and the `xrpl_tax` tool: opt-in yen records for Japanese tax returns (see [Tax records](#tax-records-japan)) |
| `extensions/market.ts` | `xrpl_price` (XRP and XAH from CoinGecko, XRP from Bitstamp and bitbank, XRP in RLUSD from the XRPL mainnet AMM pool) and `xrpl_news` (the XRPL blog, releases and new standards; SEC, FSA and JVCEA filings; crypto media, CoinPost, Google News) |
| `extensions/defi.ts` | `xrpl_markets` (see [Price and news](docs/requirements.md#price-and-news)), `xrpl_orderbook`, `xrpl_amm`, `xrpl_lending`, `xrpl_positions`, `xrpl_simulate`: the DEX, AMMs, vaults and loans (see [DEX, AMM and lending](docs/requirements.md#dex-amm-and-lending)). Also registers `extensions/ledger/`: `xrpl_account`, `xrpl_token`, `xrpl_supply` (see [Accounts, tokens and supply](docs/requirements.md#accounts-tokens-and-supply)), and `xrpl_derivatives`, `xrpl_ecosystem` |
| `mcp/` | The lookup tools other hosts can use, as an MCP server, over stdio or HTTP (see [MCP servers](#mcp-servers)) |
| `extensions/prompt.ts` | The one line xrpler adds to the system prompt (see [Pi integration](docs/architecture.md#pi-integration)) |
| `extensions/mcp.ts` | Registers `mcp.json`'s servers in Pi (Pi does not read a package's `mcp.json`), plus `xrpdev`, which needs a token |
| `extensions/evidence.ts` | `xrpl_xls`, `xrpl_tx`, `xrpl_definitions`, `xrpl_source`: answers with sources (see [Evidence](docs/requirements.md#evidence)) |
| `extensions/network.ts` | `xrpl_amendments`, `xrpl_validators`: amendment votes and the default UNL |
| `extensions/nft.ts` | `xrpl_nfts`, `xrpl_nft`, `xrpl_did`, `/xrp nfts`, `/xrp did` |
| `extensions/seeds.ts` | Hides XRPL seeds in tool results and in what goes to the model ([docs/security.md](docs/security.md#the-seed)) |
| `extensions/footer.ts` | xrpler's footer: Pi's segments plus the network and wallet |
| `skills/xrpl-defi` | Building and checking DEX, AMM, vault and loan transactions; the tests check that each example encodes |
| `skills/xrpl-tax` | How the agent helps with the yen records without giving tax advice |
| `skills/xrpl-evidence` | How to back every claim about a transaction type, field, amendment or XLS with a source |
| `skills/xrpl-knowledge` | Dated facts with sources that a model's memory gets wrong: law, Ripple the company, RLUSD and other issuers, tokenized assets, known fakes, protocol state, how safe the consensus is, history and outages, wallets and servers, contracts and DeFi rules, who really uses XRP, Xahau, Evernode, Interledger and Open Payments, Japan, scams; and how to answer "what is new" |
| `docs/references.md` | The primary sources behind xrpler, each checked to answer |
| `docs/tax/` | [`sources.md`](docs/tax/sources.md): the laws, 国税庁 publications and price sources; [`rules.md`](docs/tax/rules.md): what the records do with each, and what nobody has settled |
| `docs/requirements.md` | What each lookup tool gives, its sources and its limits |
| `docs/architecture.md` | Which part does what, how a transaction is signed, how xrpler plugs into Pi |
| `docs/security.md` | The seed, signing, untrusted content |
| `docs/tech.md` | What xrpler deliberately does not use, and why |
| `docs/testing.md` | What each check proves, and the OpenClaw check |
| `docs/agents/` | Rules for changing tools, readers and skills, linked from `AGENTS.md` |
| `test/workerd/` | A Worker importing every reader: `tsc -p test/workerd` checks they use web APIs only, `bun run test:workerd` runs them on workerd |
| `themes/` | `hamon` (dark, ink and vermilion), `ripple` (light, clear water), `wave` (dark ocean); previews in `assets/themes/` |
| `skills/xrpler` | Entry: which tool or skill answers an XRPL task, and the safety rules |
| `skills/xrp-dev` | TypeScript with xrp-dev, every example run by the tests |
| `skills/xrpl-payments`, `skills/xrpl-trading`, `skills/xrpl-agent-wallet` | [XRPLF's skills](https://github.com/XRPLF/xrpl-dev-portal/tree/master/.claude/skills/xrpl-skills) at a pinned commit (MIT, `LICENSE` in each), unchanged except the frontmatter description of `xrpl-agent-wallet`, whose upstream one is over Pi's 1024-character limit and claims every signing |
| `mcp.json`, `plugin.json` | [Agent Plugins](https://agent-plugins.org) manifests: `xrpl-docs` (`https://mcp.xrpledger.ai`) and `xrpler` (`mcp/stdio.ts`). `xrpdev` is not in it: the spec forbids `${VAR}` and secrets in `headers` |
| `assets/` | `image.jpg` (the banner above), `icon.png` (the `/xrp` card) and its SVG, the screenshot, `demo.gif` (above) and `demo.mp4` (the same recording, for Pi's package gallery), theme previews |

## Wallet

```bash
XRPL_SEED=sEd... XRPL_NETWORK=testnet pi
XRPL_SEED=sEd... XRPL_NETWORK=xahau:testnet pi   # Xahau: amounts in XAH, signed with Xahau's codec tables and NetworkID
```

- `xrpl_sign_and_submit` dry-runs the transaction, shows a full preview and signs only after you approve it in Pi. Print mode (`pi -p`) has no way to ask, so it refuses. What the preview shows and what is refused: [docs/security.md](docs/security.md#signing).
- `/xrp` and its panels (`price`, `markets`, `news`, …) show, and hide again when repeated. `/xrp` shows the card (the icon where the terminal shows images, the text mark elsewhere), `/xrp network testnet|devnet|mainnet|xahau:testnet|xahau:mainnet` switches (a mainnet asks first; without a name it shows the current network and the names), `/xrp fund` asks the testnet, devnet or Xahau testnet faucet and waits until the account is in a validated ledger, `/xrp refresh` rereads the balance, `/xrp price` shows the network's asset price, `/xrp news` (or `/xrp news filings`, `media`, `coinpost`, `google`) shows or hides recent headlines, `/xrp qr` shows or hides the receive address as a QR code for Xaman or any XRPL wallet (inverted on light themes so phones still read it).
- `xrpl_multisign` signs for a shared account that has a signer list. The first signer passes the unsigned transaction, each next one the `tx_json` the previous one got back; every signer sees the same preview and approves in their own Pi, and the last signature needed for the quorum submits it. The signer list and the signatures already present are checked first, including that each key may sign for the account it names. Set the signer list itself in another wallet such as Xaman.
- The card and `xrpl_wallet` show trust-line tokens (RLUSD, ...) next to the native balance, and say so when the node would not list them or there are more than xrpler reads (4,000).

> [!WARNING]
> Mainnet signing is off unless Pi starts with `XRPLER_ALLOW_MAINNET=1`. A seed in an environment variable is a hot wallet. The agent's bash tool can still read it ([why](docs/security.md#the-seed)). Use a dedicated account holding only what you can lose, testnet by default. For mainnet funds, sign in Xaman or a hardware wallet instead.

## Environment variables

| Variable | Effect in xrpler |
|---|---|
| `XRPL_SEED` | The wallet's seed (XRPLF's name for it). Removed from the environment at load |
| `XRPL_NETWORK` | `testnet` (default), `devnet`, `mainnet` (also `xrpl:testnet` etc.), `xahau:testnet`, `xahau:mainnet` |
| `XRPL_MAINNET_RPC` | JSON-RPC node (https URL) for everything xrpler reads or sends on the XRPL mainnet, instead of `xrplcluster.com`, which refuses Cloudflare Workers. Not for `xrpl_nft`, which needs a Clio server and asks `s1.ripple.com`. Answers name the node, so use a URL without a key in it |
| `XRPLER_ALLOW_MAINNET` | `1` lets `xrpl_sign_and_submit` and `xrpl_multisign` sign on mainnet; without it mainnet signing is refused |
| `XRPLER_HOME` | Folder for xrpler's own files, the tax records; default `~/.xrpler` |
| `XRPLER_LANG` | `en` or `ja` for xrpler's own UI text; without it the locale decides, in POSIX order (`LC_ALL`, then `LC_MESSAGES`, then `LANG`; so `LC_MESSAGES=C` means English). Tool results the model reads stay English |
| `XRPDEV_MCP_TOKEN` | Bearer token for the `xrpdev` MCP server; without it the server is not registered |
| `XRPLER_FOOTER` | `0` keeps Pi's own footer; `/xrp footer` switches at runtime |
| `XRPLER_SEC_CONTACT` | Your email, sent to the SEC with each request as its rules ask, so `xrpl_news source: "filings"` can search EDGAR; without it that source reads only the Japanese regulators |
| `XRPLER_IPFS_GATEWAY` | IPFS gateway (https origin) for `ipfs://` NFT and DID URIs; default `https://ipfs.filebase.io` (ipfs.io and dweb.link answer 429 since their 2026-09-21 sunset) |
| `PI_OFFLINE` | No network at startup: MCP servers are registered but not connected (enable them in `/mcp`), and the balance is read on first use |
| `PI_IMAGE_PROTOCOL` | Whether the `/xrp` card draws the icon and `/xrp nfts` the NFT thumbnails (`kitty`, `iterm2`), or the text mark and identicons (`none`); `auto` uses Pi's detection |
| `PI_HYPERLINKS` | Whether addresses and transaction hashes link to the explorer (OSC 8) |
| `PI_TRUE_COLOR` | Through Pi's theme, the colors of the card and footer |
| `HTTP_PROXY`, `HTTPS_PROXY` | Used by every request xrpler makes (Pi runs on Bun, whose fetch reads them) |

Pi's other variables change nothing in xrpler ([docs/tech.md](docs/tech.md#pis-environment-variables-xrpler-does-not-read)).

## MCP servers

- `xrpler` is this package's own server for hosts that load no Pi extensions: `xrpl_account`, `xrpl_token`, `xrpl_supply`, `xrpl_markets`, `xrpl_derivatives`, `xrpl_ecosystem`, `xrpl_orderbook`, `xrpl_amm`, `xrpl_lending`, `xrpl_positions` and `xrpl_simulate`, read-only, without keys, on `xrpl:mainnet` unless a call names a network. Pi has these tools natively, so it skips this entry. It speaks MCP 2026-07-28, 2025-11-25 and 2025-06-18.
  - stdio: `bunx --package xrpler xrpler-mcp`, or `bun mcp/stdio.ts` in a checkout. Node 22.19 or newer runs it from a checkout too, but not from `node_modules`, where Node does not strip types.
  - HTTP: `mcp/worker.ts` is a fetch handler for Cloudflare Workers; for the mainnet it needs `XRPL_MAINNET_RPC` as [above](#in-an-app). It is not deployed anywhere; put authentication or rate limits in front before you do.
  - Claude Code: `claude mcp add xrpler -- bunx --package xrpler xrpler-mcp`, or from a checkout `claude mcp add xrpler -- bun "$PWD/mcp/stdio.ts"`.
- `xrpl-docs` needs nothing.
- `xrpdev` is the author's own server and gives out no tokens yet. Without `XRPDEV_MCP_TOKEN` it is not registered, and everything else here works without it.

Pi turns codemode on when one connects (the model then writes short scripts that call several tools at once), and scripts reach their tools and xrpler's own from there; `xrpdev`'s `submit` is hidden. An entry with the same name in `~/.pi/agent/mcp.json` or `.pi/mcp.json` overrides the package's. Other Agent Plugins hosts read `mcp.json` directly.

## OpenClaw and other Agent Plugins hosts

xrpler loads as an Agent Plugins bundle in [OpenClaw](https://github.com/openclaw/openclaw) without changes ([how it was checked](docs/testing.md#openclaw-verification)).

```bash
openclaw plugins install ./xrpler --link --force --accept-capabilities
# xrpdev, only if you have a token for it: put XRPDEV_MCP_TOKEN in the gateway's environment, then
openclaw mcp set xrpdev '{"url":"https://xrp.589.workers.dev/mcp","transport":"streamable-http","headers":{"Authorization":"Bearer ${XRPDEV_MCP_TOKEN}"}}'
# and add "xrpdev__submit" to tools.deny, as pi hides submit
```

What does not carry over: the extensions (`/xrp`, signing and the `xrpl_*` tools the `xrpler` MCP server does not have, the system-prompt line), since a bundle loads no extension code. Without them, `skills/xrpler` falls back to handing the user unsigned `tx_json`. Do not add an `openclaw.plugin.json`: OpenClaw would then treat xrpler as a native plugin and stop reading the bundle.

## Themes

`/settings` → Theme, or `pi --use-theme hamon`. Each is checked against Pi's theme schema and for contrast (text ≥ 7:1, muted ≥ 4.5:1, dim ≥ 3:1 on its panels) by `bun run check`. A theme does not paint the terminal's background; they are drawn for `#121722` (hamon), `#f6fbfc` (ripple) and `#0a1828` (wave), and read on any other dark or light one.

| hamon | ripple | wave |
|---|---|---|
| <img src="assets/themes/hamon.png" width="260" alt="hamon"> | <img src="assets/themes/ripple.png" width="260" alt="ripple"> | <img src="assets/themes/wave.png" width="260" alt="wave"> |

## Looking things up

All read-only. What each answer contains, its sources and its limits are in [docs/requirements.md](docs/requirements.md).

| Ask for | Tools | Commands |
|---|---|---|
| [Protocol facts with sources](docs/requirements.md#evidence) | `xrpl_xls`, `xrpl_tx`, `xrpl_definitions`, `xrpl_source` | |
| [Accounts, tokens and supply](docs/requirements.md#accounts-tokens-and-supply) | `xrpl_account`, `xrpl_token`, `xrpl_supply` | |
| [Amendments and validators](docs/requirements.md#amendments-and-validators) | `xrpl_amendments`, `xrpl_validators` | `/xrp amendments`, `/xrp validators` |
| [DEX, AMM and lending](docs/requirements.md#dex-amm-and-lending) | `xrpl_orderbook`, `xrpl_amm`, `xrpl_lending`, `xrpl_positions`, `xrpl_simulate` | `/xrp book XRP RLUSD`, `/xrp amm XRP RLUSD`, `/xrp lending [id]`, `/xrp positions [r…]` |
| [NFTs and DIDs](docs/requirements.md#nfts-and-dids) | `xrpl_nfts`, `xrpl_nft`, `xrpl_did` | `/xrp nfts [address]`, `/xrp did [address]`; the same without an address hides it |
| [Prices, exchanges and news](docs/requirements.md#price-and-news) | `xrpl_price`, `xrpl_markets`, `xrpl_derivatives`, `xrpl_ecosystem`, `xrpl_news` | `/xrp price`, `/xrp markets [usd\|jpy\|eur]`, `/xrp news [filings\|media\|coinpost\|google]` |

## Tax records (Japan)

Off until you type `/xrp tax on`. From then on xrpler reads the account's mainnet and Xahau history when Pi starts, prices it in yen and keeps it, without asking anything. It reminds you only between 1 January and the filing deadline (15 March, or the Monday after when that is a weekend), and only when something about last year still needs your answer.

| Command | Does |
|---|---|
| `/xrp tax on [r…]` | Starts recording this wallet, or the address given (no seed needed), after asking; again adds another address |
| `/xrp tax [year]` | Shows or hides the year: revenue, cost, expenses, what is held |
| `/xrp tax questions` | Asks about transfers only you can explain (a sale, a gift, your own account), with 国税庁's FAQ numbers |
| `/xrp tax own r…[:tag]` | Marks your other accounts, such as an exchange deposit address with your tag |
| `/xrp tax import <file> <exchange>` | Adds trades from a CSV in Cryptact's custom file format, in yen or coin against coin; lines in a foreign currency are refused |
| `/xrp tax export [year]` | Writes `./xrpler-tax-<year>/`: a journal CSV for freee, 国税庁's calculation sheet, a Cryptact file and a summary |
| `/xrp tax off` | Stops recording: no node is asked about your addresses. The records and addresses stay and can still be shown and exported; prices they lack are still looked up |

- **What is out**: a transfer waiting for your answer is in no figure, and NFTs are shown apart from crypto-assets. A year can be exported once it is over; with answers still missing, it asks first.
- **Method**: 総平均法 unless you have filed for 移動平均法; the engine reproduces the worked example in 国税庁's FAQ (2-4) to the yen.
- **Privacy**: records stay in `~/.xrpler/tax`, readable by your user only. Public nodes see the address, price sites see dates and assets, and what `xrpl_tax` returns goes to your model. The MCP server does not serve them.
- **Limits**: this is record keeping, not tax advice, and does not replace a 税理士 or the tax office. Several treatments have no official answer (AMM deposits, airdrops, RLUSD): [`docs/tax/rules.md`](docs/tax/rules.md) names each choice made. XAH has yen values for the last 365 days only; older entries ask you for theirs. The files follow freee's and Cryptact's published formats, but have not been imported into a real account yet.

## Footer

xrpler replaces Pi's footer with one that keeps the path, branch, context use, model, thinking level and every extension's status, leaves out Pi's token totals and cost, and puts the network and the wallet first. `XRPLER_FOOTER=0` or `/xrp footer` restores Pi's own.

## Development

```bash
bun install
bun run check          # tsc (also the readers against web APIs only), scripts/check.ts (skills, manifests, npm contents), tests
bun run test:live      # every test with XRPLER_LIVE=1: also the live APIs and the testnet examples (the xrp-dev skill's payment, the wallet's approve/decline)
bun run sync:skills    # re-copy XRPLF's skills after changing UPSTREAM_COMMIT in scripts/sync-official-skills.ts
bun run render:images  # assets/icon.svg to PNG; with --banner also assets/image.jpg (needs Blender and ffmpeg)
bun run render:themes  # assets/themes/<name>.png, a mock pi session in each theme
bun run render:screens # assets/xrp.png, from a real pi (needs vhs)
bun run render:demo    # assets/demo.gif and demo.mp4: a real testnet payment (needs vhs and a model)
bun run test:workerd   # the readers and the MCP server on workerd, against the live APIs
```

Everything here needs Bun, not Node.js ([what runs where](docs/tech.md#runtimes)). In this repo `.mise.toml` installs the latest bun and the Pi version the types are pinned to (`mise install`).

What each check proves is in [docs/testing.md](docs/testing.md). If another skill source has a skill with the same name (`~/.agents/skills/xrpl-payments`), Pi keeps the first it finds and names the other when it starts.

## License

MIT. `skills/xrpl-agent-wallet`, `skills/xrpl-payments` and `skills/xrpl-trading` are copied from [XRPLF/xrpl-dev-portal](https://github.com/XRPLF/xrpl-dev-portal) and keep its MIT license, as `LICENSE` in each; the only change to them is `xrpl-agent-wallet`'s frontmatter description, shorter and only for standalone code (see `scripts/sync-official-skills.ts`).

The banner uses [Poly Haven](https://polyhaven.com)'s textures (CC0) and [NASA's moon map](https://svs.gsfc.nasa.gov/4720).

xrpler is an independent project. Pi is a trademark of Earendil Inc., and XRP is a trademark of the XRPL Foundation. This project is not affiliated with, endorsed by, or sponsored by Earendil Inc., Ripple or the XRPL Foundation.
