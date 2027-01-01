import { type Category, changedOnTheWay, type Entry, isLpToken, paidOutOfVault, type Settings } from "./types.ts";

/**
 * What an entry most likely was. `sure` only where the ledger itself settles it; an asset that only arrives or only
 * leaves could be a purchase, wages, a gift or the user's own coins, which only the user knows.
 */
export function suggest({ entry, settings }: { entry: Entry; settings: Settings }): { category: Category; sure: boolean } {
  const { received, sent, type, counterparty } = entry;
  if (!received.length && !sent.length) return { category: { kind: "none" }, sure: true };
  // An LP token moving alone is no deposit or withdrawal: it went to another account, or was bid for the auction slot.
  if (received.length && sent.length && [...received, ...sent].some(({ asset }) => isLpToken(asset))) return { category: { kind: "liquidity" }, sure: true };
  // Coins out of someone else's vault are a payment like any other; the user's own, paid to someone else, have no rule (rules.md §7 Q).
  if (paidOutOfVault(entry) && !betweenOwn({ entry, settings })) {
    if (sent.length) return { category: { kind: "vault" }, sure: false };
  } else if (type.startsWith("Vault")) return { category: { kind: "vault" }, sure: true };
  if (type.startsWith("Loan")) return { category: { kind: "loan" }, sure: true };
  // Movements are netted per asset, so whatever left and whatever arrived are different assets.
  if (received.length && sent.length) return { category: { kind: "trade" }, sure: true };
  if (betweenOwn({ entry, settings })) return { category: { kind: "self" }, sure: true };
  if (sent.length) {
    // Exchanges tell their customers apart by destination tag, so a tagged payment out is most often a deposit to the user's own exchange account.
    return { category: entry.destinationTag === null ? { kind: "spend" } : { kind: "self" }, sure: false };
  }
  const fromIssuer = counterparty !== null && received.every(({ asset }) => asset.endsWith(`.${counterparty}`));
  return { category: fromIssuer ? { kind: "airdrop" } : { kind: "income" }, sure: false };
}

function betweenOwn({ entry, settings }: { entry: Entry; settings: Settings }): boolean {
  const { counterparty } = entry;
  return counterparty !== null && (counterparty === entry.account || settings.addresses.includes(counterparty) || settings.ownAddresses.some((own) => isOwn({ own, entry, counterparty })));
}

/**
 * A payment between the user's own accounts that arrives as another asset is one swap, though each account's record holds
 * half of it: the sender's record becomes the swap and the receiver's is emptied. In one asset, only one record keeps
 * `otherSide`, from which the engine takes the issuer's transfer fee. Nothing counts twice.
 */
export function joinOwnPayments({ entries, settings }: { entries: Entry[]; settings: Settings }): Entry[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return entries.map((entry) => {
    const { otherSide, ...rest } = entry;
    if (!otherSide || !betweenOwn({ entry, settings })) return entry;
    const sending = entry.sent.length > 0;
    const inSendersRecord = !sending && byId.get(`${entry.source}:${entry.counterparty}:${entry.hash}`)?.otherSide !== undefined;
    if (!changedOnTheWay(entry)) return inSendersRecord ? rest : entry;
    if (inSendersRecord) return { ...rest, received: [] };
    return sending ? { ...rest, received: otherSide } : { ...rest, sent: otherSide };
  });
}

/**
 * `r…` or `r…:<destinationTag>`. An exchange's address is shared by all its customers, so with a tag it is the user's
 * only for a payment out to that very tag; what the exchange pays out carries no tag of the user's.
 */
function isOwn({ own, entry, counterparty }: { own: string; entry: Entry; counterparty: string }): boolean {
  const [address, tag] = own.split(":");
  if (address !== counterparty) return false;
  return tag === undefined || (entry.sent.length > 0 && entry.destinationTag === Number(tag));
}
