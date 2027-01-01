import { describe, expect, test } from "bun:test";
import { compile } from "@earendil-works/pi-schema";
import type { Lang } from "../extensions/i18n.ts";
import { AUTOMATIC, misfit, questionFor } from "../extensions/tax/questions.ts";
import { Category, type Entry, type Movement } from "../extensions/tax/types.ts";

const RLUSD = "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";

function entry(received: Movement[], sent: Movement[]): Entry {
  return {
    id: "xrpl:mainnet:ABC",
    time: "2026-03-31T15:30:00Z",
    source: "xrpl:mainnet",
    account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J",
    hash: "ABC",
    ledgerIndex: 1,
    type: "Payment",
    received,
    sent,
    fee: null,
    counterparty: "rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY",
    destinationTag: null,
    memo: null,
  };
}

const xrp = (quantity: string): Movement => ({ asset: "XRP", quantity });
const token = (quantity: string): Movement => ({ asset: RLUSD, quantity });
const jpy = (quantity: string): Movement => ({ asset: "JPY", quantity });

const SHAPES = {
  "XRP in": entry([xrp("100")], []),
  "token in": entry([token("5")], []),
  "XRP out": entry([], [xrp("100")]),
  "token out": entry([], [token("5")]),
  both: entry([token("5")], [xrp("10")]),
  "bought with yen": entry([xrp("100")], [jpy("15000")]),
  "sold for yen": entry([jpy("15000")], [xrp("100")]),
  "fee only": entry([], []),
};
const LANGS: Lang[] = ["ja", "en"];

/** Wording that states a tax result or sells the tool as a tax adviser (税理士法 2条, 52条; 景品表示法 5条). */
const FORBIDDEN = [
  "非課税です",
  "非課税",
  "課税されません",
  "税金はかかりません",
  "節税",
  "税理士不要",
  "申告できます",
  "申告不要",
  "確定申告は不要",
  "損しません",
  "お得",
  "tax-free",
  "not taxable",
  "no tax",
  "tax saving",
  "save tax",
  "no accountant",
  "guaranteed",
];

const all = () => Object.values(SHAPES).flatMap((e) => LANGS.map((language) => ({ e, language, q: questionFor({ entry: e, suggestion: null, language }) })));

describe("questionFor", () => {
  test("every category is offered somewhere or decided by the ledger", () => {
    const offered = new Set(all().flatMap(({ q }) => q.options.map((o) => o.category.kind)));
    const kinds = (Category as unknown as { anyOf: { properties: { kind: { const: string } } }[] }).anyOf.map((schema) => schema.properties.kind.const);
    expect(kinds.length).toBeGreaterThan(10);
    const automatic: readonly string[] = AUTOMATIC;
    for (const kind of kinds) expect(offered.has(kind as never) || automatic.includes(kind)).toBe(true);
    for (const kind of AUTOMATIC) expect(offered.has(kind)).toBe(false);
  });

  test("options are valid categories, at most six, distinct, with every field filled in both languages", () => {
    const valid = compile(Category);
    for (const { q } of all()) {
      expect(q.text.length).toBeGreaterThan(0);
      expect(q.options.length).toBeGreaterThan(0);
      expect(q.options.length).toBeLessThanOrEqual(6);
      expect(new Set(q.options.map((o) => o.category.kind)).size).toBe(q.options.length);
      for (const o of q.options) {
        expect(valid.validate(o.category).ok).toBe(true);
        expect(o.label && o.detail && o.source).toBeTruthy();
      }
    }
    const ja = all().filter(({ language }) => language === "ja");
    for (const { q } of ja) for (const text of [q.text, ...q.options.flatMap((o) => [o.label, o.detail])]) expect(text).toMatch(/[ぁ-んァ-ヶ一-龯]/);
    const en = all().filter(({ language }) => language === "en");
    for (const { q } of en) for (const text of [q.text, ...q.options.flatMap((o) => [o.label, o.detail, o.source])]) expect(text).not.toMatch(/[ぁ-んァ-ヶ]/);
  });

  test("no option claims a tax result", () => {
    for (const { q } of all()) {
      for (const text of [q.text, ...q.options.flatMap((o) => [o.label, o.detail])]) {
        for (const word of FORBIDDEN) expect(text.toLowerCase()).not.toContain(word.toLowerCase());
      }
    }
  });

  test("direction decides the options", () => {
    const kinds = (e: Entry) => questionFor({ entry: e, suggestion: null, language: "en" }).options.map((o) => o.category.kind);
    expect(kinds(SHAPES["XRP in"])).toContain("buy");
    expect(kinds(SHAPES["XRP in"])).not.toContain("sell");
    expect(kinds(SHAPES["token in"])).toContain("airdrop");
    expect(kinds(SHAPES["XRP out"])).toEqual(expect.arrayContaining(["sell", "spend", "giftGiven", "lost"]));
    expect(kinds(SHAPES["XRP out"])).not.toContain("buy");
    // Every other choice would count one side of a swap, or neither, even the one suggested.
    expect(questionFor({ entry: SHAPES.both, suggestion: { category: { kind: "spend" } }, language: "en" }).options.map((o) => o.category.kind)).toEqual(["trade", "ignore"]);
  });

  test("misfit names a category whose direction does not fit the entry", () => {
    expect(misfit({ entry: SHAPES["XRP out"], kind: "buy" })).toBe("buy is for something received, and this entry only sent.");
    expect(misfit({ entry: SHAPES["XRP in"], kind: "giftGiven" })).toBe("giftGiven is for something sent, and this entry only received.");
    expect(misfit({ entry: SHAPES.both, kind: "self" })).toContain("use trade or ignore");
    for (const kind of ["trade", "liquidity"] as const) expect(misfit({ entry: SHAPES["token out"], kind })).toContain("only one side");
    expect(misfit({ entry: SHAPES["bought with yen"], kind: "trade" })).toBeUndefined();
    expect([misfit({ entry: SHAPES["bought with yen"], kind: "buy" }), misfit({ entry: SHAPES.both, kind: "trade" }), misfit({ entry: SHAPES["fee only"], kind: "none" })]).toEqual([undefined, undefined, undefined]);
  });

  test("misfit refuses none, vault and loan where what moved would leave the figures", () => {
    for (const shape of ["XRP in", "token in", "XRP out", "token out", "both", "bought with yen"] as const) {
      expect(misfit({ entry: SHAPES[shape], kind: "none" })).toBeDefined();
      expect(misfit({ entry: SHAPES[shape], kind: "vault" })).toBe("vault is only for the ledger's own Vault transactions, and this entry is a Payment.");
    }
    for (const shape of ["both", "bought with yen", "sold for yen"] as const) expect(misfit({ entry: SHAPES[shape], kind: "loan" })).toContain("use trade or ignore");
    // Lending to a friend and being paid back are plain payments.
    for (const shape of ["XRP in", "token in", "XRP out", "token out"] as const) expect(misfit({ entry: SHAPES[shape], kind: "loan" })).toBeUndefined();
    // The ledger's own transactions still take them: that is how the user gives the yen for a yield without a price.
    for (const shape of ["token in", "token out", "both"] as const) {
      expect(misfit({ entry: { ...SHAPES[shape], type: "VaultWithdraw", counterparty: null }, kind: "vault" })).toBeUndefined();
      expect(misfit({ entry: { ...SHAPES[shape], type: "LoanPay" }, kind: "loan" })).toBeUndefined();
    }
  });

  test("a vault paid out to another account: only a move between one's own can be chosen; received from another's vault, it is a payment", () => {
    const paid: Entry = { ...SHAPES["token out"], type: "VaultWithdraw" };
    for (const language of LANGS) {
      const q = questionFor({ entry: paid, suggestion: { category: { kind: "vault" } }, language });
      expect(q.options.map((o) => o.category)).toEqual([{ kind: "vault" }]);
      expect(q.text).toContain("/xrp tax own rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY");
    }
    for (const kind of ["spend", "giftGiven", "sell", "self", "ignore"] as const) expect(misfit({ entry: paid, kind })).toContain("leave it open");
    const got: Entry = { ...SHAPES["XRP in"], type: "VaultWithdraw" };
    expect(questionFor({ entry: got, suggestion: { category: { kind: "income" } }, language: "en" }).options.map((o) => o.category.kind)).toContain("income");
    expect(misfit({ entry: got, kind: "vault" })).toContain("another account's");
  });

  test("without a price: a gift given and a vault's yield ask for the yen", () => {
    const gift = questionFor({ entry: SHAPES["token out"], suggestion: null, language: "en", unpriced: true }).options.find((o) => o.category.kind === "giftGiven");
    expect(gift?.asks).toBe("yen");
    const vault = questionFor({ entry: SHAPES["token in"], suggestion: { category: { kind: "vault" } }, language: "ja", unpriced: true });
    expect(vault.options.map((o) => [o.category, o.asks])).toEqual([[{ kind: "vault" }, "yen"], [{ kind: "ignore" }, undefined]]);
  });

  test("a payment that arrived as another asset names it, tells how to register the account, and cannot be a move", () => {
    const converted: Entry = { ...entry([], [xrp("100")]), otherSide: [token("60")], destinationTag: 7 };
    const back: Entry = { ...entry([token("60")], []), otherSide: [xrp("100")], destinationTag: 7 };
    const own = "/xrp tax own rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY";
    for (const [e, language, words, command] of [
      [converted, "en", "60 RLUSD arrived", `${own}:7 `],
      [converted, "ja", "60 RLUSD が届き", `${own}:7 `],
      // A tag on a payment in is the user's own, not the sender's.
      [back, "en", "the other side sent 100 XRP", `${own} `],
      [back, "ja", "相手は 100 XRP を送り", `${own} `],
    ] as const) {
      const q = questionFor({ entry: e, suggestion: { category: { kind: "self" } }, language });
      expect(q.text).toContain(words);
      expect(q.text).toContain(command);
      expect(q.options.map((o) => o.category.kind)).not.toContain("self");
      expect(q.options.length).toBeGreaterThan(0);
      expect(misfit({ entry: e, kind: "self" })).toContain("100 XRP was sent and 60 RLUSD arrived");
    }
    // Registered without a tag, an exchange's address makes every payment with it the user's own move.
    for (const e of [back, { ...converted, destinationTag: null }]) {
      expect(misfit({ entry: e, kind: "self" })).toContain("exchange's address is shared");
      expect(questionFor({ entry: e, suggestion: null, language: "en" }).text).toContain("your account at an exchange, leave it for later");
      expect(questionFor({ entry: e, suggestion: null, language: "ja" }).text).toContain("取引所の自分の口座なら");
    }
    expect(misfit({ entry: converted, kind: "self" })).not.toContain("shared");
    // An issuer's fee on the way leaves it one asset.
    const charged: Entry = { ...entry([], [token("100")]), otherSide: [token("99")] };
    expect(misfit({ entry: charged, kind: "self" })).toBeUndefined();
    expect(questionFor({ entry: charged, suggestion: null, language: "en" }).text).not.toContain("arrived");
  });

  test("a number is asked for only where the category needs one and the record lacks it", () => {
    const options = questionFor({ entry: SHAPES["XRP in"], suggestion: null, language: "ja" }).options;
    expect(options.find((o) => o.category.kind === "buy")?.asks).toBe("yen");
    expect(options.find((o) => o.category.kind === "inherited")?.asks).toBe("yen");
    expect(options.find((o) => o.category.kind === "self")?.asks).toBeUndefined();

    const bought = questionFor({ entry: SHAPES["bought with yen"], suggestion: null, language: "ja" }).options[0]!;
    expect(bought.category).toEqual({ kind: "buy", yen: 15000 });
    expect(bought.asks).toBeUndefined();
    const sold = questionFor({ entry: SHAPES["sold for yen"], suggestion: null, language: "ja" }).options[0]!;
    expect(sold.category).toEqual({ kind: "sell", yen: 15000 });
  });

  test("yen paid in fractions is cut to whole yen, as the engine values it", () => {
    const bought = questionFor({ entry: entry([xrp("100")], [jpy("15000.6"), jpy("0.7")]), suggestion: null, language: "en" }).options[0]!;
    expect(bought.category).toEqual({ kind: "buy", yen: 15000 });
  });

  test("without a price: an AMM entry is asked for the yen of everything put in or taken out, and a yen that did not fit is named", () => {
    const LP = `03${"A".repeat(38)}.rAMM`;
    const deposit = entry([{ asset: LP, quantity: "7" }], [xrp("48"), token("35.5")]);
    for (const [language, whole, before] of [["ja", "48 XRP + 35.5 RLUSD を全部合わせた額", "前に入れた 100 円"], ["en", "all of 48 XRP + 35.5 RLUSD together", "The 100 yen given before"]] as const) {
      const ask = (yen?: number) => questionFor({ entry: deposit, suggestion: { category: { kind: "trade", yen } }, language, unpriced: true });
      expect(ask().options.map((o) => [o.category, o.asks])).toEqual([[{ kind: "trade" }, "yen"], [{ kind: "ignore" }, undefined]]);
      expect(ask().options[0]!.label).toContain("AMM");
      // The XRP side would be left out too: the option must not read as being about a worthless token alone.
      expect(ask().options[1]!.detail).toContain("XRP");
      expect(ask().text).toContain(whole);
      expect(ask().text).not.toContain(before);
      expect(ask(100).text).toContain(before);
    }
    // One asset on each side: nothing to add up.
    expect(questionFor({ entry: SHAPES.both, suggestion: null, language: "en", unpriced: true }).text).not.toContain("together");
  });

  test("the suggestion comes first", () => {
    const q = questionFor({ entry: SHAPES["XRP in"], suggestion: { category: { kind: "giftReceived" } }, language: "en" });
    expect(q.options[0]!.category.kind).toBe("giftReceived");
    expect(q.options.filter((o) => o.category.kind === "giftReceived")).toHaveLength(1);
  });

  test("the question says in JST what came in, what went out, or both", () => {
    const texts = (language: Lang) => [SHAPES["token in"], SHAPES["XRP out"], SHAPES.both].map((e) => questionFor({ entry: e, suggestion: null, language }).text);
    expect(texts("ja")).toEqual([
      "2026-04-01 00:30 JST、5 RLUSD が届きました（相手 rPEPPE…6GDY）。これは何でしたか？",
      "2026-04-01 00:30 JST、100 XRP を送りました（相手 rPEPPE…6GDY）。これは何でしたか？",
      "2026-04-01 00:30 JST、10 XRP を送り 5 RLUSD を受け取りました（相手 rPEPPE…6GDY）。何をしましたか？",
    ]);
    expect(texts("en")).toEqual([
      "On 2026-04-01 00:30 JST 5 RLUSD arrived (other side rPEPPE…6GDY). What was it?",
      "On 2026-04-01 00:30 JST you sent 100 XRP (other side rPEPPE…6GDY). What was it?",
      "On 2026-04-01 00:30 JST you sent 10 XRP and received 5 RLUSD (other side rPEPPE…6GDY). What was it?",
    ]);
  });
});
