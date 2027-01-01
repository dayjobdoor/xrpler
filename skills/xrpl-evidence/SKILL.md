---
name: xrpl-evidence
description: "Answer questions about XRPL or Xahau transaction types, fields, flags, ledger entries, amendments and XLS standards with cited evidence: which source proves which kind of claim (XLS permalink, xrpl.org page, a live node's answer with ledger index, xrpld/xahaud source permalink), how to state uncertainty, and the answer format with a Sources list. Use whenever an answer states a protocol fact, says something exists or is enabled on a network, quotes an XLS, or explains what a transaction did."
---

# xrpl-evidence

Every factual claim about a transaction type, field, flag, ledger entry, amendment, XLS standard or a specific transaction cites a source you read in this session. Memory is not a source: XRPL and Xahau change every release.

**"How does X work?" starts elsewhere**: read [ledger.md](../xrpl-knowledge/references/ledger.md) in skill `xrpl-knowledge` first. It was checked against xrpld's source and links it; cite the link. Come back here for what it does not cover, for proof the user asks for, and for whether something is enabled now.

## Which source proves what

| Claim | Evidence | How |
|---|---|---|
| What an XLS specifies, its status (Draft, Final, ...) | XLS permalink at a commit | Tool `xrpl_xls` (`xls: "30"`, or `query`). Cite `linesPermalink` or a `toc` permalink for the lines you used |
| How a feature, field, flag or error code behaves for users | xrpl.org page | MCP `xrpl-docs`: `search_documentation`, then `read_documentation` / `read_sections`. Cite the page URL |
| X exists on network N (transaction type, ledger entry, field) | Node answer | Tool `xrpl_definitions` with `name`; cite node URL, build version, validated ledger index |
| Amendment A is enabled on network N | Node answer | `xrpl_definitions` amendments list (from `feature`). "Unknown" means the node did not answer `feature`, or the list of retired amendments could not be read from GitHub: ask again later, never report it as not enabled |
| XRPL and Xahau differ in X | Two node answers | `xrpl_definitions` with `network` and `compare` |
| What a transaction did | Node answer | Tool `xrpl_tx` with the hash: result, validated ledger index, `delivered_amount`, explorer link |
| How the server implements or gates a type | Source permalink | Tool `xrpl_source` (deferred; search for it): `transactions.macro#L…`, transactor files (or that the macro does not tell them), gating amendment, at the release the mainnet node runs |

Outside pi these four tools do not exist (the `xrpler` MCP server has others): read the XLS at `https://raw.githubusercontent.com/XRPLF/XRPL-Standards/<commit>/<path>`, and POST `{"method":"server_definitions"}`, `server_info`, `feature` or `tx` (`api_version: 2`) to the network's JSON-RPC URL, citing the URL and `validated_ledger.seq`.

## Rules

1. **Existence is not enablement.** A type in `server_definitions` is only known to the node's code (Xahau's lists `AMMCreate`). Say it is usable only when its amendment is enabled on that network, or when it needs none.
2. **Spec is not ledger.** An XLS (even `Final`) describes a design; whether it runs on a network comes from `xrpl_definitions`. Draft and Stagnant specs may never ship.
3. **Final means validated.** A transaction's result counts only from a validated ledger; name the ledger index. "Not found" on a node with limited history proves nothing.
4. **Say what you could not check.** When no source answered, write "not verified" and what you tried; never fill the gap from memory. When sources disagree, show both and prefer the live node for the current state, the XLS for intent, the source for exact behavior.
5. **Name the network** (`xrpl:mainnet`, `xahau:mainnet`, ...) on every live fact, and the time read when it may change.

## Answer format

Answer first, each claim followed by a bracketed number. End with:

```
Sources
[1] XLS-30 Automated Market Maker (Final), XRPLF/XRPL-Standards@e3464b6, L130-L180: https://github.com/XRPLF/XRPL-Standards/blob/<commit>/XLS-0030-automated-market-maker/README.md?plain=1#L130-L180
[2] xrpl:mainnet node https://xrplcluster.com/, xrpld 3.5.0, validated ledger 109145380: server_definitions
[3] https://xrpl.org/docs/references/protocol/transactions/types/ammcreate
```

Mark anything unverified in the answer itself, not only in the list.
