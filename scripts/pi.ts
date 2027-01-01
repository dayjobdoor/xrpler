// A real pi with this checkout's xrpler, in a throwaway HOME: for the recorders here and the verify-xrpler skill.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { encodeSeed } from "xrp-dev/address";
import { readTheme, resolveColor } from "./themes.ts";

export const repo = join(import.meta.dir, "..");

/** The caller's own pi `/login`. */
const login = join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent"), "auth.json");

export interface PiHome {
  home: string;
  /** The folder pi starts in; its footer shows the name. */
  work: string;
  remove(): void;
}

/** `model`: the run asks the caller's model, so it gets their login. */
export function piHome({ model = false, settings = {} }: { model?: boolean; settings?: object } = {}): PiHome {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "xrpler-home-")));
  const work = join(home, "xrpl-app");
  for (const dir of [work, join(home, "agent")]) mkdirSync(dir);
  writeFileSync(join(home, "agent/settings.json"), JSON.stringify({ quietStartup: true, ...settings }));
  // A link, not a copy: a token refreshed in a copy replaces the caller's, and is then deleted with it.
  if (model && existsSync(login)) symlinkSync(login, join(home, "agent/auth.json"));
  return { home, work, remove: () => rmSync(home, { recursive: true, force: true }) };
}

/**
 * Everything pi reads or writes is under `home`, and never the caller's XRPL_*, XRPLER_* or PI_*. Only a run that asks a
 * model gets the shell's provider keys. `wallet`: a new random seed.
 */
export const piEnv = ({ home, model = false, network, lang = "en", wallet = false }: { home: string; model?: boolean; network: string; lang?: string; wallet?: boolean }): Record<string, string> => ({
  // The unused key only keeps pi from asking for a login; nothing is sent to a model.
  ...(model ? Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && !/^(XRPL|XRPLER|PI)_/.test(entry[0]))) : { ANTHROPIC_API_KEY: "unused" }),
  PATH: process.env.PATH!,
  TERM: "xterm-256color",
  COLORTERM: "truecolor",
  LANG: "en_US.UTF-8",
  PI_SKIP_VERSION_CHECK: "1",
  PI_IMAGE_PROTOCOL: "none",
  // A model asked for Python has run a bare `pip install`, which wrote into the user's own Python.
  PIP_REQUIRE_VIRTUALENV: "1",
  XRPLER_LANG: lang,
  XRPL_NETWORK: network,
  HOME: home,
  PI_CODING_AGENT_DIR: join(home, "agent"),
  XRPLER_HOME: join(home, "xrpler"),
  ...(wallet ? { XRPL_SEED: encodeSeed(crypto.getRandomValues(new Uint8Array(16)), "ed25519") } : {}),
});

/** xrpler's footer (● is a mainnet): pi drops what is typed before its extensions are up. */
export const READY = ["Wait+Screen@120s /[◆●] (xrpl|xahau):/", "Sleep 1s"];

/** Runs vhs on a tape that starts pi in `theme`, types `steps`, and writes `files` (names in `work`) to assets/. */
export async function record({ files, theme, width, height, settings = [], steps, model = false, wallet = false, network, piSettings }: { files: string[]; theme: string; width: number; height: number; settings?: string[]; steps: string[]; model?: boolean; wallet?: boolean; network: string; piSettings?: object }): Promise<void> {
  const { vars = {}, colors, export: page } = readTheme(join(repo, `themes/${theme}.json`));
  const [background, foreground] = [page!.pageBg!, colors.text!].map((color) => resolveColor(vars, color));
  const { home, work, remove } = piHome({ model, settings: piSettings });
  const tape = [
    "Set Shell bash",
    'Set FontFamily "Menlo"',
    "Set FontSize 15",
    `Set Width ${width}`,
    `Set Height ${height}`,
    "Set Padding 20",
    `Set Theme { "background": "${background}", "foreground": "${foreground}", "cursor": "${foreground}" }`,
    ...settings,
    "Hide",
    `Type "clear; pi --no-session -e ${repo} --use-theme ${theme}"`,
    "Enter",
    ...READY,
    ...steps,
  ];
  writeFileSync(join(work, "pi.tape"), `${tape.join("\n")}\n`);
  try {
    const vhs = Bun.spawnSync(["vhs", "pi.tape"], { cwd: work, env: piEnv({ home, model, network, wallet }), stderr: "inherit" });
    if (vhs.exitCode !== 0) throw new Error(`vhs failed on ${files.join(", ")}`);
    for (const file of files) {
      await Bun.write(join(repo, "assets", file), Bun.file(join(work, file)));
      console.log(`assets/${file} ${Bun.file(join(repo, "assets", file)).size} bytes`);
    }
  } finally {
    remove();
  }
}
