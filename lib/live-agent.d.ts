import type { Receipt } from "./bill.ts";
export type Role = {
    role: "seller";
    price: string;
    text: string;
    port: number;
    uses: number;
} | {
    role: "buyer";
    url: string;
    data: string; /** Not there: only a pass that is paid already may be used. */
    max?: string;
};
export type Said = {
    say: "open";
    url: string;
    payee: string;
} | {
    say: "bill";
    number: string;
    price: string;
} | {
    say: "receipt";
    receipt: Receipt;
    fee: string;
} | {
    say: "goods";
    text: string;
}
/** `paid`: no: nothing has left. maybe: a payment was started and is not on the chain. yes: paid, but no goods yet.
 *  `expired`: the bill has run out, and the chain has said that no payment is there. */
 | {
    say: "failed";
    paid: "no" | "maybe" | "yes";
    expired: boolean;
    why: string;
};
