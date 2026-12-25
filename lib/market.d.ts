import type { Address, PublicClient } from "viem";
export declare const OFFER = "What a trade in one token on BNB Chain costs right now: the price, and how much worse it gets for 1,000 to 100,000 USDT, on PancakeSwap";
export declare const EXAMPLES: string[];
export declare const node: () => PublicClient;
export type Node = Pick<ReturnType<typeof node>, "getBlock" | "multicall">;
/** The token that somebody means, or undefined. No question to anybody. */
export declare function tokenOf(text: string): Address | undefined;
export declare const NOBODY = "Nobody trades this token for USDT or BNB on PancakeSwap.";
/** What PancakeSwap would give right now for so much BNB in USDT, or for USDT in BNB. 0 when it does not answer. */
export declare const exchanged: (chain: Pick<Node, "multicall">, toBnb: boolean, amount: bigint) => Promise<bigint>;
/** Looks before anybody pays: the token as the seller wants it named, or why there would be nothing to sell. */
export declare function asked(text: string, chain?: Node): Promise<{
    text: string;
} | {
    error: string;
}>;
/** Undefined when nobody trades it for USDT or BNB on PancakeSwap. */
export declare function market(text: string, chain?: Node): Promise<string | undefined>;
