import { compile, int, obj, type Schema, type Static, str } from "@earendil-works/pi-schema";
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { t } from "../i18n.ts";
import { joinOwnPayments } from "./suggest.ts";
import { Answer, DEFAULT_SETTINGS, Entry, type Movement, ON_XAHAU, Quote, Settings } from "./types.ts";

// The user's records, on this machine only. Files grow by appending and nothing in them is rewritten: a corrected answer
// is a new line, so what was recorded when stays visible (電子帳簿保存法施行規則 asks that much of electronic records).

/**
 * The format of every line. The records must stay readable for the 7 years they are kept: a new field is `opt()`, and
 * any other change raises this number and converts older lines when they are read.
 *
 * 2 (2026-12-23): an escrow or channel counts when it is handed over, not when it is made; a token on Xahau is not the
 * one on the XRPL; what an own payment cost or became on the way is recorded. A line of 1 lacks what that needs, so
 * sync reads the ledgers again from the start: its entries replace those of 1, whose lines stay in the file.
 */
const FORMAT = 2;
const Stamped = <S extends Schema>(value: S) => obj({ v: int({ minimum: 1, maximum: FORMAT }), at: str(), value });
/** How far an account was read on a network. */
const Progress = obj({ source: str(), account: str(), ledgerIndex: int(), time: str() });
export type Progress = Static<typeof Progress>;

const FILES = {
  settings: compile(Stamped(Settings)),
  entries: compile(Stamped(Entry)),
  answers: compile(Stamped(Answer)),
  quotes: compile(Stamped(Quote)),
  progress: compile(Stamped(Progress)),
  /** What came from which file, with its hash. */
  imports: compile(Stamped(obj({ name: str(), sha256: str(), entries: int(), kept: str() }))),
};
type FileName = keyof typeof FILES;

/** The fields that say which record a line holds: the last line with the same ones counts. None: the last line of all. */
const SAME: Record<FileName, readonly string[]> = { settings: [], entries: ["id"], answers: ["entry"], quotes: ["asset", "time"], progress: ["source", "account"], imports: ["sha256"] };

/** Read from the text, since a damaged line may not parse; undefined when the damage took one of the fields. */
function sameKey(file: FileName, line: string): string | undefined {
  const found = SAME[file].map((field) => new RegExp(`"${field}":"[^"]*"`).exec(line)?.[0]);
  return found.includes(undefined) ? undefined : found.join();
}
type ValueOf<F extends FileName> = Extract<ReturnType<(typeof FILES)[F]["validate"]>, { ok: true }>["value"]["value"];

const taxFolder = (env: NodeJS.ProcessEnv = process.env): string => join(env.XRPLER_HOME || join(homedir(), ".xrpler"), "tax");

export interface TaxStore {
  readonly folder: string;
  /** Whether the user ever turned recording on. */
  exists(): boolean;
  read(): Records;
  append<F extends FileName>(file: F, values: ValueOf<F>[], at?: Date): void;
  /** Keeps the original of an imported file beside the records; returns where. */
  keep(input: { path: string; sha256: string }): string;
}

export interface Records {
  settings: Settings;
  /** One per id, oldest first. */
  entries: Entry[];
  /** Ids of entries read or imported in today's format; the others wait to be read again. */
  current: Set<string>;
  /** When an entry was last added, by a read or an import. */
  lastAdded: string | undefined;
  /** The last answer for each entry. */
  answers: Map<string, Answer>;
  quotes: Quote[];
  /** The furthest read, by `source account`, and when it was last read to the end by any session (`at`). */
  progress: Map<string, Progress & { at: string }>;
  /** Hashes of files already imported. */
  imported: Set<string>;
  /** Lines that could not be read, so that damage is told and never skipped in silence; not those whose record was written again after them. */
  damaged: string[];
}

export function openTaxStore(folder = taxFolder()): TaxStore {
  const path = (file: FileName) => join(folder, `${file}.jsonl`);
  return {
    folder,
    exists: () => existsSync(path("settings")),
    append(file, values, at = new Date()) {
      if (!values.length) return;
      if (!existsSync(folder)) mkdirSync(folder, { recursive: true, mode: 0o700 });
      const target = path(file);
      // One write call per batch: two pi sessions appending at once then interleave whole batches, never half lines.
      const lines = values.map((value) => `${JSON.stringify({ v: FORMAT, at: at.toISOString(), value })}\n`).join("");
      // After a write cut short, the first record would join the torn line and be lost with it.
      const torn = existsSync(target) && endsMidLine(target);
      // Only this user, from the first byte: the files show everything they own.
      appendFileSync(target, torn ? `\n${lines}` : lines, { mode: 0o600 });
    },
    keep({ path: original, sha256 }) {
      const imports = join(folder, "imports");
      mkdirSync(imports, { recursive: true, mode: 0o700 });
      const kept = join(imports, `${sha256.slice(0, 16)}-${basename(original)}`);
      writeFileSync(kept, readFileSync(original), { mode: 0o600 });
      return kept;
    },
    read() {
      const damaged: string[] = [];
      const stamped = <F extends FileName>(file: F): { v: number; at: string; value: ValueOf<F> }[] => {
        if (!existsSync(path(file))) return [];
        /** Damaged lines whose record no later line holds, by line number. */
        const lost = new Map<number, string | undefined>();
        const read = readFileSync(path(file), "utf8").split("\n").flatMap((line, i) => {
          if (!line) return [];
          const parsed = parseJson(line);
          const version = (parsed as { v?: unknown } | undefined)?.v;
          // Not damage: skipping these would show figures without them.
          if (typeof version === "number" && version > FORMAT) throw new Error(t({ en: `${path(file)} was written by a newer xrpler: update xrpler to read it.`, ja: `${path(file)} は新しい版の xrpler の記録です。xrpler を更新してください。` }));
          const answer = FILES[file].validate(parsed);
          if (!answer.ok) {
            lost.set(i + 1, sameKey(file, line));
            return [];
          }
          if (lost.size) {
            const key = sameKey(file, line);
            for (const [number, other] of lost) if (other !== undefined && other === key) lost.delete(number);
          }
          return [{ v: answer.value.v, at: answer.value.at, value: answer.value.value as ValueOf<F> }];
        });
        for (const number of lost.keys()) damaged.push(`${file}.jsonl line ${number}`);
        return read;
      };
      const lines = <F extends FileName>(file: F): ValueOf<F>[] => stamped(file).map(({ value }) => value);
      const progress: Records["progress"] = new Map();
      for (const { v, at, value } of stamped("progress")) {
        // How far a read of the older format went says nothing about today's.
        if (v < FORMAT) continue;
        const key = progressKey(value);
        const before = progress.get(key);
        progress.set(key, { ...(before && before.ledgerIndex > value.ledgerIndex ? before : value), at });
      }
      const added = stamped("entries");
      const entries = new Map(added.map(({ v, value }) => [value.id, v < FORMAT ? fromFirstFormat(value) : value]));
      const settings = lines("settings").at(-1) ?? DEFAULT_SETTINGS;
      return {
        settings,
        entries: joinOwnPayments({ settings, entries: [...entries.values()] }).sort((a, b) => (a.time === b.time ? (a.ledgerIndex ?? 0) - (b.ledgerIndex ?? 0) : a.time < b.time ? -1 : 1)),
        current: new Set(added.filter(({ v, value }) => v === FORMAT || value.account === null).map(({ value }) => value.id)),
        lastAdded: added.at(-1)?.at,
        answers: new Map(lines("answers").map((answer) => [answer.entry, answer])),
        quotes: lines("quotes"),
        progress,
        imported: new Set(lines("imports").map(({ sha256 }) => sha256)),
        damaged,
      };
    },
  };
}

/** An entry its node no longer has keeps its old line: at least its tokens get today's ids. */
function fromFirstFormat(entry: Entry): Entry {
  if (entry.source !== "xahau:mainnet") return entry;
  const renamed = (moves: Movement[]) => moves.map((m) => (/\.r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(m.asset) ? { ...m, asset: `${ON_XAHAU}${m.asset}` } : m));
  return { ...entry, received: renamed(entry.received), sent: renamed(entry.sent) };
}

function endsMidLine(path: string): boolean {
  const file = openSync(path, "r");
  try {
    const { size } = fstatSync(file);
    const last = Buffer.alloc(1);
    return size > 0 && readSync(file, last, 0, 1, size - 1) === 1 && last[0] !== 0x0a;
  } finally {
    closeSync(file);
  }
}

export const progressKey = ({ source, account }: Pick<Progress, "source" | "account">): string => `${source} ${account}`;

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/** Checked before the user is asked anything, and again on writing. */
export function refuseExisting(folder: string): void {
  if (existsSync(folder)) throw new Error(t({ en: `${folder} exists already: move or delete it first, so that no earlier export is lost.`, ja: `${folder} はすでにあります。前の出力を消さないよう、先に移動するか削除してください。` }));
}

/** Writes the export files into a new folder, readable by this user only; refuses to write over an earlier export. */
export function writeExports({ folder, files }: { folder: string; files: { name: string; text: string }[] }): string[] {
  refuseExisting(folder);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return files.map(({ name, text }) => {
    const target = join(folder, name);
    writeFileSync(target, text, { mode: 0o600 });
    return target;
  });
}
