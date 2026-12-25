// The signing layer: a bill signed by the payee, a receipt signed by the payer. No Node-only imports here.
import { formatUnits, getAddress, hashTypedData, isAddress, isAddressEqual, recoverTypedDataAddress, zeroAddress } from "viem";
import type { Address, Hex } from "viem";
import { poseidon1 } from "poseidon-lite/poseidon1";
import { CHAIN_ID, POOL, symbolOf } from "./chain.ts";

/** Refused on purpose: the message is meant for the person or agent who asked. */
export class Refusal extends Error {}

export interface Request {
  paymentId: Hex;
  noteAddressHashes: Hex[];
  tag: Hex;
  paymentPubKey: Hex;
}

export interface Terms {
  type: "quietbill";
  version: 1;
  chainId: number;
  pool: Address;
  number: string;
  text: string;
  /** The price in words, "0.01 BNB" or "12 USDT". `amount` is what counts. */
  price: string;
  payee: Address;
  /** Who the bill is for. Without it anybody can pay, and the receipt's payer is only the payer's own word. */
  payer?: Address;
  token: Address;
  /** Smallest units of `token`, decimal. */
  amount: string;
  issuedAt: number;
  expiresAt: number;
  request: Request;
}
export type Bill = Terms & { signature: Hex };

export interface PaidNote {
  commitment: Hex;
  noteAddressHash: Hex;
  value: string;
  tokenId: Address;
  label: Hex;
}
export interface Statement {
  type: "quietbill-receipt";
  version: 1;
  pool: { chainId: number; poolAddress: Address };
  bill: Bill;
  payer: Address;
  notes: PaidNote[];
  transaction: Hex;
}
export type Receipt = Statement & { signature: Hex };

export const MAX_TEXT = 500;
const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

const domain = (chainId: number, pool: Address) =>
  ({ name: "Quiet Bill", version: "1", chainId, verifyingContract: pool }) as const;

export function billTypedData(b: Terms) {
  return {
    domain: domain(b.chainId, b.pool),
    primaryType: "Bill",
    types: {
      Bill: [
        { name: "number", type: "string" },
        { name: "text", type: "string" },
        { name: "price", type: "string" },
        { name: "payee", type: "address" },
        { name: "payer", type: "address" },
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
        { name: "issuedAt", type: "uint256" },
        { name: "expiresAt", type: "uint256" },
        { name: "paymentId", type: "uint256" },
        { name: "noteAddressHashes", type: "uint256[]" },
        { name: "tag", type: "uint256" },
        { name: "paymentPubKey", type: "uint256" },
      ],
    },
    message: {
      number: b.number,
      text: b.text,
      price: b.price,
      payee: b.payee,
      payer: b.payer ?? zeroAddress, // an open bill
      token: b.token,
      amount: BigInt(b.amount),
      issuedAt: BigInt(b.issuedAt),
      expiresAt: BigInt(b.expiresAt),
      paymentId: BigInt(b.request.paymentId),
      noteAddressHashes: b.request.noteAddressHashes.map(BigInt),
      tag: BigInt(b.request.tag),
      paymentPubKey: BigInt(b.request.paymentPubKey),
    },
  } as const;
}

export function receiptTypedData(r: Statement) {
  return {
    domain: domain(r.pool.chainId, r.pool.poolAddress),
    primaryType: "Receipt",
    types: {
      Receipt: [
        { name: "payer", type: "address" },
        { name: "bill", type: "bytes32" },
        { name: "notes", type: "Note[]" },
        { name: "transaction", type: "bytes32" },
      ],
      Note: [
        { name: "commitment", type: "uint256" },
        { name: "noteAddressHash", type: "uint256" },
        { name: "value", type: "uint256" },
        { name: "tokenId", type: "address" },
        { name: "label", type: "uint256" },
      ],
    },
    message: {
      payer: r.payer,
      bill: hashTypedData(billTypedData(r.bill)),
      notes: r.notes.map((n) => ({
        commitment: BigInt(n.commitment),
        noteAddressHash: BigInt(n.noteAddressHash),
        value: BigInt(n.value),
        tokenId: n.tokenId,
        label: BigInt(n.label),
      })),
      transaction: r.transaction,
    },
  } as const;
}

const signedBy = async (who: Address, data: Parameters<typeof recoverTypedDataAddress>[0]) => {
  try {
    return isAddressEqual(await recoverTypedDataAddress(data), who);
  } catch {
    return false;
  }
};
export const billSigned = (b: Bill) => signedBy(b.payee, { ...billTypedData(b), signature: b.signature });
export const receiptSigned = (r: Receipt) => signedBy(r.payer, { ...receiptTypedData(r), signature: r.signature });

// ---- reading files that came from somebody else ----

type Loose = Record<string, unknown>;
const bad = (what: string): never => {
  throw new Refusal(`Not a valid file: ${what}.`);
};
function object(v: unknown, name: string, keys: string[]): Loose {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return bad(`${name} is missing`);
  // An unknown key would sit outside the signature, so nobody could tell who wrote it.
  for (const k of Object.keys(v)) if (!keys.includes(k)) bad(`${name} has an unknown field "${k.slice(0, 40).replace(/[^\w .-]/g, "?")}"`);
  return v as Loose;
}
function line(v: unknown, name: string, max: number): string {
  if (typeof v !== "string" || !v.trim() || v.length > max) return bad(`${name} must be 1 to ${max} characters`);
  // Control and direction characters can make a terminal or a page show something else than what was signed.
  if (/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(v)) return bad(`${name} contains invisible characters`);
  return v;
}
function hex(v: unknown, name: string, bytes = 32): Hex {
  if (typeof v !== "string" || !new RegExp(`^0x[0-9a-fA-F]{1,${bytes * 2}}$`).test(v)) return bad(`${name} is not hex`);
  return v as Hex;
}
function field(v: unknown, name: string): Hex {
  const h = hex(v, name);
  if (BigInt(h) === 0n || BigInt(h) >= FIELD) bad(`${name} is out of range`);
  return h;
}
function address(v: unknown, name: string): Address {
  if (typeof v !== "string" || !isAddress(v, { strict: false })) return bad(`${name} is not an address`);
  return getAddress(v);
}
function amount(v: unknown, name: string): string {
  if (typeof v !== "string" || !/^[1-9]\d{0,37}$/.test(v)) return bad(`${name} is not a positive whole number`);
  return v;
}
function time(v: unknown, name: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0 || v > 4_102_444_800) return bad(`${name} is not a time before the year 2100`);
  return v;
}
function list(v: unknown, name: string): unknown[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > 5) return bad(`${name} must have 1 to 5 entries`);
  return v;
}
function distinct(values: Hex[], name: string) {
  if (new Set(values.map(BigInt)).size !== values.length) bad(`${name} repeats`);
}

export function readBill(v: unknown): Bill {
  const keys = ["type", "version", "chainId", "pool", "number", "text", "price", "payee", "payer", "token", "amount"];
  const b = object(v, "the bill", [...keys, "issuedAt", "expiresAt", "request", "signature"]);
  if (b.type !== "quietbill" || b.version !== 1) bad("this is not a Quiet Bill, version 1");
  const r = object(b.request, "request", ["paymentId", "noteAddressHashes", "tag", "paymentPubKey"]);
  const bill: Bill = {
    type: "quietbill",
    version: 1,
    chainId: time(b.chainId, "chainId"),
    pool: address(b.pool, "pool"),
    number: line(b.number, "number", 40),
    text: line(b.text, "text", MAX_TEXT),
    price: line(b.price, "price", 60),
    payee: address(b.payee, "payee"),
    ...(b.payer === undefined ? {} : { payer: address(b.payer, "payer") }),
    token: address(b.token, "token"),
    amount: amount(b.amount, "amount"),
    issuedAt: time(b.issuedAt, "issuedAt"),
    expiresAt: time(b.expiresAt, "expiresAt"),
    request: {
      paymentId: field(r.paymentId, "paymentId"),
      noteAddressHashes: list(r.noteAddressHashes, "noteAddressHashes").map((h) => field(h, "noteAddressHash")),
      tag: field(r.tag, "tag"),
      paymentPubKey: hex(r.paymentPubKey, "paymentPubKey"),
    },
    signature: hex(b.signature, "signature", 65),
  };
  distinct(bill.request.noteAddressHashes, "noteAddressHashes");
  if (bill.payer === zeroAddress) bad("the payer is the empty address"); // it would sign like an open bill
  // The payee finds the payment by this tag. With a wrong one the money would arrive and nobody would notice.
  if (poseidon1([bill.request.paymentId]) !== BigInt(bill.request.tag)) bad("the tag does not belong to the paymentId");
  // The price in words must not say something else than the amount. USDT shares are compared with the rate, when paying and when checking.
  if (!symbolOf(bill.token)) bad("we do not know its token");
  if (symbolOf(bill.token) === "USDT" && !/^\d+(\.\d{1,18})? USDT$/.test(bill.price)) bad(`the price must be in USDT, it says "${bill.price}"`);
  if (symbolOf(bill.token) === "BNB" && bill.price !== `${formatUnits(BigInt(bill.amount), 18)} BNB`)
    bad(`the price says "${bill.price}", the amount says ${formatUnits(BigInt(bill.amount), 18)} BNB`);
  return bill;
}

export function readReceipt(v: unknown): Receipt {
  const r = object(v, "the receipt", ["type", "version", "pool", "bill", "payer", "notes", "transaction", "signature"]);
  if (r.type !== "quietbill-receipt" || r.version !== 1) bad("this is not a Quiet Bill receipt, version 1");
  const pool = object(r.pool, "pool", ["chainId", "poolAddress"]);
  const receipt: Receipt = {
    type: "quietbill-receipt",
    version: 1,
    pool: { chainId: time(pool.chainId, "pool.chainId"), poolAddress: address(pool.poolAddress, "pool.poolAddress") },
    bill: readBill(r.bill),
    payer: address(r.payer, "payer"),
    notes: list(r.notes, "notes").map((x) => {
      const n = object(x, "a note", ["commitment", "noteAddressHash", "value", "tokenId", "label"]);
      return {
        commitment: field(n.commitment, "commitment"),
        noteAddressHash: field(n.noteAddressHash, "noteAddressHash"),
        value: amount(n.value, "value"),
        tokenId: address(n.tokenId, "tokenId"),
        label: field(n.label, "label"),
      };
    }),
    transaction: hex(r.transaction, "transaction"),
    signature: hex(r.signature, "signature", 65),
  };
  distinct(receipt.notes.map((n) => n.noteAddressHash), "noteAddressHash");
  return receipt;
}

export const onKnownPool = (chainId: number, pool: Address) => chainId === CHAIN_ID && isAddressEqual(pool, POOL);
