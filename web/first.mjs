// The first screen as a visitor gets it: node web/first.mjs [390|1440], after web/build.sh with COUNTER set. Pictures go to OUT.
// Presses everything that is new there, with mouse and keyboard, with and without scripts. The counter is a pretend one. Nothing is ordered.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const home = "https://nobosslab.com/quietbill/", dist = process.env.CHECK_DIST ?? join(import.meta.dirname, "../dist"), out = process.env.OUT ?? ".";
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const status = { open: true, network: "bnb", pays: true, uses: 10, price: "0.00002 BNB", hours: 3, left: { now: 1, today: 8, ever: 90 }, examples: ["CAKE", "TWT"] };

async function visit(width, height, options = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...(width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}), ...options });
  const page = await context.newPage(), noise = [];
  page.on("pageerror", (e) => noise.push(e.message));
  page.on("console", (m) => m.type() === "error" && noise.push(m.text()));
  page.setDefaultTimeout(7500);
  await page.route("**/*", (route) => {
    const q = route.request(), u = new URL(q.url()), json = (body) => route.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } });
    if (q.method() === "GET" && q.url().startsWith(home)) return route.fulfill({ path: join(dist, u.pathname.slice("/quietbill/".length) || "index.html") });
    if (q.method() === "GET" && u.host === "counter.nobosslab.com") return u.pathname === "/live" ? json(status) : json({ at: "2026-12-28T00:00:00Z", shops: [] });
    if (q.method() === "POST" && ["bsc-dataseed.bnbchain.org", "bsc-rpc.publicnode.com"].includes(u.host) && /^eth_(chainId|getTransactionReceipt|getTransactionByHash|getBlockByNumber|call)$/.test(q.postDataJSON()?.method)) {
      return json({jsonrpc:"2.0",id:q.postDataJSON().id,result:null});
    }
    if (q.method() === "GET" && u.host === "api-v2.0xbow.io") return json({});
    noise.push(`asked ${q.method()} ${u.origin}`);
    return route.abort();
  });
  await page.goto(home);
  await page.evaluate(() => document.fonts.ready);
  if (options.javaScriptEnabled !== false) await page.locator("#start").waitFor();
  return { context, page, noise };
}
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const sizes = [[390,844],[1440,900]].filter(([w]) => !process.argv[2] || w === Number(process.argv[2]));
try {
  for (const [width, height] of sizes) {
    const { context, page, noise } = await visit(width, height);
    const shot = name => page.screenshot({path:join(out, name + "-" + width + ".png")});
    const widths = width < 500 ? [320,360,390,412,600,701] : [768,801,820,821,1000,1024,1280,1440];
    const verify = async selector => {
      for (const w of widths) {
        await page.setViewportSize({width:w,height});
        assert.equal(await overflow(page),0, w + " " + page.url());
        const cut = await page.locator(selector).evaluateAll(all => all.filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth+1 && !["LEGEND","INPUT","PRE"].includes(e.tagName) && getComputedStyle(e).display !== "inline").map(e=>e.className||e.tagName));
        assert.deepEqual(cut,[],w + " " + page.url() + " " + cut.join());
      }
      await page.setViewportSize({width,height});
    };
    const first = await page.locator("#ours").boundingBox();
    assert.ok(first.y + first.height < height);
    const intro = await page.locator("header .lead").innerText();
    assert.match(intro,/seller.*deposit label.*funding wallet/);
    assert.match(intro,/no independent audit/);
    const amounts = await page.locator(".purchase .item").allTextContents();
    assert.deepEqual(amounts.map(s => s.trim()), ["CAKE trading quote 0.02 USDT","Quoted relay fee ≈ 0.02335 USDT","Estimated total ≈ 0.04335 USDT"]);
    assert.doesNotMatch(await page.locator("header").innerText(), /2¢/);
    assert.match(await page.locator("#deposit-notice").innerText(),/memory for one day/);
    await shot("first");
    await verify("header *");
    for (const [from,to] of [[".top a","#judges"],["#start","#counter"],["#market-count","#outside"]]) {
      await page.locator(from).click();
      await page.waitForFunction(id => {const y=document.querySelector(id).getBoundingClientRect().top; return y > -5 && y < innerHeight/2;}, to);
    }
    assert.ok(await page.evaluate(()=>[...document.querySelectorAll('a[href^="#"]')].every(a => document.querySelector(a.getAttribute("href")))));
    await page.goto(home + "#actual-cost");
    await page.waitForFunction(()=>document.querySelector("#actual-cost").open);
    await page.locator("#budget-limit").fill("0.04");
    assert.match(await page.locator("#budget-result").innerText(),/over your limit/);
    await page.locator("#budget-limit").fill("0.05");
    assert.match(await page.locator("#budget-result").innerText(),/left in this budget/);
    await page.locator("#other-risks summary").click();
    await verify("header *");
    await page.locator('a[href="study.html"]').first().click();
    const list = page.locator("#list"), way=name=>list.getByRole("radio",{name});
    await list.waitFor();
    await page.evaluate(()=>document.fonts.ready);
    assert.equal(await list.locator(".papers .open li").count(),6);
    assert.ok(await way("Ordinary payment").isChecked());
    await way("Ordinary payment").focus();
    await page.keyboard.press("ArrowRight");
    assert.ok(await way("With Quiet Bill").isChecked());
    assert.notEqual(await list.locator("label").last().evaluate(e=>getComputedStyle(e).outlineStyle),"none");
    const said = await list.innerText();
    for (const word of ["swap-costs", "USDC", "0xEXAMPLE", "CAKE"]) assert.ok(!said.includes(word), word);
    assert.equal(said.split("A payment inside the pool").length-1,6);
    assert.match(await page.locator("#how-counted").innerText(),/76,976,999 to 76,996,998/);
    await page.keyboard.press("ArrowLeft");
    assert.ok(await way("Ordinary payment").isChecked());
    for (const label of ["Ordinary payment","With Quiet Bill"]) {
      await list.getByText(label).click();
      await verify("header *");
    }
    await page.evaluate(()=>scrollTo(0,0));
    await page.waitForTimeout(300);
    await shot("quiet");
    for (const [choice,answer] of [["default","Buyer stops"],["accept","Reuse allowed"],["strict","Owner stops reuse"]]) {
      await page.locator('#policy-pick [value="'+choice+'"]').check();
      await page.getByText(answer,{exact:true}).waitFor();
      assert.equal(await page.locator("#policy-label").innerText(),choice==="accept" ? "Label 1" : "No label");
    }
    await page.goto(home+"#step-4");
    const opened = n => page.locator("#step-"+n+" h3 button[aria-expanded=true]");
    await opened(4).waitFor();
    assert.ok(page.url().endsWith("walk.html#step-4"));
    await page.locator("#step-4 .line.unknown").first().waitFor();
    assert.ok(await page.locator("#step-4").getByRole("button",{name:"Ask again"}).isVisible());
    await page.locator("#step-4 details summary").first().click();
    await shot("walk");
    await verify("header *");
    for(let i=0;i<8;i++){
      if (i===0) await page.locator("#step-0 h3 button").click();
      else await page.locator("#step-"+(i-1)+" .next").click();
      await opened(i).waitFor();
      assert.equal(await page.locator('#walk h3 button[aria-expanded="true"]').count(),1);
      assert.equal(await overflow(page),0);
    }
    await page.locator("#whole").click();
    await page.waitForFunction(()=>document.querySelector("#file")?.value.includes("QB-LXRQET"));
    for (const hash of ["list","how-counted","second-shop"]) {
      await page.goto(home + "#" + hash);
      await page.waitForURL(home+"study.html#"+hash);
      assert.ok(await page.locator("#"+hash).isVisible());
    }
    assert.deepEqual(noise,[]);
    await context.close();
    for (const javaScriptEnabled of [false,true]) {
      const still=await visit(width,height,{javaScriptEnabled,reducedMotion:"reduce"});
      await still.page.goto(home+"study.html");
      await still.page.locator("#list").getByText("With Quiet Bill").click();
      assert.equal(await still.page.locator("#list .papers .quiet").isVisible(),true);
      assert.equal(await still.page.locator("#list .papers .open").isVisible(),false);
      assert.equal(await still.page.locator("#list .papers .quiet").evaluate(e=>getComputedStyle(e).animationName),"none");
      assert.deepEqual(still.noise,[]);
      await still.context.close();
    }
    console.log(width,"front page, keyboard, receipt links, privacy, budget, 8 slips, unknown results, legacy links, no JS and reduced motion passed at widths",widths);
  }
} finally { await browser.close(); }
