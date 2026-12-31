// Attacks a reviewer found on December 22, 2026, each tried again on the real code. No network, a few seconds.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatUnits, parseUnits, toHex } from "viem";
import type { Hex } from "viem";
import { receiptTypedData } from "../src/bill.ts";
import { check } from "../src/check.ts";
import { RPC, RPC_OLD } from "../src/chain.ts";
import { CHAIN_ID, commitmentOf, core, E15, hash, home, land, landSwap, ledger, makeBill, me, note, outputsOf, POOL, reset, TOKENS, w } from "./fake.ts";

beforeEach(reset);
after(() => rmSync(home, { recursive: true, force: true }));
const answer = (n: number) => ({ spentNullifiersConfirmed: true, txReceipt: { txHash: hash(n) } });
/** An honest relayer whose transaction is number n. */
const honest = (n: number) => async (p: any) => (land(hash(n), outputsOf(p), p.recipient.hint), answer(n));

test("a first attempt that lands late is not paid again from another deposit", async () => {
  const [a, b] = [note(5n * E15, 1), note(20n * E15, 2)];
  w.notes = [a, b];
  const bill = await makeBill();
  let held: any;
  w.relay = async (p: any) => { held = p; throw new Error("timeout"); };
  await assert.rejects(core.pay(bill, true), /same command again/);
  let paid = 0;
  w.relay = async (p: any) => (paid++, honest(3)(p));
  // It lands after the first look at the chain, while the notes are read.
  w.onDiscover = () => { if (held) { land(hash(2), outputsOf(held), held.recipient.hint); a.status = "SPENT"; held = undefined; } };
  const done: any = await core.pay(bill, true);
  assert.equal(done.receiptChecked, true);
  assert.equal(paid, 0, "the second proof was never sent");
  await assert.rejects(core.pay(bill, true), /already paid/);
});

test("a second attempt makes the same notes, also when the fee has fallen", async () => {
  w.notes = [note((45n * E15) / 10n, 1), note((42n * E15) / 10n, 2)];
  const bill = await makeBill();
  w.fees = [(9n * E15) / 10n]; // needs both notes
  let held: any;
  w.relay = async (p: any) => { held = p; throw new Error("timeout"); };
  await assert.rejects(core.pay(bill, true, { link: true }), /same command again/);
  w.fees = [E15 / 10n]; // one would do
  // The first attempt lands while the second one is on its way.
  w.relay = async () => { land(hash(2), outputsOf(held), held.recipient.hint); throw new Error("note already spent"); };
  const done: any = await core.pay(bill, true);
  assert.equal(done.receiptChecked, true);
  assert.equal(ledger().at(-1).inputs.length, 2);
});

test("a first attempt whose note is gone, without a trace on the chain, stops everything new", async () => {
  const [a, b] = [note(5n * E15, 1), note(20n * E15, 2)];
  w.notes = [a, b];
  const bill = await makeBill();
  w.relay = async () => { throw new Error("timeout"); };
  await assert.rejects(core.pay(bill, true), /same command again/);
  a.status = "SPENT";
  w.relay = honest(3);
  await assert.rejects(core.pay(bill, true), /may still be on its way/);
  assert.equal(w.commitments.size, 0);
});

test("a bill that is about to expire is not paid", async () => {
  w.notes = [note(20n * E15, 1)];
  await assert.rejects(core.pay(await makeBill({ expiresAt: Math.floor(Date.now() / 1000) + 60 }), true), /less than ten minutes/);
});

test("a bill that expires while files are loading is not paid", async () => {
  w.notes = [note(20n * E15, 1)];
  w.relay = honest(1);
  w.onDiscover = () => { w.ahead = 3600; };
  await assert.rejects(core.pay(await makeBill(), true), /expired/);
  assert.deepEqual([ledger().length, w.commitments.size], [0, 0]);
});

test("the fee in the books is the fee in the proof, and a jump stops the payment", async () => {
  w.notes = [note(20n * E15, 1)];
  w.fees = [50_000n, 60_000n];
  w.relay = honest(1);
  const paid: any = await core.pay(await makeBill(), true);
  assert.equal(paid.relayerFee, "0.00000000000006 BNB");
  assert.equal(ledger()[0].fee, "60000");
  reset();
  w.notes = [note(20n * E15, 1)];
  w.fees = [50_000_000_000_000n, 1_000_000_000_000_000n];
  await assert.rejects(core.pay(await makeBill(), true), /Nothing was sent/);
});

test("a fee that rises a little above what the notes hold leaves no half payment", async () => {
  w.notes = [note(4n * E15 + 50_000n, 1)];
  w.fees = [50_000n, 60_000n];
  w.relay = honest(8);
  const bill = await makeBill();
  await assert.rejects(core.pay(bill, true), /these notes are too small for it. Nothing was sent/);
  assert.equal(ledger().length, 0, "or the next try would have to use the same notes");
  w.fees = [50_000n];
  assert.equal((await core.pay(bill, true) as any).paid, true);
});

test("a note of nothing with the bill's tag does not get into the receipt", async () => {
  w.notes = [note(20n * E15, 1)];
  const bill = await makeBill();
  w.relay = async (p: any) => { land(hash(6), [4242n], p.recipient.hint); await honest(7)(p); throw new Error("502"); };
  const paid: any = await core.pay(bill, true);
  assert.equal(paid.receiptChecked, true);
  assert.ok(paid.transaction.endsWith(hash(7)));
});

test("a bill over 10 USDT fits a limit of 10 USDT, though the shares have gained", async () => {
  w.rate = 1.050001;
  await assert.rejects(core.pay(await usdt("10 USDT"), false), /Not enough approved money/); // it got past the limits
  await assert.rejects(core.pay(await usdt("1000 USDT"), false), /asks for shares worth/);
  w.rate = 1;
});
const usdt = (price: string, amount = 9_523_809_523n * 10n ** 9n + 1n) => makeBill({ token: TOKENS.USDT.id, price, amount: amount.toString() });

test("a bill with one slot is refused before anything is sent", async () => {
  w.notes = [note(3n * E15, 1), note(3n * E15, 2)];
  const { request } = await makeBill();
  await assert.rejects(core.pay(await makeBill({ request: { ...request, noteAddressHashes: request.noteAddressHashes.slice(0, 1) } }), false), /Ask for a bill with more slots/);
});

test("a withdrawal is only done when its transaction pays the address", async () => {
  w.notes = [note(20n * E15, 1)];
  w.relayWithdraw = async () => ({ status: true, txHash: hash(99), logs: [] });
  await assert.rejects(core.withdraw("0.005", "0x000000000000000000000000000000000000bEEF", "BNB", true), /does not pay this address/);
});

const FRESH = "0x000000000000000000000000000000000000bEEF", OTHER = "0x000000000000000000000000000000000000dEaD";
test("withdraw --as is only done when this very exchange paid the address, whatever else happens there", async () => {
  w.notes = [note(20n * E15, 1)];
  const out = () => core.withdrawAs("0.005", FRESH, "BNB", "USDT", true);
  w.relaySwap = async (p: any) => landSwap(hash(50), p);
  const done: any = await out(), { transaction, state, amount, fee } = ledger()[0], [first] = w.swaps;
  assert.deepEqual([state, transaction, BigInt(amount) + BigInt(fee), fee], ["done", hash(50), 5n * E15, "100000000000000"]);
  assert.equal(done.arrived, `${formatUnits(BigInt(first.minOutputAmount) + 7n, 18)} USDT`);
  assert.equal(first.slippage, undefined, "anybody can read it on the chain, so it must not be one of our own");
  const lies: [string, (p: any) => any][] = [
    ["a transaction that pays nobody", () => ({ status: true, txHash: hash(51), logs: [] })],
    ["the exchange before this one, to the same address", () => ({ status: true, txHash: hash(50), logs: [] })],
    ["to somebody else", (p) => landSwap(hash(52), p, { receiver: OTHER })],
    ["in a coin that is worth nothing", (p) => landSwap(hash(53), p, { toAssetId: OTHER })],
    ["less than the proof asks for", (p) => landSwap(hash(54), p, { toAmount: BigInt(p.minOutputAmount) - 1n })],
    ["one that failed", (p) => ({ ...landSwap(hash(55), p), status: false })],
    ["no answer at all", () => { throw new Error("timeout"); }],
  ];
  for (const [what, lie] of lies) {
    reset();
    if (what.includes("before")) landSwap(hash(50), first);
    w.notes = [note(20n * E15, 1)];
    w.relaySwap = async (p: any) => lie(p);
    await assert.rejects(out(), /did not finish.* before you try again/, what);
    assert.deepEqual(ledger().map((e: any) => [e.state, BigInt(e.amount) + BigInt(e.fee)]), [["started", 5n * E15]], what);
  }
});

test("withdraw --as takes no price that is worse than the open market, nor one that cannot be checked", async () => {
  w.notes = [note(20n * E15, 1)];
  w.relaySwap = async () => assert.fail("sent");
  const out = (send = true): Promise<any> => core.withdrawAs("0.005", FRESH, "BNB", "USDT", send);
  w.lie = { minOutputAmount: "0x1" }; // with a good price next to it
  await assert.rejects(out(), /promises only 0\.000000000000000001 USDT, PancakeSwap would give 2\.94 USDT\. Nothing was sent/);
  w.lie = {};
  w.price = 620n; // LI.FI still says 600
  await assert.rejects(out(), /Nothing was sent/);
  w.price = 0n;
  await assert.rejects(out(), /cannot be checked\. Nothing was sent/);
  w.price = 600n;
  w.lie = { feeAmount: String(2n * E15) };
  await assert.rejects(out(), /asks for 0\.002 BNB, the owner's limit for a fee is 0\.001 BNB/);
  w.lie = {};
  const plan = await out(false);
  assert.deepEqual([plan.sent, plan.arrives, plan.relayerFee], [false, "about 2.9253 USDT, at least 2.9106735 USDT", "0.0001 BNB, out of the amount"]);
  assert.match(plan.public, /exactly the sum of a bill.*LI\.FI/s);
  assert.deepEqual(ledger(), []);
});

test("USDT leaves the pool as shares, and withdraw --as counts what they are worth", async () => {
  w.rate = 1.25;
  w.notes = [{ ...note(parseUnits("9", 18), 1), tokenId: TOKENS.USDT.id }];
  w.relaySwap = async (p: any) => landSwap(hash(60), p);
  const done: any = await core.withdrawAs("5", FRESH, "USDT", "BNB", true), [asked] = w.swaps;
  assert.deepEqual([asked.tokenId, BigInt(asked.amount), asked.outputToken], [TOKENS.USDT.id, parseUnits("4", 18) + 1n, TOKENS.BNB.id]);
  assert.equal(done.relayerFee, "0.000125 USDT, out of the amount");
  assert.match(done.arrived, /^0\.0082\d+ BNB$/);
  assert.equal(BigInt(ledger()[0].amount) + BigInt(ledger()[0].fee), parseUnits("5", 18));
  w.lie = { minOutputAmount: toHex(parseUnits("0.0066", 18)) }; // fair if a share were worth one USDT
  await assert.rejects(core.withdrawAs("5", FRESH, "USDT", "BNB", true), /PancakeSwap would give 0\.0083/);
});

test("withdraw --as keeps the owner's limits, and nobody hears of a withdrawal that they forbid", async () => {
  w.notes = [note(8n * E15, 1)];
  w.relaySwap = async (p: any) => landSwap(hash(70 + w.swaps.length), p);
  const out = (amount: string, to = FRESH, token: any = "BNB", as: any = "USDT") => core.withdrawAs(amount, to, token, as, true);
  await assert.rejects(out("0.009"), (e: Error) => /: 0\.009 needed, 0\.008 can be spent/.test(e.message));
  await assert.rejects(out("0.011"), /above the owner's limit for one payment/);
  await assert.rejects(out("0.001", FRESH, "BNB", "BNB"), /is BNB already/);
  await assert.rejects(out("0.001", "0x1234"), /not an address/);
  assert.equal(w.swaps.length, 0, "LI.FI was not asked");
  // The whole note can go, because the fee comes out of it. Three at once, and the limit for a day is 0.02 BNB.
  const three = await Promise.allSettled([out("0.008"), out("0.008"), out("0.008")]);
  assert.deepEqual(three.map((r) => r.status), ["fulfilled", "fulfilled", "rejected"]);
  assert.match(String((three[2] as PromiseRejectedResult).reason), /With 0\.016 BNB spent in the last 24 hours/);
  assert.deepEqual([w.swaps.length, ledger().length], [2, 2]);
});

test("--as is refused where it would be ignored", () => {
  for (const [args, says] of [[["deposit", "0.02"], /--as is for "withdraw" only/], [["pay", "bill.json"], /--as is for "withdraw" only/], [["withdraw", "0.02", FRESH], /--as must be BNB or USDT/]] as const) {
    const as = args[0] === "withdraw" ? "EUR" : "usdt", { status, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), ...args, "--as", as, "--send"], { env: { PATH: process.env.PATH, QUIETBILL_HOME: join(home, "nobody") }, encoding: "utf8" });
    assert.equal(status, 1);
    assert.match(stderr, says);
  }
});

async function receipt(bill: any, tx: Hex) {
  const n = { noteAddressHash: bill.request.noteAddressHashes[0], value: bill.amount, tokenId: bill.token, label: "0x22" as Hex };
  const c = commitmentOf(n);
  land(tx, [c], bill.request.tag);
  const said: any = { type: "quietbill-receipt", version: 1, pool: { chainId: CHAIN_ID, poolAddress: POOL }, bill, payer: me.address, notes: [{ commitment: toHex(c, { size: 32 }), ...n }], transaction: tx };
  return { ...said, signature: await me.signTypedData(receiptTypedData(said)) };
}
const wrong = async (r: unknown) => (await check(r, { rpc: "http://fake" })).lines.filter((l) => l.state !== "pass").map((l) => l.id);

test("a receipt cannot show another price than the money that was paid", async () => {
  assert.deepEqual(await wrong(await receipt(await makeBill(), hash(1))), []);
  assert.deepEqual(await wrong(await receipt(await usdt("9.52 USDT"), hash(2))), []);
  assert.deepEqual(await wrong(await receipt(await usdt("1000000 USDT", 1n), hash(3))), ["price"]);
  assert.deepEqual(await wrong(await receipt(await usdt("500 BNB", 1n), hash(4))), ["file"]);
  assert.deepEqual(await wrong(await receipt(await makeBill({ token: "0x000000000000000000000000000000000000bEEF", price: "500 BNB" }), hash(5))), ["file"]);
  assert.deepEqual(await wrong(await receipt(await makeBill({ expiresAt: 9e12 }), hash(6))), ["file"]);
});

test("no line about the money passes when the sealed note does not hold the numbers in the file", async () => {
  // Signed properly by both, and still a lie: ten times the amount, in the bill and in the note.
  const lie = async (bill: any, change: object, tx: Hex) => { const { signature: _, ...good } = await receipt(bill, tx), said = { ...good, notes: [{ ...good.notes[0], ...change }] }; return { ...said, signature: await me.signTypedData(receiptTypedData(said)) }; };
  const dear = await makeBill({ price: "0.04 BNB", amount: (40n * E15).toString() });
  const told = await check(await lie(dear, { commitment: (await receipt(await makeBill(), hash(7))).notes[0].commitment }, hash(8)), { rpc: "http://fake" });
  assert.deepEqual(told.lines.filter((l) => l.state !== "pass").map((l) => l.id), ["amount", "slot", "note", "transaction"]);
  assert.match(told.lines.find((l) => l.id === "amount")!.detail, /but the sealed note below does not hold that/);
  assert.deepEqual(await wrong(await lie(await makeBill(), { value: "1" }, hash(9))), ["amount", "slot", "note"]);
  assert.deepEqual(await wrong(await lie(await usdt("9.52 USDT"), { value: "1" }, hash(10))), ["amount", "slot", "note", "price"], "also not the worth in USDT");
});

test("a public node that forgets old transactions does not make a good receipt look false, nor a false one good", async () => {
  const [good, never] = [await receipt(await makeBill(), hash(1)), await receipt(await makeBill(), hash(2))], pretend = globalThis.fetch;
  w.txs.delete(hash(2)); // its note is in the pool, its transaction nowhere
  const state = async (r: unknown, first: (b: any) => unknown) => {
    globalThis.fetch = (async (u: any, o: any) => {
      const url = String(u?.url ?? u), b = JSON.parse(o.body), said = url.startsWith(RPC) && b.method === "eth_getTransactionReceipt" ? first(b) : undefined;
      assert.ok(url.startsWith(RPC) || url.startsWith(RPC_OLD));
      return said ? new Response(JSON.stringify({ jsonrpc: "2.0", id: b.id, ...said })) : pretend("http://fake", o);
    }) as typeof fetch;
    try { return (await check(r)).lines.at(-1)!.state; } finally { globalThis.fetch = pretend; }
  };
  for (const forgets of [{ result: null }, { error: { code: -32000, message: "pruned" } }]) assert.deepEqual([await state(good, () => forgets), await state(never, () => forgets)], ["pass", "fail"]);
  // About a payment of yesterday the forgetful node is not asked at all, so the page shows no red errors.
  for (const c of w.commitments.keys()) w.commitments.set(c, BigInt(Math.floor(Date.now() / 1000) - 90_000));
  let asked = 0;
  assert.equal(await state(good, () => void asked++), "pass");
  assert.equal(asked, 0);
  assert.equal(await state(never, () => ({ result: null })), "fail");
});

test("a command killed in the middle leaves no lock, and six at once wait for each other", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "quietbill-"));
  const run = (work: string) => spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", `
    import { appendFileSync } from "node:fs";
    import { Store } from ${JSON.stringify(new URL("../src/store.ts", import.meta.url).href)};
    const say = (s) => appendFileSync(${JSON.stringify(join(dir, "log"))}, s);
    await new Store(${JSON.stringify(dir)}).locked(async () => { ${work} });`], { stdio: "ignore" });
  const ended = (c: ReturnType<typeof run>) => new Promise((r) => c.once("exit", r));
  try {
    const dead = run('say("x"); await new Promise((r) => setTimeout(r, 20000));');
    const over = ended(dead);
    for (; ; await new Promise((r) => setTimeout(r, 20))) try { if (readFileSync(join(dir, "log"), "utf8") === "x") break; } catch {}
    dead.kill("SIGKILL");
    await over;
    await Promise.all(Array.from({ length: 6 }, () => ended(run('say("+"); await new Promise((r) => setTimeout(r, 40)); say("-");'))));
    assert.equal(readFileSync(join(dir, "log"), "utf8"), "x" + "+-".repeat(6));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
