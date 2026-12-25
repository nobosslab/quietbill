// Who paid: the bill names the key of one purchase, only that key can sign its receipt, and only our own copy says whose key it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { core, E15, home, makeBill, me, note, payee, realFetch, w } from "./fake.ts";
import { network, open, payments, seller, serve } from "./shops.ts";
import { billSigned, ownerTypedData, readReceipt, receiptSigned, receiptTypedData } from "../src/bill.ts";
import { check } from "../src/check.ts";
const { buy } = await import("../src/buy.ts");
const { billFrom, packPayment, PAYER, PAYMENT, receiptFrom, REQUIRED } = await import("../src/x402.ts");

const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const checked = async (r: unknown) => { const { ok, payer, lines } = await check(r, { rpc: "http://fake" }); return { ok, payer, wrong: lines.filter((l) => l.state !== "pass").map((l) => l.id), lines }; };
const stranger = privateKeyToAccount(generatePrivateKey());
const orders = () => readdirSync(join(home, "orders")).filter((f) => f.endsWith(".json")).map((f) => join(home, "orders", f));

test("the key is made before the first request, stands in the bill, signs the receipt, and is gone with the goods", async () => {
  const s = await open(), sent: any[] = [];
  let cut = true;
  const during = () => network((real, u, o) => { if (String(u).startsWith("http://127")) sent.push(o.headers); if (o?.headers?.[PAYMENT] && cut) return Promise.reject(new Error("gone")); return real(u, o); }, () => buy(s.url, { data: "abc", max: "0.002 BNB" }));
  await assert.rejects(during(), /You have paid/);
  const [file] = orders(), order = json(file!), once = privateKeyToAccount(order.key).address;
  assert.deepEqual([sent[0][PAYER], order.bill.payer, statSync(file!).mode & 0o777], [once, once, 0o600]);
  cut = false;
  const got: any = await during();
  assert.deepEqual([got.text, payments()], ["cba", 1]);
  assert.equal(sent.at(-1)[PAYER], undefined, "a paid bill needs no name any more");
  const theirs = receiptFrom(sent.at(-1)[PAYMENT]), ours = json(got.receipt);
  assert.deepEqual([theirs.receipt.payer, ours.payer, ours.owner.wallet], [once, once, me.address]);
  assert.doesNotMatch(Buffer.from(sent.at(-1)[PAYMENT], "base64").toString(), /owner|wallet/i, "the shop never sees whose key it is");
  assert.doesNotMatch(readFileSync(file!, "utf8"), new RegExp(order.key.slice(2)), "nobody can sign with it any more");
  const mine = await checked(ours), shops = await checked(theirs.receipt);
  assert.deepEqual([mine.ok, mine.payer, shops.ok, shops.payer], [true, "wallet", true, "named"]);
  // Asking for the price alone writes no key down.
  await buy(s.url, { data: "other" });
  assert.equal(orders().length, 1);
});

test("nobody else can sign a receipt as his own, swap the wallet, or name one that does not agree", async () => {
  const s = await open();
  const ours = json((await buy(s.url, { data: "abc", max: "0.002 BNB" }) as any).receipt), { signature: _, owner, ...said } = ours;
  const by = async (who: typeof stranger, change: object = {}) => { const statement = { ...said, payer: who.address, ...change }; return { ...statement, signature: await who.signTypedData(receiptTypedData(statement)) }; };
  const claims = async (r: any, wallet: typeof stranger, key: typeof stranger) => ({ ...r, owner: { wallet: wallet.address, signature: await wallet.signTypedData(ownerTypedData(r, wallet.address)), payerSignature: await key.signTypedData(ownerTypedData(r, wallet.address)) } });
  // What the judge did with our published receipt: his address, his signature.
  assert.deepEqual((await checked(await by(stranger))).wrong, ["payer"]);
  assert.deepEqual((await checked(await claims(await by(stranger), stranger, stranger))).wrong, ["payer", "owner"]);
  assert.deepEqual((await checked({ ...await by(stranger), owner })).wrong, ["payer", "owner"]);
  // Another wallet beside the true signature of the key.
  assert.deepEqual((await checked(await claims(ours, stranger, stranger))).wrong, ["owner"]);
  assert.deepEqual((await checked({ ...ours, owner: { ...owner, wallet: stranger.address } })).wrong, ["owner"]);
  // The key names a wallet that has not agreed. Both keys are ours here.
  const second = privateKeyToAccount(generatePrivateKey()), bill = await makeBill({ payer: second.address });
  await core.settle(bill, { once: second });
  const good = json(core.receiptFile(bill));
  assert.equal((await checked(good)).ok, true);
  assert.deepEqual((await checked({ ...good, owner: { wallet: stranger.address, signature: await second.signTypedData(ownerTypedData(good, stranger.address)), payerSignature: await second.signTypedData(ownerTypedData(good, stranger.address)) } })).wrong, ["owner"]);
  assert.deepEqual((await checked({ ...good, owner })).wrong, ["owner"], "the part of another receipt");
  // Without that part the rest is true, and says no more than it proves.
  const { owner: cut, ...rest } = ours, left = await checked(rest);
  assert.ok(cut);
  assert.deepEqual([left.ok, left.payer], [true, "named"]);
  assert.match(left.lines.find((l) => l.id === "payer")!.provesNot, /Whose address it is. .* only the buyer's own copy says which wallet/);
  // To a bill for anybody such a part adds nothing, so it is not taken.
  const loose = await makeBill({ payer: undefined });
  await core.settle(loose);
  const theirs = json(core.receiptFile(loose));
  assert.deepEqual([(await checked(theirs)).payer, (await checked(await claims(theirs, me, me))).wrong], ["open", ["owner"]]);
  for (const junk of [null, {}, { wallet: me.address }, { ...owner, more: 1 }]) assert.deepEqual((await checked({ ...ours, owner: junk })).wrong, ["file"]);
});

test("a bill for anybody else is refused: another buyer's, or one for our wallet", async () => {
  let bill: any = await makeBill({ payer: stranger.address });
  const url = await seller(() => bill);
  await assert.rejects(buy(url, { max: "0.004 BNB" }), /wants to know who pays. Nothing was paid/);
  bill = await makeBill(); // for our wallet
  await assert.rejects(buy(url, { max: "0.004 BNB" }), /wants to know who pays/);
  await assert.rejects(core.pay(await makeBill({ payer: stranger.address }), true), /This bill is for .*, not for this wallet/);
  assert.equal(payments(), 0);
});

test("buyers and shops of the version before still get along with the new ones", async () => {
  // A shop that does not know the header writes a bill for anybody.
  const s = await open(), older = await serve(async (req, res) => {
    const { [PAYER]: _, host: __, connection: ___, "transfer-encoding": ____, ...headers } = req.headers as Record<string, string>, body: Buffer[] = [];
    for await (const part of req) body.push(part as Buffer);
    const a = await realFetch(s.url, { method: req.method!, headers, ...(req.method === "POST" ? { body: Buffer.concat(body) } : {}) });
    res.writeHead(a.status, a.headers.has(REQUIRED) ? { [REQUIRED]: a.headers.get(REQUIRED)! } : {}).end(await a.text());
  });
  const got: any = await buy(older, { data: "abc", max: "0.002 BNB" }), ours = json(got.receipt);
  assert.deepEqual([got.text, ours.bill.payer, ours.payer, ours.owner], ["cba", undefined, me.address, undefined]);
  const open_ = await checked(ours);
  assert.deepEqual([open_.ok, open_.payer], [true, "open"]);
  assert.match(open_.lines.find((l) => l.id === "payer")!.provesNot, /The bill names no payer, so anybody who has this file could sign the same claim/);
  // A buyer that sends no header gets such a bill, and signs with whatever key it likes.
  const { bill, stamp } = billFrom((await realFetch(s.url)).headers.get(REQUIRED));
  assert.equal(bill.payer, undefined);
  assert.equal((await realFetch(s.url, { headers: { [PAYMENT]: packPayment(await core.settle(bill), stamp) } })).status, 200);
  for (const junk of ["me", "0x12", `0x${"0".repeat(40)}`]) assert.equal((await realFetch(s.url, { headers: { [PAYER]: junk } })).status, 400);
});

test("an order that the version before has begun is finished with the same payment", async () => {
  const s = await open();
  await network((real, u, o) => { if (o?.headers?.[PAYER]) delete o.headers[PAYER]; if (o?.headers?.[PAYMENT]) return Promise.reject(new Error("gone")); return real(u, o); }, () => assert.rejects(buy(s.url, { data: "abc", max: "0.002 BNB" }), /You have paid/));
  const [file] = orders(), { key, ...order } = json(file!);
  assert.ok(key);
  core.store.write(file!.slice(home.length + 1), order); // it kept no key
  assert.equal((await buy(s.url, { data: "abc" }) as any).text, "cba");
  assert.equal(payments(), 1);
});

test("the published receipt of December 23 is still read, and both signatures hold", async () => {
  const r = readReceipt(json(join(import.meta.dirname, "../web/receipt.json")));
  assert.deepEqual([await billSigned(r.bill), await receiptSigned(r), r.owner], [true, true, undefined]);
});

test("a shop cannot sell one bill to two buyers", async () => {
  const bill = await makeBill({ payer: undefined }, payee), url = await seller(() => bill);
  await buy(url, { max: "0.004 BNB" });
  // Another buyer: a folder without our records. The chain knows the payment.
  core.store.write("payments.json", []);
  w.notes.push(note(20n * E15, 7));
  await assert.rejects(buy(`${url}?2`, { max: "0.004 BNB" }), /chain already has a payment/);
});
