// A pretend pool, screening service and relayer without any network, for attacks that need exact timing.
// The real core.ts, check.ts, bill.ts and limits.ts run on top. Needs --experimental-test-module-mocks.
import { mock } from "node:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, numberToHex, pad, parseAbi, toHex } from "viem";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { poseidon1 } from "poseidon-lite/poseidon1";
const P = new URL("../src/", import.meta.url).href;
// The two seconds between looks at the chain are not worth waiting for here.
const wait = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms?: number, ...a: unknown[]) => wait(f, ms === 2000 ? 0 : ms, ...a)) as typeof setTimeout;
export const home = mkdtempSync(join(tmpdir(), "quietbill-"));
process.env.QUIETBILL_HOME = home;
export const payee = privateKeyToAccount(generatePrivateKey());
const { POOL, TOKENS, CHAIN_ID, USDT } = await import(P + "chain.ts");
const { commitmentOf } = await import(P + "check.ts");
const { billTypedData } = await import(P + "bill.ts");
const { split } = await import(P + "limits.ts");
export { POOL, TOKENS, CHAIN_ID, USDT, commitmentOf };
/** The state of the pretend world. A test changes it to attack. */
let seq = 1;
export const w: any = { commitments: new Map<bigint, bigint>(), txs: new Map<string, any>(), noteEvents: [], notes: [], scans: [], ahead: 0, rate: 1, fees: [], quotes: 0, onDiscover: () => {}, relay: null, deposits: undefined, ragequits: [], logs: [], swaps: [], relaySwap: null, /** What a false LI.FI or relayer says instead. */ lie: {}, /** USDT for a BNB on PancakeSwap, 0n: no answer. */ price: 600n, /** So many blocks is the server behind that is asked for events. */ behind: 0 };
/** The pool's public list: what a test says in w.deposits, otherwise every note of ours came in by a deposit of its own. */
const list = () => w.deposits ?? w.notes.map((n: any) => deposit(me.address, 1, n));
export const deposit = (by: string, block: number, n: any = note(20n * E15, 0)) => ({ depositAddress: by, asset: n.tokenId, outputCommitment: n.commitment, blockNumber: toHex(block), logIndex: 0 });
const ABI = parseAbi(["function commitments(uint256) view returns (uint256)", "event Note(bytes32 indexed hint, bytes data)",
  "event Transacted(uint256[] outputCommitments, uint256[] nullifierHashes, address indexed asset, uint256 withdrawnValue, address indexed caller)"]);
export const hash = (n: number) => pad(toHex(n)) as Hex;
export function land(tx: Hex, outs: bigint[], tag: Hex, at = Math.floor(Date.now() / 1000)) {
  for (const o of outs) { if (w.commitments.has(o)) throw new Error("PoolVault_CommitmentAlreadyUsed"); w.commitments.set(o, BigInt(at)); }
  const caller = payee.address;
  w.txs.set(tx, [
    { address: POOL, topics: encodeEventTopics({ abi: ABI, eventName: "Note", args: { hint: pad(tag) } }), data: encodeAbiParameters([{ type: "bytes" }], ["0x12"]) },
    { address: POOL, topics: encodeEventTopics({ abi: ABI, eventName: "Transacted", args: { asset: "0x0000000000000000000000000000000000000000", caller } as any }), data: encodeAbiParameters([{ type: "uint256[]" }, { type: "uint256[]" }, { type: "uint256" }], [outs, [1n], 0n]) },
  ]);
  w.noteEvents.push({ hint: tag, txHash: tx, blockNumber: "0x1" });
}
const LIFI = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE", BNB = "0x0000000000000000000000000000000000000000";
const SWAPPED = parseAbi(["event LiFiGenericSwapCompleted(bytes32 indexed transactionId, string integrator, string referrer, address receiver, address fromAssetId, address toAssetId, uint256 fromAmount, uint256 toAmount)"]);
const exchanged = (toBnb: boolean, amount: bigint) => (toBnb ? amount / 600n : amount * 600n);
/** What the relayer and LI.FI answer to "withdraw --as". The number of the quote stands in the calldata, where the real one has it. */
const swapQuote = (p: any) => {
  const fee = 10n ** 14n, net = BigInt(p.amount) - fee, toBnb = p.outputToken !== USDT, out = (exchanged(toBnb, toBnb ? (net * BigInt(Math.round(w.rate * 1e9))) / 10n ** 9n : net) * 995n) / 1000n;
  const q = { feeAmount: String(fee), netAmount: toHex(net), estimatedOutput: String(out), minOutputAmount: toHex((out * 995n) / 1000n), swapCalldata: `0x736eac0b${hash(5000 + seq++).slice(2)}00`, swapTarget: LIFI, approvalAddress: LIFI, dustRecipient: p.recipientAddress, selectedQuote: {}, ...w.lie };
  w.swaps.push({ ...p, ...q });
  return q;
};
/** An exchange on the chain. `p` is what relayWithdrawAndSwap got, `other` what is different about this one. */
export function landSwap(tx: Hex, p: any, other: any = {}) {
  const args = { transactionId: `0x${p.swapCalldata.slice(10, 74)}`, receiver: p.recipientAddress, toAssetId: p.outputToken === USDT ? USDT : BNB, toAmount: BigInt(p.minOutputAmount) + 7n, ...other };
  w.txs.set(tx, [{ address: LIFI, topics: encodeEventTopics({ abi: SWAPPED, args: { transactionId: args.transactionId } }), data: encodeAbiParameters(SWAPPED[0].inputs.slice(1), ["", "", args.receiver, BNB, args.toAssetId, 1n, args.toAmount]) }]);
  return { status: true, txHash: tx, logs: [] };
}
export const rpc = async (method: string, params: any[]): Promise<any> => {
  if (method === "eth_chainId") return "0x38";
  if (method === "eth_call") {
    if (params[0].to.toLowerCase() === TOKENS.USDT.id.toLowerCase()) return numberToHex((BigInt(`0x${params[0].data.slice(10)}`) * BigInt(Math.round(w.rate * 1e9))) / 10n ** 9n, { size: 32 });
    const { args } = decodeFunctionData({ abi: ABI, data: params[0].data });
    return encodeFunctionResult({ abi: ABI, functionName: "commitments", result: w.commitments.get(args![0] as bigint) ?? 0n });
  }
  if (method === "eth_getTransactionReceipt") {
    const logs = w.txs.get(params[0]); if (!logs) return null;
    return { status: "0x1", transactionHash: params[0], blockNumber: "0x1", blockHash: hash(1), transactionIndex: "0x0", from: payee.address, to: POOL, gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", type: "0x2", contractAddress: null, logsBloom: "0x" + "0".repeat(512),
      logs: logs.map((l: any, i: number) => ({ ...l, blockNumber: "0x1", blockHash: hash(1), transactionHash: params[0], transactionIndex: "0x0", logIndex: numberToHex(i), removed: false })) };
  }
  throw new Error("rpc " + method);
};
/** The network of this machine, for the shops in shop.test.ts. Only http://fake is pretended. */
export const realFetch = globalThis.fetch;
globalThis.fetch = (async (u: any, o: any) => {
  if (!String(u?.url ?? u).startsWith("http://fake")) return realFetch(u, o);
  const b = JSON.parse(o.body); const one = async (r: any) => ({ jsonrpc: "2.0", id: r.id, result: await rpc(r.method, r.params) });
  return new Response(JSON.stringify(Array.isArray(b) ? await Promise.all(b.map(one)) : await one(b)), { headers: { "content-type": "application/json" } });
}) as any;
const client = {
  chain: undefined,
  getGasPrice: async () => 1n, getBlock: async () => ({ timestamp: BigInt(Math.floor(Date.now() / 1000) + w.ahead) }), getBlockNumber: async () => 1n, getLogs: async (q: any) => { if (q.toBlock !== "latest" && q.toBlock > 1n - BigInt(w.behind)) throw new Error("block range extends beyond current head block"); return q.event.name === "Deposited" ? w.logs : []; }, getBalance: async () => 10n ** 18n,
  waitForTransactionReceipt: async ({ hash }: any) => ({ status: "success", logs: w.txs.get(hash) ?? [] }),
  multicall: async ({ contracts }: any) => contracts.map(({ functionName, args: [amount, path] }: any) => functionName === "getAmountsOut" && w.price ? { status: "success", result: [amount, path[0] === USDT ? amount / w.price : amount * w.price] } : { status: "failure" }),
  getTransactionReceipt: async ({ hash }: any) => ({ status: "success", blockNumber: 1n, logs: w.txs.get(hash) ?? [] }),
  readContract: async (c: any) => c.functionName === "commitments" ? (w.commitments.get(c.args[0]) ?? 0n)
    : c.functionName === "previewDeposit" ? BigInt(Math.floor(Number(c.args[0] / 10n ** 9n) / w.rate)) * 10n ** 9n
    : c.functionName === "previewRedeem" ? (c.args[0] * BigInt(Math.round(w.rate * 1e9))) / 10n ** 9n : 0n,
};
const session = {
  discoverNotes: async (p: any) => { w.scans.push(p?.fromBlock); return w.onDiscover(); }, exportAccount: async () => ({ notes: w.notes }), isKeystoreRegistered: async () => w.registered ?? true,
  relayTransfer: async (p: any) => w.relay(p), relayWithdraw: async (p: any) => w.relayWithdraw(p), prepareSwapQuote: async (p: any) => swapQuote(p), relayWithdrawAndSwap: async (p: any) => w.relaySwap(p),
};
const real = { ...(await import(P + "pool.ts")) }; // keys, sealed store and bill secrets are the real ones
mock.module(P + "pool.ts", { exports: {
  asp: () => ({ getNoteEvents: async () => ({ events: w.noteEvents, lastSyncedBlock: "0x1" }),
    getEventSnapshot: async () => { if (w.deposits === "gone") throw new Error("the ASP is away"); return { snapshotBlockNumber: "0x0", deposits: list(), ragequits: w.ragequits, ...(w.drops ? { drops: w.drops } : {}) }; } }), chainClient: () => client,
  Circuits: class { async ready() {} }, openWallet: real.openWallet, requestFrom: real.requestFrom, openSession: async () => session, relayer: async () => ({}), settings: { rpc: "http://fake", own: "http://fake" },
  relayers: { getTransferQuote: async () => ({ feeCommitment: { feeAmount: String(w.fees[Math.min(w.quotes++, w.fees.length - 1)]) } }),
    getWithdrawalQuote: async (_: any, q: any) => ({ feeCommitment: { feeAmount: "1000", amountSent: String(BigInt(q.amount) + 1000n) } }) },
} });
writeFileSync(join(home, "wallet.key"), "0x" + "11".repeat(32));
export const core = await import(P + "core.ts");
export const me = core.store.account();
core.store.startLimits();
export const E15 = 10n ** 15n;
export const note = (value: bigint, label: number, status = "ACTIVE") => ({ commitment: hash(1000 + seq++), value: toHex(value), label: hash(label), tokenId: TOKENS.BNB.id, noteAddressHash: hash(1), isOwned: true, status, createdAtBlock: "0x1" });
export async function makeBill(o: any = {}, by = payee) {
  const id = BigInt(777 + seq++), t = Math.floor(Date.now() / 1000);
  const terms: any = { type: "quietbill", version: 1, chainId: CHAIN_ID, pool: POOL, number: "QB-1", text: "Translate", price: "0.004 BNB", payee: by.address, payer: me.address, token: TOKENS.BNB.id,
    amount: (4n * E15).toString(), issuedAt: t - 5, expiresAt: t + 3600, request: { paymentId: toHex(id), noteAddressHashes: [1, 2, 3, 4, 5].map((i) => toHex(id * 10n + BigInt(i))), tag: toHex(poseidon1([id]), { size: 32 }), paymentPubKey: toHex(9n, { size: 32 }) }, ...o };
  return { ...terms, signature: await by.signTypedData(billTypedData(terms)) };
}
/** what an honest pool does with a relayed transfer */
export function outputsOf(p: any): bigint[] {
  const notes = p.inputCommitments.map((c: any) => w.notes.find((n: any) => n.commitment === c));
  return split(notes, BigInt(p.amount)).payments.map((x: any, i: number) => commitmentOf({ noteAddressHash: p.recipient.noteAddressHash[i], tokenId: p.tokenId, value: x.value.toString(), label: x.label }));
}
export const ledger = () => JSON.parse(readFileSync(join(home, "payments.json"), "utf8"));
export const reset = () => { w.registered = true; w.notes = []; w.noteEvents = []; w.commitments.clear(); w.txs.clear(); w.quotes = 0; w.scans = []; w.ahead = 0; w.fees = [50_000_000_000_000n]; w.onDiscover = () => {}; w.deposits = w.drops = undefined; w.ragequits = []; w.logs = []; w.behind = 0; w.swaps = []; w.lie = {}; w.price = 600n; w.rate = 1; writeFileSync(join(home, "payments.json"), "[]"); };
