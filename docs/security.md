# Security

What xrpler protects, from whom, and what it refuses.

## The seed

- The extension takes `XRPL_SEED` out of Pi's environment when it loads, so the bash tool and the programs Pi starts do not inherit it, and no tool ever returns it. It is kept in memory for the process (it survives `/reload` and `/new`), never written to disk.
- Pi's own environment at startup stays readable by any process of your user, so the agent's bash tool can still reach it with `ps eww` (macOS) or `/proc/<pid>/environ` (Linux), even though xrpler removes it from what Pi passes on. A seed in an environment variable is therefore a hot wallet.
- Any XRPL key in a tool's result, a chat message or a file attached to one is replaced with `[XRPL seed hidden by xrpler]` before it is saved in the session or sent to the model; everything sent to the model is checked once more. Covered:
  - a seed, told by its checksum whatever stands next to it, as it is or in base64 or hex
  - Xaman's secret numbers, told by their check digits
  - a hex private key, a hex seed or a mnemonic, only next to a name such as `privateKey`, `master_key` or `mnemonic`
  - the value of `XRPL_SEED`, even mistyped, and its bytes in hex
- The genesis account's seed is public and left as it is.
- A tool call that contains the placeholder is blocked, since writing it back would destroy the real key. While a seed is held, so is a bash command that reads Pi's starting environment (`ps eww`, `/proc/<pid>/environ`).
- This guards against accidents, not against an agent that means to take a seed: a script that reads the environment itself, or a command that encrypts, splits or sends off a seed, is not stopped. Your own screen may show a key while a command runs, and the session file keeps the output of a `!` command. Other services' secrets are not covered.
- No keys, seeds or tokens go into the repo, skills or tests.

## Signing

- `xrpl_sign_and_submit` dry-runs the transaction on the node, fills `Fee`, `Sequence` and `LastLedgerSequence`, shows XRPLF's signing-ceremony preview (full addresses, XRP and drops, flags by name, rates as percent, MPT amounts in whole units, decoded memos with their type and format, hidden characters written out as codes, expiry, the dry run's result and what it moves for you, warnings) and signs only after you approve it in Pi. The question starts on No, so that an Enter meant for something else signs nothing. A transaction that cannot be encoded, or that the dry run finds malformed, is refused before you are asked; where the node offers no dry run, the preview warns that the outcome is unknown. Print mode (`pi -p`) has no way to ask, so it refuses.
- Mainnet signing is off unless Pi starts with `XRPLER_ALLOW_MAINNET=1`.
- xrpler signs no transaction that changes who controls an account (signer lists, regular keys, delegates, hooks, disabling the master key), and none whose contents the preview cannot show: a `Batch`, for its inner transactions, and Xahau's `Import`.
- For a multisigned transaction, the signer list and the signatures already present are checked first, including that each key may sign for the account it names. A loan's first signature is checked the same way before it is countersigned.
- An approval given after `LastLedgerSequence` has passed signs, hands on and submits nothing: xrpler says so, and a new request shows a fresh preview.
- A fee above 0.1 XRP, or above 2 XRP for the types that burn a reserve as their fee (such as `AccountDelete`), is refused before you are asked, for one signature and for several alike. The fee of a loan you only countersign is the other party's: it is shown, with a warning when it is high, and not capped.
- A transaction that could not succeed for lack of signatures or fee is refused before anyone signs it: a multisigned `Fee` below one base fee per signer on the list on top of the transaction's own, and a multisigned `LoanSet`, which also needs its counterparty.
- When a submission is cancelled, times out or loses its connection after sending, the error gives the hash and the last ledger it can still validate in. Look it up with `xrpl_tx` before sending again, or it could be paid twice.
- Every tool served over MCP (the list in `mcp/tools.ts`) only reads.

## Untrusted content

- Metadata and DID documents are the minter's claims: xrpler reads only known fields, strips control and bidi characters, caps sizes (512 KB metadata, 3 MB images), and fetches only public http(s) hosts, checking every redirect, never `file:`, localhost or private addresses. The `xrp-ledger.toml` of an account's Domain is read under the same rule. Names are looked up where the connection will look them up: the machine's own resolver in Pi and the stdio MCP server, DNS over HTTPS on workerd. Behind a proxy (`HTTPS_PROXY`, `HTTP_PROXY`) the proxy resolves names itself; a name this machine does not know is then checked over DNS over HTTPS, which the proxy may answer differently.

## Tax records

- They stay on the user's machine and are never served over MCP. What does leave it (addresses to public nodes, dates and assets to price sites, `xrpl_tax`'s answers to the model) is in [tax/rules.md](tax/rules.md) §1.

## MCP over HTTP

- `mcp/worker.ts` has no authentication or rate limit of its own. It is not deployed anywhere; put them in front before you do.
