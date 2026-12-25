// The envelope: x402 version 2 over HTTP, with one scheme of our own, "quietbill".
// Other schemes hand the server a signature that it turns into a public transfer. Here the buyer pays first, inside the
// pool, and hands over the receipt. https://github.com/coinbase/x402/blob/main/specs/transports-v2/http.md
import { createHash } from "node:crypto";
import type { Hex } from "viem";
import { readBill, Refusal } from "./bill.ts";
import type { Bill, Receipt } from "./bill.ts";

export const SCHEME = "quietbill";
export const REQUIRED = "payment-required";
export const PAYMENT = "payment-signature";
export const RESPONSE = "payment-response";
/** Not part of x402: the address of a key made for this one purchase. A shop that knows the header writes it into the bill as payer, so that nobody
 *  else can sign the receipt as his own. A shop that does not know it writes a bill for anybody, as before. */
export const PAYER = "quietbill-payer";
/** A buyer takes no more, so a shop sells no more. */
export const MOST_GOODS = 10_000_000;

interface Accepts {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { paymentFlow: "upfront"; bill: Bill; /** The seller's own mark, returned as it came. */ stamp?: string };
}
export interface Required {
  x402Version: 2;
  error: string;
  resource: { url: string; description: string; mimeType: string };
  accepts: Accepts[];
}
/** The receipt without its bill, which `accepted` repeats already. Together they stay near 4 kB, small enough for a header. */
type Payload = Omit<Receipt, "type" | "version" | "pool" | "bill" | "owner"> & { use?: Use };
/** One request out of a pass: which one, signed by the payer in the bill over the bill, the number and the hash of the request. */
export interface Use {
  number: number;
  signature: Hex;
}
export const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
/** What a use is signed for. `path` with the query, as it reaches the shop, `body` as its sha256. */
export const requestHash = (method: string, path: string, body: string) => `0x${sha256(JSON.stringify([method, path, body]))}` as Hex;
function useIn(v: unknown): Use | undefined {
  if (v === undefined) return undefined;
  const { number, signature } = (v ?? {}) as Partial<Use>;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) throw new Refusal("The uses of a pass are counted from 1.");
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) throw new Refusal("This use of a pass is not signed.");
  return { number, signature };
}

const pack = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
function unpack(value: string, name: string): any {
  try {
    const v = JSON.parse(Buffer.from(value, "base64").toString("utf8"));
    if (typeof v === "object" && v !== null) return v;
  } catch {}
  throw new Refusal(`The ${name} header cannot be read.`);
}

const accepts = (b: Bill, stamp?: string): Accepts => ({
  scheme: SCHEME,
  network: `eip155:${b.chainId}`,
  amount: b.amount,
  asset: b.token,
  payTo: b.payee,
  maxTimeoutSeconds: b.expiresAt - b.issuedAt,
  // The specification's word for "paid for good before the work starts".
  extra: { paymentFlow: "upfront", bill: b, ...(stamp === undefined ? {} : { stamp }) },
});

export const packRequired = (b: Bill, stamp: string, url: string, mimeType: string, error: string) =>
  pack({ x402Version: 2, error, resource: { url, description: b.text, mimeType }, accepts: [accepts(b, stamp)] } satisfies Required);

export interface Asked {
  bill: Bill;
  stamp?: string;
}
/** The path that the shop has seen. A web server in front of it may have changed it, and a use of a pass is signed for what arrives. */
export function pathIn(header: string | null, otherwise: string): string {
  try {
    const { pathname } = new URL((unpack(header ?? "", REQUIRED) as Required).resource.url);
    return pathname.length < 500 ? pathname : otherwise; // longer ones are cut off there
  } catch {
    return otherwise;
  }
}
/** What one entry of `accepts` asks for, not checked yet. */
export function askedIn(entry: unknown): Asked {
  const { extra, ...outside } = entry as Accepts;
  const { bill: raw, stamp } = (extra ?? {}) as { bill?: unknown; stamp?: unknown };
  if (stamp !== undefined && (typeof stamp !== "string" || stamp.length > 1000)) throw new Refusal("The seller's stamp cannot be read.");
  const bill = readBill(raw), inside = accepts(bill);
  // A usual client compares what stands outside with its limits. The bill inside is what gets paid.
  for (const k of ["network", "amount", "asset", "payTo"] as const)
    if (String(outside[k]).toLowerCase() !== inside[k].toLowerCase()) throw new Refusal(`The offer and the bill in it differ in "${k}". Nothing was paid.`);
  return { bill, ...(stamp === undefined ? {} : { stamp }) };
}
/** All entries of our scheme. */
export function entriesIn(header: string | null): unknown[] {
  if (!header) throw new Refusal("The server wants money, but does not say how in the x402 way.");
  const offers: unknown[] = unpack(header, REQUIRED).accepts;
  const ours = Array.isArray(offers) ? offers.filter((a) => (a as Accepts)?.scheme === SCHEME) : [];
  if (!ours.length) throw new Refusal("The server takes no private payment, only a public one. Nothing was paid.");
  return ours;
}
/** The bill a server asks for, not checked yet. */
export const billFrom = (header: string | null) => askedIn(entriesIn(header)[0]);

/** Never the part that names the owner. */
export const payloadOf = ({ payer, notes, transaction, signature }: Omit<Payload, "use">, use?: Use): Payload => ({ payer, notes, transaction, signature, ...(use ? { use } : {}) });
export const packPayment = (r: Receipt, stamp?: string, use?: Use) => pack({ x402Version: 2, accepted: accepts(r.bill, stamp), payload: payloadOf(r, use) });
/** A payment that somebody's x402 client has packed, without what its other parts have added. An extension could put a name there. */
export function onlyPayment(header: string): string {
  const { accepted, payload } = unpack(header, PAYMENT);
  return pack({ x402Version: 2, accepted, payload: payloadOf(payload, useIn(payload.use)) });
}
/** What a buyer claims: a receipt that `check` can read, and the stamp we put on the bill. */
export function receiptFrom(header: string): { bill: Bill; stamp: string; receipt: Record<string, unknown>; use?: Use } {
  const { accepted, payload } = unpack(header, PAYMENT);
  if (accepted?.scheme !== SCHEME || typeof payload !== "object" || payload === null) throw new Refusal("This is not a payment for a quiet bill.");
  const bill = readBill(accepted.extra?.bill);
  const { payer, notes, transaction, signature } = payload, use = useIn(payload.use);
  return {
    ...(use ? { use } : {}),
    bill,
    stamp: String(accepted.extra.stamp),
    receipt: { type: "quietbill-receipt", version: 1, pool: { chainId: bill.chainId, poolAddress: bill.pool }, bill, payer, notes, transaction, signature },
  };
}

/** `use` comes with "use_taken": the signature under which this number went to another request. Without it the buyer believes nothing. */
export interface Settled {
  success: boolean;
  transaction: string;
  network: string;
  payer?: string;
  errorReason?: "invalid_receipt" | "use_taken" | "work_failed" | "pass_over";
  use?: { request: Hex; signature: Hex };
}
export const packResponse = (v: Settled) => pack(v);
export function responseIn(header: string | null): Partial<Settled> {
  try {
    return header ? unpack(header, RESPONSE) : {};
  } catch {
    return {};
  }
}
