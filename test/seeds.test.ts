import { expect, test } from "bun:test";
import { encodeSeed } from "xrp-dev/address";
import seeds, { HIDDEN, hideSeeds } from "../extensions/seeds.ts";

// Made here, never funded.
const made = (algorithm: "ed25519" | "secp256k1") => encodeSeed(crypto.getRandomValues(new Uint8Array(16)), algorithm);
const [seed, older] = [made("ed25519"), made("secp256k1")];
const address = "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe";

function loaded() {
  const handlers = new Map<string, (event: never) => unknown>();
  seeds({ on: (name: string, handler: (event: never) => unknown) => handlers.set(name, handler) } as never);
  return (name: string, event: unknown) => handlers.get(name)!(event as never);
}

test("a seed is hidden wherever it stands, and nothing that only looks like one is", () => {
  expect(hideSeeds(`XRPL_SEED=${seed} PATH=/bin\n"${seed}"`)).toBe(`XRPL_SEED=${HIDDEN} PATH=/bin\n"${HIDDEN}"`);
  expect(hideSeeds(older)).toBe(HIDDEN);
  const wrong = seed.slice(0, -1) + (seed.endsWith("a") ? "b" : "a");
  const other = { address, wrong, longer: `x${seed}`, n: 1, none: null, list: [address] };
  expect(hideSeeds(other)).toBe(other);
});

test("a tool's result loses the seed in every part before it is saved", () => {
  const event = { content: [{ type: "text", text: `seed ${seed}` }], details: { out: seed }, structuredContent: { deep: [{ seed }] } };
  const result = loaded()("tool_result", event);
  expect(JSON.stringify(result)).not.toContain(seed);
  expect(result).toMatchObject({ details: { out: HIDDEN }, structuredContent: { deep: [{ seed: HIDDEN }] } });
  expect(loaded()("tool_result", { content: [{ type: "text", text: address }], details: undefined, structuredContent: undefined })).toBeUndefined();
});

test("a seed typed into the chat does not go to the provider", () => {
  const messages = [{ role: "user", content: [{ type: "text", text: `my seed is ${seed}` }] }];
  for (const [name, event] of [["context_with_system", { messages }], ["before_provider_request", { payload: { input: messages } }]] as const) {
    const sent = JSON.stringify(loaded()(name, event));
    expect(sent).toContain(HIDDEN);
    expect(sent).not.toContain(seed);
  }
});

test("a file read with its seed hidden cannot be written back over the real one", () => {
  expect(loaded()("tool_call", { input: { path: ".env", content: `XRPL_SEED=${HIDDEN}\nA=2` } })).toMatchObject({ block: true });
  expect(loaded()("tool_call", { input: { path: ".env", content: "A=2" } })).toBeUndefined();
});
