import { dexTools } from "../extensions/defi/dex-tools.ts";
import { lendingTools } from "../extensions/defi/lending-tools.ts";
import { simulateTools } from "../extensions/defi/simulate.ts";
import type { ReadTool } from "../extensions/tool.ts";
import { accountTools } from "../extensions/ledger/account-tools.ts";
import { supplyTools } from "../extensions/ledger/supply-tools.ts";
import { tokenTools } from "../extensions/ledger/token-tools.ts";
import { structureTools } from "../extensions/market/structure-tools.ts";
import { venueTools } from "../extensions/market/venue-tools.ts";

/** What the MCP server serves: the same read-only tools pi registers, in a fixed order. */
export const mcpTools: readonly ReadTool[] = [
  ...accountTools,
  ...tokenTools,
  ...supplyTools,
  ...venueTools,
  ...structureTools,
  ...dexTools,
  ...lendingTools,
  ...simulateTools,
];
