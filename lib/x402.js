// The envelope: x402 version 2 over HTTP, with one scheme of our own, "quietbill".
// Other schemes hand the server a signature that it turns into a public transfer. Here the buyer pays first, inside the
// pool, and hands over the receipt. https://github.com/coinbase/x402/blob/main/specs/transports-v2/http.md
import { createHash } from "node:crypto";
import { readBill, Refusal } from "./bill.js";
export const SCHEME = "quietbill";
export const REQUIRED = "payment-required";
export const PAYMENT = "payment-signature";
export const RESPONSE = "payment-response";
/** Not part of x402: the address of a key made for this one purchase. A shop that knows the header writes it into the bill as payer, so that nobody
 *  else can sign the receipt as his own. A shop that does not know it writes a bill for anybody, as before. */
export const PAYER = "quietbill-payer";
/** A buyer takes no more, so a shop sells no more. */
export const MOST_GOODS = 10_000_000;
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
/** What a use is signed for. `path` with the query, as it reaches the shop, `body` as its sha256. */
export const requestHash = (method, path, body) => `0x${sha256(JSON.stringify([method, path, body]))}`;
function useIn(v) {
    if (v === undefined)
        return undefined;
    const { number, signature } = (v ?? {});
    if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1)
        throw new Refusal("The uses of a pass are counted from 1.");
    if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature))
        throw new Refusal("This use of a pass is not signed.");
    return { number, signature };
}
const pack = (value) => Buffer.from(JSON.stringify(value)).toString("base64");
function unpack(value, name) {
    try {
        const v = JSON.parse(Buffer.from(value, "base64").toString("utf8"));
        if (typeof v === "object" && v !== null)
            return v;
    }
    catch { }
    throw new Refusal(`The ${name} header cannot be read.`);
}
const accepts = (b, stamp) => ({
    scheme: SCHEME,
    network: `eip155:${b.chainId}`,
    amount: b.amount,
    asset: b.token,
    payTo: b.payee,
    maxTimeoutSeconds: b.expiresAt - b.issuedAt,
    // The specification's word for "paid for good before the work starts".
    extra: { paymentFlow: "upfront", bill: b, ...(stamp === undefined ? {} : { stamp }) },
});
export const packRequired = (b, stamp, url, mimeType, error) => pack({ x402Version: 2, error, resource: { url, description: b.text, mimeType }, accepts: [accepts(b, stamp)] });
/** The path that the shop has seen. A web server in front of it may have changed it, and a use of a pass is signed for what arrives. */
export function pathIn(header, otherwise) {
    try {
        const { pathname } = new URL(unpack(header ?? "", REQUIRED).resource.url);
        return pathname.length < 500 ? pathname : otherwise; // longer ones are cut off there
    }
    catch {
        return otherwise;
    }
}
/** What one entry of `accepts` asks for, not checked yet. */
export function askedIn(entry) {
    const { extra, ...outside } = entry;
    const { bill: raw, stamp } = (extra ?? {});
    if (stamp !== undefined && (typeof stamp !== "string" || stamp.length > 1000))
        throw new Refusal("The seller's stamp cannot be read.");
    const bill = readBill(raw), inside = accepts(bill);
    // A usual client compares what stands outside with its limits. The bill inside is what gets paid.
    for (const k of ["network", "amount", "asset", "payTo"])
        if (String(outside[k]).toLowerCase() !== inside[k].toLowerCase())
            throw new Refusal(`The offer and the bill in it differ in "${k}". Nothing was paid.`);
    return { bill, ...(stamp === undefined ? {} : { stamp }) };
}
/** All entries of our scheme. */
export function entriesIn(header) {
    if (!header)
        throw new Refusal("The server wants money, but does not say how in the x402 way.");
    const offers = unpack(header, REQUIRED).accepts;
    const ours = Array.isArray(offers) ? offers.filter((a) => a?.scheme === SCHEME) : [];
    if (!ours.length)
        throw new Refusal("The server takes no private payment, only a public one. Nothing was paid.");
    return ours;
}
/** The bill a server asks for, not checked yet. */
export const billFrom = (header) => askedIn(entriesIn(header)[0]);
/** Never the part that names the owner. */
export const payloadOf = ({ payer, notes, transaction, signature }, use) => ({ payer, notes, transaction, signature, ...(use ? { use } : {}) });
export const packPayment = (r, stamp, use) => pack({ x402Version: 2, accepted: accepts(r.bill, stamp), payload: payloadOf(r, use) });
/** A payment that somebody's x402 client has packed, without what its other parts have added. An extension could put a name there. */
export function onlyPayment(header) {
    const { accepted, payload } = unpack(header, PAYMENT);
    return pack({ x402Version: 2, accepted, payload: payloadOf(payload, useIn(payload.use)) });
}
/** What a buyer claims: a receipt that `check` can read, and the stamp we put on the bill. */
export function receiptFrom(header) {
    const { accepted, payload } = unpack(header, PAYMENT);
    if (accepted?.scheme !== SCHEME || typeof payload !== "object" || payload === null)
        throw new Refusal("This is not a payment for a quiet bill.");
    const bill = readBill(accepted.extra?.bill);
    const { payer, notes, transaction, signature } = payload, use = useIn(payload.use);
    return {
        ...(use ? { use } : {}),
        bill,
        stamp: String(accepted.extra.stamp),
        receipt: { type: "quietbill-receipt", version: 1, pool: { chainId: bill.chainId, poolAddress: bill.pool }, bill, payer, notes, transaction, signature },
    };
}
export const packResponse = (v) => pack(v);
export function responseIn(header) {
    try {
        return header ? unpack(header, RESPONSE) : {};
    }
    catch {
        return {};
    }
}
