// One of the two things our public shop sells: how big the crowd in the pool is at the moment. Prints JSON, needs no wallet: node examples/crowd.ts
// A payment hides among those who have put in money before it. So this counts, for every deposit of the last 30 days, how many OTHER addresses have
// put in the same token since. A buyer looks up its own line and never has to say which deposit is its own.
import { POOL, RELAY, RELAY_SWAPS, TOKENS, YIELD_ROUTER } from "../src/chain.ts";
import type { Symbol } from "../src/chain.ts";
import { asp } from "../src/pool.ts";

const DAY = 86_400_000, SPANS = { day: DAY, week: 7 * DAY, month: 30 * DAY, all: Infinity };
/** Withdrawals go through one of these contracts, which pays them out. A payment inside the pool does not. */
const WAYS_OUT = [RELAY, RELAY_SWAPS, YIELD_ROUTER].map((a) => a.toLowerCase());
interface Event { at: number; who: string; token: string; value: bigint }

/** `events` as the pool's own list has them, oldest first. Pure, so a test can check the numbers. */
export function crowd(token: string, deposits: Event[], payments: Event[], now: number) {
  const mine = (all: Event[]) => all.filter((e) => e.token.toLowerCase() === token.toLowerCase());
  const put = mine(deposits), moved = mine(payments);
  // What leaves the pool with a payment is the relayer's fee and nothing else: so far under 0.0001 BNB, or 0.04 USDT. Somebody can also take money
  // out by calling the pool directly, then more leaves.
  const most = token.toLowerCase() === TOKENS.BNB.id.toLowerCase() ? 10n ** 15n : 10n ** 18n;
  const inside = moved.filter((e) => !WAYS_OUT.includes(e.who.toLowerCase()) && e.value < most);
  const count = (all: Event[], of = (es: Event[]) => es.length) => Object.fromEntries(Object.entries(SPANS).map(([name, span]) => [name, of(all.filter((e) => e.at > now - span))]));
  const addresses = (es: Event[]) => new Set(es.map((e) => e.who.toLowerCase())).size;
  return {
    deposits: count(put),
    depositors: count(put, addresses),
    paymentsInside: count(inside),
    withdrawals: count(moved.filter((e) => !inside.includes(e))),
    lastDeposit: put.length ? new Date(put.at(-1)!.at).toISOString() : null,
    othersSince: put.map((d, i) => ({ deposit: new Date(d.at).toISOString(), others: addresses(put.slice(i + 1).filter((e) => e.who.toLowerCase() !== d.who.toLowerCase())) })).filter((_, i) => put[i]!.at > now - SPANS.month).reverse(),
  };
}

if (import.meta.main) {
  const { deposits, transacts, snapshotBlockNumber, generatedAt, drops } = await asp().getEventSnapshot();
  if (drops?.deposits || drops?.transacts) throw new Error("the pool's list has holes, so the numbers would be wrong");
  const event = (who: string | null, token: string | null, value: string | null, time: string | null): Event => {
    if (!who || !token || !value || !time) throw new Error("the pool's list has holes, so the numbers would be wrong");
    return { at: Date.parse(time), who, token, value: BigInt(value) };
  };
  const put = deposits.map((d) => event(d.depositAddress, d.asset, d.depositedValue, d.blockTimestamp)), moved = transacts.map((t) => event(t.caller, t.asset, t.withdrawnValue, t.blockTimestamp));
  const of = (s: Symbol) => crowd(TOKENS[s].id, put, moved, Date.now());
  console.log(JSON.stringify({
    pool: `Privacy Pools v2 on BNB Chain, ${POOL}`, block: Number(snapshotBlockNumber), at: generatedAt,
    read: `Find your own deposit in "othersSince". "others" is the number of different addresses that have put in the same token after it: the fewer, the easier a payment is guessed to be yours. One person can have many addresses. "paymentsInside" stayed in the pool, only the relayer's fee came out. Since December 23, 2026 most of them are our own: the live counter of Quiet Bill pays up to 12 times a day.`,
    BNB: of("BNB"), USDT: of("USDT"),
  }, null, 1));
}
