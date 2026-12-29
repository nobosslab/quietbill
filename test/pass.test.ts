// Passes: one payment, many requests. The buyer signs every use, the shop answers each number once, and neither can take more than was sold.
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { core, E15, home, ledger, makeBill, me, note, realFetch, w } from "./fake.ts";
import { closers, honest, network, open, payments, seller, serve } from "./shops.ts";
import { passWords, readBill, useSigned, useTypedData } from "../src/bill.ts";
import { check } from "../src/check.ts";
const { sell, shop } = await import("../src/sell.ts");
const { buy } = await import("../src/buy.ts");
const { quietbill } = await import("../src/x402-client.ts");
const { billFrom, packPayment, packResponse, PAYER, PAYMENT, receiptFrom, requestHash, REQUIRED, RESPONSE, responseIn, sha256 } = await import("../src/x402.ts");

const DAY = 86_400_000, MAX = "0.002 BNB";
const files = (dir: string, end = "") => (existsSync(join(home, dir)) ? readdirSync(join(home, dir)).filter((f) => f.endsWith(end)) : []);
const json = (...path: string[]) => JSON.parse(readFileSync(join(home, ...path), "utf8"));
/** Runs `during` so many days later. */
async function later<T>(days: number, during: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => real() + days * DAY;
  try { return await during(); } finally { Date.now = real; }
}
/** A buyer without our `buy`: has a paid pass and can sign and send whatever it wants. */
async function holder(url: string, uses = 5) {
  const key = privateKeyToAccount(generatePrivateKey());
  const { bill, stamp } = billFrom((await realFetch(url, { headers: { [PAYER]: key.address } })).headers.get(REQUIRED));
  assert.deepEqual([bill.uses, bill.payer], [uses, key.address]);
  const receipt = await core.settle(bill, { once: key });
  const sign = (number: number, body: string, by = key, path = new URL(url).pathname) => by.signTypedData(useTypedData(bill, number, requestHash("POST", path, sha256(body))));
  const send = (header: string, body: string, to = url) => realFetch(to, { method: "POST", body, headers: { [PAYMENT]: header } });
  return { key, bill, stamp, receipt, sign, send, use: async (number: any, body: string, { by = key, signed = body, to = url, change = {} }: any = {}) => send(packPayment({ ...receipt, bill: { ...bill, ...change } }, stamp, { number, signature: await sign(Number.isSafeInteger(number) && number > 0 ? number : 1, signed, by) }), body, to) };
}

test("50 requests need exactly one payment, the 51st is asked to pay anew", async () => {
  const s = await open("0.002", { uses: 50 });
  const terms: any = await later(-60_000 / DAY, () => buy(s.url, { data: "a0" }));
  assert.equal(terms.paid, false);
  assert.match(terms.text, /^50 requests until \d{4}-\d\d-\d\d \d\d:\d\d UTC: Turn a text around$/);
  assert.match(terms.pass, /^One payment for 50 requests to this address. The seller knows that these 50 requests come from one buyer/);
  assert.equal(files("passes", ".json").length, 0, "a question leaves nothing");
  const first: any = await buy(s.url, { data: "a0", max: MAX });
  // A fresh bill can be issued in the next minute. Check the expiry we actually bought.
  const bought = json("passes", files("passes", ".json")[0]!).bill;
  const ends = new Date(bought.usesUntil * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  assert.ok(!terms.text.includes(ends), "the preview was a minute earlier");
  assert.deepEqual([first.text, first.pass.split(",")[0]], ["0a", "Pass: 1 of 50 used. It ends " + ends + "."]);
  assert.equal(bought.usesUntil - bought.issuedAt, 30 * 86_400, "30 days");
  const until = (bought.usesUntil - Date.now() / 1000) / 86_400;
  assert.ok(until > 29.9 && until <= 30, "30 days from now");
  const second: any = await buy(s.url, { data: "a1" });
  assert.match(second.pass, /^Pass: 2 of 50 used, nothing new was paid\. It ends/, "without --max, because nothing is paid");
  assert.match(second.privacy, /these 50 requests come from one buyer. The public sees one payment instead of 50/);
  assert.deepEqual((await core.status() as any).passes.map((p: any) => [p.shop, p.used.split(".")[0]]), [[s.url, "Pass: 2 of 50 used"]]);
  assert.match((await buy(s.url, { data: "a1" }) as any).note, /Bought at .*, nothing new was paid/, "an old order takes no new number");
  const rest: any[] = await Promise.all(Array.from({ length: 48 }, (_, i) => buy(`${s.url}?q=${i % 3}`, { data: `b${i}`, max: MAX })));
  assert.deepEqual(rest.map((r) => r.text), Array.from({ length: 48 }, (_, i) => [...`b${i}`].reverse().join("")));
  assert.deepEqual([payments(), w.txs.size, s.worked()], [1, 1, 50], "one transaction, 50 pieces of work");
  assert.equal(files("passes", ".json").length, 0, "the key went with the last answer");
  assert.equal(ledger()[0].amount, (2n * E15).toString(), "the limits count it once");

  const more: any = await buy(s.url, { data: "one too many" });
  assert.deepEqual([more.paid, w.txs.size, s.worked()], [false, 1, 50]);
  assert.match((await buy(s.url, { data: "one too many", max: MAX }) as any).pass, /^Pass: 1 of 50 used\. /);
  assert.equal(w.txs.size, 2);
});

test("two first orders at once buy one pass, and --max bounds what it may cost", async () => {
  const s = await open("0.002", { uses: 3, days: 2 });
  await assert.rejects(buy(s.url, { data: "x", max: "0.001 BNB" }), /asks for 0.002 BNB, you agreed to 0.001 BNB at most. Nothing was paid/);
  assert.deepEqual([payments(), files("passes", ".json").length, files("orders", ".json").length], [0, 0, 0]);
  const got: any[] = await Promise.all(["ab", "cd", "ef"].map((data) => buy(s.url, { data, max: MAX })));
  assert.deepEqual([got.map((g) => g.text), payments()], [["ba", "dc", "fe"], 1]);
  assert.equal(got.filter((g) => !g.pass.includes("nothing new was paid")).length, 1);
  w.fees = [2n * E15];
  await assert.rejects(buy(s.url, { data: "gh", max: MAX }), /limit/);
  assert.equal(files("passes", ".json").length, 0, "a pass that was not paid is forgotten");
});

test("a copied receipt or use buys nothing else, and the same use gets the same answer", async () => {
  const s = await open("0.002", { uses: 5 }), h = await holder(s.url);
  const bare = await h.send(packPayment(h.receipt, h.stamp), "one");
  assert.deepEqual([bare.status, s.worked()], [400, 0], "the receipt alone");
  assert.match(await bare.text(), /needs a number and a signature by the key that paid/);
  assert.equal(await (await h.use(1, "one")).text(), "eno");
  assert.deepEqual([await (await h.use(1, "one")).text(), s.worked()], ["eno", 1], "again, and not counted twice");
  assert.equal((await h.use(1, "another", { signed: "one" })).status, 400, "with another body");
  assert.equal((await h.use(1, "one", { to: `${s.url}?x=1` })).status, 400, "at another address");
  const other = await h.use(1, "two"), said = responseIn(other.headers.get(RESPONSE));
  assert.deepEqual([other.status, said.errorReason], [409, "use_taken"], "the number signed for something else");
  assert.ok(await useSigned(h.bill, 1, said.use!.request, said.use!.signature), "and the shop shows what it was used for");
  assert.equal((await h.use(2, "two", { by: privateKeyToAccount(generatePrivateKey()) })).status, 400, "a stranger's signature");
  assert.equal((await h.use(2, "two", { change: { uses: 1000 } })).status, 400);
  for (const change of [{ payer: me.address }, { usesUntil: h.bill.usesUntil! + 86_400, text: h.bill.text.replace(/until .*? UTC/, passWords(5, h.bill.usesUntil! + 86_400).slice(11, -2)) }, { uses: 1000, text: h.bill.text.replace("5 requests", "1000 requests") }]) {
    const answer = await h.use(2, "two", { change });
    assert.deepEqual([answer.status, /Somebody changed this bill/.test(await answer.text())], [400, true], JSON.stringify(change));
  }
  for (const n of [0, -1, 1.5, "2", null, 1e300, NaN]) assert.equal((await h.use(n, "two")).status, 400, String(n));
  assert.equal(s.worked(), 1);
  for (const n of [6, 51, 2 ** 52]) {
    const over = await h.use(n, "two"), fresh = billFrom(over.headers.get(REQUIRED)).bill;
    assert.deepEqual([over.status, responseIn(over.headers.get(RESPONSE)).errorReason, fresh.uses, fresh.payer], [402, "pass_over", 5, h.key.address]);
    assert.notEqual(fresh.signature, h.bill.signature);
  }
  assert.deepEqual([s.worked(), readdirSync(join(home, "sold", files("sold", ".pass")[0]!)).sort()], [1, ["1.goods", "1.json", "1.lock", "pass.json"]], "a wrong use leaves nothing");
  assert.equal((await h.use(2, "two")).status, 200, "the numbers are still there");
  // Another shop of the same wallet in the same folder.
  const dear = await open("0.002", { uses: 5, text: "Something dear" }), away = await h.use(3, "three", { to: dear.url });
  assert.deepEqual([away.status, dear.worked()], [400, 0]);
  assert.match(await away.text(), /not from this shop/);
});

test("the shop counts right when everything comes at once, also with two processes", async () => {
  const slow = async ({ body }: any) => (await new Promise((r) => setTimeout(r, 30)), worked++, body.toString().toUpperCase());
  let worked = 0;
  const offer = { price: "0.002", text: "Capitals", uses: 5 }, [a, b] = [await serve(await shop(offer, slow, "http://fake")), await serve(await shop(offer, slow, "http://fake"))];
  const h = await holder(a!), status = async (all: Promise<Response>[]) => (await Promise.all(all)).map((r) => r.status).sort();
  // The first use of all, twenty times at once: the chain is asked, and the work is done, once.
  assert.deepEqual([await status(Array.from({ length: 20 }, (_, i) => h.use(1, "same", { to: i % 2 ? a : b }))), worked], [Array(20).fill(200), 1]);
  // One number for eight different requests: one of them gets it.
  assert.deepEqual([await status(Array.from({ length: 8 }, (_, i) => h.use(2, `body ${i}`, { to: i % 2 ? a : b }))), worked], [[200, ...Array(7).fill(409)], 2]);
  // All numbers there are and more, each at both.
  const all = await status([1, 2, 3, 4, 5, 6, 7].flatMap((n) => [a, b].map((to) => h.use(n, `more ${n}`, { to }))));
  assert.deepEqual([all, worked], [[...Array(6).fill(200), ...Array(4).fill(402), ...Array(4).fill(409)], 5], "five requests were sold, five were made");
});

test("a request whose command failed is not lost, and the shop says so", async () => {
  const s = await sell({ price: "0.002", text: "Capitals", uses: 3 }, `node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{if(s==="bad")process.exit(3);process.stdout.write(s.toUpperCase())})'`, 0, "http://fake");
  closers.push(s.close);
  await assert.rejects(buy(s.url, { data: "bad", max: MAX }), /answered 500 and says: "Something failed here. This request was not counted, number 1 of the pass is still free."\. Nothing new was paid, and this request was not counted\. Pass: 0 of 3 used/);
  for (const [i, data] of ["one", "two"].entries()) assert.match((await buy(s.url, { data }) as any).pass, new RegExp(`^Pass: ${i + 1} of 3 used, nothing new`));
  await assert.rejects(buy(s.url, { data: "bad" }), /Pass: 2 of 3 used/);
  assert.equal((await buy(s.url, { data: "three" }) as any).text, "THREE");
  assert.equal(payments(), 1);
});

test("a pass ends on its day: no answer more, nothing is kept, and a new one is bought only with --max", async () => {
  const s = await open("0.002", { uses: 5, days: 1 }), h = await holder(s.url);
  await h.use(1, "one");
  await buy(s.url, { data: "abc", max: MAX });
  assert.deepEqual([payments(), files("sold", ".pass").length], [2, 2]);
  await later(1.01, async () => {
    for (const [n, body] of [[1, "one"], [2, "two"]] as const) {
      const over = await h.use(n, body);
      assert.deepEqual([over.status, /This pass has ended/.test(await over.text())], [402, true]);
    }
    assert.equal((await core.status() as any).passes, undefined);
    assert.equal(files("passes", ".json").length, 0, "and its key is gone");
    assert.equal((await buy(s.url, { data: "def" }) as any).paid, false);
    assert.equal(payments(), 2);
  });
  await later(1.1, async () => {
    w.notes.push(note(20n * E15, 8));
    assert.match((await buy(s.url, { data: "def", max: MAX }) as any).pass, /^Pass: 1 of 5 used\. /);
    assert.deepEqual([payments(), files("sold", ".pass").length], [3, 1], "the old answers are deleted");
  });
});

test("a shop that sells 50 and gives 10: nothing new is paid, and it has to show what it says", async () => {
  const s = await open("0.002", { uses: 50 });
  let answered = 0, lie: () => object = () => ({});
  const url = await serve(async (req, res) => {
    const body: Buffer[] = [], { host: _, connection: __, "transfer-encoding": ___, ...headers } = req.headers as Record<string, string>;
    for await (const part of req) body.push(part as Buffer);
    if (req.headers[PAYMENT] && ++answered > 10) return void res.writeHead(402, { [RESPONSE]: packResponse({ success: false, transaction: "", network: "eip155:56", ...lie() }) }).end("This pass is used up, buy another one");
    const a = await realFetch(s.url, { method: "POST", headers, body: Buffer.concat(body) });
    res.writeHead(a.status, Object.fromEntries([REQUIRED, RESPONSE].flatMap((h) => (a.headers.has(h) ? [[h, a.headers.get(h)!]] : [])))).end(await a.text());
  });
  for (let i = 1; i <= 10; i++) await buy(url, { data: `${i}`, max: MAX });
  const refused = /used up, buy another one"\. But the pass is paid and by our count this is number 11 of 50. Nothing new was paid.* it must show our signature: (.*?) holds that bill and proves the payment/;
  const file = await buy(url, { data: "11", max: MAX }).then(() => assert.fail(), (e: Error) => refused.exec(e.message)?.[1]);
  const proof = JSON.parse(readFileSync(file!, "utf8")), result = await check(proof, { rpc: "http://fake" });
  assert.deepEqual([result.ok, result.payer, proof.bill.uses], [true, "wallet", 50], "the shop's own signature under 50, and the payment");
  // Words without our signature under this number are no proof, nor is a signature for this very request.
  const old = json("orders", files("orders", ".json").map((f) => [f, statSync(join(home, "orders", f)).mtimeMs] as const).sort((a, b) => b[1] - a[1])[0]![0]);
  const { use } = receiptFrom(old.use.payment);
  for (lie of [() => ({ errorReason: "use_taken" }), () => ({ errorReason: "use_taken", use: { request: `0x${"1".repeat(64)}`, signature: use!.signature } }), () => ({ errorReason: "use_taken", use: { request: old.use.request, signature: use!.signature } }), () => ({ errorReason: "pass_over" })] as (() => object)[])
    await assert.rejects(buy(url, { data: "11", max: MAX }), refused);
  await assert.rejects(buy(url, { data: "12", max: MAX }), /number 12 of 50/);
  assert.equal(payments(), 1, "no second pass while one is open");
});

test("the number in the text and the number that counts cannot differ, and a pass always names its payer", async () => {
  const until = Math.floor(Date.now() / 1000) + 9 * 86_400, text = `${passWords(10, until)}Translate`;
  assert.equal(readBill(await makeBill({ text, uses: 10, usesUntil: until })).uses, 10);
  const no = async (change: object, why: RegExp) => { const url = await seller(await makeBill({ text, uses: 10, usesUntil: until, ...change }).then((b) => () => b)); await assert.rejects(buy(url, { max: "0.004 BNB" }), why); };
  await no({ text: `${passWords(50, until)}Translate` }, /the text of this pass must begin with "10 requests until/);
  await no({ text: "50 requests: Translate" }, /must begin with/);
  await no({ payer: undefined }, /a pass must name its payer/);
  await no({ usesUntil: undefined }, /usesUntil/);
  await no({ uses: undefined }, /uses must be 2/);
  await no({ uses: 1 }, /uses must be 2/);
  await no({ uses: 1e9 }, /uses must be 2/);
  await no({ usesUntil: 1_800_000_000, text: `${passWords(10, 1_800_000_000)}Translate`, expiresAt: 1_800_000_001 }, /ends before its bill/);
  await no({}, /wants to know who pays/); // it names our wallet
  // The count stands in what the shop signs: neither more nor fewer, nor none at all.
  const { billSigned } = await import("../src/bill.ts"), bill = await makeBill({ text, uses: 10, usesUntil: until }), { uses: _, usesUntil: __, ...plain } = bill;
  assert.deepEqual([await billSigned(bill), await billSigned({ ...bill, uses: 11 }), await billSigned({ ...bill, usesUntil: until + 1 }), await billSigned(plain as any)], [true, false, false, false]);
  await assert.rejects(shop({ price: "1", text: "x", uses: 1 }, async () => ""), /--uses must be 2 to 10000/);
  await assert.rejects(shop({ price: "1", text: "x", uses: 5, days: 400 }, async () => ""), /--days must be 1 to 365/);
  await assert.rejects(shop({ price: "1", text: "x".repeat(380), uses: 5 }, async () => ""), /shorter than 340 bytes/);
});

test("a shop that shows one bill to two buyers sells it once", async () => {
  const s = await open("0.002", { uses: 5 }), h = await holder(s.url);
  await h.use(1, "one");
  const url = await serve((_, res) => void res.writeHead(402, { [REQUIRED]: Buffer.from(JSON.stringify({ accepts: [{ scheme: "quietbill", network: "eip155:56", amount: h.bill.amount, asset: h.bill.token, payTo: h.bill.payee, extra: { bill: h.bill, stamp: h.stamp } }] })).toString("base64") }).end());
  await assert.rejects(buy(url, { max: MAX }), /wants to know who pays. Nothing was paid/);
  assert.equal(payments(), 1);
});

test("a folder that is older than the pass goes on behind the numbers that are gone", async () => {
  const s = await open("0.002", { uses: 5 });
  await buy(s.url, { data: "one", max: MAX });
  const [file] = files("passes", ".json"), backup = json("passes", file!);
  for (const data of ["two", "three"]) await buy(s.url, { data });
  core.store.write(`passes/${file}`, backup);
  assert.match((await buy(s.url, { data: "four" }) as any).pass, /^Pass: 4 of 5 used, nothing new/);
  core.store.write(`passes/${file}`, backup);
  await buy(s.url, { data: "five" });
  core.store.write(`passes/${file}`, backup);
  await assert.rejects(buy(s.url, { data: "six", max: MAX }), /All 5 requests of this pass were used, .* has shown our signatures. Nothing new was paid/);
  assert.deepEqual([payments(), s.worked(), files("passes", ".json").length], [1, 5, 0]);
});

test("whatever breaks in between, the same number and the same payment go on", async () => {
  const s = await open("0.002", { uses: 5 }), sent: string[] = [];
  const cut = (when: () => boolean, during: () => Promise<unknown>) => network((real, u, o) => { const p = o?.headers?.[PAYMENT]; if (p) sent.push(p); return p && when() ? Promise.reject(new Error("gone")) : real(u, o); }, during);
  // The payment was made, the first answer got lost. Another order comes first and finds the pass.
  await cut(() => true, () => assert.rejects(buy(s.url, { data: "one", max: MAX }), /You have paid/));
  assert.match((await buy(s.url, { data: "two" }) as any).pass, /^Pass: 2 of 5 used, nothing new/);
  await cut(() => false, () => buy(s.url, { data: "one" }));
  assert.equal(sent[0], sent.at(-1), "the very same header");
  // The answer broke off after the work was done.
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: any, o: any) => { const a = await real(u, o); if (o?.headers?.[PAYMENT]) { await a.arrayBuffer(); throw new Error("gone"); } return a; }) as typeof fetch;
  try { await assert.rejects(buy(s.url, { data: "three" }), /You have paid/); } finally { globalThis.fetch = real; }
  assert.match((await buy(s.url, { data: "three" }) as any).pass, /^Pass: 3 of 5 used/);
  assert.deepEqual([payments(), s.worked()], [1, 3]);
});

test("a payment for a pass that broke off is finished by the next order, for whoever agrees to the price", async () => {
  const s = await open("0.002", { uses: 5 });
  w.relay = async () => { throw new Error("relayer down"); };
  await assert.rejects(buy(s.url, { data: "one", max: MAX }), /not on the chain/);
  assert.equal(files("passes", ".json").length, 1);
  w.relay = honest;
  await assert.rejects(buy(s.url, { data: "two" }), /not paid yet. To go on, say the price again/);
  await assert.rejects(buy(s.url, { data: "two", max: "0.001 BNB" }), /say the price again/);
  assert.match((await buy(s.url, { data: "two", max: MAX }) as any).pass, /^Pass: 1 of 5 used\. /);
  assert.equal((await buy(s.url, { data: "one" }) as any).text, "eno");
  assert.deepEqual([payments(), w.txs.size], [1, 1]);
});

test("a shop opened anew keeps its word, with other passes or none", async () => {
  const s = await open("0.002", { uses: 5 }), h = await holder(s.url);
  assert.equal((await h.use(1, "one")).status, 200);
  for (const other of [await open("0.002"), await open("0.003", { uses: 2 })]) assert.deepEqual([await (await h.use(1, "one", { to: other.url })).text(), other.worked(), (await h.use(1, "two", { to: other.url })).status], ["eno", 0, 409]);
  assert.equal((await h.use(4, "four", { to: (await open("0.002")).url })).status, 200);
});

test("a web server in front may change the path, and a buyer of the version before is told what is missing", async () => {
  const s = await open("0.002", { uses: 5 }), front = await serve(async (req, res) => {
    const body: Buffer[] = [], { host: _, connection: __, "transfer-encoding": ___, ...headers } = req.headers as Record<string, string>;
    for await (const part of req) body.push(part as Buffer);
    const a = await realFetch(s.url + req.url!.slice("/shops/turn".length), { method: req.method!, headers, ...(req.method === "POST" ? { body: Buffer.concat(body) } : {}) });
    res.writeHead(a.status, Object.fromEntries([REQUIRED, RESPONSE].flatMap((h) => (a.headers.has(h) ? [[h, a.headers.get(h)!]] : [])))).end(await a.text());
  }, "/shops/turn");
  await buy(front, { data: "one", max: MAX });
  assert.match((await buy(`${front}?a=1`, { data: "two" }) as any).pass, /^Pass: 2 of 5 used, nothing new/);
  assert.match((await buy(front) as any).pass, /^Pass: 3 of 5 used/, "also a request without a text");
  const old = await realFetch(s.url);
  assert.deepEqual([old.status, old.headers.get(REQUIRED)], [400, null]);
  assert.match(await old.text(), /One payment of 0.002 BNB buys 5 requests: .* needs the address of a key made for it, in the header quietbill-payer/);
});

test("the official x402 client buys a pass and uses it, together with our command", async () => {
  const s = await open("0.002", { uses: 4 }), quiet = quietbill({ max: MAX });
  const paid = wrapFetchWithPayment(quiet.fetch, new x402Client().register("eip155:56", quiet).setSpendControls({ allowedAssets: quiet.assets }));
  assert.equal(await (await paid(s.url, { method: "POST", body: "one" })).text(), "eno");
  assert.match((await buy(s.url, { data: "two" }) as any).pass, /^Pass: 2 of 4 used, nothing new/);
  assert.equal(await (await paid(s.url, { method: "POST", body: "one" })).text(), "eno", "asked again it wants it anew, as always");
  const bytes = new Uint8Array([255, 254]);
  assert.equal((await paid(s.url, { method: "PUT", body: bytes })).status, 200);
  assert.deepEqual([payments(), s.worked()], [1, 4]);
  assert.equal(await (await paid(s.url, { method: "POST", body: "five" })).text(), "evif");
  assert.deepEqual([payments(), s.worked()], [2, 5]);
  await network((real, u, o) => (new Request(u, o).headers.get(PAYMENT) ? Promise.reject(new TypeError("fetch failed", { cause: new Error("gone") })) : real(u, o)), () => assert.rejects(paid(s.url, { method: "POST", body: "six" }), /You have paid/));
  assert.equal((await buy(s.url, { data: "six" }) as any).text, "xis");
  assert.equal(payments(), 2);
});

test("long texts and passes still fit into a header", async () => {
  const s = await open("0.002", { uses: 10_000, text: "訳".repeat(110) }), h = await holder(s.url, 10_000);
  const most = packPayment({ ...h.receipt, notes: Array.from({ length: 5 }, () => h.receipt.notes[0]!) }, h.stamp, { number: 10_000, signature: await h.sign(1, "") }).length;
  assert.ok(most < 8000, `${most} characters, usual web servers take 8000`);
});
