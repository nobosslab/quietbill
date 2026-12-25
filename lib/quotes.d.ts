import type { Address } from "viem";
import type { Bill } from "./bill.ts";
import type { Wallet } from "./pool.ts";
import type { Store } from "./store.ts";
export interface QuoteTerms {
    amount: bigint;
    token: Address;
    issuedAt: number;
    expiresAt: number;
}
export declare const newNonce: () => string;
/** The payment request for this nonce, always the same one. */
export declare const requestOf: (wallet: Wallet, nonce: string, terms: QuoteTerms) => Promise<{
    createdAt: `0x${string}`;
    expiresAt: `0x${string}`;
    amount: import("@0xbow/privacy-pools-v2-sdk").Hex;
    paymentId: import("@0xbow/privacy-pools-v2-sdk").Hex;
    noteAddressHashes: import("@0xbow/privacy-pools-v2-sdk").Hash[];
    tag: import("@0xbow/privacy-pools-v2-sdk").Hex;
    paymentPubKey: import("@0xbow/privacy-pools-v2-sdk").PublicKey;
    tokenId: `0x${string}`;
    status: import("@0xbow/privacy-pools-v2-sdk").PaymentRequestStatus;
    recipientAddress: `0x${string}`;
    fulfilledByCommitments: import("@0xbow/privacy-pools-v2-sdk").Hex[];
    consumedSlots: import("@0xbow/privacy-pools-v2-sdk").Hash[];
    scanRetiredAt?: import("@0xbow/privacy-pools-v2-sdk").Hex | undefined;
    noteSecretsMap: [import("@0xbow/privacy-pools-v2-sdk").Hash, import("@0xbow/privacy-pools-v2-sdk").Secret][];
}>;
export declare const stampOf: (wallet: Wallet, nonce: string, shop: string, digest: string, bill: Bill) => string;
/** The nonce of a stamp that this wallet wrote for exactly this. */
export declare function nonceOf(wallet: Wallet, stamp: string, shop: string, digest: string, bill: Bill): string | undefined;
export declare const LONGEST = 86400;
export declare function log(store: Store, nonce: string, tag: bigint, t: QuoteTerms): void;
/** Bills from the log that were paid, by the tags that stand on the chain. */
export declare function paidQuotes(store: Store, tags: Set<bigint>): {
    nonce: string;
    tag: bigint;
    terms: QuoteTerms;
}[];
/** After a look at the whole chain. A bill lives a day at most, and a payment is not started when it is about to end. */
export declare function dropOldQuotes(store: Store, lookedAt: number): void;
