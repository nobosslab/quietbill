// How often does a receipt give its deposit away? A receipt carries the label of the deposit it was paid from, and the pool publishes a new list of
// approved labels every now and then. So whoever has a receipt can look for the first list with its label: the deposit came in since the list before.
// This counts how many addresses had put money in between the same two lists. 1 means that the seller finds the buyer's wallet: node examples/lists.ts
// lists.json names the transactions of all lists from November 25 to December 25, 2026. The pool's contract is asked whether one is missing.
import { readFileSync } from "node:fs";
import { createPublicClient, http, parseAbi, parseEventLogs } from "viem";
import type { Hex } from "viem";
import { bsc } from "viem/chains";
import { ASP_REGISTRY, RPC_OLD } from "../src/chain.ts";
import { asp } from "../src/pool.ts";

const abi = parseAbi(["event ASPRootUpdated(uint256 indexed root, bytes ipfsCID)", "function associationSets(uint256) view returns ((uint256 root, bytes ipfsCID))"]);
interface Deposit { block: number; who: string }

/** For every deposit between two lists: how many addresses put money in between the same two. Blocks of the lists in rising order. */
export function company(deposits: Deposit[], lists: number[]): number[] {
  const between = (d: Deposit) => lists.findIndex((b) => b >= d.block); // the list that brings it
  return deposits.filter((d) => between(d) > 0).map((d) => new Set(deposits.filter((e) => between(e) === between(d)).map((e) => e.who.toLowerCase())).size);
}

if (import.meta.main) {
  const chain = createPublicClient({ chain: bsc, transport: http(RPC_OLD, { retryCount: 6, batch: { batchSize: 20 } }) });
  const hashes = JSON.parse(readFileSync(new URL("./lists.json", import.meta.url), "utf8")) as Hex[];
  const lists = await Promise.all(hashes.map(async (hash) => {
    const { blockNumber, logs } = await chain.getTransactionReceipt({ hash }), [log] = parseEventLogs({ abi, logs: logs.filter((l) => l.address.toLowerCase() === ASP_REGISTRY.toLowerCase()), eventName: "ASPRootUpdated" });
    if (!log) throw new Error(`${hash} is no list of the pool`);
    return { block: Number(blockNumber), root: log.args.root };
  }));
  // The contract keeps all lists in their order. Between the first and the last of ours there must be no other.
  const root = async (i: number) => (await chain.readContract({ address: ASP_REGISTRY, abi, functionName: "associationSets", args: [BigInt(i)] }).catch(() => undefined))?.root;
  let low = 0, end = 1;
  while ((await root(end)) !== undefined) (low = end), (end *= 2);
  while (end - low > 1) (await root((low + end) >> 1)) === undefined ? (end = (low + end) >> 1) : (low = (low + end) >> 1);
  let last = low;
  while (last >= 0 && (await root(last)) !== lists.at(-1)!.root) last--;
  const kept = await Promise.all(lists.map((_, i) => root(last - lists.length + 1 + i)));
  if (!kept.every((r, i) => r === lists[i]!.root)) throw new Error("the contract has other lists in between, so the numbers would be wrong");

  const blocks = lists.map((l) => l.block), { deposits } = await asp().getEventSnapshot();
  const sizes = company(deposits.map((d) => ({ block: Number(d.blockNumber), who: d.depositAddress ?? "" })), blocks), count = (n: number) => sizes.filter((s) => s === n).length;
  console.log(`${lists.length} lists, none is missing between the first and the last. They brought ${sizes.length} deposits.`);
  console.log(`${count(1)} came from the only address that put money in between two lists. With a receipt from one of them the seller finds the wallet.`);
  for (const n of [...new Set(sizes)].sort((a, b) => a - b).filter((n) => n > 1)) console.log(`${count(n)} had ${n - 1} other address${n === 2 ? "" : "es"} beside them.`);
}
