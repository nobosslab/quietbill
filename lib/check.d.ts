import type { Transport } from "viem";
import type { PaidNote, Receipt } from "./bill.ts";
export interface Line {
    id: "file" | "pool" | "payee" | "payer" | "owner" | "amount" | "price" | "slot" | "note" | "chain" | "time" | "transaction";
    /** `unknown` means the chain could not be asked. It is not a pass. */
    state: "pass" | "fail" | "unknown";
    title: string;
    detail: string;
    proves: string;
    provesNot: string;
}
export interface Result {
    ok: boolean;
    lines: Line[];
    receipt?: Receipt;
    /** Who paid, as far as a good receipt proves it. wallet: a wallet that says so itself, and the payee's bill was for its key. named: the address in
     *  the bill, nobody says whose it is. open: the bill names nobody, so whoever has the file can sign as the payer. */
    payer?: "wallet" | "named" | "open";
}
/** The commitment formula of Privacy Pools v2. */
export declare const commitmentOf: (n: Pick<PaidNote, "noteAddressHash" | "tokenId" | "value" | "label">) => bigint;
/** `file` is the parsed JSON of a receipt. */
export declare function check(file: unknown, options?: {
    rpc?: string;
    transport?: Transport;
}): Promise<Result>;
