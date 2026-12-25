// The live counter with its two real agents on a private copy of BNB Chain: real contracts, real proofs, five purchases. SHOW=1 prints its log.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { check } from "../src/check.ts";
import { counter, startAgents } from "../src/live.ts";
import { EXAMPLES } from "../src/market.ts";
import type { Config } from "../src/live.ts";
import { Store } from "../src/store.ts";
import { PAYMENT } from "../src/x402.ts";
import { prepare } from "./counter.ts";
import { startFork } from "./fork.ts";
import type { Fork } from "./fork.ts";

let fork: Fork, config: Config, shop: Awaited<ReturnType<typeof counter>>, agents: Awaited<ReturnType<typeof startAgents>>;
const lines: string[] = [], answers: string[] = [], log = (l: string) => { lines.push(l); if (process.env.SHOW) console.log(`  ${l}   [${Math.round(process.memoryUsage().rss / 1e6)} MB]`); };
/** Stands between buyer and seller. When `lose` is set, it swallows that many answers to paid requests, after the seller has done its work. */
const wire = { lose: 0, lost: 0, to: "" };
const proxy = createServer((req, res) => {
  const out = request(wire.to + req.url!.slice(1), { method: req.method, headers: req.headers }, (answer) => {
    const parts: Buffer[] = [];
    answer.on("data", (d) => parts.push(d)).on("end", () => {
      if (req.headers[PAYMENT] && wire.lose > 0) return wire.lose--, wire.lost++, void res.destroy();
      res.writeHead(answer.statusCode!, answer.headers).end(Buffer.concat(parts));
    });
  });
  out.on("error", () => res.destroy());
  req.pipe(out);
});
const open = async () => {
  agents = await startAgents(config, log, (url) => ((wire.to = url), `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/`));
  shop = await counter(config, agents, { log });
};
/** Not one of our examples, so nobody else may read it. */
const MINE = "0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE";
const paid = () => new Store(config.buyer).payments().length;
const send = async (path: string, init?: RequestInit) => { const a = await fetch(shop.url + path, init), text = await a.text(); answers.push(text); return { status: a.status, body: JSON.parse(text) }; };
const order = (text: string, ip: string) => send("live", { method: "POST", body: JSON.stringify({ text }), headers: { "content-type": "application/json", origin: config.origins[0]!, "x-real-ip": ip } });
const look = (path: string) => send(path, { headers: { "x-real-ip": "10.0.0.9" } });
async function end(id: string) {
  for (;;) {
    const { body } = await look(`live/${id}`);
    if (/done|failed/.test(body.state)) return body;
    await new Promise((r) => setTimeout(r, 500));
  }
}
const good = async (receipt: unknown) => assert.ok((await check(receipt, { rpc: fork.rpc })).ok, "the receipt holds on the chain");

before(async () => {
  fork = await startFork();
  config = await prepare(fork, { uses: 3, total: 5, perAddress: 2, perDay: 20, together: 20 });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  await open();
}, { timeout: 240_000 });
after(() => { shop?.close(); proxy.closeAllConnections(); proxy.close(); fork?.stop(); setTimeout(() => process.exit(), 500).unref(); });

test("too long a text: refused, nothing paid", async () => {
  assert.equal((await order("CAKE ".repeat(41), "10.0.0.1")).status, 400);
  assert.equal(paid(), 0);
});

test("two visitors at once: one after the other, each with a payment of its own", { timeout: 120_000 }, async () => {
  const [a, b] = await Promise.all([order(EXAMPLES[0]!, "10.0.0.1"), order(EXAMPLES[0]!, "10.0.0.2")]);
  assert.deepEqual([a.status, b.status], [202, 202]);
  const [x, y] = await Promise.all([end(a.body.id), end(b.body.id)]);
  for (const j of [x, y]) {
    assert.match(j.goods, /^Cake: \d.*USDT\nBlock \d+, .*100,000 USDT: buying /s);
    assert.deepEqual(j.steps.map((s: any) => s.step), ["asked", "bill", "paid", "goods"]);
    assert.equal(j.fee, "0.000049500000021 BNB");
    await good(j.receipt);
  }
  assert.notEqual(x.receipt.transaction, y.receipt.transaction);
  assert.equal(fork.relayer.relayed, 2);
  assert.equal(paid(), 2);
});

test("seller down: nothing is paid, and it comes back by itself", { timeout: 120_000 }, async () => {
  const late = await order(EXAMPLES[1]!, "10.0.0.3");
  await agents.stopSeller();
  assert.deepEqual([(await order(EXAMPLES[1]!, "10.0.0.4")).body.why], ["seller"]);
  const job = await end(late.body.id);
  assert.equal(job.state, "failed");
  assert.match(job.error, /does not answer. Nothing was paid/);
  assert.equal(paid(), 2);
  while (!(await look("live")).body.open) await new Promise((r) => setTimeout(r, 300));
  assert.equal((await end((await order(EXAMPLES[1]!, "10.0.0.4")).body.id)).goods.split(":")[0], "BTCB");
  assert.equal(fork.relayer.relayed, 3);
});

test("paid, and the answers of the relayer and of the seller get lost: one payment, one piece of work, the goods arrive", { timeout: 120_000 }, async () => {
  fork.relayer.mode = "lose";
  wire.lose = 2;
  const { body } = await order(MINE, "10.0.0.5");
  const job = await end(body.id);
  fork.relayer.mode = "ok";
  assert.match(job.goods, /^XRP: [\d.]+ USDT\n/);
  assert.equal(wire.lost, 2);
  await good(job.receipt);
  assert.deepEqual([fork.relayer.relayed, paid()], [4, 4]);
  assert.equal(readdirSync(join(config.seller, "sold")).filter((f) => f.endsWith(".pass")).length, 4);
  const { last } = (await look("live")).body;
  assert.equal(last.receipt.transaction, job.receipt.transaction);
  assert.ok(!JSON.stringify([last, lines]).includes(MINE) && !("goods" in last), "what a visitor asked for stays with the visitor");
});

test("the process stops in the middle of a payment: the next one finishes it and pays nothing new", { timeout: 120_000 }, async () => {
  const { body } = await order(EXAMPLES[2]!, "10.0.0.6");
  while (paid() < 5) await new Promise((r) => setTimeout(r, 20)); // the ledger is written just before the relayer gets the proof
  shop.close();
  await open();
  const job = await end(body.id);
  assert.match(job.goods, /^TWT: [\d.]+ USDT\n/);
  assert.equal(job.number, job.receipt.bill.number);
  await good(job.receipt);
  assert.deepEqual([fork.relayer.relayed, paid()], [5, 5]);
});

test("the cap is reached: two more visitors use the last pass, one answer gets lost, nothing new is paid", { timeout: 120_000 }, async () => {
  const { last, ...is } = (await look("live")).body;
  assert.deepEqual([is.open, is.pays, is.pass], [true, false, { left: 2, of: 3 }]);
  wire.lose = 1;
  for (const [n, ip] of [[2, "10.0.0.7"], [3, "10.0.0.8"]] as const) {
    const job = await end((await order(EXAMPLES[0]!, ip)).body.id);
    assert.match(job.goods, /^Cake: [\d.]+ USDT\n/);
    assert.deepEqual([job.free, job.pass, job.receipt.transaction, job.steps.length], [true, { n, of: 3 }, last.receipt.transaction, 2]);
  }
  assert.deepEqual([wire.lost, fork.relayer.relayed, paid()], [3, 5, 5]);
});

test("the pass is used up: no more purchases, the last payment is shown with its receipt", async () => {
  const no = await order(EXAMPLES[0]!, "10.0.0.10");
  assert.deepEqual([no.status, no.body.why], [503, "total"]);
  const { open, last, left } = (await look("live")).body;
  assert.deepEqual([open, left.ever, last.text, last.goods], [false, 0, EXAMPLES[2], last.goods]);
  await good(last.receipt);
  assert.equal(fork.relayer.relayed, 5);
});

test("no key, folder or visitor in any answer or in the log", () => {
  const all = answers.join("\n") + lines.join("\n");
  for (const who of [config.buyer, config.seller]) assert.ok(!all.toLowerCase().includes(readFileSync(join(who, "wallet.key"), "utf8").trim().slice(2).toLowerCase()));
  for (const word of [fork.homes, "wallet.key", "10.0.0."]) assert.ok(!all.includes(word), word);
  assert.ok(!lines.join("\n").includes(MINE) && !lines.join("\n").includes("XRP"));
  assert.ok(answers.length > 30 && lines.length > 10);
});
