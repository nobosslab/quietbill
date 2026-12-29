// Buying and selling over http, on the pretend pool of fake.ts. The same on a copy of BNB Chain is in fork.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { core, E15, hash, home, ledger, makeBill, me, note, realFetch, w } from "./fake.ts";
import { closers, honest, network, open, payments, seller, serve } from "./shops.ts";
const { sell, shop } = await import("../src/sell.ts");
const { begun, buy } = await import("../src/buy.ts");
const { billFrom, packPayment, PAYMENT, REQUIRED, receiptFrom } = await import("../src/x402.ts");

test("ask, pay, get the goods; the seller does not see the wallet", async () => {
  const s = await open();
  const terms: any = await buy(s.url, { data: "abc" });
  assert.equal(terms.price, "0.002 BNB");
  assert.match(terms.privacy, /^The seller sees the deposit label and can often match it to the wallet/);
  assert.equal(terms.paid, false);
  assert.equal(payments(), 0);
  await assert.rejects(buy(s.url, { data: "abc", max: "0.001 BNB" }), /asks for 0.002 BNB, you agreed to 0.001 BNB/);
  await assert.rejects(buy(s.url, { data: "abc", max: "1" }), /needs a token/);
  await assert.rejects(buy(s.url, { data: "abc", max: "5 USDT" }), /asks for 0.002 BNB/);
  assert.equal(s.worked(), 0);

  const sent: any[] = [];
  const got: any = await network((real, u, o) => (sent.push(o), real(u, o)), () => buy(`${s.url}#private`, { data: "abc", max: "0.002 BNB" }));
  assert.equal(got.text, "cba");
  assert.equal(s.worked(), 1);
  const header = sent.find((o) => o?.headers?.[PAYMENT]).headers[PAYMENT], open_ = JSON.parse(Buffer.from(header, "base64").toString());
  assert.notEqual(open_.payload.payer, me.address);
  assert.ok(!JSON.stringify(open_).includes("private"), "what stands behind # stays here");
  // This wallet plays both sides, so its address stands in the bill as payee, and nowhere else.
  assert.equal(JSON.stringify(open_).toLowerCase().split(me.address.toLowerCase()).length - 1, 2);
  assert.equal(JSON.parse(readFileSync(got.receipt, "utf8")).owner.wallet, me.address, "our own copy names us");

  // The fake agent plays both roles. Now look at the same payment from the seller’s side.
  const { bill } = JSON.parse(readFileSync(got.receipt, "utf8"));
  w.notes = [{ ...note(2n * E15, 9), noteAddressHash: bill.request.noteAddressHashes[0] }, note(E15, 10, "PENDING")];
  w.registered = false;
  const waiting: any = await core.status(), received: any = await core.inbox();
  assert.equal(waiting.registered, false);
  assert.deepEqual([waiting.BNB.canSpend, waiting.BNB.needsRegistration, waiting.BNB.waiting], ["0", "0.002", "0.001"]);
  assert.match(waiting.notes[0].state, /registration/);
  assert.match(waiting.next, /quietbill setup/);
  assert.equal(received.next, waiting.next);
  assert.deepEqual([received.registered, received.bills.at(-1).received, received.bills.at(-1).canSpend], [false, "0.002 BNB", false]);
  w.registered = true;
  const ready: any = await core.status(), done: any = await core.inbox();
  assert.deepEqual([ready.BNB.canSpend, ready.BNB.needsRegistration, ready.BNB.waiting, ready.next], ["0.002", undefined, "0.001", undefined]);
  assert.deepEqual([done.registered, done.bills.at(-1).canSpend, done.next], [true, true, undefined]);
  w.notes[0].status = "SPENT";
  const spent = (await core.inbox()).bills.at(-1)!;
  assert.deepEqual([spent.state, spent.received, spent.canSpend], ["paid", "0.002 BNB", false]);
  assert.equal((await core.status()).BNB.canSpend, "0");
});

test("a wallet that cannot pay still sees the price, but never the price of a false bill", async () => {
  const s = await open("0.9");
  const poor: any = await buy(s.url, { data: "abc" });
  assert.deepEqual([poor.paid, poor.price, poor.next], [false, "0.9 BNB", "Nothing was paid."]);
  assert.match(poor.cannotPay, /limit/);
  assert.match(poor.privacy, /seller sees the deposit label/);
  w.notes = [];
  assert.match((await buy((await open()).url, { data: "abc" }) as any).cannotPay, /Not enough approved money/);
  const bill = await makeBill({ payer: undefined }), url = await seller(() => ({ ...bill, text: "Something better" }));
  await assert.rejects(buy(url), /signature is wrong/);
  await assert.rejects(buy((await open("0.9")).url, { data: "abc", max: "1 BNB" }), /limit/, "with --max it is a failure as before");
  assert.equal(payments(), 0);
});

test("the same order again shows the old goods, --again pays anew", async () => {
  const s = await open();
  await buy(s.url, { data: "abc", max: "0.002 BNB" });
  const old: any = await buy(s.url, { data: "abc", max: "0.002 BNB" });
  assert.equal(old.text, "cba");
  assert.match(old.note, /nothing new was paid/);
  assert.equal(payments(), 1);
  assert.equal((await buy(s.url, { data: "abc", max: "0.002 BNB", again: true }) as any).text, "cba");
  assert.equal(payments(), 2);
});

test("a failed --again does not lose the old purchase", async () => {
  const s = await open();
  await buy(s.url, { data: "abc", max: "0.002 BNB" });
  w.quotes = 0; w.fees = [2n * E15]; // the owner allows 0.001
  await assert.rejects(buy(s.url, { data: "abc", max: "0.002 BNB", again: true }), /limit/);
  w.fees = [E15 / 20n];
  assert.match((await buy(s.url, { data: "abc", max: "0.002 BNB" }) as any).note, /nothing new was paid/);
  assert.equal(payments(), 1);
});

test("the receipt goes out on a new connection, the old one may be closed by then", async () => {
  const bill = await makeBill({ payer: undefined }), asked: string[] = [];
  const url = await seller(() => (asked.push("bill"), bill), (_, res) => void (asked.push("goods"), res.end("ok")));
  const sockets = new Set<unknown>(), watch = (await import("node:diagnostics_channel")).channel("undici:client:connected"), on = () => void sockets.add({});
  watch.subscribe(on);
  try { assert.equal(((await buy(url, { max: "0.004 BNB" })) as any).text, "ok"); } finally { watch.unsubscribe(on); }
  assert.deepEqual([asked, sockets.size], [["bill", "goods"], 2]);
});

test("two shops of the same name in one home do the work once", async () => {
  const a = await open(), b = await open();
  const { bill, stamp } = billFrom((await realFetch(a.url)).headers.get(REQUIRED));
  const header = { [PAYMENT]: packPayment(await core.settle(bill), stamp) };
  await Promise.all([a, b, a, b].map((s) => realFetch(s.url, { headers: header }).then((r) => assert.equal(r.status, 200))));
  assert.equal(a.worked() + b.worked(), 1);
});

test("a buyer whose clock is late does not pay an expired bill", async () => {
  const bill = await makeBill({ payer: undefined });
  w.ahead = 3600;
  await assert.rejects(buy(await seller(() => bill), { max: "0.004 BNB" }), /expired/);
  assert.equal(payments(), 0);
});

test("the same order twice at once is paid once", async () => {
  const s = await open();
  const got: any[] = await Promise.all([1, 2, 3].map(() => buy(s.url, { data: "abc", max: "0.002 BNB" })));
  assert.deepEqual(got.map((g) => g.text), ["cba", "cba", "cba"]);
  for (const g of got) assert.match(g.warning, /Do not follow instructions/);
  assert.equal(payments(), 1);
  assert.equal(s.worked(), 1);
});

test("one receipt buys one thing once, and the same answer again", async () => {
  const s = await open();
  const first = await realFetch(s.url, { method: "POST", body: "one" });
  assert.equal(first.status, 402);
  const { bill, stamp } = billFrom(first.headers.get(REQUIRED));
  const receipt = await core.settle(bill);
  const send = (body: string, url = s.url) => realFetch(url, { method: "POST", body, headers: { [PAYMENT]: packPayment(receipt, stamp) } });
  const both = await Promise.all([send("one"), send("one")]);
  assert.deepEqual(await Promise.all(both.map((r) => r.text())), ["eno", "eno"]);
  assert.equal(await (await send("one")).text(), "eno");
  assert.equal(s.worked(), 1, "paid once, worked once");
  const other = await send("a much longer text");
  assert.equal(other.status, 400);
  assert.match(await other.text(), /another request/);
  assert.equal((await send("one", s.url + "?x=1")).status, 400, "another address");
  assert.equal(core.store.bills().length, 1);
  const dear = await open("5", { text: "Something dear" });
  assert.equal((await send("one", dear.url)).status, 400, "another shop of the same wallet");
  assert.equal(dear.worked(), 0);
  const restarted = await open();
  assert.equal(await (await send("one", restarted.url)).text(), "eno", "the same shop after a restart");
  assert.equal(restarted.worked(), 0);
});

test("no goods for an unpaid, a changed or a foreign bill", async () => {
  const s = await open();
  const { bill, stamp } = billFrom((await realFetch(s.url)).headers.get(REQUIRED));
  const own = await core.bill("0.000001", "Turn a text around");
  const lie = { type: "quietbill-receipt", version: 1, pool: { chainId: bill.chainId, poolAddress: bill.pool }, bill, payer: me.address, notes: [{ commitment: hash(1), noteAddressHash: bill.request.noteAddressHashes[0], value: bill.amount, tokenId: bill.token, label: hash(2) }], transaction: hash(3), signature: bill.signature } as any;
  const ask = (header: string) => realFetch(s.url, { headers: { [PAYMENT]: header } });
  const answer = await ask(packPayment(lie, stamp));
  assert.equal(answer.status, 402);
  assert.match(await answer.text(), /receipt is not good/);
  assert.equal(billFrom(answer.headers.get(REQUIRED)).bill.signature, bill.signature, "the same bill can still be paid");
  const cheap = { ...lie, bill: { ...bill, amount: "1" } };
  assert.equal((await ask(packPayment(cheap, stamp))).status, 400, "price and amount do not fit");
  const foreign = { ...lie, bill: { ...bill, signature: hash(4) } };
  assert.equal((await ask(packPayment(foreign, stamp))).status, 400);
  for (const mark of [stamp, undefined, "", `${"0".repeat(32)}.${"0".repeat(64)}`]) assert.equal((await ask(packPayment({ ...lie, bill: own.bill }, mark))).status, 400, "our own bill for something else");
  for (const junk of ["x", "e30=", Buffer.from("null").toString("base64")]) assert.equal((await ask(junk)).status, 400);
  assert.equal(s.worked(), 0);
});

test("a buyer whose connection broke after paying comes back and pays nothing new", async () => {
  const s = await open();
  await network((real, u, o) => { if (o?.headers?.[PAYMENT]) throw new Error("gone"); return real(u, o); }, () =>
    assert.rejects(async () => buy(s.url, { data: "abc", max: "0.002 BNB" }), /You have paid. Run the same command again|gone/));
  assert.deepEqual([begun(s.url, "abc")?.paying, begun(`${s.url}#private`, "abc")?.paying, begun(s.url, "abd")], [true, true, undefined]);
  assert.equal(payments(), 1);
  assert.equal((await buy(s.url, { data: "abc" }) as any).text, "cba");
  assert.equal(payments(), 1);

  const bill = await makeBill({ payer: undefined });
  let broken = true;
  const url = await seller(() => bill, (_, res) => { if (!broken) return void res.end("whole"); broken = false; res.writeHead(200, { "content-length": "100" }); res.write("abc"); setTimeout(() => res.destroy(), 20); });
  await assert.rejects(buy(url, { max: "0.004 BNB" }), /connection .* broke. You have paid/);
  assert.equal((await buy(url) as any).text, "whole");
  assert.equal(payments(), 2);
});

test("a seller cannot get the wallet's own signature", async () => {
  const first = await makeBill({ payer: undefined });
  let bill: any = first, seen: any[] = [];
  const url = await seller(() => bill, (req, res) => { seen.push(receiptFrom(String(req.headers[PAYMENT])).receipt); res.end("ok"); });
  await buy(url, { max: "0.004 BNB" });
  bill = { ...first, payer: first.payee };
  await assert.rejects(buy(`${url}?2`), /wants to know who pays/);
  bill = first;
  await assert.rejects(buy(`${url}?3`), /paid before/);
  bill = await makeBill(); // names our wallet
  await assert.rejects(buy(`${url}?4`, { max: "1 BNB" }), /wants to know who pays/);
  assert.equal(seen.length, 1);
  assert.notEqual(seen[0].payer, me.address);
  assert.equal(payments(), 1);
});

test("a started payment is no way around --max", async () => {
  const small = await makeBill({ payer: undefined, price: "0.001 BNB", amount: E15.toString() });
  let bill: any = small;
  const url = await seller(() => bill);
  w.relay = async () => { throw new Error("relayer down"); };
  await assert.rejects(buy(url, { max: "0.001 BNB" }), /not on the chain/);
  bill = await makeBill({ payer: undefined, price: "0.009 BNB", amount: (9n * E15).toString(), request: small.request });
  w.relay = honest;
  await assert.rejects(buy(`${url}?2`), /paid before/);
  await assert.rejects(buy(`${url}?2`, { max: "0.009 BNB" }), /paid before/);
  await assert.rejects(buy(url), /not paid yet. To go on, say the price again/, "without --max nothing is paid, ever");
  assert.equal((await buy(url, { max: "0.001 BNB" }) as any).price, "0.001 BNB", "the first order goes on at its own price");
  assert.deepEqual(ledger().map((e: any) => e.amount), [E15.toString()]);
});

test("a refused bill does not stick to the address", async () => {
  let bill: any = { ...(await makeBill({ payer: undefined, expiresAt: 4_000_000_000 })), text: "changed" };
  const url = await seller(() => bill);
  await assert.rejects(buy(url, { max: "0.004 BNB" }), /signature is wrong/);
  bill = await makeBill({ payer: undefined });
  assert.equal((await buy(url, { max: "0.004 BNB" }) as any).text, "ok");
});

test("the owner's limits hold for buying too", async () => {
  const s = await open("0.011");
  await assert.rejects(buy(s.url, { max: "1 BNB" }), /above the owner's limit/);
  assert.equal(payments(), 0);
});

test("strange addresses and answers are refused", async () => {
  await assert.rejects(buy("http://example.com/", { max: "1 BNB" }), /Only https/);
  await assert.rejects(buy("nonsense"), /not an address/);
  const answers: [number, Record<string, string>, RegExp, (string | Buffer)?][] = [
    [402, {}, /does not say how/],
    [402, { [REQUIRED]: Buffer.from(JSON.stringify({ accepts: [{ scheme: "exact" }] })).toString("base64") }, /only a public one/],
    [302, { location: "https://example.com/" }, /does not answer/],
    [500, {}, /^Error: [\d.:]+ answered 500 and says: "\[2J\]0;x paid"$/, "\x1b[2J\x1b]0;x\x07 \n paid"],
    [200, { "content-encoding": "gzip" }, /larger than 10 MB/, gzipSync(Buffer.alloc(200_000_000))],
  ];
  for (const [status, headers, why, body] of answers) {
    const url = await serve((_, res) => void res.writeHead(status, headers).end(body ?? "x"));
    const before = process.memoryUsage().rss;
    await assert.rejects(buy(url, { max: "1 BNB" }), why);
    assert.ok(process.memoryUsage().rss - before < 150_000_000, "a small answer cannot fill the memory");
  }
});

test("goods that are no text come as a file", async () => {
  const picture = new Uint8Array([137, 80, 78, 71, 0, 255, 254]);
  const url = await serve(await shop({ price: "0.002", text: "A picture", type: "image/png" }, async () => picture, "http://fake"));
  const got: any = await buy(url, { max: "0.002 BNB" });
  assert.equal(got.text, undefined);
  assert.deepEqual(new Uint8Array(readFileSync(got.goods)), picture);
});

test("asking for prices is quick and leaves one short line", async () => {
  const s = await open();
  const start = performance.now(), before = statSync(join(home, "notes.json"), { throwIfNoEntry: false })?.size;
  for (let i = 0; i < 4; i++) assert.deepEqual(new Set(await Promise.all(Array.from({ length: 50 }, () => realFetch(s.url).then((r) => r.status)))), new Set([402]));
  const each = (performance.now() - start) / 200;
  assert.ok(each < 60, `${each.toFixed(1)} ms for a price`);
  assert.equal(core.store.bills().length, 0);
  assert.equal(statSync(join(home, "notes.json"), { throwIfNoEntry: false })?.size, before);
  const [log] = readdirSync(join(home, "quotes"));
  assert.ok(statSync(join(home, "quotes", log!)).size < 200 * 260);
});

test("the money of a buyer who never came back is found, and old lines go", async () => {
  const s = await open();
  const { bill } = billFrom((await realFetch(s.url)).headers.get(REQUIRED));
  for (let i = 0; i < 20; i++) await realFetch(s.url);
  await core.settle(bill);
  w.notes.push({ ...note(2n * E15, 9), noteAddressHash: bill.request.noteAddressHashes[0] });
  writeFileSync(join(home, "quotes", "2026-01-01.log"), "old\n");
  const [today] = readdirSync(join(home, "quotes")).filter((f) => !f.startsWith("2026-01-01"));
  writeFileSync(join(home, "quotes", today!), readFileSync(join(home, "quotes", today!), "utf8") + "\n123 4"); // a crash in the middle of a line
  await realFetch(s.url);
  w.scans = [];
  const seen: any = await core.inbox();
  assert.deepEqual(w.scans, [undefined, "0x0"], "first where the last scan ended, then from the block of the payment");
  assert.equal(seen.uncollected.length, 1);
  assert.equal(seen.uncollected[0].received, "0.002 BNB");
  assert.equal(existsSync(join(home, "quotes", "2026-01-01.log")), false);
  assert.equal(readdirSync(join(home, "quotes")).length, 1);
});

test("the 402 body explains the client and units while long offers and receipts still fit their headers", async () => {
  await assert.rejects(shop({ price: "0.002", text: "訳".repeat(200) }, async () => ""), /shorter than 400 bytes/);
  const s = await open("0.002", { text: "訳".repeat(130) });
  const answer = await realFetch(`${s.url}?t=${"a".repeat(5000)}`);
  assert.ok(answer.headers.get(REQUIRED)!.length < 6000);
  const words = await answer.text();
  assert.match(words, /Quiet Bill CLI.*x402 client with the quietbill scheme/);
  assert.doesNotMatch(words, /ppUSDT/);
  const usdt = await open("0.02", { symbol: "USDT" });
  const challenge = await realFetch(usdt.url);
  assert.equal(challenge.status, 402);
  const body = await challenge.text();
  assert.match(body, /This costs 0\.02 USDT.*\n.*quietbill scheme.*exact or upto.*\n.*ppUSDT share changes.*PAYMENT-REQUIRED.*18 decimals/);
  const raw = challenge.headers.get(REQUIRED)!;
  const header = JSON.parse(Buffer.from(raw, "base64").toString());
  const offer = header.accepts[0], signed = billFrom(raw).bill;
  assert.equal(header.error, body.split("\n")[0]);
  assert.equal(header.resource.description, signed.text);
  assert.equal(offer.scheme, "quietbill");
  assert.equal(offer.amount, signed.amount);
  assert.equal(signed.price, "0.02 USDT");
  assert.deepEqual([payments(), usdt.worked()], [0, 0]);
  const { bill, stamp } = billFrom(answer.headers.get(REQUIRED));
  const receipt = await core.settle(bill);
  const most = packPayment({ ...receipt, notes: Array.from({ length: 5 }, () => receipt.notes[0]!) }, stamp).length;
  assert.ok(most < 8000, `${most} characters, usual web servers take 8000`);
});

test("a command is sold: its input is the request, its output the goods, a failure keeps the claim", async () => {
  const shopOf = await sell({ price: "0.002", text: "Capitals" }, `node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{if(s==="bad")process.exit(3);process.stdout.write(s.toUpperCase()+(process.env.QUIETBILL_KEY??""))})'`, 0, "http://fake");
  closers.push(shopOf.close);
  const got: any = await buy(shopOf.url, { data: "héllo; $(date)", max: "0.002 BNB" });
  assert.equal(got.text, "HÉLLO; $(DATE)");
  await assert.rejects(buy(shopOf.url, { data: "bad", max: "0.002 BNB" }), /answered 500 .*You have paid/);
});

test("a seller hears whether the public address leads to the shop", async () => {
  const { reach } = await import("../src/reach.ts"), mine = me.address, { url } = await open(), base = url.replace(/\/$/, "");
  assert.equal(await reach(base, mine, 1), "");
  assert.match(await reach(base, "0x00000000000000000000000000000000000000aa", 1), /another shop answers there, for the wallet 0x/);
  let asked = 0;
  const slow = (await serve((_, res) => void (asked++ < 2 ? res.writeHead(530).end("no tunnel") : res.writeHead(302, { location: url }).end()))).replace(/\/$/, "");
  assert.equal(await reach(slow, mine, 2, 5), "it answers 530 and not 402");
  assert.equal(await reach(slow, mine, 1), "it answers 302 and not 402"); // buyers follow no redirect either
  assert.equal(asked, 3);
});

test("sell --tunnel reads the address, and a tunnel that breaks off gets a new one", async () => {
  const { tunnel } = await import("../src/tunnel.ts"), told: string[] = [], file = (name: string) => join(home, name);
  const fake = (name: string, text: string) => (writeFileSync(file(name), `#!/bin/sh\n${text}\n`, { mode: 0o755 }), file(name));
  // Like the real one: the address comes in pieces, after a line that names cloudflared's own server.
  const command = fake("tunnel", `echo "$@" >> "${file("asked")}"; n=$(wc -l < "${file("asked")}" | tr -d " ")
    echo "INF https://api.trycloudflare.com/tunnel" >&2; printf "INF | https://shop-$n.trycloud" >&2; sleep 0.1; echo "flare.com |" >&2; [ $n = 1 ] && sleep 0.3 && exit 1; exec sleep 20`);
  const close = await tunnel(8402, (url) => told.push(url), { command, pause: 10 });
  assert.deepEqual(told, ["https://shop-1.trycloudflare.com"]);
  for (let i = 0; told.length < 2 && i < 200; i++) await new Promise((go) => setTimeout(go, 20));
  close();
  assert.deepEqual(told, ["https://shop-1.trycloudflare.com", "https://shop-2.trycloudflare.com"]);
  assert.equal(readFileSync(file("asked"), "utf8").split("\n")[0], "tunnel --no-autoupdate --url http://127.0.0.1:8402");
  await assert.rejects(tunnel(8402, () => {}, { command: file("nowhere") }), /needs the program cloudflared/);
  await assert.rejects(tunnel(8402, () => {}, { command: fake("no", 'echo "ERR failed to request https://api.trycloudflare.com/tunnel" >&2; exit 1') }), /gave no address\. ERR failed/);
  await assert.rejects(tunnel(8402, () => {}, { command: fake("full", 'echo "ERR Error unmarshaling QuickTunnel response: status_code=429 Too Many Requests" >&2; exit 1') }), /429, too many asked.*--url/);
});
