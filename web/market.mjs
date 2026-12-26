// CHECK_URL should serve dist/ built with COUNTER set. Read-only browser smoke test.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const browser = await chromium.launch({executablePath:process.env.CHROME || undefined});
const url = process.env.CHECK_URL ?? "http://127.0.0.1:8080/";
const folder = process.env.OUT ?? ".";
try {
  for (const width of [390,1280]) {
    const page = await browser.newPage({viewport:{width,height:width < 400 ? 780 : 920},permissions:["clipboard-read","clipboard-write"]});
    const errors = [], orders = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("https://counter.nobosslab.com/**", async route => {
      if (route.request().method() !== "GET") { orders.push(route.request().method()); return route.abort(); }
      return route.continue();
    });
    const paid = page.locator('#street a[href^="https://bscscan.com/tx/"]');
    await page.goto(url);
    await page.waitForFunction(()=>document.getElementById("street-note").textContent.startsWith("Checked"));
    const open = Number(await page.locator("#street-open").textContent());
    console.log("Shops",width,await page.textContent("#market-count"), await page.textContent("#street-note"));
    assert.equal(await paid.count(),5);
    assert.deepEqual(await paid.allTextContents(), ["We paid 0.001 BNB","We paid 0.001 BNB","We paid 0.001 BNB","We paid 0.0012 BNB","We paid 0.0012 BNB"]);
    assert.ok(open > 0);
    assert.equal(await page.locator("#street details").count(),open);
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:folder + "/home"+width+".png"});
    await page.locator("#market-count").click();
    await page.screenshot({path:folder + "/shops"+width+".png"});
    const sample = page.locator("#street details").first();
    await sample.locator("summary").click();
    await sample.locator(".copy").click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),await sample.locator("code").first().innerText());
    assert.match(await sample.locator("code").innerText(),/^quietbill buy 'https:.*' --data '/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
    assert.equal(await page.locator("#street a[href]:not([href^='https://github.com/']):not([href^='https://bscscan.com/'])").count(),0);
    await page.locator("#model-proof").click();
    await page.locator("#result .stamp").waitFor({timeout:90000});
    console.log("Receipt", width, await page.locator("#result .stamp").textContent());
    await page.locator("#result").screenshot({path:folder + "/receipt"+width+".png"});
    assert.match(await page.textContent("#result"),/QB-6NQQXV/);
    assert.equal(await page.locator("#result .stamp").textContent(),"Paid");
    await page.route("**/shops.json",r=>r.fulfill({ json:{ shops:[],at:new Date().toISOString() } }));
    await page.reload();
    await page.waitForFunction(()=>document.getElementById("street-note").textContent.includes("unavailable"));
    assert.equal(await paid.count(),5);
    assert.equal(await page.locator("#street .copy").count(),0);
    assert.deepEqual(orders,[]);
    assert.deepEqual(errors,[]);
    console.log("Passed",width,"including missing directory and no demo orders");
    await page.close();
  }
} finally { await browser.close(); }
