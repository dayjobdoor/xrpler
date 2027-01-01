import type { Lang } from "../i18n.ts";
import { shorten } from "../text.ts";
import { jstDateTime } from "./time.ts";
import { type Category, changedOnTheWay, type Entry, isLpToken, type Message, type Movement, paidOutOfVault } from "./types.ts";

// What to ask about an entry only the user can explain. Options say what happened in everyday words, never how it is
// taxed: telling someone how their own transaction is taxed is 税務相談 (税理士法 2条1項3号, 52条). Each option shows
// the FAQ or law it rests on, so the user can read it there.

/** A category that can hold a yen amount. */
export type YenCategory = Category extends infer C ? (C extends unknown ? ("yen" extends keyof C ? C : never) : never) : never;

export type Option = { label: string; detail: string; source: string } & (
  | { category: Category; asks?: undefined }
  /**
   * `buy`, `sell` and `inherited` carry yen 0 until the user gives the number `asks` names. "yen": the category needs
   * the yen amount; "optionalYen": a known amount replaces the market value, when there is one.
   */
  | { category: YenCategory; asks: "yen" | "optionalYen" }
);

export interface Question {
  text: string;
  options: Option[];
}

type Kind = Category["kind"];
const YEN_KINDS = new Set<Kind>(["trade", "vault", "loan", "buy", "sell", "spend", "income", "giftReceived", "inherited", "giftGiven"] satisfies YenCategory["kind"][]);
const takesYen = (kind: Kind): kind is YenCategory["kind"] => YEN_KINDS.has(kind);

/** Categories no question offers: they follow from the ledger (suggest.ts decides them, sure). An AMM entry without a price is asked about as a `trade` (AMM below). */
export const AUTOMATIC = ["liquidity", "vault", "loan", "none"] as const satisfies readonly Kind[];

const CHOICES: Record<Exclude<Kind, (typeof AUTOMATIC)[number]>, { label: Message; detail: Message; source: Message; asks?: "yen" | "optionalYen" }> = {
  self: {
    label: { ja: "自分の別のウォレット・取引所の口座との移動", en: "Moved between my own wallets or exchange accounts" },
    detail: { ja: "相手も自分のもの（別のアドレスや取引所の自分の口座）でした。", en: "The other side was mine too: another address or my own exchange account." },
    source: { ja: "国税庁FAQ 2-9（移入・移出数量）", en: "NTA FAQ 2-9 (transfers in and out)" },
  },
  buy: {
    label: { ja: "円で買ったものが届いた", en: "Bought it with yen and it arrived here" },
    detail: { ja: "取引所や人から円で買い、ここに送ってもらいました。払った円の額を入れます。その取引所の記録を取り込んだなら、購入はもう数えてあるので「自分の…との移動」を選びます。", en: "I bought it with yen from an exchange or a person and had it sent here. Enter the yen paid. If that exchange's records are imported, the purchase is counted already: choose the move between your own accounts." },
    source: { ja: "国税庁FAQ 1-5①", en: "NTA FAQ 1-5 (1)" },
    asks: "yen",
  },
  sell: {
    label: { ja: "売って円を受け取った", en: "Sold it and got yen" },
    detail: { ja: "取引所や人に送り、代わりに円を受け取りました。受け取った円の額を入れます。", en: "I sent it to an exchange or a person and got yen for it. Enter the yen received." },
    source: { ja: "国税庁FAQ 1-1", en: "NTA FAQ 1-1" },
    asks: "yen",
  },
  spend: {
    label: { ja: "買い物やサービスの支払に使った", en: "Paid for goods or a service with it" },
    detail: { ja: "品物やサービスの代金として送りました。値段が分かれば円で入れます。", en: "I sent it as the price of something. Enter the price in yen if known." },
    source: { ja: "国税庁FAQ 1-2", en: "NTA FAQ 1-2" },
    asks: "optionalYen",
  },
  income: {
    label: { ja: "代金・報酬・給料として受け取った", en: "Received it as payment, a reward or wages" },
    detail: { ja: "売った物の代金、仕事の報酬、給料、利息などとして届きました。", en: "It came as payment for something I sold, for work, as wages, or as interest." },
    source: { ja: "国税庁FAQ 1-7、5-1", en: "NTA FAQ 1-7, 5-1" },
    asks: "optionalYen",
  },
  trade: {
    label: { ja: "人や店と別の暗号資産に交換した", en: "Swapped it with a person or shop for another crypto-asset" },
    detail: { ja: "送ったものの代わりに、別の銘柄を受け取りました。", en: "I got a different asset back for what I sent." },
    source: { ja: "国税庁FAQ 1-3", en: "NTA FAQ 1-3" },
  },
  airdrop: {
    label: { ja: "エアドロップ（無料の配布）で届いた", en: "It came as an airdrop (handed out for free)" },
    detail: { ja: "申し込みや支払なしに、発行者などから配られました。", en: "The issuer or someone else handed it out without my paying for it." },
    source: { ja: "rules.md D（国税庁FAQに項目なし）", en: "rules.md D (no NTA FAQ item)" },
  },
  split: {
    label: { ja: "分裂（フォーク）で新しく付与された", en: "Granted when a chain or token split (fork)" },
    detail: { ja: "持っていた銘柄の分裂に伴って、新しい銘柄が付与されました。", en: "A new asset was granted because one I held split." },
    source: { ja: "国税庁FAQ 1-6", en: "NTA FAQ 1-6" },
  },
  giftReceived: {
    label: { ja: "もらった（贈与）", en: "Received it as a gift" },
    detail: { ja: "家族や知人などから、お金を払わずに受け取りました。", en: "Family, a friend or someone else gave it to me without payment." },
    source: { ja: "国税庁FAQ 1-5③、4-1", en: "NTA FAQ 1-5 (3), 4-1" },
    asks: "optionalYen",
  },
  inherited: {
    label: { ja: "相続・遺贈で受け取った", en: "Inherited it" },
    detail: { ja: "亡くなった人から受け継ぎました。その人の取得価額（円）を入れます。", en: "It passed to me from someone who died. Enter that person's cost in yen." },
    source: { ja: "国税庁FAQ 1-5④", en: "NTA FAQ 1-5 (4)" },
    asks: "yen",
  },
  giftGiven: {
    label: { ja: "人にあげた（贈与・寄附）", en: "Gave it away (gift or donation)" },
    detail: { ja: "家族・知人・団体などに、代金を受け取らずに送りました。", en: "I sent it to family, a friend or an organisation without getting anything back." },
    source: { ja: "国税庁FAQ 2-10、1-4", en: "NTA FAQ 2-10, 1-4" },
  },
  lost: {
    label: { ja: "盗まれた・送り先を間違えて戻らない", en: "Stolen, or sent to a wrong address and not coming back" },
    detail: { ja: "自分の意思によらない送金や、取り戻せない誤送金でした。", en: "It left without my consent, or went to a wrong address for good." },
    source: { ja: "rules.md「lost」（国税庁FAQに項目なし）", en: "rules.md \"lost\" (no NTA FAQ item)" },
  },
  ignore: {
    label: { ja: "価値のないトークン（迷惑な配布など）", en: "A worthless token (spam and the like)" },
    detail: { ja: "売ることも交換することもできないトークンでした。", en: "A token that cannot be sold or exchanged for anything." },
    source: { ja: "国税庁タックスアンサー No.1525-2", en: "NTA Tax Answer No.1525-2" },
  },
};

/** How `trade` reads for an LP token; the engine books it as the `liquidity` setting says. */
const AMM: Pick<(typeof CHOICES)["trade"], "label" | "detail" | "source"> = {
  label: { ja: "AMM（流動性プール）に預けた・引き出した", en: "Put into or taken out of an AMM pool" },
  detail: { ja: "LP トークンと引き換えに出し入れした資産を、全部合わせた円の額を入れます。", en: "Enter the yen for all the assets that went in or came out for the LP tokens, together." },
  source: { ja: "rules.md §3 liquidity（国税庁FAQに項目なし）", en: "rules.md §3 liquidity (no NTA FAQ item)" },
};

/** How `ignore` reads when something was both sent and received: it drops both sides, not only a worthless token. */
const IGNORE_BOTH: Pick<(typeof CHOICES)["ignore"], "label" | "detail"> = {
  label: { ja: "この取引をまるごと計算に入れない", en: "Leave this whole transaction out" },
  detail: {
    ja: "価値のないトークンだけの取引のときに選びます。XRP など値段のある資産も動いていると、その増減も数えないので、残高が実際とずれます。",
    en: "For a transaction of worthless tokens only. If XRP or anything else with a price moved too, that is not counted either, and the holdings will differ from the real ones.",
  },
};

/** A vault or loan whose yield has no price: the user gives its yen. */
const POSITION: Pick<(typeof CHOICES)["trade"], "label" | "detail" | "source"> = {
  label: { ja: "Vault や貸し借りから、元本を超えて戻ってきた", en: "More than the principal came back from a vault or a loan" },
  detail: {
    ja: "元本を超えて戻ってきた分（利息など）の円の額を入れます。借りた側として利息を払ったときは、払った分の円の額です。",
    en: "Enter the yen for what came back beyond the principal (interest and the like); as a borrower paying interest, the yen for what was paid beyond it.",
  },
  source: { ja: "rules.md §4 vault・loan、国税庁FAQ 1-7", en: "rules.md §4 vault and loan, NTA FAQ 1-7" },
};

type Asked = keyof typeof CHOICES;

const RECEIVING = new Set<Kind>(["buy", "income", "airdrop", "split", "giftReceived", "inherited"]);
const SENDING = new Set<Kind>(["sell", "spend", "giftGiven", "lost"]);
const BOTH_SIDES = new Set<Kind>(["trade", "ignore", "liquidity", "vault", "loan"]);
/**
 * Why `kind` cannot be what `entry` was, or undefined when it can: a category that books one side would drop the other,
 * and `none`, or `vault` and `loan` where nothing of the kind happened, would take what moved out of the figures. A loan
 * between two people is a plain payment each way (docs rules.md O), so only one that is also an exchange is refused.
 */
export function misfit({ entry, kind }: { entry: Entry; kind: Kind }): string | undefined {
  const received = entry.received.some((m) => m.asset !== JPY);
  const sent = entry.sent.some((m) => m.asset !== JPY);
  if (kind === "vault" && !entry.type.startsWith("Vault")) return `vault is only for the ledger's own Vault transactions, and this entry is a ${entry.type}.`;
  if (paidOutOfVault(entry)) {
    if (sent && kind !== "vault") return `${kind} would book the vault's shares, not the coins paid out. If the other account is the user's own, use vault; a payment to someone else has no rule (docs rules.md Q), so leave it open.`;
    if (received && kind === "vault") return "vault is for the user's own vault, and these coins came out of another account's: use self if that account is the user's too, else what the payment was for.";
  }
  if (kind === "loan" && !entry.type.startsWith("Loan") && entry.received.length && entry.sent.length) return "loan is for coins lent, borrowed or paid back, and in this entry something came in return: use trade or ignore.";
  if (kind === "self" && !(received && sent) && changedOnTheWay(entry)) {
    const [left, arrived] = bothEnds(entry);
    return `self is for one asset moving between the user's own accounts, and here ${left} was sent and ${arrived} arrived: neither would be counted. If the other account is the user's own, they register it with ${ownCommand(entry)} and it is counted as the exchange it was; where the entry already has another answer, that one still wins, so after registering store \`trade\`. ${hasOwnTag(entry) ? "" : "Not for their account at an exchange: an exchange's address is shared, and registering it makes every payment with it a move of their own. No answer counts that case right, so leave the entry open. "}If the other account is not theirs, store the option of \`questions\` that fits.`;
  }
  if (received && sent) return BOTH_SIDES.has(kind) ? undefined : `${kind} would count only one side of an entry that both sent and received, or neither: use trade or ignore.`;
  if (kind === "none" && (entry.received.length || entry.sent.length)) return "none is for an entry with nothing but a fee, and in this one something moved.";
  // Under `hold`, an LP token that only left would count as a withdrawal of nothing: a loss of its whole cost.
  if ((kind === "trade" || kind === "liquidity") && !(entry.received.length && entry.sent.length)) return `${kind} needs something received and something sent, and this entry has only one side.`;
  if (received && SENDING.has(kind)) return `${kind} is for something sent, and this entry only received.`;
  if (sent && RECEIVING.has(kind)) return `${kind} is for something received, and this entry only sent.`;
  return undefined;
}

// Likeliest first. A token that just shows up is more often an airdrop or spam than a purchase; XRP more often comes
// from the user's own exchange account.
const RECEIVED_XRP: Asked[] = ["self", "buy", "income", "giftReceived", "airdrop", "inherited"];
const RECEIVED_TOKEN: Asked[] = ["self", "airdrop", "income", "giftReceived", "split", "ignore"];
const SENT_XRP: Asked[] = ["self", "sell", "spend", "giftGiven", "lost"];
const SENT_TOKEN: Asked[] = ["self", "sell", "spend", "giftGiven", "lost", "ignore"];
const BOTH: Asked[] = ["trade", "ignore"];
const MAX_OPTIONS = 6;

const NATIVE = new Set(["XRP", "XAH"]);
const JPY = "JPY";

/** Categories whose yen can only be a market value: no use where none was found. */
const NEEDS_MARKET = new Set<Asked>(["airdrop"]);

/**
 * `unpriced`: no market value was found, so every option that has one asks for the yen instead. A `suggestion` that already
 * holds a yen is then an answer the engine could not use. `setAside`: a stored `self` it does not use (`selfDropsValue`).
 */
export function questionFor({ entry, suggestion, language, unpriced = false, setAside = false }: { entry: Entry; suggestion: { category: Category } | null; language: Lang; unpriced?: boolean; setAside?: boolean }): Question {
  const received = entry.received.filter((m) => m.asset !== JPY);
  const sent = entry.sent.filter((m) => m.asset !== JPY);
  const yenIn = yenOf(entry.received);
  const yenOut = yenOf(entry.sent);

  if (sent.length && paidOutOfVault(entry)) return vaultPaidOut({ entry, language });

  let kinds: Asked[];
  if (received.length && !sent.length) kinds = yenOut === null ? (received.every(isNative) ? RECEIVED_XRP : RECEIVED_TOKEN) : ["buy", ...RECEIVED_XRP];
  else if (sent.length && !received.length) kinds = yenIn === null ? (sent.every(isNative) ? SENT_XRP : SENT_TOKEN) : ["sell", ...SENT_XRP];
  else kinds = BOTH;
  // The other options would count only one side of it.
  const amm = received.length > 0 && sent.length > 0 && [...received, ...sent].some(({ asset }) => isLpToken(asset));
  if (amm) kinds = ["trade"];

  const suggested = suggestion?.category.kind;
  if (suggested && suggested in CHOICES) kinds = [suggested as Asked, ...kinds];
  if (unpriced) kinds = [...kinds.filter((kind) => !NEEDS_MARKET.has(kind)), "ignore"];
  kinds = [...new Set(kinds)].filter((kind) => !misfit({ entry, kind })).slice(0, MAX_OPTIONS);

  const given = suggestion && "yen" in suggestion.category ? suggestion.category.yen : undefined;
  const text = `${unpriced ? unpricedNote({ received, sent, given, language }) : ""}${setAside ? SET_ASIDE[language] : ""}${describe({ entry, received, sent, language })}`;
  if (unpriced && (suggested === "vault" || suggested === "loan")) {
    // Any other option would book what came back as new coins, and leave the principal in the vault or loan.
    const position: Option = { category: { kind: suggested }, label: POSITION.label[language], detail: POSITION.detail[language], source: POSITION.source[language], asks: "yen" };
    return { text, options: [position, ignoreBoth(language)] };
  }
  return {
    text,
    options: kinds.map((kind) => {
      if (kind === "ignore" && received.length && sent.length) return ignoreBoth(language);
      const made = option({ kind, language, knownYen: kind === "buy" ? yenOut : kind === "sell" ? yenIn : null, unpriced });
      return amm && kind === "trade" ? { ...made, label: AMM.label[language], detail: AMM.detail[language], source: AMM.source[language] } : made;
    }),
  };
}

const SET_ASIDE: Message = {
  ja: "前に「自分の口座との移動」と答えた取引です。送ったものと届いたものが違い、その答えではどちらも数えられないので、使っていません。",
  en: "You answered before that this was a move between your own accounts. What was sent and what arrived differ, and that answer would count neither, so it is not used. ",
};

/** Why the yen is asked for, and of what: with several assets on a side it is their total (engine.ts `priced`). */
function unpricedNote({ received, sent, given, language }: { received: Movement[]; sent: Movement[]; given: number | undefined; language: Lang }): string {
  const several = [received, sent].find((side) => side.length > 1)?.map(amount).join(" + ");
  if (language === "ja") {
    return [
      "円の価格が見つかりませんでした。",
      several && `円の額は、${several} を全部合わせた額を入れてください。値段の分かる資産は時価で数え、残りを値段のない資産の額とします。`,
      given !== undefined && `前に入れた ${given} 円では計算できませんでした（値段の分かる資産の時価より少ないか、値段のない資産が2つ以上あります）。`,
    ].filter(Boolean).join("");
  }
  return [
    "No yen price was found for it. ",
    several && `Give the yen for all of ${several} together: assets with a price count at market value, and the one without takes the rest. `,
    given !== undefined && `The ${given} yen given before could not be used: it is less than the assets with a price were worth, or two or more have none. `,
  ].filter(Boolean).join("");
}

const ignoreBoth = (language: Lang): Option => ({
  ...option({ kind: "ignore", language, knownYen: null, unpriced: false }),
  label: IGNORE_BOTH.label[language],
  detail: IGNORE_BOTH.detail[language],
});

/** `unpriced`: every option that can take a yen asks for it, since no market value stands in. */
function option({ kind, language, knownYen, unpriced }: { kind: Asked; language: Lang; knownYen: number | null; unpriced: boolean }): Option {
  const choice = CHOICES[kind];
  const text = { label: choice.label[language], detail: choice.detail[language], source: choice.source[language] };
  if (!takesYen(kind)) return { ...text, category: { kind } };
  const category = yenCategoryOf(kind, knownYen ?? 0);
  // An exchange record that already holds the yen needs no number from the user.
  if (knownYen !== null) return { ...text, category };
  if (unpriced) return { ...text, category, asks: "yen" };
  return choice.asks ? { ...text, category, asks: choice.asks } : { ...text, category };
}

function yenCategoryOf(kind: YenCategory["kind"], yen: number): YenCategory {
  switch (kind) {
    case "buy":
    case "sell":
    case "inherited":
      return { kind, yen };
    default:
      return { kind };
  }
}

/** Each movement cut to whole yen, as the engine values JPY. */
function yenOf(movements: Movement[]): number | null {
  const jpy = movements.filter((m) => m.asset === JPY);
  return jpy.length ? jpy.reduce((sum, m) => sum + Number(m.quantity.split(".")[0]), 0) : null;
}

function isNative(movement: Movement): boolean {
  return NATIVE.has(movement.asset);
}

function describe({ entry, received, sent, language }: { entry: Entry; received: Movement[]; sent: Movement[]; language: Lang }): string {
  const when = jst(entry.time);
  const inText = received.map(amount).join(", ");
  const outText = sent.map(amount).join(", ");
  const other = entry.counterparty ? short(entry.counterparty) : null;
  if (!(inText && outText) && changedOnTheWay(entry)) {
    const there = entry.otherSide!.map(amount).join(", ");
    const [command, tagged] = [ownCommand(entry), hasOwnTag(entry)];
    if (language === "ja") {
      const what = outText ? `${outText} を送り、相手には ${there} が届きました（相手 ${other}）` : `相手は ${there} を送り、${inText} が届きました（相手 ${other}）`;
      return `${when}、${what}。相手も自分の${tagged ? "口座" : "ウォレット（取引所の共用アドレスを除く）"}なら、下から選ばずに ${command} で登録してください。1件の交換として計算します。${tagged ? "" : "取引所の自分の口座なら、正しく数えられる選択肢がないので「あとで」のままにしてください。"}そうでなければ、これは何でしたか？`;
    }
    const what = outText ? `you sent ${outText} and ${there} arrived at the other side (${other})` : `the other side sent ${there} and ${inText} arrived (${other})`;
    return `On ${when} ${what}. If the other side is ${tagged ? "your own account" : "a wallet of your own (not an exchange's shared address)"}, choose nothing below and register it with ${command} so that it is counted as one exchange. ${tagged ? "" : "If it is your account at an exchange, leave it for later: no choice counts it right. "}${tagged ? "If not" : "Otherwise"}, what was it?`;
  }
  if (language === "ja") {
    const party = other ? `（相手 ${other}）` : "";
    if (inText && outText) return `${when}、${outText} を送り ${inText} を受け取りました${party}。何をしましたか？`;
    if (inText) return `${when}、${inText} が届きました${party}。これは何でしたか？`;
    if (outText) return `${when}、${outText} を送りました${party}。これは何でしたか？`;
    return `${when} の記録（${entry.type}）は何でしたか？`;
  }
  const party = other ? ` (other side ${other})` : "";
  if (inText && outText) return `On ${when} you sent ${outText} and received ${inText}${party}. What was it?`;
  if (inText) return `On ${when} ${inText} arrived${party}. What was it?`;
  if (outText) return `On ${when} you sent ${outText}${party}. What was it?`;
  return `What was the record of ${when} (${entry.type})?`;
}

/** Paid out of the user's vault to another account: only a move between their own has a rule, so nothing else is offered. */
function vaultPaidOut({ entry, language }: { entry: Entry; language: Lang }): Question {
  const [when, other, command] = [jst(entry.time), short(entry.counterparty!), ownCommand(entry)];
  const text: Message = {
    ja: `${when}、Vault の持分を返し、引き出したものは ${other} に払われました。相手も自分の口座なら、${command} で登録するか、下を選びます。ほかの人への支払いなら、xrpler には数え方の決まりがありません（rules.md §7 Q）。答えないままにすると、この引き出しはどの数字にも入らず、預けた分は保有に残ったままになります。申告の前に、税務署か税理士に確かめてください。`,
    en: `On ${when} you gave back shares of a vault and what came out was paid to ${other}. If that account is yours too, register it with ${command} or choose below. If it was a payment to someone else, xrpler has no rule for it (rules.md §7 Q): left unanswered, this withdrawal is in no figure, and what was deposited still counts as held. Ask the tax office or a 税理士 before filing.`,
  };
  const label: Message = { ja: "自分の別の口座に引き出した", en: "Withdrew it to another account of mine" };
  const detail: Message = { ja: "引き出した先も自分のものです。預けた分は、取得価額のまま自分の保有として数えます。", en: "Where it went is mine too. What was deposited still counts as mine, at its cost." };
  return { text: text[language], options: [{ category: { kind: "vault" }, label: label[language], detail: detail[language], source: "rules.md §4 vault" }] };
}

/** What left the sender and what reached the receiver, of a payment `changedOnTheWay`. */
function bothEnds({ sent, received, otherSide = [] }: Entry): [left: string, arrived: string] {
  const ends = sent.length ? [sent, otherSide] : [otherSide, received];
  return [ends[0]!.map(amount).join(" + "), ends[1]!.map(amount).join(" + ")];
}

/** The tag of a payment out is what makes an exchange's shared address the user's; one on a payment in is not the sender's. */
function hasOwnTag({ sent, destinationTag }: Entry): boolean {
  return sent.length > 0 && destinationTag !== null;
}

/** Registers the other side as the user's own. */
function ownCommand(entry: Entry): string {
  return `/xrp tax own ${entry.counterparty}${hasOwnTag(entry) ? `:${entry.destinationTag}` : ""}`;
}

function amount(movement: Movement): string {
  return `${movement.quantity} ${short(movement.asset.split(".")[0]!)}`;
}

function short(text: string): string {
  return text.length > 14 ? shorten(text) : text;
}

/** Years are counted in JST, so the user sees the JST time. */
function jst(iso: string): string {
  return `${jstDateTime(iso).slice(0, 16)} JST`;
}
