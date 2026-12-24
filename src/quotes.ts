// Bills of a shop. Everybody can ask for a price without paying, so a bill must cost next to nothing until it is paid.
// All secrets of its payment slots follow from the wallet and one random number, the nonce. The nonce goes out with the bill and
// comes back with the receipt. A line in a log keeps it too, so that "inbox" finds the money of buyers who never came back.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { concat, keccak256, toHex } from "viem";
import type { Address, Hex } from "viem";
import type { Bill } from "./bill.ts";
import { requestFrom } from "./pool.ts";
import type { Wallet } from "./pool.ts";
import type { Store } from "./store.ts";

const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
export interface QuoteTerms {
  amount: bigint;
  token: Address;
  issuedAt: number;
  expiresAt: number;
}
export const newNonce = () => randomBytes(16).toString("hex");

const mac = (wallet: Wallet, use: string, text: string) =>
  createHmac("sha512", keccak256(concat([toHex(`quietbill shop ${use}`), wallet.keys.viewingPrivateKey]))).update(text).digest();
const secret = (wallet: Wallet, nonce: string, i: number): Hex => toHex(BigInt(`0x${mac(wallet, "secrets", `${nonce}:${i}`).toString("hex")}`) % FIELD, { size: 32 });

/** The payment request for this nonce, always the same one. */
export const requestOf = (wallet: Wallet, nonce: string, terms: QuoteTerms) => requestFrom(wallet, (i) => secret(wallet, nonce, i), terms);

/** Ties a bill to this shop and to the request it was written for: a paid bill for a short text must not buy a long one. */
const seal = (wallet: Wallet, nonce: string, shop: string, digest: string, bill: Bill) =>
  mac(wallet, "stamp", JSON.stringify([nonce, shop, digest, bill.signature.toLowerCase()])).subarray(0, 32);
export const stampOf = (wallet: Wallet, nonce: string, shop: string, digest: string, bill: Bill) => `${nonce}.${seal(wallet, nonce, shop, digest, bill).toString("hex")}`;
/** The nonce of a stamp that this wallet wrote for exactly this. */
export function nonceOf(wallet: Wallet, stamp: string, shop: string, digest: string, bill: Bill): string | undefined {
  const [, nonce, tag] = /^([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(stamp) ?? [];
  return nonce && tag && timingSafeEqual(Buffer.from(tag, "hex"), seal(wallet, nonce, shop, digest, bill)) ? nonce : undefined;
}

// ---- the log, one file a day ----

const DAY = 86_400;
export const LONGEST = DAY;
const dayOf = (s: number) => new Date(s * 1000).toISOString().slice(0, 10);

export function log(store: Store, nonce: string, tag: bigint, t: QuoteTerms) {
  mkdirSync(store.path("quotes"), { recursive: true, mode: 0o700 });
  // The line break comes first, so that a line cut off by a crash does not spoil the next one.
  appendFileSync(store.path(`quotes/${dayOf(t.issuedAt)}.log`), `\n${tag} ${nonce} ${t.amount} ${t.token} ${t.issuedAt} ${t.expiresAt} .`, { mode: 0o600 });
}

/** Bills from the log that were paid, by the tags that stand on the chain. */
export function paidQuotes(store: Store, tags: Set<bigint>): { nonce: string; tag: bigint; terms: QuoteTerms }[] {
  if (tags.size === 0 || !existsSync(store.path("quotes"))) return [];
  const wanted = new Set([...tags].map(String));
  return readdirSync(store.path("quotes")).filter((f) => f.endsWith(".log")).flatMap((f) =>
    readFileSync(store.path(`quotes/${f}`), "utf8").split("\n").flatMap((line) => {
      const [tag, nonce, amount, token, issuedAt, expiresAt, end] = line.split(" ");
      if (end !== "." || !wanted.has(tag!)) return []; // also a line cut off by a crash
      return nonce && amount && token ? [{ nonce, tag: BigInt(tag!), terms: { amount: BigInt(amount), token: token as Address, issuedAt: Number(issuedAt), expiresAt: Number(expiresAt) } }] : [];
    }),
  );
}
/** After a look at the whole chain. A bill lives a day at most, and a payment is not started when it is about to end. */
export function dropOldQuotes(store: Store, lookedAt: number) {
  if (!existsSync(store.path("quotes"))) return;
  for (const f of readdirSync(store.path("quotes"))) if (f.endsWith(".log") && f < dayOf(lookedAt - 3 * DAY)) store.remove(`quotes/${f}`);
}
