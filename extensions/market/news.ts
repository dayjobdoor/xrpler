import { arr, bool, compile, map, nullable, num, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import type { Lang } from "../i18n.ts";
import { type NetworkReport, readNetworkReport } from "../network/amendments.ts";
import { explorerUrl, isXahau, MAIN_NETWORKS, type MainNetwork } from "../wallet/ledger.ts";
import { cachedGet, type PriceCache, open } from "./price.ts";
import { get, named, processEnv } from "../runtime.ts";
import { cleanText, utcMinute } from "../text.ts";

const EDITIONS: Record<Lang, { hl: string; gl: string; ceid: string }> = {
  en: { hl: "en-US", gl: "US", ceid: "US:en" },
  ja: { hl: "ja", gl: "JP", ceid: "JP:ja" },
};

export const DEFAULT_NEWS_QUERY = '"XRP Ledger" OR XRPL OR XRP OR Xahau';
/** What an XRP article names in its title; English outlets often write only the company. */
export const TOPIC = "XRP OR XRPL OR Ripple OR リップル OR Xahau OR RLUSD";
const COINPOST_FEED = { name: "CoinPost", url: "https://coinpost.jp/?feed=rss2" };
const CRYPTO_NEWS_FEED = { name: "crypto.news", url: "https://crypto.news/tag/xrp/feed/" };

/**
 * Outlets' own RSS feeds, keyless: crypto.news' is its XRP tag, the others hold their latest 10 to 40 articles on every
 * topic. Left out on 2026-12-22: BitTimes (robots.txt disallows feeds), U.Today (its robots.txt says ai-input=no),
 * CoinDesk and CoinPedia (soon answer 429 and 403), Cointelegraph's XRP tag (two months without an article).
 */
const MEDIA: Record<Lang, readonly { name: string; url: string }[]> = {
  en: [
    CRYPTO_NEWS_FEED,
    { name: "The Block", url: "https://www.theblock.co/rss.xml" },
    { name: "Decrypt", url: "https://decrypt.co/feed" },
    { name: "RippleX", url: "https://dev.to/feed/ripplexdev" },
  ],
  ja: [
    COINPOST_FEED,
    { name: "新しい経済", url: "https://www.neweconomy.jp/feed" },
    { name: "Crypto Times", url: "https://crypto-times.jp/feed/" },
    // English, but the only feed here about XRP alone: the three above often have nothing on it.
    CRYPTO_NEWS_FEED,
  ],
};
/** Repositories whose GA releases `official` lists, through GitHub's REST API: robots.txt disallows `*.atom`. */
const OFFICIAL_REPOS = [
  { repo: "XRPLF/xrpld", program: "xrpld" },
  { repo: "XRPLF/clio", program: "Clio" },
] as const;
// The others are read where they are published, since GitHub's API often refuses. PyPI's robots.txt allows its RSS, not its JSON.
const NPM_XRPL = "https://registry.npmjs.org/xrpl";
const PYPI_XRPL = "https://pypi.org/rss/project/xrpl-py/releases.xml";
const XAHAUD_REFS = "https://github.com/Xahau/xahaud/info/refs?service=git-upload-pack";
const RELEASES_EACH = 3;
// GitHub's keyless API allows 60 requests an hour per IP, often shared: `official` spends 3, so answers are kept.
const GITHUB_REFUSED = ": refused, GitHub's keyless limit is 60 requests an hour per IP";
const GITHUB_FRESH_MS = 10 * 60_000;
const BLOG_RAW = "https://raw.githubusercontent.com/XRPLF/xrpl-dev-portal/master/blog/";
const BLOG_POSTS = 5;
const STATUS_FEED = "https://status.xrpl-labs.com/history.atom";
const EDGAR_FORMS = "8-K,S-1,10-Q,10-K,424B3"; // S-1 includes S-1/A (EDGAR matches root forms); naming S-1/A too makes it answer 500.
const EDGAR_DAYS = 30;
const FSA_FEED = "https://www.fsa.go.jp/fsaNewsListAll_rss2.xml";
// The FSA feed carries everything it publishes.
const CRYPTO_JA = /暗号|仮想通貨|資金決済|ステーブルコイン|電子決済手段|crypto/i;
const JVCEA_FEED = "https://jvcea.or.jp/feed/";

export const NEWS_SOURCES = ["official", "filings", "media", "coinpost", "google"] as const;
/**
 * official: primary sources with their publishers' dates. filings: SEC EDGAR filings and Japanese regulators' notices.
 * media: crypto outlets' own feeds, titles on the topic only. coinpost: CoinPost (Japanese crypto news), XRP articles
 * only. google: Google News search in either edition. Google's robots.txt disallows that search, so google and
 * coinpost, which uses it too, are read only when asked for by name.
 */
export type NewsSource = (typeof NEWS_SOURCES)[number];
export const DEFAULT_NEWS_SOURCE: NewsSource = "official";

/** What the text says first for a source of primary items, so the model does not take them for press or press for them. */
export const PRIMARY_NOTE: Partial<Record<NewsSource, string>> = {
  official:
    "Primary sources, each dated by its publisher: xrpl.org blog (front matter), releases without prereleases (xrpld and Clio from GitHub, xrpl.js from npm, xrpl-py from PyPI, xahaud from its dated git tags), XRPL-Standards pull requests (opened), XRPL Labs status incidents, and amendments with a majority (dated by when they gained it) or enabled, from the XRPL and Xahau ledgers.",
  filings:
    "Primary sources: regulatory filings and notices as filed, not news. SEC EDGAR full-text search (filing date; a fund naming XRP in a prospectus counts), 金融庁 (FSA) notices on crypto, JVCEA notices.",
};

export const isNewsSource = (value: string): value is NewsSource => (NEWS_SOURCES as readonly string[]).includes(value);

export interface Headline {
  title: string;
  source: string | undefined;
  url: string;
  published: Date | undefined;
}

export interface News {
  headlines: Headline[];
  /** Feeds that did not answer, so an empty or short list is not taken for a quiet day. */
  failed: string[];
}

/** Recent headlines, newest first. Keyless sources only; throws when no feed of the source answered. */
export async function fetchNews({
  source = DEFAULT_NEWS_SOURCE,
  query,
  lang = "en",
  limit = 8,
  fetcher = fetch,
  cache,
  now = () => new Date(),
  env = processEnv(),
  amendments = (network) => readNetworkReport({ network, fetcher }),
}: {
  source?: NewsSource;
  query?: string;
  lang?: Lang;
  limit?: number;
  fetcher?: typeof fetch;
  /** GitHub's answers; one per process when not given. */
  cache?: PriceCache;
  now?: () => Date;
  /** XRPLER_SEC_CONTACT: SEC's fair-access rule wants a contact in every request, and none is sent unless the user set it. */
  env?: Record<string, string | undefined>;
  /** Each mainnet's amendments, for `official`; replaced in tests. */
  amendments?: (network: MainNetwork) => Promise<NetworkReport>;
} = {}): Promise<News> {
  const read: Record<NewsSource, () => Promise<News>> = {
    google: () => readAll([googleNews({ query: query ?? DEFAULT_NEWS_QUERY, lang, fetcher })]),
    media: () => media({ query: query ?? TOPIC, lang, fetcher }),
    coinpost: () => coinPost({ query: query ?? TOPIC, fetcher }),
    official: () => official({ query, fetcher, cache, now, amendments }),
    filings: () => filings({ query, fetcher, now, contact: env.XRPLER_SEC_CONTACT }),
  };
  const { headlines, failed } = await read[source]();
  return { headlines: newestFirst(headlines).slice(0, limit), failed };
}

async function readText({ url, fetcher, name }: { url: URL; fetcher: typeof fetch; name: string }): Promise<string> {
  const response = await get({ url, fetcher, timeoutMs: 10_000 }).catch(named(name));
  if (!response.ok) throw new Error(`${name} answered ${response.status}`);
  return response.text().catch(named(name));
}

async function readXml(feed: { url: URL; fetcher: typeof fetch; name: string }): Promise<string> {
  const xml = await readText(feed);
  // A consent, captcha or error page answers 200 too; its empty list is not a quiet day.
  if (!/<(rss|feed|rdf:RDF)[\s>]/.test(xml)) throw new Error(`${feed.name} did not send a feed`);
  return xml;
}

async function readFeed(feed: { url: URL; fetcher: typeof fetch; name: string }): Promise<Headline[]> {
  return parseRss(await readXml(feed));
}

async function readAll(feeds: Promise<Headline[]>[]): Promise<News> {
  const settled = await Promise.allSettled(feeds);
  const failed = settled.flatMap((feed) => (feed.status === "rejected" ? [(feed.reason as Error).message] : []));
  if (failed.length === feeds.length) throw new Error(failed.join("; "));
  return { headlines: settled.flatMap((feed) => (feed.status === "fulfilled" ? feed.value : [])), failed };
}

/** Whether a title names any word of the query. */
function onTopic(query: string): (headline: Headline) => boolean {
  const words = query.split(/\s+OR\s+|\s+/i).map((w) => w.replace(/["()]/g, "").toLowerCase()).filter(Boolean);
  return ({ title }) => words.some((word) => title.toLowerCase().includes(word));
}

async function media({ query, lang, fetcher }: { query: string; lang: Lang; fetcher: typeof fetch }): Promise<News> {
  const feeds = MEDIA[lang].map(async ({ name, url }) => (await readFeed({ url: new URL(url), fetcher, name })).map((h) => ({ ...h, source: name })));
  const { headlines, failed } = await readAll(feeds);
  return { headlines: headlines.filter(onTopic(query)), failed };
}

const Releases = compile(arr(open({ tag_name: str(), name: nullable(str()), draft: bool(), prerelease: bool(), published_at: nullable(str()), html_url: str() })));
const Pulls = compile(arr(open({ number: num(), title: str(), created_at: str(), merged_at: nullable(str()), state: str(), html_url: str() })));
const Edgar = compile(
  open({ hits: open({ hits: arr(open({ _id: str(), _source: open({ adsh: str(), ciks: arr(str()), display_names: arr(str()), file_date: str(), form: str() }) })) }) }),
);

/** The xrpl.org blog, GA releases, new XLS pull requests and XRPL Labs incidents; `query` narrows by title. */
async function official({
  query,
  fetcher,
  cache,
  now,
  amendments,
}: {
  query: string | undefined;
  fetcher: typeof fetch;
  cache: PriceCache | undefined;
  now: () => Date;
  amendments: (network: MainNetwork) => Promise<NetworkReport>;
}): Promise<News> {
  // Lists GitHub refused now: one line names them, not one line each. A list kept from before is still shown.
  const refused: string[] = [];
  const github = (path: string, name: string, read: (json: unknown) => Headline[]) =>
    cachedGet({
      url: new URL(`https://api.github.com/repos/${path}`),
      label: name,
      freshMs: GITHUB_FRESH_MS,
      fetcher,
      now,
      cache,
      read: (json, readAt) => ({ readAt, headlines: read(json) }),
    }).then(
      ({ readAt, headlines }) => {
        if (now().getTime() - readAt.getTime() >= GITHUB_FRESH_MS) refused.push(`${name} since ${readAt.toISOString().slice(0, 16)}Z`);
        return headlines;
      },
      (error: Error) => {
        // cachedGet's own words for a 429 say "in a minute", which is not GitHub's limit.
        throw /rate limit/.test(error.message) ? new Error(name + GITHUB_REFUSED) : error;
      },
    );
  const releases = OFFICIAL_REPOS.map(({ repo, program }) =>
    github(`${repo}/releases?per_page=10`, `${program} releases`, (json) => {
      const answer = Releases.validate(json);
      if (!answer.ok) throw new Error(`${program} releases sent an unexpected answer`);
      return answer.value
        .filter((r) => !r.draft && !r.prerelease && !/nightly/i.test(`${r.tag_name} ${r.name ?? ""}`))
        .slice(0, RELEASES_EACH)
        .flatMap((r) => {
          const tag = cleanText(r.tag_name, 100);
          const url = webUrl(r.html_url);
          const published = dateOf(r.published_at ?? undefined);
          if (!tag || !url || !published) return [];
          return [{ title: tag.toLowerCase().includes(program.toLowerCase()) ? tag : `${program} ${tag}`, source: "GitHub releases", url, published }];
        });
    }),
  );
  const pulls = github("XRPLF/XRPL-Standards/pulls?state=all&sort=created&direction=desc&per_page=10", "XRPL-Standards pull requests", (json) => {
    const answer = Pulls.validate(json);
    if (!answer.ok) throw new Error("XRPL-Standards pull requests sent an unexpected answer");
    return answer.value.flatMap((p) => {
      const title = cleanText(p.title, 300);
      const url = webUrl(p.html_url);
      const state = p.merged_at ? "merged" : p.state === "open" ? "open" : "closed";
      return title && url ? [{ title: `XRPL-Standards PR #${p.number} (${state}): ${title}`, source: "XRPL-Standards", url, published: dateOf(p.created_at) }] : [];
    });
  });
  const incidents = readXml({ url: new URL(STATUS_FEED), fetcher, name: "XRPL Labs status" }).then((xml) =>
    parseAtom(xml)
      .slice(0, 5)
      .map((h) => ({ ...h, title: `XRPL Labs / Xaman incident: ${h.title}`, source: "status.xrpl-labs.com" })),
  );
  const unread: string[] = [];
  const ledgers = MAIN_NETWORKS.map(async (network) => {
    const report = await amendments(network).catch((error: Error) => {
      throw new Error(`${network} amendments: ${error.message}`);
    });
    // Its dates come with the votes: without them an activation would be missing and nobody told.
    if (report.ledger.activations?.error) unread.push(`${network} amendment activations: ${report.ledger.activations.error}`);
    if (report.votes.status === "failed" && !isXahau(network)) unread.push(`${network} amendment activations: ${report.votes.error}`);
    return amendmentNews(report);
  });
  const { headlines, failed } = await readAll([blog(fetcher), ...releases, xrplJs(fetcher), xrplPy(fetcher), xahaud(fetcher), pulls, incidents, ...ledgers]);
  refused.push(...failed.filter((reason) => reason.endsWith(GITHUB_REFUSED)).map((reason) => reason.slice(0, -GITHUB_REFUSED.length)));
  const others = failed.filter((reason) => !reason.endsWith(GITHUB_REFUSED));
  return { headlines: query ? headlines.filter(onTopic(query)) : headlines, failed: [...(refused.length ? [refused.join(", ") + GITHUB_REFUSED] : []), ...others, ...unread] };
}

/** What a ledger's amendments did lately: each majority held now, and the five newest activations whose date is known. */
function amendmentNews({ network, enabled, pending, threshold, ledger }: NetworkReport): Headline[] {
  const chain = isXahau(network) ? "Xahau" : "XRPL";
  // The date comes first: a panel cuts a long title at its end.
  const majorities = pending.flatMap(({ name, majority, voters, minVersion }) => {
    if (!majority) return [];
    // The ledger decides; the count is the VHS's, which can miss a validator's vote.
    const votes = voters && threshold ? ` (data.xrpl.org counts ${voters.length} yes votes of ${threshold.of}, ${threshold.needed} needed)` : "";
    const upgrade = minVersion ? `; servers older than xrpld ${minVersion} stop following the ledger then` : "";
    return [
      {
        title: `${chain} amendment ${name} activates ${utcMinute(majority.activates)} if it keeps its majority${votes}${upgrade}`,
        source: `${chain} ledger ${ledger.ledgerIndex}`,
        url: chain === "XRPL" ? "https://xrpl.org/resources/known-amendments" : "https://xahau.network/docs/features/amendments/",
        published: majority.since,
      },
    ];
  });
  const activations = enabled.flatMap(({ name, enabledAt }) =>
    enabledAt ? [{ title: `${chain} amendment ${name} is enabled`, source: `ledger ${enabledAt.ledgerIndex}`, url: explorerUrl({ network, kind: "tx", id: enabledAt.tx }), published: enabledAt.date }] : [],
  );
  return [...majorities, ...newestFirst(activations).slice(0, 5)];
}

const Npm = compile(open({ versions: map(obj({ deprecated: opt(unknown()) }, { open: true })), time: map(str()) }));
const STABLE = /^\d+(?:\.\d+)+$/;

/** A page that is no JSON fails the schema after it, which names the source. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function xrplJs(fetcher: typeof fetch): Promise<Headline[]> {
  const name = "npm (xrpl.js)";
  const answer = Npm.validate(parsed(await readText({ url: new URL(NPM_XRPL), fetcher, name })));
  if (!answer.ok) throw new Error(`${name} sent an unexpected answer`);
  const { versions, time } = answer.value;
  // `time` also keeps versions that were withdrawn, the compromised ones of 2025 among them.
  const published = Object.entries(versions).flatMap(([version, { deprecated }]) => {
    const date = STABLE.test(version) && !deprecated ? dateOf(time[version]) : undefined;
    return date ? [{ title: `xrpl.js ${version}`, source: "npm", url: `https://www.npmjs.com/package/xrpl/v/${version}`, published: date }] : [];
  });
  return newestFirst(published).slice(0, RELEASES_EACH);
}

async function xrplPy(fetcher: typeof fetch): Promise<Headline[]> {
  const items = await readFeed({ url: new URL(PYPI_XRPL), fetcher, name: "PyPI (xrpl-py)" });
  return items.filter(({ title }) => STABLE.test(title)).slice(0, RELEASES_EACH).map((h) => ({ ...h, title: `xrpl-py ${h.title}`, source: "PyPI" }));
}

/** xahaud's release tags carry their date: 2026.12.7-release+4453. */
async function xahaud(fetcher: typeof fetch): Promise<Headline[]> {
  const refs = await readText({ url: new URL(XAHAUD_REFS), fetcher, name: "xahaud's tags" });
  const releases = [...refs.matchAll(/ refs\/tags\/((\d{4})\.(\d{1,2})\.(\d{1,2})-release\+\d+)$/gm)].map(([, tag, year, month, day]) => ({
    title: `xahaud ${tag}`,
    source: "xahaud's git tags",
    url: `https://github.com/Xahau/xahaud/releases/tag/${encodeURIComponent(tag!)}`,
    published: new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))),
  }));
  if (!releases.length) throw new Error("xahaud's tags name no release");
  return newestFirst(releases).slice(0, RELEASES_EACH);
}

/** xrpl.org has no feed; its repo's blog sidebar lists posts newest first, and each post's front matter has its date. */
async function blog(fetcher: typeof fetch): Promise<Headline[]> {
  const raw = (path: string) => readText({ url: new URL(BLOG_RAW + path), fetcher, name: "xrpl.org blog" });
  const pages = [...(await raw("sidebars.yaml")).matchAll(/^\s*- page: (\d{4}\/[\w.-]+)\.md\s*$/gm)].slice(0, BLOG_POSTS).map(([, page]) => page!);
  if (!pages.length) throw new Error("xrpl.org blog sent no posts");
  const posts = await Promise.all(
    pages.map(async (page) => {
      const markdown = await raw(`${page}.md`);
      const date = /^date:\s*["']?(\d{4}-\d{2}-\d{2})["']?\s*$/m.exec(markdown)?.[1];
      const title = cleanText(/^# (.+)$/m.exec(markdown)?.[1], 300);
      // Undated is not the publisher's date: such a post is left out rather than placed by guess.
      return date && title ? [{ title, source: "xrpl.org blog", url: `https://xrpl.org/blog/${page}`, published: new Date(`${date}T00:00:00Z`) }] : [];
    }),
  );
  return posts.flat();
}

/** SEC EDGAR full-text search for the query (default "XRP") in the forms that matter, the 金融庁 feed on crypto, and JVCEA. */
async function filings({ query, fetcher, now, contact }: { query: string | undefined; fetcher: typeof fetch; now: () => Date; contact: string | undefined }): Promise<News> {
  const fsa = readFeed({ url: new URL(FSA_FEED), fetcher, name: "金融庁 (FSA)" }).then((items) =>
    items.filter((h) => CRYPTO_JA.test(h.title)).map((h) => ({ ...h, source: "金融庁 (FSA)" })),
  );
  const jvcea = readFeed({ url: new URL(JVCEA_FEED), fetcher, name: "JVCEA" }).then((items) => items.map((h) => ({ ...h, source: "JVCEA" })));
  return readAll([edgar({ query: query ?? '"XRP"', fetcher, now, contact }), fsa, jvcea]);
}

async function edgar({ query, fetcher, now, contact }: { query: string; fetcher: typeof fetch; now: () => Date; contact: string | undefined }): Promise<Headline[]> {
  if (!contact) throw new Error("SEC EDGAR needs a contact in every request: set XRPLER_SEC_CONTACT to your email");
  // It goes into a header: a line break would add headers of its own.
  if (!contact.includes("@") || /\p{Cc}/u.test(contact)) throw new Error("SEC EDGAR not asked: XRPLER_SEC_CONTACT must be an email address, without control characters");
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const url = new URL("https://efts.sec.gov/LATEST/search-index");
  url.search = new URLSearchParams({
    q: query,
    forms: EDGAR_FORMS,
    dateRange: "custom",
    startdt: day(new Date(now().getTime() - EDGAR_DAYS * 86_400_000)),
    enddt: day(now()),
  }).toString();
  const response = await get({ url, fetcher, timeoutMs: 15_000, headers: { "User-Agent": `xrpler ${contact.trim()}` } }).catch(named("SEC EDGAR"));
  if (!response.ok) throw new Error(`SEC EDGAR answered ${response.status}`);
  const answer = Edgar.validate(await response.json().catch(named("SEC EDGAR")));
  if (!answer.ok) throw new Error("SEC EDGAR sent an unexpected answer");
  // One filing is a hit per document that names the words (the 8-K and its exhibit): shown once.
  const seen = new Set<string>();
  return answer.value.hits.hits.flatMap(({ _id, _source: s }) => {
    const file = _id.split(":")[1] ?? "";
    const cik = Number(s.ciks[0]);
    const filer = cleanText(s.display_names[0]?.replace(/\s+/g, " "), 200);
    const published = /^\d{4}-\d{2}-\d{2}$/.test(s.file_date) ? new Date(`${s.file_date}T00:00:00Z`) : undefined;
    if (seen.has(s.adsh) || !/^\d{10}-\d{2}-\d{6}$/.test(s.adsh) || !/^[\w.-]+$/.test(file) || !Number.isInteger(cik) || !filer || !published) return [];
    seen.add(s.adsh);
    return [{ title: `${cleanText(s.form, 20) ?? "Filing"} filed by ${filer}`, source: "SEC EDGAR", url: `https://www.sec.gov/Archives/edgar/data/${cik}/${s.adsh.replace(/-/g, "")}/${file}`, published }];
  });
}

function googleNews({ query, lang, fetcher }: { query: string; lang: Lang; fetcher: typeof fetch }): Promise<Headline[]> {
  const url = new URL("https://news.google.com/rss/search");
  url.search = new URLSearchParams({ q: query, ...EDITIONS[lang] }).toString();
  return readFeed({ url, fetcher, name: "Google News" });
}

/**
 * CoinPost's own feed has only its latest ~16 articles on every topic and ignores tag filters; Google's index of the
 * site adds older ones, but matches words anywhere in an article. Both are kept to titles naming the topic. The two
 * list one article under different URLs, so they are deduplicated by title.
 */
async function coinPost({ query, fetcher }: { query: string; fetcher: typeof fetch }): Promise<News> {
  const { headlines, failed } = await readAll([
    readFeed({ url: new URL(COINPOST_FEED.url), fetcher, name: COINPOST_FEED.name }),
    googleNews({ query: `site:coinpost.jp (${query})`, lang: "ja", fetcher }),
  ]);
  const seen = new Set<string>();
  const articles = headlines
    .filter(onTopic(query))
    .map((h) => ({ ...h, source: "CoinPost" }))
    .filter((h) => !seen.has(h.title) && seen.add(h.title));
  return { headlines: articles, failed };
}

function newestFirst(headlines: Headline[]): Headline[] {
  return [...headlines].sort((a, b) => (b.published?.getTime() ?? 0) - (a.published?.getTime() ?? 0));
}

/** One element's text, safe to show: a feed's words reach the terminal and the model, so no control or bidi characters. */
function field({ xml, tag }: { xml: string; tag: string }): string | undefined {
  const raw = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1];
  return raw === undefined ? undefined : cleanText(decode(raw.trim().replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1")), 2048);
}

const webUrl = (url: string | undefined): string | undefined => (url && /^https?:\/\/[^\s\p{Cc}\p{Cf}]+$/u.test(url) ? url : undefined);

function dateOf(text: string | undefined): Date | undefined {
  // The FSA writes its zone as "JST", which Date does not parse.
  const date = text ? new Date(text.replace(/ JST$/, " +0900")) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
}

// ponytail: a regex reader for RSS 2.0 items (every feed here is flat); swap for an XML parser if a feed needs more.
export function parseRss(xml: string): Headline[] {
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const title = field({ xml: item!, tag: "title" });
    const url = webUrl(field({ xml: item!, tag: "link" }));
    if (!title || !url) return [];
    const source = field({ xml: item!, tag: "source" });
    // Google appends " - <source>" to every title; the source has its own field.
    const cleanTitle = source && title.endsWith(` - ${source}`) ? title.slice(0, -(source.length + 3)) : title;
    return [{ title: cleanTitle, source, url, published: dateOf(field({ xml: item!, tag: "pubDate" })) }];
  });
}

/** Atom entries (Statuspage's history.atom): title, the alternate link, and when it was published. */
function parseAtom(xml: string): Headline[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, entry]) => {
    const title = field({ xml: entry!, tag: "title" });
    const url = webUrl(/<link[^>]*\shref="([^"]+)"/.exec(entry!)?.[1]);
    return title && url ? [{ title, source: undefined, url, published: dateOf(field({ xml: entry!, tag: "published" })) }] : [];
  });
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** XML's named entities and numeric ones (WordPress writes ’ as &#8217;); an impossible code point is left as written. */
function decode(text: string): string {
  return text.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-f]+));/gi, (whole, name?: string, dec?: string, hex?: string) => {
    if (name) return ENTITIES[name.toLowerCase()]!;
    const code = dec ? Number(dec) : Number.parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

export function formatAge(published: Date | undefined, now = new Date()): string {
  if (!published) return "";
  const minutes = Math.max(0, Math.round((now.getTime() - published.getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}
