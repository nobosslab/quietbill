// One more scheme for the official x402 client (npm @x402/fetch, version 2), so that it can buy from a quiet shop.
// The client reads the 402, picks an offer and sends the request again. We check the bill, pay it inside the pool and give the receipt.
// It shows a scheme the offer, but not the address, not the request and not whether the goods came. Without these nobody could say whether an
// order was paid before, or which deposit this seller has seen. So its requests go through `fetch` below. A bill that came another way is refused.
import type { SchemeNetworkClient } from "@x402/core/types";
import { Refusal } from "./bill.ts";
import { mustBeProxied } from "./proxy.ts";
import type { Receipt } from "./bill.ts";
import { alone, amountOf, begin, drop, goodsIn, keep, mustAgree, mustBeNew, newKey, openPass, orderAt, orderFrom, PATIENCE, payFor, silent, takeUse, useNow } from "./buy.ts";
import type { At, Purchase } from "./buy.ts";
import { store } from "./core.ts";
import { hasPass } from "./pass.ts";
import { CHAIN_ID, TOKENS } from "./chain.ts";
import { askedIn, entriesIn, onlyPayment, packPayment, pathIn, PAYER, PAYMENT, payloadOf, receiptFrom, REQUIRED, SCHEME, sha256 } from "./x402.ts";

type Fetch = typeof globalThis.fetch;
/** `max` caps the price, `maxTotal` includes the relay. The owner's limits.json always applies. */
export interface Options extends Pick<Purchase, "max" | "maxTotal" | "link" | "on"> {
  /** Sends the requests, default the one of Node. */
  fetch?: Fetch;
}

/** For what a stranger wrote and may be no offer of ours at all. */
function attempt<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {}
}

/** What `buy` could send too has the same order there, so either of them can finish it. */
function orderOf({ url, method, headers }: Request, body: Buffer): At {
  if (/^multipart\//i.test(headers.get("content-type") ?? "")) throw new Refusal("A form looks different each time it is sent, so nobody could tell whether it was paid before. Send a text or bytes.");
  const text = body.toString("utf8");
  if (method === "GET") return orderAt(url);
  if (method === "POST" && Buffer.from(text).equals(body)) return orderAt(url, text);
  return { ...orderAt(url, body.toString("base64"), method), asks: { method, body: sha256(body) } };
}

export function quietbill({ max, maxTotal, link, on, fetch }: Options = {}) {
  mustBeProxied();
  const most = max === undefined ? undefined : amountOf(max), send: Fetch = fetch ?? ((...a) => globalThis.fetch(...a));
  if (maxTotal !== undefined && most && amountOf(maxTotal).symbol !== most.symbol) throw new Refusal("Use the same token for max and maxTotal.");
  if (maxTotal !== undefined && !most) amountOf(maxTotal);
  const how = { maxTotal, ...(link ? { link } : {}), ...(on ? { on } : {}) }, way = { ...how, ...(max === undefined ? {} : { max }) };
  /** By the signature of a bill: the order it came for, the key we made for it and when we began to ask, or why it cannot be paid. */
  const asked = new Map<string, (At & { since: number; once: ReturnType<typeof newKey>; path: string }) | Refusal>();
  // Not answer.clone(): reading only a part of a copy, as with goods that are too large, would wait for ever.
  const whole = (bytes: Buffer, answer: Response) => Object.defineProperty(new Response(bytes.length ? new Uint8Array(bytes) : null, answer), "url", { value: answer.url });

  /** `show` sends the request with a receipt, as often as `work` asks for it. */
  async function patiently<T>(at: At, request: Request, work: (show: (payment: string) => Promise<Response>) => Promise<T>): Promise<T> {
    const stop = new AbortController(), late = setTimeout(() => stop.abort(new Error("it took too long")), PATIENCE);
    const signal = AbortSignal.any([request.signal, stop.signal]);
    const once = (payment: string) => {
      const paid = new Request(request.clone(), { redirect: "error" });
      paid.headers.set(PAYMENT, payment);
      return send(paid, { signal }); // a signal inside the request is forgotten when Node tidies its memory, and a slow seller could hold us for ever
    };
    try {
      // Proving takes seconds, and by then a shop has often closed the first connection. One receipt gets the same goods each time, so it can go twice.
      return await work((payment) => once(payment).catch((e) => (/UND_ERR_SOCKET|ECONNRESET|EPIPE/.test(e.cause?.code) ? once(payment) : Promise.reject(e))).catch((e: Error) => { throw silent(at, e, true); }));
    } catch (e) {
      stop.abort(); // nobody reads the rest of the answer
      throw e;
    } finally {
      clearTimeout(late);
    }
  }
  /** Shows the receipt, and keeps the goods before anybody else sees them. */
  const collect = (at: At, request: Request, payment: string) =>
    patiently(at, request, async (show) => {
      const { bill, receipt } = receiptFrom(payment), answer = await show(payment);
      const bytes = await goodsIn(at, answer);
      await alone(at, async () => {
        // Somebody else may have got the same goods meanwhile, and paid for new ones. That order must stay.
        if (orderFrom(at).order?.bill.signature === bill.signature) keep(at, bill, String(receipt.transaction), answer, bytes);
      });
      return whole(bytes, answer);
    });
  /** One request out of an open pass. Undefined when there is none. */
  const throughPass = (at: At, request: Request) =>
    alone(at, async () => {
      const { order, old } = orderFrom(at), next = () => takeUse(at, way, old);
      const mine = order?.use ? order : order ? undefined : (await next())?.order;
      return mine && patiently(at, request, async (show) => {
        const { bytes, answer } = await useNow(at, mine, show, next);
        return whole(bytes, answer);
      });
    });

  return {
    scheme: SCHEME,
    /** For `setSpendControls`: until you name another token, the x402 client pays in dollar coins only. */
    assets: Object.entries(TOKENS).filter(([symbol]) => !most || symbol === most.symbol).map(([, { id }]) => ({ network: `eip155:${CHAIN_ID}` as const, asset: id })),

    fetch: (async (input, init) => {
      const request = new Request(input, init), copy = request.clone(), payment = request.headers.get(PAYMENT), since = Date.now();
      const where = async () => orderOf(copy, Buffer.from(await copy.clone().arrayBuffer()));
      const claim = payment ? attempt(() => receiptFrom(payment)) : undefined;
      if (payment && claim && !claim.use) return collect(await where(), copy, onlyPayment(payment));
      // For a use of a pass the order on the disk counts, it holds the header that belongs to it.
      if (claim || hasPass(store, copy.url)) {
        const at = await where().catch(() => undefined), got = at && (claim || orderFrom(at).order?.use || openPass(at)) && (await throughPass(at, copy));
        if (got) return got;
        if (claim) throw new Refusal("The pass that this request was to use has ended or is used up. Nothing new was paid. Ask again.");
      }

      const once = newKey();
      request.headers.set(PAYER, once.address);
      const answer = await send(request);
      if (answer.status !== 402) return answer;
      const at = await where().catch((e: Error) => new Refusal(e.message)), { order } = at instanceof Refusal ? {} : orderFrom(at);
      if (order && !(at instanceof Refusal)) {
        // Paid, and the goods never came. The old receipt goes out again, whatever the seller asks for now, also when he now wants a public payment.
        drop(answer);
        if (max !== undefined) await mustAgree(order, max);
        return collect(at, copy, packPayment(await alone(at, () => payFor(at, order, how)), order.stamp));
      }
      for (const entry of attempt(() => entriesIn(answer.headers.get(REQUIRED))) ?? []) {
        const bill = attempt(() => askedIn(entry).bill);
        if (bill) asked.set(bill.signature, answer.redirected ? new Refusal(`${request.url} leads on to ${answer.url}. Ask there.`) : at instanceof Refusal ? at : { ...at, since, once, path: pathIn(answer.headers.get(REQUIRED), at.url.pathname) });
      }
      while (asked.size > 1000) asked.delete(asked.keys().next().value!);
      return answer;
    }) as Fetch,

    async createPaymentPayload(_version, wanted, context) {
      const offer = askedIn(wanted), at = asked.get(offer.bill.signature), cap = context?.maxAmountPerPayment;
      if (!at) throw new Refusal("Nobody has seen the request that this bill is for, so it cannot be paid safely. Give the x402 client the fetch of this scheme: wrapFetchWithPayment(quiet.fetch, client).");
      if (at instanceof Refusal) throw at;
      if (cap !== undefined && BigInt(offer.bill.amount) > BigInt(cap)) throw new Refusal(`${at.url.host} asks for more than the x402 client allows. Nothing was paid.`);
      const { key, address } = at.once;
      if (offer.bill.uses) {
        const { use, receipt } = receiptFrom(await alone(at, async () => {
          const { order, old } = orderFrom(at);
          if (order && !order.use) throw new Refusal(`The same order was paid a moment ago. ${at.paid}`);
          if (!order) mustBeNew(at, offer, address);
          return (order ?? (await takeUse(at, way, old, { ...offer, key, path: at.path }))!.order).use!.payment;
        }));
        return { x402Version: 2, payload: { ...payloadOf(receipt as unknown as Receipt, use) } };
      }
      const receipt = await alone(at, () => {
        const { order, old } = orderFrom(at);
        if (order && order.bill.signature !== offer.bill.signature) throw new Refusal(`The same order was paid a moment ago. ${at.paid}`);
        // Somebody lost patience with a first call and made a second one, while the first got its goods after all.
        if (old?.done && Date.parse(old.done.at) >= at.since) throw new Refusal("The same order was bought while this one was under way. Nothing was paid. Ask again to buy it anew.");
        if (!order) mustBeNew(at, offer, address);
        return payFor(at, order ?? begin(at, { ...offer, key }, max, old), how);
      });
      return { x402Version: 2, payload: { ...payloadOf(receipt) } };
    },
  } satisfies SchemeNetworkClient & { fetch: Fetch; assets: unknown };
}
