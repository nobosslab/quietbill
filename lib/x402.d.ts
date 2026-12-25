import type { Hex } from "viem";
import type { Bill, Receipt } from "./bill.ts";
export declare const SCHEME = "quietbill";
export declare const REQUIRED = "payment-required";
export declare const PAYMENT = "payment-signature";
export declare const RESPONSE = "payment-response";
/** Not part of x402: the address of a key made for this one purchase. A shop that knows the header writes it into the bill as payer, so that nobody
 *  else can sign the receipt as his own. A shop that does not know it writes a bill for anybody, as before. */
export declare const PAYER = "quietbill-payer";
/** A buyer takes no more, so a shop sells no more. */
export declare const MOST_GOODS = 10000000;
interface Accepts {
    scheme: string;
    network: string;
    amount: string;
    asset: string;
    payTo: string;
    maxTimeoutSeconds: number;
    extra: {
        paymentFlow: "upfront";
        bill: Bill; /** The seller's own mark, returned as it came. */
        stamp?: string;
    };
}
export interface Required {
    x402Version: 2;
    error: string;
    resource: {
        url: string;
        description: string;
        mimeType: string;
    };
    accepts: Accepts[];
}
/** The receipt without its bill, which `accepted` repeats already. Together they stay near 4 kB, small enough for a header. */
type Payload = Omit<Receipt, "type" | "version" | "pool" | "bill" | "owner"> & {
    use?: Use;
};
/** One request out of a pass: which one, signed by the payer in the bill over the bill, the number and the hash of the request. */
export interface Use {
    number: number;
    signature: Hex;
}
export declare const sha256: (data: Uint8Array | string) => string;
/** What a use is signed for. `path` with the query, as it reaches the shop, `body` as its sha256. */
export declare const requestHash: (method: string, path: string, body: string) => Hex;
export declare const packRequired: (b: Bill, stamp: string, url: string, mimeType: string, error: string) => string;
export interface Asked {
    bill: Bill;
    stamp?: string;
}
/** The path that the shop has seen. A web server in front of it may have changed it, and a use of a pass is signed for what arrives. */
export declare function pathIn(header: string | null, otherwise: string): string;
/** What one entry of `accepts` asks for, not checked yet. */
export declare function askedIn(entry: unknown): Asked;
/** All entries of our scheme. */
export declare function entriesIn(header: string | null): unknown[];
/** The bill a server asks for, not checked yet. */
export declare const billFrom: (header: string | null) => Asked;
/** Never the part that names the owner. */
export declare const payloadOf: ({ payer, notes, transaction, signature }: Omit<Payload, "use">, use?: Use) => Payload;
export declare const packPayment: (r: Receipt, stamp?: string, use?: Use) => string;
/** A payment that somebody's x402 client has packed, without what its other parts have added. An extension could put a name there. */
export declare function onlyPayment(header: string): string;
/** What a buyer claims: a receipt that `check` can read, and the stamp we put on the bill. */
export declare function receiptFrom(header: string): {
    bill: Bill;
    stamp: string;
    receipt: Record<string, unknown>;
    use?: Use;
};
/** `use` comes with "use_taken": the signature under which this number went to another request. Without it the buyer believes nothing. */
export interface Settled {
    success: boolean;
    transaction: string;
    network: string;
    payer?: string;
    errorReason?: "invalid_receipt" | "use_taken" | "work_failed" | "pass_over";
    use?: {
        request: Hex;
        signature: Hex;
    };
}
export declare const packResponse: (v: Settled) => string;
export declare function responseIn(header: string | null): Partial<Settled>;
export {};
