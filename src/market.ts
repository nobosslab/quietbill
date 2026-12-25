// What our seller agent sells at the live counter: what a trade in one token on BNB Chain would cost right now. It asks PancakeSwap's own
// contracts for quotes, all in one block. No model, no key, and anybody can ask the same contracts again.
import { createPublicClient, encodePacked, fallback, formatUnits, getAddress, http, isAddress, parseAbi, parseUnits } from "viem";
import type { Address, Hex, PublicClient } from "viem";
import { bsc } from "viem/chains";
import { RPC, RPC_OLD, USDT } from "./chain.ts";

export const OFFER = "What a trade in one token on BNB Chain costs right now: the price, and how much worse it gets for 1,000 to 100,000 USDT, on PancakeSwap";
const WBNB: Address = "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", V2: Address = "0x10ED43C718714eb63d5aA57B78B54704E256024E", V3: Address = "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997";
/** Names are not unique on a chain, so only these are known by name. Everything else by address. */
const NAMES: Record<string, Address> = {
  BNB: WBNB, WBNB,
  CAKE: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82",
  BTCB: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c",
  ETH: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8",
  XRP: "0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE",
  DOGE: "0xbA2aE424d960c26247Dd6c32edC70B295c744C43",
  ADA: "0x3EE2200Efb3400fAbB9AacF31297cBdD1d435D47",
  LINK: "0xF8A0BF9cF54Bb92F17374d9e9A321E6a111a51bD",
  TWT: "0x4B0F1812e5Df2A09796481Ff14017e6005508003",
  USDC: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
};
export const EXAMPLES = ["CAKE", "BTCB", "TWT"];
const SIZES = [1_000, 10_000, 100_000], TIERS = [100, 500, 2500, 10000];
const erc20 = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);
const v2 = parseAbi(["function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)"]);
// The quoter tries the swap and takes it back, so its functions are no view functions. As a call they change nothing.
const v3 = parseAbi(["function quoteExactInput(bytes path, uint256 amountIn) view returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)"]);
export const node = (): PublicClient => createPublicClient({ chain: bsc, transport: fallback([http(RPC, { timeout: 8_000 }), http(RPC_OLD, { timeout: 8_000 })]) });
export type Node = Pick<ReturnType<typeof node>, "getBlock" | "multicall">;

/** The token that somebody means, or undefined. No question to anybody. */
export function tokenOf(text: string): Address | undefined {
  const t = text.trim();
  if (isAddress(t, { strict: false })) return getAddress(t);
  return Object.hasOwn(NAMES, t.toUpperCase()) ? NAMES[t.toUpperCase()] : undefined;
}

type Route = { via: string; quote: (from: boolean, amount: bigint) => Parameters<Node["multicall"]>[0]["contracts"][number]; out: (r: unknown) => bigint };
/** Every single route between USDT and the token that we ask: direct, or over BNB. `buy`: from USDT to the token. */
function routes(token: Address): Route[] {
  const two = (path: Address[], via: string): Route => ({ via, quote: (buy, amount) => ({ address: V2, abi: v2, functionName: "getAmountsOut", args: [amount, buy ? path : path.toReversed()] }), out: (r) => (r as bigint[]).at(-1)! });
  const three = (path: (Address | number)[], via: string): Route => {
    const pack = (p: (Address | number)[]) => encodePacked(p.map((x) => (typeof x === "number" ? "uint24" : "address")), p as never) as Hex;
    return { via, quote: (buy, amount) => ({ address: V3, abi: v3, functionName: "quoteExactInput", args: [pack(buy ? path : path.toReversed()), amount] }), out: (r) => (r as bigint[])[0]! };
  };
  const direct = [two([USDT, token], "v2"), ...TIERS.map((f) => three([USDT, f, token], `v3 ${f / 10_000}%`))];
  return token === WBNB ? direct : [...direct, two([USDT, WBNB, token], "v2 over BNB"), ...[100, 500].flatMap((a) => TIERS.map((f) => three([USDT, a, WBNB, f, token], `v3 ${a / 10_000}% and ${f / 10_000}% over BNB`)))];
}

const digits = (n: number) => n.toLocaleString("en-US", n >= 1000 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 5 });

const money = (usdt: number) => parseUnits(String(usdt), 18), number = (n: bigint, d: number) => Number(formatUnits(n, d));
/** For 10 USDT there must come at least so many of the token's smallest units, or rounding makes the price wrong. */
const FINE = 10_000n;
export const NOBODY = "Nobody trades this token for USDT or BNB on PancakeSwap.";
/** The most that any of the routes gives for `amount`, and which one. 0 when there is none. */
async function best(chain: Pick<Node, "multicall">, token: Address, buy: boolean, amount: bigint, blockNumber?: bigint) {
  const all = routes(token), got = (await chain.multicall({ blockNumber, allowFailure: true, contracts: all.map((r) => r.quote(buy, amount)) as never[] })) as { status: string; result?: unknown }[];
  return got.map((g, i) => ({ via: all[i]!.via, out: g.status === "success" ? all[i]!.out(g.result) : 0n })).reduce((a, b) => (b.out > a.out ? b : a));
}

/** What PancakeSwap would give right now for so much BNB in USDT, or for USDT in BNB. 0 when it does not answer. */
export const exchanged = async (chain: Pick<Node, "multicall">, toBnb: boolean, amount: bigint) => (await best(chain, WBNB, toBnb, amount)).out;

/** Looks before anybody pays: the token as the seller wants it named, or why there would be nothing to sell. */
export async function asked(text: string, chain: Node = node()): Promise<{ text: string } | { error: string }> {
  const token = tokenOf(text), name = text.toUpperCase();
  if (!token) return { error: `The seller knows ${Object.keys(NAMES).filter((n) => n !== "WBNB").join(", ")} by name. For any other token on BNB Chain put in its address, 0x and 40 signs. Nothing was bought.` };
  if (token === USDT) return { error: "USDT is what the seller counts in. Take another token. Nothing was bought." };
  if ((await best(chain, token, true, money(10))).out < FINE) return { error: `${NOBODY} Nothing was bought.` };
  return { text: Object.hasOwn(NAMES, name) ? name : token };
}

/** Undefined when nobody trades it for USDT or BNB on PancakeSwap. */
export async function market(text: string, chain: Node = node()): Promise<string | undefined> {
  const token = tokenOf(text);
  if (!token || token === USDT) return undefined;
  const block = await chain.getBlock(), at = { blockNumber: block.number, allowFailure: true as const };
  const [symbol, decimals] = await chain.multicall({ ...at, contracts: [{ address: token, abi: erc20, functionName: "symbol" }, { address: token, abi: erc20, functionName: "decimals" }] });
  if (decimals.status !== "success") return undefined;
  const of = decimals.result as number, quote = (buy: boolean, amount: bigint) => best(chain, token, buy, amount, block.number);
  const small = await quote(true, money(10));
  if (small.out < FINE) return undefined;
  // The middle between buying and selling for 10 USDT. Both contain the pool's fee, the middle does not.
  const back = await quote(false, small.out), buys = 10 / number(small.out, of), sells = number(back.out, 18) / number(small.out, of), price = (buys + sells) / 2;
  const lines = await Promise.all(SIZES.map(async (usdt) => {
    const amount = parseUnits((usdt / price).toFixed(Math.min(of, 18)), of), [b, s] = await Promise.all([quote(true, money(usdt)), quote(false, amount)]);
    const worse = (x: number) => `${(x * 100).toFixed(2)}%`;
    return { usdt, buy: b.out ? worse(usdt / number(b.out, of) / price - 1) : "no", sell: s.out ? worse(1 - number(s.out, 18) / usdt) : "no", via: b.via };
  }));
  const said = String(symbol.result ?? ""), name = token === WBNB ? "BNB" : /^[\w.$-]{1,16}$/.test(said) ? said : "This token";
  return [
    `${name}: ${digits(price)} USDT`,
    `Block ${block.number}, ${new Date(Number(block.timestamp) * 1000).toISOString().slice(11, 19)} UTC`,
    "You lose to fee and price move:",
    ...lines.map((l) => `${l.usdt.toLocaleString("en-US")} USDT: buying ${l.buy}, selling ${l.sell}`),
    `Best route: PancakeSwap ${lines[1]!.via}`,
  ].join("\n");
}
