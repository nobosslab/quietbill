// The two leaks at the deposit: which one pays whom, and how soon after it. On the pretend pool of fake.ts.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { core, deposit, E15, hash, home, land, ledger, makeBill, me, note, outputsOf, reset, TOKENS, w } from "./fake.ts";
import { coverOf, seenBy, timeInWords } from "../src/cover.ts";
import type { Listed } from "../src/cover.ts";
import { pickFor } from "../src/limits.ts";
import type { Entry, Seen } from "../src/limits.ts";
const { buy } = await import("../src/buy.ts");
const { packRequired, PAYMENT, REQUIRED } = await import("../src/x402.ts");
const { serve } = await import("../src/mcp.ts");

let n = 1;
const honest = async (p: any) => { const tx = hash(++n + 9000); land(tx, outputsOf(p), p.recipient.hint); return { spentNullifiersConfirmed: true, txReceipt: { txHash: tx } }; };
const closers: (() => void)[] = [], START = core.store.limits();
const rules = (change: object) => core.store.write("limits.json", { ...START, BNB: { bill: "1", day: "10", fee: "0.001" }, ...change });
beforeEach(() => { reset(); w.relay = honest; rules({}); rmSync(join(home, "orders"), { recursive: true, force: true }); });
after(() => { closers.forEach((c) => c()); rmSync(home, { recursive: true, force: true }); });

const sellers = Array.from({ length: 6 }, () => privateKeyToAccount(generatePrivateKey())), someone = (i: number) => toHex(0xabc000 + i, { size: 20 });
const billOf = (i: number, o: object = {}) => makeBill({ payer: undefined, ...o }, sellers[i]);
const pay = async (i: number, options = {}, o = {}): Promise<any> => core.pay(await billOf(i, o), true, options);
const labels = () => ledger().at(-1).outputs.map((x: any) => Number(x.label));
const dear = { price: "0.03 BNB", amount: (30n * E15).toString() };

test("which deposit pays: one this seller knows, an unused one, several, one that others know", () => {
  const c = (value: bigint, label: number) => ({ commitment: toHex(value * 1000n + BigInt(label)), value: toHex(value), label: toHex(label) });
  const world: Record<number, Seen> = { 1: { here: true, others: 0 }, 2: { here: false, others: 0 }, 3: { here: false, others: 2 }, 4: { here: true, others: 3 }, 5: { here: false, others: 1 }, 6: { here: false, others: 0 } };
  const pick = (all: ReturnType<typeof c>[], amount: bigint, strict = false) => pickFor(all, amount, 0n, (l) => world[Number(l)]!, strict).map((x) => Number(x.label));
  const all = [c(9n, 1), c(20n, 2), c(6n, 3), c(8n, 4), c(7n, 5), c(30n, 6)];
  assert.deepEqual(pick(all, 5n), [1], "not the smallest, that is what others know");
  assert.deepEqual(pick(all.slice(1), 5n), [4], "this seller knows it already, so nothing new is told");
  assert.deepEqual(pick(all, 10n), [2], "unused, and the smaller of two");
  assert.deepEqual(pick([c(4n, 1), c(3n, 1), c(20n, 2)], 6n), [1, 1], "two notes of one deposit are no secret");
  assert.deepEqual(pick([c(4n, 1), c(5n, 2), c(20n, 3)], 8n), [2, 1], "joining two shows less than one that other sellers know");
  assert.deepEqual(pick([c(4n, 1), c(20n, 3), c(20n, 5)], 8n), [5], "the one that the fewest know");
  assert.deepEqual(pick([c(20n, 3), c(20n, 5)], 30n).sort(), [3, 5]);
  const many = Array.from({ length: 30 }, (_, i) => c(100n + BigInt(i), 2));
  assert.deepEqual(pick([...many, c(6n, 1)], 5n), [1], "a small rest is found among thirty large notes");
  for (const [notes, amount] of [[[c(20n, 3), c(20n, 4)], 8n], [[c(4n, 1), c(20n, 5)], 8n]] as const) assert.throws(() => pick([...notes], amount, true), /limits.json allows one seller per deposit/);
  assert.throws(() => pick([c(4n, 1)], 8n, true), /Not enough approved money in the pool/);
  assert.throws(() => pick([], 8n), /Not enough approved money in the pool/);
});

test("how many others came after: addresses, since our last deposit, without those who left", () => {
  const BNB = TOKENS.BNB.id, mine = { address: me.address, notes: [{ commitment: toHex(77), label: toHex(1), status: "ACTIVE" }] };
  let c = 100n;
  const d = (by: string, block: number, o: Partial<Listed> = {}): Listed => ({ commitment: c++, by: by as `0x${string}`, token: BNB, block, index: 0, left: false, ...o });
  const count = (...list: Listed[]) => coverOf(list, mine, BNB);
  const [a, b] = [someone(1), someone(2)];
  assert.deepEqual(count(d(a, 1), d(me.address, 5), d(a, 6), d(b, 7)), { others: 2 });
  assert.deepEqual(count(d(b, 7), d(me.address, 5), d(a, 5, { index: 1 }), d(a, 5)), { others: 2 }, "the list may be in any order, and one address counts once");
  assert.deepEqual(count(d(me.address, 5), d(a, 6), d(b, 7), d(me.address.toLowerCase(), 8)), { others: 0 }, "an old deposit is no cover when a new one has just gone in");
  assert.deepEqual(count(d(me.address, 5), d(a, 6), d(b, 7, { commitment: 77n })), { others: 0 }, "a deposit through another contract is ours too");
  assert.deepEqual(count(d(me.address, 5), d(a, 6, { left: true }), d(b, 7, { token: TOKENS.USDT.id })), { others: 0 }, "taken back, or another token");
  assert.deepEqual(count(d(me.address, 5), d(a, 6), d(me.address, 8, { left: true })), { others: 1 });
  assert.deepEqual(count(d(a, 6)), { why: "none" });
  assert.deepEqual(coverOf(undefined, mine, BNB), { why: "unknown" });
  assert.match(timeInWords({ others: 0 }, "BNB"), /^Since your last deposit nobody else has put in BNB: .* can guess/);
  assert.match(timeInWords({ others: 1 }, "BNB"), /only 1 other has put in BNB: .* still guess/);
  assert.equal(timeInWords({ others: 12 }, "USDT"), "Since your last deposit 12 others have put in USDT.");
});

test("who has seen a deposit: one seller with many wallets is one, and old lines without the new fields count", () => {
  const [a, b, c, d] = sellers.map((s) => s.address) as [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`];
  const line = (to: string, label: number, o: object = {}) => ({ kind: "bill", to, outputs: [{ label: toHex(label, { size: 32 }) }], inputs: [], ...o }) as unknown as Entry;
  const notes = [1, 2, 3].map((l) => ({ commitment: toHex(1000 + l), label: toHex(l), status: "ACTIVE" })), mine = { address: me.address, notes };
  const list = notes.map((x) => ({ commitment: BigInt(x.commitment), by: me.address, token: "", block: 1, index: 0, left: false }));
  const X = "https://x.example", old = [line(a, 1), line(b, 1), { kind: "withdraw", to: c, id: "w" } as unknown as Entry];
  assert.deepEqual(seenBy(old, list, mine)(toHex(1)), { here: false, sellers: 2, others: 2 });
  assert.deepEqual(seenBy(old, list, mine, { to: a.toLowerCase() as `0x${string}` })(toHex(1)), { here: true, sellers: 1, others: 1 });
  assert.deepEqual(seenBy(old, list, mine, { to: c })(toHex(2)), { here: false, sellers: 0, others: 0 }, "a withdrawal shows nobody a label");
  const shops = [line(a, 1, { shop: X }), line(b, 1, { shop: X }), line(b, 2), line(c, 2)];
  assert.deepEqual(seenBy(shops, list, mine, { to: d, shop: X })(toHex(1)), { here: true, moved: true, sellers: 0, others: 0 }, "a new wallet, the same shop");
  assert.deepEqual(seenBy(shops, list, mine, { to: d, shop: X })(toHex(2)), { here: true, moved: true, sellers: 1, others: 1 }, "this shop was paid from a file before");
  assert.equal(seenBy([], list.slice(1), mine)(toHex(1)).also, "customer", "not a deposit of ours");
  assert.equal(seenBy([], undefined, mine)(toHex(1)).also, undefined, "without the list nobody can say");
  const spent = { address: me.address, notes: [{ ...notes[0]!, status: "SPENT" }] };
  assert.deepEqual(seenBy([], list, spent)(toHex(1)), { here: false, sellers: 0, others: 1, also: "gap" });
  assert.equal(seenBy([line(a, 1, { inputs: [notes[0]!.commitment] })], list, spent)(toHex(1)).also, undefined);
});

test("three deposits keep three sellers apart, the fourth one only after a yes", async () => {
  w.notes = [note(16n * E15, 1), note(20n * E15, 2), note(20n * E15, 3)];
  const first = await pay(0);
  assert.match(first.privacy, /nobody else has put in BNB: .* No seller has seen the deposit it comes from/);
  assert.deepEqual(labels(), [1]);
  await pay(1);
  assert.deepEqual(labels(), [2], "not the smallest one, that is the first seller's");
  await pay(2);
  assert.deepEqual(labels(), [3]);
  assert.match((await pay(1)).privacy, /Only this seller has seen/);
  assert.deepEqual(labels(), [2], "a customer who comes back comes from the same deposit");

  const bill = await billOf(3), shown: any = await core.pay(bill, false);
  assert.match(shown.privacy, /1 other seller has seen the deposit it comes from. Sellers who compare labels can link payments from the same deposit/);
  assert.match(shown.needsLink, /--link .*"link": true.*another deposit for this seller, long before you need it/);
  await assert.rejects(core.pay(bill, true), /1 other seller has seen .* Nothing was paid. If you want that, add --link/);
  assert.equal(ledger().length, 4);
  assert.equal((await core.pay(bill, true, { link: true }) as any).paid, true);
  assert.equal(ledger().at(-1).privacy.includes("1 other seller"), true, "the books keep what was known");
  assert.match(((await core.status()) as any).notes[0].privacy, /2 sellers have seen this deposit/);

  rules({ oneSellerPerDeposit: true });
  for (const options of [{}, { link: true }]) await assert.rejects(pay(4, options), /limits.json allows one seller per deposit/);
  await pay(1);
  await assert.rejects(pay(0, { link: true }), /one seller per deposit/, "its deposit is known to the fourth seller by now");
});

test("two deposits in one payment only after a yes", async () => {
  w.notes = [note(20n * E15, 1), note(20n * E15, 2)];
  await assert.rejects(pay(0, {}, dear), /this payment joins 2 of them, and the seller sees both the payment and the link between deposits. Nothing was paid/);
  assert.equal(ledger().length, 0);
  await pay(0, { link: true }, dear);
  assert.deepEqual(labels().sort(), [1, 2]);
});

test("money that came from a customer is not an unused deposit", async () => {
  const own = note(20n * E15, 1), earned = note(5n * E15, 2);
  w.notes = [own, earned];
  w.deposits = [deposit(me.address, 1, own), deposit(someone(1), 2, note(20n * E15, 9))];
  await pay(0);
  assert.deepEqual(labels(), [1], "though the other note is smaller and nobody was paid from it");
  await assert.rejects(pay(1), /1 other seller has seen/);
  w.notes = [earned];
  await assert.rejects(pay(1), /came from somebody who paid you: .* may recognise the label .* add --link/);
  assert.match(((await core.status()) as any).notes[0].privacy, /came from somebody who paid you and can recognise it/);
});

test("a customer's money is known without the pool's list, from our own bills", async () => {
  const { bill }: any = await core.bill("0.005", "An earlier job"), earned = { ...note(5n * E15, 2), noteAddressHash: bill.request.noteAddressHashes[0] };
  w.notes = [earned];
  w.deposits = "gone";
  await assert.rejects(pay(0), /came from somebody who paid you: .* add --link/);
  rules({ oneSellerPerDeposit: true });
  await assert.rejects(pay(0, { link: true }), /limits.json allows one seller per deposit/, "the strict rule does not open when the list is away");
  assert.equal(ledger().length, 0);
});

test("a node that is a block behind does not make the list unreadable", async () => {
  w.notes = [note(20n * E15, 1)];
  w.behind = 1;
  assert.match(((await core.status()) as any).BNB.privacy, /nobody else has put in BNB/);
});

test("the owner's rule about time: refused until enough others have come, and never on a guess", async () => {
  const mine = note(20n * E15, 1);
  w.notes = [mine];
  rules({ othersSinceDeposit: 2 });
  w.deposits = [deposit(someone(5), 1), deposit(me.address, 2, mine), deposit(someone(1), 3), deposit(someone(1), 4)];
  const bill = await billOf(0);
  for (const send of [false, true]) await assert.rejects(core.pay(bill, send, { link: true }), /at least 2 others who put in BNB after your last deposit, and so far there is 1. Nothing was paid. Wait for 1 more/);
  await assert.rejects(core.withdraw("0.005", someone(9), "BNB", false), /Wait for 1 more/, "no way around by a withdrawal");
  assert.equal(((await core.withdraw("0.005", me.address, "BNB", false)) as any).sent, false, "to our own address there is nothing to guess");
  assert.match(((await core.status()) as any).BNB.privacy, /only 1 other has put in BNB/);
  // One who is not in the list yet stands on the chain.
  w.logs = [{ args: { outputCommitment: 5n, caller: someone(2), asset: TOKENS.BNB.id }, blockNumber: 5n, logIndex: 0 }];
  assert.match(((await core.pay(bill, false)) as any).privacy, /only 2 others have/);
  w.logs = [];
  for (const broken of [() => (w.deposits = "gone"), () => ((w.deposits = []), (w.drops = { deposits: { dropped: 1 } }))]) {
    broken();
    await assert.rejects(core.pay(bill, true), /public list cannot be read now. Nothing was paid. Try again later/);
  }
  rules({});
  assert.match(((await core.pay(bill, true)) as any).privacy, /cannot be read now, so nobody can say how many others/);
  for (const [bad, why] of [[{ othersSinceDeposit: "3" }, /whole number/], [{ othersSinceDeposit: -1 }, /whole number/], [{ oneSellerPerDeposit: "yes" }, /true or false/]] as const) {
    rules(bad);
    await assert.rejects(pay(1), why, "a rule we cannot read is not off");
  }
});

test("a payment that was begun goes on with its notes, whatever has changed since", async () => {
  const [a, b, c] = [note(20n * E15, 1), note(20n * E15, 2), note(20n * E15, 3)];
  w.notes = [a, b, c];
  const bill = await billOf(0);
  w.relay = async () => { throw new Error("timeout"); };
  await assert.rejects(core.pay(bill, true), /same command again/);
  assert.deepEqual(labels(), [1]);
  w.relay = honest;
  await pay(1);
  assert.deepEqual(labels(), [2], "the first seller may have it already");
  rules({ othersSinceDeposit: 9, oneSellerPerDeposit: true });
  const done: any = await core.pay(bill, true);
  assert.equal(done.paid, true);
  assert.match(done.privacy, /No seller has seen/, "what was true when it began");
  assert.deepEqual(labels(), [1]);
});

test("a first attempt that can never arrive is paid anew from one deposit, not from all", async () => {
  const [a, b, c] = [note(20n * E15, 1), note(20n * E15, 2), note(20n * E15, 3)];
  w.notes = [a, b, c];
  const bill = await billOf(0);
  w.relay = async () => { throw new Error("timeout"); };
  await assert.rejects(core.pay(bill, true), /same command again/);
  w.relay = honest;
  await pay(0); // the same note, so the first attempt is dead
  a.status = "SPENT";
  assert.equal((await core.pay(bill, true) as any).paid, true);
  assert.deepEqual(labels(), [2]);
});

/** A shop that writes every bill with another wallet. */
async function changing(from: number) {
  let i = from;
  const server = createServer(async (req, res) => {
    if (req.headers[PAYMENT]) return void res.end("goods");
    res.writeHead(402, { [REQUIRED]: packRequired(await billOf(i++ % sellers.length), "s", "http://x/", "text/plain", "pay") }).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closers.push(() => (server.closeAllConnections(), server.close()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

test("a shop with a new wallet for every bill does not collect our deposits", async () => {
  w.notes = [1, 2, 3].map((l) => note(20n * E15, l));
  const [x, y] = [await changing(0), await changing(3)], max = "0.004 BNB";
  for (const q of ["?1", "?2", "?3"]) {
    const got: any = await buy(x + q, { max });
    assert.equal(got.text, "goods");
    assert.match(got.privacy, q === "?1" ? /No seller has seen/ : /Only this web address has seen .* with another wallet/);
    assert.deepEqual(labels(), [1]);
  }
  await buy(y, { max });
  assert.deepEqual(labels(), [2]);
  assert.deepEqual(new Set(ledger().map((e: any) => e.shop)), new Set([x, y].map((u) => new URL(u).origin)));
});

test("buy asks before it links sellers, and leaves no half order behind", async () => {
  w.notes = [note(20n * E15, 1)];
  const [x, y] = [await changing(0), await changing(3)], max = "0.004 BNB";
  await buy(x, { max });
  const terms: any = await buy(y);
  assert.match(terms.privacy, /1 other seller has seen/);
  assert.match(terms.next, /--max "0.004 BNB" and --link$/);
  await assert.rejects(buy(y, { max }), /1 other seller has seen .* Nothing was paid/);
  assert.equal(readdirSync(join(home, "orders")).filter((f) => f.endsWith(".json")).length, 1);
  assert.equal((await buy(y, { max, link: true }) as any).text, "goods");
});

/** What an agent reads: the server of mcp.ts with our lines on its input. */
async function mcp(...calls: [string, object][]): Promise<any[]> {
  const lines = calls.map(([name, args], id) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }) + "\n");
  const stdin = Object.getOwnPropertyDescriptor(process, "stdin")!, write = process.stdout.write, answers: any[] = [];
  Object.defineProperty(process, "stdin", { value: Readable.from(lines), configurable: true });
  process.stdout.write = ((t: any, ...rest: any[]) => (String(t).startsWith('{"jsonrpc"') ? (answers.push(JSON.parse(String(t))), true) : (write as any).call(process.stdout, t, ...rest))) as typeof write;
  try { await serve(); } finally { process.stdout.write = write; Object.defineProperty(process, "stdin", stdin); }
  return answers.sort((a, b) => a.id - b.id).map((a) => a.result);
}

test("an agent over MCP reads the same warnings, and cannot pass over them", async () => {
  w.notes = [note(20n * E15, 1)];
  await pay(0);
  const bill = await billOf(1), url = await changing(3), max = "0.004 BNB";
  const [status, ask, no, price, not] = await mcp(["status", {}], ["pay", { bill }], ["pay", { bill, confirm: true, link: "true" }], ["buy", { url }], ["buy", { url, max }]);
  assert.match(status.structuredContent.BNB.privacy, /nobody else has put in BNB/);
  for (const r of [ask, price]) {
    assert.equal(r.structuredContent.paid, false);
    assert.match(r.structuredContent.privacy, /^The seller sees the deposit label and can often match it to the wallet/);
    assert.match(r.structuredContent.privacy, /nobody else has put in BNB: .* 1 other seller has seen/);
    assert.match(r.structuredContent.needsLink, /"link": true/);
  }
  for (const r of [no, not]) assert.deepEqual([r.isError, /1 other seller has seen .* Nothing was paid/.test(r.content[0].text)], [true, true], "only a real true counts");
  assert.equal(ledger().length, 1);
  const [yes, bought] = [...(await mcp(["pay", { bill, confirm: true, link: true }])), ...(await mcp(["buy", { url, max, link: true }]))];
  assert.match(yes.structuredContent.privacy, /1 other seller has seen/);
  assert.match(bought.structuredContent.privacy, /2 other sellers have seen/);
  rules({ oneSellerPerDeposit: true });
  const [never] = await mcp(["buy", { url: `${url}?2`, max, link: true }]);
  assert.match(never.content[0].text, /limits.json allows one seller per deposit/);
});

test("a folder from before goes on, and a new one shows the two rules, switched off", async () => {
  assert.deepEqual([START.othersSinceDeposit, START.oneSellerPerDeposit], [0, false]);
  writeFileSync(join(home, "limits.json"), JSON.stringify({ BNB: { bill: "0.01", day: "0.02", fee: "0.001" } }));
  w.notes = [note(20n * E15, 1), note(20n * E15, 2)];
  await pay(0);
  core.store.write("payments.json", ledger().map(({ shop: _, privacy: __, ...line }: any) => line));
  await pay(1);
  assert.deepEqual(labels(), [2]);
  assert.deepEqual(((await core.status()) as any).rules, { othersSinceDeposit: 0, oneSellerPerDeposit: false });
  assert.ok(existsSync(join(home, "limits.json")));
});

test("MCP distinguishes a new signed quote from a purchase and keeps the payee", async () => {
  const url = await changing(0), max = "0.004 BNB";
  const [quoted, invalid] = await mcp(["quote",{url,uses:1}],["quote",{url,max}]);
  const q = quoted.structuredContent;
  assert(q.signed && !q.paid && !q.passUsed && invalid.isError);
  const [changed,bad] = await mcp(["buy",{url,max,payee:q.payee,uses:1}],["buy",{url,max,uses:"1"}]);
  assert(changed.isError && bad.isError);
  assert.match(changed.content[0].text,/bill names/);
  assert.equal(w.txs.size,0);
});
