import type { Address, Hex } from "viem";
import { Refusal } from "./bill.ts";
import type { Bill, Receipt } from "./bill.ts";
import type { Pass } from "./pass.ts";
import type { Asked } from "./x402.ts";
export interface Expected {
    /** The address of the seller signing the bill. */
    payee?: string;
    /** How many requests this price covers. One for a single request. */
    uses?: number;
}
export interface Purchase extends Expected {
    /** With payee, allow buying a separate pass from this seller at another address. */
    anotherPass?: boolean;
    /** Sent as the body of a POST. Without it the request is a GET. */
    data?: string;
    /** The highest price the buyer agrees to, with the token: "0.002 BNB". The relayer's fee comes on top, within limits.json. Without it nothing is paid. */
    max?: string;
    /** A separate ceiling for a new payment, including its relay. A pass counts at its full price. */
    maxTotal?: string;
    /** The same request was bought before: buy it anew, not show the old goods. */
    again?: boolean;
    /** Pay also when that tells the seller something about other purchases, see `pickFor` in limits.ts. */
    link?: boolean;
    /** Told how far it is: the bill is accepted and the money is about to leave, then the payment is on the chain and the receipt goes out. */
    on?: (step: Step) => void;
}
export type Step = {
    step: "bill";
    bill: Bill;
    privacy: string;
} | {
    step: "receipt";
    receipt: Receipt;
};
interface Order extends Asked {
    /** Made for this purchase before the first request. Its address stands in the bill as payer, unless the shop is an older one. Gone with the goods. */
    key?: Hex;
    /** Out of a pass: its number, what it is signed for, and the header that goes out, always the same one. */
    use?: {
        number: number;
        request: Hex;
        payment: string;
    };
    done?: {
        transaction: string;
        type: string;
        at: string;
    };
    /** The finished order before this one. It comes back when this one ends without a payment. */
    old?: Order;
}
/** The longest wait for paid goods. A shop works five minutes at most. */
export declare const PATIENCE = 330000;
export { amountOf } from "./limits.ts";
/** A key for one purchase. Its address goes out with the first request. */
export declare function newKey(): {
    key: Hex;
    address: Address;
};
/** The rest of an answer that nobody needs. When its connection broke meanwhile, that must not end the whole program. */
export declare const drop: (answer: Response) => undefined;
/** Where everything about one request is written down. A text sent to the same address is the same order, whoever sends it: `buy` or an x402 client.
 *  `other` sets apart what `buy` cannot send. */
export declare function orderAt(address: string, data?: string, other?: string): {
    url: URL;
    id: string;
    file: string;
    goods: string;
    paid: string;
    asks: {
        method: string;
        body: string;
    };
};
export type At = ReturnType<typeof orderAt>;
/** Two agents with the same order at the same time would pay twice. */
export declare const alone: <T>({ id }: At, work: () => Promise<T>) => Promise<T>;
/** An order goes on only when its money may have left. Everything else is asked for again, and only the goods of an `old` one count. */
export declare function orderFrom({ file }: At): {
    order?: Order;
    old?: Order;
};
/** The bill of an order that was begun, and whether money may have left for it. For whoever has to decide after a failure. */
export declare function begun(address: string, data?: string): {
    bill: Bill;
    paying: boolean;
} | undefined;
export declare function mustBeNew({ url }: At, { bill }: Asked, once: Address): void;
/** Writes the order down when the price is not above `max`. */
export declare function begin(at: At, asked: Asked & {
    key: Hex;
}, max: string | undefined, old?: Order): Order;
/** An order that was begun and has not arrived goes on only for somebody who agrees to its price. */
export declare function mustAgree({ bill }: Asked, max: string | undefined): Promise<void>;
/** Pays an order, or goes on with it. The receipt that comes back is the one for the seller, ours lies in the folder. */
export declare function payFor({ url, file }: Pick<At, "url" | "file">, { bill, key, old }: Order, { link, on, maxTotal }: Pick<Purchase, "link" | "on" | "maxTotal">): Promise<Receipt>;
export declare const silent: ({ url, paid }: At, e: Error, payment: boolean) => Refusal;
/** What was paid for, read to the end. */
export declare function goodsIn({ url, paid }: At, answer: Response): Promise<Buffer>;
export declare function keep({ file, goods }: At, bill: Bill, transaction: string, answer: Response, bytes: Buffer): {
    transaction: string;
    type: string;
    at: string;
};
type Way = Pick<Purchase, "max" | "maxTotal" | "link" | "on" | "payee" | "uses" | "anotherPass">;
/** An open pass for this address whose payment has begun. Asked first, so that no second one is bought. */
export declare function openPass({ url, id }: At): Pass | undefined;
/** Gives the order a number of the open pass. When there is none, `fresh` is bought first, and without it nothing happens. Two orders at once are
 *  kept apart by the lock, so they never buy two passes and never get one number. */
export declare function takeUse(at: At, way: Way, old?: Order, fresh?: Asked & {
    key: Hex;
    path: string;
}): Promise<{
    order: Order;
    pass: Pass;
    bought: boolean;
} | undefined>;
/** Sends a request out of a pass until its goods are here. `next` gives the order another number, when the shop has proved that this one is gone. */
export declare function useNow(at: At, order: Order, send: (payment: string) => Promise<Response>, next: () => ReturnType<typeof takeUse>): Promise<{
    bill: Bill;
    done: {
        transaction: string;
        type: string;
        at: string;
    };
    bytes: Buffer<ArrayBufferLike>;
    answer: Response;
    pass: Pass | undefined;
}>;
/** Request a new signed price. No wallet access, pass lookup, order, receipt, key on disk or payment.
 * The seller can read the sample and sees a fresh address. Verification also reads the configured chain node. */
export declare function quote(address: string, { data, ...expected }?: Expected & {
    data?: string;
}): Promise<{
    signed: boolean;
    boundToRequestKey: boolean;
    passUsed: boolean;
    fee: string;
    warning: string;
    privacy: string;
    next: string;
    usesUntil?: string | undefined;
    uses: number;
    number: string;
    text: string;
    price: string;
    payee: `0x${string}`;
    validUntil: string;
    paid: false;
}>;
export declare function buy(address: string, { data, max, maxTotal, again, link, on, payee, uses, anotherPass }?: Purchase): Promise<{
    size: string;
    type: string;
    goods: string;
    transaction: string;
    price: string;
    for: string;
    receipt: string;
    paid: boolean;
    note: string;
} | {
    warning: string;
    text: string;
    type: string;
    goods: string;
    transaction: string;
    price: string;
    for: string;
    receipt: string;
    paid: boolean;
    note: string;
} | {
    size: string;
    type: string;
    goods: string;
    transaction: string;
    privacy: string;
    price: string;
    for: string;
    receipt: string;
    paid: boolean;
    pass: string;
} | {
    warning: string;
    text: string;
    type: string;
    goods: string;
    transaction: string;
    privacy: string;
    price: string;
    for: string;
    receipt: string;
    paid: boolean;
    pass: string;
} | {
    size: string;
    type: string;
    goods: string;
    paid: boolean;
    free: boolean;
} | {
    warning: string;
    text: string;
    type: string;
    goods: string;
    paid: boolean;
    free: boolean;
} | {
    next: string;
    privacy: string;
    warning: string;
    cannotPay: string;
    number: string;
    text: string;
    price: string;
    payee: `0x${string}`;
    validUntil: string;
    paid: false;
} | {
    next: string;
    pass?: string | undefined;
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
    next: string;
    pass?: string | undefined;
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
    next: string;
    pass?: string | undefined;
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
} | {
    size: string;
    type: string;
    goods: string;
    privacy?: string | undefined;
    transaction: string;
    price: string;
    for: string;
    receipt: string;
    paid: boolean;
} | {
    warning: string;
    text: string;
    type: string;
    goods: string;
    privacy?: string | undefined;
    transaction: string;
    price: string;
    for: string;
    receipt: string;
    paid: boolean;
}>;
