// `bun run render:demo` records assets/demo.gif (README) and assets/demo.mp4 (pi's gallery) from a real pi: the user's
// model is asked for a payment, and nothing is signed until the dialog is approved. The payment is real, on testnet,
// from a new random wallet. It costs one short model call.
import { record } from "./pi.ts";

const files = ["demo.gif", "demo.mp4"];

await record({
  files,
  theme: "hamon",
  width: 1040,
  height: 760,
  settings: [...files.map((file) => `Output ${file}`), "Set Framerate 15", "Set TypingSpeed 45ms"],
  piSettings: { hideThinkingBlock: true },
  model: true,
  wallet: true,
  network: "testnet",
  steps: [
    'Type "/xrp fund"',
    "Sleep 500ms",
    "Enter",
    "Wait+Screen@120s /· 100 XRP/",
    "Sleep 1s",
    "Show",
    "Sleep 1s",
    'Type "Send 1 XRP to rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe. No tag, no memo."',
    "Sleep 700ms",
    "Enter",
    "Sleep 1500ms",
    // The model's thinking time is cut; everything after the dialog opens runs in real time.
    "Hide",
    "Wait+Screen@300s /→ No/",
    "Show",
    "Sleep 7s",
    "Down",
    "Sleep 1500ms",
    "Enter",
    "Wait+Screen@180s /✓ tesSUCCESS/",
    "Sleep 7s",
  ],
});
