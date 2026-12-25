// Privacy Pools v2 on BNB Chain. Every address is from docs.privacypools.com, "BNB Chain". No Node-only imports here.
import { formatUnits } from "viem";
import type { Address } from "viem";

export const CHAIN_ID = 56;
export const RPC = "https://bsc-rpc.publicnode.com"; // answers calls and eth_getLogs for recent blocks, also from a web page
/** Since December 2026 RPC refuses questions about transactions older than an hour or two. So this one, BNB Chain's own, is asked first about
 *  transactions, and about everything single when RPC refuses. */
export const RPC_OLD = "https://bsc-dataseed.bnbchain.org";
export const EXPLORER = "https://bscscan.com/tx/";

export const POOL: Address = "0x0Eb42804BF897662aF851370eaeAdcDBEC1b97ed";
export const ENTRYPOINT: Address = "0xca1e072236D231130059eeA6Bfceb7F4e9a1F0C3";
export const KEYSTORE: Address = "0x6E463391c79b7e1A88eF26E0B023f9A6C9938a71";
export const ASP_REGISTRY: Address = "0x259C0BEa1d783c202509BD3b2688d23b8AEf58B0";
export const RELAY: Address = "0x01a8Fa4dbb60187aD8d3c3d08E7Fb8C14198A461";
export const RELAY_SWAPS: Address = "0xd0395c08DD8eA7671a7A65bDca8E473e8E8260a8";
export const YIELD_ROUTER: Address = "0x9929Ad2Edc2E0B5D59C3f5b2910812D0c8b84E16";
export const YIELD_ZAP: Address = "0xc0FBB5D5936a6f089C1B30Ff0Fd0BEAd27b9F766";
/** With less time left a payment could land too late, and the receipt would be worth nothing. */
export const LAST_MINUTES = 10 * 60;
export const DEPLOY_BLOCK = 119401440n;

export type Symbol = "BNB" | "USDT";
/** USDT lives in the pool as ppUSDT, a share of an Aave position, so a USDT note is counted in shares. */
export const TOKENS: Record<Symbol, { id: Address; unit: string }> = {
  BNB: { id: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", unit: "BNB" },
  USDT: { id: "0x6C17bE9c864254CA4b2d36223f31AdE94B4d64c2", unit: "ppUSDT" },
};
export const USDT: Address = "0x55d398326f99059fF775485246999027B3197955";

export function symbolOf(token: string): Symbol | undefined {
  return (Object.keys(TOKENS) as Symbol[]).find((s) => TOKENS[s].id.toLowerCase() === token.toLowerCase());
}

/** What the pool really holds: BNB or ppUSDT shares. All tokens here have 18 decimals. */
export function units(amount: bigint | string, token: string): string {
  const symbol = symbolOf(token);
  return `${formatUnits(BigInt(amount), 18)} ${symbol ? TOKENS[symbol].unit : token}`;
}
