import type { RpcClient } from "xrp-dev/client";

/** A fake node as a fetch, for tests that enter through a tool, which makes its own client. Other URLs go to `rest`. */
export const overHttp = (node: Pick<RpcClient, "request">, rest: typeof fetch = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch): typeof fetch =>
  (async (input: Request | string | URL, init?: RequestInit) => {
    if (init?.method !== "POST") return rest(input, init);
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params: [object] };
    try {
      return Response.json({ result: { ...((await node.request(method as never, params[0] as never)) as object), status: "success" } });
    } catch (error) {
      return Response.json({ result: { status: "error", error: (error as { code?: string }).code ?? "internal" } });
    }
  }) as unknown as typeof fetch;

/** Objects whose keys are data (a currency, an amendment, a ledger field), where one more key would be one more entry. */
const KEYED = new Set(["account_flags", "features", "obligations", "chainBalances", "TRANSACTION_TYPES", "FinalFields", "PreviousFields", "NewFields"]);

/** `{ ModifiedNode: … }`: its one key says which kind it holds, so nothing is ever beside it. */
const isKind = (value: object): boolean => /^(Created|Modified|Deleted)Node$/.test(Object.keys(value).join());

/** An answer from a node or a site that has begun to send more than xrpler knows. */
export const grown = (value: unknown, keyed = false): unknown =>
  Array.isArray(value)
    ? value.map((item) => grown(item))
    : value === null || typeof value !== "object"
      ? value
      : { ...Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, grown(inner, KEYED.has(key))])), ...(keyed || isKind(value) ? {} : { added_since: true }) };

/** A fake node whose every object has a field xrpler has never heard of, as a real node's have: answers here are trimmed. */
export function newer<T extends { request(...args: never[]): Promise<unknown> }>(node: T): T {
  return { ...node, request: async (...args: never[]) => grown(await node.request(...args)) };
}
