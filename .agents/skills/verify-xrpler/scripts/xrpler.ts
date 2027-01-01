#!/usr/bin/env bun
// Drives a real pi with this checkout's xrpler loaded, in a throwaway HOME, and keeps the evidence. See ../SKILL.md.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { piEnv, piHome, READY, repo } from "../../../../scripts/pi.ts";

const evidenceRoot = "/tmp/xrpler-verify";
const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    network: { type: "string", default: "testnet" },
    cols: { type: "string", default: "110" },
    rows: { type: "string", default: "45" },
    lang: { type: "string", default: "en" },
    wallet: { type: "boolean", default: false },
    model: { type: "boolean", default: false },
  },
});
const [command, name, question] = positionals;

const tell = (argv: string[]): string | null => {
  try {
    const { exitCode, stdout } = Bun.spawnSync(argv, { cwd: repo, stderr: "ignore" });
    return exitCode === 0 ? stdout.toString().trim() : null;
  } catch {
    return null;
  }
};

function evidence(run: string | undefined): string {
  if (!run || !/^[a-z0-9-]+$/.test(run)) throw new Error("name the run first, in lowercase letters, digits and hyphens");
  const dir = join(evidenceRoot, `${run}-${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function hasModel(): boolean {
  const { home, remove } = piHome({ model: true });
  try {
    return /^\S+ +\S+ +\d/m.test(Bun.spawnSync(["pi", "--list-models"], { cwd: home, env: piEnv({ home, model: true, network: flags.network }) }).stdout.toString());
  } finally {
    remove();
  }
}

function doctor(): boolean {
  const want = (require(join(repo, "package.json")) as { devDependencies: Record<string, string> }).devDependencies["@earendil-works/pi-coding-agent"]!;
  const version = tell(["pi", "--version"]);
  const checks: [string, boolean, string][] = [
    ["pi", version === want, version === want ? version : `${version ?? "missing"}, the types are pinned to ${want}: put mise's on the PATH`],
    ["vhs, ttyd, ffmpeg", ["vhs", "ttyd", "ffmpeg"].every((tool) => Bun.which(tool)), ["vhs", "ttyd", "ffmpeg"].map((tool) => `${tool} ${Bun.which(tool) ? "found" : "MISSING"}`).join(", ")],
    ["dependencies", existsSync(join(repo, "node_modules/xrp-dev")), "node_modules (bun install)"],
    ["checkout", true, `${tell(["git", "rev-parse", "--short", "HEAD"])}, ${tell(["git", "status", "--short"]) ? "with uncommitted changes" : "clean"}`],
  ];
  for (const [what, ok, detail] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${detail}`);
  // Most screens need no model, so its absence only rules out ask and --model.
  console.log(`${version !== null && hasModel() ? "ok  " : "no  "} a model for ask and --model: a provider key in the environment or pi's /login`);
  return checks.every(([, ok]) => ok);
}

/** Types the vhs commands on stdin into a fresh pi. Fails when a Wait does not see its text in time. */
async function screen(): Promise<boolean> {
  const steps = await Bun.stdin.text();
  if (!/^Wait\+Screen/m.test(steps)) throw new Error("the steps on stdin need a Wait+Screen: without one nothing is proved");
  const out = evidence(name);
  const { home, work, remove } = piHome({ model: flags.model });
  const tape = [
    // vhs takes no absolute path, so it runs in the evidence folder and pi starts elsewhere.
    "Output screens.txt",
    "Set Shell bash",
    "Set FontSize 14",
    "Set Padding 10",
    `Set Width ${Math.ceil(Number(flags.cols) * 9.3) + 25}`,
    `Set Height ${Math.ceil(Number(flags.rows) * 17) + 20}`,
    `Type "cd ${work}; clear; pi --no-session -e ${repo}"`,
    "Enter",
    ...READY,
    steps.trim(),
    "Screenshot end.png",
    "Sleep 500ms",
  ].join("\n");
  writeFileSync(join(out, "steps.tape"), tape);
  try {
    const vhs = Bun.spawnSync(["vhs", "steps.tape"], {
      cwd: out,
      env: piEnv({ home, model: flags.model, network: flags.network, lang: flags.lang, wallet: flags.wallet }),
      stdout: "pipe",
      stderr: "pipe",
    });
    const files = [...new Bun.Glob("**/*").scanSync({ cwd: work })];
    for (const file of files) await Bun.write(join(out, "files", file), Bun.file(join(work, file)));
    const frames = (await Bun.file(join(out, "screens.txt")).text().catch(() => "")).split(/^─{80}\n/m).map((frame) => frame.replace(/\n{3,}/g, "\n\n").trimEnd());
    const seen = frames.filter((frame, i) => frame.trim() && frame !== frames[i - 1]);
    // The screen a failed Wait was looking at is only in vhs's error.
    const [, failure, last] = vhs.stderr.toString().match(/failed to execute command: (.*?)(?:; last value was: ([\s\S]*))?$/) ?? [];
    if (last) seen.push(last.replace(/ +$/gm, "").replace(/\n{3,}/g, "\n\n").trimEnd());
    writeFileSync(join(out, "screens.txt"), seen.join(`\n${"═".repeat(80)}\n`));
    console.log(seen.at(-1) ?? "(nothing was drawn)");
    if (files.length) console.log(`written by the app: ${files.join(", ")}`);
    if (vhs.exitCode !== 0) console.log(`FAILED: ${failure ?? (vhs.stderr.toString().trim() || `vhs exited with ${vhs.exitCode}`)}`);
    console.log(`evidence: ${out}`);
    return vhs.exitCode === 0;
  } finally {
    remove();
  }
}

/** One question to the user's model in print mode: which tools it called, with what, and the answer. */
async function ask(): Promise<boolean> {
  if (!question) throw new Error('ask <run> "<question>"');
  const out = evidence(name);
  const { home, work, remove } = piHome({ model: true });
  try {
    const pi = Bun.spawn(["pi", "--no-session", "-e", repo, "--mode", "json", "-p", question], {
      cwd: work,
      env: piEnv({ home, model: true, network: flags.network, lang: flags.lang }),
      stdin: "ignore",
      stderr: Bun.file(join(out, "stderr.txt")),
      timeout: 400_000,
    });
    const events = (await new Response(pi.stdout).text()).split("\n").flatMap((line) => {
      try {
        return [JSON.parse(line) as { type?: string; toolName?: string; args?: unknown; message?: { role?: string; provider?: string; model?: string; errorMessage?: string; content?: { type: string; text?: string }[] } }];
      } catch {
        return [];
      }
    });
    await pi.exited;
    const tools = events.filter((e) => e.type === "tool_execution_start").map((e) => `${e.toolName} ${JSON.stringify(e.args).slice(0, 160)}`);
    const said = events.filter((e) => e.type === "message_end" && e.message?.role === "assistant").map((e) => e.message!);
    const answer = said.at(-1)?.content?.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("") ?? "";
    const error = said.at(-1)?.errorMessage ?? (pi.signalCode ? `stopped by ${pi.signalCode} after 400 s` : undefined);
    const report = [`Q: ${question}`, `model: ${said.at(-1)?.provider}/${said.at(-1)?.model}`, `tools (${tools.length}):`, ...tools.map((tool) => `  ${tool}`), "", answer, ...(error ? [`FAILED: ${error}`] : [])].join("\n");
    writeFileSync(join(out, "answer.txt"), report);
    console.log(`${report}\nevidence: ${out}`);
    return !error && answer !== "";
  } finally {
    remove();
  }
}

const commands: Record<string, () => boolean | Promise<boolean>> = { doctor, screen, ask };
const run = commands[command ?? ""];
if (!run) {
  console.error("xrpler.ts doctor | screen <run> [--network testnet] [--wallet] [--model] [--lang en] [--cols 110] [--rows 45] < steps | ask <run> \"<question>\"");
  process.exit(2);
}
process.exit((await run()) ? 0 : 1);
