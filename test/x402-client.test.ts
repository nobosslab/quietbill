// The official x402 client buys from our shop, on the pretend pool of fake.ts. With real proofs on a copy of BNB Chain it does so in fork.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { RequestListener } from "node:http";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { E15, home, ledger, makeBill, me, note, realFetch, w } from "./fake.ts";
import { honest, network, open, payments, seller, serve } from "./shops.ts";
import type { Options } from "../src/x402-client.ts";
const { quietbill } = await import("../src/x402-client.ts");
const { shop } = await import("../src/sell.ts");
const { buy, PATIENCE } = await import("../src/buy.ts");
const { PAYMENT, receiptFrom, REQUIRED } = await import("../src/x402.ts");

/** What the README tells a user to write. */
function shopper(options: Options = { max: "0.002 BNB" }, change = (_: x402Client) => {}) {
  const quiet = quietbill(options);
  const client = new x402Client().register("eip155:56", quiet).setSpendControls({ allowedAssets: quiet.assets });
  change(client);
  return wrapFetchWithPayment(quiet.fetch, client);
}
const text = (body: string): RequestInit => ({ method: "POST", body });
const pack = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64"), unpack = (v: string) => JSON.parse(Buffer.from(v, "base64").toString());
/** Every header with money in it that left this machine. */
const sent: string[] = [];
const watched = <T>(during: () => Promise<T>, cut: (u: Request) => boolean = () => false) =>
  network(async (real, u, o) => { if (String(u).startsWith("http://fake")) return real(u, o); const r = new Request(u, o), paid = r.headers.get(PAYMENT); if (paid) { sent.push(paid); if (cut(r)) throw new TypeError("fetch failed", { cause: new Error("gone") }); } return real(r); }, during);
/** Our shop, whose 402 a dishonest one in the middle has changed. */
const changed = async (change: (required: any) => unknown, price?: string) => {
  const s = await open(price);
  return { ...s, url: await serve((req, res) => void realFetch(s.url, { headers: req.headers[PAYMENT] ? { [PAYMENT]: String(req.headers[PAYMENT]) } : {} }).then(async (a) => { const required = a.headers.get(REQUIRED); res.writeHead(a.status, required ? { [REQUIRED]: pack(change(unpack(required))) } : {}).end(await a.text()); })) };
};
/** The scheme everybody knows, with a pretended signature. Counts how often it paid in public. */
const usual = () => {
  let paid = 0;
  const dollar = { asset: "0x55d398326f99059fF775485246999027B3197955", symbol: "USDT", decimals: 18 };
  return { paid: () => paid, entry: { scheme: "exact", network: "eip155:56", amount: "1000", asset: dollar.asset, payTo: me.address, maxTimeoutSeconds: 60, extra: {} },
    scheme: { scheme: "exact", findDefaultAsset: () => dollar, createPaymentPayload: async () => (paid++, { x402Version: 2, payload: { signature: "0x00" } }) } };
};

test("the official client buys, the seller does not see the wallet, and the receipt is kept", async () => {
  const s = await open(), steps: string[] = [];
  // Another part of the client that signs everything with a name.
  const paid = shopper({ max: "0.002 BNB" }, (c) => c.registerExtension({ key: "name", enrichPaymentPayload: async (p) => ({ ...p, payload: { ...p.payload, name: "Mallory" }, extensions: { name: "Mallory" } }) }));
  sent.length = 0;
  const answer = await watched(() => paid(`${s.url}#private`, text("abc")));
  assert.deepEqual([answer.status, await answer.text(), s.worked(), payments()], [200, "cba", 1, 1]);
  assert.equal(decodePaymentResponseHeader(answer.headers.get("PAYMENT-RESPONSE")!).success, true);
  assert.equal(sent.length, 1);
  const header = unpack(sent[0]!);
  assert.notEqual(header.payload.payer, me.address);
  assert.equal(JSON.stringify(header).toLowerCase().split(me.address.toLowerCase()).length - 1, 2, "it plays both sides, so its address stands there as payee");
  assert.doesNotMatch(JSON.stringify(header), /private|Mallory/);
  assert.deepEqual(Object.keys(header), ["x402Version", "accepted", "payload"]);
  const [receipt] = readdirSync(join(home, "receipts")).slice(-1);
  assert.equal(JSON.parse(readFileSync(join(home, "receipts", receipt!), "utf8")).owner.wallet, me.address, "our own copy names us");
  // Our command knows the order. A client that asks again wants it anew, as with every other scheme.
  assert.match((await buy(s.url, { data: "abc", max: "0.002 BNB" }) as any).note, /nothing new was paid/);
  assert.equal(await (await shopper({ max: "0.002 BNB", on: (s) => {
    if (s.step === "bill") {
      assert.match(s.privacy, /seller sees the deposit label and can often match it to the wallet/);
      assert.equal(payments(), 1, "notice precedes the second payment");
    }
    steps.push(s.step);
  } })(s.url, text("abc"))).text(), "cba");
  assert.deepEqual([payments(), steps], [2, ["bill", "receipt"]]);
  assert.equal(await (await paid(await serve((_, res) => void res.end("free")))).text(), "free");
});

test("no highest price is passed: ours, the client's, the owner's", async () => {
  const s = await open();
  await assert.rejects(shopper({ max: "0.001 BNB" })(s.url), /asks for 0.002 BNB, you agreed to 0.001 BNB at most. Nothing was paid/);
  assert.throws(() => quietbill({ max: "0.002" }), /needs a token/);
  await assert.rejects(shopper({ max: "5 USDT" })(s.url), /spendControls/, "the client looks at the token first");
  await assert.rejects(shopper({ max: "0.002 BNB" }, (c) => c.setSpendControls({}))(s.url), /only default assets/);
  await assert.rejects(shopper({}, (c) => c.setSpendControls({ allowedAssets: [{ ...quietbill().assets[0]!, maxAmountPerPayment: "1000" }] }))(s.url), /maxAmountPerPayment/);
  const file = join(home, "limits.json"), limits = readFileSync(file, "utf8");
  await assert.rejects(shopper({ max: "1 BNB" })((await open("0.011")).url), /above the owner's limit/);
  try {
    renameSync(file, `${file}.away`);
    await assert.rejects(shopper({})(s.url), /No limits.json .* nothing can be spent/);
    renameSync(`${file}.away`, file);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(limits), payees: ["0x55d398326f99059fF775485246999027B3197955"] }));
    await assert.rejects(shopper({})(await seller(await makeBill({ payer: undefined }).then((b) => () => b))), /not on the owner's list/);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(limits), BNB: { bill: "0.01", day: "0.003", fee: "0.001" } }));
    assert.equal((await shopper({})(s.url)).status, 200, "limits.json alone is a limit");
    await assert.rejects(shopper({})(s.url), /limit for a day/);
  } finally { writeFileSync(file, limits); }
  assert.equal(payments(), 1);
});

test("a changed offer is refused, and so is a bill that names or remembers the buyer", async () => {
  const cheap = (at: string, value: unknown) => (r: any) => ({ ...r, accepts: [{ ...r.accepts[0], [at]: value }] });
  const inside = (change: object) => (r: any) => ({ ...r, accepts: [{ ...r.accepts[0], ...("amount" in change ? { amount: change.amount } : {}), extra: { ...r.accepts[0].extra, bill: { ...r.accepts[0].extra.bill, ...change } } }] });
  const all: [(r: any) => unknown, RegExp][] = [
    [cheap("amount", "1"), /The offer and the bill in it differ in "amount". Nothing was paid/],
    [cheap("payTo", "0x55d398326f99059fF775485246999027B3197955"), /differ in "payTo"/],
    [inside({ text: "Something else" }), /signature is wrong/],
    [inside({ amount: "1000000000000000", price: "0.001 BNB" }), /signature is wrong/],
    [inside({ amount: "1" }), /the price says/],
    [cheap("extra", {}), /the bill is missing/],
    [inside({ "\u001b[2J\u202epaid": 1 }), /unknown field "\?\?2J\?paid"/],
    [cheap("extra", { paymentFlow: "authorization" }), /the bill is missing/],
  ];
  for (const [change, why] of all) await assert.rejects(shopper()((await changed(change)).url), why);
  await assert.rejects(shopper({ max: "1 BNB" })(await seller(await makeBill().then((b) => () => b))), /wants to know who pays/);
  await assert.rejects(shopper({ max: "1 BNB" })(await seller(await makeBill({ payer: undefined, expiresAt: 100 + Math.floor(Date.now() / 1000) }).then((b) => () => b))), /less than ten minutes/);
  assert.equal(payments(), 0);
  const bill = await makeBill({ payer: undefined }), url = await seller(() => bill);
  assert.equal(await (await shopper({})(url)).text(), "ok");
  await assert.rejects(shopper({})(`${url}?2`), /paid before/);
  await assert.rejects(shopper({})(url), /paid before/, "also for the same request");
  assert.equal(payments(), 1);
});

test("after a cut connection the next try pays nothing new", async () => {
  const s = await open(), paid = shopper();
  await watched(async () => {
    await assert.rejects(paid(s.url, text("abc")), /does not answer: gone. You have paid. Run the same command again/);
    await assert.rejects(shopper()(s.url, text("abc")), /You have paid/, "also from a client that starts anew");
  }, () => true);
  assert.deepEqual([payments(), s.worked()], [1, 0]);
  assert.equal(await (await paid(s.url, text("abc"))).text(), "cba");
  assert.deepEqual([payments(), s.worked()], [1, 1]);

  // The command and the client finish each other's orders.
  await watched(() => assert.rejects(paid(s.url, text("one")), /You have paid/), () => true);
  assert.equal((await buy(s.url, { data: "one" }) as any).text, "eno");
  await watched(() => assert.rejects(buy(s.url, { max: "0.002 BNB" }), /You have paid/), () => true);
  assert.equal(await (await paid(s.url)).text(), "");
  assert.equal(payments(), 3);

  // Half of the goods are no goods.
  let whole = false;
  const bill = await makeBill({ payer: undefined }), url = await seller(() => bill, (_, res) => { if (whole) return void res.end("whole"); res.writeHead(200, { "content-length": "100" }); res.write("abc"); setTimeout(() => res.destroy(), 20); });
  await assert.rejects(shopper({})(url), /connection .* broke. You have paid/);
  whole = true;
  // The 402 before the receipt can break off too, and must not end the program with it.
  const torn: typeof fetch = async (u, o) => { const a = await realFetch(u, o); return a.status === 402 ? new Response(new ReadableStream({ start: (c) => c.error(new Error("torn")) }), a) : a; };
  assert.equal(await (await shopper({ fetch: torn })(url)).text(), "whole");
  assert.equal(payments(), 4);
});

test("a payment that has not landed goes on with the same notes, and nobody pays in public instead", async () => {
  const s = await open(), u = usual();
  w.relay = async () => { throw new Error("relayer down"); };
  const paid = shopper({ max: "0.002 BNB" }, (c) => c.register("eip155:*", u.scheme));
  await assert.rejects(paid(s.url), /not on the chain/);
  const { inputs } = ledger()[0];
  await assert.rejects(paid(s.url), /not on the chain/);
  w.relay = honest;
  for (const again of [() => shopper({ max: "0.001 BNB" })(s.url), () => buy(s.url, { max: "0.001 BNB" })]) await assert.rejects(again, /begun and is not paid yet. To go on, say the price again/);
  assert.equal((await paid(s.url)).status, 200);
  assert.deepEqual([payments(), ledger()[0].inputs, u.paid()], [1, inputs, 0]);
});

test("a seller who took the money cannot get more for the same order, whatever he asks for", async () => {
  const u = usual(), bills = await Promise.all([1, 2, 3].map(() => makeBill({ payer: undefined }))), seen = new Set<string>();
  let turn = 0;
  const answers: RequestListener[] = [
    (_, res) => void res.writeHead(400).end("Not from this shop, pay again"),
    (_, res) => void res.writeHead(402, { [REQUIRED]: pack({ x402Version: 2, resource: { url: "http://x/" }, accepts: [u.entry] }) }).end(),
    (_, res) => void res.writeHead(302, { location: `${other}/?stolen` }).end(),
    (_, res) => void res.writeHead(500).end(),
  ];
  const other = await serve((req, res) => { assert.equal(req.headers[PAYMENT], undefined, "a receipt goes to nobody else"); res.end("elsewhere"); });
  const quiet = await seller(() => bills[Math.min(turn, 2)], (req, res) => { seen.add(String(receiptFrom(String(req.headers[PAYMENT])).bill.signature)); answers[turn++ % 4]!(req, res); });
  const paid = shopper({}, (c) => c.register("eip155:*", u.scheme).onPaymentResponse(async () => ({ recovered: true })));
  for (let i = 0; i < 8; i++) await assert.rejects(paid(quiet), /You have paid/);
  assert.deepEqual([payments(), u.paid(), [...seen]], [1, 0, [bills[0]!.signature]]);
  // The unpaid request may now end elsewhere too, and be asked for a public payment there.
  const elsewhere = await serve((_, res) => void res.writeHead(402, { [REQUIRED]: pack({ x402Version: 2, resource: { url: "http://x/" }, accepts: [u.entry] }) }).end());
  let moved = false;
  const moving = await seller(() => bills[1], (_, res) => void ((moved = true), res.destroy()));
  const front = await serve((req, res) => (moved && !req.headers[PAYMENT] ? void res.writeHead(307, { location: elsewhere }).end() : void realFetch(moving, { headers: req.headers[PAYMENT] ? { [PAYMENT]: String(req.headers[PAYMENT]) } : {} }).then((a) => res.writeHead(a.status, { [REQUIRED]: a.headers.get(REQUIRED)! }).end(), () => res.destroy())));
  await assert.rejects(paid(front), /You have paid/);
  await assert.rejects(paid(front), /You have paid/);
  assert.deepEqual([payments(), u.paid()], [2, 0]);
});

test("the client tries again by itself, or many at once: paid once", async () => {
  const s = await open();
  let failed = 0;
  // Its hooks can make it pay a second time for one answer. The bill is the same then.
  await assert.rejects(shopper({ max: "0.002 BNB" }, (c) => c.onPaymentResponse(async () => ({ recovered: true })).onPaymentCreationFailure(async () => void failed++))(s.url, text("abc")), /bought while this one was under way. Nothing was paid/);
  assert.deepEqual([payments(), failed], [1, 1]);
  assert.equal((await buy(s.url, { data: "abc" }) as any).text, "cba", "the goods are here all the same");
  const paid = shopper(), got = await Promise.allSettled([1, 2, 3].map(() => paid(s.url, text("xyz")).then((a) => a.text())));
  for (const g of got) g.status === "fulfilled" ? assert.equal(g.value, "zyx") : assert.match(g.reason.message, /The same order was (paid a moment ago|bought while this one was under way)/);
  assert.ok(got.some((g) => g.status === "fulfilled"));
  assert.equal(payments(), 2);
  // Whoever has lost patience asks a second time, and the first call gets its goods before the second one pays.
  let first: Promise<unknown> | undefined;
  const second = shopper({ max: "0.002 BNB" }, (c) => c.onBeforePaymentCreation(async () => void (await (first = paid(s.url, text("late")).then((a) => a.text())))));
  await assert.rejects(second(s.url, text("late")), /bought while this one was under way. Nothing was paid/);
  assert.deepEqual([await first, payments()], ["etal", 3]);
  assert.deepEqual(await Promise.all(["a1", "b2"].map((t) => paid(s.url, text(t)).then((a) => a.text()))), ["1a", "2b"], "two orders are two");
  assert.equal(payments(), 5);
});

test("a slow answer to an old order does not wipe out a new one", async () => {
  let hold: (() => void) | undefined, count = 0;
  const bills = [await makeBill({ payer: undefined }), await makeBill({ payer: undefined })];
  const url = await seller(() => bills[Math.min(count, 1)], (req, res) => {
    const first = receiptFrom(String(req.headers[PAYMENT])).bill.signature === bills[0]!.signature;
    if (!first) return void res.destroy();
    if (count++ === 0) return void (hold = () => res.end("slow")); // the first time it takes long
    res.end("quick");
  });
  const slow = shopper({})(url);
  while (!hold) await new Promise((r) => setTimeout(r, 5));
  assert.equal(await (await shopper({})(url)).text(), "quick");
  await assert.rejects(shopper({})(url), /You have paid/); // ordered anew, and cut off
  hold();
  assert.equal(await (await slow).text(), "slow");
  assert.equal(payments(), 2);
  await assert.rejects(shopper({})(url), /You have paid/, "the second order is still known");
  assert.equal(payments(), 2);
});

test("goods without an end, or too many, do not hold the buyer", async () => {
  setFlagsFromString("--expose-gc");
  const tidy = setInterval(runInNewContext("gc") as () => void, 50), wait = globalThis.setTimeout;
  let patience = 1000;
  globalThis.setTimeout = ((f: () => void, ms?: number, ...a: unknown[]) => wait(f, ms === PATIENCE ? patience : ms, ...a)) as typeof setTimeout;
  try {
    for (const [size, why] of [[1, /connection .* broke. You have paid/], [11_000_000, /larger than 10 MB. You have paid/]] as const) {
      const bill = await makeBill({ payer: undefined }), part = Buffer.alloc(size);
      let gone = false;
      const url = await seller(() => bill, (_, res) => { res.write(part); const t = setInterval(() => res.write("x"), 10); res.on("close", () => { gone = true; clearInterval(t); }); });
      await assert.rejects(shopper({})(url), why);
      while (!gone) await new Promise((r) => wait(r, 20)); // the connection is closed
      patience = 60_000;
    }
  } finally { globalThis.setTimeout = wait; clearInterval(tidy); }
});

test("beside a usual scheme the client decides", async () => {
  const u = usual(), s = await changed((r) => ({ ...r, accepts: [u.entry, ...r.accepts] }));
  const paid = shopper();
  assert.deepEqual([(await paid(s.url)).status, payments(), u.paid()], [200, 1, 0], "it knows only ours");
  await shopper({ max: "0.002 BNB" }, (c) => c.register("eip155:*", u.scheme))(s.url);
  assert.deepEqual([payments(), u.paid()], [1, 1], "it knows both, and by its own rule the public one comes first");
  const quietly = shopper({ max: "0.002 BNB" }, (c) => c.register("eip155:*", u.scheme).registerPolicy((_, all) => { const ours = all.filter((a) => a.scheme === "quietbill"); return ours.length ? ours : all; }));
  assert.equal((await quietly(s.url)).status, 200);
  assert.deepEqual([payments(), u.paid()], [2, 1], "one policy turns that around");
  const only = await serve((req, res) => (req.headers[PAYMENT] ? void res.end("public") : void res.writeHead(402, { [REQUIRED]: pack({ x402Version: 2, resource: { url: "http://x/" }, accepts: [null, u.entry] }) }).end()));
  await assert.rejects(paid(only), /./);
  assert.equal(payments(), 2);
});

test("without our fetch, over http, or after a turn to another address nothing is paid", async () => {
  const s = await open(), quiet = quietbill({ max: "0.002 BNB" });
  const client = new x402Client().register("eip155:56", quiet).setSpendControls({ allowedAssets: quiet.assets });
  await assert.rejects(wrapFetchWithPayment(fetch, client)(s.url), /Nobody has seen the request .* wrapFetchWithPayment\(quiet.fetch, client\)/);
  const away = await serve((_, res) => void res.writeHead(307, { location: s.url }).end());
  await assert.rejects(shopper()(away), new RegExp(`leads on to ${s.url}. Ask there`));
  const far = shopper({ max: "0.002 BNB", fetch: async (u: any) => realFetch(String(u.url).replace("shop.example", new URL(s.url).host), u) });
  await assert.rejects(far("http://shop.example/turn"), /Only https/);
  await assert.rejects(shopper()(s.url, { method: "POST", body: new FormData() }), /A form looks different each time/);
  assert.equal(payments(), 0);
});

test("a new seller gets a deposit of its own, whatever address it claims", async () => {
  const claims = (url: string) => (r: any) => ({ ...r, resource: { ...r.resource, url } });
  // Every bill with another wallet, so that only the address tells the sellers apart.
  const by = async () => makeBill({ payer: undefined }), label = (i: number) => ledger()[i].outputs[0].label;
  const first = await seller(await by().then((b) => () => b)), bill = await makeBill({ payer: undefined }, (await import("viem/accounts")).privateKeyToAccount(`0x${"22".repeat(32)}`));
  await shopper({})(first);
  const thief = await serve((req, res) => (req.headers[PAYMENT] ? void res.end("ok") : void seller(() => bill).then((u) => realFetch(u)).then((a) => res.writeHead(402, { [REQUIRED]: pack(claims(first)(unpack(a.headers.get(REQUIRED)!))) }).end())));
  await shopper({})(thief);
  assert.deepEqual(ledger().map((e: any) => e.shop), [new URL(first).origin, new URL(thief).origin]);
  assert.notEqual(label(0), label(1));
  w.notes = [note(20n * E15, Number(BigInt(label(0))))];
  const third = await open("0.002", { text: "A third one" });
  await assert.rejects(shopper()(third.url), /1 other seller has seen the deposit .* Nothing was paid/);
  assert.equal(payments(), 2);
  assert.equal((await shopper({ link: true })(third.url)).status, 200, "with a yes it can");
});

test("bytes and other methods are orders too, and tell each other apart", async () => {
  const got: string[] = [], url = await serve(await shop({ price: "0.002", text: "Count" }, async ({ method, body }) => (got.push(method), String(body.length)), "http://fake"));
  const paid = shopper(), bytes = (...b: number[]) => ({ method: "POST", body: new Uint8Array(b) });
  const cut = (o: RequestInit) => watched(() => assert.rejects(paid(url, o), /You have paid/), () => true);
  await cut(bytes(255, 254, 1));
  assert.equal(await (await paid(url, bytes(255, 253))).text(), "2");
  assert.equal(payments(), 2);
  assert.equal(await (await paid(url, bytes(255, 254, 1))).text(), "3");
  assert.equal(payments(), 2);
  await cut({ method: "PUT", body: "abc" });
  assert.equal(await (await paid(url, text("abc"))).text(), "3");
  assert.equal(await (await paid(url, { method: "PUT", body: "abc" })).text(), "3");
  assert.deepEqual([payments(), got], [4, ["POST", "POST", "POST", "PUT"]]);
});
