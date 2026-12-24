// A private copy of BNB Chain for the tests: anvil, an ASP that approves on command, and a relayer that pays the gas.
// Nothing here talks to the real relayer or writes to the real ASP; the ASP's public snapshot is read once per run.
// The two servers follow packages/mock-asp (MIT) and the HTTP shapes of the real relayer; the code is our own.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { rootCertificates } from "node:tls";
import { x25519 } from "@noble/curves/ed25519.js";
import { EvmPayoutRoutingCodec, MerkleService, PoseidonHashService } from "@0xbow/privacy-pools-v2-sdk";
import { createPublicClient, createWalletClient, encodeAbiParameters, encodeFunctionData, http as rpcHttp, keccak256, parseAbi, parseEther, toHex } from "viem";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bsc } from "viem/chains";
import { ASP_REGISTRY, ENTRYPOINT, KEYSTORE, POOL, RELAY, TOKENS, USDT, YIELD_ROUTER } from "../src/chain.ts";
import { startNodes } from "./nodes.ts";

const ROOT = join(import.meta.dirname, "..");
const ASP = "https://api-v2.0xbow.io";
/** Sends the approved-list updates on the real chain. On the fork anvil lets us act as it. */
const POSTMAN: Address = "0xa05b43e1dcdce0c6a40471a602038bc346900758";
const PINNED = join(ROOT, ".fork", "pinned.json");
/** The pool as its screening service lists it, from the network once a day. So all runs of a day copy the same block, and anvil
 *  still has most of it. FRESH=1 asks again. */
async function pinned(): Promise<{ at: number; snapshot: Json; set: Json }> {
  let kept: { at: number; snapshot: Json; set: Json } | undefined;
  try {
    kept = JSON.parse(readFileSync(PINNED, "utf8"));
    if (kept && !process.env.FRESH && Date.now() - kept.at < 86_400_000) return kept;
  } catch {}
  const lists = () => Promise.all([
    get(`/56/public/event-snapshot/payload?entrypoint=${ENTRYPOINT}`),
    get(`/association-set/leaves?chainId=56&entrypoint=${ENTRYPOINT}`),
  ]);
  const got = await lists().catch(() => new Promise((r) => setTimeout(r, 3000)).then(lists)).catch((e: Error) => e);
  if (got instanceof Error) {
    if (kept) return kept; // an older block does as well
    throw new Error(`The pool's public list at ${ASP} does not answer (${got.message}). The copy starts from it, and nobody else has it. Wait some minutes and run the same command again.`);
  }
  const [snapshot, set] = got;
  const now = { at: Date.now(), snapshot, set };
  mkdirSync(join(ROOT, ".fork"), { recursive: true });
  writeFileSync(PINNED, JSON.stringify(now));
  return now;
}

const PROOF = "struct Proof { uint256[2] pA; uint256[2][2] pB; uint256[2] pC; uint256[][] pubSignals; }";
const PARAMS = "struct Params { address processor; bytes data; }";
const NOTE = "struct Note { bytes32 hint; bytes data; }";
const SUBMIT_ABI = parseAbi([
  "function transact(Proof proof, Params params, Note[] notes)", // PoolVault
  "function relay(Proof proof, Params params, Note[] notes) payable", // PrivacyPoolRelay
  "function withdrawToUnderlying(Proof proof, Params params, Note[] notes, uint256 minUnderlyingOut) payable", // PPRouter
  PROOF, PARAMS, NOTE,
]);

const EVENTS = parseAbi([
  "event Deposited(uint256 outputCommitment, address indexed asset, uint256 depositedValue, address indexed caller)",
  "event Transacted(uint256[] outputCommitments, uint256[] nullifierHashes, address indexed asset, uint256 withdrawnValue, address indexed caller)",
  "event LeavesInserted(uint256[] newLeaves, uint256 root, uint256 startIndex)",
  "event Ragequit(address indexed ragequitter, address indexed asset, uint256 value, uint256 commitment, uint256 nullifierHash, uint256 label)",
  "event LeafInserted(uint256 newLeaf, uint256 root, uint256 leafIndex)", // the keystore's
]);

type Json = Record<string, any>;
const get = async (path: string): Promise<Json> => {
  const answer = await fetch(ASP + path, { signal: AbortSignal.timeout(60_000) });
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
  return (await answer.json()) as Json;
};

function serve(handle: (method: string, url: URL, body: Json) => Promise<unknown> | unknown): Promise<{ url: string; close: () => void }> {
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    try {
      const result = await handle(req.method!, new URL(req.url!, "http://x"), raw ? JSON.parse(raw) : {});
      res.writeHead(result === undefined ? 404 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify(result ?? {}));
    } catch (e) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: (e as Error).message.slice(0, 300) }));
    }
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) }),
    ),
  );
}

export async function startFork() {
  const { snapshot, set } = await pinned();
  const block = Number(snapshot.snapshotBlockNumber);
  const closers: (() => unknown)[] = [];
  const stop = () => closers.splice(0).forEach((close) => close());
  process.once("exit", stop);
  mkdirSync(join(ROOT, ".fork"), { recursive: true });

  const nodes = await startNodes(process.env.FORK_RPC?.split(/[\s,]+/).filter(Boolean));
  closers.push(nodes.close);
  // anvil only talks to us, without https. But on a small Linux without certificates it does not even start, so it gets those of Node.
  const certificates = join(ROOT, ".fork", "ca.pem");
  writeFileSync(certificates, rootCertificates.join("\n"));
  if (process.env.SHOW) closers.push(() => console.log(`\n${nodes.summary()}`));
  await nodes.warm("eth_getTransactionCount", [POOL, toHex(block)]);
  /** One try to start the copy. Now and then anvil gives up on its first block, then another try helps. */
  const start = async () => {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const log = openSync(join(ROOT, ".fork", "anvil.log"), "w");
    const anvil: ChildProcess = spawn(
      join(ROOT, "node_modules/@foundry-rs/anvil-darwin-arm64/bin/anvil".replace("darwin-arm64", `${process.platform}-${process.arch === "x64" ? "amd64" : process.arch}`)),
      ["--fork-url", nodes.url, "--fork-chain-id", "56", "--fork-block-number", String(block), "--port", String(port), "--retries", "2", "--timeout", "60000", "--no-rate-limit", "--silent"],
      { stdio: ["ignore", log, log], env: { ...process.env, SSL_CERT_FILE: certificates } },
    );
    closeSync(log);
    const rpc = `http://127.0.0.1:${port}`;
    const chain = createPublicClient({ chain: bsc, transport: rpcHttp(rpc, { timeout: 60_000, retryCount: 0 }), pollingInterval: 200 });
    const call = (method: string, params: unknown[]) => chain.request({ method, params } as never) as Promise<any>;
    try {
      for (let i = 0; !(await chain.getBlockNumber().then(() => true, () => false)); i++) {
        if (i > 150 || anvil.exitCode !== null) throw new Error("no answer");
        await new Promise((r) => setTimeout(r, 200));
      }
      // The pool compares block times with ours: go on from now, not from the time of the forked block.
      await call("evm_setNextBlockTimestamp", [toHex(Math.floor(Date.now() / 1000))]);
      await call("evm_mine", []);
    } catch (e) {
      anvil.kill("SIGKILL");
      return { problem: `${(e as Error).message.split("\n")[0]} exit ${anvil.exitCode ?? anvil.signalCode}` };
    }
    closers.push(() => anvil.kill("SIGTERM"));
    return { rpc, chain, call };
  };
  let started = await start();
  for (let i = 1; i < 3 && "problem" in started; i++) started = await start();
  if ("problem" in started) {
    stop();
    // The nodes are to blame only when they were asked and refused. Otherwise anvil says itself what is wrong.
    const why = nodes.asked.some((a) => a.refused.length) ? nodes.trouble() : readFileSync(join(ROOT, ".fork", "anvil.log"), "utf8").trim().slice(-600);
    throw new Error(`The copy of the chain did not start (${started.problem}, see .fork/anvil.log).\n${why}`);
  }
  const { rpc, chain, call } = started;

  // ---- ASP ----
  const hash = await PoseidonHashService.create();
  const merkle = new MerkleService({ hashService: hash });
  const leaves: Hex[] = set.leaves.map((l: string) => toHex(BigInt(l)));
  let root = 0n;
  await call("anvil_impersonateAccount", [POSTMAN]);
  await call("anvil_setBalance", [POSTMAN, toHex(parseEther("10"))]);
  const publish = async () => {
    root = BigInt(await merkle.computeRoot(leaves));
    const postman = createWalletClient({ account: POSTMAN, chain: bsc, transport: rpcHttp(rpc) });
    const tx = await postman.writeContract({
      address: ASP_REGISTRY,
      abi: parseAbi(["function updateASPRoot(uint256 root, bytes ipfsCID)"]),
      functionName: "updateASPRoot",
      args: [root, "0x6d6f636b"],
    });
    if ((await chain.waitForTransactionReceipt({ hash: tx })).status !== "success") throw new Error("the ASP root was refused");
  };
  /** The real snapshot follows the chain by a few blocks, and the SDK trusts a new deposit only when it is in there. So ours follows the fork. */
  const live = async (): Promise<Json> => {
    const head = await chain.getBlockNumber();
    const logs = await chain.getLogs({ address: [POOL, KEYSTORE], events: EVENTS, fromBlock: BigInt(block) + 1n, toBlock: head, strict: true });
    const now = { ...snapshot, snapshotBlockNumber: head.toString() } as Json;
    for (const kind of ["deposits", "transacts", "ragequits", "leaves", "keystoreLeaves"]) now[kind] = [...snapshot[kind]];
    for (const l of logs) {
      const row = { txHash: l.transactionHash, logIndex: l.logIndex, blockNumber: l.blockNumber.toString(), blockTimestamp: new Date(Number(l.blockTimestamp) * 1000).toISOString() };
      const leaf = (value: bigint, index: bigint, root: bigint) => ({ ...row, leaf: value.toString(), leafIndex: index.toString(), root: root.toString() });
      if (l.eventName === "Deposited")
        now.deposits.push({ ...row, depositAddress: l.args.caller, outputCommitment: l.args.outputCommitment.toString(), depositedValue: l.args.depositedValue.toString(), fee: "0", asset: l.args.asset });
      else if (l.eventName === "Transacted")
        now.transacts.push({
          ...row, caller: l.args.caller, asset: l.args.asset, withdrawnValue: l.args.withdrawnValue.toString(), relayFee: "0", encryptedPayload: null,
          outputCommitments: l.args.outputCommitments.map(String), nullifierHashes: l.args.nullifierHashes.map(String),
        });
      else if (l.eventName === "Ragequit")
        now.ragequits.push({
          ...row, ragequitter: l.args.ragequitter, asset: l.args.asset, withdrawnValue: l.args.value.toString(),
          commitment: l.args.commitment.toString(), nullifierHash: l.args.nullifierHash.toString(), label: l.args.label.toString(),
        });
      else if (l.eventName === "LeavesInserted")
        l.args.newLeaves.forEach((v, i) => now.leaves.push({ ...leaf(v, l.args.startIndex + BigInt(i), l.args.root), eventType: "inserted" }));
      else now.keystoreLeaves.push({ ...leaf(l.args.newLeaf, l.args.leafIndex, l.args.root), eventType: "leaf_inserted" });
    }
    return now;
  };
  const asp = await serve((_, url) => {
    if (url.pathname === "/association-set/root") return { root: root.toString() };
    if (url.pathname === "/association-set/leaves") return { leaves: leaves.map((l) => BigInt(l).toString()) };
    if (url.pathname === "/public-key") return { publicKey: toHex(x25519.getPublicKey(x25519.utils.randomSecretKey())) };
    if (url.pathname === "/56/public/event-snapshot/payload") return live();
    if (url.pathname === "/56/public/note-events") {
      const since = Number(url.searchParams.get("since") ?? 0);
      const events = snapshot.notes.filter((n: Json) => Number(n.blockNumber) >= since && n.encryptedPayload);
      // The first block of our own, and it is empty. With the copied one the SDK would ask for that block again, and anvil would pass the question on.
      return { events, lastSyncedBlock: toHex(block + 1) };
    }
    return undefined;
  });
  closers.push(asp.close);

  // ---- relayer ----
  const signer = privateKeyToAccount(generatePrivateKey());
  await call("anvil_setBalance", [signer.address, toHex(parseEther("1"))]);
  const wallet = createWalletClient({ account: signer, chain: bsc, transport: rpcHttp(rpc, { timeout: 60_000 }) });
  const routing = new EvmPayoutRoutingCodec();
  const FEE = { bnb: 49_500_000_021_000n, share: 22_779_507_179_450_841n }; // what the real relayer asked for one note in, two out
  const relayer = {
    url: "",
    relayed: 0,
    /** reject: says no. lose: sends the payment, then the answer gets lost. fake: answers with somebody else's transaction. */
    mode: "ok" as "ok" | "reject" | "lose" | "fake",
    gas: [] as { kind: string; gas: bigint }[],
  };
  const submit = async (kind: string, to: Address, data: Hex) => {
    if (relayer.mode === "reject") throw new Error("the relayer does not want to");
    if (relayer.mode === "fake") return { txHash: snapshot.transacts.at(-1).txHash };
    const hash = await wallet.sendTransaction({ to, data });
    const receipt = await chain.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error("reverted");
    relayer.relayed++;
    relayer.gas.push({ kind, gas: receipt.gasUsed });
    if (relayer.mode === "lose") throw new Error("connection lost");
    return { txHash: hash };
  };
  const server = await serve(async (method, url, body) => {
    if (method === "GET" && url.pathname === "/v1/details/evm/56")
      return {
        id: 56, name: "bsc", type: "evm", contracts: { entrypoint: ENTRYPOINT, poolVault: POOL, relay: RELAY }, swapsSupported: false,
        assets: [{ address: TOKENS.BNB.id, ticker: "BNB", fixedFeeAmount: "21000", feeBPS: "10" }], relayerAddress: signer.address, processors: [YIELD_ROUTER], yield: [],
      };
    const step = /^\/v1\/(quote|relay)\/evm\/56\/(transfer|receive|withdrawal)$/.exec(url.pathname);
    if (!step) return undefined;
    if (step[1] === "quote") {
      const fee = String(body.asset).toLowerCase() === TOKENS.BNB.id ? FEE.bnb : FEE.share;
      const out = step[2] === "receive";
      const recipient = out ? body.recipient : signer.address;
      const common = { feeAmount: fee.toString(), asset: body.asset, expiration: Date.now() + 60_000, signedRelayerCommitment: ("0x" + "11".repeat(65)) as Hex };
      const amounts = out ? { recipient, amountSent: (BigInt(body.amount) + fee).toString(), amountReceived: body.amount } : {};
      const data = routing.encode({ recipient, feeRecipient: signer.address, feeAmount: out ? fee : 0n, nativeGas: 0n });
      return { feeAmount: fee.toString(), gasPrice: "50000000", txCost: "990000", processor: out ? RELAY : signer.address, ...amounts, feeCommitment: { ...common, ...amounts, data } };
    }
    const { proof: p, noteData, signedFeeCommitment, inputNullifierNumber: i, outputCommitmentNumber: o } = body;
    const s = p.publicSignals.map(BigInt) as bigint[];
    const proof = {
      pA: [BigInt(p.pi_a[0]), BigInt(p.pi_a[1])],
      pB: [[BigInt(p.pi_b[0][1]), BigInt(p.pi_b[0][0])], [BigInt(p.pi_b[1][1]), BigInt(p.pi_b[1][0])]],
      pC: [BigInt(p.pi_c[0]), BigInt(p.pi_c[1])],
      pubSignals: [s.slice(0, i), s.slice(i, i + o), ...s.slice(i + o, i + o + 6).map((x) => [x])],
    } as any;
    const params = (processor: Address) => ({ processor, data: signedFeeCommitment.data as Hex });
    if (step[2] === "transfer")
      return submit("pay", POOL, encodeFunctionData({ abi: SUBMIT_ABI, functionName: "transact", args: [proof, params(signer.address), noteData] }));
    if (body.processorAddress) {
      const args = [proof, params(YIELD_ROUTER), noteData, BigInt(body.minUnderlyingOut)] as const;
      return submit("withdraw USDT", YIELD_ROUTER, encodeFunctionData({ abi: SUBMIT_ABI, functionName: "withdrawToUnderlying", args }));
    }
    return submit("withdraw BNB", RELAY, encodeFunctionData({ abi: SUBMIT_ABI, functionName: "relay", args: [proof, params(RELAY), noteData] }));
  });
  relayer.url = server.url;
  closers.push(server.close);

  mkdirSync(join(ROOT, ".fork"), { recursive: true });
  const homes = mkdtempSync(join(ROOT, ".fork", "run-"));
  closers.push(() => rmSync(homes, { recursive: true, force: true }));

  await publish();
  return {
    rpc, chain, call, relayer, nodes, stop, homes, block, aspUrl: asp.url,
    env: { QUIETBILL_RPC: rpc, QUIETBILL_ASP: asp.url, QUIETBILL_RELAYER: server.url },
    /** Approves every deposit that was made on the fork. The real ASP reads the label from the deposit, we get it from the payer's own store. */
    async approve(labels: Hex[]) {
      const known = new Set(leaves.map(BigInt));
      for (const label of labels) if (!known.has(BigInt(hash.hash([label])))) leaves.push(hash.hash([label]));
      await publish();
    },
    async fund(address: Address, bnb: string, usdt = "0") {
      await call("anvil_setBalance", [address, toHex(parseEther(bnb))]);
      if (usdt === "0") return;
      const slot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [address, 1n]));
      await call("anvil_setStorageAt", [USDT, slot, toHex(parseEther(usdt), { size: 32 })]);
    },
  };
}
export type Fork = Awaited<ReturnType<typeof startFork>>;
