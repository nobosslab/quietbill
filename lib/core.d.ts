import type { Address, Hex, PrivateKeyAccount } from "viem";
import type { PaymentRequest } from "@0xbow/privacy-pools-v2-sdk";
import type { Bill, Receipt, Terms } from "./bill.ts";
import type { Symbol } from "./chain.ts";
import type { Entry } from "./limits.ts";
import type { Wallet } from "./pool.ts";
import { Store } from "./store.ts";
export declare const store: Store;
export declare const setup: (send: boolean) => Promise<{
    limits: string;
    transactions?: string[] | undefined;
    next?: string | undefined;
    address: `0x${string}`;
    wallet: {
        BNB: string;
        USDT: string;
    };
    registered: boolean;
}>;
export declare const deposit: (amountText: string, symbol: Symbol, send: boolean) => Promise<{
    deposit: string;
    poolFee: string;
    networkCost: string;
    public: string;
    sent: boolean;
} | {
    transaction: string;
    next: string;
    deposit: string;
    poolFee: string;
    networkCost: string;
    public: string;
    sent: boolean;
}>;
export declare const status: () => Promise<{
    rules?: {
        othersSinceDeposit: number;
        oneSellerPerDeposit: boolean;
    } | undefined;
    passes?: {
        shop: string;
        payee: `0x${string}`;
        for: string;
        used: string;
    }[] | undefined;
    BNB: {
        privacy?: string | undefined;
        waiting: string;
        needsRegistration?: string | undefined;
        canSpend: string;
    };
    USDT: {
        privacy?: string | undefined;
        waiting: string;
        needsRegistration?: string | undefined;
        canSpend: string;
    };
    notes: {
        amount: string;
        state: string;
        since: string;
        privacy: string;
    }[];
    next?: string | undefined;
    address: `0x${string}`;
    registered: boolean;
}>;
export interface BillOptions {
    symbol?: Symbol;
    days?: number;
    /** The payer's address. Then only a receipt signed by it is good. */
    to?: string;
    number?: string;
    out?: string;
}
type Wording = Pick<Terms, "text" | "price" | "issuedAt" | "expiresAt" | "uses" | "usesUntil"> & {
    token: Address;
    amount: bigint;
    payer?: Address;
    number?: string;
};
export declare function signBill(account: PrivateKeyAccount, r: Pick<PaymentRequest, "paymentId" | "noteAddressHashes" | "tag" | "paymentPubKey">, w: Wording): Promise<Bill>;
/** A price in words, and what it is in the pool right now. */
export declare function priced(amountText: string, symbol: Symbol): Promise<{
    price: string;
    token: `0x${string}`;
    amount: bigint;
}>;
/** A shop calls this with a good receipt, before it hands out the goods. */
export declare const sold: (wallet: Wallet, b: Bill, nonce: string, transaction: Hex) => Promise<void>;
export declare const bill: (amountText: string, text: string, options?: BillOptions) => Promise<{
    file: string;
    number: string;
    keep: string;
    price: string;
    validUntil: string;
    bill: Bill;
}>;
export declare const inbox: () => Promise<{
    uncollected?: {
        state: string;
        received: string;
        billOf: string;
    }[] | undefined;
    bills: {
        validUntil: string;
        received?: string | undefined;
        at?: string | undefined;
        canSpend?: boolean | undefined;
        number: string;
        text: string;
        price: string;
        state: string;
    }[];
    next?: string | undefined;
    registered: boolean;
}>;
export interface PayOptions {
    /** Highest total for the whole bill plus relay, for example "0.04 USDT". */
    maxTotal?: string;
    /** Where the receipt goes. */
    out?: string;
    /** The payer has read what the payment tells this seller about others, and wants it all the same. */
    link?: boolean;
    /** The web address that sent the bill. */
    shop?: string;
    /** The key made for this purchase. The bill may name it as its payer, and then it signs the receipt. */
    once?: PrivateKeyAccount;
}
/** The terms of a bill for somebody whose wallet cannot pay it: none yet, not registered, too little money in it, or a limit of its owner. */
export declare function termsOf(file: unknown): Promise<{
    number: string;
    text: string;
    price: string;
    payee: `0x${string}`;
    validUntil: string;
    paid: false;
}>;
/** `file` is the parsed JSON of a bill. Without `send` nothing leaves this machine except a question for the fee. */
export declare const pay: (file: unknown, send: boolean, { out, link, shop, once, maxTotal }?: PayOptions) => Promise<{
    next?: string | undefined;
    transaction: string;
    receipt: string;
    receiptChecked: boolean;
    number: string;
    text: string;
    price: string;
    payee: `0x${string}`;
    validUntil: string;
    paid: boolean;
} | {
    needsLink?: string | undefined;
    warning: string;
    privacy: string;
    checkedTotal?: string | undefined;
    totalLimit?: string | undefined;
    amount: string;
    relayerFee: string;
    total: string;
    number: string;
    text: string;
    price: string;
    payee: `0x${string}`;
    validUntil: string;
    paid: boolean;
} | {
    next?: string | undefined;
    transaction: string;
    receipt: string;
    receiptChecked: boolean;
    privacy: string;
    checkedTotal?: string | undefined;
    totalLimit?: string | undefined;
    amount: string;
    relayerFee: string;
    total: string;
    number: string;
    text: string;
    price: string;
    payee: `0x${string}`;
    validUntil: string;
    paid: boolean;
}>;
export declare const entryOf: (b: Bill) => Entry | undefined;
/** Whether paying this bill has begun, so that the money may have left. */
export declare const started: (b: Bill) => boolean;
/** Whether we have seen the payment on the chain. */
export declare const arrived: (b: Bill) => Promise<boolean>;
/** Our own copy of the receipt for this bill, signed by our wallet. */
export declare const receiptFile: (b: Bill) => string;
/** What others could guess about this payment when it was made. */
export declare const toldBy: (b: Bill) => string | undefined;
/** Pays a bill, or goes on where an earlier try stopped, and returns the receipt. */
export declare function settle(b: Bill, options?: PayOptions): Promise<Receipt>;
export declare const withdraw: (amountText: string, to: string, symbol: Symbol, send: boolean) => Promise<{
    withdraw: string;
    to: `0x${string}`;
    relayerFee: string;
    public: string;
    privacy: string;
    sent: boolean;
} | {
    transaction: string;
    withdraw: string;
    to: `0x${string}`;
    relayerFee: string;
    public: string;
    privacy: string;
    sent: boolean;
}>;
/** Out of the pool and into the other coin, in one transaction. The address that gets it needs no BNB for that. The amount is what leaves the pool:
 *  the relayer's fee and the exchange come out of it. The proof names the address and the least that must arrive there: the pool's swap contract
 *  sees to both, or nothing leaves the pool. */
export declare const withdrawAs: (amountText: string, to: string, symbol: Symbol, as: Symbol, send: boolean) => Promise<{
    withdraw: string;
    to: `0x${string}`;
    arrives: string;
    relayerFee: string;
    public: string;
    privacy: string;
    sent: boolean;
} | {
    arrives: undefined;
    arrived: string;
    transaction: string;
    withdraw: string;
    to: `0x${string}`;
    relayerFee: string;
    public: string;
    privacy: string;
    sent: boolean;
}>;
/** For money the pool's screening refused, or keeps waiting. The contract pays it only to the note's owner, so no limit applies. */
export declare const rescue: (send: boolean, waiting?: boolean) => Promise<{
    shares?: string | undefined;
    notes: {
        amount: string;
        state: string;
    }[];
    to: `0x${string}`;
    public: string;
    sent: boolean;
} | {
    transactions: string[];
    shares?: string | undefined;
    notes: {
        amount: string;
        state: string;
    }[];
    to: `0x${string}`;
    public: string;
    sent: boolean;
}>;
export declare function readJson(path: string): unknown;
export {};
