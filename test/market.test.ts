// What the live counter sells, with a pretend chain: one pool where x*y=k, so every number can be worked out by hand.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseUnits } from "viem";
import { USDT } from "../src/chain.ts";
import { asked, EXAMPLES, market, tokenOf } from "../src/market.ts";
import type { Node } from "../src/market.ts";

const TOKEN = "0x00000000000000000000000000000000000000aa";
/** A pool of 1,000,000 USDT and 500,000 tokens without a fee, only in PancakeSwap v2: the price is 2. Everything else says no. */
function chain(says: { symbol?: string; decimals?: number; pool?: boolean } = {}) {
  const { symbol = "GOOD", decimals = 18, pool = true } = says, blocks: unknown[] = [];
  const answer = (c: { functionName: string; args?: readonly unknown[] }) => {
    if (c.functionName === "symbol") return symbol;
    if (c.functionName === "decimals") return decimals;
    if (c.functionName !== "getAmountsOut" || !pool) throw new Error("reverted");
    const [amount, path] = c.args as [bigint, string[]];
    if (path.length !== 2) throw new Error("reverted");
    const usdt = parseUnits("1000000", 18), tokens = parseUnits("500000", decimals), [x, y] = path[0] === USDT ? [usdt, tokens] : [tokens, usdt];
    return [amount, (y * amount) / (x + amount)];
  };
  const multicall = async ({ contracts, blockNumber }: any) => (blocks.push(blockNumber), contracts.map((c: any) => { try { return { status: "success", result: answer(c) }; } catch (error) { return { status: "failure", error }; } }));
  return { blocks, node: { getBlock: async () => ({ number: 77n, timestamp: 1_798_200_000n }), multicall } as unknown as Node };
}

test("price and loss are those of the pool, all from one block, whatever decimals the token has", async () => {
  for (const decimals of [18, 8, 6]) {
    const { node, blocks } = chain({ decimals }), said = (await market(TOKEN, node))!.split("\n");
    assert.deepEqual(said, [
      "GOOD: 2 USDT", "Block 77, 12:00:00 UTC", "You lose to fee and price move:",
      "1,000 USDT: buying 0.10%, selling 0.10%", // 1000 / 1,000,000
      "10,000 USDT: buying 1.00%, selling 0.99%", // selling 5,000 tokens gives 9,901 USDT
      "100,000 USDT: buying 10.00%, selling 9.09%", "Best route: PancakeSwap v2",
    ]);
    assert.ok(blocks.every((b) => b === 77n));
  }
});

test("a token's own name cannot write on the page", async () => {
  for (const symbol of ["<b>Free</b> money", "a\nb", "", "x".repeat(40), "‮evil"]) assert.match((await market(TOKEN, chain({ symbol }).node))!, /^This token: 2 USDT\n/);
});

test("nothing is sold that would be worth nothing", async () => {
  const { node } = chain();
  assert.deepEqual(await asked(TOKEN, node), { text: "0x00000000000000000000000000000000000000AA" });
  assert.deepEqual(await asked("cake", node), { text: "CAKE" });
  for (const text of ["", "SCAM", "constructor", "0x123", `${TOKEN}00`, "http://127.0.0.1/"]) assert.match(((await asked(text, node)) as any).error, /knows BNB, CAKE.* put in its address.*Nothing was bought/s);
  assert.match(((await asked(USDT, node)) as any).error, /counts in/);
  assert.match(((await asked(TOKEN, chain({ pool: false }).node)) as any).error, /Nobody trades this token/);
  for (const no of [{ pool: false }, { decimals: 3 }]) assert.equal(await market(TOKEN, chain(no).node), undefined);
  for (const e of EXAMPLES) assert.ok(tokenOf(e));
  await assert.rejects(asked(TOKEN, { multicall: async () => Promise.reject(new Error("down")) } as unknown as Node), /down/, "no answer is not a no");
});
