// Public example and synthetic node replies. No keys, network or payment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ourQuote, publicRecord } from "./rival.ts";

const file = name => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const our = file("agent-receipt.json"), sale = our.transaction, pool = our.pool.poolAddress;
const asset = our.bill.token, commitment = BigInt(our.notes[0].commitment), hint = our.bill.request.tag;
const from = "0x" + "1".repeat(40), other = "0x" + "2".repeat(40), hash = "0x" + "a".repeat(64);
const fee = 23202706415500885n, blockNumber = 141413205n;
const place = { blockNumber, blockHash: hash, transactionIndex: 0 };
const where = { ...place, transactionHash: sale, removed: false };
function read() {
  return {
    tx: { ...place, hash: sale, chainId: 56, from, to: pool, value: 0n, input: hint + our.notes[0].commitment.slice(2) },
    receipt: { ...where, from, to: pool, status: "success", gasUsed: 842690n, effectiveGasPrice: 50000000n,
      logs: [pool, pool, asset, pool, pool].map((address, i) => ({ ...where, address, data: "0x", topics: i ? [] : [hint] })) },
    events: [
      { eventName: "Note", address: pool, args: { hint } },
      { eventName: "Transacted", address: pool, args: { asset, caller: from, withdrawnValue: fee,
        outputCommitments: [3n, commitment], nullifierHashes: [4n] } },
      { eventName: "Transfer", address: asset, args: { from: pool, to: from, value: fee } },
      { eventName: "Note", address: pool, args: { hint: hash } },
      { eventName: "LeavesInserted", address: pool, args: {} },
    ],
    block: { number: blockNumber, hash, transactions: [sale], timestamp: 1798203803n },
  };
}

test("only the published buyer's CAKE receipt gets the extra read", () => {
  assert.ok(ourQuote(our));
  assert.equal(ourQuote(file("receipt.json")), false);
  for (const change of [{ owner: undefined }, { transaction: hash }, { notes: [] }, { pool: { chainId: 97 } },
    { bill: { ...our.bill, price: "0.2 USDT" } }, { bill: { ...our.bill, number: "another" } }])
    assert.equal(ourQuote({ ...our, ...change }), false);
});
test("do not claim a value is missing after reading only some of the events", () => {
  for (const index of [3, 4]) {
    const data = read();
    data.events.splice(index, 1);
    assert.equal(publicRecord(our, data), undefined);
    data.receipt.logs.splice(index, 1);
    assert.equal(publicRecord(our, data), undefined);
  }
});
test("report the pool transfer to the sender, separately from BNB value, gas and the price", () => {
  const data = read();
  assert.deepEqual(publicRecord(our, data), { transaction: sale, block: blockNumber, at: 1798203803,
    from, to: pool, asset, fee, value: 0n, gas: 42134500000000n, made: 2, spent: 1, bytes: 96,
    tag: hint, sealed: our.notes[0].commitment });
  data.events[1].args.withdrawnValue = data.events[2].args.value = 123n;
  assert.equal(publicRecord(our, data).fee, 123n);
});
test("reject a different network, transaction, block or log and incomplete input", () => {
  for (const [part, changes] of Object.entries({
    tx: [{ chainId: 97 }, { hash }, { to: other }, { from: other }, { blockHash: sale }, { blockNumber: 1n }, { transactionIndex: 1 },
      { input: "0x" }, { input: hint }, { input: our.notes[0].commitment }, { value: 20_000_000_000_000_000n }],
    receipt: [{ status: "reverted" }, { from: other }, { to: other }, { transactionHash: hash }, { blockNumber: 1n }, { blockHash: sale }],
    block: [{ hash: sale }, { number: 1n }, { transactions: [hash] }, { timestamp: 1n }, { timestamp: BigInt(our.bill.expiresAt + 1) }],
  })) for (const change of changes) {
    const data = read();
    Object.assign(data[part], change);
    assert.equal(publicRecord(our, data), undefined);
  }
  for (const change of [{ removed: true }, { transactionHash: hash }, { blockHash: sale }, { blockNumber: 1n }]) {
    const data = read();
    Object.assign(data.receipt.logs[0], change);
    assert.equal(publicRecord(our, data), undefined);
  }
});
test("require the tagged note, exact pool output, caller and one matching share transfer", () => {
  for (const [index, changes] of [[0, [{ hint: hash }]], [1, [{ asset: other }, { caller: other },
    { outputCommitments: [5n] }, { withdrawnValue: fee - 1n }]], [2, [{ from: other }, { to: other }, { value: fee + 1n }]]]) {
    for (const change of changes) {
      const data = read();
      Object.assign(data.events[index].args, change);
      assert.equal(publicRecord(our, data), undefined);
    }
    const data = read();
    data.events[index].address = other;
    assert.equal(publicRecord(our, data), undefined);
    const missing = read();
    missing.events.splice(index, 1);
    assert.equal(publicRecord(our, missing), undefined);
  }
  for (const i of [1, 2]) {
    const data = read();
    data.events.push(data.events[i]);
    assert.equal(publicRecord(our, data), undefined);
  }
});
test("never call a field absent when the call or an event includes its value", () => {
  const encoded = s => Buffer.from(s).toString("hex");
  for (const value of [our.bill.payee.slice(2), our.payer.slice(2), our.owner.wallet.slice(2), our.notes[0].label.slice(2),
    BigInt(our.bill.amount).toString(16), (20_000_000_000_000_000n).toString(16), encoded(our.bill.number),
    encoded(our.bill.text), encoded(our.bill.price), encoded(our.owner.wallet)]) {
    const call = read(), event = read();
    call.tx.input += value;
    event.receipt.logs[0].data += value;
    assert.equal(publicRecord(our, call), undefined);
    assert.equal(publicRecord(our, event), undefined);
  }
});
