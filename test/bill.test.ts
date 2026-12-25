// Without any network: what is signed, what a file may look like, the limits, the choice of notes, the lock.
import assert from "node:assert/strict";
import fs, { mkdtempSync, rmSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { poseidon1 } from "poseidon-lite/poseidon1";
import { toHex } from "viem";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { billSigned, billTypedData, readBill, readReceipt, receiptSigned, receiptTypedData } from "../src/bill.ts";
import type { Bill, Receipt, Statement, Terms } from "../src/bill.ts";
import { CHAIN_ID, POOL, TOKENS } from "../src/chain.ts";
import { commitmentOf } from "../src/check.ts";
import { checkLimits, pickNotes, split } from "../src/limits.ts";
import type { Entry, Limits } from "../src/limits.ts";
import { Store } from "../src/store.ts";

const payee = privateKeyToAccount(generatePrivateKey());
const payer = privateKeyToAccount(generatePrivateKey());
const E15 = 10n ** 15n;

const terms: Terms = {
  type: "quietbill", version: 1, chainId: CHAIN_ID, pool: POOL, number: "QB-1", text: "Translate 40 pages", price: "0.005 BNB",
  payee: payee.address, payer: payer.address, token: TOKENS.BNB.id, amount: (5n * E15).toString(), issuedAt: 1_800_000_000, expiresAt: 1_800_600_000,
  request: { paymentId: "0x7b", noteAddressHashes: ["0x1", "0x2", "0x3", "0x4", "0x5"], tag: toHex(poseidon1([123n])), paymentPubKey: toHex(9n, { size: 32 }) },
};
const bill: Bill = { ...terms, signature: await payee.signTypedData(billTypedData(terms)) };
const note = { noteAddressHash: "0x1" as Hex, value: terms.amount, tokenId: terms.token, label: "0x22" as Hex };
const statement: Statement = {
  type: "quietbill-receipt", version: 1, pool: { chainId: CHAIN_ID, poolAddress: POOL }, bill, payer: payer.address,
  notes: [{ commitment: toHex(commitmentOf(note)), ...note }], transaction: `0x${"ab".repeat(32)}`,
};
const receipt: Receipt = { ...statement, signature: await payer.signTypedData(receiptTypedData(statement)) };
const other = privateKeyToAccount(generatePrivateKey()).address;

test("the signatures cover every field", async () => {
  assert.ok(await billSigned(readBill(JSON.parse(JSON.stringify(bill)))));
  assert.ok(await receiptSigned(readReceipt(JSON.parse(JSON.stringify(receipt)))));
  const changes: Partial<Bill>[] = [
    { chainId: 1 }, { pool: other }, { number: "QB-2" }, { text: "Translate 41 pages" }, { price: "0.006 BNB" }, { payee: other }, { payer: other }, { payer: undefined },
    { token: TOKENS.USDT.id }, { amount: "6" }, { issuedAt: 1 }, { expiresAt: 1_900_000_000 }, { signature: `0x${"11".repeat(65)}` },
    ...Object.keys(bill.request).map((k) => ({ request: { ...bill.request, [k]: k === "noteAddressHashes" ? ["0x6"] : "0x5" } })),
  ];
  // Nothing is forgotten when a field is added: every key but the two constants has a change above.
  assert.deepEqual([...new Set(changes.flatMap((c) => Object.keys(c)))].sort(), Object.keys(bill).filter((k) => k !== "type" && k !== "version").sort());
  for (const change of changes) {
    assert.equal(await billSigned({ ...bill, ...change }), false, JSON.stringify(change));
    if (!change.signature) assert.equal(await receiptSigned({ ...receipt, bill: { ...bill, ...change } }), false, JSON.stringify(change));
  }
  for (const key of Object.keys(receipt.notes[0]!)) {
    const notes = [{ ...receipt.notes[0]!, [key]: key === "tokenId" ? other : key === "value" ? "7" : "0x7" }];
    assert.equal(await receiptSigned({ ...receipt, notes }), false, key);
  }
  assert.equal(await receiptSigned({ ...receipt, transaction: `0x${"cd".repeat(32)}` }), false);
});

test("strange files are refused", () => {
  const no = (change: object, why: RegExp) => assert.throws(() => readBill({ ...bill, ...change }), why);
  no({ hello: 1 }, /unknown field/);
  no({ request: { ...bill.request, noteSecretsMap: {} } }, /unknown field/);
  no({ text: "Pay \u202Eme" }, /invisible/);
  no({ text: "a\u001b[2Kb" }, /invisible/);
  no({ text: " " }, /text/);
  no({ price: "0.5 BNB" }, /the price says/);
  no({ amount: "-5" }, /amount/);
  no({ amount: 5 }, /amount/);
  no({ version: 2 }, /version 1/);
  no({ request: { ...bill.request, tag: "0x5" } }, /tag/);
  no({ request: { ...bill.request, noteAddressHashes: ["0x1", "0x01"] } }, /repeats/);
  no({ payer: `0x${"0".repeat(40)}` }, /empty address/);
  for (const v of [null, [], "x", 5, {}]) assert.throws(() => readBill(v), /Not a valid file/);
  assert.throws(() => readReceipt({ ...receipt, notes: [] }), /1 to 5/);
  assert.throws(() => readReceipt({ ...receipt, notes: [receipt.notes[0], receipt.notes[0]] }), /repeats/);
});

test("the owner's limits", () => {
  const limits: Limits = { BNB: { bill: "0.01", day: "0.02", fee: "0.001" } };
  const now = 1_800_000_000;
  const entry = (id: string, amount: bigint, at: number, state: Entry["state"] = "done"): Entry => ({
    id, kind: "bill", state, to: other, symbol: "BNB", amount: amount.toString(), fee: "0", at, inputs: [], outputs: [],
  });
  const p = { id: "new", to: other, symbol: "BNB" as const, amount: 10n * E15, fee: 0n };
  checkLimits(limits, [], p, now);
  assert.throws(() => checkLimits(limits, [], { ...p, amount: p.amount + 1n }, now), /one payment/);
  assert.throws(() => checkLimits(limits, [], { ...p, fee: E15 + 1n }, now), /limit for a fee/);
  checkLimits(limits, [entry("a", 10n * E15, now - 5)], p, now);
  assert.throws(() => checkLimits(limits, [entry("a", 10n * E15 + 1n, now - 5)], p, now), /for a day/);
  assert.throws(() => checkLimits(limits, [entry("a", 11n * E15, now - 5, "started")], p, now), /for a day/, "a payment that may still land counts");
  checkLimits(limits, [entry("a", 11n * E15, now - 86_400)], p, now);
  checkLimits(limits, [entry("new", 20n * E15, now - 5, "started")], p, now); // the same bill again is not a second one
  assert.throws(() => checkLimits(limits, [], { ...p, symbol: "USDT" }, now), /no payments in USDT/);
  assert.throws(() => checkLimits({ ...limits, payees: [] }, [], p, now), /list of payees/);
  assert.throws(() => checkLimits({ BNB: { bill: 1 as never, day: "1", fee: "1" } }, [], p, now), /number in quotes/);
});

test("the choice of notes", () => {
  const n = (value: bigint, label: bigint) => ({ commitment: toHex(value * 100n + label), value: toHex(value), label: toHex(label) });
  const all = [n(5n, 1n), n(9n, 1n), n(20n, 2n), n(3n, 3n)];
  assert.deepEqual(pickNotes(all, 8n, 0n, true), [all[1]], "the smallest note that is enough");
  assert.deepEqual(pickNotes(all, 20n, 2n, true), [all[2], all[3]]);
  assert.deepEqual(split([all[0]!, all[1]!], 10n), { payments: [{ label: "0x1", value: 10n }], outputs: 2 });
  assert.deepEqual(split([all[2]!, all[3]!], 22n), { payments: [{ label: "0x2", value: 20n }, { label: "0x3", value: 2n }], outputs: 4 });
  assert.throws(() => pickNotes(all, 100n, 0n, true), /Not enough/);
  // A seller who takes out the whole price reads what would fit: the fee comes on top.
  const price = [n(1_200_000_000_000_000n, 1n)], FEE = 62_130_000_000_000n;
  assert.throws(() => pickNotes(price, 1_200_000_000_000_000n, FEE, false), /fee comes on top: 0\.001131 would fit/);
  assert.deepEqual(pickNotes(price, 1_131_000_000_000_000n, FEE, false), price);
  assert.throws(() => pickNotes([n(1n, 1n), n(1n, 2n), n(1n, 3n)], 3n, 0n, true), /Not enough/, "three deposits need six outputs, the circuits have five");
});

test("one command at a time, and a failed one does not block", async () => {
  const home = mkdtempSync(join(tmpdir(), "quietbill-"));
  try {
    const store = new Store(home);
    let inside = 0;
    await Promise.all([1, 2, 3].map(() => store.locked(async () => {
      assert.equal(++inside, 1);
      await new Promise((r) => setTimeout(r, 20));
      inside--;
    })));
    await assert.rejects(store.locked(async () => { throw new Error("no"); }), /no/);
    assert.equal(await store.locked(async () => "ran"), "ran");
    // What was written is on the disk itself, and so is the swap, before anybody acts on it.
    const { openSync, fsyncSync, renameSync } = fs, real = { openSync, fsyncSync, renameSync }, steps: string[] = [];
    try {
      for (const [f, run] of Object.entries(real)) (fs as any)[f] = (...a: any[]) => (steps.push(`${f} ${typeof a[0] === "string" ? basename(a[0]) : ""}`.trim()), (run as any)(...a));
      syncBuiltinESMExports();
      store.write("payments.json", [1]);
    } finally { Object.assign(fs, real); syncBuiltinESMExports(); }
    assert.deepEqual(steps, ["openSync payments.json.new", "fsyncSync", "renameSync payments.json.new", `openSync ${basename(home)}`, "fsyncSync"]);
    assert.deepEqual([store.payments(), statSync(store.path("payments.json")).mode & 0o777], [[1], 0o600]);
    assert.throws(() => store.limits(), /nothing can be spent/);
    assert.throws(() => store.account(), /No wallet yet/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
