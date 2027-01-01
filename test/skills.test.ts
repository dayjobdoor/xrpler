import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { decode, encode, type TxJson } from "xrp-dev/codec";

// The original skills' ```ts blocks are code users copy: each must typecheck against the installed xrp-dev, run, and
// print a line starting with "OK". A block whose first line is `// live:` reaches a public network; it runs only with
// XRPLER_LIVE=1 so the default check stays offline.
const root = resolve(import.meta.dir, "..");
const ORIGINAL_WITH_CODE = ["xrp-dev"];
const live = process.env.XRPLER_LIVE === "1";
const work = mkdtempSync(join(root, "test/.snippets-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

test("xrpl-defi: every example transaction encodes, so its fields and values are ones the ledger knows", () => {
  const body = readFileSync(join(root, "skills/xrpl-defi/SKILL.md"), "utf8");
  const types = [...body.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => {
    const tx = JSON.parse(match[1]!) as TxJson;
    return (decode(encode({ ...tx, Fee: "10", Sequence: 1 })) as TxJson).TransactionType;
  });
  expect(types).toEqual(["OfferCreate", "AMMDeposit", "VaultCreate", "VaultDeposit", "LoanBrokerSet", "LoanBrokerCoverDeposit", "LoanSet", "LoanPay"]);
});

describe("numbers users copy from the xrpl-knowledge pages", () => {
  const pages = join(root, "skills/xrpl-knowledge/references");
  const read = (page: string) => readFileSync(join(pages, page), "utf8");

  test("every setting and flag printed beside its name has the ledger's value", () => {
    const text = readdirSync(pages).map(read).join("\n");
    const printed = [
      ...[...text.matchAll(/`SetFlag: (\d+)`\W*`(asf\w+)`/g)].map(([, value, name]) => `${name} ${value}`),
      ...[...text.matchAll(/\b(\d+): that is `(asf\w+)`/g)].map(([, value, name]) => `${name} ${value}`),
      ...[...text.matchAll(/`(asf\w+)` \((\d+)\)/g)].map(([, name, value]) => `${name} ${value}`),
      ...[...text.matchAll(/`(tf\w+)`(?:,| \()\s*(0x[0-9A-Fa-f]{8}|\d{5,})/g)].map(([, name, value]) => `${name} ${Number(value)}`),
      ...[...text.matchAll(/(0x[0-9A-Fa-f]{8})\b[^\n]*\/[/*] (tf\w+)/g)].map(([, value, name]) => `${name} ${Number(value)}`),
    ];
    // By xrpl.org and server_definitions. asfDisableMaster (4) in the place of asfDepositAuth (9) would cost the account.
    expect([...new Set(printed)].sort()).toEqual([
      "asfDepositAuth 9",
      "asfDisableMaster 4",
      "asfDisallowIncomingCheck 13",
      "asfDisallowIncomingNFTokenOffer 12",
      "asfDisallowIncomingPayChan 14",
      "asfDisallowIncomingTrustline 15",
      "asfTshCollect 11",
      "tfAllOrNothing 65536",
      "tfClearNoRipple 262144",
      "tfClose 131072",
      "tfInnerBatchTxn 1073741824",
      "tfPartialPayment 131072",
      "tfSetNoRipple 131072",
    ]);
  });

  test("the swap's Batch encodes as printed: all or nothing, each side paying the other", () => {
    const [alice, bob] = [{ address: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh" }, { address: "r33SNW2rSBkXGmn84FSKSY4RG4FJ7fUVhk" }];
    const source = read("transactions.md").match(/const inner = [\s\S]*?\n};\n/)![0];
    const build = new Function("alice", "bob", "currency", "issuer", `${new Bun.Transpiler({ loader: "ts" }).transformSync(source)}; return batch;`);
    const batch = build(alice, bob, "USD", "rhtt8Xz7saSyb2Kty8zH5DP3NUwEdm1Xij") as TxJson;
    // autofill, not the page, adds these.
    const filled = { ...batch, Fee: "60", Sequence: 1 };
    expect(decode(encode(filled))).toMatchObject({
      TransactionType: "Batch",
      Account: alice.address,
      Flags: 65536,
      RawTransactions: [
        { RawTransaction: { TransactionType: "Payment", Account: alice.address, Destination: bob.address, Amount: "10000000", Flags: 1073741824 } },
        { RawTransaction: { TransactionType: "Payment", Account: bob.address, Destination: alice.address, Amount: { currency: "USD", value: "5" }, Flags: 1073741824 } },
      ],
    });
  });
});

for (const skill of ORIGINAL_WITH_CODE) {
  const body = readFileSync(join(root, "skills", skill, "SKILL.md"), "utf8");
  const blocks = [...body.matchAll(/```ts\n([\s\S]*?)```/g)].map((match) => match[1]!);

  describe(`${skill} snippets`, () => {
    test("has code blocks", () => expect(blocks.length).toBeGreaterThan(0));

    blocks.forEach((source, i) => {
      const isLive = source.startsWith("// live:");
      test.skipIf(isLive && !live)(`block ${i + 1}${isLive ? " (live)" : ""} typechecks and runs`, () => {
        const dir = join(work, `${skill}-${i + 1}`);
        mkdirSync(dir);
        writeFileSync(join(dir, "snippet.ts"), source);
        writeFileSync(
          join(dir, "tsconfig.json"),
          JSON.stringify({
            compilerOptions: { target: "ES2023", module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true, skipLibCheck: true, types: ["bun"] },
            files: ["snippet.ts"],
          }),
        );
        const tsc = spawnSync("bunx", ["tsc", "-p", "tsconfig.json"], { cwd: dir, encoding: "utf8" });
        expect(tsc.stdout + tsc.stderr).toBe("");
        const run = spawnSync("bun", ["snippet.ts"], { cwd: dir, encoding: "utf8", timeout: 120_000 });
        expect(run.stderr).toBe("");
        expect(run.status).toBe(0);
        expect(run.stdout).toMatch(/^OK /m);
      }, 150_000);
    });
  });
}

// The knowledge pages show the libraries users ask about, which xrpler itself does not depend on.
const PAGE_LIBRARIES = ["xrpl@6.0.0", "xumm-sdk@1.11.2", "@interledger/open-payments@7.4.1", "@types/node@24"];
test.skipIf(!live)("live: every TypeScript program on the xrpl-knowledge pages typechecks against the package it names", () => {
  const dir = mkdtempSync(join(tmpdir(), "xrpler-pages-"));
  try {
    const pages = join(root, "skills/xrpl-knowledge/references");
    const files = readdirSync(pages).sort().flatMap((page) =>
      [...readFileSync(join(pages, page), "utf8").matchAll(/```ts\n([\s\S]*?)```/g)].filter(([, source]) => /^import /m.test(source!)).map(([, source], i) => {
        const file = `${page.replace(".md", "")}-${i + 1}.ts`;
        writeFileSync(join(dir, file), source!);
        return file;
      }),
    );
    expect(files).toEqual(["api-1.ts", "ledger-1.ts", "open-payments-1.ts", "open-payments-2.ts", "transactions-1.ts", "wallet-connect-1.ts"]);
    // What transactions.md's block takes as given: two wallets, a connected client and a token.
    writeFileSync(join(dir, "given.d.ts"), 'declare const alice: import("xrpl").Wallet, bob: import("xrpl").Wallet, client: import("xrpl").Client, currency: string, issuer: string;');
    writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2023", module: "NodeNext", strict: true, noEmit: true, skipLibCheck: true, types: ["node"] }, files: ["given.d.ts", ...files] }));
    // --ignore-scripts: nothing of these packages runs here, their types are all that is read.
    const install = spawnSync("bun", ["add", "--ignore-scripts", ...PAGE_LIBRARIES], { cwd: dir, encoding: "utf8" });
    expect([install.status, install.status ? install.stderr : ""]).toEqual([0, ""]);
    const tsc = spawnSync(join(root, "node_modules/.bin/tsc"), ["-p", "tsconfig.json"], { cwd: dir, encoding: "utf8" });
    expect(tsc.stdout + tsc.stderr).toBe("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 180_000);
