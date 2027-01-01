// What pi would only report at load time (or never): skill frontmatter it rejects, resources missing from the npm
// package, manifests that disagree. Mirrors pi's skill rules (docs/skills.md): name is the directory name,
// lowercase letters, digits and single hyphens, at most 64 characters; description at most 1024.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkThemes } from "./themes.ts";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  name: string;
  version: string;
  pi: { extensions: string[]; skills: string[]; themes: string[] };
};
const plugin = JSON.parse(readFileSync("plugin.json", "utf8")) as { name: string; version: string };

const failures: string[] = [];
const fail = (message: string) => failures.push(message);

if (plugin.name !== pkg.name || plugin.version !== pkg.version) {
  fail(`plugin.json ${plugin.name}@${plugin.version} differs from package.json ${pkg.name}@${pkg.version}`);
}
for (const extension of pkg.pi.extensions) if (!existsSync(extension)) fail(`${extension}: listed in pi.extensions, missing`);

for (const root of pkg.pi.skills) {
  for (const dir of readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) {
      if (dir.name.endsWith(".md")) fail(`${join(root, dir.name)}: pi may load a loose .md as a skill`);
      continue;
    }
    const path = join(root, dir.name, "SKILL.md");
    if (!existsSync(path)) {
      fail(`${path}: missing`);
      continue;
    }
    const front = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(path, "utf8").replace(/\r\n/g, "\n"))?.[1];
    let meta: { name?: unknown; description?: unknown } = {};
    try {
      meta = (front ? Bun.YAML.parse(front) : {}) as typeof meta;
    } catch (error) {
      fail(`${path}: frontmatter is not YAML (${(error as Error).message})`);
      continue;
    }
    if (meta.name !== dir.name) fail(`${path}: name ${String(meta.name)}, want ${dir.name}`);
    if (!/^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(dir.name)) fail(`${path}: name breaks pi's naming rule`);
    if (typeof meta.description !== "string" || !meta.description.trim()) fail(`${path}: no description`);
    else if (meta.description.length > 1024) {
      fail(`${path}: description is ${meta.description.length} characters, pi documents 1024`);
    }
  }
}

// One line per file: "packed 2.16KB package.json".
const packed = execFileSync("bun", ["pm", "pack", "--dry-run", "--ignore-scripts"], { encoding: "utf8" });
const shipped = new Set([...packed.matchAll(/^packed \S+ (.+)$/gm)].map((match) => match[1]!));
for (const error of checkThemes(pkg.pi.themes)) fail(error);

const tracked = [...pkg.pi.skills, ...pkg.pi.themes, "extensions", "mcp", "assets/themes", "docs"]
  .flatMap((root) => readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name !== ".DS_Store").map((entry) => join(entry.parentPath, entry.name)))
  .concat(["mcp.json", "plugin.json", "LICENSE", "README.md", "assets/icon.png", "assets/image.jpg", "assets/xrp.png"])
  .map((path) => path.replace(/^\.\//, ""));
for (const file of tracked) if (!shipped.has(file)) fail(`${file}: not in the npm package`);

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`check: ${tracked.length} package files, ${pkg.pi.skills.length} skill root(s) ok`);
