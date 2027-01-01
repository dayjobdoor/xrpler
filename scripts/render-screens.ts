// `bun run render:screens` takes the README's screenshot from a real pi: vhs (charm.sh/vhs) types into it. No seed or
// token is passed on, and no model is asked.
import { record } from "./pi.ts";

const command = (text: string, shown: string) => [`Type "${text}"`, "Sleep 500ms", "Enter", `Wait+Screen@60s /${shown}/`, "Sleep 1s"];

await record({
  files: ["xrp.png"],
  theme: "hamon",
  width: 1040,
  height: 680,
  settings: ["Output screen.gif"],
  network: "mainnet",
  steps: ["Show", ...command("/xrp price", "TradingView"), ...command("/xrp amendments", "UNL vl"), "Screenshot xrp.png", "Sleep 500ms"],
});
