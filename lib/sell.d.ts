import type { IncomingMessage, ServerResponse } from "node:http";
import type { Symbol } from "./chain.ts";
export interface Offer {
    price: string;
    symbol?: Symbol;
    /** What the buyer gets. It stands in the bill. */
    text: string;
    /** Tells shops in one home folder apart, default the text. A bill of one is worth nothing in another. */
    name?: string;
    /** How long a bill can be paid, default 30 minutes. */
    minutes?: number;
    /** Content type of the goods, default plain text. */
    type?: string;
    /** Where buyers find it, like "https://shop.example". Behind a web server only its owner knows. It goes into every 402. */
    url?: string | (() => string | undefined);
    /** Sells passes: one payment for so many requests. */
    uses?: number;
    /** How long a pass lasts, default 30 days. */
    days?: number;
}
export interface Request {
    method: string;
    path: string;
    body: Buffer;
}
/** Passes that have ended go, with all their answers. An hour later than that, because somebody may still be at work on the last one. */
export declare function tidyPasses(store?: import("./store.ts").Store): void;
/** A request handler for node:http. `make` runs once per paid bill. Asking again with the same receipt gives the same answer. */
export declare function shop(offer: Offer, make: (request: Request) => Promise<string | Uint8Array>, rpc?: string): Promise<(req: IncomingMessage, res: ServerResponse) => Promise<void>>;
/** Sells the output of a command. The request body goes to its standard input, never into the command line. */
export declare function sell(offer: Offer, command: string, port: number, rpc?: string): Promise<{
    url: string;
    close: () => void;
}>;
