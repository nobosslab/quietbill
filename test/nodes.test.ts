// The free nodes behind the copy of the chain, played by servers of this machine: slow, refusing, forgetting.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createPublicClient, createWalletClient, http, parseTransaction } from "viem";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bsc } from "viem/chains";
import { counting, patient } from "../src/pool.ts";
import { startNodes } from "./nodes.ts";

const closers: (() => void)[] = [];
after(() => closers.forEach((c) => c()));
type Reply = { status?: number; error?: string; result?: unknown; never?: boolean };
async function node(reply: (method: string, params: unknown[]) => Reply) {
  let asked = 0;
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const d of req) raw += d;
    asked++;
    const { id, method, params } = JSON.parse(raw), { status = 200, error, result, never } = reply(method, params);
    if (never) return;
    res.writeHead(status).end(JSON.stringify({ jsonrpc: "2.0", id, ...(error ? { error: { code: -32000, message: error } } : { result }) }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closers.push(() => (server.closeAllConnections(), server.close()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked: () => asked };
}
const quick = { next: 100, most: 2000, rest: 60_000, rounds: [20, 20] };
async function open(urls: string[]) {
  const said: string[] = [], nodes = await startNodes(urls, quick, (t) => said.push(t));
  closers.push(nodes.close);
  const ask = async (method: string, ...params: unknown[]) => (await (await fetch(nodes.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }) })).json()) as any;
  return { ask, said, nodes };
}

test("a node that never answers, one that refuses and one that has forgotten do not stop a question", async () => {
  const slow = await node(() => ({ never: true })), refuses = await node(() => ({ status: 403 })), forgot = await node(() => ({ error: "missing trie node" })), empty = await node(() => ({ result: null })), good = await node(() => ({ result: "0x2a" }));
  const { ask, said } = await open([slow, refuses, forgot, empty, good].map((n) => n.url));
  const start = Date.now();
  assert.deepEqual(await ask("eth_getStorageAt", "0x1", "0x0", "0x9"), { jsonrpc: "2.0", id: 7, result: "0x2a" });
  assert.ok(Date.now() - start < 1000, "nobody waits for the slow one");
  await ask("eth_getStorageAt", "0x1", "0x1", "0x9");
  assert.deepEqual([slow, refuses, forgot, empty, good].map((n) => n.asked()), [1, 1, 1, 1, 2], "whoever failed rests");
  await Promise.all([1, 2, 3].map(() => ask("eth_getStorageAt", "0x1", "0x1", "0x9")));
  assert.equal(good.asked(), 2, "the same question is asked once");
  assert.deepEqual(said, []);
});

test("a node that refuses for a moment is asked again", async () => {
  let n = 0;
  const { ask, said } = await open([(await node(() => (n++ < 2 ? { status: 429 } : { result: "0x1" }))).url]);
  assert.equal((await ask("eth_getCode", "0x1", "0x9")).result, "0x1");
  assert.deepEqual(said, []);
});

test("when all refuse, one message says who, and what to do", async () => {
  const { ask, said } = await open([(await node(() => ({ status: 429 }))).url, (await node(() => ({ error: "state is pruned" }))).url]);
  for (const slot of ["0x0", "0x1"]) assert.match((await ask("eth_getStorageAt", "0x1", slot, "0x9")).error.message, /No public node/);
  assert.equal(said.length, 1);
  for (const part of [/all of them refuse/, /: 429/, /: state is pruned/, /Wait some minutes and run the same command again/, /FORK_RPC=/]) assert.match(said[0]!, part);
});

test("nothing is a good answer for a transaction, and rare questions stay here", async () => {
  const one = await node(() => ({ result: null })), { ask } = await open([one.url]);
  assert.equal((await ask("eth_getTransactionReceipt", "0x1")).result, null);
  assert.equal((await ask("eth_getAccountInfo", "0x1", "0x9")).error.code, -32601);
  assert.equal((await ask("eth_sendRawTransaction", "0x02")).error.code, -32601, "a transaction of the copy never leaves this machine");
  assert.equal(one.asked(), 1);
});

test("quick nodes come first after a look at all of them", async () => {
  const slow = await node(() => ({ never: true })), good = await node(() => ({ result: "0x1" })), { ask, nodes } = await open([slow.url, good.url]);
  await nodes.warm("eth_getTransactionCount", ["0x1", "0x9"]);
  await ask("eth_getCode", "0x1", "0x9");
  assert.deepEqual([slow.asked(), good.asked()], [1, 2]);
  assert.match(nodes.summary(), /1 eth_getCode. Answered by: 1 127.0.0.1:\d+. The slowest took 0.\d s. Refusals: none/);
});

test("the program itself asks again when a node has not seen the newest block yet, and for nothing else", async () => {
  let behind = 0, refused = 0;
  const late = await node(() => (behind++ < 2 ? { error: "block range extends beyond current head block: requested 7, head 6" } : { result: [] }));
  const against = await node(() => (refused++, { error: "limit exceeded" }));
  const client = (url: string) => createPublicClient({ transport: patient(http(url, { retryCount: 0 }), 5) });
  assert.deepEqual(await client(late.url).getLogs({ fromBlock: 1n, toBlock: 7n }), []);
  assert.equal(behind, 3);
  await assert.rejects(client(against.url).getLogs({ fromBlock: 1n, toBlock: 7n }), /limit exceeded/);
  assert.equal(refused, 1);
});

test("a second transaction gets the next number, also from a node that has not seen the first", async () => {
  const sent: number[] = [];
  const lagging = await node((method, params) => {
    if (method === "eth_sendRawTransaction") sent.push(parseTransaction(params[0] as Hex).nonce ?? 0);
    return { result: method === "eth_sendRawTransaction" ? `0x${"1".repeat(64)}` : method === "eth_getTransactionCount" ? "0x0" : method === "eth_chainId" ? "0x38" : "0x5208" };
  });
  const account = privateKeyToAccount(generatePrivateKey()), wallet = createWalletClient({ account, chain: bsc, transport: counting(http(lagging.url)) });
  for (let i = 0; i < 3; i++) await wallet.sendTransaction({ to: account.address, gas: 21_000n, gasPrice: 50_000_000n, type: "legacy" });
  assert.deepEqual(sent, [0, 1, 2]);
});
