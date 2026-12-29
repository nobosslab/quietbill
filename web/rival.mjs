// Read-only browser check. Like walk.mjs, show local files at the origin the counter accepts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const bill = JSON.parse(readFileSync(new URL("./agent-receipt.json", import.meta.url), "utf8"));

// Check the viewport without Playwright scrolling either card into view for us.
export async function visibleCards(page, paid) {
  const view = await page.evaluate(async () => {
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const box = s => document.querySelector(s)?.getBoundingClientRect().toJSON();
    return {
      first: box("#result .customer h3"), second: box("#result .rival h3"), editor: box("#go"),
      stamp: document.querySelector("#result .stamp")?.innerText, width: innerWidth, height: innerHeight,
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
  assert.ok(view.first && view.second, "First tap must show both receipt cards");
  for (const rect of [view.first, view.second]) {
    assert.ok(rect.height > 0 && rect.top >= 0 && rect.bottom < view.height, JSON.stringify(view));
  }
  if (view.width <= 860) assert.ok(view.editor.bottom < 0, "The phone stopped on Check it");
  assert.equal(view.stamp, paid ? "Paid" : undefined);
  assert.equal(view.overflow, 0);
}

// Also usable with a plain Chrome DevTools session. The old plain text hash has no href.
export async function compare(page) {
  const view = await page.evaluate(() => {
    const result = document.querySelector("#result");
    const box = s => result.querySelector(s)?.getBoundingClientRect().toJSON();
    return {
      stamp: result.querySelector(".stamp")?.innerText,
      link: result.querySelector(".line a")?.href,
      links: [...result.querySelectorAll(".comparison a[href^='https://bscscan.com/tx/']")].map(a => [a.textContent, a.href]),
      left: result.querySelector(".customer")?.textContent, right: result.querySelector(".rival")?.innerText,
      reply: result.querySelector(".customer .answer")?.innerText,
      logged: result.querySelector(".customer .logged")?.innerText,
      readers: [...result.querySelectorAll(".customer .readers p")].map(p => p.innerText),
      notes: result.querySelector(".comparison")?.innerText, proof: result.querySelector(".proof")?.textContent,
      buyer: box(".customer"), rival: box(".rival"), width: innerWidth,
      overflow: document.documentElement.scrollWidth - innerWidth,
      passed: result.querySelectorAll(".line.pass").length,
    };
  });
  const href = "https://bscscan.com/tx/" + bill.transaction;
  assert.equal(view.stamp, "Paid");
  assert.equal(view.link, href);
  assert.equal(view.passed, 12);
  assert.deepEqual(view.links, [[bill.transaction, href], [bill.transaction, href]]);
  assert.match(view.left, /0\.04335 USDT/);
  assert.match(view.left, /delivery or accuracy/);
  assert.match(view.reply, /Cake: 1\.5132 USDT\s+Block 141413213, 13:03:26 UTC/);
  assert.ok(view.logged.includes(bill.bill.number) && view.logged.includes(bill.bill.price));
  assert.equal(view.readers.length, 3);
  assert.match(view.readers[0], /buyer.*wallet.*price/);
  assert.match(view.readers[1], /seller sees the deposit label and can often match it to the wallet that funded the deposit/);
  assert.match(view.readers[2], /rival.*BNB Chain.*without the price or either wallet/);
  assert.ok(view.proof.includes(bill.bill.request.tag) && view.proof.includes(bill.notes[0].commitment));
  for (const word of [bill.bill.number, bill.bill.price, bill.owner.wallet, bill.bill.payee, bill.payer, bill.notes[0].label]) {
    assert.ok(view.left.includes(word), word);
    assert.ok(!view.right.toLowerCase().includes(word.toLowerCase()), word);
  }
  for (const word of ["What a rival sees", "141,413,205", "13:03:23 UTC", "Not shown", "0.023202706415500885 ppUSDT", "0.0000421345 BNB",
    "0x9e2f1b234953f46c6091636290e9035618ea3c07", bill.pool.poolAddress, bill.bill.token])
    assert.ok(view.right.toLowerCase().includes(word.toLowerCase()), word);
  assert.match(view.notes, /68 of 83/);
  assert.match(view.notes, /December 23/);
  assert.match(view.notes, /16 minutes and 36 seconds/);
  assert.equal(view.overflow, 0);
  if (view.width <= 860) assert.ok(view.buyer.bottom <= view.rival.top);
  else assert.ok(view.buyer.right <= view.rival.left && view.buyer.top === view.rival.top);
}

if (import.meta.main) {
  const home = "https://nobosslab.com/quietbill/";
  const dist = process.env.CHECK_DIST ?? join(import.meta.dirname, "../dist");
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  try {
    for (const width of [390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 }, isMobile: width === 390, hasTouch: width === 390 });
      const errors = [], reads = [];
      let missingBlock = false;
      page.on("pageerror", e => errors.push(e.message));
      page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
      await page.route("**/*", route => {
        const q = route.request();
        if (q.method() === "GET" && q.url().startsWith(home)) {
          const file = new URL(q.url()).pathname.slice("/quietbill/".length) || "index.html";
          if (!/^(?:fonts\/)?[\w-]+\.[\w]+$/.test(file)) return route.fulfill({ status: 404, body: "" });
          return route.fulfill({ path: join(dist, file) });
        }
        if (["GET", "OPTIONS"].includes(q.method())) return route.continue();
        const node = ["https://bsc-dataseed.bnbchain.org/", "https://bsc-rpc.publicnode.com/"].includes(q.url());
        const method = node && q.postDataJSON()?.method;
        if (!["eth_chainId", "eth_call", "eth_getTransactionReceipt", "eth_getTransactionByHash", "eth_getBlockByNumber"].includes(method)) {
          errors.push("Unexpected request");
          return route.abort();
        }
        const request = q.postDataJSON();
        reads.push(request);
        if (missingBlock && method === "eth_getBlockByNumber") return route.fulfill({
          json: { jsonrpc: "2.0", id: request.id, result: null }, headers: { "access-control-allow-origin": "*" },
        });
        return route.continue();
      });
      let release;
      const fileReady = new Promise(resolve => { release = resolve; });
      await page.route(home + "agent-receipt.json", async route => {
        await fileReady;
        await route.fallback();
      }, { times: 1 });
      await page.goto(home);
      if (width === 390) await page.locator("#ours").tap();
      else await page.locator("#ours").click();
      try { await visibleCards(page, false); } finally { release(); }
      await page.locator("#result .stamp").waitFor();
      if (await page.locator("#result .rival").count()) await page.locator("#result .rival .bill").waitFor();
      await visibleCards(page, true);
      await compare(page);
      assert.ok(reads.some(r => r.method === "eth_getTransactionByHash" && r.params[0] === bill.transaction));
      assert.ok(reads.some(r => r.method === "eth_getBlockByNumber" && BigInt(r.params[0]) === 141413205n));
      if (process.env.OUT) await page.screenshot({ path: process.env.OUT + "/receipt-" + width + ".png" });
      if (width === 390) {
        await page.locator(".fields summary").tap();
        assert.ok((await page.locator(".fields .bill").innerText()).includes(bill.owner.wallet));
        await page.locator(".fields summary").tap();
        await page.locator(".jump").tap();
        await page.waitForFunction(() => document.getElementById("rival").getBoundingClientRect().top < 25);
        await page.goBack();
        await page.waitForURL(home + "#result");
        await visibleCards(page, true);
      }
      await page.locator(".rival summary").click();
      assert.match(await page.locator(".rival details").innerText(), /3,620 bytes/);
      for (const trick of ["amount", "text"]) {
        await page.locator('[data-forge="' + trick + '"]').click();
        await page.locator(".stamp.fail").waitFor();
        assert.equal(await page.locator(".rival").count(), 0);
        assert.equal(await page.locator("#result .answer").count(), 0);
        assert.equal(await page.locator(".stamp").innerText(), "Do not trust");
      }
      await page.locator("#sample").click();
      await page.locator(".rival .bill").waitFor();
      await compare(page);
      await page.locator("#file").fill("{");
      assert.equal(await page.locator("#result .stamp, .comparison").count(), 0);
      await page.locator("#go").click();
      assert.match(await page.locator("#result").innerText(), /not valid JSON/);
      missingBlock = true;
      await page.locator("#model-proof").click();
      await page.locator(".rival button").waitFor();
      assert.equal(await page.locator(".stamp").innerText(), "Paid");
      assert.doesNotMatch(await page.locator(".rival").innerText(), /141,413,205|Not shown/);
      missingBlock = false;
      await page.locator(".rival button").click();
      await page.locator(".rival .bill").waitFor();
      await compare(page);
      await page.locator("#whole").evaluate(button => button.click());
      await page.locator("#result .bill").filter({ hasText: "QB-LXRQET" }).waitFor();
      assert.equal(await page.locator(".stamp").innerText(), "Paid");
      assert.equal(await page.locator(".rival").count(), 0);
      assert.equal(await page.locator("#result .answer").count(), 0);
      assert.match(await page.locator("#result .line a").getAttribute("href"), /\/tx\/0xa743ad60/);
      assert.deepEqual(errors, []);
      console.log(width, "comparison, changes, reset, invalid input, missing block, retry and earlier receipt passed");
      await page.close();
    }
  } finally { await browser.close(); }
}
