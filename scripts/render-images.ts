// `bun run render:images` renders assets/icon.svg to icon.png (the /xrp card), and with `--banner` also assets/image.jpg
// (README, pi's gallery): a scene in Blender (render-image.py), with the text set over it here. Needs blender and ffmpeg.
import { Resvg } from "@resvg/resvg-js";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WIDTH = 1280;
const png = (svg: string, width?: number) => new Resvg(svg, { font: { loadSystemFonts: true }, ...(width ? { fitTo: { mode: "width", value: width } } : {}) }).render().asPng();
const icon = readFileSync("assets/icon.svg", "utf8");
writeFileSync("assets/icon.png", png(icon));

if (process.argv.includes("--banner")) {
  const folder = mkdtempSync(join(tmpdir(), "xrpler-banner-"));
  const save = async (name: string, url: string) => {
    const answer = await fetch(url, { headers: { "User-Agent": "xrpler" } });
    if (!answer.ok) throw new Error(`HTTP ${answer.status} from ${url}`);
    await Bun.write(join(folder, name), answer);
  };
  // Poly Haven's textures are CC0; the moon is NASA's (Scientific Visualization Studio, CGI Moon Kit), free of copyright.
  await save("moon.jpg", "https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_2k.jpg");
  for (const asset of ["wood_table_001", "black_walnut_veneer_01", "rough_linen"])
    for (const kind of ["Diffuse", "Rough", "nor_gl"]) {
      const files = (await (await fetch(`https://api.polyhaven.com/files/${asset}`, { headers: { "User-Agent": "xrpler" } })).json()) as Record<string, Record<"2k", { jpg: { url: string } }>>;
      await save(`${asset}_${kind}.jpg`, files[kind]!["2k"].jpg.url);
    }
  const symbol = [...icon.matchAll(/<path [^>]+>/g)].join("");
  writeFileSync(join(folder, "xrp.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 424">${symbol}</svg>`);
  writeFileSync(join(folder, "page.png"), png(ledgerPages(), 2048));

  const scene = join(folder, "scene.png");
  // Twice the size, then scaled down: finer than more samples.
  const blender = Bun.spawnSync(["blender", "-b", "--python-exit-code", "1", "-P", "scripts/render-image.py", "--", folder, scene, String(WIDTH * 2), "160"]);
  if (blender.exitCode !== 0) throw new Error(blender.stderr.toString().slice(-2000) || blender.stdout.toString().slice(-2000));
  writeFileSync(join(folder, "text.png"), png(text(), WIDTH * 2));
  const ffmpeg = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", "-i", scene, "-i", join(folder, "text.png"), "-filter_complex", `[0][1]overlay=format=auto,scale=${WIDTH}:-1:flags=lanczos`, "-q:v", "2", "-update", "1", "assets/image.jpg"]);
  if (ffmpeg.exitCode !== 0) throw new Error(ffmpeg.stderr.toString());
  console.log(`assets/image.jpg ${Bun.file("assets/image.jpg").size} bytes (scene in ${folder})`);
}

/** The moon's halo, darker corners, and the words, on a transparent sheet. */
function text(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 640">
  <defs>
    <radialGradient id="halo"><stop offset="0.3" stop-color="#ffe9bd" stop-opacity="0.34"/><stop offset="0.5" stop-color="#ffe2ab" stop-opacity="0.12"/><stop offset="1" stop-color="#ffe2ab" stop-opacity="0"/></radialGradient>
    <radialGradient id="corners" cx="0.5" cy="0.5" r="0.75"><stop offset="0.62" stop-color="#02040c" stop-opacity="0"/><stop offset="1" stop-color="#02040c" stop-opacity="0.6"/></radialGradient>
  </defs>
  <circle cx="753" cy="98" r="250" fill="url(#halo)"/>
  <rect width="1280" height="640" fill="url(#corners)"/>
  <text x="166" y="128" fill="#fff6dc" font-family="Menlo, monospace" font-size="112" font-weight="700">xrpler</text>
  <text x="170" y="178" fill="#e6ebf7" font-family="Avenir Next, Helvetica, sans-serif" font-size="33" font-weight="500">The XRP Ledger, for Pi</text>
  <text x="170" y="214" fill="#f2cd8c" font-family="Avenir Next, Helvetica, sans-serif" font-size="21" font-weight="500">Look anything up. Sign only what you approve.</text>
</svg>`;
}

/** Two ruled pages of a ledger, written by hand. */
function ledgerPages(): string {
  const rows = [["Payment", "1 XRP"], ["OfferCreate", "2.5 XRP"], ["TrustSet", "RLUSD"], ["AMMDeposit", "40 XRP"], ["Payment", "12 RLUSD"], ["EscrowFinish", "500 XRP"], ["NFTokenMint", "1"], ["Payment", "25 XRP"], ["OfferCancel", "–"], ["Payment", "3 RLUSD"], ["CheckCash", "8 XRP"], ["Payment", "100 XRP"]];
  const page = (x: number, from: number, to: number) =>
    [["ledger", "tx", "amount"], ...rows.slice(from, to).map(([tx, amount], i) => [(109_381_329 + from + i).toLocaleString("en"), tx!, amount!])]
      .map(([ledger, tx, amount], i) => `<text y="${168 + i * 82}"><tspan x="${x}">${ledger}</tspan><tspan x="${x + 242}">${tx}</tspan><tspan x="${x + 455}">${amount}</tspan></text>`)
      .join("");
  const lines = Array.from({ length: 10 }, (_, i) => `<path d="M50 ${190 + i * 82}H670M740 ${190 + i * 82}H1360"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1410 990"><rect width="1410" height="990" fill="#efe3c6"/>
  <g stroke="#8fa3c4" stroke-width="2">${lines}</g><path stroke="#c98a7c" stroke-width="2" d="M290 110V930M500 110V930M980 110V930M1190 110V930"/>
  <g fill="#27325a" font-family="Bradley Hand, cursive" font-weight="700" font-size="34">${page(60, 0, 8)}${page(750, 8, 12)}</g></svg>`;
}
