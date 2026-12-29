// Test the total that the buyer agrees to. All payments in this file are simulated.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { core, E15, home, makeBill, note, TOKENS, w } from "./fake.ts";
import { open, payments, serve } from "./shops.ts";
import { amountOf, billLimit, checkBillTotal, DEFAULT_LIMITS } from "../src/limits.ts";
const { buy } = await import("../src/buy.ts");
const { quietbill } = await import("../src/x402-client.ts");
const max = "0.002 BNB";
const low = "0.002049999999999999 BNB";
const exact = "0.00205 BNB";
const fee = 50_000_000_000_000n;
const cost = (s: string) => amountOf(s).value;

test("budget takes the stricter of owner and caller, including a zero limit and one-wei differences", () => {
  const limits = { BNB: { ...DEFAULT_LIMITS.BNB!, billTotal: "0.00205" } };
  assert.equal(billLimit({}, "BNB"), undefined);
  assert.equal(billLimit(limits, "BNB", "1 BNB"), cost(exact));
  assert.equal(billLimit(limits, "BNB", low), cost(low));
  assert.equal(billLimit(limits, "BNB", "0 BNB"), 0n);
  assert.equal(checkBillTotal("BNB", cost(exact), cost(max), fee, cost(exact)), cost(exact));
  assert.throws(() => checkBillTotal("BNB", cost(low), cost(max), fee, cost(exact)), /above the total limit/);
  assert.throws(() => billLimit(limits, "BNB", "1 USDT"), /bill's token/);
  for (const bad of ["", "NaN", "1e-2", "-2", "0.0000000000000000001", null, 2]) {
    assert.throws(() => billLimit({ BNB: { ...limits.BNB, billTotal: bad as string } }, "BNB"), /billTotal/);
  }
});

test("buy requires a seller limit and a matching token before any contact", async () => {
  let visits = 0;
  const url = await serve((_, res) => { visits++; res.end(); });
  await assert.rejects(buy(url, { maxTotal: exact }), /also|as well as/);
  await assert.rejects(buy(url, { max, maxTotal: "1 USDT" }), /same token/);
  for (const bad of ["", "0.004", "-1 BNB", "1e-3 BNB", "0.0000000000000000001 BNB", null, 3]) {
    await assert.rejects(buy(url, { max, maxTotal: bad as string }), /needs a token/);
  }
  assert.equal(visits, 0);
});

test("a fee that increases only at final confirmation cannot cross the ceiling", async () => {
  const s = await open();
  w.fees = [fee, fee + 1n];
  await assert.rejects(buy(s.url, { max, maxTotal: exact, data: "one" }), /0.002050000000000001 BNB.*total limit/);
  assert.deepEqual([w.quotes, w.txs.size, payments(), s.worked()], [2,0,0,0]);
  w.fees = [fee];
  assert((await buy(s.url, { max, maxTotal: exact, data: "one" })).paid);
  assert.deepEqual([payments(), s.worked()], [1,1]);
});

test("the total for the whole pass is due at once and a refusal leaves no pass", async () => {
  const s = await open("0.002", { uses: 100 });
  await assert.rejects(buy(s.url, { data: "abc", max, maxTotal: low, uses: 100 }), /above the total limit/);
  assert.deepEqual([payments(), s.worked(), w.txs.size], [0,0,0]);
  assert((await buy(s.url, { data: "abc", max, maxTotal: exact, uses: 100 })).paid);
  // A ceiling on new payments does not prevent redeeming an existing pass.
  assert((await buy(s.url, { data: "xyz", max, maxTotal: "0 BNB", uses: 100 })).paid);
  assert.deepEqual([payments(), s.worked()], [1,2]);
});

test("limits.json billTotal also binds buyers that do not supply a personal total", async () => {
  const s = await open();
  const file = join(home, "limits.json"), original = core.store.limits();
  try {
    writeFileSync(file, JSON.stringify({ BNB: { ...original.BNB, billTotal: "0.00204" } }));
    for (const maxTotal of [undefined, "9 BNB"]) {
      await assert.rejects(buy(s.url, { max, maxTotal }), /total limit of 0.00204 BNB/);
    }
    assert.deepEqual([payments(), s.worked(), w.txs.size], [0,0,0]);
  } finally { writeFileSync(file, JSON.stringify(original)); }
});

test("a 2-cent USDT purchase can fit the seller limit and fail the relay-inclusive limit", async () => {
  const bill = await makeBill({ price: "0.02 USDT", token: TOKENS.USDT.id, amount: String(20n * E15) });
  w.notes = [{ ...note(200n * E15, 10), tokenId: TOKENS.USDT.id }];
  w.fees = [cost("0.02335 USDT")];
  const preview = await core.pay(bill, false, { maxTotal: "0.04335 USDT" });
  assert.equal(preview.total, "0.04335 USDT");
  assert.equal(preview.checkedTotal, "0.04335 USDT");
  assert.equal(preview.totalLimit, "0.04335 USDT");
  await assert.rejects(core.pay(bill, true, { maxTotal: "0.04 USDT" }), /0.04335 USDT.*total limit of 0.04 USDT/);
  assert.deepEqual([payments(), w.txs.size], [0,0]);
});

test("the ceiling also checks the current redemption value of USDT shares", async () => {
  w.rate = 1.01;
  w.notes = [{ ...note(200n * E15, 20), tokenId: TOKENS.USDT.id }];
  w.fees = [E15];
  const bill = await makeBill({ price: "0.02 USDT", token: TOKENS.USDT.id, amount: String(20n * E15) });
  await assert.rejects(core.pay(bill, true, { maxTotal: "0.0211 USDT" }), /Current value of all shares is 0.02121 USDT/);
  assert.deepEqual([payments(), w.txs.size], [0,0]);
});

test("x402 uses the same ceiling on new payments, including passes", async () => {
  for (const uses of [undefined, 10]) {
    const s = await open("0.002", { uses });
    const scheme = quietbill({ max, maxTotal: low });
    const client = new x402Client().register("eip155:56", scheme).setSpendControls({ allowedAssets: scheme.assets });
    const get = wrapFetchWithPayment(scheme.fetch, client);
    await assert.rejects(get(s.url, { method: "POST", body: "abc" }), /total limit/);
    assert.deepEqual([payments(), s.worked(), w.txs.size], [0,0,0]);
  }
});

test("the installed client and MCP require explicit seller consent and accept maxTotal", () => {
  const cli = join(import.meta.dirname, "..", "lib", "cli.js");
  const env = { PATH: process.env.PATH, QUIETBILL_HOME: join(home, "empty") };
  const opts = { env, encoding: "utf8" as const, timeout: 12_000 };
  const url = "https://example.invalid/";
  const failed = spawnSync(process.execPath, [cli, "buy", url, "--max-total", exact], opts);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /as well as --max-total/);
  const repeated = spawnSync(process.execPath, [cli,"buy",url,"--max-total",exact,"--max-total","9 BNB"],opts);
  assert.notEqual(repeated.status,0);
  assert.match(repeated.stderr,/only one --max-total/);
  const input = [["tools/list",{}], ["tools/call",{name:"buy",arguments:{url,maxTotal:exact}}],
    ["tools/call",{name:"buy",arguments:{url,max,maxTotal:"9 USDT"}}],
    ["tools/call",{name:"pay",arguments:{bill:{},max_total:exact}}]]
    .map(([method,params],id)=>JSON.stringify({jsonrpc:"2.0",id,method,params})).join("\n")+"\n";
  const run = spawnSync(process.execPath, [cli, "mcp"], { ...opts, input });
  assert.equal(run.status, 0);
  const replies = run.stdout.trim().split("\n").map(line=>JSON.parse(line)).sort((a,b)=>a.id-b.id);
  for (const tool of replies[0].result.tools) assert.equal("maxTotal" in tool.inputSchema.properties, ["pay","buy"].includes(tool.name));
  for (const [i,re] of [/as well as --max-total/,/same token/,/Use maxTotal/].entries()) {
    assert(replies[i+1].result.isError);
    assert.match(replies[i+1].result.content[0].text,re);
  }
});
