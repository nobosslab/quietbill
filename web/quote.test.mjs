// Keep the shop's exact reply in sync with the paid buy call. No network or purchase.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");

test("the receipt shows the paid CAKE request and the shop's full answer from our log", () => {
  const receipt = JSON.parse(read("./agent-receipt.json"));
  const log = read("../examples/agent.md");
  const card = read("./index.html").split('<template id="quote-comparison">')[1].split("</template>")[0];
  const answer = card.match(/<pre class="answer"[^>]*>([\s\S]+?)<\/pre>/);
  assert.ok(answer, "Missing shop reply on the receipt");
  const calls = log.split("```");
  const i = calls.findIndex(part => part.includes(receipt.transaction) && part.includes('"paid": true'));
  assert.ok(i >= 3);
  const request = JSON.parse(calls[i - 2].trim().replace(/^buy /, ""));
  const goods = JSON.parse(calls[i]);
  assert.equal(request.data, "CAKE");
  assert.equal(request.url, "https://shop.nobosslab.com/quotes");
  assert.equal(request.max, receipt.bill.price);
  assert.equal(goods.price, receipt.bill.price);
  assert.equal(goods.transaction, receipt.transaction);
  assert.ok(goods.receipt.includes("/" + receipt.bill.number + "-"));
  const at = new Date(receipt.bill.issuedAt * 1000).toISOString().replace(".000Z", "Z");
  assert.ok(calls[i - 3].includes("**" + at.slice(11, 19) + "**"));
  assert.ok(card.includes('datetime="' + at + '"') && card.includes("13:03:12 UTC on December 25, 2026"));
  assert.ok(card.includes("<strong>" + request.data + "</strong>"));
  assert.equal(answer[1], goods.text);
  assert.ok(card.includes("examples/agent.md#what-it-did") && card.includes("cannot confirm delivery or accuracy"));
  assert.doesNotMatch(card, /~\/|\.goods|\.receipt\.json/);
});
