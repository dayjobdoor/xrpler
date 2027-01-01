import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { arr, bool, compile, int, nullable, obj, oneOf, opt, type Static, str, unknown } from "@earendil-works/pi-schema";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { isValidClassicAddress } from "xrp-dev/address";
import { currentLang, t } from "./i18n.ts";
import { outputSchema, structuredContent, XRPLER } from "./namespace.ts";
import { isOffline } from "./runtime.ts";
import { cryptactFile, freeeJournals, ntaSheet, summary } from "./tax/export.ts";
import { parseExchangeFile } from "./tax/import.ts";
import { misfit, questionFor } from "./tax/questions.ts";
import { assetLabel, renderYear, yen } from "./tax/render.ts";
import { openTaxStore, type Records, type TaxStore, refuseExisting, writeExports } from "./tax/store.ts";
import { suggest } from "./tax/suggest.ts";
import { lastRead, reports, type SyncResult, sync, unreadEnd, unrecordedMethods } from "./tax/sync.ts";
import { inFilingSeason, isDay, jstDateTime, jstYear } from "./tax/time.ts";
import { AssetYear, Category, DEFAULT_SETTINGS, Entry, isPosition, type Message, Quote, selfDropsValue, Settings, type YearReport } from "./tax/types.ts";
import { currentAddress } from "./wallet/current.ts";

// Records for a tax return that keep themselves: once on, each pi session catches up in the background and says nothing.
// It speaks up only in filing season, and only when something still needs the user.

const STALE_MS = 6 * 3_600_000;
/** After a read that failed in part: long enough not to ask a site that is down again with every command. */
const RETRY_MS = 5 * 60_000;
const NOT_ADVICE = "These are mechanical totals of the user's records and settings, not tax advice; docs/tax/rules.md says how each figure is made and on what ground.";

const Params = obj({
  action: oneOf(["status", "questions", "answer", "report", "settings", "export"], {
    description:
      "status: whether recording is on and how current. questions: entries only the user can explain, with options. answer: store what the user said an entry was. report: a year's figures. settings: read, or change what the user asked to change. export: write freee, 国税庁計算書 and Cryptact CSV files for a year; one still running is refused while any asset is under 総平均法",
  }),
  year: opt(int({ description: "Default: from 1 January to the filing deadline (15 March, or the Monday after when it falls on a weekend; JST) the year before, else the current one" })),
  entry: opt(str({ description: "answer: the entry's id from questions" })),
  category: opt(Category),
  note: opt(str({ description: "answer: the user's own words, kept with it" })),
  settings: opt(unknown({ description: "settings: only the fields to change, as the settings action returned them" })),
});
/** A year as the model gets it: entries by id, since `questions` gives the ones it needs in full. */
const YearOutput = obj({
  year: int(),
  through: str({ description: "JST date" }),
  complete: bool(),
  revenue: int({ description: "収入金額, yen: proceeds and income" }),
  income: int(),
  cost: int(),
  expenses: int(),
  profit: int(),
  assets: arr(AssetYear),
  lines: arr(obj({ entry: str(), time: str(), category: Category, asset: str(), quantity: str(), effect: oneOf(["acquired", "disposed", "moved", "fee"]), yen: int(), yenFee: opt(int({ description: "The part of an acquired yen that is a fee paid in yen beside a swap" })), cost: int(), quote: nullable(Quote) })),
  open: arr(obj({ entry: str(), reason: oneOf(["category", "price"], { description: "price: no yen price was found" }), assets: arr(str()) }), { description: "In no figure above" }),
  warnings: arr(str()),
});
const Output = obj({
  on: oneOf(["yes", "no"]),
  folder: str(),
  settings: nullable(Settings),
  report: nullable(YearOutput),
  questions: nullable(
    arr(
      obj({
        entry: Entry,
        reason: oneOf(["category", "price"]),
        text: str(),
        options: arr(obj({ category: Category, label: str(), detail: str(), source: str(), asks: opt(oneOf(["yen", "optionalYen"], { description: "The category's yen: needed, or replaces the market value" })) })),
      }),
    ),
  ),
  files: nullable(arr(str())),
  problems: arr(str()),
});

export default function tax(pi: ExtensionAPI) {
  const stop = new AbortController();
  pi.on("session_shutdown", async () => stop.abort());
  pi.on("session_start", async (_event, ctx) => {
    const store = openTaxStore();
    if (!ctx.hasUI || isOffline() || !store.exists() || !store.read().settings.recording) return;
    // Not awaited and never reported here: a failed read is tried again next time, and `/xrp tax` shows it.
    void catchUp({ store, signal: stop.signal })
      .then(({ priceProblem }) => {
        for (const message of takeRevised()) ctx.ui.notify(t(message), "warning");
        remind({ store, ctx, priceProblem });
      })
      .catch(() => {});
  });

  pi.registerTool({
    name: "xrpl_tax",
    label: "XRPL tax records",
    description:
      "The user's own records for a Japanese tax return (暗号資産の損益・確定申告・freee): transactions of their XRPL and Xahau mainnet accounts valued in yen, cost by 総平均法 or 移動平均法, open questions, yearly figures, and CSV files for freee, 国税庁's 計算書 and Cryptact. Only on once the user ran /xrp tax on. The records stay on their machine; what this tool returns goes to the model.",
    promptSnippet: "The user's yen-valued records, yearly figures and freee CSV for a Japanese tax return",
    promptGuidelines: [
      "Read the xrpl-tax skill before using xrpl_tax. Store only what the user said an entry was; never decide a category or a setting for them, and never tell them how their own case is taxed.",
    ],
    namespace: XRPLER,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    exposure: "deferred",
    parameters: Params,
    outputSchema: outputSchema(Output),
    async execute(_id, params: Static<typeof Params>, signal, _onUpdate, ctx) {
      const store = openTaxStore();
      const first = store.exists() ? store.read() : undefined;
      const out: Static<typeof Output> = { on: first?.settings.recording ? "yes" : "no", folder: store.folder, settings: null, report: null, questions: null, files: null, problems: [] };
      const reply = (text: string) => ({ content: [{ type: "text" as const, text: [text, ...out.problems.map((problem) => `Problem: ${problem}`), NOT_ADVICE].join("\n") }], details: undefined, structuredContent: structuredContent(out) });
      if (!first) return reply("Nothing is recorded: recording is off. The user turns it on with /xrp tax on, or /xrp tax on r… for an address without a key here.");

      if (params.action === "answer") {
        if (!params.entry || !params.category) throw new Error("answer needs entry and category.");
        const entry = first.entries.find(({ id }) => id === params.entry);
        if (!entry) throw new Error(`No recorded entry ${params.entry}.`);
        const why = misfit({ entry, kind: params.category.kind });
        if (why) throw new Error(`Not stored: ${why}`);
        store.append("answers", [{ entry: params.entry, category: params.category, note: params.note ?? null, at: new Date().toISOString() }]);
        if (ctx.hasUI) remind({ store, ctx, priceProblem: slot.failed?.result.priceProblem ?? nothingRead.priceProblem });
        return reply(`Stored: ${params.entry} was ${JSON.stringify(params.category)}.`);
      }
      if (params.action === "settings") {
        const warnings: Message[] = [];
        if (params.settings !== undefined) {
          const settings = changed({ store, changes: params.settings });
          warnings.push(...[rewritten({ store, settings }), keptPrices({ store, settings })].filter((warning) => warning !== undefined));
          if ("movingAverage" in (params.settings as object)) warnings.push(...unrecordedMethods({ entries: store.read().entries, movingAverage: settings.movingAverage }).map(noSuchAsset));
          store.append("settings", [settings]);
          if (ctx.hasUI) for (const warning of warnings) ctx.ui.notify(t(warning), "warning");
        }
        out.settings = store.read().settings;
        return reply([...warnings.map(({ en }) => en), `Settings: ${JSON.stringify(out.settings)}`].join("\n"));
      }

      const exporting = params.action === "export" ? wantedYear(params.year) : undefined;
      const caught = await catchUp({ store, signal, records: first, exporting });
      const { problems, priceProblem } = caught;
      const { records, report } = yearOf({ store, year: params.year, records: caught.records });
      out.problems = [...takeRevised(), ...problems, ...records.damaged.map(damage)].map(({ en }) => en);
      out.settings = records.settings;
      if (params.action === "status") return reply(statusText({ records, report, folder: store.folder }));
      if (!report) return reply("Nothing is recorded for that year.");
      if (params.action === "questions") {
        const questions = openQuestions({ report, records, priceProblem }).map(({ entry, reason, question }) => ({ entry, reason, ...question }));
        out.questions = questions;
        return reply(questions.length ? questions.slice(0, 20).map((q) => `${q.entry.id}\n${q.text}\n${q.options.map((o) => `- ${o.label}: ${JSON.stringify(o.category)}${o.asks ? ` (${o.asks})` : ""} [${o.source}]`).join("\n")}`).join("\n\n") : "No open questions.");
      }
      out.report = yearOutput(report);
      if (params.action === "export") {
        const { write, note } = exportYear({ report, cwd: ctx.cwd });
        const unread = unreadEnd({ records, year: report.year, now: new Date() });
        if (unread) out.problems.push(unread.en);
        out.files = write();
        return reply(`Written:\n${out.files.join("\n")}${report.open.length ? `\n${report.open.length} entries the user has not explained, or without a price, are in no figure of the files.` : ""}${note ? `\n${note.en}` : ""}`);
      }
      return reply(reportText(report));
    },
  });
}

// pi loads each extension on its own, so /xrp tax (through wallet.ts) runs in another copy of this module than the tool
// and the background read: the read under way lives in a process-wide slot, as in wallet/current.ts.
const SLOT = Symbol.for("xrpler.tax.running");
/**
 * `revised`: finished years that a re-read in a newer record format changed, until the user has been told.
 * `pricedOff`: when prices were last asked for with recording off, which leaves no progress in the records.
 */
type Slot = { running?: Promise<SyncResult>; revised?: Message; failed?: { folder: string; at: number; result: SyncResult }; pricedOff?: { folder: string; at: number } };
const slot = ((globalThis as Record<symbol, Slot>)[SLOT] ??= {});

function yearOutput({ settings: _settings, lines, open, warnings, ...figures }: YearReport): Static<typeof YearOutput> {
  return {
    ...figures,
    lines: lines.map(({ entry, unrecorded: _unrecorded, unexplained: _unexplained, ...line }) => ({ entry: entry.id, time: entry.time, ...line })),
    open: open.map(({ entry, ...rest }) => ({ entry: entry.id, ...rest })),
    warnings: warnings.map(({ en }) => en),
  };
}

const STILL_READING: Message = { en: "Transactions and prices are still being read, so these figures are not complete yet.", ja: "取引と価格を読み込んでいる途中なので、数字はまだそろっていません。" };

const damage = (line: string): Message => ({ en: `${line} is damaged: what it recorded is in no figure.`, ja: `${line} が壊れています。その記録は、どの数字にも入っていません。` });

const nothingRead: SyncResult = { added: 0, priced: 0, problems: [], priceProblem: () => undefined };

/**
 * Reads what is new unless another session just did, or that read ended before the year `exporting` did. With recording
 * off, only missing prices. One read at a time: a read already running can take minutes, so only `force` waits for it.
 * `records`, read just before with nothing awaited since, saves reading them again; they come back when nothing was written.
 */
async function catchUp({
  store,
  signal,
  force = false,
  records: given,
  exporting,
}: {
  store: TaxStore;
  signal?: AbortSignal;
  force?: boolean;
  records?: Records;
  exporting?: number;
}): Promise<SyncResult & { records?: Records }> {
  // An address added during a read is not in it, so a forced read starts after it.
  if (slot.running && !force) return { ...nothingRead, problems: [STILL_READING], priceProblem: () => STILL_READING };
  await slot.running?.catch(() => {});
  const records = (!force && given) || store.read();
  const { recording } = records.settings;
  const { failed, pricedOff } = slot;
  // An import adds trades no read has priced yet.
  const covers = (at: number) => !records.lastAdded || Date.parse(records.lastAdded) <= at;
  if (!force && failed?.folder === store.folder && Date.now() - failed.at < RETRY_MS && covers(failed.at)) return { ...failed.result, added: 0, priced: 0, records };
  const last = recording ? lastRead(records) : pricedOff?.folder === store.folder ? new Date(pricedOff.at) : undefined;
  if (!force && last && Date.now() - last.getTime() < STALE_MS && covers(last.getTime()) && !(recording && exporting && unreadEnd({ records, year: exporting, now: new Date() }))) return { ...nothingRead, records };
  const started = Date.now();
  const outdated = records.entries.flatMap(({ id }) => (records.current.has(id) ? [] : [id]));
  const mine = sync({ store, signal, records, pricesOnly: !recording })
    .then((result) => {
      if (outdated.length && result.added) {
        const after = store.read();
        // Entries a node no longer serves stay outdated: new ones alone are no re-read.
        if (outdated.some((id) => after.current.has(id))) slot.revised = movedYears({ before: records, after });
      }
      // A read the user stopped says nothing about the sites.
      slot.failed = result.problems.length && !signal?.aborted ? { folder: store.folder, at: Date.now(), result } : undefined;
      if (!recording && !result.problems.length && !signal?.aborted) slot.pricedOff = { folder: store.folder, at: started };
      return result;
    })
    .finally(() => {
      if (slot.running === mine) slot.running = undefined;
    });
  slot.running = mine;
  return mine;
}

/** Once, to whoever asks first: the background read of a session, the command or the tool. */
function takeRevised(): Message[] {
  const { revised } = slot;
  slot.revised = undefined;
  return revised ? [{ en: `The records were read again with corrected rules (docs/tax/rules.md). ${revised.en}`, ja: `計算のしかたを直し、記録を読み直しました（docs/tax/rules.md）。${revised.ja}` }] : [];
}

type PriceProblem = SyncResult["priceProblem"];
/** The open entries the user can do something about: not those whose price is only not read yet. */
const askable = ({ open }: YearReport, priceProblem: PriceProblem) => open.filter(({ entry, reason }) => reason !== "price" || !priceProblem(entry));

function remind({ store, ctx, priceProblem }: { store: TaxStore; ctx: ExtensionContext; priceProblem: PriceProblem }) {
  const now = new Date();
  if (!inFilingSeason(now)) return;
  const { report } = yearOf({ store, year: jstYear(now.toISOString()) - 1 });
  const open = report ? askable(report, priceProblem).length : 0;
  ctx.ui.setStatus("tax", open ? t({ en: `tax records: ${open} to explain · /xrp tax`, ja: `確定申告の記録: 確認 ${open} 件 · /xrp tax` }) : undefined);
}

const wantedYear = (year: number | undefined, now = new Date()): number => year ?? jstYear(now.toISOString()) - (inFilingSeason(now) ? 1 : 0);

function yearOf({ store, year, records = store.read() }: { store: TaxStore; year?: number; records?: Records }) {
  const now = new Date();
  const wanted = wantedYear(year, now);
  return { records, report: reports({ records, now }).find((r) => r.year === wanted) };
}

function openQuestions({ report, records: { settings, answers }, priceProblem }: { report: YearReport; records: Records; priceProblem: PriceProblem }) {
  return askable(report, priceProblem).map(({ entry, reason }) => {
    const stored = answers.get(entry.id);
    const setAside = stored?.category.kind === "self" && selfDropsValue(entry);
    const suggestion = stored && !setAside ? stored : suggest({ entry, settings });
    return { entry, reason, question: questionFor({ entry, suggestion, language: currentLang(), unpriced: reason === "price", setAside }) };
  });
}

const settingsShape = compile(Settings);
// Recording an address shows it to public nodes, which /xrp tax on tells the user before asking.
const { recording: _recording, addresses: _addresses, ...toolSettings } = DEFAULT_SETTINGS;
const SettingsFields = Object.keys(toolSettings);

/** The stored settings with the named fields replaced; anything else in `changes` is refused, not ignored. */
function changed({ store, changes }: { store: TaxStore; changes: unknown }): Settings {
  if (typeof changes !== "object" || changes === null) throw new Error("settings must be an object of the fields to change.");
  if ("recording" in changes || "addresses" in changes) throw new Error("Only the user starts recording or adds an address, with /xrp tax on or /xrp tax on r…, and stops with /xrp tax off.");
  const unknownFields = Object.keys(changes).filter((field) => !SettingsFields.includes(field));
  if (unknownFields.length) throw new Error(`Unknown settings: ${unknownFields.join(", ")}. Known: ${SettingsFields.join(", ")}.`);
  const checked = settingsShape.validate({ ...store.read().settings, ...changes });
  if (!checked.ok) throw new Error(`Settings: ${checked.errors.map((e) => `${e.path} ${e.message}`).join("; ")}`);
  const answer = checked.value;
  const bad = [...answer.addresses, ...answer.ownAddresses.map((a) => a.split(":")[0]!)].find((address) => !isValidClassicAddress(address));
  if (bad) throw new Error(`Not an address: ${bad}`);
  // Only when it is being changed: a day stored before this check must not block every other setting.
  const wrong = "movingAverage" in changes ? Object.entries(answer.movingAverage).find(([, day]) => !isDay(day)) : undefined;
  if (wrong) throw new Error(`movingAverage: ${wrong[1]} (${wrong[0]}) is not a day on the calendar. Nothing was changed.`);
  return answer;
}

/**
 * Finished years whose profit or closing value `settings` would change. Settings apply to every year, so a change can
 * rewrite a year already filed.
 */
function rewritten({ store, settings }: { store: TaxStore; settings: Settings }): Message | undefined {
  const records = store.read();
  return movedYears({ before: records, after: { ...records, settings } });
}

function movedYears({ before: old, after: next }: { before: Records; after: Records }): Message | undefined {
  const now = new Date();
  const before = reports({ records: old, now });
  const closing = (report: YearReport) => report.assets.reduce((sum, { closing: { yen } }) => sum + yen, 0);
  const moved = reports({ records: next, now }).flatMap((after) => {
    const was = before.find(({ year }) => year === after.year);
    return after.complete && was && (was.profit !== after.profit || closing(was) !== closing(after)) ? [{ year: after.year, was, after }] : [];
  });
  if (!moved.length) return undefined;
  return {
    en: `This changes years that are over, filed or not: ${moved.map(({ year, was, after }) => `${year} profit ${yen(was.profit)} → ${yen(after.profit)}, closing value ${yen(closing(was))} → ${yen(closing(after))}`).join("; ")}.`,
    ja: `終わった年の数字も変わります（申告した年なら、申告した数字と合わなくなります）。${moved.map(({ year, was, after }) => `${year} 年: 所得金額 ${yen(was.profit)} → ${yen(after.profit)}、年末残高 ${yen(closing(was))} → ${yen(closing(after))}`).join("。")}。`,
  };
}

/** Kept, not refused: a notification can come before the first purchase. */
const noSuchAsset = ({ asset, alike }: { asset: string; alike: string[] }): Message => ({
  en: `${asset} is not in the records, so this 移動平均法 notification changes nothing until it is.${alike.length ? ` The records have ${alike.join(", ")}: names must match, capitals included.` : ""}`,
  ja: `${asset} は記録にない銘柄なので、記録に現れるまで、この移動平均法の届出はどの計算にも使われません。${alike.length ? `記録にあるのは ${alike.join("、")} です。大文字と小文字も同じ名前にしてください。` : ""}`,
});

/** A value once recorded is never replaced, so a new price source leaves those already there as they are. */
function keptPrices({ store, settings }: { store: TaxStore; settings: Settings }): Message | undefined {
  const { settings: before, quotes } = store.read();
  if (before.priceSource === settings.priceSource || !quotes.length) return undefined;
  return {
    en: `Yen values already recorded stay as they are; ${settings.priceSource} is used for what is priced from now on, so one year can hold values from both sources.`,
    ja: `既に付いた円の値段はそのままです。${settings.priceSource} は、これから値段を付ける取引に使います。同じ年に2つの取得元が混ざることがあります。`,
  };
}

/** The year's files, ready to write. One still running is refused here (assertFinal), before anyone is asked anything, unless every asset is under 移動平均法. */
function exportYear({ report, cwd }: { report: YearReport; cwd: string }): { write: () => string[]; note: Message | undefined } {
  if (slot.running) throw new Error(`${t(STILL_READING)} ${t({ en: "Export when it is done.", ja: "終わってから出力してください。" })}`);
  const cryptact = cryptactFile({ report });
  const files = [...freeeJournals({ report }), ntaSheet({ report }), cryptact, summary({ report })];
  const folder = resolve(cwd, `xrpler-tax-${report.year}`);
  refuseExisting(folder);
  const { dropped } = cryptact;
  return {
    write: () => writeExports({ folder, files }),
    note: dropped.length
      ? { en: `Left out of ${cryptact.name}, as nothing is left once cut to the 14 decimals Cryptact's CSV takes: ${dropped.join(", ")}.`, ja: `${cryptact.name} には、クリプタクトの CSV が受け付ける小数14桁で切り捨てると0になるので、入れていません: ${dropped.join("、")}` }
      : undefined,
  };
}

const statusText = ({ records, report, folder }: { records: Records; report: YearReport | undefined; folder: string }): string => {
  const { settings, entries } = records;
  return [
    `Recording ${settings.addresses.join(", ") || "no address yet"} in ${folder}: ${entries.length} entries, last read in full ${lastRead(records)?.toISOString() ?? "never"}.`,
    report ? `${report.year}: ${report.open.length} entries still need the user.` : "Nothing recorded for this year.",
  ].join("\n");
};

function reportText(report: YearReport): string {
  const { year, through, complete, revenue, income, cost, expenses, profit, assets, open, warnings } = report;
  return [
    `${year} (JST) through ${through}${complete ? "" : ", a running total that changes until 31 December"}:`,
    `収入金額 ${yen(revenue)} (of it income ${yen(income)}), 取得費 ${yen(cost)}, 必要経費 ${yen(expenses)}, 差し引き ${yen(profit)}.`,
    ...assets.filter(({ asset }) => !isPosition(asset)).map((a) => `- ${assetLabel(a.asset)}: held ${a.closing.quantity} at cost ${yen(a.closing.yen)}; sold ${a.disposed.quantity} for ${yen(a.disposed.yen)}, cost ${yen(a.cost)}${a.unexplained === "0" ? "" : `; ${a.unexplained} sold beyond the records`}`),
    ...(open.length ? [`Left out: ${open.length} entries (${open.filter((o) => o.reason === "category").length} to explain, ${open.filter((o) => o.reason === "price").length} without a price).`] : []),
    ...warnings.map(({ en }) => `Note: ${en}`),
  ].join("\n");
}

/** `/xrp tax …`, called by the /xrp command. Returns the panel to show, or nothing. */
export async function taxCommand({ args, ctx }: { args: string[]; ctx: ExtensionContext }): Promise<((theme: Parameters<typeof renderYear>[0]["theme"], width: number) => string[]) | undefined> {
  const store = openTaxStore();
  const [action = "", ...rest] = args;
  const { ui } = ctx;
  const recorded = store.exists();

  if (action === "on" || (!recorded && action === "")) {
    const before = store.read().settings;
    // Turned off and on again: the accounts it had, not whatever wallet this session holds.
    const resumed = before.recording ? [] : before.addresses;
    const address = rest[0] ?? resumed[0] ?? currentAddress();
    if (rest[0] && !isValidClassicAddress(rest[0])) throw new Error(t({ en: `${rest[0]} is not an address. Check it for a missing or mistyped character: /xrp tax on r…`, ja: `${rest[0]} はアドレスとして正しくありません。文字の抜けや打ち間違いがないか確かめてください: /xrp tax on r…` }));
    if (!address || !isValidClassicAddress(address)) throw new Error(t({ en: "Yen records for a Japanese tax return: name the address to record, /xrp tax on r…", ja: "確定申告のための円の記録です。記録するアドレスを指定してください: /xrp tax on r…" }));
    const shown = [...new Set([...resumed, address])].join(", ");
    const agreed = await ui.confirm(
      t({ en: `Keep records of ${shown} for a Japanese tax return?`, ja: `${shown} の取引を、確定申告のために記録しますか？` }),
      t({
        en: `Each pi session reads new XRPL and Xahau mainnet transactions and their yen value in the background. Records stay in ${store.folder}, on this machine. Public nodes see the address; price sites see only assets and dates. xrpler adds up your records and choices; it does not give tax advice.`,
        ja: `pi を開くたびに、XRPL と Xahau の mainnet の新しい取引と円換算額を裏で記録します。記録はこの端末の ${store.folder} だけに置きます。公開ノードにはアドレスを、価格サイトには銘柄と日付だけを問い合わせます。xrpler は記録と設定を集計するだけで、税務相談は行いません。`,
      }),
    );
    if (!agreed) return undefined;
    const { settings } = store.read();
    store.append("settings", [{ ...settings, recording: true, addresses: [...new Set([...settings.addresses, address])] }]);
    ui.notify(t({ en: "On. The first read can take a few minutes; you can keep working.", ja: "記録を始めました。最初は数分かかることがありますが、そのまま作業を続けられます。" }), "info");
    void catchUp({ store, force: true }).then(
      ({ added, problems }) => ui.notify(t({ en: `Tax records: ${added} transactions read. /xrp tax shows the year.${problems[0] ? ` ${problems[0].en}` : ""}`, ja: `確定申告の記録: ${added} 件の取引を読みました。/xrp tax で確認できます。${problems[0] ? ` ${problems[0].ja}` : ""}` }), problems.length ? "warning" : "info"),
      (error: Error) => ui.notify(error.message, "error"),
    );
    return undefined;
  }
  if (!recorded) throw new Error(t({ en: "Recording is off: /xrp tax on", ja: "記録はオフです: /xrp tax on" }));

  if (action === "off") {
    store.append("settings", [{ ...store.read().settings, recording: false }]);
    ui.setStatus("tax", undefined);
    ui.notify(t({ en: `Off: no new transactions are read. What was recorded stays in ${store.folder} and can still be shown and exported; yen prices it lacks are still looked up, by asset and date only.`, ja: `記録を止めました。新しい取引は読みません。これまでの記録は ${store.folder} に残っていて、表示や出力もできます。円の値段がない記録は、銘柄と日付だけで価格サイトに問い合わせます。` }), "info");
    return undefined;
  }
  if (action === "own") {
    const bad = rest.find((own) => {
      const [address = "", tag, ...more] = own.split(":");
      return more.length > 0 || !isValidClassicAddress(address) || (tag !== undefined && !/^\d{1,10}$/.test(tag));
    });
    if (!rest.length || bad !== undefined) {
      throw new Error(
        t({
          en: `${bad === undefined ? "" : `${bad} is not an address. `}Give your other address: /xrp tax own r…, or an exchange deposit address with its destination tag: /xrp tax own r…:12345`,
          ja: `${bad === undefined ? "" : `${bad} はアドレスではありません。`}自分の別のアドレスを指定してください: /xrp tax own r…。取引所の入金先は宛先タグを付けて: /xrp tax own r…:12345`,
        }),
      );
    }
    const settings = changed({ store, changes: { ownAddresses: [...new Set([...store.read().settings.ownAddresses, ...rest])] } });
    const warning = rewritten({ store, settings });
    store.append("settings", [settings]);
    ui.notify(t({ en: `Your other accounts: ${settings.ownAddresses.join(", ")}`, ja: `自分の別の口座: ${settings.ownAddresses.join(", ")}` }), "info");
    if (warning) ui.notify(t(warning), "warning");
    return undefined;
  }
  if (action === "import") {
    if (!rest[0]) throw new Error(t({ en: "Give the file and the exchange: /xrp tax import trades.csv bitbank", ja: "ファイルと取引所名を指定してください: /xrp tax import trades.csv bitbank" }));
    const done = await importFile({ store, ui, path: resolve(ctx.cwd, rest[0].replace(/^~(?=$|\/)/, homedir())), name: rest[1] ?? basename(rest[0]).replace(/\.[^.]*$/, "") });
    if (done) ui.notify(done, "info");
    return undefined;
  }

  const year = [action, ...rest].map(Number).find((n) => Number.isInteger(n) && n > 2012);
  const { problems: unread, priceProblem, records: same } = await catchUp({ store, exporting: action === "export" ? wantedYear(year) : undefined });
  for (const message of takeRevised()) ui.notify(t(message), "warning");
  const { records, report } = yearOf({ store, year, records: same });
  const problems = [...unread, ...records.damaged.map(damage)].map(t);
  if (!report) throw new Error([t({ en: "Nothing is recorded for that year yet.", ja: "その年の記録はまだありません。" }), ...problems].join(" "));
  if (action === "questions") {
    const questions = openQuestions({ report, records, priceProblem });
    const waiting = report.open.flatMap(({ entry, reason }) => (reason === "price" && priceProblem(entry)) || []);
    const [why] = waiting;
    if (why) ui.notify(t({ en: `${waiting.length} entries wait for their yen price and are not asked about yet. ${why.en}`, ja: `円の値段を待っている取引が ${waiting.length} 件あります。まだ質問しません。${why.ja}` }), "warning");
    if (questions.length || !why) await askQuestions({ store, ctx, questions });
    remind({ store, ctx, priceProblem });
    return undefined;
  }
  if (action === "export") {
    const { write, note } = exportYear({ report, cwd: ctx.cwd });
    const left = report.open.length;
    const unreadYear = unreadEnd({ records, year: report.year, now: new Date() });
    const gaps = [...problems, ...(unreadYear ? [t(unreadYear)] : []), ...(left ? [t({ en: `${left} entries are not explained yet.`, ja: `まだ確認していない取引が ${left} 件あります。` })] : [])];
    if (gaps.length && !(await ui.confirm(t({ en: "Export figures that are not complete?", ja: "数字がそろっていませんが、出力しますか？" }), `${gaps.join("\n")}\n${t({ en: "They are in no figure of the files. Export anyway?", ja: "ファイルの数字には含まれません。このまま出力しますか？" })}`))) return undefined;
    const files = write();
    ui.notify(t({ en: `Written:\n${files.join("\n")}`, ja: `出力しました:\n${files.join("\n")}` }), "info");
    if (note) ui.notify(t(note), "warning");
    return undefined;
  }
  if (action !== "" && year === undefined) throw new Error(t({ en: "Use /xrp tax [year], on, off, questions, own r…, import file.csv exchange, export [year].", ja: "使い方: /xrp tax [年]、on、off、questions、own r…、import ファイル 取引所名、export [年]" }));
  return (theme, width) => renderYear({ theme, width, report, problems });
}

/** The open entries one after another, in everyday words, until the user stops. */
async function askQuestions({ store, ctx, questions }: { store: TaxStore; ctx: ExtensionContext; questions: ReturnType<typeof openQuestions> }) {
  if (!questions.length) return ctx.ui.notify(t({ en: "Nothing to explain.", ja: "確認が必要な取引はありません。" }), "info");
  for (const [i, { entry, question }] of questions.entries()) {
    const labels = question.options.map((option) => `${option.label} — ${option.detail} (${option.source})`);
    const later = t({ en: "Later", ja: "あとで" });
    const choice = await ctx.ui.select(`${i + 1}/${questions.length}  ${describe(entry)}\n${question.text}`, [...labels, later]);
    if (choice === undefined) return;
    const option = question.options[labels.indexOf(choice)];
    if (!option) continue;
    let category: Category = option.category;
    if (option.asks) {
      const optional = option.asks === "optionalYen";
      const typed = await ctx.ui.input(t({ en: `How many yen in total?${optional ? " Empty: its market value" : ""}`, ja: `全部でいくらでしたか（円）${optional ? "。空欄なら時価を使います" : ""}` }), "150000");
      if (typed === undefined) return;
      const amount = Number(typed.normalize("NFKC").replace(/[,円¥\s]/g, ""));
      if (typed.trim() && (!Number.isInteger(amount) || amount < 0)) {
        ctx.ui.notify(t({ en: `Not a whole yen amount: ${typed}`, ja: `円の整数で入力してください: ${typed}` }), "error");
        continue;
      }
      if (!typed.trim() && !optional) continue;
      if (typed.trim()) category = { ...option.category, yen: amount };
    }
    store.append("answers", [{ entry: entry.id, category, note: null, at: new Date().toISOString() }]);
  }
  ctx.ui.notify(t({ en: "Thank you. /xrp tax shows the new figures.", ja: "ありがとうございます。/xrp tax に反映されています。" }), "info");
}

function describe({ time, received, sent, counterparty }: Entry): string {
  const day = jstDateTime(time).slice(0, 16);
  const moves = [...received.map((m) => `+${m.quantity} ${assetLabel(m.asset)}`), ...sent.map((m) => `-${m.quantity} ${assetLabel(m.asset)}`)].join("  ");
  return `${day}  ${moves}${counterparty ? `  ${counterparty}` : ""}`;
}

/** The same trade in two files: exchanges let users download overlapping periods, and rows carry no id. */
const tradeKey = ({ time, type, received, sent, fee }: Entry): string => JSON.stringify([time, type, received, sent, fee]);

/** Returns what to tell the user, or nothing when they changed their mind. */
async function importFile({ store, ui, path, name }: { store: TaxStore; ui: ExtensionContext["ui"]; path: string; name: string }): Promise<string | undefined> {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    throw new Error(t({ en: `${path} cannot be read; nothing was added.`, ja: `${path} を読めません。何も追加していません。` }));
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (store.read().imported.has(sha256)) throw new Error(t({ en: "This exact file was imported before; nothing was added.", ja: "このファイルはすでに取り込み済みです。何も追加していません。" }));
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(t({ en: `${basename(path)} is not UTF-8. Save it as UTF-8 (in Excel, "CSV UTF-8") and import it again; nothing was added.`, ja: `${basename(path)} の文字コードが UTF-8 ではありません。UTF-8 で保存し直して（Excel なら「CSV UTF-8」）、もう一度取り込んでください。何も追加していません。` }));
  }
  const { errors, ...parsed } = parseExchangeFile({ text, name, sha256 });
  let { entries, answers } = parsed;
  const problem = errors[0] && t({ en: `line ${errors[0].line}: ${errors[0].message.en}`, ja: `${errors[0].line} 行目: ${errors[0].message.ja}` });
  if (!entries.length) throw new Error(problem ?? t({ en: "No trades in this file.", ja: "取引が見つかりません。" }));

  const known = new Set(store.read().entries.filter(({ account }) => account === null).map(tradeKey));
  const again = new Set(entries.filter((entry) => known.has(tradeKey(entry))).map(({ id }) => id));
  if (again.size) {
    const skip = t({ en: "Leave them out (they are in both files)", ja: "除く（前のファイルと重なっている）" });
    const add = t({ en: "Add them (they are separate trades)", ja: "加える（別の取引）" });
    const choice = await ui.select(
      t({ en: `${again.size} of ${entries.length} trades are the same as ones imported before: same time, amounts and fee.`, ja: `${entries.length} 件のうち ${again.size} 件は、前に取り込んだ取引と日時・数量・手数料が同じです。` }),
      [skip, add],
    );
    if (choice === undefined) return undefined;
    if (choice === skip) {
      entries = entries.filter(({ id }) => !again.has(id));
      answers = answers.filter(({ entry }) => !again.has(entry));
    }
  }
  const kept = store.keep({ path, sha256 });
  store.append("entries", entries);
  store.append("answers", answers);
  store.append("imports", [{ name, sha256, entries: entries.length, kept }]);
  return t({
    en: `${entries.length} trades from ${name} added${errors.length ? `; ${errors.length} lines could not be read, the first at ${problem}` : ""}. The original is kept at ${kept}.`,
    ja: `${name} の取引 ${entries.length} 件を追加しました${errors.length ? `。読めなかった行が ${errors.length} 件あります（最初は ${problem}）` : ""}。元のファイルは ${kept} に保管しました。`,
  });
}
