// Four recorded prices. A browser replay never asks the seller, uses a pass or pays.
// The USDT amount is the pre-purchase relay quote. The BNB fees are from our payment records.
import { formatUnits, toHex } from "viem";
import { Refusal } from "../src/bill.ts";
import { told } from "../src/cover.ts";
import { amountOf, billLimit, checkBillTotal, pickFor, rulesOf } from "../src/limits.ts";

const relay = "0.000049500000021";
export const examples = [
  { title:"Our 2¢ quote", price:"0.02", fee:"0.023352629054437349", token:"USDT", uses:1, caps:["0.04","0.05"],
    label:"Dec 25 · Lab buyer and shop", note:"The fee alone exceeded the price. This was the quote before payment. We gave the model 0.05 USDT to spend." },
  { title:"Three outside shops", price:"0.001", fee:relay, token:"BNB", uses:1, caps:["0.001","0.00105"],
    label:"Dec 25 · One outside purchase", note:"We paid three outside sellers this price. Each returned one answer. The fee applied separately to each purchase." },
  { title:"Two outside shops", price:"0.0012", fee:relay, token:"BNB", uses:1, caps:["0.0012","0.00125"],
    label:"Dec 25 · One outside purchase", note:"We paid two outside sellers this price. Each returned one answer. The fee applied separately to each purchase." },
  { title:"Ten-use demo pass", price:"0.00002", fee:relay, token:"BNB", uses:10, caps:["0.00006","0.00007"],
    label:"Dec 25–26 · Lab buyer and shop", note:"The full pass is charged up front, even for one use. The seller can link the requests made with it." },
] as const;
type Example = typeof examples[number];

export function evaluate(e: Example, input: string) {
  const price = amountOf(e.price + " " + e.token).value, fee = amountOf(e.fee + " " + e.token).value;
  const total = price + fee;
  const amount = input.trim();
  if (!/^\d{1,12}(?:\.\d{1,18})?$/.test(amount)) return { fits:null, total, message:"Enter a decimal amount with up to 18 digits after the point.", flags:"" };
  const max = amount + " " + e.token;
  const cap = billLimit({}, e.token, max)!;
  // Same decision as the buyer, holding the quoted amounts fixed. There is no live share valuation in this replay.
  let fits = true;
  try { checkBillTotal(e.token, cap, price, fee, total); }
  catch (error) {
    if (!(error instanceof Refusal)) throw error;
    fits = false;
  }
  const diff = (value: bigint) => formatUnits(value,18) + " " + e.token;
  const message = !fits ? diff(total - cap) + " over your limit." :
    total === cap ? "Exactly at your limit." : diff(cap - total) + " left in this budget.";
  return { fits, total, message, flags: '--uses ' + e.uses + ' --max "' + e.price + ' ' + e.token + '" --max-total "' + max + '"' };
}

export function mountBudget() {
  const by = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const cases = by<HTMLSelectElement>("budget-case"), limit = by<HTMLInputElement>("budget-limit");
  const presets = by("budget-presets"), result = by("budget-result");
  for (const [i,e] of examples.entries()) cases.add(new Option(e.title + " · " + e.token, String(i)));
  function choose() {
    const e = examples[cases.selectedIndex]!;
    const show = () => {
      const row = evaluate(e, limit.value);
      result.dataset.fits = String(row.fits);
      by("budget-decision").textContent = row.fits === null ? "Check amount" : row.fits ? "Within limit" : "Over limit";
      by("budget-margin").textContent = row.message;
      by("budget-args").textContent = row.flags;
      by("budget-flags").hidden = !row.flags;
      by("budget-due").textContent = formatUnits(row.total,18);
    };
    by("budget-label").textContent = e.label;
    by("budget-token").textContent = e.token;
    by("budget-unit").textContent = e.token;
    by("budget-price").textContent = e.price;
    by("budget-item").textContent = e.uses === 1 ? "One answer" : "One pass for 10";
    by("budget-fee").textContent = e.fee;
    by("budget-detail").textContent = e.note;
    limit.value = e.caps[0];
    limit.oninput = show;
    presets.replaceChildren(...e.caps.map(value => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = value + " " + e.token;
      button.onclick = () => { limit.value = value; show(); };
      return button;
    }));
    show();
  }
  cases.onchange = choose;
  choose();
  const openCosts = () => {
    if (location.hash === "#actual-cost") by<HTMLDetailsElement>("actual-cost").open = true;
  };
  window.addEventListener("hashchange", openCosts);
  openCosts();
  mountSecondShop();
}

// A small, synthetic order. These are sample notes and a simulated ledger observation,
// not labels, balances or receipts from a wallet. No request goes to the pool or the shop.
type Choice = "default" | "accept" | "strict";
export function secondShop(choice: Choice) {
  const { oneSellerPerDeposit } = rulesOf({ oneSellerPerDeposit: choice === "strict" });
  const price = amountOf(examples[1].price + " BNB").value;
  const fee = amountOf(relay + " BNB").value;
  const notes = [{ commitment: "0x11", value: toHex(price + fee), label: "0x01" }] as const;
  const known = () => ({ here: false, others: 1, sellers: 1 });
  try {
    const chosen = pickFor([...notes], price, fee, known, oneSellerPerDeposit);
    const warning = told(chosen, known, { why: "unknown" }, "BNB").ask;
    if (!warning) throw new Error("Missing the warning for a deposit known to another seller.");
    return choice === "default"
      ? { linked: false, title: "Buyer stops", detail: "The buyer needs explicit permission to share this label with another seller. It has none." }
      : { linked: true, title: "Reuse allowed", detail: "The buyer accepted the warning with --link. Shop B could see the same label as Shop A and link the two payments." };
  } catch (error) {
    if (!(error instanceof Refusal) || !oneSellerPerDeposit || !error.message.includes("one seller per deposit")) throw error;
    return { linked: false, title: "Owner stops reuse", detail: "Even with --link, the buyer cannot use this deposit. It has no other eligible funds here, so the order stops." };
  }
}

function mountSecondShop() {
  const picker = document.querySelector<HTMLFieldSetElement>("#policy-pick")!;
  if (typeof Map.groupBy !== "function") {
    picker.disabled = true;
    document.getElementById("policy-why")!.textContent = "Your browser cannot run this simulation. The owner’s rule blocks reuse even if the buyer accepts it.";
    return;
  }
  const show = () => {
    const choice = picker.querySelector<HTMLInputElement>("input:checked")!.value as Choice;
    const { linked, title, detail } = secondShop(choice);
    const label = document.getElementById("policy-label")!;
    label.dataset.link = String(linked);
    label.textContent = linked ? "Label 1" : "No label";
    document.getElementById("policy-out")!.textContent = title;
    document.getElementById("policy-why")!.textContent = detail;
  };
  picker.onchange = show;
  show();
}
