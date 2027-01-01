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

test("the total checker uses the recorded quote and the same one-wei cutoff as a new payment", async () => {
  const {evaluate, examples} = await import("./budget.ts");
  const {formatUnits} = await import("viem");
  const log = read("../examples/agent.md");
  assert(log.includes('"relayerFee": "' + examples[0].fee + ' USDT"'));
  for(const sample of examples) {
    const no = evaluate(sample, sample.caps[0]), yes = evaluate(sample, sample.caps[1]);
    assert.equal(no.fits, false);
    assert.equal(yes.fits, true);
    assert.match(yes.flags,/--max-total/);
    const exact = evaluate(sample, formatUnits(no.total,18));
    assert.equal(exact.fits,true);
    assert.equal(evaluate(sample, formatUnits(no.total - 1n,18)).fits,false);
    for(const input of ["", "0.", "1e2", ".05", "-0.2", "0.00 BNB", "0.0000000000000000001", "3 4"]) {
      const bad = evaluate(sample,input);
      assert.equal(bad.fits,null);
      assert.equal(bad.flags,"");
    }
  }
});

test("observed orders are the denominator for both paid samples", async () => {
  const {evaluate, examples} = await import("./budget.ts");
  const {formatUnits} = await import("viem");
  const totals = examples.map(sample=>evaluate(sample,sample.caps[0]).total);
  const five = 3n * totals[1] + 2n * totals[2];
  const passes = 6n * totals[3];
  assert.equal(formatUnits(five / 5n,18),"0.001129500000021");
  assert.equal(formatUnits(passes,18),"0.000417000000126");
  assert.equal(formatUnits(passes / 8n,18),"0.00005212500001575");
  const grid = read("./index.html").split('<div class="budget-grid"')[1].split('</div>')[0];
  assert.equal(grid.match(/<i\b/g).length,60);
  assert.equal(grid.match(/class="used"/g).length,8);
});

test("the second shop sees a shared label only with explicit consent and no owner ban", async () => {
  const { secondShop } = await import("./budget.ts");
  const steps = ["default","accept","strict","accept","default"].map(secondShop);
  assert.deepEqual(steps.map(step=>step.linked),[false,true,false,true,false]);
  assert.match(steps[0].detail,/permission/);
  assert.match(steps[1].detail,/--link/);
  assert.match(steps[2].detail,/Even with --link/);
  const html = read("./study.html");
  assert.match(html,/oneSellerPerDeposit": true/);
  assert.match(html,/simulated funds/);
  assert.match(html,/sharing a web origin or a payee/);
  assert.equal((html.match(/name="consent"/g)||[]).length,3);
});
