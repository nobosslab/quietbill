// Check only the public withdrawal shared in issue 4. A pool withdrawal cannot identify the invoice that funded it.
import { createPublicClient, formatEther, http, parseAbi, parseEventLogs } from "viem";
import type { TransactionReceipt, Transport } from "viem";
import { CHAIN_ID, POOL, RELAY, RPC_OLD, TOKENS } from "../src/chain.ts";

export const published = {
  transaction: "0x2978fa80de7adab1ac48369c1905dd68de64b3d51f2c85ad6ee8ff0dd30958f8",
  block: 141493732n,
  blockHash: "0x2575eeb5e6cf9aaf5317dfe7496c6cded28d38fdcce7e4c92b91393f28b62b71",
  released: 1192130000000000n, received: 1130000000000000n, fee: 62130000000000n,
} as const;

// Same events as the CLI in src/core.ts. Read no other transaction, customer address or deposit history.
const abi = parseAbi([
  "event Transacted(uint256[] outputCommitments, uint256[] nullifierHashes, address indexed asset, uint256 withdrawnValue, address indexed caller)",
  "event Relayed(address indexed asset, address indexed recipient, uint256 recipientAmount, address indexed feeRecipient, uint256 fee, uint256 gasFunding)",
]);
type Fields = Pick<TransactionReceipt, "status" | "transactionHash" | "blockNumber" | "blockHash" | "logs">;

export function reportedAmounts(receipt: Fields) {
  const { status, transactionHash, blockNumber, blockHash, logs } = receipt;
  if (status !== "success" || transactionHash !== published.transaction ||
      blockNumber !== published.block || blockHash !== published.blockHash) return;
  const from = (contract: string) => logs.filter(l => !l.removed && l.transactionHash === transactionHash &&
    l.blockHash === blockHash && l.blockNumber === blockNumber && l.address.toLowerCase() === contract.toLowerCase());
  const pool = parseEventLogs({ abi, logs: from(POOL), eventName: "Transacted", strict: true });
  const relay = parseEventLogs({ abi, logs: from(RELAY), eventName: "Relayed", strict: true });
  if (pool.length !== 1 || relay.length !== 1) return;
  const { asset, recipientAmount, fee, gasFunding } = relay[0]!.args;
  const { asset: paid, withdrawnValue } = pool[0]!.args;
  if (asset.toLowerCase() !== TOKENS.BNB.id || paid.toLowerCase() !== TOKENS.BNB.id || gasFunding !== 0n ||
      recipientAmount + fee !== withdrawnValue || recipientAmount !== published.received ||
      fee !== published.fee || withdrawnValue !== published.released) return;
  return { received: formatEther(recipientAmount), fee: formatEther(fee), released: formatEther(withdrawnValue) };
}

export async function checkWithdrawal(transport: Transport = http(RPC_OLD, { retryCount: 0, timeout: 12_000 })) {
  const node = createPublicClient({ transport });
  if (await node.getChainId() !== CHAIN_ID) return;
  return reportedAmounts(await node.getTransactionReceipt({ hash: published.transaction }));
}
