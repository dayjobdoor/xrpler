import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type TxJson, XRPL_DEFINITIONS } from "xrp-dev/codec";
import { bytesToHex } from "xrp-dev/crypto";
import { currencyName } from "../extensions/text.ts";
import { definitionsOf } from "../extensions/wallet/ledger.ts";
import { formatPreview, preview } from "../extensions/wallet/preview.ts";

const network = "xrpl:devnet";

test("a Clawback's preview names whom the tokens are taken from as their holder", () => {
  const [issuer, holder] = ["rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J"];
  const amount = (TransactionType: string, account: string) => preview({ network, tx: { TransactionType, Account: issuer, Amount: { currency: "USD", issuer: account, value: "100" } } }).rows.find(([name]) => name === "Amount");
  expect(amount("Clawback", holder)).toEqual(["Amount", `100 USD  holder ${holder}`]);
  expect(amount("Payment", issuer)).toEqual(["Amount", `100 USD  issuer ${issuer}`]);
});

test("preview spells out what a vault or loan signer could misread", () => {
  const { rows, warnings } = preview({
    network,
    tx: { TransactionType: "VaultCreate", Account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", Asset: { currency: "XRP" }, VaultKind: 1, SubscriptionDate: 851215652, RedemptionDate: 853807652, Flags: 65536 },
  });
  expect(rows).toContainEqual(["Asset", "XRP"]);
  expect(rows).toContainEqual(["RedemptionDate", "2027-01-21T00:47:32.000Z (853807652)"]);
  expect(rows).toContainEqual(["Flags", "0x10000 (tfVaultPrivate)"]);
  expect(warnings.join()).toContain("cannot be withdrawn between");
  const loan = preview({ network, tx: { TransactionType: "LoanSet", Account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", LoanBrokerID: "D3".repeat(32), PrincipalRequested: "5000000", InterestRate: 10000 } });
  expect(loan.rows).toContainEqual(["InterestRate", "10% (10000)"]);
  expect(loan.rows).toContainEqual(["PrincipalRequested", "5000000 (in the vault's asset; drops if that is XRP)"]);
});

test("preview shows escrow and channel times and transfer rates in units", () => {
  const Account = "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J";
  const rows = (tx: TxJson) => preview({ network, tx: { Account, ...tx } }).rows;
  const escrow = rows({ TransactionType: "EscrowCreate", Amount: "1", Destination: Account, FinishAfter: 851215652, CancelAfter: 853807652 });
  expect(escrow).toContainEqual(["FinishAfter", "2026-12-22T00:47:32.000Z (851215652)"]);
  expect(escrow).toContainEqual(["CancelAfter", "2027-01-21T00:47:32.000Z (853807652)"]);
  expect(rows({ TransactionType: "PaymentChannelCreate", Amount: "1", Destination: Account, SettleDelay: 86400, PublicKey: "00" })).toContainEqual(["SettleDelay", "86400 s (1 days)"]);
  expect(rows({ TransactionType: "NFTokenMint", NFTokenTaxon: 0, TransferFee: 50000 })).toContainEqual(["TransferFee", "50% (50000)"]);
  expect(rows({ TransactionType: "AccountSet", TransferRate: 2_000_000_000 })).toContainEqual(["TransferRate", "100% fee (2000000000)"]);
  expect(rows({ TransactionType: "AccountSet", TransferRate: 1_005_000_000 })).toContainEqual(["TransferRate", "0.5% fee (1005000000)"]);
  expect(rows({ TransactionType: "AccountSet", TransferRate: 0 })).toContainEqual(["TransferRate", "no fee (0)"]);
});

describe("preview", () => {
  const Account = "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J";
  const hex = (text: string) => bytesToHex(new TextEncoder().encode(text));
  const row = (tx: TxJson, label: string, on: Parameters<typeof preview>[0]["network"] = network) => preview({ network: on, tx: { Account, ...tx } }).rows.find(([name]) => name === label)?.[1];

  test("shows XRP with drops, decoded currencies, flags by name, memos and expiry", () => {
    const shown = preview({
      network: "xrpl:testnet",
      ledgerIndex: 100,
      tx: {
        TransactionType: "Payment",
        Account: "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe",
        Destination: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh",
        DestinationTag: 7,
        Amount: { currency: "524C555344000000000000000000000000000000", issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", value: "5" },
        SendMax: "12500000",
        Fee: "12",
        Sequence: 3,
        LastLedgerSequence: 120,
        Flags: 0x00020000,
        Memos: [{ Memo: { MemoData: Buffer.from("thanks").toString("hex") } }],
      },
    });
    const text = formatPreview(shown);
    expect(text).toContain("To                 : rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh (tag 7)");
    expect(text).toContain("Amount             : 5 RLUSD  issuer rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De");
    expect(text).toContain("SendMax            : 12.5 XRP (12500000 drops)");
    expect(text).toContain("expires in ~20 ledgers, ~80 s");
    expect(text).toContain("0x20000 (tfPartialPayment)");
    expect(text).toContain('"thanks"');
    expect(shown.warnings).toEqual(["Partial payment: the destination may receive less than Amount."]);
  });

  test("warns about mainnet, a high fee and unknown flag bits", () => {
    const shown = preview({ network: "xrpl:mainnet", tx: { TransactionType: "AccountSet", Fee: "5000", Flags: 0x1 } });
    expect(shown.warnings).toEqual([
      "MAINNET: this moves real funds.",
      "Fee is 5000 drops, over 100: verify before signing.",
      "Unknown flag bits are set: verify before signing.",
    ]);
    expect(preview({ network: "xahau:mainnet", tx: { TransactionType: "AccountSet" } }).warnings).toEqual(["MAINNET: this moves real funds."]);
  });

  test("names the flags every type has, and shows a memo with control characters as binary", () => {
    const shown = preview({ network: "xrpl:testnet", tx: { TransactionType: "AccountSet", Flags: 0x80000000, Memos: [{ Memo: { MemoData: "0001" } }] } });
    expect(shown.rows).toContainEqual(["Flags", "0x80000000 (tfFullyCanonicalSig)"]);
    expect(shown.rows).toContainEqual(["Memos", "(binary, 2 bytes)"]);
    expect(shown.warnings).toEqual([]);
  });

  test("warnings are in the user's language, over rows that keep their English names", () => {
    const script = `import { formatPreview, preview } from ${JSON.stringify(join(import.meta.dir, "../extensions/wallet/preview.ts"))};
console.log(formatPreview(preview({ network: "xrpl:mainnet", tx: { TransactionType: "Payment", Amount: "1", Fee: "5000", Flags: 0x20000 } })));`;
    const { stdout } = Bun.spawnSync([process.execPath, "-e", script], { env: { ...process.env, XRPLER_LANG: "ja" }, stderr: "inherit" });
    const lines = stdout.toString().trimEnd().split("\n");
    expect(lines[0]).toMatch(/^Network +: xrpl:mainnet$/);
    expect(lines.filter((line) => line.startsWith("! "))).toEqual([
      "! MAINNET: 実際の資金が動きます。",
      "! 手数料が 5000 drops で、100 drops を超えています。署名の前に確かめてください。",
      "! 部分支払い: 宛先に届く額が Amount より少ないことがあります。",
    ]);
  });

  test("a currency's text that could pass for XRP or another code stays hex", () => {
    const hex = (text: string) => Buffer.from(text).toString("hex").toUpperCase().padEnd(40, "0");
    expect(currencyName(hex("RLUSD"))).toBe("RLUSD");
    expect(currencyName("0000000000000000000000000000000000000001")).toBe("0000000000000000000000000000000000000001");
    for (const text of ["XRP (1000000 drops)", "xrp", "XAHx", "USD", "A B"]) expect(currencyName(hex(text))).toBe(hex(text));
  });

  test("a node's text in the dry-run row and the warnings shows hidden characters by code", () => {
    expect(formatPreview({ rows: [["Dry run", "tecX\u001b[2J"]], warnings: ["bad\u202Eword\nnext"] })).toBe("Dry run : tecX\\u{1B}[2J\n! bad\\u{202E}word\\u{A}next");
  });

  test("every amount field the codec knows has its own row, never bare drops among the other fields", () => {
    for (const on of ["xrpl:devnet", "xahau:testnet"] as const) {
      const native = on === "xrpl:devnet" ? "XRP" : "XAH";
      const fields = [...(definitionsOf(on) ?? XRPL_DEFINITIONS).fieldByName.values()].filter(({ name, type }) => type === "Amount" && name !== "Fee");
      expect(fields.map(({ name }) => name)).toContain("NFTokenBrokerFee");
      for (const { name } of fields) {
        const { rows } = preview({ network: on, tx: { TransactionType: "Payment", Account, [name]: "5000000000" } });
        expect(rows).toContainEqual([name, `5000 ${native} (5000000000 drops)`]);
        expect(rows).toContainEqual(["Other fields", "—"]);
      }
    }
    const Amounts = [{ AmountEntry: { Amount: "2500000" } }, { AmountEntry: { Amount: { currency: "USD", issuer: Account, value: "3" } } }];
    expect(row({ TransactionType: "Remit", Amounts }, "Amounts", "xahau:testnet")).toBe(`2.5 XAH (2500000 drops), 3 USD  issuer ${Account}`);
  });

  test("an issuance's own cap counts in its own scale", () => {
    expect(row({ TransactionType: "MPTokenIssuanceCreate", MaximumAmount: "12345", AssetScale: 2 }, "MaximumAmount")).toBe("123.45");
  });

  test("names the flags of NFTs, channels and Xahau's types, and says which way an NFT offer goes", () => {
    const sell = preview({ network, tx: { TransactionType: "NFTokenCreateOffer", Account, Amount: "1", Flags: 1 } });
    expect(sell.rows).toContainEqual(["Flags", "0x1 (tfSellNFToken)"]);
    expect(sell.rows).toContainEqual(["NFT offer", "SELL: From gives the NFT and receives Amount"]);
    expect(sell.warnings).toEqual([]);
    expect(row({ TransactionType: "NFTokenCreateOffer", Amount: "1" }, "NFT offer")).toBe("BUY: From pays Amount and receives the NFT");
    expect(row({ TransactionType: "PaymentChannelClaim", Flags: 0x20000 }, "Flags")).toBe("0x20000 (tfClose)");
    expect(row({ TransactionType: "URITokenMint", Flags: 1 }, "Flags", "xahau:testnet")).toBe("0x1 (tfBurnable)");
  });

  test("names account flags as the network numbers them, and warns when one cannot be undone", () => {
    const set = (SetFlag: number, on: "xrpl:devnet" | "xahau:testnet") => {
      const { rows, warnings } = preview({ network: on, tx: { TransactionType: "AccountSet", Account, SetFlag } });
      return [rows.find(([label]) => label === "SetFlag")![1], warnings.some((w) => w.includes("cannot be undone"))];
    };
    expect(set(6, "xrpl:devnet")).toEqual(["asfNoFreeze (6)", true]);
    expect(set(16, "xrpl:devnet")).toEqual(["asfAllowTrustLineClawback (16)", true]);
    expect(set(17, "xrpl:devnet")).toEqual(["asfAllowTrustLineLocking (17)", false]);
    expect(set(16, "xahau:testnet")).toEqual(["asfDisallowIncomingRemit (16)", false]);
    expect(set(17, "xahau:testnet")).toEqual(["asfAllowTrustLineClawback (17)", true]);
    expect(set(99, "xrpl:devnet")).toEqual(["unknown (99)", false]);
    const cleared = preview({ network, tx: { TransactionType: "AccountSet", Account, ClearFlag: 8 } });
    expect(cleared.rows).toContainEqual(["ClearFlag", "asfDefaultRipple (8)"]);
    expect(cleared.warnings).toEqual([]);
  });

  test("shows a memo's type and format, and hidden characters by code instead of raw", () => {
    const Memo = { MemoData: hex("pay\u202eevil\u200bx"), MemoType: hex("text/plain"), MemoFormat: hex("a\u2066b") };
    const shown = preview({ network, tx: { TransactionType: "Payment", Account, Destination: "r\u061cX\nTo : rY", Memos: [{ Memo }, { Memo: { MemoData: hex("\ufeffhi") } }], hash: "\u200d" } });
    expect(shown.rows).toContainEqual(["Memos", '"pay\\u{202E}evil\\u{200B}x" (type "text/plain", format "a\\u{2066}b"), "\\u{FEFF}hi"']);
    expect(shown.rows).toContainEqual(["To", "r\\u{61C}X\\u{A}To : rY"]);
    expect(shown.rows).toContainEqual(["Other fields", 'hash="\\u{200D}"']);
    expect(shown.warnings.join()).toContain("Hidden characters in To, Memos, Other fields");
    expect(formatPreview(shown).replaceAll("\n", "")).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });
});
