// Compare the three sentences with the two copies described by src/buy.ts and MANUAL.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");

test("separate what the buyer, seller and a chain observer learn", () => {
  const page = read("./index.html");
  const customer = page.split('<template id="quote-comparison">')[1].split('id="rival"')[0];
  const lines = customer.match(/<div class="readers">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(lines, "Missing three reader lines");
  const text = [...lines.matchAll(/<p>(.*?)<\/p>/g)].map(m => m[1].replace(/<\/?strong>/g, ""));
  assert.equal(text.length, 3);
  assert.match(text[0], /buyer’s copy.*wallet.*shop’s address.*price/);
  assert.ok(read("../MANUAL.md").includes(text[1]));
  assert.match(text[1], /seller sees the deposit label and can often match it to the wallet that funded the deposit/);
  assert.match(text[2], /rival.*pool, relayer, fee and time on BNB Chain.*without the price or either wallet/);
  assert.match(customer, /one-time address and omits the buyer’s wallet/);
  assert.match(customer, /past customer’s wallet/);
  assert.doesNotMatch(customer, /<h3>Buyer and seller<\/h3>/);
});
