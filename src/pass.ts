// The buyer's open passes: one payment, many requests. One file for each address of a shop, with the key that signs every use and is deleted with it.
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import type { Hex } from "viem";
import type { Bill } from "./bill.ts";
import type { Store } from "./store.ts";

export interface Pass {
  /** The address without the part after "?". */
  shop: string;
  /** The path as the shop sees it, every use is signed for it. */
  path: string;
  bill: Bill;
  stamp?: string;
  /** Made for this pass alone. The bill names its address as the payer. */
  key: Hex;
  /** By number: which order has it. `done`: its goods are here, or the shop has shown that the number went to another request. */
  uses: Record<string, { order: string; done?: true }>;
}
export const passAt = (url: URL) => {
  const shop = url.origin + url.pathname, id = createHash("sha256").update(shop).digest("hex").slice(0, 32);
  return { shop, file: `passes/${id}.json`, lock: `passes/${id}.lock` };
};
/** A minute early, because the shop's clock may be ahead. */
export const ended = ({ usesUntil }: Bill) => usesUntil !== undefined && usesUntil - 60 <= Date.now() / 1000;
const all = ({ bill }: Pass) => Array.from({ length: bill.uses! }, (_, i) => i + 1);
/** The number for this order: the one it has already, or the lowest that nobody has. */
export const numberFor = (p: Pass, order: string) => all(p).find((n) => p.uses[n]?.order === order && !p.uses[n]!.done) ?? all(p).find((n) => !p.uses[n]);
const day = (s: number) => `${new Date(s * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
export const counted = (p: Pass) => `Pass: ${Object.keys(p.uses).length} of ${p.bill.uses} used`;
export const lasting = ({ bill }: Pass) => `It ends ${day(bill.usesUntil!)}.`;
/** What a pass costs in privacy, and what it saves. */
export const passPrivacy = ({ uses }: Bill) => `The seller knows that these ${uses} requests come from one buyer. The public sees one payment instead of ${uses}.`;

/** Whether there is anything to look for, before a request is read to its end. */
export const hasPass = (store: Store, address: string) => /^https?:/.test(address) && existsSync(store.path(passAt(new URL(address)).file));
/** Nothing is left to do with it: it has ended, or every number has brought its goods. Then its key goes too. */
const over = (p: Pass) => ended(p.bill) || all(p).every((n) => p.uses[n]?.done);
export function savePass(store: Store, url: URL, pass: Pass) {
  over(pass) ? store.remove(passAt(url).file) : store.write(passAt(url).file, pass);
}
/** All that can still be used. Those that are over are deleted on the way. */
export function openPasses(store: Store): Pass[] {
  if (!existsSync(store.path("passes"))) return [];
  return readdirSync(store.path("passes")).filter((f) => f.endsWith(".json")).flatMap((f) => {
    const pass = store.read<Pass | null>(`passes/${f}`, null);
    if (pass && over(pass)) store.remove(`passes/${f}`);
    return pass && !over(pass) ? [pass] : [];
  });
}
/** The pass for this address, when this order can have a number of it. Whether it is paid is not asked here. */
export const passFor = (store: Store, url: URL, order: string) => openPasses(store).find((p) => p.shop === passAt(url).shop && numberFor(p, order) !== undefined);
