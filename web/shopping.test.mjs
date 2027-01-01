// The study and its link on the front page. No network, no address of a stranger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fill } from "./shopping.mjs";
import { shoppers, shops } from "../examples/shoppers.ts";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const data = JSON.parse(read("./shopping.json")), page = fill(read("./study.html"), data), front = fill(read("./index.html"), data);
const top = page.split("<header>")[1].split("</header>")[0];
const part = (from, to) => top.split(from)[1].split(to)[0];

test("the same purchases stand in both papers, and the pool's lines have no shop, price or wallet", () => {
  const open = part('class="sheet white open"', "</ol>"), quiet = part('class="sheet pink quiet"', "</ol>"), { example } = data;
  assert.equal(open.match(/<li>/g).length, example.payments.length);
  assert.equal(quiet.match(/<li>/g).length, example.payments.length);
  assert.ok(open.includes(example.wallet) && open.includes(example.holds));
  for (const p of example.payments) {
    assert.ok(open.includes(`<time>${p.at}</time><b>${p.shop}</b><span class="paid">${p.paid}</span><span class="sells">${p.sells}</span>`));
    assert.ok(quiet.includes(`<time>${p.at}</time>`));
    for (const secret of [p.shop, p.paid, p.sells, example.wallet, example.holds]) assert.ok(!quiet.includes(secret), secret);
  }
  assert.equal(quiet.replace(/<[^>]+>/g, "").split(`relay fee ${example.relayFee}`).length - 1, example.payments.length);
});
test("the example says that it is invented and uses names that nobody can own", () => {
  assert.equal(data.example.invented, true);
  assert.ok(top.indexOf("Invented example · December 29, 2026, UTC") < top.indexOf("<ol>"));
  for (const { shop } of data.example.payments) assert.match(shop, /^[a-z-]+\.example$/);
  assert.doesNotMatch(data.example.wallet, /^0x[0-9a-f]+$/i);
});
test("the relay fee in the example is the one of our real purchases", () => {
  const five = 247500000105000n, each = Number(five / 5n) / 1e18; // 0.000247500000105 BNB for five relays
  assert.ok(front.includes("0.000247500000105 BNB for five relays"));
  assert.equal(`${each.toFixed(7)} BNB`, data.example.relayFee);
});
test("the count is dated, whole and names no address", () => {
  const { count } = data;
  for (const words of ["154 wallets paid multiple sellers in 67 minutes", "From 23:09 on December 29 to 00:16 UTC on December 30, 2026", "523 wallets on Base sent 5,827 USDC transfers",
    "154 wallets paid two or more sellers. One paid 31 sellers 69 times. We cannot tell tests from customers.", "blocks 76,976,999 to 76,996,998"]) assert.ok(page.includes(words), words);
  assert.equal(count.lastBlock - count.firstBlock + 1, 20000);
  assert.ok(count.severalSellers <= count.wallets && count.wallets <= count.transfers && count.signed <= count.transfers);
  assert.ok(front.includes("154 of 523 wallets"));
  assert.match(front, /href="study.html#how-counted"/);
  assert.doesNotMatch(page + read("./shopping.json") + read("../examples/shoppers.ts").replace(/"0x[0-9a-f]{64}"/g, "").replace("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", ""), /0x[0-9a-f]{4,}/i);
  assert.doesNotMatch(page, /\{\{|<!--(open|quiet) lines/);
  assert.throws(() => fill("{{count.nothing}}", data), /no count\.nothing/);
});
test("the example and the first screen both warn about the funding wallet", () => {
  const text = top.replace(/<[^>]+>/g, "");
  assert.match(front.split("</header>")[0], /identify the funding wallet/);
  assert.equal(text.split("The seller sees the deposit label and can often match it to the wallet that funded the deposit.").length, 2);
});
test("a list is a wallet with its sellers, and a seller paid twice counts once", () => {
  const pay = (from, to) => ({ from, to, value: 1n, transaction: "t" });
  const got = shoppers([pay("a", "x"), pay("a", "x"), pay("a", "y"), pay("b", "x"), pay("c", "x"), pay("c", "x")]);
  assert.deepEqual([got.payments, got.wallets, got.several.length, got.longest.sellers.size, got.longest.payments], [6, 3, 1, 2, 3]);
  assert.deepEqual(shoppers([]), { payments: 0, wallets: 0, several: [], longest: undefined });
  const hosts = new Map([["x", new Set(["one.example"])], ["y", new Set(["two.example"])], ["z", new Set(["one.example", "two.example"])], ["w", new Set(["four.example"])]]);
  assert.deepEqual([["x", "y"], ["x", "z"], ["x", "y", "z"], ["x", "y", "z", "w"], []].map(list => shops(list, hosts)), [2, 1, 1, 2, 0]);
});
