// The checker of the page and the live counter. All rules live in ../src/check.ts, the same file the command line uses. The slips are in steps.ts.
import { check } from "../src/check.ts";
import type { Result } from "../src/check.ts";
import type { Receipt } from "../src/bill.ts";
import { symbolOf, units } from "../src/chain.ts";
import { el, lineOf, steps } from "./steps.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const file = $<HTMLTextAreaElement>("file"), result = $("result"), go = $<HTMLButtonElement>("go"), forge = $("forge");
/** Only a good receipt can be forged for the show, and every try starts from it again. */
let good = "";
let turn = 0;

function show(r: Result) {
  const state = r.ok ? "pass" : r.lines.some((l) => l.state === "fail") ? "fail" : "unknown";
  const parts: HTMLElement[] = [el("div", `stamp ${state}`, { pass: "Paid", fail: "Do not trust", unknown: "Not checked to the end" }[state])];
  if (r.receipt) {
    const { bill, payer, owner } = r.receipt, head = el("div", "bill");
    for (const [k, v] of [["Bill", bill.number], ["For", bill.text], ["Amount", symbolOf(bill.token) === "BNB" ? bill.price : `${bill.price} (${units(bill.amount, bill.token)})`], ["Payee", bill.payee], ["Payer", payer], ...(owner ? [["Buyer's wallet", owner.wallet] as const] : [])] as const) head.append(el("b", "", k), el("span", "", v));
    parts.push(head);
    if (r.ok && r.payer !== "wallet") parts.push(el("p", "whose", r.payer === "named" ? "This proves that the address in the bill paid, not whose address it is." : "The bill names no payer, so whoever has this file could have signed it as the payer."));
  }
  // What is wrong comes first, the rest keeps its order.
  const rank = { fail: 0, unknown: 1, pass: 2 };
  parts.push(...[...r.lines].sort((a, b) => rank[a.state] - rank[b.state]).map((l) => lineOf(l)));
  result.replaceChildren(...parts);
}

/** A counter on a private copy of the chain names its own node. That counts only while the page itself runs on this machine. */
const node = () => (state?.rpc && location.hostname === "127.0.0.1" ? { rpc: state.rpc } : {});

async function run() {
  const mine = ++turn;
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.value);
  } catch {
    result.replaceChildren(el("p", "empty", file.value.trim() ? "This is not a receipt: it is not valid JSON." : "Paste a receipt first, or use ours."));
    return;
  }
  go.disabled = true;
  result.replaceChildren(el("p", "empty", "Asking BNB Chain…"));
  try {
    const r = await check(parsed, node());
    if (mine !== turn) return; // a newer check has started
    show(r);
    if (r.ok) good = file.value;
    forge.hidden = !good;
    // On a phone the result is below everything one can press here.
    if (matchMedia("(max-width:860px)").matches) result.scrollIntoView({ block: "start" });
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

go.onclick = run;
async function sample() {
  const answer = await fetch("receipt.json").catch(() => undefined);
  if (!answer?.ok) return result.replaceChildren(el("p", "empty", "Our receipt did not load. Try again."));
  file.value = await answer.text();
  await run();
}
$("sample").onclick = sample;
// Two links lead here from above. They also press the button.
for (const id of ["ours", "whole"]) $(id).addEventListener("click", () => void sample());
$<HTMLInputElement>("pick").onchange = async (e) => {
  const chosen = (e.target as HTMLInputElement).files?.[0];
  if (chosen) (file.value = await chosen.text()), await run();
};
forge.onclick = async (e) => {
  const trick = (e.target as HTMLElement).dataset.forge;
  if (!trick) return;
  const r = JSON.parse(good);
  tricks[trick]!(r);
  file.value = JSON.stringify(r, null, 2);
  await run();
};

// ---- the live counter ----
// Only where a counter answers is there a section for it. While it is closed the section shows its last purchase.

type Step = "asked" | "bill" | "paid" | "goods";
interface Deal { number?: string; receipt?: Receipt; fee?: string; goods?: string; text?: string; steps: { step: Step; ms: number }[]; at?: number }
interface Job extends Deal { id: string; state: "waiting" | "running" | "done" | "failed"; error?: string; again?: number; before?: number; ms?: number }
interface Status { open: boolean; why?: string; error?: string; network: "copy" | "bnb"; rpc?: string; offer: string; price: string; longest: number; examples: string[]; left: { today: number; ever: number }; last?: Deal }

/** data-counter names it, web/build.sh writes it there. On this machine it sits beside the page: npm run live. */
const place = $("counter").dataset.counter || (location.hostname === "127.0.0.1" ? "live" : "");
const counter = new URL(place, location.href).href;
const order = $<HTMLFormElement>("order"), sentence = $<HTMLInputElement>("sentence"), buy = $<HTMLButtonElement>("buy"), says = $("says");
const slips = [...document.querySelectorAll<HTMLElement>("#slips > li")];
let state: Status | undefined, shownReceipt: Receipt | undefined;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

async function ask<T>(path = "", init?: RequestInit): Promise<{ ok: boolean; body: T & { error?: string } }> {
  const answer = await fetch(counter + path, { cache: "no-store", signal: AbortSignal.timeout(15_000), ...init });
  return { ok: answer.ok, body: await answer.json() }; // a page instead of JSON throws: then there is no counter here
}

/** Fills the five slips. A step that has not happened yet is dimmed, the one it waits for says so. */
function fill(d: Deal, text: string, goods: string) {
  const at = new Map(d.steps.map((s) => [s.step, s.ms]));
  const next = (["asked", "bill", "paid", "goods"] as Step[]).find((s) => !at.has(s));
  for (const slip of slips) {
    const step = slip.dataset.step as Step;
    slip.classList.toggle("todo", !at.has(step));
    slip.classList.toggle("now", step === next);
    slip.querySelector(".when")?.remove();
    if (at.has(step) && step !== "asked") slip.querySelector(".http")!.append(el("span", "when", ` after ${seconds(at.get(step)!)}`));
  }
  $("d-text").textContent = text;
  $("d-number").textContent = d.number ?? "…";
  $("d-for").textContent = d.receipt?.bill.text ?? state!.offer;
  $("d-price").textContent = d.receipt?.bill.price ?? state!.price;
  $("d-fee").textContent = d.fee?.replace(/(\.\d*?[1-9]\d{0,2})\d*/, "$1") ?? "its fee";
  $("d-goods").textContent = goods;
  const link = $<HTMLAnchorElement>("d-link"), copy = $("d-copy"), hash = d.receipt?.transaction;
  link.hidden = !hash || state!.network === "copy";
  link.href = `https://bscscan.com/tx/${hash}`;
  copy.hidden = !hash || state!.network !== "copy";
  copy.textContent = hash ? `${hash}, on a private copy of BNB Chain, so BscScan does not know it.` : "";
  shownReceipt = d.receipt;
  $("d-receipt").hidden = !hash;
}
const MONEY = () => (state!.network === "copy" ? "It ran on a private copy of BNB Chain, without real money." : "It was paid with real money, ours.");
const OURS = "Both agents are ours. The seller has a word list, not a model.";

function showLast(d: Deal) {
  fill(d, d.text ?? "(what a visitor typed stays with that visitor)", d.goods ?? "(so does the translation)");
  $("deal-title").textContent = "The last finished purchase";
  $("d-note").textContent = `Finished ${new Date(d.at! * 1000).toISOString().slice(0, 16).replace("T", " at ")} UTC after ${seconds(d.steps.at(-1)!.ms)}. ${MONEY()} ${OURS}`;
}
function showJob(j: Job, text: string) {
  fill(j, text, j.goods ?? "…");
  $("deal-title").textContent = "Your purchase";
  $("d-note").textContent = j.state === "done" ? `Your purchase took ${seconds(j.steps.at(-1)!.ms)}. ${MONEY()} ${OURS}` : OURS;
  says.textContent =
    j.state === "waiting" ? `${j.before} purchase${j.before === 1 ? "" : "s"} before yours. One runs at a time.`
    : j.state === "failed" ? j.error!
    : j.state === "done" ? "Done. Check the receipt, or look at the transaction."
    : j.again ? "Paid. The seller's answer got lost, so our buyer asks again with the same receipt. That pays nothing new."
    : !j.steps.some((s) => s.step === "bill") ? "Our buyer asks for the price…"
    : !j.receipt ? `Our buyer proves the payment and sends it through the relayer, ${seconds(j.ms ?? 0)} so far. That is most of the wait.`
    : "Paid. Our buyer shows the receipt and waits for the translation…";
}

/** Asks how things stand. `mine`: the visitor's own purchase is on the page, so nothing takes its place. */
async function look({ first = false, mine = false } = {}) {
  try {
    const { ok, body } = await ask<Status>();
    if (!ok || typeof body.open !== "boolean") throw Error();
    state = body;
  } catch {
    order.hidden = true;
    if (first) $("counter").hidden = true;
    return;
  }
  const shown = state.open || mine || state.last !== undefined;
  $("counter").hidden = $("counter-leak").hidden = !shown;
  order.hidden = !state.open;
  sentence.placeholder = state.examples[0]!;
  $("terms").textContent = `Both agents are ours. We pay ${state.price} and the relayer's fee, you pay nothing. ${state.left.today} left today, ${state.left.ever} in all. The seller has a word list, not a model, so expect clumsy German. Type nothing private.${state.network === "copy" ? " This counter runs on a private copy of BNB Chain, without real money." : ""}`;
  if ($("examples").childElementCount === 0) for (const e of state.examples) {
    const b = Object.assign(el("button", "link", e), { type: "button", onclick: () => ((sentence.value = e), count(), sentence.focus()) });
    $("examples").append(" ", b);
  }
  count();
  if (first && state.open) $("deal-title").textContent = "Start a purchase yourself";
  if (!state.open && !mine) {
    says.textContent = state.error ?? "";
    if (state.last) showLast(state.last);
  } else if (first && state.open) says.textContent = "Below is a purchase we recorded on December 23.";
}
function count() {
  const n = [...sentence.value.trim()].length;
  $("count").textContent = `${n} of ${state!.longest}`;
  $("count").className = n > state!.longest ? "over" : "";
  buy.disabled = n > state!.longest;
}
sentence.oninput = count;

order.onsubmit = async (e) => {
  e.preventDefault();
  const text = sentence.value.trim() || state!.examples[0]!;
  sentence.value = text;
  count();
  buy.disabled = true;
  says.textContent = "";
  let mine = false;
  try {
    let { ok, body: job } = await ask<Job>("", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    if (!ok) {
      says.textContent = job.error ?? "The counter did not take this. Nothing was bought.";
      return;
    }
    $("slips").scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" });
    for (let silent = 0; ; ) {
      showJob(job, text);
      mine = true;
      if (job.state === "done" || job.state === "failed") break;
      await new Promise((r) => setTimeout(r, 600));
      const next = await ask<Job>(`/${job.id}`).catch(() => undefined);
      if (next?.ok) (job = next.body), (silent = 0);
      else if (++silent > 40) {
        says.textContent = next?.body.error ?? "The counter does not answer any more. If your purchase was paid, it finishes without this page.";
        break;
      }
    }
  } catch {
    says.textContent = "The counter does not answer. Nothing was bought.";
  } finally {
    const now = says.textContent;
    await look({ mine });
    if (state?.open) says.textContent = now;
    else if (mine) says.textContent = `${now} ${state?.error?.replace(" Below is the last one.", "") ?? ""}`;
    if (state?.open) count();
  }
};
$("mine").onclick = async () => {
  file.value = JSON.stringify(shownReceipt, null, 2);
  $("check").scrollIntoView();
  await run();
};
if (place) void look({ first: true });

// ---- the film and the slips ----

$("play")?.addEventListener("click", (e) => {
  e.preventDefault();
  const movie = $<HTMLVideoElement>("movie");
  movie.scrollIntoView({ block: "center" });
  movie.focus({ preventScroll: true });
  void movie.play().catch(() => {}); // the browser may want a press on the player itself
});
steps();
