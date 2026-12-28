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
    const node = "https://bsc-dataseed.bnbchain.org/**", reads = [];
    let offline = false;
    const blockWrites = async route => {
      const q = route.request();
      if (q.method() === "OPTIONS") return route.continue();
      const request = q.postDataJSON();
      reads.push(request.method);
      if (offline || !["eth_chainId","eth_getTransactionReceipt"].includes(request.method)) return route.abort();
      return route.continue();
    };
    await page.route(node, blockWrites);
    await page.locator("#seller-outcomes").click();
    const panel = page.locator("#withdrawal"), info = page.locator("#withdrawal-result");
    assert.ok(await panel.evaluate(el => el.open));
    assert.deepEqual(reads,[]);
    const check = page.locator("#withdrawal-check");
    await check.click();
    await page.locator("#withdrawal-check:enabled").waitFor();
    assert.match(await info.innerText(),/Amounts match in block 141,493,732.*0\.00119213 BNB.*0\.00113 BNB.*0\.00006213 BNB/);
    assert.deepEqual(reads,["eth_chainId","eth_getTransactionReceipt"]);
    assert.ok((await panel.innerText()).includes("cannot tie the withdrawal"));
    const contrast = await panel.locator("dd").evaluateAll(items => {
      const light = s => s.match(/\d+/g).slice(0,3).map(Number).map(c=>c/255)
        .map(c=>c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4)).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
      return items.map(el=>(light(getComputedStyle(el).color)+.05)/(light(getComputedStyle(el.parentElement).backgroundColor)+.05));
    });
    assert.equal(contrast.length,3);
    assert.ok(contrast.every(t => t >= 4.5));
    await panel.evaluate(el => el.scrollIntoView({block:"start",behavior:"instant"}));
    await page.screenshot({path:folder + "/withdrawal"+width+".png"});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
    offline = true;
    await check.click();
    await page.locator("#withdrawal-check:enabled").waitFor();
    assert.match(await info.innerText(),/unconfirmed/);
    assert.equal(reads.at(-1),"eth_chainId");
    await page.unroute(node,blockWrites);
    await panel.locator("summary").click();
    console.log("Withdrawal",width,"amounts agree, no wallet, no writes, offline state unconfirmed");
    const sample = page.locator("#street details").first();
    await sample.locator("summary").click();
    await sample.locator(".copy").click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),await sample.locator("code").first().innerText());
    assert.match(await sample.locator("code").innerText(),/^quietbill quote 'https:.*' --data '.*' (?:--payee 0x[a-fA-F0-9]{40} )?--uses [1-9]\d*$/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
    const localCommand = await sample.locator("code").innerText();
    await page.check("#street-npx");
    assert.equal(await sample.locator("code").innerText(),"npx github:nobosslab/"+localCommand);
    await page.uncheck("#street-npx");
    assert.equal(await sample.locator("code").innerText(),localCommand);
    assert.equal(await page.locator("#street a[href]:not([href^='https://github.com/']):not([href^='https://bscscan.com/'])").count(),0);
    await page.locator("#model-proof").click();
    await page.locator("#result .stamp").waitFor({timeout:90000});
    console.log("Receipt", width, await page.locator("#result .stamp").textContent());
    await page.locator("#result").screenshot({path:folder + "/receipt"+width+".png"});
    assert.match(await page.textContent("#result"),/QB-6NQQXV/);
    assert.equal(await page.locator("#result .stamp").textContent(),"Paid");
    for (const where of ["#model", "#check", "#result"])
      assert.match(await page.locator(where + ' a[href="#lookup"]').first().innerText(),/December 23/);
    // Recorded costs stay with the recorded bill. The next visitor may use a pass.
    const last = { at: 1798308131, text: "CAKE", goods: "Sample", steps: [{step:"goods",ms:30118}],
      fee: "0.000049500000021 BNB", receipt: {bill: {price:"0.00002 BNB", uses:10}} };
    const status = {open:true, network:"bnb", pays:true, uses:10, price:"0.00002 BNB", hours:3,
      left:{now:1}, examples:["CAKE"], last};
    await page.route("**/live", r=>r.fulfill({ json:status, headers:{"access-control-allow-origin":"*"} }));
    await page.reload();
    await page.locator("#d-cost").waitFor();
    assert.match(await page.innerText("#next-mode"), /New payment/);
    assert.match(await page.innerText("#d-cost"), /0\.0000695 BNB.*0\.00000695 BNB.*only if all 10/);
    assert.match(await page.innerText("#d-when"), /Dec 26 replay.*18:02 UTC/);
    assert.ok(await page.evaluate(()=>document.querySelector("#d-when").getBoundingClientRect().bottom <= document.querySelector("#d-goods").getBoundingClientRect().top));
    Object.assign(status, {pays:false, pass:{left:4,of:10}});
    await page.reload();
    await page.locator("#d-when").waitFor();
    assert.match(await page.innerText("#next-mode"), /Pass · 4 left/);
    assert.equal(await page.innerText("#buy"), "Use the pass");
    // A later payment can come on another day and have another price.
    Object.assign(last, { at:1798394531, fee:"0.00003 BNB", receipt:{bill:{price:"0.00001 BNB",uses:2}} });
    await page.reload();
    await page.locator("#d-cost").waitFor();
    assert.match(await page.innerText("#d-when"), /Dec 27 replay/);
    assert.match(await page.innerText("#d-cost"), /0\.00004 BNB.*0\.00002 BNB.*all 2/);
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
