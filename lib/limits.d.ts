import type { Address, Hex } from "viem";
import type { PaidNote } from "./bill.ts";
import type { Symbol } from "./chain.ts";
export interface Limits {
    BNB?: {
        bill: string;
        day: string;
        fee: string;
        billTotal?: string;
    };
    USDT?: {
        bill: string;
        day: string;
        fee: string;
        billTotal?: string;
    };
    /** When present, only these addresses can be paid. */
    payees?: string[];
    /** So many others must have put in the same token since the last deposit of this wallet, before anything is paid. 0 or absent: no such rule. */
    othersSinceDeposit?: number;
    /** true: a deposit that one seller has seen never pays another one. Otherwise it can, when the payer agrees to it each time. */
    oneSellerPerDeposit?: boolean;
}
export declare const DEFAULT_LIMITS: Limits;
/** The two rules about privacy. A value we cannot read is refused, and not taken for "off". */
export declare function rulesOf({ othersSinceDeposit, oneSellerPerDeposit }: Limits): {
    othersSinceDeposit: number;
    oneSellerPerDeposit: boolean;
};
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
export declare function amountOf(text: string): {
    value: bigint;
    symbol: string;
};
/** The owner and the caller can each cap the full bill. Neither can raise the other's cap. */
export declare function billLimit(limits: Limits, symbol: Symbol, maxTotal?: string): bigint | undefined;
/** One payment, including the relay. The current value of all USDT shares can exceed the nominal price plus fee. */
export declare function checkBillTotal(symbol: Symbol, cap: bigint | undefined, price: bigint, fee: bigint, debit: bigint): bigint;
export declare function checkLimits(limits: Limits, ledger: Entry[], p: Pick<Entry, "id" | "to" | "symbol"> & {
    amount: bigint;
    fee: bigint;
}, now: number, own?: Address): void;
export interface Spendable {
    commitment: Hex;
    value: Hex;
    label: Hex;
}
/** Like the SDK: notes with one label are summed, every label gets a change note and, while money is due, a payment note. */
export declare function split(notes: Spendable[], amount: bigint): {
    payments: {
        label: Hex;
        value: bigint;
    }[];
    outputs: number;
};
/** The fewest notes that cover amount and fee, and among those the smallest sum, so big notes stay whole. */
export declare function fewest<N extends Spendable>(all: N[], amount: bigint, fee: bigint, payNotes: boolean): {
    notes?: N[];
    most: bigint;
};
/** For a withdrawal. Nobody gets to see a label there, so any deposit will do. */
export declare function pickNotes<N extends Spendable>(all: N[], amount: bigint, fee: bigint | undefined, payNotes: boolean): N[];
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
export declare function pickFor<N extends Spendable>(all: N[], amount: bigint, fee: bigint, seen: (label: Hex) => Seen, strict: boolean): N[];
