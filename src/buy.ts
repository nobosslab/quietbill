// The buyer's side: ask, read the bill, pay it privately within the limits, come back with the receipt.
// An order is written down before the money leaves and kept with its goods, so whatever breaks, the same command never pays twice.
// `buy` at the end is the command. The steps before it are shared with x402-client.ts, where somebody else's client does the asking.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseUnits } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { receiptTypedData, Refusal } from "./bill.ts";
import type { Bill, Receipt } from "./bill.ts";
import * as core from "./core.ts";
import { billFrom, MOST_GOODS, PAYMENT, packPayment, REQUIRED } from "./x402.ts";
import type { Asked } from "./x402.ts";

export interface Purchase {
  /** Sent as the body of a POST. Without it the request is a GET. */
  data?: string;
  /** The highest price the buyer agrees to, with the token: "0.002 BNB". The relayer's fee comes on top, within limits.json. Without it nothing is paid. */
  max?: string;
  /** The same request was bought before: buy it anew, not show the old goods. */
  again?: boolean;
  /** Pay also when that tells the seller something about other purchases, see `pickFor` in limits.ts. */
  link?: boolean;
  /** Told how far it is: the bill is accepted and the money is about to leave, then the payment is on the chain and the receipt goes out. */
  on?: (step: Step) => void;
}
export type Step = { step: "bill"; bill: Bill } | { step: "receipt"; receipt: Receipt };
interface Order extends Asked {
  done?: { transaction: string; type: string; at: string };
  /** The finished order before this one. It comes back when this one ends without a payment. */
  old?: Order;
}
const MOST_SHOWN = 100_000;
/** The longest wait for paid goods. A shop works five minutes at most. */
export const PATIENCE = 330_000;

export function amountOf(text: string): { value: bigint; symbol: string } {
  const [, value, symbol] = /^(\d+(?:\.\d{1,18})?) (BNB|USDT)$/.exec(text.trim()) ?? [];
  if (!value || !symbol) throw new Refusal('The most you agree to pay needs a token, like "0.002 BNB" or "3 USDT".');
  return { value: parseUnits(value, 18), symbol };
}

/** For the seller the receipt is signed by a key made for this purchase. So the receipt does not name the wallet that bought. */
async function unnamed(receipt: Receipt): Promise<Receipt> {
  const once = privateKeyToAccount(generatePrivateKey());
  const { signature: _, ...rest } = receipt;
  const statement = { ...rest, payer: once.address };
  return { ...statement, signature: await once.signTypedData(receiptTypedData(statement)) };
}

/** Stops reading at the limit, also when a small answer unpacks to a huge one. */
async function readUpTo(answer: Response, most: number): Promise<{ bytes: Buffer; whole: boolean }> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (answer.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    parts.push(part);
    if ((size += part.length) > most) return { bytes: Buffer.concat(parts).subarray(0, most), whole: false };
  }
  return { bytes: Buffer.concat(parts), whole: true };
}
/** The rest of an answer that nobody needs. When its connection broke meanwhile, that must not end the whole program. */
export const drop = (answer: Response) => void answer.body?.cancel().catch(() => {});
/** A stranger's text without the signs that can steer a terminal. */
const harmless = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "");
const words = async (answer: Response) => `answered ${answer.status} and says: "${harmless((await readUpTo(answer, 2000).catch(() => ({ bytes: Buffer.from("") }))).bytes.toString("utf8")).replace(/\s+/g, " ").trim().slice(0, 300)}"`;

function shown(file: string, type: string) {
  const bytes = readFileSync(file);
  let text: string | undefined;
  try {
    if (bytes.length <= MOST_SHOWN && !bytes.includes(0)) text = harmless(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {}
  return { type: harmless(type).slice(0, 100), goods: file, ...(text === undefined ? { size: `${bytes.length} bytes, not shown` } : { text }) };
}

/** Where everything about one request is written down. A text sent to the same address is the same order, whoever sends it: `buy` or an x402 client.
 *  `other` sets apart what `buy` cannot send. */
export function orderAt(address: string, data?: string, other?: string) {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Refusal(`"${address}" is not an address.`);
  }
  url.hash = "";
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  // Whoever sees a receipt on the way could collect the goods.
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Refusal("Only https addresses. On the way the receipt could be read.");
  const id = createHash("sha256").update(JSON.stringify([url.href, data ?? null, ...(other ? [other] : [])])).digest("hex").slice(0, 32), file = `orders/${id}.json`;
  const paid = `You have paid. Run the same command again: it sends the same receipt and pays nothing new. If ${url.host} refuses for good, delete ${core.store.path(file)} to order anew.`;
  return { url, id, file, goods: `orders/${id}.goods`, paid };
}
export type At = ReturnType<typeof orderAt>;
/** Two agents with the same order at the same time would pay twice. */
export const alone = <T>({ id }: At, work: () => Promise<T>) => core.store.exclusive(work, `orders/${id}.lock`, 400_000);

/** An order goes on only when its money may have left. Everything else is asked for again, and only the goods of an `old` one count. */
export function orderFrom({ file }: At): { order?: Order; old?: Order } {
  const order = core.store.read<Order | null>(file, null);
  if (order && !order.done && core.started(order.bill)) return { order };
  const old = order?.done ? { bill: order.bill, done: order.done } : order?.old;
  return old ? { old } : {};
}
/** The bill of an order that was begun, and whether money may have left for it. For whoever has to decide after a failure. */
export function begun(address: string, data?: string): { bill: Bill; paying: boolean } | undefined {
  const order = core.store.read<Order | null>(orderAt(address, data).file, null);
  return order ? { bill: order.bill, paying: core.started(order.bill) } : undefined;
}

export function mustBeNew({ url }: At, { bill }: Asked) {
  // A receipt for a named payer carries the wallet's own signature. And a bill from an earlier purchase would bring its receipt.
  if (bill.payer) throw new Refusal(`${url.host} wants to know who pays. Nothing was paid.`);
  if (core.started(bill)) throw new Refusal(`${url.host} sent a bill that was paid before. Nothing was paid.`);
}
function above({ price }: Bill, max: string) {
  const asks = amountOf(price), most = amountOf(max);
  return asks.symbol !== most.symbol || asks.value > most.value;
}
/** Writes the order down when the price is not above `max`. */
export function begin({ url, file }: At, asked: Asked, max: string | undefined, old?: Order): Order {
  if (max !== undefined && above(asked.bill, max)) throw new Refusal(`${url.host} asks for ${asked.bill.price}, you agreed to ${max} at most. Nothing was paid.`);
  const order = { ...asked, ...(old ? { old } : {}) };
  core.store.write(file, order);
  return order;
}
/** An order that was begun and has not arrived goes on only for somebody who agrees to its price. */
export async function mustAgree({ bill }: Order, max: string | undefined) {
  if ((max === undefined || above(bill, max)) && !(await core.arrived(bill))) throw new Refusal(`This order was begun and is not paid yet. To go on, say the price again: --max "${bill.price}"`);
}
/** Pays an order, or goes on with it. The receipt that comes back is the one for the seller, ours lies in the folder. */
export async function payFor({ url, file }: At, { bill, old }: Order, { link, on }: Pick<Purchase, "link" | "on">): Promise<Receipt> {
  const { store } = core;
  on?.({ step: "bill", bill });
  const receipt = await core.settle(bill, { shop: url.origin, ...(link ? { link } : {}) }).catch((e: Error) => {
    if (!core.started(bill)) old ? store.write(file, old) : store.remove(file);
    else if (bill.expiresAt < Date.now() / 1000) throw new Refusal(`${e.message} The bill has expired. If "status" shows that the money is still there, delete ${store.path(file)} to order anew.`);
    throw e;
  });
  on?.({ step: "receipt", receipt });
  return unnamed(receipt);
}
export const silent = ({ url, paid }: At, e: Error, payment: boolean) => new Refusal(`${url.host} does not answer: ${(e.cause as Error | undefined)?.message ?? e.message}.${payment ? ` ${paid}` : ""}`);
/** What was paid for, read to the end. */
export async function goodsIn({ url, paid }: At, answer: Response): Promise<Buffer> {
  if (!answer.ok) throw new Refusal(`${url.host} ${await words(answer)}. ${paid}`);
  const { bytes, whole } = await readUpTo(answer, MOST_GOODS).catch(() => {
    throw new Refusal(`The connection to ${url.host} broke. ${paid}`);
  });
  if (!whole) throw new Refusal(`The answer is larger than 10 MB. ${paid}`);
  return bytes;
}
export function keep({ file, goods }: At, bill: Bill, transaction: string, answer: Response, bytes: Buffer) {
  core.store.writeBytes(goods, bytes);
  const done = { transaction, type: answer.headers.get("content-type") ?? "", at: new Date().toISOString() };
  core.store.write(file, { bill, done });
  return done;
}

export async function buy(address: string, { data, max, again, link, on }: Purchase = {}) {
  const at = orderAt(address, data), { url, id, file, goods } = at, { store } = core;
  if (max !== undefined) amountOf(max);
  const send = (payment?: string) =>
    fetch(url, {
      method: data === undefined ? "GET" : "POST",
      ...(data === undefined ? {} : { body: data }),
      headers: { ...(data === undefined ? {} : { "content-type": "text/plain; charset=utf-8" }), ...(payment ? { [PAYMENT]: payment } : { connection: "close" }) }, // proving takes seconds, and by then a shop has often closed the first connection: the receipt needs a new one
      redirect: "error",
      signal: AbortSignal.timeout(payment ? PATIENCE : 30_000),
    }).catch((e: Error) => {
      throw silent(at, e, payment !== undefined);
    });

  return alone(at, async () => {
    const receiptOf = (b: Bill) => ({ price: b.price, for: b.text, receipt: core.receiptFile(b) });
    const bought = (o: Order) => ({ paid: true, note: `Bought at ${o.done!.at}, nothing new was paid. To buy it anew add --again.`, ...receiptOf(o.bill), transaction: o.done!.transaction, ...shown(store.path(goods), o.done!.type) });
    let { order, old } = orderFrom(at);
    if (old && !again) {
      store.write(file, old);
      return bought(old);
    }

    if (!order) {
      const answer = await send();
      if (answer.ok) {
        const { bytes, whole } = await readUpTo(answer, MOST_GOODS);
        if (!whole) throw new Refusal("The answer is larger than 10 MB.");
        const free = `orders/${id}.free`; // the goods of an older purchase stay
        store.writeBytes(free, bytes);
        return { paid: false, free: true, ...shown(store.path(free), answer.headers.get("content-type") ?? "") };
      }
      if (answer.status !== 402) throw new Refusal(`${url.host} ${await words(answer)}`);
      const asked = billFrom(answer.headers.get(REQUIRED));
      drop(answer);
      mustBeNew(at, asked);
      if (max === undefined) {
        const terms = await core.pay(asked.bill, false, { shop: url.origin });
        return { ...terms, next: `Nothing was paid. To buy, say the highest price you agree to: --max "${asked.bill.price}"${"needsLink" in terms ? " and --link" : ""}` };
      }
      order = begin(at, asked, max, old);
    } else await mustAgree(order, max);
    const { bill, stamp } = order;
    const receipt = await payFor(at, order, { ...(link ? { link } : {}), ...(on ? { on } : {}) });
    const answer = await send(packPayment(receipt, stamp));
    const done = keep(at, bill, receipt.transaction, answer, await goodsIn(at, answer));
    const privacy = core.toldBy(bill);
    return { paid: true, ...receiptOf(bill), transaction: done.transaction, ...(privacy ? { privacy } : {}), ...shown(store.path(goods), done.type) };
  });
}
