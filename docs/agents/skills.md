# Changing skills

## XRPLF's skills

`skills/xrpl-agent-wallet`, `skills/xrpl-payments` and `skills/xrpl-trading` are never edited by hand.

- To take a newer version, change `UPSTREAM_COMMIT` in `scripts/sync-official-skills.ts`, run `bun run sync:skills`, then read the diff.
- The one change to them is `xrpl-agent-wallet`'s shorter frontmatter description: upstream's is over Pi's 1024 limit, and claims every signing, which in Pi belongs to `xrpl_sign_and_submit`. The sync script applies it, and fails when upstream's description changes.

## Our own

- XRPL code in the extensions and in `skills/xrp-dev` uses xrp-dev, at the version in `package.json`.
- The pages of `skills/xrpl-knowledge` answer users who have another library, so they show xrpl.js, xrpl-py and other SDKs. Name the version, and say what the code was run against. Their TypeScript programs (blocks with an `import`) must typecheck against those packages: `bun run test:live` installs them in a temporary folder (`test/skills.test.ts`).
- Every ```` ```ts ```` block in `skills/xrp-dev` must typecheck and run (`test/skills.test.ts`). Mark a block that needs the network with a first line `// live:`, and run `bun run test:live`.
