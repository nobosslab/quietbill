import type { Address, Hex } from "viem";
import type { Symbol } from "./chain.ts";
import type { Entry, Seen, Spendable } from "./limits.ts";
export declare const LABEL_NOTICE = "The seller sees the deposit label and can often match it to the wallet that funded the deposit.";
/** A deposit in the pool's public list. */
export interface Listed {
    commitment: bigint;
    by: Address;
    token: string;
    block: number;
    index: number;
    /** Taken back in public before a coin of it was spent. So it cannot be behind any payment. */
    left: boolean;
}
export interface Mine {
    address: Address;
    /** All notes of this wallet, also the spent ones. */
    notes: {
        commitment: Hex;
        label: Hex;
        status: string; /** It lies in a slot of one of our own bills, so a customer paid it. */
        received?: boolean;
    }[];
}
export interface Cover {
    /** How many other addresses have put in this token since this wallet did last. */
    others?: number;
    /** none: this wallet has put in nothing of this token. unknown: the list could not be read, so nobody can say. */
    why?: "none" | "unknown";
}
/** Counted from the LAST deposit of this wallet, not from the one that pays: whoever watches sees addresses, not labels, and guesses the
 *  address that came last. So an old deposit is no cover when a new one has just gone in. One address counts once, however often it comes. */
export declare function coverOf(list: Listed[] | undefined, mine: Mine, token: string): Cover;
export interface Seller {
    to: Address;
    shop?: string;
}
export type Known = Seen & {
    /** Sellers who were paid from it, this one not counted. */
    sellers: number;
    /** Somebody we have no line about knows it too. customer: the money came from somebody who paid us, and that customer knows the label too.
     *  gap: a part was spent, and payments.json does not say on what. */
    also?: "customer" | "gap";
    /** This web address has seen it, but it was another wallet that was paid. It may be one seller or two on one platform, nobody can tell. */
    moved?: boolean;
};
/** Who has seen the label of a deposit. A payment that was started counts: it may have arrived. */
export declare function seenBy(ledger: Entry[], list: Listed[] | undefined, mine: Mine, seller?: Seller): (label: Hex) => Known;
export declare function timeInWords({ others, why }: Cover, symbol: Symbol): string;
/** For `status`, where no seller is in question. */
export declare function seenInWords({ sellers, also }: Known): string;
/** What a payment with these notes tells, and in `ask` what of it is new to this seller. That needs a yes. */
export declare function told(notes: Spendable[], known: (label: Hex) => Known, cover: Cover, symbol: Symbol): {
    privacy: string;
    ask?: string;
};
