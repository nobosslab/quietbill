// The owner's limits and the choice of notes. Pure functions, so the tests can try every corner.
import { formatUnits, isAddress, isAddressEqual, parseUnits } from "viem";
import type { Address, Hex } from "viem";
import { Refusal } from "./bill.ts";
import type { PaidNote } from "./bill.ts";
import type { Symbol } from "./chain.ts";

export interface Limits {
  BNB?: { bill: string; day: string; fee: string; billTotal?: string };
  USDT?: { bill: string; day: string; fee: string; billTotal?: string };
  /** When present, only these addresses can be paid. */
  payees?: string[];
  /** So many others must have put in the same token since the last deposit of this wallet, before anything is paid. 0 or absent: no such rule. */
  othersSinceDeposit?: number;
  /** true: a deposit that one seller has seen never pays another one. Otherwise it can, when the payer agrees to it each time. */
  oneSellerPerDeposit?: boolean;
}
export const DEFAULT_LIMITS: Limits = {
  BNB: { bill: "0.01", day: "0.02", fee: "0.001" },
  USDT: { bill: "10", day: "20", fee: "0.5" },
  othersSinceDeposit: 0,
  oneSellerPerDeposit: false,
};
/** The two rules about privacy. A value we cannot read is refused, and not taken for "off". */
export function rulesOf({ othersSinceDeposit = 0, oneSellerPerDeposit = false }: Limits) {
  if (!Number.isSafeInteger(othersSinceDeposit) || othersSinceDeposit < 0) throw new Refusal("limits.json: othersSinceDeposit must be a whole number, like 3. 0 switches it off.");
  if (typeof oneSellerPerDeposit !== "boolean") throw new Refusal("limits.json: oneSellerPerDeposit must be true or false.");
  return { othersSinceDeposit, oneSellerPerDeposit };
}

/** One line of payments.json. It is written before the relayer gets the proof, so a crash cannot forget a payment. */
export interface Entry {
  id: string;
  kind: "bill" | "withdraw";
  state: "started" | "done";
  to: Address;
  symbol: Symbol;
  /** Worth in BNB or USDT, 18 decimals. */
  amount: string;
  fee: string;
  at: number;
  inputs: Hex[];
  outputs: PaidNote[];
  transaction?: Hex;
  receipt?: string;
  /** The web address it was bought from, like "https://shop.example". Lines from before December 25, 2026 and bills paid from a file have none. */
  shop?: string;
  /** What others could guess about this payment when it was made. */
  privacy?: string;
}

const DAY = 86_400;

function money(v: unknown, name: string): bigint {
  if (typeof v !== "string" || !/^\d+(\.\d{1,18})?$/.test(v)) throw new Refusal(`limits.json: ${name} must be a number in quotes, like "0.01".`);
  return parseUnits(v, 18);
}

export function amountOf(text: string): { value: bigint; symbol: string } {
  const [, value, symbol] = /^(\d+(?:\.\d{1,18})?) (BNB|USDT)$/.exec(typeof text === "string" ? text.trim() : "") ?? [];
  if (!value || !symbol) throw new Refusal('The most you agree to pay needs a token, like "0.002 BNB" or "3 USDT".');
  return { value: parseUnits(value, 18), symbol };
}

/** The owner and the caller can each cap the full bill. Neither can raise the other's cap. */
export function billLimit(limits: Limits, symbol: Symbol, maxTotal?: string): bigint | undefined {
  const configured = limits[symbol]?.billTotal;
  const owner = configured === undefined ? undefined : money(configured, symbol + ".billTotal");
  if (maxTotal === undefined) return owner;
  const caller = amountOf(maxTotal);
  if (caller.symbol !== symbol) throw new Refusal("The total limit must use the bill's token, " + symbol + ".");
  return owner === undefined || caller.value < owner ? caller.value : owner;
}

/** One payment, including the relay. The current value of all USDT shares can exceed the nominal price plus fee. */
export function checkBillTotal(symbol: Symbol, cap: bigint | undefined, price: bigint, fee: bigint, debit: bigint) {
  const quoted = price + fee;
  const cost = quoted > debit ? quoted : debit;
  if (cap !== undefined && cost > cap) {
    const say = (n: bigint) => formatUnits(n, 18) + " " + symbol;
    const source = debit > quoted ? "Current value of all shares" : "Price plus relay";
    throw new Refusal(source + " is " + say(cost) + ", above the total limit of " + say(cap) + ". No new payment sent.");
  }
  return cost;
}

export function checkLimits(limits: Limits, ledger: Entry[], p: Pick<Entry, "id" | "to" | "symbol"> & { amount: bigint; fee: bigint }, now: number, own?: Address) {
  const mine = limits[p.symbol];
  if (!mine) throw new Refusal(`limits.json allows no payments in ${p.symbol}.`);
  const say = (v: bigint) => `${formatUnits(v, 18)} ${p.symbol}`;
  if (limits.payees !== undefined) {
    if (!Array.isArray(limits.payees) || !limits.payees.every((a) => isAddress(a, { strict: false })))
      throw new Refusal("limits.json: payees must be a list of addresses.");
    const allowed = own ? [...limits.payees, own] : limits.payees;
    if (!allowed.some((a) => isAddressEqual(a as Address, p.to))) throw new Refusal(`${p.to} is not on the owner's list of payees.`);
  }
  const most = money(mine.bill, `${p.symbol}.bill`);
  if (p.amount > most) throw new Refusal(`${say(p.amount)} is above the owner's limit for one payment, ${say(most)}.`);
  const mostFee = money(mine.fee, `${p.symbol}.fee`);
  if (p.fee > mostFee) throw new Refusal(`The relayer asks for ${say(p.fee)}, the owner's limit for a fee is ${say(mostFee)}.`);
  const spent = ledger
    .filter((e) => e.id !== p.id && e.symbol === p.symbol && e.at > now - DAY)
    .reduce((s, e) => s + BigInt(e.amount) + BigInt(e.fee), 0n);
  const mostDay = money(mine.day, `${p.symbol}.day`);
  if (spent + p.amount + p.fee > mostDay)
    throw new Refusal(`With ${say(spent)} spent in the last 24 hours, this would pass the owner's limit for a day, ${say(mostDay)}.`);
}

export interface Spendable {
  commitment: Hex;
  value: Hex;
  label: Hex;
}
const MOST = 5; // the circuits take up to 5 notes in and 5 notes out

/** Like the SDK: notes with one label are summed, every label gets a change note and, while money is due, a payment note. */
export function split(notes: Spendable[], amount: bigint) {
  const labels = new Map<Hex, bigint>();
  for (const n of notes) labels.set(n.label, (labels.get(n.label) ?? 0n) + BigInt(n.value));
  const payments: { label: Hex; value: bigint }[] = [];
  let due = amount;
  for (const [label, total] of labels) {
    if (due <= 0n) break;
    const value = total < due ? total : due;
    payments.push({ label, value });
    due -= value;
  }
  return { payments, outputs: labels.size + payments.length };
}

/** The fewest notes that cover amount and fee, and among those the smallest sum, so big notes stay whole. */
export function fewest<N extends Spendable>(all: N[], amount: bigint, fee: bigint, payNotes: boolean): { notes?: N[]; most: bigint } {
  const need = amount + fee;
  const notes = all.filter((n) => BigInt(n.value) > 0n).sort((a, b) => (BigInt(a.value) < BigInt(b.value) ? 1 : -1)).slice(0, 20);
  let most = 0n;
  for (let size = 1; size <= Math.min(MOST, notes.length); size++) {
    let best: N[] | undefined;
    let bestSum = 0n;
    const walk = (from: number, chosen: N[], sum: bigint) => {
      if (chosen.length === size) {
        const outputs = payNotes ? split(chosen, amount).outputs : new Set(chosen.map((n) => n.label)).size;
        if (outputs > MOST) return;
        if (sum > most) most = sum;
        if (sum >= need && (!best || sum < bestSum)) [best, bestSum] = [chosen, sum];
        return;
      }
      for (let i = from; i < notes.length; i++) walk(i + 1, [...chosen, notes[i]!], sum + BigInt(notes[i]!.value));
    };
    walk(0, [], 0n);
    if (best) return { notes: best, most };
  }
  return { most };
}
/** Before the relayer has named its fee, the first look is at the amount alone. Undefined: the fee comes out of the amount. */
const needed = (amount: bigint, fee?: bigint) => `${formatUnits(amount + (fee ?? 0n), 18)} needed${fee === undefined ? "" : fee ? " with the fee" : ", and the relayer's fee on top"}`;
const tooLittle = (amount: bigint, fee: bigint | undefined, most: bigint) =>
  new Refusal(`Not enough approved money in the pool: ${needed(amount, fee)}, ${formatUnits(most, 18)} can be spent in one payment.`);
/** For a withdrawal. Nobody gets to see a label there, so any deposit will do. */
export function pickNotes<N extends Spendable>(all: N[], amount: bigint, fee: bigint | undefined, payNotes: boolean): N[] {
  const { notes, most } = fewest(all, amount, fee ?? 0n, payNotes);
  if (notes) return notes;
  // The fee moves a little from minute to minute, so some room, and an amount that is easy to type.
  const fits = fee ? most - (fee * 11n) / 10n : 0n, round = fits - (fits % 10n ** 12n), why = tooLittle(amount, fee, most);
  throw round > 0n ? new Refusal(`${why.message} The amount is what arrives, the fee comes on top: ${formatUnits(round, 18)} would fit.`) : why;
}

// ---- which deposit pays whom ----

/** What is known about a label, seen from the seller who is to be paid now. */
export interface Seen {
  /** This seller has been paid from it before. */
  here: boolean;
  /** So many others know it. */
  others: number;
  /** One of them knows our address too: a customer who paid us with it. That is worse than any number of sellers, who know a purchase only. */
  named?: boolean;
}
/** Every receipt shows the label of the deposit it was paid from, and sellers can compare. So first a deposit that this seller knows already,
 *  then one that nobody knows. Only when neither is enough: several of them in one payment, then one that other sellers know, then anything.
 *  Those three tell a seller something new, see `asks`. With `strict` a deposit that others know is not used at all. */
export function pickFor<N extends Spendable>(all: N[], amount: bigint, fee: bigint, seen: (label: Hex) => Seen, strict: boolean): N[] {
  const deposits = [...Map.groupBy(all, (n) => BigInt(n.label)).values()].map((notes) => ({ notes, ...seen(notes[0]!.label) }));
  const allowed = deposits.filter((d) => !strict || d.others === 0), quiet = allowed.filter((d) => d.here || d.others === 0);
  const sum = (notes: N[]) => notes.reduce((s, n) => s + BigInt(n.value), 0n);
  /** The best one alone: not from a customer, known to the fewest others, then the fewest notes, then the smallest sum. */
  const alone = (ds: typeof deposits) =>
    ds.flatMap((d) => { const { notes } = fewest(d.notes, amount, fee, true); return notes ? [{ notes, others: d.others, named: Number(d.named ?? false) }] : []; })
      .sort((a, b) => a.named - b.named || a.others - b.others || a.notes.length - b.notes.length || (sum(a.notes) < sum(b.notes) ? -1 : 1))[0]?.notes;
  const together = (ds: typeof deposits) => fewest(ds.flatMap((d) => d.notes), amount, fee, true).notes;
  const found = alone(quiet.filter((d) => d.here)) ?? alone(quiet) ?? together(quiet) ?? alone(allowed) ?? together(allowed);
  if (found) return found;
  if (allowed.length < deposits.length && fewest(all, amount, fee, true).notes)
    throw new Refusal(`limits.json allows one seller per deposit, and the deposits that no other seller has seen hold too little: ${needed(amount, fee)}. Put in another one, and long before you need it: a payment soon after a deposit is easy to guess.`);
  throw tooLittle(amount, fee, fewest(all, amount, fee, true).most);
}
