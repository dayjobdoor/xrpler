---
name: verify-xrpler
description: "Drive a real pi with this checkout's xrpler loaded and keep the evidence: type /xrp commands into its terminal, approve or decline a testnet signature, or ask the model a question and see which tools it called. Use after changing an extension, a tool, its description, a skill or on-screen text, when the user reports something wrong on screen, or when asked to verify, try out or screenshot xrpler. Not for logic that bun run check already proves."
---

# Verify xrpler

xrpler has no server. A user meets it in pi's terminal: slash commands, panels, approval dialogs, and the tools the model calls. `scripts/xrpler.ts` starts pi in a throwaway home, drives it, and keeps what it saw. Run everything from the repo root.

```bash
X=.agents/skills/verify-xrpler/scripts/xrpler.ts
$X doctor
$X screen <run> [--network testnet] [--wallet] [--model] [--lang en|ja] [--cols 110] [--rows 45] <<'E'
…vhs commands…
E
$X ask <run> "<question>"
```

`<run>` names the evidence folder: lowercase letters, digits, hyphens. The exit code is 0 only when everything waited for was seen, or the model answered without an error.

## Launch

- Once per checkout: `mise install` and `bun install`. `mise` brings pi; vhs, ttyd and ffmpeg must be on the PATH too.
- Nothing stays running between runs. `screen` starts pi, waits for xrpler's footer (`◆ xrpl:testnet`, or `● xrpl:mainnet`), runs the steps and stops pi. `ask` runs `pi -p`.
- Each run has its own home, so runs can go side by side. On a busy machine run one at a time: a load average above 100 makes waits time out.

## Doctor

`$X doctor` changes nothing. It checks pi's version against the one the types are pinned to, the tools, the checkout, and whether a model is available. A missing model prints `no` and does not fail doctor: without one `ask` and `--model` cannot run; everything else can.

## Drive

Steps are [vhs](https://github.com/charmbracelet/vhs) commands, one a line:

```
Type "/xrp price"
Sleep 500ms
Enter
Wait+Screen@30s /CoinGecko/
Screenshot price.png
```

- `Wait+Screen@<seconds>s /<regex>/` is the check. Wait for text only the new screen has; the command just typed is on the screen as well. `Sleep` proves nothing.
- Keep `Sleep 500ms` between a command and `Enter`: pi's completion list needs to settle.
- The signing and mainnet-switch dialogs start on `→ No`: `Enter` declines, `Down` then `Enter` approves. The tax dialogs start on `→ Yes`: `Enter` accepts, `Down` then `Enter` declines. `Escape` cancels any of them.
- `--wallet` makes a new random testnet seed that nobody sees; `/xrp fund` gives it 100 test XRP. The caller's `XRPL_SEED` never reaches pi, and mainnet signing stays off.
- `--model` and `ask` use the shell's provider keys or the user's pi login (linked, so a refreshed token is kept), and cost a little. Everything else runs without a model.
- Recipes by feature, with text to wait for: [features/README.md](features/README.md). Read it before writing your own.

## Evidence

Each run writes `/tmp/xrpler-verify/<run>-<UTC time>/` and prints the path:

| File | Holds |
|---|---|
| `steps.tape` | What was typed |
| `screens.txt` | Every different screen in order. After a failed `Wait`, the last one is what it was looking at |
| `end.png` and your own `Screenshot` files | The screen with its colors |
| `files/` | What xrpler wrote into the folder pi was started in, such as a tax export |
| `answer.txt`, `stderr.txt` | For `ask`: the model, each tool call with its arguments, the answer |

A proof needs:

- the user's own way in, and the screens before and after, not only the last one. Read `screens.txt`; do not trust the exit code alone.
- the effect outside pi too: a payment by its hash from a node, an export by its files.
- for a tool or skill change, `ask` with a user's words, and the tool in the list. An answer without the tool call proves nothing about the tool.
- the live number's source and time. Prices and ledgers move, so compare shape and source, not values.

## Cleanup

A run removes its own home, pi and terminal, also after a failure; the evidence stays. Only a run that was killed can leave a home behind: `ls -d "${TMPDIR:-/tmp}"/xrpler-home-*`, and delete the ones no running pi uses. Never kill pi by name: the user's own session is pi too.

Delete evidence when the task is done with it: `rm -r /tmp/xrpler-verify/<run>-<time>`.
