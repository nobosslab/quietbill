// The rules of the live counter with two pretend agents, so every corner takes milliseconds. The real agents are in live-fork.test.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { clean, counter, EXAMPLES, limitsFor, mustHold, readConfig, startAgents, visitorOf } from "../src/live.ts";
import type { Agents, Config, End } from "../src/live.ts";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { poseidon1 } from "poseidon-lite/poseidon1";
import { LimitExceededRpcError, toHex } from "viem";
import { billTypedData } from "../src/bill.ts";
import type { Receipt } from "../src/bill.ts";
import { CHAIN_ID, POOL, TOKENS } from "../src/chain.ts";
import type { Entry } from "../src/limits.ts";
import { Store } from "../src/store.ts";
import { SIZE, translate } from "../src/words.ts";

/** Calls itself a private copy, and that is all it can. */
const node = createServer((_, res) => void res.end('{"jsonrpc":"2.0","id":1,"result":"anvil/v1.7.1"}')).listen(0, "127.0.0.1");
await new Promise((r) => node.once("listening", r));
const COPY = (process.env.QUIETBILL_RPC = `http://127.0.0.1:${(node.address() as AddressInfo).port}`);
after(() => (node.closeAllConnections(), node.close()));
const root = mkdtempSync(join(tmpdir(), "quietbill-live-")), HARVEST = EXAMPLES[0]!;
after(() => rmSync(root, { recursive: true, force: true }));
const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((c) => c()));
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => unknown) => { for (let i = 0; !(await ok()); i++) { assert.ok(i < 400, "waited too long"); await nap(5); } };

let n = 0;
/** A counter, its agents, and what they did. `play` says how one try ends; money leaves when `pay` is called.
 * Ports stay below 32768, from there on Linux takes them for outgoing connections. */
async function open(change: Partial<Config> = {}, play?: (o: { url: string; text: string; pay: () => void; on: (s: any) => void; tries: number }) => Promise<End> | End, old: { folder?: string; entries?: Entry[]; pause?: number } = {}) {
  const port = 10_000 + Math.floor(Math.random() * 10_000), folder = old.folder ?? join(root, String(++n));
  const c: Config = { real: false, port, origins: ["https://our.page"], addressHeader: "x-real-ip", buyer: join(root, "b"), seller: join(root, "s"), folder, price: "0.0002", fee: "0.0001", perDay: 100, total: 100, queue: 3, text: 200, perAddress: 100, ...change };
  const w = { entries: old.entries ?? [], up: true, running: 0, most: 0, tries: [] as string[], log: [] as string[] };
  const agents: Agents = {
    seller: () => (w.up ? "http://127.0.0.1:9/" : undefined),
    payments: () => [...w.entries],
    close: () => {},
    async buy(url, text, on) {
      w.tries.push(url);
      w.most = Math.max(w.most, ++w.running);
      const pay = () => void (w.entries.some((e) => e.id === url) || w.entries.push({ id: url, kind: "bill", state: "done", at: Math.floor(Date.now() / 1000) } as Entry));
      try {
        await nap(5);
        if (play) return await play({ url, text, pay, on, tries: w.tries.filter((t) => t === url).length });
        on({ say: "bill", number: "QB-1", price: "0.0002 BNB" });
        pay();
        on({ say: "receipt", receipt: { transaction: `0x${"ab".repeat(32)}` } as Receipt, fee: "0.00005 BNB" });
        return { say: "goods", text: `goods for ${text}` };
      } finally { w.running--; }
    },
  };
  const shop = await counter(c, agents, { log: (l) => w.log.push(l), pause: old.pause ?? 5 });
  closers.push(shop.close);
  const send = async (path: string, init: RequestInit = {}) => { const a = await fetch(shop.url + path, { ...init, headers: { "x-real-ip": "10.0.0.1", ...init.headers } }); return { status: a.status, headers: a.headers, body: (await a.json().catch(() => ({}))) as any }; };
  const order = (text: unknown, ip = `10.1.${n}.${w.tries.length % 250}`, headers = {}) => send("live", { method: "POST", body: JSON.stringify({ text }), headers: { "content-type": "application/json", origin: "https://our.page", "x-real-ip": ip, ...headers } });
  const end = async (id: string) => { let j: any; await until(async () => /done|failed/.test((j = (await send(`live/${id}`)).body).state)); return j; };
  return { ...w, w, c, shop, send, order, end, status: async () => (await send("live")).body };
}
const failed = (paid: "no" | "maybe" | "yes", why = "127.0.0.1:9 does not answer: gone.", expired = false): End => ({ say: "failed", paid, expired, why });

test("a purchase: steps, receipt, goods; the last one is shown without a stranger's words", async () => {
  const s = await open();
  const first = await s.order(HARVEST);
  assert.equal(first.status, 202);
  const done = await s.end(first.body.id);
  assert.equal(done.state, "done");
  assert.deepEqual(done.steps.map((x: any) => x.step), ["asked", "bill", "paid", "goods"]);
  assert.equal(done.goods, `goods for ${HARVEST}`);
  assert.equal((await s.status()).last.text, HARVEST);
  const mine = await s.order("My friend has a secret.", "10.2.0.1");
  await s.end(mine.body.id);
  const { last } = await s.status();
  assert.ok(last.receipt.transaction && !("text" in last) && !("goods" in last));
  assert.ok(!JSON.stringify([last, s.w.log]).includes("friend"), "neither the page of others nor the log has the sentence");
  assert.ok(!s.w.log.join().includes("10.2.0.1"), "nor the address");
  assert.equal(existsSync(join(s.c.folder, "job.json")), false);
});

test("too long, empty and foreign texts are refused before any agent moves", async () => {
  const s = await open();
  const word = "work ".repeat(40); // 200 characters, 199 without the last space
  assert.equal((await s.order(`${word}ab`)).status, 400);
  assert.match((await s.order("🙂".repeat(201))).body.error, /201 characters long, 200 is the most/);
  for (const text of ["", "  \n\u200b\u202e ", 7, null, undefined, { a: 1 }]) assert.equal((await s.order(text)).status, 400);
  assert.match((await s.order("qwer asdf zxcv work")).body.error, /knows 1 of your 4/);
  assert.equal((await s.order("x".repeat(5000))).status, 413);
  assert.equal(s.w.tries.length, 0);
  assert.equal((await s.order(`${word.slice(0, 195)}works`)).status, 202, "200 exactly");
});

test("the cap: after the last purchase the page gets that one, also after a restart", async () => {
  const s = await open({ total: 2 });
  for (const ip of ["10.3.0.1", "10.3.0.2"]) await s.end((await s.order(HARVEST, ip)).body.id);
  const no = await s.order(HARVEST, "10.3.0.3");
  assert.equal(no.status, 503);
  assert.match(no.body.error, /All 2 live purchases have been made/);
  const now = await s.status();
  assert.deepEqual([now.open, now.why, now.left.ever, now.last.number], [false, "total", 0, "QB-1"]);
  s.shop.close();
  const again = await open({ total: 2 }, undefined, { folder: s.c.folder, entries: s.w.entries });
  assert.deepEqual([(await again.status()).why, (await again.status()).last.number, (await again.order(HARVEST)).status], ["total", "QB-1", 503]);
  assert.equal(again.w.entries.length, 2);
  again.shop.close();
  await assert.rejects(open({ total: 2 }, undefined, { folder: s.c.folder, entries: s.w.entries.slice(1) }), /knows 1 purchases, this counter has made 2/, "a ledger that forgets does not open the counter again");
  // Somebody pays from the same wallet by hand while the counter runs.
  const busy = await open({ total: 3 });
  busy.w.entries.push(...s.w.entries, { ...s.w.entries[0]!, id: "by hand" });
  assert.match((await busy.end((await busy.order(HARVEST)).body.id)).error, /All 3 live purchases have been made. Nothing was paid/);
  assert.equal(busy.w.tries.length, 0);
});

test("a day has its own cap, and yesterday does not count", async () => {
  const at = Math.floor(Date.now() / 1000), entry = (ago: number) => ({ id: String(ago), at: at - ago }) as Entry;
  const s = await open({ perDay: 2 }, undefined, { entries: [entry(90_000), entry(86_300)] });
  await s.end((await s.order(HARVEST)).body.id);
  const no = await s.order(HARVEST, "10.4.0.2");
  assert.equal(no.body.why, "day");
  assert.match(no.body.error, /next one is possible at \d\d:\d\d UTC/);
});

test("a quarter of the day's purchases in six hours, then a pause, so one busy hour does not close the day", async () => {
  const at = Math.floor(Date.now() / 1000), entry = (ago: number) => ({ id: String(ago), at: at - ago }) as Entry;
  const full = await open({ perDay: 12 }, undefined, { entries: [entry(21_000), entry(9_000), entry(60)] });
  const no = await full.order(HARVEST);
  assert.deepEqual([no.status, no.body.why, full.w.tries.length], [503, "day", 0]);
  assert.match(no.body.error, /The 3 live purchases of these six hours have been made\. The next one is possible at \d\d:\d\d UTC/);
  const free = await open({ perDay: 12 }, undefined, { entries: [entry(21_700), entry(9_000), entry(60)] });
  assert.equal((await free.end((await free.order(HARVEST)).body.id)).state, "done");
});

test("many visitors at once: one purchase at a time, the queue ends, the cap holds", async () => {
  let go = () => {};
  const asked = new Promise<void>((r) => (go = r)); // nothing is finished before all eight have asked
  const s = await open({ total: 3, queue: 1 }, async ({ pay }) => (await asked, pay(), { say: "goods", text: "x" }));
  const all = await Promise.all(Array.from({ length: 8 }, (_, i) => s.order(HARVEST, `10.5.0.${i}`)));
  go();
  assert.deepEqual(all.map((a) => a.status).sort(), [202, 202, 503, 503, 503, 503, 503, 503]);
  assert.ok(all.some((a) => a.body.why === "queue"));
  assert.deepEqual(all.filter((a) => a.status === 202).map((a) => a.body.before), [undefined, 1], "one runs, one is told who is before it");
  await Promise.all(all.filter((a) => a.body.id).map((a) => s.end(a.body.id)));
  assert.equal(s.w.most, 1);
  const two = await Promise.all(["10.5.1.1", "10.5.1.2"].map((ip) => s.order(HARVEST, ip)));
  assert.deepEqual(two.map((a) => a.status).sort(), [202, 503], "one place left, two want it");
  await s.end(two.find((a) => a.body.id)!.body.id);
  assert.equal(s.w.entries.length, 3);
});

test("one visitor: one at a time, and only so many a day; an IPv6 household is one visitor", async () => {
  const s = await open({ perAddress: 2 });
  const [a, b] = await Promise.all([s.order(HARVEST, "2001:db8:1:2::1"), s.order(HARVEST, "2001:db8:1:2:ffff::9")]);
  assert.deepEqual([a.status, b.status].sort(), [202, 429]);
  await s.end((a.body.id ? a : b).body.id);
  await s.end((await s.order(HARVEST, "2001:0DB8:0001:0002::7")).body.id);
  assert.match((await s.order(HARVEST, "2001:db8:1:2::1")).body.error, /2 purchases in a day/);
  assert.equal((await s.order(HARVEST, "2001:db8:1:3::1")).status, 429, "the next network of the same household");
  assert.equal((await s.order(HARVEST, "2001:db8:2:2::1")).status, 202);
  for (const ip of ["", "nonsense", "1.2.3.4, 5.6.7.8"]) assert.equal((await s.order(HARVEST, ip)).status, 400, "the front server must name one address");
  const seen = (ip: string) => visitorOf({ headers: {}, socket: { remoteAddress: ip } } as any, "");
  assert.deepEqual([seen("::ffff:10.0.0.1"), seen("::1"), seen("fe80::1%en0")], ["10.0.0.1", "0:0:0", "fe80:0:0"]);
  let flood: number[] = [];
  for (let i = 0; i < 6; i++) flood.push(...(await Promise.all(Array.from({ length: 50 }, () => s.send("live", { headers: { "x-real-ip": "10.6.6.6" } })))).map((r) => r.status));
  assert.ok(flood[0] === 200 && flood.at(-1) === 429, "a flood is turned away");
  // One that sends half a request does not keep its connection either.
  const half = connect(s.c.port, "127.0.0.1"), over = new Promise((r) => half.on("error", () => {}).on("close", r));
  half.resume().write("POST /live HTTP/1.1\r\nhost: x\r\nx-real-ip: 10.6.6.6\r\ncontent-length: 100\r\n\r\n{");
  await Promise.race([over, nap(1000).then(() => assert.fail("still connected"))]);
});

test("only our page can start a purchase", async () => {
  const s = await open();
  assert.equal((await s.order(HARVEST, "10.7.0.1", { origin: "https://evil.page" })).status, 403);
  assert.equal((await s.send("live", { method: "POST", body: JSON.stringify({ text: HARVEST }), headers: { "content-type": "application/json" } })).status, 403);
  assert.equal((await s.order(HARVEST, "10.7.0.1", { "content-type": "text/plain" })).status, 415, "a plain form would not ask first");
  assert.equal((await s.send("live", { method: "OPTIONS", headers: { origin: "https://evil.page" } })).status, 403);
  assert.equal((await s.send("live", { method: "OPTIONS", headers: { origin: "https://our.page" } })).headers.get("access-control-allow-origin"), "https://our.page");
  assert.equal((await s.send("live", { headers: { origin: "https://evil.page" } })).headers.get("access-control-allow-origin"), null);
  assert.equal(s.w.tries.length, 0);
});

test("seller down: nothing can be ordered, and who waits pays nothing", async () => {
  const s = await open({}, async ({ pay }) => { await nap(40); pay(); return { say: "goods", text: "x" }; });
  const first = await s.order(HARVEST, "10.8.0.1"), second = await s.order(HARVEST, "10.8.0.2");
  s.w.up = false;
  const no = await s.order(HARVEST, "10.8.0.3");
  assert.deepEqual([no.status, no.body.why], [503, "seller"]);
  assert.equal((await s.end(first.body.id)).state, "done");
  const late = await s.end(second.body.id);
  assert.equal(late.state, "failed");
  assert.match(late.error, /does not answer.* Nothing was paid/);
  assert.equal(s.w.entries.length, 1);
  s.w.up = true;
  assert.equal((await s.end((await s.order(HARVEST, "10.8.0.4")).body.id)).state, "done");
});

test("a failure before paying costs nothing and gets one more try, a no from the wallet none", async () => {
  const s = await open({}, () => failed("no"));
  const job = await s.end((await s.order(HARVEST)).body.id);
  assert.equal(job.error, "The selling agent does not answer. Nothing was paid.");
  assert.equal(s.w.tries.length, 2);
  assert.equal((await s.status()).left.ever, 100);
  const one = await open({ perAddress: 1 }, () => failed("no"));
  for (let i = 0; i < 2; i++) assert.match((await one.end((await one.order(HARVEST, "10.9.1.1")).body.id)).error, /Nothing was paid/, "what cost nothing does not count against the visitor");
  const poor = await open({}, () => failed("no", "Not enough approved money in the pool: 1 needed with the fee, 0 can be spent in one payment."));
  assert.match((await poor.end((await poor.order(HARVEST)).body.id)).error, /no money left in the pool. Nothing was paid/);
  assert.equal(poor.w.tries.length, 1);
  // A public node that has had enough of us also speaks of a limit. That is a hiccup, and not our owner's no.
  const busy = await open({}, () => failed("no", new LimitExceededRpcError(new Error("limit exceeded")).message));
  assert.equal((await busy.end((await busy.order(HARVEST)).body.id)).error, "Something failed on our side. Nothing was paid.");
  assert.equal(busy.w.tries.length, 2);
  const full = await open({}, () => failed("no", "With 0.001 BNB spent in the last 24 hours, this would pass the owner's limit for a day, 0.00144 BNB."));
  assert.match((await full.end((await full.order(HARVEST)).body.id)).error, /owner allows no more than this today/);
  assert.equal(full.w.tries.length, 1);
});

test("a second try gets a bill of its own, and the page names the one that was paid", async () => {
  const s = await open({}, ({ pay, on, tries }) => {
    on({ say: "bill", number: `QB-${tries}`, price: "0.0002 BNB" });
    if (tries === 1) return failed("no", "The relayer does not answer. Nothing was sent.");
    pay();
    on({ say: "receipt", receipt: { transaction: "0x1", bill: { number: "QB-2" } } });
    return { say: "goods", text: "x" };
  });
  const job = await s.end((await s.order(HARVEST)).body.id);
  assert.deepEqual([job.number, (await s.status()).last.number, job.receipt.bill.number], ["QB-2", "QB-2", "QB-2"]);
  assert.deepEqual(job.steps.map((x: any) => x.step), ["asked", "bill", "paid", "goods"]);
});

test("paid, but the answer is lost: the same order goes on until the goods are here, and is paid once", async () => {
  const s = await open({}, ({ pay, on, tries }) => {
    on({ say: "bill", number: "QB-7", price: "0.0002 BNB" });
    pay();
    on({ say: "receipt", receipt: { transaction: "0x1" } });
    return tries < 6 ? failed("yes") : { say: "goods", text: "late" };
  });
  const { body } = await s.order(HARVEST, "10.9.0.1");
  await until(async () => (await s.status()).why === "stuck");
  assert.equal((await s.order(HARVEST, "10.9.0.2")).status, 503, "nobody else buys meanwhile");
  const mid = (await s.send(`live/${body.id}`)).body;
  assert.ok(mid.receipt && mid.again >= 3 && mid.state === "running");
  const done = await s.end(body.id);
  assert.equal(done.goods, "late");
  assert.deepEqual(done.steps.map((x: any) => x.step), ["asked", "bill", "paid", "goods"], "each step once");
  assert.equal(new Set(s.w.tries).size, 1);
  assert.equal(s.w.entries.length, 1);
  assert.equal((await s.status()).open, true);
});

test("the disk is full after the payment: the order goes on all the same", async () => {
  const s = await open({}, ({ pay, tries }) => {
    pay();
    if (tries === 1) mkdirSync(join(s.c.folder, "job.json.new")); // from now on this file cannot be written
    return tries < 3 ? failed("yes") : { say: "goods", text: "late" };
  });
  const job = await s.end((await s.order(HARVEST)).body.id);
  assert.deepEqual([job.state, job.goods, s.w.entries.length], ["done", "late", 1]);
});

test("paid, and the goods never come: after an hour the counter opens again and keeps a note of it", async () => {
  const s = await open({}, ({ pay }) => (pay(), failed("yes"))), { body } = await s.order("My friend has a dog."), late = await s.order(HARVEST, "10.11.0.2"), clock = Date.now;
  await until(async () => (await s.status()).why === "stuck");
  try {
    Date.now = () => clock() + 3_601_000;
    assert.match((await s.end(body.id)).error, /was paid, but/);
    assert.match((await s.end(late.body.id)).error ?? "", /took too long. Nothing was paid/, "who waited behind it is not served hours later");
  } finally { Date.now = clock; }
  assert.deepEqual([(await s.status()).open, s.w.entries.length, existsSync(join(s.c.folder, "job.json"))], [true, 1, false]);
  assert.ok(!readFileSync(join(s.c.folder, "lost", `${body.id}.json`), "utf8").includes("friend"));
});

test("a payment that never arrives ends with its bill, and still counts", async () => {
  const s = await open({}, ({ pay, tries }) => (pay(), failed("maybe", "The payment is not on the chain.", tries > 2)));
  const job = await s.end((await s.order(HARVEST)).body.id);
  assert.match(job.error, /did not arrive before the bill ran out/);
  assert.equal((await s.status()).left.ever, 99);
});

test("a crash in the middle: the next process goes on with the same order first", async () => {
  const s = await open({}, async ({ pay }) => { pay(); await new Promise(() => {}); return failed("maybe"); });
  const { body } = await s.order("My friend has a dog.");
  await until(() => s.w.entries.length === 1);
  s.shop.close();
  const again = await open({}, undefined, { folder: s.c.folder, entries: s.w.entries });
  assert.equal((await again.end(body.id)).goods, "goods for My friend has a dog.");
  assert.equal(again.w.tries[0], s.w.tries[0]);
  assert.equal(again.w.entries.length, 1);
});

test("a paid order waits behind STOP and is not forgotten, and its time counts from the order", async () => {
  const s = await open({}, async ({ pay }) => { pay(); await new Promise(() => {}); return failed("maybe"); });
  const { body } = await s.order("My friend has a dog.");
  await until(() => s.w.entries.length === 1);
  s.shop.close();
  const file = join(s.c.folder, "job.json"), stop = join(s.c.folder, "STOP"), job = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...job, at: job.at - 60 }));
  writeFileSync(stop, "");
  const again = await open({}, undefined, { folder: s.c.folder, entries: s.w.entries });
  assert.equal((await again.order(HARVEST)).status, 503);
  assert.equal(again.w.tries.length, 0);
  rmSync(stop);
  const other = await again.order(HARVEST, "10.10.0.2");
  const done = await again.end(body.id);
  assert.equal(done.goods, "goods for My friend has a dog.");
  assert.ok(done.steps.at(-1).ms >= 60_000, "not the few milliseconds of the second process");
  assert.equal((await again.end(other.body.id)).state, "done");
  assert.deepEqual([again.w.tries[0], again.w.entries.length], [s.w.tries[0], 2]);
});

test("the ledger is lost while the counter runs: it closes, and does not begin the limits again", async () => {
  const s = await open({ total: 3 });
  for (const ip of ["10.12.0.1", "10.12.0.2"]) await s.end((await s.order(HARVEST, ip)).body.id);
  const paid = s.w.entries.splice(0);
  const next = await s.order(HARVEST, "10.12.0.3");
  if (next.body.id) assert.match((await s.end(next.body.id)).error ?? "", /Nothing was paid/);
  assert.deepEqual([s.w.entries.length, s.w.tries.length], [0, 2], "nothing more is bought");
  assert.deepEqual([(await s.status()).open, (await s.status()).why, (await s.order(HARVEST, "10.12.0.4")).status], [false, "ledger", 503]);
  s.shop.close();
  await assert.rejects(open({ total: 3 }, undefined, { folder: s.c.folder }), /knows 0 purchases, this counter has made 2/);
  // Lost in the middle of a purchase: the one that is written then must not pass for the whole ledger.
  const mid = await open({ total: 3 }, ({ pay }) => (mid.w.entries.splice(0), pay(), { say: "goods", text: "x" }), { entries: paid });
  await mid.end((await mid.order(HARVEST)).body.id);
  assert.equal((await mid.status()).why, "ledger");
  mid.shop.close();
  await assert.rejects(open({ total: 3 }, undefined, { folder: mid.c.folder, entries: mid.w.entries }), /knows 1 purchases, this counter has made 2/);
});

test("a paid order that waited behind STOP goes on when STOP is gone, also when nobody orders", async () => {
  const s = await open({}, async ({ pay }) => { pay(); await new Promise(() => {}); return failed("maybe"); });
  const { body } = await s.order(HARVEST), stop = join(s.c.folder, "STOP");
  await until(() => s.w.entries.length === 1);
  s.shop.close();
  writeFileSync(stop, "");
  const again = await open({}, undefined, { folder: s.c.folder, entries: s.w.entries });
  assert.equal((await again.status()).why, "stopped");
  assert.equal(again.w.tries.length, 0);
  rmSync(stop);
  assert.equal((await again.status()).open, true);
  await until(() => again.w.tries.length === 1);
  assert.equal((await again.end(body.id)).state, "done");
});

test("the file STOP closes the counter without a restart, two counters never share a folder", async () => {
  const s = await open();
  await assert.rejects(open({}, undefined, { folder: s.c.folder }), /running already/);
  writeFileSync(join(s.c.folder, "STOP"), "");
  assert.deepEqual([(await s.status()).why, (await s.order(HARVEST)).status], ["stopped", 503]);
  rmSync(join(s.c.folder, "STOP"));
  assert.equal((await s.order(HARVEST)).status, 202);
  // Also between a failed try and the second one.
  const slow = await open({}, ({ pay, tries }) => (tries === 1 ? failed("no") : (pay(), { say: "goods", text: "x" })), { pause: 60 });
  const { body } = await slow.order(HARVEST);
  await until(() => slow.w.tries.length === 1);
  writeFileSync(join(slow.c.folder, "STOP"), "");
  assert.match((await slow.end(body.id)).error, /Nothing was paid/);
  assert.deepEqual([slow.w.tries.length, slow.w.entries.length], [1, 0]);
});

test("the agents are processes: a buyer that dies, or cannot even start, does not take the counter with it", async () => {
  const home = (who: string) => join(root, `real-${who}`), { c } = await open({ port: 20_000 + 2 * Math.floor(Math.random() * 6000), buyer: home("buyer"), seller: home("seller") });
  for (const who of ["buyer", "seller"]) new Store(home(who)).account(true);
  new Store(home("buyer")).write("limits.json", limitsFor(c, new Store(home("seller")).account().address));
  const log: string[] = [], agents = await startAgents(c, (l) => log.push(l)), execPath = process.execPath;
  closers.push(agents.close);
  // A small Linux has no pgrep, but every Linux has /proc.
  const told = (pid: string, what: string) => { try { return readFileSync(`/proc/${pid}/${what}`, "utf8"); } catch { return ""; } };
  const children = () => (process.platform === "linux"
    ? readdirSync("/proc").filter((p) => /^\d+$/.test(p) && told(p, "stat").split(") ").at(-1)!.split(" ")[1] === String(process.pid) && told(p, "cmdline").includes("live-agent"))
    : execFileSync("pgrep", ["-P", String(process.pid), "-f", "live-agent"]).toString().trim().split("\n")).map(Number);
  const [seller] = children(), buying = agents.buy(agents.seller()!, HARVEST, () => {});
  process.kill(children().find((p) => p !== seller)!, "SIGKILL");
  assert.deepEqual(await buying, failed("maybe", "the buyer's process ended"), "it may have paid, so the next try has to find out");
  try {
    process.execPath = "/nowhere/node";
    assert.match(((await agents.buy(agents.seller()!, HARVEST, () => {})) as { why: string }).why, /ENOENT/);
  } finally { process.execPath = execPath; }
  assert.deepEqual([children(), log], [[seller], ["buyer fell: ENOENT spawn [file]"]]);
});

/** Two real agents with throwaway wallets. The node that calls itself a copy answers nothing else, so no purchase gets far. */
async function real(name: string) {
  const home = (who: string) => join(root, `${name}-${who}`), { c } = await open({ port: 20_000 + 2 * Math.floor(Math.random() * 6000), buyer: home("buyer"), seller: home("seller") });
  for (const who of ["buyer", "seller"]) new Store(home(who)).account(true);
  const buyer = new Store(home("buyer")), log: string[] = [];
  buyer.write("limits.json", limitsFor(c, new Store(home("seller")).account().address));
  const agents = await startAgents(c, (l) => log.push(l));
  closers.push(agents.close);
  return { c, agents, buyer, log };
}

test("a seller that cannot be started for a moment is tried again", async () => {
  const { agents } = await real("again"), { execPath } = process, wait = globalThis.setTimeout;
  try {
    globalThis.setTimeout = ((f: () => void, ms?: number, ...a: unknown[]) => wait(f, ms! >= 4000 && ms! <= 60_000 ? 50 : ms, ...a)) as typeof setTimeout;
    process.execPath = join(import.meta.filename, "node"); // some errors are thrown at once, not enough memory is one of them
    await agents.stopSeller();
    await nap(300);
    assert.equal(agents.seller(), undefined);
    process.execPath = execPath;
    for (let i = 0; !agents.seller(); i++) assert.ok(i < 100, "still no seller"), await nap(100); // a new process can take a second or two
  } finally { (process.execPath = execPath), (globalThis.setTimeout = wait); }
});

test("only the chain can say that a payment did not arrive: without its answer the order goes on", async () => {
  const { agents, buyer } = await real("silent"), url = new URL("f".repeat(32), agents.seller()).href, t = Math.floor(Date.now() / 1000), payee = privateKeyToAccount(generatePrivateKey()), slot = `0x${"11".repeat(32)}` as const;
  const terms = { type: "quietbill", version: 1, chainId: CHAIN_ID, pool: POOL, number: "QB-1", text: "x", price: "0.0002 BNB", payee: payee.address, token: TOKENS.BNB.id, amount: "200000000000000", issuedAt: t - 1000, expiresAt: t - 100, request: { paymentId: "0x7", noteAddressHashes: [slot], tag: toHex(poseidon1([7n]), { size: 32 }), paymentPubKey: slot } } as const;
  buyer.write(`orders/${createHash("sha256").update(JSON.stringify([url, HARVEST])).digest("hex").slice(0, 32)}.json`, { bill: { ...terms, signature: await payee.signTypedData(billTypedData(terms as any)) } });
  buyer.write("payments.json", [{ id: "7", kind: "bill", state: "started", to: payee.address, symbol: "BNB", amount: terms.amount, fee: "0", at: t - 900, inputs: [], outputs: [{ commitment: slot, noteAddressHash: slot, value: terms.amount, tokenId: terms.token, label: slot }] }]);
  const end = (await agents.buy(url, HARVEST, () => {})) as Extract<End, { say: "failed" }>;
  assert.deepEqual([end.say, end.paid, end.expired], ["failed", "maybe", false], end.why);
});

test("no message of ours carries a key, a folder, a node's address or the sentence", async () => {
  const key = `0x${"c4".repeat(32)}`, secrets = [key, "/home/someone/.quietbill/orders/1.json", "https://node.example/v1/SECRETKEY", "My friend"];
  const s = await open({}, () => failed("no", `Boom ${secrets.join(" and ")} has a dog.`));
  const job = await s.end((await s.order("My friend has a dog.")).body.id);
  assert.equal(job.error, "Something failed on our side. Nothing was paid.");
  const all = JSON.stringify([job, s.w.log, await s.status()]);
  for (const word of [...secrets, "c4c4", "SECRETKEY", "someone"]) assert.ok(!all.includes(word), word);
  assert.match(s.w.log.join("\n"), /Boom \[number\] and \[file\].*\[address\] and \[text\]/);
  assert.equal(clean("a\nb   c"), "a b c");
});

test("the config and the wallet's own limits have to agree, and real money needs a yes", async () => {
  const good = { ...readConfig(join(import.meta.dirname, "../live.json")), price: "0.0002", fee: "0.0001", perDay: 20 };
  assert.equal(good.real, false, "the file in the repository spends nothing");
  const bad = (change: object) => { const f = join(root, "bad.json"); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dirname, "../live.json"), "utf8")), ...change })); return () => readConfig(f); };
  for (const change of [{ price: 0.1 }, { price: "1" }, { total: "60" }, { totl: 5 }, { queue: 50 }, { text: 500 }, { origins: ["*"] }, { seller: "../quietbill-live/buyer" }]) assert.throws(bad(change));
  const payee = "0x5351417dd6C51B2F56e29914b91D7c2BD1916431", right = limitsFor(good, payee);
  assert.deepEqual(right, { BNB: { bill: "0.0002", day: "0.006", fee: "0.0001" }, payees: [payee] });
  mustHold(good, right, payee);
  const other = "0x93a695b9Bb5c7415aA5483E7d4B1d15843C18171";
  for (const loose of [{ BNB: right.BNB }, { ...right, payees: [payee, other] }, { ...right, payees: [other] }, { ...right, BNB: { ...right.BNB!, day: "0.02" } }, { ...right, BNB: { ...right.BNB!, fee: "0.001" } }, { ...right, USDT: right.BNB }, {}]) assert.throws(() => mustHold(good, loose as any, payee), /allows more/);
  try {
    // A tunnel to a real node looks local too, but does not call itself anvil.
    for (const rpc of ["https://node.example", "http://127.0.0.1:1", undefined]) {
      if (rpc) process.env.QUIETBILL_RPC = rpc; else delete process.env.QUIETBILL_RPC;
      await assert.rejects(open(), /spend real money/);
    }
    assert.equal((await (await open({ real: true })).status()).network, "bnb");
  } finally { process.env.QUIETBILL_RPC = COPY; }
  const copy = await (await open({ real: true })).status();
  assert.deepEqual([copy.network, copy.rpc], ["copy", COPY], "a copy is never called real");
});

test("the word list", () => {
  assert.ok(SIZE > 700);
  for (const [en, de] of [
    [HARVEST, "Die Ernte war gut in diesem Jahr."], [EXAMPLES[1], "Gute Arbeit braucht kein Publikum."], [EXAMPLES[2], "Der Preis bleibt zwischen uns."],
    ["The quick brown fox jumps over the lazy dog.", "Der schnelle braune Fuchs springt über den faulen Hund."],
    ["The seller does not see my wallet, GPT-9!", "Der Verkäufer sieht nicht meine Brieftasche, [GPT]-9!"],
  ]) assert.equal(translate(en!).text, de);
  for (const odd of ["", "don't", "do not", "the the", "🙂", "' - '", "constructor __proto__ toString", "in", "to"]) assert.equal(typeof translate(odd).text, "string");
  assert.equal(translate("constructor toString").known, 0);
});
