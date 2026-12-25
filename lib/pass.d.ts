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
    uses: Record<string, {
        order: string;
        done?: true;
    }>;
}
export declare const passAt: (url: URL) => {
    shop: string;
    file: string;
    lock: string;
};
/** A minute early, because the shop's clock may be ahead. */
export declare const ended: ({ usesUntil }: Bill) => boolean;
/** The number for this order: the one it has already, or the lowest that nobody has. */
export declare const numberFor: (p: Pass, order: string) => number | undefined;
export declare const counted: (p: Pass) => string;
export declare const lasting: ({ bill }: Pass) => string;
/** What a pass costs in privacy, and what it saves. */
export declare const passPrivacy: ({ uses }: Bill) => string;
/** Whether there is anything to look for, before a request is read to its end. */
export declare const hasPass: (store: Store, address: string) => boolean;
export declare function savePass(store: Store, url: URL, pass: Pass): void;
/** All that can still be used. Those that are over are deleted on the way. */
export declare function openPasses(store: Store): Pass[];
/** The pass for this address, when this order can have a number of it. Whether it is paid is not asked here. */
export declare const passFor: (store: Store, url: URL, order: string) => Pass | undefined;
