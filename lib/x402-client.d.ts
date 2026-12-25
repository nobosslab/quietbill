import type { Purchase } from "./buy.ts";
type Fetch = typeof globalThis.fetch;
/** `max` is the highest price, as in `buy`. Without it the owner's limits.json is the only limit, and without that file nothing is paid. */
export interface Options extends Pick<Purchase, "max" | "link" | "on"> {
    /** Sends the requests, default the one of Node. */
    fetch?: Fetch;
}
export declare function quietbill({ max, link, on, fetch }?: Options): {
    scheme: string;
    /** For `setSpendControls`: until you name another token, the x402 client pays in dollar coins only. */
    assets: {
        network: "eip155:56";
        asset: `0x${string}`;
    }[];
    fetch: Fetch;
    createPaymentPayload(_version: number, wanted: import("@x402/core/types").PaymentRequirements, context: import("@x402/core/types").PaymentPayloadContext | undefined): Promise<{
        x402Version: number;
        payload: {
            payer: import("abitype").Address;
            notes: import("./bill.ts").PaidNote[];
            transaction: import("viem").Hex;
            signature: import("viem").Hex;
            use?: import("./x402.ts").Use;
        };
    }>;
};
export {};
