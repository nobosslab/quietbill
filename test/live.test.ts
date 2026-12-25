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
import { clean, counter, limitsFor, mustHold, readConfig, startAgents, visitorOf } from "../src/live.ts";
import type { Agents, Config, End } from "../src/live.ts";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { poseidon1 } from "poseidon-lite/poseidon1";
import { LimitExceededRpcError, toHex } from "viem";
import { billTypedData } from "../src/bill.ts";
import type { Receipt } from "../src/bill.ts";
import { CHAIN_ID, POOL, TOKENS } from "../src/chain.ts";
import type { Entry } from "../src/limits.ts";
import { Store } from "../src/store.ts";
import { EXAMPLES } from "../src/market.ts";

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
const until = async (ok: () => unknown) => { for (let i = 0; !(await ok()); i++) { assert.ok(i < 4000, "waited too long"); await nap(5); } };

let n = 0;
/** A counter, its agents, and what they did. `play` says how one try ends; money leaves when `pay` is called.
 * Ports stay below 32768, from there on Linux takes them for outgoing connections. */
async function open(change: Partial<Config> = {}, play?: (o: { url: string; text: string; pay: () => void; on: (s: any) => void; tries: number }) => Promise<End> | End, old: { folder?: string; entries?: Entry[]; pause?: number; passes?: Map<string, number> } = {}) {
  const port = 10_000 + Math.floor(Math.random() * 10_000), folder = old.folder ?? join(root, String(++n));
  const c: Config = { real: false, port, origins: ["https://our.page"], addressHeader: "x-real-ip", buyer: join(root, "b"), seller: join(root, "s"), folder, price: "0.0002", fee: "0.0001", uses: 1, perDay: 100, total: 100, together: 100, judges: { word: "", perDay: 0, total: 0, together: 0 }, queue: 3, text: 200, perAddress: 100, ...change };
  const w = { entries: old.entries ?? [], up: true, running: 0, most: 0, tries: [] as string[], log: [] as string[], look: undefined as undefined | (() => Promise<unknown>), passes: old.passes ?? new Map<string, number>(), used: [] as string[], refuse: "" };
  const agents: Agents = {
    seller: () => (w.up ? "http://127.0.0.1:9/" : undefined),
    payments: () => [...w.entries],
    asked: async (text) => (await w.look?.(), text === "nothing" ? { error: "Nobody trades this." } : { text: text === "cake" ? "CAKE" : text }),
    close: () => {},
    pass: (url) => (w.passes.has(url) ? { left: c.uses - w.passes.get(url)!, of: c.uses } : undefined),
    async use(url, text, on) {
      const at = url.split("?")[0]!, n = w.passes.get(at);
      w.used.push(url);
      await nap(5);
      if (w.refuse || n === undefined || n >= c.uses) return { say: "failed", paid: "no", expired: false, why: w.refuse || "the pass is used up" };
      w.passes.set(at, n + 1);
      on({ say: "bill", number: "QB-1", price: "0.0002 BNB" });
      on({ say: "receipt", receipt: { transaction: `0x${"ab".repeat(32)}` } as Receipt, fee: "0.00005 BNB" });
      return { say: "goods", text: `goods for ${text}` };
    },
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
        if (c.uses > 1) w.passes.set(url, 1);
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
  assert.deepEqual([(await s.order("nothing")).status, (await s.order("nothing")).body.error], [400, "Nobody trades this."]);
  assert.equal((await s.order("x".repeat(5000))).status, 413);
  assert.equal(s.w.tries.length, 0);
  assert.equal((await s.order(`${word.slice(0, 195)}works`)).status, 202, "200 exactly");
});

test("while the seller is asked what an order is worth, nobody else's place is given away", async () => {
  const s = await open({ total: 1 });
  let go = () => {}, asks = 0;
  const open_ = new Promise<void>((r) => (go = r));
  s.w.look = async () => (asks++, await open_);
  const both = [s.order(HARVEST, "10.4.0.1"), s.order(HARVEST, "10.4.0.2")];
  await until(() => asks === 2);
  go();
  assert.deepEqual((await Promise.all(both)).map((a) => a.status).sort(), [202, 503], "one place, one purchase");
  await until(() => s.w.entries.length === 1);
  const down = await open();
  down.w.look = async () => { throw new Error("down"); };
  assert.match((await down.order(HARVEST)).body.error, /chain does not answer right now/);
  // The same id again is the same order, although the seller calls it by another name than the visitor did.
  const same = await open(), id = "ab".repeat(16), send = () => same.send("live", { method: "POST", body: JSON.stringify({ text: "cake", id }), headers: { "content-type": "application/json", origin: "https://our.page" } });
  assert.deepEqual([(await send()).status, (await send()).status, same.w.tries.length <= 1], [202, 200, true]);
  assert.equal((await same.end(id)).goods, "goods for CAKE");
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

test("one every three hours, so nobody can use up the day in a minute; and the page is told when", async () => {
  const at = Math.floor(Date.now() / 1000), entry = (ago: number) => ({ id: String(ago), at: at - ago }) as Entry, eight = { perDay: 8, together: 1 };
  const shut = await open(eight, undefined, { entries: [entry(30_000), entry(10_000)] }), no = await shut.order(HARVEST), now = await shut.status();
  assert.deepEqual([no.status, no.body.why, shut.w.tries.length], [503, "day", 0]);
  assert.match(no.body.error, /One live purchase every 3 hours is on us\. The next one is possible at \d\d:\d\d UTC/);
  assert.ok(Math.abs(Date.parse(now.next) / 1000 - (at + 800)) < 5, `three hours after the last one, not ${now.next}`);
  assert.deepEqual([now.left.now, now.left.today, now.hours], [0, 6, 3]);
  const free = await open(eight, undefined, { entries: [entry(10_900)] });
  assert.deepEqual([(await free.status()).left.now, (await free.status()).open], [1, true]);
  const two = await Promise.all(["10.8.0.1", "10.8.0.2"].map((ip) => free.order(HARVEST, ip)));
  assert.deepEqual(two.map((a) => a.status).sort(), [202, 503], "one is ready, two want it");
  assert.equal((await free.end(two.find((a) => a.body.id)!.body.id)).state, "done");
  // Purchases of an older rule that came close together do not close it for days.
  const old = await open(eight, undefined, { entries: [entry(11_000), entry(10_990), entry(10_980)] });
  assert.equal((await old.status()).open, true);
  // Three at once, then a pause.
  const burst = await open({ perDay: 8, together: 3 });
  for (const ip of ["1", "2", "3"]) assert.equal((await burst.end((await burst.order(HARVEST, `10.8.1.${ip}`)).body.id)).state, "done");
  assert.equal((await burst.order(HARVEST, "10.8.1.4")).body.why, "day");
});

test("judges have a share of their own that strangers cannot use up, and it is part of the whole", async () => {
  const change = { perDay: 6, total: 10, together: 2, perAddress: 9, judges: { word: "for-the-judges", perDay: 3, total: 4, together: 3 } };
  const s = await open(change), judge = (ip: string, word = "for-the-judges") => s.send("live", { method: "POST", body: JSON.stringify({ text: HARVEST, for: word }), headers: { "content-type": "application/json", origin: "https://our.page", "x-real-ip": ip } });
  for (const ip of ["1", "2"]) await s.end((await s.order(HARVEST, `10.9.0.${ip}`)).body.id);
  assert.equal((await s.order(HARVEST, "10.9.0.3")).body.why, "day", "strangers have used up theirs");
  assert.equal((await judge("10.9.0.3", "for-the-judge")).status, 503, "a wrong word is a stranger's");
  const at = async (word: string) => (await s.send(`live?for=${word}`)).body;
  assert.deepEqual([(await at("for-the-judges")).open, (await at("for-the-judges")).left, (await at("x")).open], [true, { now: 3, today: 3, ever: 4 }, false]);
  for (const ip of ["4", "5", "6"]) assert.equal((await s.end((await judge(`10.9.0.${ip}`)).body.id)).state, "done");
  assert.match((await judge("10.9.0.7")).body.error, /3 live purchases a day are kept for judges\. The next one is possible at/);
  assert.deepEqual([(await s.status()).left.today, (await s.status()).left.ever], [1, 4], "what judges bought is not taken from the others");
  assert.deepEqual(JSON.stringify(await s.status()).includes("for-the-judges"), false);
  // The same after a restart, and the wallet's own limit still covers both.
  s.shop.close();
  const again = await open(change, undefined, { folder: s.c.folder, entries: s.w.entries });
  assert.deepEqual([(await again.send("live?for=for-the-judges")).body.left, (await again.status()).left], [{ now: 0, today: 0, ever: 1 }, { now: 0, today: 1, ever: 4 }]);
  assert.equal(limitsFor(s.c, `0x${"1".repeat(40)}`).BNB!.day, "0.0018");
});

test("the page chooses the id: an order whose answer got lost is found again, and sent twice it buys once", async () => {
  const s = await open(), id = "0123456789abcdef".repeat(2);
  const send = (body: object, ip = "10.10.0.1") => s.send("live", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", origin: "https://our.page", "x-real-ip": ip } });
  assert.equal((await s.send(`live/${id}`)).status, 404, "never arrived");
  const [a, b] = await Promise.all([send({ text: HARVEST, id }), send({ text: HARVEST, id })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 202]);
  assert.deepEqual([a.body.id, b.body.id], [id, id]);
  assert.equal((await s.end(id)).state, "done");
  assert.equal((await send({ text: HARVEST, id })).body.goods, `goods for ${HARVEST}`);
  assert.equal((await send({ text: "Good work needs no audience.", id }, "10.10.0.2")).status, 409);
  assert.equal(s.w.entries.length, 1);
  for (const wrong of ["", "x", id.toUpperCase(), `${id}0`, 7, null, {}]) assert.equal((await send({ text: HARVEST, id: wrong }, "10.10.0.3")).status, 400);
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
  assert.equal((await again.status()).last.restarted, true, "the page can say why this one took longer");
  // A judge's stays a judge's.
  const change = { perDay: 3, total: 9, judges: { word: "for-the-judges", perDay: 1, total: 4, together: 1 } }, never = async ({ pay }: { pay: () => void }) => (pay(), await new Promise(() => {}), failed("maybe"));
  const j = await open(change, never), post = await j.send("live", { method: "POST", body: JSON.stringify({ text: HARVEST, for: "for-the-judges" }), headers: { "content-type": "application/json", origin: "https://our.page" } });
  await until(() => j.w.entries.length === 1);
  j.shop.close();
  const on = await open(change, undefined, { folder: j.c.folder, entries: j.w.entries });
  await on.end(post.body.id);
  assert.deepEqual([(await on.status()).left.today, (await on.send("live?for=for-the-judges")).body.left.today], [2, 0]);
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
  for (const change of [{ price: 0.1 }, { price: "1" }, { total: "60" }, { totl: 5 }, { queue: 50 }, { text: 500 }, { origins: ["*"] }, { seller: "../quietbill-live/buyer" }, { together: 0 }, { judges: null }, { judges: { word: "short", perDay: 1, total: 1, together: 1 } }, { judges: { word: "", perDay: 99, total: 0, together: 0 } }]) assert.throws(bad(change));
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

// ---- one payment, many visitors ----

test("one payment buys a pass: the next visitors use it, pay nothing, and see whose number they have", async () => {
  const s = await open({ uses: 4, perDay: 1, total: 9, together: 1 });
  const first = await s.end((await s.order("CAKE")).body.id);
  assert.deepEqual([first.state, first.free, first.pass, s.w.entries.length], ["done", undefined, undefined, 1]);
  const now = await s.status();
  assert.deepEqual([now.open, now.pays, now.pass, now.why, now.uses], [true, false, { left: 3, of: 4 }, undefined, 4]);
  assert.ok(Date.parse(now.next) > Date.now() + 23 * 3600_000, "says when the next payment is possible");
  for (const n of [2, 3, 4]) {
    const { status, body } = await s.order(`token ${n}`, `10.0.1.${n}`), job = await s.end(body.id);
    assert.deepEqual([status, job.state, job.free, job.pass, job.goods], [202, "done", true, { n, of: 4 }, `goods for token ${n}`]);
    assert.deepEqual([job.steps.map((x: any) => x.step), job.receipt.transaction, job.fee], [["asked", "goods"], first.receipt.transaction, "0.00005 BNB"]);
  }
  assert.deepEqual([s.w.entries.length, s.w.tries.length, s.w.used.length], [1, 1, 3], "one payment, three requests");
  assert.ok(s.w.used.every((u) => u.startsWith(`${s.w.tries[0]}?`)), "all at the address of the pass");
  const last = await s.status(), late = await s.order("CAKE");
  assert.deepEqual([last.open, last.pays, last.why, late.status], [false, false, "day", 503]);
  assert.ok(!JSON.stringify([now, last]).includes(first.id), "nobody can look up the purchase of the first visitor");
});
test("a visitor gets one payment a day, then at most half of a pass, and a judge pays while there is something left", async () => {
  const s = await open({ uses: 6, perDay: 9, total: 20, together: 9, perAddress: 1, judges: { word: "a-pretend-word", perDay: 1, total: 5, together: 1 } });
  const one = [];
  for (let i = 0; i < 5; i++) { const { status, body } = await s.order("CAKE", "10.0.0.7"); one.push([status, body.error?.slice(0, 28) ?? (await s.end(body.id)).free]); }
  assert.deepEqual(one, [[202, undefined], [202, true], [202, true], [202, true], [429, "That was 3 requests out of o"]]);
  const judge = async () => { const { body } = await s.send("live", { method: "POST", body: JSON.stringify({ text: "CAKE", for: "a-pretend-word" }), headers: { "content-type": "application/json", origin: "https://our.page", "x-real-ip": "10.0.0.8" } }); return s.end(body.id); };
  assert.deepEqual([(await judge()).free, (await judge()).free, s.w.entries.length], [undefined, true, 2]);
});
test("who comes while a payment runs waits for its pass, and pays nothing when that payment fails", async () => {
  let go = () => {}; const gate = new Promise<void>((r) => (go = r));
  const good = await open({ uses: 3, perDay: 1, total: 9, together: 1 }, async ({ url, pay, on }) => { await gate; on({ say: "bill", number: "QB-1", price: "0.0002 BNB" }); pay(); good.w.passes.set(url, 1); return { say: "goods", text: "x" }; });
  const a = await good.order("CAKE", "10.0.0.1"), b = await good.order("BTCB", "10.0.0.2"), c = await good.order("TWT", "10.0.0.3"), d = await good.order("ETH", "10.0.0.4");
  assert.deepEqual([a.status, b.status, c.status, d.status, d.body.why], [202, 202, 202, 503, "day"], "two more fit into the pass, the third does not");
  go();
  assert.deepEqual([(await good.end(b.body.id)).pass, (await good.end(c.body.id)).pass, good.w.entries.length], [{ n: 2, of: 3 }, { n: 3, of: 3 }, 1]);
  let open2 = () => {}; const gate2 = new Promise<void>((r) => (open2 = r));
  const poor = await open({ uses: 3, perDay: 1, total: 9, together: 1 }, async () => { await gate2; return failed("no", "Not enough approved money in the pool: 1 needed with the fee, 0 can be spent in one payment."); });
  const x = await poor.order("CAKE", "10.0.0.1"), y = await poor.order("BTCB", "10.0.0.2");
  open2();
  assert.match((await poor.end(x.body.id)).error, /no money left/);
  assert.equal((await poor.end(y.body.id)).error, "The pass is used up. Nothing was paid.");
  assert.deepEqual([poor.w.entries.length, poor.w.used.length], [0, 0]);
});
test("a pass outlives a restart, STOP closes it too, and a request that fails twice counts for nobody", async () => {
  const a = await open({ uses: 5, perDay: 1, total: 9, together: 1 });
  await a.end((await a.order("CAKE")).body.id);
  a.shop.close();
  const b = await open({ uses: 5, perDay: 1, total: 9, together: 1 }, undefined, { folder: a.c.folder, entries: a.w.entries, passes: a.w.passes });
  assert.deepEqual([(await b.status()).pass, (await b.end((await b.order("BTCB")).body.id)).pass], [{ left: 4, of: 5 }, { n: 2, of: 5 }]);
  const stop = join(b.c.folder, "STOP");
  writeFileSync(stop, "");
  assert.deepEqual([(await b.status()).open, (await b.status()).why, (await b.order("TWT")).status], [false, "stopped", 503]);
  rmSync(stop);
  b.w.refuse = "127.0.0.1:9 does not answer: gone.";
  for (let i = 0; i < 5; i++) assert.match((await b.end((await b.order("TWT", "10.0.0.9")).body.id)).error, /The selling agent does not answer\. Nothing was paid\./);
  b.w.refuse = "";
  assert.deepEqual([(await b.end((await b.order("TWT", "10.0.0.9")).body.id)).pass, b.w.entries.length], [{ n: 3, of: 5 }, 1]);
});
