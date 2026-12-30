// Can a stranger read where a wallet shops? Coinbase keeps a public directory of services that take x402 payments, with the wallet each one is
// paid at. This takes the first 8,000 entries, asks a public node for every USDC transfer to those wallets on Base, and counts who paid how many.
// It prints counts only, never an address, because the buyers and sellers are strangers: node examples/shoppers.ts [FIRST_BLOCK LAST_BLOCK]
// Without blocks it takes the blocks of the page, December 29, 2026, 23:09 to December 30, 00:16 UTC. The directory changes, so a later run can differ.
const DIRECTORY = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources", ENTRIES = 8000;
const NODE = process.env.BASE_RPC ?? "https://base-rpc.publicnode.com", USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"; // Transfer(address,address,uint256)
const SIGNED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5"; // AuthorizationUsed(address,bytes32): the payer signed, somebody else sent it
interface Entry { resource: string; accepts?: { network?: string; payTo?: string }[] }
interface Log { topics: string[]; data: string; transactionHash: string }
export interface Payment { from: string; to: string; value: bigint; transaction: string }

/** One shop can be paid at several wallets. Wallets with a common web address count as one shop here. */
export function shops(sellers: Iterable<string>, hosts: Map<string, Set<string>>) {
  let groups: Set<string>[] = [];
  for (const seller of sellers) {
    const own = hosts.get(seller)!, same = groups.filter((g) => !g.isDisjointFrom(own));
    groups = [...groups.filter((g) => !same.includes(g)), new Set([own, ...same].flatMap((g) => [...g]))];
  }
  return groups.length;
}

/** Who paid how many of the sellers. A seller is one receiving wallet. */
export function shoppers(payments: Payment[]) {
  const lists = new Map<string, { sellers: Set<string>; payments: number }>();
  for (const p of payments) {
    const list = lists.get(p.from) ?? { sellers: new Set(), payments: 0 };
    list.sellers.add(p.to); list.payments++; lists.set(p.from, list);
  }
  const all = [...lists.values()].sort((a, b) => b.sellers.size - a.sellers.size || b.payments - a.payments);
  return { payments: payments.length, wallets: all.length, several: all.filter((l) => l.sellers.size > 1), longest: all[0] };
}

async function patient<T>(what: string, once: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await once(); } catch (e) { if (i === 6) throw new Error(`${what}: ${(e as Error).message}`); await new Promise((r) => setTimeout(r, 2000 * i)); }
  }
}
const ask = (method: string, params: unknown[]) => patient(NODE, async () => {
  const a = await fetch(NODE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const { result, error } = await a.json() as { result?: unknown; error?: { message: string } };
  if (!result) throw new Error(error?.message ?? `status ${a.status}`);
  return result;
});
const pad = (address: string) => "0x" + address.slice(2).toLowerCase().padStart(64, "0"), hex = (n: number) => "0x" + n.toString(16);

if (import.meta.main) {
  const [first = 76_976_999, last = 76_996_998] = process.argv.slice(2).map(Number);
  const hosts = new Map<string, Set<string>>();
  let total = 0;
  for (let offset = 0; offset < ENTRIES; offset += 1000) {
    const page = await patient("directory", async () => {
      const a = await fetch(`${DIRECTORY}?limit=1000&offset=${offset}`);
      if (!a.ok) throw new Error(`status ${a.status}`);
      return await a.json() as { items: Entry[]; pagination: { total: number } };
    });
    total = page.pagination.total;
    for (const { resource, accepts } of page.items) for (const { network, payTo } of accepts ?? []) {
      if (network !== "eip155:8453" && network !== "base" || !/^0x[0-9a-f]{40}$/i.test(payTo ?? "") || !URL.canParse(resource)) continue;
      const key = pad(payTo!);
      hosts.set(key, (hosts.get(key) ?? new Set()).add(new URL(resource).host));
    }
  }
  console.log(`Directory: the first ${ENTRIES} of ${total} entries name ${hosts.size} receiving wallets on Base.`);

  const payments: Payment[] = [], signed = new Set<string>(), sellers = [...hosts.keys()];
  const logs = async (topics: unknown[], use: (l: Log) => void) => {
    for (let b = first; b <= last; b += 1000) for (const l of await ask("eth_getLogs", [{ address: USDC, fromBlock: hex(b), toBlock: hex(Math.min(last, b + 999)), topics }]) as Log[]) use(l);
  };
  await logs([TRANSFER, null, sellers], (l) => payments.push({ from: l.topics[1]!, to: l.topics[2]!, value: BigInt(l.data), transaction: l.transactionHash }));
  await logs([SIGNED, [...new Set(payments.map((p) => p.from))]], (l) => signed.add(l.transactionHash + l.topics[1]));
  const time = async (b: number) => new Date(Number((await ask("eth_getBlockByNumber", [hex(b), false]) as { timestamp: string }).timestamp) * 1000).toISOString();
  console.log(`Blocks ${first} to ${last}, ${await time(first)} to ${await time(last)}.`);

  const { longest, several, ...all } = shoppers(payments), names = (l: { sellers: Set<string> }) => shops(l.sellers, hosts);
  console.log(`${all.payments} transfers from ${all.wallets} wallets. ${several.length} wallets paid two or more sellers, ${several.filter((l) => names(l) > 1).length} of them two or more shops.`);
  if (longest) console.log(`The longest list: ${longest.sellers.size} sellers, ${names(longest)} shops, ${longest.payments} transfers.`);
  const strict = shoppers(payments.filter((p) => p.value > 0n && signed.has(p.transaction + p.from)));
  console.log(`With a signed payment order, as x402 uses, and more than 0 USDC: ${strict.payments} from ${strict.wallets} wallets, ${strict.several.length} of them paid two or more sellers.`);
  console.log("This cannot tell a customer from a test.");
}
