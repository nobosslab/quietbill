import type { Address, Hex } from "viem";
/** Refused on purpose: the message is meant for the person or agent who asked. */
export declare class Refusal extends Error {
}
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
    /** Until when it can be paid. */
    expiresAt: number;
    /** A pass: one payment for so many requests, until `usesUntil`. Every request is signed by `payer`, so a pass always names one. */
    uses?: number;
    usesUntil?: number;
    request: Request;
}
export type Bill = Terms & {
    signature: Hex;
};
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
    pool: {
        chainId: number;
        poolAddress: Address;
    };
    bill: Bill;
    payer: Address;
    notes: PaidNote[];
    transaction: Hex;
}
/** Whose purchase it was. The payer in the bill is then a key made for this one purchase, and only the owner's own copy of the receipt has this part.
 *  Wallet and key sign the same sentence: without the wallet anybody could be named, without the key anybody could name himself. */
export interface Owner {
    wallet: Address;
    /** By the wallet. */
    signature: Hex;
    /** By the payer. */
    payerSignature: Hex;
}
export type Receipt = Statement & {
    signature: Hex;
    owner?: Owner;
};
export declare const MAX_TEXT = 500;
export declare const MOST_USES = 10000;
export declare function billTypedData(b: Terms): {
    readonly domain: {
        readonly name: "Quiet Bill";
        readonly version: "1";
        readonly chainId: number;
        readonly verifyingContract: `0x${string}`;
    };
    readonly primaryType: "Bill";
    readonly types: {
        readonly Bill: readonly [{
            readonly name: "number";
            readonly type: "string";
        }, {
            readonly name: "text";
            readonly type: "string";
        }, {
            readonly name: "price";
            readonly type: "string";
        }, {
            readonly name: "payee";
            readonly type: "address";
        }, {
            readonly name: "payer";
            readonly type: "address";
        }, {
            readonly name: "token";
            readonly type: "address";
        }, {
            readonly name: "amount";
            readonly type: "uint256";
        }, {
            readonly name: "issuedAt";
            readonly type: "uint256";
        }, {
            readonly name: "expiresAt";
            readonly type: "uint256";
        }, {
            readonly name: "paymentId";
            readonly type: "uint256";
        }, {
            readonly name: "noteAddressHashes";
            readonly type: "uint256[]";
        }, {
            readonly name: "tag";
            readonly type: "uint256";
        }, {
            readonly name: "paymentPubKey";
            readonly type: "uint256";
        }, ...never[]];
    };
    readonly message: {
        readonly number: string;
        readonly text: string;
        readonly price: string;
        readonly payee: `0x${string}`;
        readonly payer: `0x${string}`;
        readonly token: `0x${string}`;
        readonly amount: bigint;
        readonly issuedAt: bigint;
        readonly expiresAt: bigint;
        readonly paymentId: bigint;
        readonly noteAddressHashes: bigint[];
        readonly tag: bigint;
        readonly paymentPubKey: bigint;
    };
};
/** What the text of a pass begins with, so that the one who signs or reads it sees the same numbers as the program. */
export declare const passWords: (uses: number, until: number) => string;
export declare function receiptTypedData(r: Statement): {
    readonly domain: {
        readonly name: "Quiet Bill";
        readonly version: "1";
        readonly chainId: number;
        readonly verifyingContract: `0x${string}`;
    };
    readonly primaryType: "Receipt";
    readonly types: {
        readonly Receipt: readonly [{
            readonly name: "payer";
            readonly type: "address";
        }, {
            readonly name: "bill";
            readonly type: "bytes32";
        }, {
            readonly name: "notes";
            readonly type: "Note[]";
        }, {
            readonly name: "transaction";
            readonly type: "bytes32";
        }];
        readonly Note: readonly [{
            readonly name: "commitment";
            readonly type: "uint256";
        }, {
            readonly name: "noteAddressHash";
            readonly type: "uint256";
        }, {
            readonly name: "value";
            readonly type: "uint256";
        }, {
            readonly name: "tokenId";
            readonly type: "address";
        }, {
            readonly name: "label";
            readonly type: "uint256";
        }];
    };
    readonly message: {
        readonly payer: `0x${string}`;
        readonly bill: `0x${string}`;
        readonly notes: {
            commitment: bigint;
            noteAddressHash: bigint;
            value: bigint;
            tokenId: `0x${string}`;
            label: bigint;
        }[];
        readonly transaction: `0x${string}`;
    };
};
export declare function ownerTypedData(r: Statement, wallet: Address): {
    readonly domain: {
        readonly name: "Quiet Bill";
        readonly version: "1";
        readonly chainId: number;
        readonly verifyingContract: `0x${string}`;
    };
    readonly primaryType: "Owner";
    readonly types: {
        readonly Owner: readonly [{
            readonly name: "wallet";
            readonly type: "address";
        }, {
            readonly name: "payer";
            readonly type: "address";
        }, {
            readonly name: "receipt";
            readonly type: "bytes32";
        }];
    };
    readonly message: {
        readonly wallet: `0x${string}`;
        readonly payer: `0x${string}`;
        readonly receipt: `0x${string}`;
    };
};
/** One request out of a pass. `request` is the hash of what is asked for, see `requestHash` in x402.ts. */
export declare function useTypedData(b: Terms, number: number, request: Hex): {
    readonly domain: {
        readonly name: "Quiet Bill";
        readonly version: "1";
        readonly chainId: number;
        readonly verifyingContract: `0x${string}`;
    };
    readonly primaryType: "Use";
    readonly types: {
        readonly Use: readonly [{
            readonly name: "bill";
            readonly type: "bytes32";
        }, {
            readonly name: "number";
            readonly type: "uint256";
        }, {
            readonly name: "request";
            readonly type: "bytes32";
        }];
    };
    readonly message: {
        readonly bill: `0x${string}`;
        readonly number: bigint;
        readonly request: `0x${string}`;
    };
};
export declare const billSigned: (b: Bill) => Promise<boolean>;
export declare const receiptSigned: (r: Receipt) => Promise<boolean>;
export declare const ownerSigned: (r: Receipt, { wallet, signature, payerSignature }: Owner) => Promise<boolean>;
export declare const useSigned: (b: Bill, number: number, request: Hex, signature: Hex) => Promise<boolean>;
export declare function readBill(v: unknown): Bill;
export declare function readReceipt(v: unknown): Receipt;
export declare const onKnownPool: (chainId: number, pool: Address) => boolean;
