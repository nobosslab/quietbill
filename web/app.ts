import { mountBudget } from "./budget.ts";
// The checker of the page and the live counter. All rules live in ../src/check.ts, the same file the command line uses. The slips are in steps.ts.
import { check } from "../src/check.ts";
import type { Result } from "../src/check.ts";
import type { Receipt } from "../src/bill.ts";
import { EXPLORER, symbolOf, TOKENS, units } from "../src/chain.ts";
import { el, lineOf, readArchive, mountCount } from "./steps.ts";
import { ourQuote, publicRecord } from "./rival.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const file = $<HTMLTextAreaElement>("file"), result = $("result"), go = $<HTMLButtonElement>("go"), forge = $("forge");
const waiting = result.querySelector<HTMLElement>(".waiting")!;
waiting.remove();
waiting.classList.add("comparison");
const narrow = matchMedia("(max-width:860px)");
/** Only a good receipt can be forged for the show, and every try starts from it again. */
let good = "";
let turn = 0;

const explorer = (hash: string) => Object.assign(el("a", "explorer", hash), {
  href: EXPLORER + hash, title: "Open this transaction on BscScan", referrerPolicy: "no-referrer",
});
const timeOf = (seconds: number) => new Date(seconds * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC");

function rows(box: Element, values: readonly (readonly [string, string | HTMLElement])[]) {
  for (const [label, value] of values) {
    const field = el("span", label === "Shop price" ? "price" : "");
    field.append(value);
    box.append(el("b", "", label), field);
  }
}

// A slow or missing block must never change the receipt verdict. Each check owns its own box.
async function readPublic(box: HTMLElement, r: Receipt) {
  box.replaceChildren(el("p", "", "Reading this transaction and its block from BNB Chain…"));
  try {
    const data = publicRecord(r, await readArchive(r.transaction));
    if (!data) throw Error("No matching record");
    const facts = el("div", "bill"), details = el("details");
    rows(facts, [
      ["BscScan", explorer(data.transaction)],
      ["Block", data.block.toLocaleString("en-US")],
      ["Paid at", timeOf(data.at)],
      ["Shop price", "Not shown"],
      ["BNB sent", units(data.value, TOKENS.BNB.id)],
      ["Relay fee", units(data.fee, data.asset)],
      ["From · relayer", data.from],
      ["To · pool", data.to],
      ["Token · ppUSDT", data.asset],
      ["Gas paid", units(data.gas, TOKENS.BNB.id)],
      ["Sealed notes", `${data.spent} spent, ${data.made} created`],
    ]);
    const match = el("div", "proof");
    rows(match, [["Public tag", data.tag], ["Sealed note", data.sealed]]);
    details.append(el("summary", "", "How we matched the payment"),
      el("p", "", "The pool recorded these two numbers. They match the bill’s tag and the receipt’s sealed note. Anyone with our file can make that link."), match,
      el("p", "", `We checked the addresses and searched ${data.bytes.toLocaleString("en-US")} bytes of call data and events for the missing values. This checks only what appears directly.`));
    box.replaceChildren(el("p", "", "Live from BNB Chain. The payment omits the bill number, text, price, both wallets, one-time address and deposit label."), facts,
      el("p", "", "The relayer sent this transaction and paid for gas. The pool paid the relay fee in ppUSDT shares."), details);
  } catch {
    const retry = Object.assign(el("button", "dark", "Read the public record again"), { type: "button", onclick: () => void readPublic(box, r) });
    box.replaceChildren(el("p", "", "Public record unavailable. The receipt passed, but we couldn’t confirm the extra details with BNB Chain."), retry);
  }
}

function comparison(r: Receipt, stamp: HTMLElement) {
  const pair = $<HTMLTemplateElement>("quote-comparison").content.firstElementChild!.cloneNode(true) as HTMLElement;
  pair.querySelector(".customer")!.prepend(stamp);
  pair.querySelector(".logged .number")!.textContent = r.bill.number;
  pair.querySelector(".logged .cost")!.textContent = r.bill.price;
  rows(pair.querySelector(".customer .bill")!, [
    ["BscScan", explorer(r.transaction)],
    ["Bill", r.bill.number],
    ["Issued at", timeOf(r.bill.issuedAt)],
    ["Shop price", r.bill.price],
    ["In shares", units(r.bill.amount, r.bill.token)],
    ["Quoted relay fee", "About 0.02335 USDT"],
    ["Estimated total", "About 0.04335 USDT"],
    ["Seller", r.bill.payee],
    ["Payer address", r.payer],
    ["Buyer’s wallet", r.owner!.wallet],
    ["Deposit label", r.notes[0]!.label],
  ]);
  pair.querySelector<HTMLDetailsElement>(".fields")!.open = !narrow.matches;
  pair.querySelector(".description")!.append(el("p", "", r.bill.text));
  void readPublic(pair.querySelector<HTMLElement>(".record")!, r);
  return pair;
}

function show(r: Result, copy: boolean) {
  const state = r.ok ? "pass" : r.lines.some((l) => l.state === "fail") ? "fail" : "unknown";
  const stamp = el("div", `stamp ${state}`, { pass: "Paid", fail: "Do not trust", unknown: "Not checked to the end" }[state]);
  const parts: HTMLElement[] = [stamp];
  const quote = !copy && r.ok && r.receipt && ourQuote(r.receipt);
  if (copy) parts.push(el("p", "context", "This check uses a private copy of BNB Chain with simulated money."));
  if (r.ok && !copy && r.receipt && r.receipt.transaction === shownReceipt?.transaction && symbolOf(r.receipt.bill.token) === "BNB") {
    const context = el("p", "context", "This is our BNB counter receipt. ");
    const compare = Object.assign(el("button", "dark", "Compare our separate USDT purchase"), { type: "button", onclick: () => void sample() });
    context.append(compare);
    parts.push(context);
  }
  if (r.receipt && !quote) {
    const { bill, payer, owner } = r.receipt, head = el("div", "bill");
    rows(head, [["Bill", bill.number], ["For", bill.text], ["Amount", symbolOf(bill.token) === "BNB" ? bill.price : `${bill.price} (${units(bill.amount, bill.token)})`], ["Payee", bill.payee], ["Payer", payer], ...(owner ? [["Buyer's wallet", owner.wallet] as const] : [])]);
    parts.push(head);
    if (r.ok) {
      const notice = el("p", "whose", "The buyer’s copy includes a wallet signature. The seller’s copy omits it. The seller can often trace the deposit to its funding wallet. The buyer and the depositor can be different people. ");
      notice.append(anchor("#lookup", "How we checked our December 23 payment."));
      parts.push(notice);
    }
    if (r.ok && r.payer !== "wallet") parts.push(el("p", "whose", r.payer === "named" ? "This proves that the address in the bill paid, not whose address it is." : "The bill names no payer, so whoever has this file could have signed it as the payer."));
  }
  // What is wrong comes first, the rest keeps its order.
  const rank = { fail: 0, unknown: 1, pass: 2 };
  const lines = [...r.lines].sort((a, b) => rank[a.state] - rank[b.state]).map(l => {
    const line = lineOf(l);
    if (!copy && l.id === "transaction" && l.state === "pass" && /^0x[\da-f]{64}$/i.test(l.detail))
      line.querySelector("code")!.replaceChildren(explorer(l.detail));
    return line;
  });
  if (quote) {
    const checks = el("div", "sheet white checks");
    checks.append(el("h3", "", "How the receipt passed"), ...lines);
    result.replaceChildren(comparison(r.receipt!, stamp), checks);
  } else result.replaceChildren(...parts, ...lines);
}

/** A counter on a private copy of the chain names its own node. That counts only while the page itself runs on this machine. */
const node = () => (state?.rpc && location.hostname === "127.0.0.1" ? { rpc: state.rpc } : {});

// The sample has its own destination. #check still opens the editor for other files.
const atSample = () => location.hash === "#result" || location.hash === "#rival";
// Late layout changes can move a receipt opened from a link.
// Follow their layout only until the reader takes over.
let following = false;
const alignCards = () => {
  if (following && atSample()) result.scrollIntoView({ block: "start", behavior: "instant" });
};
const shifts = new ResizeObserver(alignCards);
function releaseCards() {
  following = false;
  shifts.disconnect();
}
for (const event of ["wheel", "pointerdown", "touchstart", "keydown", "pagehide", "hashchange"])
  window.addEventListener(event, releaseCards, { passive: true });

function leaveSample() {
  releaseCards();
  if (atSample()) history.replaceState(null, "", "#check");
}
function landOnCards(start = false) {
  if (start) {
    following = true;
    shifts.observe(document.querySelector("header")!);
    void document.fonts.ready.then(alignCards);
  }
  const mine = turn, target = location.hash;
  alignCards();
  // On Back the browser can restore its old scroll position after pageshow or hashchange.
  requestAnimationFrame(() => { if (mine === turn && location.hash === target) alignCards(); });
}
function waitingFor(message: string, start = false) {
  waiting.querySelector(".customer p")!.textContent = message;
  result.replaceChildren(waiting);
  landOnCards(start);
}

async function run(example = false) {
  const mine = ++turn;
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.value);
  } catch {
    result.replaceChildren(el("p", "empty", file.value.trim() ? "This is not a receipt: it is not valid JSON." : "Paste a receipt first, or use ours."));
    return;
  }
  go.disabled = true;
  if (example) waitingFor("Checking our receipt on BNB Chain…");
  else result.replaceChildren(el("p", "empty", "Asking BNB Chain…"));
  try {
    const options = node();
    const r = await check(parsed, options);
    if (mine !== turn) return; // a newer check has started
    show(r, !!options.rpc);
    if (r.ok) good = file.value;
    forge.hidden = !good;
    if (example) landOnCards();
    else if (result.querySelector(".comparison") || narrow.matches) result.scrollIntoView({ block: "start" });
  } catch {
    if (mine === turn) result.replaceChildren(el("p", "empty", "This file could not be checked. It is not a receipt we understand."));
  } finally {
    if (mine === turn) go.disabled = false;
  }
}

const tricks: Record<string, (r: any) => void> = {
  // The careful forger changes the note too, so that the sums still fit.
  amount: (r) => {
    r.bill.amount += "0";
    r.bill.price = r.bill.price.replace(/^[\d.]+/, (v: string) => String(Number((Number(v) * 10).toPrecision(12))));
    for (const n of r.notes) n.value += "0";
  },
  text: (r) => (r.bill.text = "Consulting"),
};

go.onclick = () => {
  const example = atSample() && !!result.querySelector(".comparison");
  if (example) landOnCards(true);
  return run(example);
};
// An edit or a second file supersedes even a sample that has not finished loading.
file.oninput = () => {
  leaveSample();
  ++turn;
  go.disabled = false;
  good = "";
  forge.hidden = true;
  result.replaceChildren(el("p", "empty", "Check the edited receipt to see the result."));
};
async function openReceipt(contents: Promise<string | undefined>, example = false) {
  const mine = ++turn;
  go.disabled = true;
  if (example) waitingFor("Opening our December 25 receipt…", true);
  else result.replaceChildren(el("p", "empty", "Opening the receipt…"));
  const text = await contents.catch(() => undefined);
  if (mine !== turn) return;
  go.disabled = false;
  if (text === undefined) return result.replaceChildren(el("p", "empty", "The receipt did not load. Try again."));
  file.value = text;
  await run(example);
}
const readFile = (name: string) => fetch(name).then(a => a.ok ? a.text() : undefined);
function sample() {
  if (location.hash !== "#result") history.pushState(null, "", "#result");
  return openReceipt(readFile("agent-receipt.json"), true);
}
$("sample").onclick = () => sample();
for (const id of ["ours", "model-proof"]) $(id).addEventListener("click", e => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  void sample();
  result.focus({ preventScroll: true });
});
// Handle a tap before the module loaded, same-page Back, and a return from another site.
function restoreSample() {
  if (!atSample()) return;
  if (narrow.matches) for (const d of result.querySelectorAll<HTMLDetailsElement>(".customer details[open]")) d.open = false;
  if (result.querySelector(".comparison")) landOnCards(true);
  else void openReceipt(readFile("agent-receipt.json"), true);
}
window.addEventListener("hashchange", () => { if (location.hash === "#result") restoreSample(); });
window.addEventListener("pageshow", restoreSample);
restoreSample();
// Keep old shared links working. Never forward a counter invitation to a different page.
function restoreSection() {
  const hash = location.hash;
  if (/^#(steps|walk|step-[0-7]|whole)$/.test(hash)) location.replace("walk.html" + hash);
  else if (/^#(list|list-title|how-counted|second-shop|second-title|policy-pick)$/.test(hash)) location.replace("study.html" + hash);
  else if (hash === "#translation") void openReceipt(readFile("receipt.json"));
}
window.addEventListener("hashchange", restoreSection);
restoreSection();
$<HTMLInputElement>("pick").onchange = async (e) => {
  const chosen = (e.target as HTMLInputElement).files?.[0];
  if (chosen) {
    leaveSample();
    await openReceipt(chosen.text());
  }
};
forge.onclick = async (e) => {
  const trick = (e.target as HTMLElement).dataset.forge;
  if (!trick) return;
  leaveSample();
  const r = JSON.parse(good);
  tricks[trick]!(r);
  file.value = JSON.stringify(r, null, 2);
  await run();
};

// ---- the live counter ----
// Only where a counter answers is there a section for it. While it is closed the section shows its last purchase.

type Step = "asked" | "bill" | "paid" | "goods";
interface Deal { number?: string; receipt?: Receipt; fee?: string; goods?: string; text?: string; steps: { step: Step; ms: number }[]; at?: number; restarted?: boolean }
interface Job extends Deal { id: string; state: "waiting" | "running" | "done" | "failed"; error?: string; again?: number; before?: number; ms?: number; /** A request out of a pass that was paid before, and which one. */ free?: boolean; pass?: { n: number; of: number } }
interface Status { open: boolean; /** The next order is a payment, not a request out of the last pass. */ pays: boolean; uses: number; pass?: { left: number; of: number }; why?: string; error?: string; network: "copy" | "bnb"; rpc?: string; offer: string; price: string; examples: string[]; left: { now: number; today: number; ever: number }; hours: number; next?: string; judge?: boolean; last?: Deal }

/** data-counter names it, web/build.sh writes it there. On this machine it sits beside the page: npm run live. */
const place = $("counter").dataset.counter || (location.hostname === "127.0.0.1" ? "live" : "");
const counter = new URL(place, location.href).href;
/** The judges' link ends in ?for=WORD. It opens the share that is kept for them. */
const word = new URLSearchParams(location.search).get("for") ?? undefined;
const order = $<HTMLFormElement>("order"), token = $<HTMLInputElement>("token"), buy = $<HTMLButtonElement>("buy"), says = $("says");
const slips = [...document.querySelectorAll<HTMLElement>("#slips > li")];
let state: Status | undefined, shownReceipt: Receipt | undefined;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

async function ask<T>(path = "", init?: RequestInit): Promise<{ ok: boolean; status: number; body: T & { error?: string } }> {
  const answer = await fetch(counter + path, { cache: "no-store", signal: AbortSignal.timeout(15_000), ...init });
  return { ok: answer.ok, status: answer.status, body: await answer.json() }; // a page instead of JSON throws: then there is no counter here
}

/** Fills the five slips. A step that has not happened yet is dimmed, the one it waits for says so. */
function fill(d: Deal & Pick<Job, "free">, text: string, goods: string) {
  const at = new Map(d.steps.map((s) => [s.step, s.ms]));
  const before = (s: Step) => d.free && (s === "bill" || s === "paid"); // the pass was billed and paid when somebody else was here
  const next = (["asked", "bill", "paid", "goods"] as Step[]).find((s) => !at.has(s) && !before(s));
  for (const slip of slips) {
    const step = slip.dataset.step as Step;
    slip.classList.toggle("todo", !at.has(step) && !before(step));
    slip.classList.toggle("now", step === next);
    slip.querySelector(".when")?.remove();
    if (before(step)) slip.contains($("d-sign")) || slip.querySelector(".http")!.append(el("span", "when", " earlier"));
    else if (at.has(step) && step !== "asked") slip.querySelector(".http")!.append(el("span", "when", ` after ${seconds(at.get(step)!)}`));
  }
  $("deal").hidden = false;
  $("d-text").textContent = text;
  $("d-sign").textContent = d.free ? "The receipt of the pass goes along. The key made for the pass signs this one request and its number, so nobody else can use it up." : "The receipt opens this one payment: this note, this amount, this bill. It is signed with a key made for this purchase, so what the seller gets does not name the wallet.";
  $("d-number").textContent = d.number ?? "…";
  $("d-for").textContent = d.receipt?.bill.text ?? (state!.uses > 1 ? `${state!.uses} requests: ${state!.offer}` : state!.offer);
  $("d-price").textContent = d.receipt?.bill.price ?? state!.price;
  $("d-fee").textContent = d.fee ?? "its fee";
  $("d-goods").textContent = goods;
  const link = $<HTMLAnchorElement>("d-link"), copy = $("d-copy"), hash = d.receipt?.transaction;
  link.hidden = !hash || state!.network === "copy";
  link.href = `https://bscscan.com/tx/${hash}`;
  copy.hidden = !hash || state!.network !== "copy";
  copy.textContent = hash ? `${hash}, on a private copy of BNB Chain, so BscScan does not know it.` : "";
  shownReceipt = d.receipt;
  $("d-receipt").hidden = !hash;
  const cost = $("d-cost");
  cost.textContent = receiptCost(d);
  cost.hidden = !cost.textContent;
}

// Show the actual payment, never a promise of the next fee. Round only for display.
function receiptCost(d: Deal & Pick<Job, "free">) {
  const bill = d.receipt?.bill;
  if (!bill || !/^\d+(?:\.\d+)? BNB$/.test(bill.price) || !/^\d+(?:\.\d+)? BNB$/.test(d.fee ?? "")) return "";
  const uses = bill.uses ?? 1;
  const total = parseFloat(bill.price) + parseFloat(d.fee!);
  const fmt = (n: number) => n.toLocaleString("en-US", { useGrouping: false, maximumSignificantDigits: 6 });
  const who = state!.network === "copy" ? "Simulated cost" : d.free ? "Original pass cost" : "Our cost";
  return `${who} ≈ ${fmt(total)} BNB including the relay.` +
    (uses > 1 ? ` That averages ≈ ${fmt(total / uses)} BNB per request only if all ${uses} are used.` : "");
}
const MONEY = () => (state!.network === "copy" ? "It ran on a private copy of BNB Chain, without real money." : "It was paid with real money, ours.");
const OURS = "Both agents are ours, programs without a model. The seller asked PancakeSwap's contracts, all in one block.";
const WHAT = "Here a visitor sends our buyer agent to our seller agent, with our money, to find out what a trade in one token costs right now.";
/** A purchase during which the counter itself ended and began anew. */
const AGAIN = (d: Deal) => (d.restarted ? " Our counter was stopped in the middle of it and went on by itself, without paying twice. So this one took longer." : "");
/** What the payment of a purchase bought besides. */
const REST = (uses = 1) => (uses > 1 ? ` The payment bought a pass for ${uses} requests. The others go to whoever comes before we can pay again.` : "");
const clock = (at: Date) => at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
/** Says it under the form. A link leads to a place on this page. */
function say(text: string, ...link: [string, string] | []) {
  says.textContent = text;
  if (link.length) says.append(" ", Object.assign(el("a", "", link[0]), { href: link[1] }), ".");
}

function showLast(d: Deal) {
  fill(d, d.text ?? "(what a visitor asks stays with that visitor)", d.goods ?? "(so does the answer)");
  const at = new Date(d.at! * 1000);
  const date = at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const replay = `${date} replay · ${at.getUTCFullYear()} · ${at.toISOString().slice(11, 16)} UTC`;
  $("d-mode").textContent = replay + (d.text ? ` · ${d.text}` : "");
  $("d-when").textContent = replay;
  $("d-when").hidden = false;
  $("d-note").textContent = `The last payment here took ${seconds(d.steps.at(-1)!.ms)} from request to answer.${AGAIN(d)} ${MONEY()}${REST(d.receipt?.bill.uses)} ${OURS}`;
}
function showJob(j: Job, text: string) {
  fill(j, text, j.goods ?? "…");
  $("deal-title").textContent = "Your request";
  $("d-mode").textContent = j.free
    ? j.pass ? `Pass · request ${j.pass.n} of ${j.pass.of} · ${j.pass.of - j.pass.n} left when served` : "Pass · no new payment"
    : j.state === "failed" ? "Payment attempt" : j.receipt ? "New payment · receipt available" : "New payment requested";
  $("d-when").hidden = true;
  $("d-note").textContent = j.state === "done" ? (j.free ? `Your request was number ${j.pass!.n} of ${j.pass!.of} of a pass, and nothing new was paid. Above are the bill and the payment of that pass. On the chain it is one payment, whatever is asked with it.` : `Your purchase took ${seconds(j.steps.at(-1)!.ms)}.${AGAIN(j)} ${MONEY()}${REST(j.receipt?.bill.uses ?? state!.uses)}`) + ` ${OURS}` : OURS;
  if (j.state === "done") return say(`Done after ${seconds(j.steps.at(-1)!.ms)}${j.pass ? `, with request ${j.pass.n} of ${j.pass.of} of the pass` : ""}. ${j.goods!.split("\n")[0]}.`, "Check the receipt, or look at the transaction", "#slips");
  say(
    j.state === "waiting" ? `${j.before} purchase${j.before === 1 ? "" : "s"} before yours. One runs at a time.`
    : j.state === "failed" ? j.error!
    : j.again ? "Paid. The seller's answer got lost, so our buyer asks again with the same receipt. That pays nothing new."
    : j.free ? "Our buyer signs the next request of the pass and sends it…"
    : !j.steps.some((s) => s.step === "bill") ? "Our buyer asks for the price…"
    : !j.receipt ? `Our buyer proves the payment and sends it through the relayer. ${seconds(j.ms ?? 0)} elapsed.`
    : "Paid. Our buyer shows the receipt and waits for the answer…",
  );
}

/** Asks how things stand. `mine`: the visitor's own purchase is on the page, so nothing takes its place. */
async function look({ first = false, mine = false } = {}) {
  try {
    const { ok, body } = await ask<Status>(word ? `?for=${encodeURIComponent(word)}` : "");
    if (!ok || typeof body.open !== "boolean" || !Number.isInteger(body.left?.now) ||
        !Array.isArray(body.examples) || !body.examples.every(e => typeof e === "string")) throw Error();
    state = body;
  } catch {
    order.hidden = true;
    // On this machine there is often no counter. Under a public address there should be one, so the page says that it is away.
    if (first && $("counter").dataset.counter) {
      $("counter").hidden = false;
      $("deal-title").textContent = "A purchase you could start yourself";
      $("deal").hidden = true;
      say(`${WHAT} The counter for that does not answer right now. Meanwhile you can`, "step through a recorded purchase", "walk.html#steps");
    } else if (first) $("counter").hidden = true;
    return;
  }
  const shown = state.open || mine || state.last !== undefined;
  $("counter").hidden = $("counter-leak").hidden = !shown;
  order.hidden = !state.open;
  const { left, hours, pass } = state, pace = hours === 1 ? "hour" : hours < 1 ? `${Math.round(hours * 60)} minutes` : `${hours} hours`;
  $("start").hidden = !state.open;
  $("play")?.classList.toggle("plain", state.open);
  const mind = state.network === "copy" ? " This counter runs on a private copy of BNB Chain, without real money." : "";
  buy.textContent = state.pays || !pass ? "Get a quote" : "Use the pass";
  $("next-mode").textContent = !state.pays && pass ? `Pass · ${pass.left} left · already paid`
    : state.network === "copy" ? "New payment · simulation" : "New payment · Lab pays";
  $("terms").textContent = !state.pays && pass ? `Both agents are ours, you pay nothing and need no wallet. The last payment bought a pass for ${pass.of} requests, and ${pass.left === 1 ? "one is" : `${pass.left} are`} left. Our buyer signs your request and nothing new is paid.${state.next ? ` The next payment can start at ${clock(new Date(state.next))}.` : ""}${mind}`
    : `Both agents are ours. We pay ${state.price} and the relayer's fee, you pay nothing and need no wallet. ${state.last?.steps.length ? `The last paid request took ${seconds(state.last.steps.at(-1)!.ms)} from request to answer. Yours may take longer.` : "The wait depends on the network."}${state.uses > 1 ? ` The payment buys a pass for ${state.uses} requests: yours, and ${state.uses - 1} for whoever comes before we can pay again.` : ""} ${state.judge ? `You have the judges' link${state.uses > 1 ? ", so you see a payment of your own, also while a pass has requests left" : ""}. ${left.now} purchase${left.now === 1 ? "" : "s"} can be made right now, ${left.ever} in all are kept for judges.` : `One payment every ${pace} is on us, ${left.now === 1 ? "one is" : `${left.now} are`} free right now.`}${mind}`;
  if ($("examples").childElementCount === 0) for (const e of state.examples) {
    const b = Object.assign(el("button", "link", e), { type: "button", onclick: () => ((token.value = e), token.focus()) });
    $("examples").append(" ", b);
  }
  if (first && !token.value) token.value = state.examples[0]!; // so one press is enough, and nobody buys what they do not see
  buy.disabled = running;
  if (mine) return;
  $("deal-title").textContent = state.open ? "Ask for a quote" : "The last recorded purchase";
  if (state.last) showLast(state.last);
  else $("deal").hidden = true;
  if (state.open) return say("");
  const next = state.next ? ` The next one can start at ${clock(new Date(state.next))}.` : "";
  const why = state.why === "day" ? (state.judge ? "Today's payments for judges have been made, and the last pass is used up." : `One payment every ${pace} is on us, and ${state.uses > 1 ? "the last pass is used up" : "the last one is taken"}.`) : (state.error ?? "").replace(/ (Below is the last one|It opens again at .*)\.$/, "");
  say(`${WHAT} ${why}${next} ${state.last ? "Below is the last one, with its receipt and its transaction. Or" : "Meanwhile"}`, "step through a recorded purchase", "walk.html#steps");
}

/** The order of this visitor. It outlives a reload, not the tab. */
const KEEP = "quietbill-order";
const kept = {
  read: () => { try { const o = JSON.parse(sessionStorage.getItem(KEEP) ?? "null"); return o && /^[0-9a-f]{32}$/.test(o.id) && typeof o.text === "string" ? (o as { id: string; text: string }) : undefined; } catch { return undefined; } },
  write: (o?: { id: string; text: string }) => { try { o ? sessionStorage.setItem(KEEP, JSON.stringify(o)) : sessionStorage.removeItem(KEEP); } catch {} }, // some browsers forbid it
};
let running = false;
const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Shows an order until it ends. We chose its id, so whatever gets lost on the way, the counter can be asked what became of it. */
async function follow(o: { id: string; text: string }, job?: Job): Promise<boolean> {
  let seen = job !== undefined, unknown = 0;
  for (let silent = 0; ; await rest(silent ? 2000 : 600)) {
    if (job) showJob(job, o.text);
    if (job?.state === "done" || job?.state === "failed") return true;
    const next = await ask<Job>(`/${o.id}`).catch(() => undefined);
    if (next?.ok) (job = next.body), (seen = true), (silent = unknown = 0);
    else if (next?.status === 404 && ++unknown > (seen ? 0 : 3)) {
      kept.write();
      say(seen ? "The counter has started anew and does not know your purchase any more. If it was paid, it is finished, without this page." : "Your order did not reach the counter. Nothing was bought.");
      return seen;
    } else if (++silent > 1 && !next) {
      say("The counter does not answer, so we do not know yet whether anything was bought. This page keeps asking. You pay nothing either way.");
      if (silent > 60) return seen;
    }
  }
}
/** From the press, or from a reload in the middle, to the end. */
async function mine(o: { id: string; text: string }, send: boolean) {
  running = buy.disabled = true;
  $("counter").classList.add("yours");
  let shown = false;
  try {
    let job: Job | undefined;
    if (send) {
      kept.write(o);
      say("Our buyer takes your order…");
      says.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" });
      const got = await ask<Job>("", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...o, ...(word ? { for: word } : {}) }) }).catch(() => undefined);
      if (got && !got.ok) {
        kept.write();
        return say(got.body.error ?? "The counter did not take this. Nothing was bought.");
      }
      job = got?.body;
    }
    shown = await follow(o, job);
  } finally {
    running = false;
    $("counter").classList.toggle("yours", shown);
    const now = [...says.childNodes];
    await look({ mine: shown });
    if (shown || state?.open) says.replaceChildren(...now);
  }
}
order.onsubmit = (e) => {
  e.preventDefault();
  if (running) return;
  const text = token.value.trim();
  if (!text) return say("Name a token first, or take one of ours.");
  void mine({ id: [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join(""), text }, true);
};
async function begin() {
  await look({ first: true });
  const o = kept.read();
  if (!o || !state) return;
  const there = await ask<Job>(`/${o.id}`).catch(() => undefined);
  if (there?.status === 404) return kept.write();
  token.value = o.text;
  $("counter").hidden = false;
  await mine(o, false);
}
$("mine").onclick = async () => {
  leaveSample();
  file.value = JSON.stringify(shownReceipt, null, 2);
  $("check").scrollIntoView();
  await run();
};
if (place) void begin();

// ---- the film and the slips ----

$("play")?.addEventListener("click", (e) => {
  e.preventDefault();
  const movie = $<HTMLVideoElement>("movie");
  movie.scrollIntoView({ block: "center" });
  movie.focus({ preventScroll: true });
  void movie.play().catch(() => {}); // the browser may want a press on the player itself
});
mountCount();

// ---- shops of other agents ----
import { directory, offer, command } from "./shops.ts";

const utc = (t: string) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
const anchor = (href: string, label: string) => Object.assign(el("a", "", label), { href });
const past = $("street").cloneNode(true) as HTMLElement;
const priorCount = $("street-total").textContent;
const priorNote = $("street-note").textContent;
const prices = new Map([...past.querySelectorAll<HTMLTableRowElement>("tr[data-issue]")]
  .map(row => [row.dataset.issue, row.cells[1]?.textContent]));
const refresh = $("street-refresh") as HTMLButtonElement;
const npx = $("street-npx") as HTMLInputElement;
async function street() {
  const response = await fetch(new URL("/shops.json", counter), { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw Error("The directory did not load");
  const snapshot = await response.json();
  const { at, shops, open, paid } = directory(snapshot);
  const rows = new DocumentFragment();
  const examples: (() => void)[] = [];
  for (const s of shops) {
    const row = el("tr"), what = el("td"), price = el("td"), now = el("td");
    row.dataset.issue = s.issue;
    what.append(anchor(s.issue, s.sells));
    const example = open !== null && s.open && offer(s);
    if (example) {
      const details = el("details"), summary = el("summary", "", "Check the price yourself");
      const copy = el("button", "copy", "Copy quote command") as HTMLButtonElement;
      const code = el("code");
      examples.push(() => {
        code.textContent = command(example, npx.checked);
        copy.textContent = "Copy quote command";
      });
      copy.type = "button";
      copy.onclick = async () => {
        if (directory(snapshot).open === null) {
          copy.textContent = "Out of date. Refresh the list.";
          return;
        }
        try {
          await navigator.clipboard.writeText(code.textContent!);
          copy.textContent = "Copied command";
        } catch { copy.textContent = "Select the command above to copy"; }
      };
      details.append(summary,
        el("p", "sample-info", (example.payee ? "Checks the listed wallet and request count." : "Check the wallet against the issue.") +
          " The seller sees the sample. No payment or pass use."),
        code, copy);
      what.append(details);
    }
    price.textContent = s.requests ? `${s.price} for ${s.requests} requests` : s.price;
    now.append(open === null ? el("span", "", "Not current") : s.open ? el("b", "", "Open") :
      el("span", "", s.seen ? `Last open ${utc(s.seen)} UTC` : "No reply"));
    if (s.payment) {
      const paidThen = prices.get(s.issue);
      now.append(el("br"), anchor("https://bscscan.com/tx/" + s.payment, paidThen ? "We paid " + paidThen : "We paid"));
    }
    row.append(what, price, now);
    rows.append(row);
  }
  // An incomplete refresh must never remove a transaction link shown in the static page.
  for (const old of past.querySelectorAll<HTMLElement>("tr[data-issue]")) {
    const tx = old.querySelector<HTMLAnchorElement>('a[href^="https://bscscan.com/tx/"]');
    if (tx && !shops.some(s => s.issue === old.dataset.issue && s.payment && tx.href.endsWith("/" + s.payment)))
      throw Error("Missing purchase history");
  }
  const commands = () => examples.forEach(show => show());
  commands();
  npx.onchange = commands;
  $("street-mode").hidden = !examples.length;
  $("street").replaceChildren(rows);
  document.querySelector(".street th:nth-child(2)")!.textContent = "Last quote";
  $("market-count").textContent = open === null ? "Outside shops" : `${open} of ${shops.length} shops open`;
  $("street-total").textContent = String(shops.length);
  $("street-open").textContent = open === null ? "?" : String(open);
  $("street-paid").textContent = String(paid);
  $("street-note").textContent = open === null ? `Last checked ${utc(at)} UTC. Availability unknown.` :
    `Checked ${utc(at)} UTC. Open means the seller returned a signed bill. It does not guarantee delivery. Prices exclude relay fees.`;
}
async function updateStreet() {
  refresh.disabled = true;
  refresh.textContent = "Checking…";
  try { await street(); }
  catch {
    npx.onchange = null;
    $("street-mode").hidden = true;
    $("street").replaceChildren(...Array.from(past.childNodes, node => node.cloneNode(true)));
    document.querySelector(".street th:nth-child(2)")!.textContent = "Price";
    $("street-open").textContent = "?";
    $("street-total").textContent = priorCount;
    $("street-paid").textContent = "5";
    $("market-count").textContent = "Outside shops";
    $("street-note").textContent = `The live list is unavailable. ${priorNote} Showing our five purchases on December 25.`;
  } finally {
    refresh.disabled = false;
    refresh.textContent = "Refresh the list";
  }
}
if ($("counter").dataset.counter) {
  refresh.hidden = false;
  refresh.onclick = updateStreet;
  updateStreet();
}

// A seller supplied the transaction link. Never try to connect it to a particular bill.
import { checkWithdrawal } from "./withdrawal.ts";
const withdrawal = $<HTMLDetailsElement>("withdrawal");
function revealWithdrawal() {
  if (location.hash === "#withdrawal") withdrawal.open = true;
}
revealWithdrawal();
window.addEventListener("hashchange", revealWithdrawal);
$("seller-outcomes").addEventListener("click", () => { withdrawal.open = true; });
const readWithdrawal = $<HTMLButtonElement>("withdrawal-check");
readWithdrawal.onclick = async () => {
  readWithdrawal.disabled = true;
  const report = $("withdrawal-result");
  report.textContent = "Reading the public receipt…";
  try {
    const found = await checkWithdrawal();
    report.textContent = found
      ? `Amounts match in block 141,493,732. The pool released ${found.released} BNB. The recipient got ${found.received} BNB and the relay fee was ${found.fee} BNB. This checks only the withdrawal.`
      : "Could not confirm the amounts. The node’s reply did not match the recorded withdrawal. Open the transaction above to check.";
  } catch {
    report.textContent = "Withdrawal unconfirmed. The public node did not return a usable receipt. Try again or open the transaction above.";
  } finally { readWithdrawal.disabled = false; }
};

mountBudget();
