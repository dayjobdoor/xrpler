# Changing readers

Readers fetch and parse; they are not Pi tools or TUI, and they also run on workerd.

- Web APIs only: no `node:*`, `Buffer`, `Bun` or bare `process`.
- Ask a ledger node through `clientFor` (or `nodeClient` for another URL) and name it with `rpcOf`, not `NETWORK_PRESETS`: they follow `XRPL_MAINNET_RPC` and ask again when a node behind the others lacks the pinned ledger.
- Use what is there: byte, env and fetch helpers in `extensions/runtime.ts`, exact decimals in `extensions/decimal.ts`, cleaning of strangers' text in `extensions/text.ts`.
- Import a new reader in `test/workerd/worker.ts`. `tsc -p test/workerd`, part of `bun run check`, types everything imported there without Node or Bun; `bun run test:workerd` calls it on workerd against the live APIs.
