// The first screen as a visitor gets it: node web/first.mjs [390|1440], after web/build.sh with COUNTER set. Pictures go to OUT.
// Presses everything that is new there, with mouse and keyboard, with and without scripts. The counter is a pretend one. Nothing is ordered.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const home = "https://nobosslab.com/quietbill/", dist = process.env.CHECK_DIST ?? join(import.meta.dirname, "../dist"), out = process.env.OUT ?? ".";
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const warning = "The seller sees the deposit label and can often match it to the wallet that funded the deposit.";
const status = { open: true, network: "bnb", pays: true, uses: 10, price: "0.00002 BNB", hours: 3, left: { now: 1, today: 8, ever: 90 }, examples: ["CAKE", "TWT"] };

async function visit(width, height, options = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...(width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}), ...options });
  const page = await context.newPage(), noise = [];
  page.on("pageerror", (e) => noise.push(e.message));
  page.on("console", (m) => m.type() === "error" && noise.push(m.text()));
  await page.route("**/*", (route) => {
    const q = route.request(), u = new URL(q.url()), json = (body) => route.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } });
    if (q.method() === "GET" && q.url().startsWith(home)) return route.fulfill({ path: join(dist, u.pathname.slice("/quietbill/".length) || "index.html") });
    if (q.method() === "GET" && u.host === "counter.nobosslab.com") return u.pathname === "/live" ? json(status) : json({ at: "2026-12-28T00:00:00Z", shops: [] });
    noise.push(`asked ${q.method()} ${u.origin}`);
    return route.abort();
  });
  await page.goto(home);
  await page.evaluate(() => document.fonts.ready);
  if (options.javaScriptEnabled !== false) await page.locator("#start").waitFor();
  return { context, page, noise };
}
const seen = (page) => page.evaluate(() => {
  const shown = (e) => getComputedStyle(e).visibility === "visible" && e.getClientRects().length > 0, box = (s) => document.querySelector(s).getBoundingClientRect();
  return {
    open: [...document.querySelectorAll("#list .open")].filter(shown).length, quiet: [...document.querySelectorAll("#list .quiet")].filter(shown).length,
    overflow: document.documentElement.scrollWidth - innerWidth, list: [box("#list").top, box("#list").bottom], rows: box("#list ol").top, switch: box("#list fieldset").bottom,
    start: box("#start").bottom, count: box("#count h2").bottom, text: box("#count > p").bottom, judges: box(".top a").bottom,
  };
});

try {
  for (const [width, height] of [[390, 844], [1440, 900]].filter(([w]) => !process.argv[2] || w === Number(process.argv[2]))) {
    const { context, page, noise } = await visit(width, height), list = page.locator("#list"), way = (name) => list.getByRole("radio", { name });
    const shot = (name) => page.waitForTimeout(350).then(() => page.screenshot({ path: join(out, `${name}-${width}.png`) }));
    let now = await seen(page);
    console.log(width, JSON.stringify(now));
    assert.deepEqual([now.open, now.quiet, now.overflow], [3, 0, 0], "the ordinary way comes first");
    assert.ok(now.judges < height && now.switch < height && now.rows < height, "the list begins on the first screen");
    assert.ok(now.list[1] < height, "the list ends on the first screen");
    assert.ok(now.start < height, "the way to the counter is there too");
    if (width > 1000) assert.ok(now.count < height && now.text < height, "and so is the count");
    assert.equal(await page.locator("#list .papers .open li").count(), 6);
    await shot("first");
    assert.equal(await page.locator(":is(header,#counter) p").filter({ hasText: warning, visible: true }).count(), 1, "one warning before the first purchase");

    if (width < 500) await list.getByText("With Quiet Bill").tap(); else await list.getByText("With Quiet Bill").click();
    now = await seen(page);
    console.log(width, "quiet", JSON.stringify(now));
    assert.deepEqual([now.open, now.quiet, now.overflow], [0, 3, 0], "one press shows the pool's record");
    const said = await list.innerText();
    for (const word of ["swap-costs", "USDC", "0xEXAMPLE", "CAKE"]) assert.ok(!said.includes(word), word);
    assert.equal(said.split("A payment inside the pool").length - 1, 6);
    assert.ok(said.includes(warning) && said.includes("Still public") && said.includes("can guess"));
    await shot("quiet");

    // Tab reaches the switch, the arrows turn it.
    await page.evaluate(() => { scrollTo(0, 0); document.activeElement?.blur(); });
    assert.deepEqual(await page.locator(".lead a").evaluateAll((l) => l.map((a) => a.getAttribute("href"))), ["https://docs.privacypools.com", "#lookup"]);
    await page.locator(".lead a").last().focus();
    await page.keyboard.press("Tab");
    assert.ok(await way("With Quiet Bill").evaluate((e) => e === document.activeElement), "the switch is the next stop");
    assert.notEqual(await list.locator("label").last().evaluate((e) => getComputedStyle(e).outlineStyle), "none", "and one sees it");
    await page.keyboard.press("ArrowLeft");
    assert.equal((await seen(page)).open, 3);
    assert.ok(await way("Ordinary payment").isChecked());
    await page.keyboard.press("ArrowRight");
    assert.equal((await seen(page)).quiet, 3);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("href")), "#lookup");
    for (const to of ["#lookup", "#soon"]) {
      await list.locator(`a[href="${to}"]`).click();
      await page.waitForFunction((id) => { const b = document.querySelector(id).getBoundingClientRect(); return b.top >= 0 && b.top < innerHeight / 2; }, to);
    }
    await page.locator("#how-counted summary").click();
    const method = await page.locator("#how-counted").innerText();
    assert.match(method, /76,976,999 to 76,996,998/);
    assert.doesNotMatch(method, /0x[0-9a-f]{4}/i);
    await page.locator("#count").evaluate((e) => e.scrollIntoView({ block: "start" }));
    await shot("method");
    await page.locator("#how-counted summary").click();

    // The old ways in go on working.
    for (const [from, to] of [[".top a", "#judges"], ["#start", "#counter"], ["#market-count", "#outside"]]) {
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator(from).click();
      await page.waitForFunction((id) => { const b = document.querySelector(id).getBoundingClientRect(); return b.top > -5 && b.top < innerHeight / 2; }, to);
    }
    await page.locator("#counter").evaluate((e) => e.scrollIntoView());
    await shot("counter");
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')].every((a) => document.querySelector(a.getAttribute("href")))));
    assert.ok(await page.evaluate(() => { const at = (id) => document.querySelector(id).offsetTop; return at("header") < at("#counter") && at("#counter") < at("#judges") && at("#judges") < at("#film"); }));
    assert.deepEqual(noise, []);
    await context.close();

    // The switch needs no script. A visitor who wants no motion gets none.
    const plain = await visit(width, height, { javaScriptEnabled: false, reducedMotion: "reduce" });
    await plain.page.locator("#list").getByText("With Quiet Bill").click();
    assert.equal(await plain.page.locator("#list .papers .quiet").isVisible(), true);
    assert.equal(await plain.page.locator("#list .papers .open").isVisible(), false);
    await plain.context.close();
    const still = await visit(width, height, { reducedMotion: "reduce" });
    assert.equal(await still.page.locator("#list .papers .open").evaluate((e) => getComputedStyle(e).animationName), "none");
    for (const w of width < 500 ? [320, 360, 412, 600, 701] : [768, 801, 1000, 1024, 1280]) for (const name of ["Ordinary payment", "With Quiet Bill"]) {
      await still.page.setViewportSize({ width: w, height });
      await still.page.locator("#list").getByText(name).click();
      const cut = await still.page.evaluate(() => [...document.querySelectorAll("header *")].filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1 && !["LEGEND", "INPUT"].includes(e.tagName) && getComputedStyle(e).display !== "inline").map((e) => e.className || e.tagName));
      assert.deepEqual([(await seen(still.page)).overflow, cut], [0, []], `${w} ${name}`);
      await still.page.evaluate(() => scrollTo(0, 0));
      if (name !== "Ordinary payment" || [320, 768, 1024].includes(w)) await still.page.screenshot({ path: join(out, `w${w}-${name === "Ordinary payment" ? "first" : "quiet"}.png`) });
    }
    assert.deepEqual(still.noise, []);
    await still.context.close();
    console.log(width, "first screen, switch by hand and by keyboard, links, method, no script, no motion, other widths passed");
  }
} finally { await browser.close(); }
