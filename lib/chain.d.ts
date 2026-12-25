import type { Address } from "viem";
export declare const CHAIN_ID = 56;
export declare const RPC = "https://bsc-rpc.publicnode.com";
/** Since December 2026 RPC refuses questions about transactions older than an hour or two. So this one, BNB Chain's own, is asked first about
 *  transactions, and about everything single when RPC refuses. */
export declare const RPC_OLD = "https://bsc-dataseed.bnbchain.org";
export declare const EXPLORER = "https://bscscan.com/tx/";
export declare const POOL: Address;
export declare const ENTRYPOINT: Address;
export declare const KEYSTORE: Address;
export declare const ASP_REGISTRY: Address;
export declare const RELAY: Address;
export declare const RELAY_SWAPS: Address;
export declare const YIELD_ROUTER: Address;
export declare const YIELD_ZAP: Address;
/** With less time left a payment could land too late, and the receipt would be worth nothing. */
export declare const LAST_MINUTES: number;
export declare const DEPLOY_BLOCK = 119401440n;
export type Symbol = "BNB" | "USDT";
/** USDT lives in the pool as ppUSDT, a share of an Aave position, so a USDT note is counted in shares. */
export declare const TOKENS: Record<Symbol, {
    id: Address;
    unit: string;
}>;
export declare const USDT: Address;
export declare function symbolOf(token: string): Symbol | undefined;
/** What the pool really holds: BNB or ppUSDT shares. All tokens here have 18 decimals. */
export declare function units(amount: bigint | string, token: string): string;
