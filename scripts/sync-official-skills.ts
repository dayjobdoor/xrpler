// Copies XRPLF's agent skills (xrpl-dev-portal, MIT) into skills/ at one pinned commit. They are not edited here:
// change UPSTREAM_COMMIT and run `bun run sync:skills` to take a newer version, then read the diff.
// One exception: xrpl-agent-wallet's frontmatter description runs over pi's 1024-character limit, so pi warns at every
// start, and claims every signing, which in pi would bypass xrpl_sign_and_submit's approval. The sync swaps in
// SHORTER_DESCRIPTIONS and fails when the upstream text changes, forcing a fresh review.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const UPSTREAM_REPO = "XRPLF/xrpl-dev-portal";
const UPSTREAM_COMMIT = "5383abb4ac3bfafc91014c2a339e984c4e02585a";
const UPSTREAM_DIR = ".claude/skills/xrpl-skills";
const OFFICIAL_SKILLS = ["xrpl-agent-wallet", "xrpl-payments", "xrpl-trading"] as const;

/** The upstream `description:` block (sha256, through the frontmatter's end) and what replaces it; the body stays byte-identical. */
const SHORTER_DESCRIPTIONS: Record<string, { sha256: string; description: string }> = {
  "xrpl-agent-wallet/SKILL.md": {
    sha256: "366dcc2f2b4b0162fcfbaa6c48ce8edfb3e10992e9c69ea04cfc1da329dfbdbc",
    description: `description: >
  For standalone code the user runs themselves with its own key, outside pi's xrpler wallet: load, sign and submit XRP
  Ledger (XRPL) transactions from a script, service or bot. Owns that wallet's lifecycle: first-time generation (the
  seed goes to .env, never to chat), key loading, the signing ceremony, human confirmation and reliable submission. It
  does NOT construct transactions; a transactions skill or the developer provides the transaction object. Trigger on
  such code: wallet.sign, submitAndWait, xrpl.Wallet, a seed or secret being loaded, a tx_blob being produced, a
  script or bot that pays, or generating a testnet wallet for one. On OWS (Open Wallet Standard): "ows",
  "@open-wallet-standard", ows vault, passphrase or policy, "signing policy", "create api key for agent",
  "policy-gated signing". NOT for "send XRP" or "sign this transaction" in a session that has xrpl_sign_and_submit or
  xrpl_multisign: use those, where the user approves each transaction.
`,
  },
};

const tree = (await fetchJson(
  `https://api.github.com/repos/${UPSTREAM_REPO}/git/trees/${UPSTREAM_COMMIT}:${UPSTREAM_DIR}?recursive=1`,
)) as { tree: { path: string; type: string }[]; truncated: boolean };
if (tree.truncated) throw new Error("GitHub truncated the tree listing");
const license = await fetchBytes(`https://raw.githubusercontent.com/${UPSTREAM_REPO}/${UPSTREAM_COMMIT}/LICENSE`);

// Everything is fetched and checked before anything is deleted, so a failed run leaves skills/ as it was.
const fetched = new Map<string, Map<string, string | Uint8Array>>();
for (const skill of OFFICIAL_SKILLS) {
  const files = tree.tree.filter((entry) => entry.type === "blob" && entry.path.startsWith(`${skill}/`));
  if (!files.some((file) => file.path === `${skill}/SKILL.md`)) throw new Error(`${skill}/SKILL.md is not upstream`);
  const contents = new Map<string, string | Uint8Array>();
  for (const file of files) {
    const bytes = await fetchBytes(`https://raw.githubusercontent.com/${UPSTREAM_REPO}/${UPSTREAM_COMMIT}/${UPSTREAM_DIR}/${file.path}`);
    contents.set(file.path, shorten(file.path, bytes));
  }
  fetched.set(skill, contents);
}

for (const [skill, contents] of fetched) {
  rmSync(join("skills", skill), { recursive: true, force: true });
  for (const [path, content] of contents) {
    const out = join("skills", path);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, content);
  }
  writeFileSync(join("skills", skill, "LICENSE"), license);
  console.log(`${skill}: ${contents.size} files`);
}

function shorten(path: string, bytes: Uint8Array): string | Uint8Array {
  const swap = SHORTER_DESCRIPTIONS[path];
  if (!swap) return bytes;
  const text = new TextDecoder().decode(bytes);
  const [, head, old] = /^(---\n[\s\S]*?\n)(description:[\s\S]*?\n)(---\n)/.exec(text) ?? [];
  const found = old === undefined ? null : new Bun.CryptoHasher("sha256").update(old).digest("hex");
  if (head === undefined || old === undefined || found !== swap.sha256) {
    throw new Error(`${path}: upstream description changed (sha256 ${found}); review it and update SHORTER_DESCRIPTIONS`);
  }
  return head + swap.description + text.slice(head.length + old.length);
}

async function fetchJson(url: string): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await fetchBytes(url)));
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { headers: { "User-Agent": "xrpler-sync" }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.bytes();
}
