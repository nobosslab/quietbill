import type { IncomingMessage } from "node:http";
import type { Entry, Limits } from "./limits.ts";
import type { Said } from "./live-agent.ts";
export interface Config {
    /** Must be true before any real money is spent. On a private copy of the chain it does not matter. */
    real: boolean;
    /** Listens on this machine only, on this port and for the seller on the next one. A web server with https goes in front. */
    port: number;
    /** Pages that may start a purchase. */
    origins: string[];
    /** The header in which the web server in front writes the visitor's address. It must overwrite what the visitor sends. "" when nothing is in front. */
    addressHeader: string;
    /** Two wallet folders, and one for the counter itself. */
    buyer: string;
    seller: string;
    folder: string;
    /** In BNB: what an answer costs, and the most the relayer may take for one payment. */
    price: string;
    fee: string;
    /** So many requests one payment buys, as a pass for a day. The first goes to whoever started the payment, the others to whoever comes while
     *  the next payment is not possible yet. 1 is no pass. */
    uses: number;
    /** Payments in 24 hours, and ever, judges and all others together. After the last one the page shows that one. */
    perDay: number;
    total: number;
    /** How many may follow each other at once. Then the next one is possible 24 hours / purchases per day after the last. So nobody can use up a day in a minute. */
    together: number;
    /** A part of perDay and total for whoever comes with this word in the page's address, so that strangers cannot use it up. "" is nobody. */
    judges: {
        word: string;
        perDay: number;
        total: number;
        together: number;
    };
    /** How many may wait while one runs. */
    queue: number;
    /** The longest order, in characters. An address has 42. */
    text: number;
    /** Payments for one visitor's address in 24 hours. */
    perAddress: number;
}
export declare function readConfig(file: string): Config;
/** The limits.json that the buyer's wallet needs for this config. */
export declare const limitsFor: (c: Config, payee: string) => Limits;
/** A second wall that holds when this program has a fault: the wallet itself pays only our seller, and only this much. */
export declare function mustHold(c: Config, limits: Limits, payee: string): void;
export type End = Extract<Said, {
    say: "goods" | "failed";
}>;
export interface Agents {
    /** Where the seller sells, undefined while it is down. */
    seller(): string | undefined;
    /** One try. The same address and text again go on with the same order, and never pay twice. */
    buy(url: string, text: string, on: (said: Said) => void): Promise<End>;
    /** One request out of the pass that was bought at this address. Pays nothing, whatever happens. */
    use(url: string, text: string, on: (said: Said) => void): Promise<End>;
    /** What is left of that pass, undefined when it has ended or never was. */
    pass(url: string): {
        left: number;
        of: number;
    } | undefined;
    payments(): Entry[];
    /** Before any money moves: the order as the seller wants it, or why it would be worth nothing. */
    asked(text: string): Promise<{
        text: string;
    } | {
        error: string;
    }>;
    close(): void;
}
/** The real ones, each in its own process with its own wallet folder. When one of them dies, the counter lives on. */
export declare function startAgents(c: Config, log: (line: string) => void, through?: (url: string) => string): Promise<Agents & {
    stopSeller(): Promise<unknown>;
}>;
/** Error messages can quote folders, node addresses with a key in them, or the visitor. None of that goes into the log, and to a visitor goes no message at all. */
export declare const clean: (why: string, text?: string) => string;
/** An address, or for IPv6 the first 48 bits: a household often has 256 networks of 64 bits, and each would count as a visitor of its own. */
export declare function visitorOf(req: Pick<IncomingMessage, "headers" | "socket">, header: string): string | undefined;
export declare function counter(c: Config, agents: Agents, options?: {
    log?: (line: string) => void;
    page?: string;
    pause?: number;
}): Promise<{
    url: string;
    close: () => void;
}>;
