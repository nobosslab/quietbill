// Writes the shopping list and the count at the top of the page. All their numbers and dates are in shopping.json: node web/shopping.mjs > PAGE
// build.sh runs it, so the list is there before any script loads, and the switch needs none.
import { readFileSync } from "node:fs";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const safe = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const day = (at) => new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const number = (n) => n.toLocaleString("en-US");

export function fill(page, { example, count }) {
  const line = (at, what, paid, more = "") => `<li><time>${safe(at)}</time><b>${safe(what)}</b><span class="paid">${paid}</span>${more}</li>`;
  const values = {
    "example.date": day(example.date), "example.wallet": example.wallet, "example.holds": example.holds,
    "example.number": words[example.payments.length],
    "count.minutes": Math.round((Date.parse(count.to) - Date.parse(count.from)) / 60_000),
    "count.from": `${count.from.slice(11, 16)} on ${day(count.from).replace(/, \d+$/, "")}`, "count.to": `${count.to.slice(11, 16)} UTC on ${day(count.to)}`,
    "count.day": day(count.counted), "count.chain": count.chain,
    "count.longest.sellers": count.longest.sellers, "count.longest.shops": count.longest.shops, "count.longest.transfers": count.longest.transfers, "count.longest.usdc": count.longest.usdc,
    "count.second.at": `${count.secondRun.at.slice(11, 16)} UTC`, "count.second.transfers": number(count.secondRun.transfers), "count.second.wallets": number(count.secondRun.wallets),
  };
  for (const key of ["firstBlock", "lastBlock", "entries", "sellers", "sellersOnBnbChain", "wallets", "transfers", "severalSellers", "severalShops", "signed"]) values[`count.${key}`] = number(count[key]);
  return page
    .replace("<!--open lines-->", () => example.payments.map((p) => line(p.at, p.shop, safe(p.paid), `<span class="sells">${safe(p.sells)}</span>`)).join("\n"))
    .replace("<!--quiet lines-->", () => example.payments.map((p) => line(p.at, "A payment inside the pool", `<span class="wide">relay fee </span>${safe(example.relayFee)}`)).join("\n"))
    .replace(/\{\{([\w.]+)\}\}/g, (_, key) => {
      if (values[key] === undefined) throw Error(`shopping.json has no ${key}`);
      return safe(values[key]);
    });
}

if (import.meta.main) process.stdout.write(fill(read("./index.html"), JSON.parse(read("./shopping.json"))));
