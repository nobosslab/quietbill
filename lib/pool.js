// Everything that touches the Privacy Pools SDK: keys, sealed storage, circuits, sessions, the relayer.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_IDENTIFIER, CryptoService, DEFAULT_CIRCUIT_MANIFEST, EncryptedStorageService, FileStorageService, HTTPClient, HttpASPDataProvider, KeystoreManager, LiFiSwapQuoteProvider, NoteComputationService, PaymentRequestService, PaymentRequestStorageAdapter, PoolSessionBuilder, PoseidonHashService, RelayerChainDetailsSchema, RelayerInteractor, AddressSchema, relayerInfoFromDetails, } from "@0xbow/privacy-pools-v2-sdk";
import { concat, createPublicClient, createWalletClient, fallback, http, isAddressEqual, keccak256, parseTransaction, toBytes, toHex } from "viem";
import { bsc } from "viem/chains";
import { Refusal } from "./bill.js";
import { ASP_REGISTRY, CHAIN_ID, DEPLOY_BLOCK, ENTRYPOINT, KEYSTORE, POOL, RELAY, RELAY_SWAPS, RPC, RPC_OLD, TOKENS, USDT, YIELD_ROUTER, YIELD_ZAP, } from "./chain.js";
export const settings = {
    rpc: process.env.QUIETBILL_RPC ?? RPC,
    /** The node that the owner has named, if any. */
    own: process.env.QUIETBILL_RPC,
    asp: process.env.QUIETBILL_ASP ?? "https://api-v2.0xbow.io",
    relayer: process.env.QUIETBILL_RELAYER ?? "https://relayer-v2-prod-149184580131.us-east1.run.app",
};
/** The public node is many machines, and one of them can be a block behind the one that has just named the newest block. Then the same question again, a moment later. */
export const patient = (node, pause = 1_000) => (options) => {
    const { request, ...rest } = node(options);
    return {
        ...rest,
        request: (async (...asked) => {
            for (let again = 0;; again++) {
                try {
                    return await request(...asked);
                }
                catch (e) {
                    if (again === 5 || !/beyond (the )?current head/i.test(`${e.message} ${e.details}`))
                        throw e;
                    await new Promise((go) => setTimeout(go, pause));
                }
            }
        }),
    };
};
/** Such a node also gives the number of our last transaction a second time, and the next one is refused ("nonce too low"). So what went out here counts too. */
export const counting = (node) => (options) => {
    const { request, ...rest } = node(options);
    let next = 0;
    return {
        ...rest,
        request: (async (...asked) => {
            const answer = await request(...asked), { method, params } = asked[0];
            if (method === "eth_sendRawTransaction")
                next = Math.max(next, (parseTransaction(params[0]).nonce ?? 0) + 1);
            return method === "eth_getTransactionCount" && Number(answer) < next ? toHex(next) : answer;
        }),
    };
};
/** The public node refuses everything for some seconds now and then (403). Single questions then go to BNB Chain's own node. The newest block and the
 *  events come from one and the same, or a node that is behind would hide the last payments. A node that the owner has named stays the only one. */
export const chainClient = () => createPublicClient({ chain: bsc, transport: settings.own ? http(settings.own, { timeout: 20_000 })
        : fallback([patient(http(RPC, { timeout: 20_000 })), http(RPC_OLD, { timeout: 20_000, methods: { exclude: ["eth_blockNumber", "eth_getLogs"] } })]) });
// ---- circuits ----
const CIRCUITS = join(dirname(fileURLToPath(import.meta.url)), "..", "circuits");
// The SDK's IPFS gateway refused these files, so they come from the same project's GitHub, at a fixed commit.
const REPO = "0xbow-io/privacy-pools-v2-monorepo/61fac03acd1fc306164ddc234f7fac4147d04493/packages/circuits/build";
const PARTS = {
    wasm: { at: "https://media.githubusercontent.com/media", file: (c) => `${c}_js/${c}.wasm` },
    provingKey: { at: "https://media.githubusercontent.com/media", file: () => "groth16_pkey.zkey" },
    verificationKey: { at: "https://raw.githubusercontent.com", file: () => "groth16_vkey.json" },
};
/** Loads a circuit file once and compares it with the checksum in the SDK, every time it is used. */
export class Circuits {
    getWasm = (name) => this.get(name, "wasm");
    getProvingKey = (name) => this.get(name, "provingKey");
    getVerificationKey = (name) => this.get(name, "verificationKey");
    /** Before a quote is asked for, because a quote lives about a minute. */
    async ready(name) {
        await Promise.all([this.getWasm(name), this.getProvingKey(name), this.getVerificationKey(name)]);
    }
    async get(name, part) {
        const entry = DEFAULT_CIRCUIT_MANIFEST[name];
        if (!entry)
            throw new Error(`Unknown circuit ${name}`);
        const right = (b) => createHash("sha256").update(b).digest("hex") === entry[`${part}Sha256`];
        const file = PARTS[part].file(name);
        const path = join(CIRCUITS, name, file);
        if (existsSync(path)) {
            const bytes = new Uint8Array(readFileSync(path));
            if (right(bytes))
                return bytes;
        }
        let bytes, why = "";
        for (const wait of [0, 2_000, 6_000]) {
            if (bytes)
                break;
            await new Promise((r) => setTimeout(r, wait));
            const answer = await fetch(`${PARTS[part].at}/${REPO}/${name}/${file}`, { signal: AbortSignal.timeout(300_000) }).catch((e) => ({ ok: false, status: e.name }));
            if (answer.ok)
                bytes = await answer.arrayBuffer().then((b) => new Uint8Array(b), () => undefined);
            why = String(answer.status);
        }
        if (!bytes)
            throw new Refusal(`The circuit ${name} could not be loaded from GitHub (${why}), so nothing can be proved yet. Run the same command again later: what has arrived is kept.`);
        if (!right(bytes))
            throw new Refusal(`The circuit ${name} from GitHub does not match the checksum in the SDK.`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(`${path}.${process.pid}`, bytes);
        renameSync(`${path}.${process.pid}`, path);
        return bytes;
    }
}
// ---- keys ----
/** The typed data that Privacy Pools documents for deriving keys. Taken from apps/sample of its monorepo (MIT, (c) 0xbow). */
function secretDerivation(address) {
    return {
        domain: {
            name: "Standardized Secret Derivation",
            version: "1",
            verifyingContract: "0x0000000000000000000000000000000000000000",
            salt: keccak256(toHex(APP_IDENTIFIER)),
        },
        types: {
            EIP712Domain: [
                { name: "name", type: "string" },
                { name: "version", type: "string" },
                { name: "verifyingContract", type: "address" },
                { name: "salt", type: "bytes32" },
            ],
            SecretDerivation: [
                { name: "purpose", type: "string" },
                { name: "addressHash", type: "bytes32" },
            ],
        },
        primaryType: "SecretDerivation",
        message: {
            // Part of the derivation: one changed letter gives other keys.
            purpose: "This signature is used to deterministically derive application-specific secrets from your master seed. It is not a transaction and will not cost any gas.",
            addressHash: keccak256(toBytes(address)),
        },
    };
}
const WEEK = 7 * 86_400_000;
/** Keys and sealed storage, without any network. Enough to write a bill. */
export async function openWallet(store, account, requestMs = WEEK) {
    const cryptoService = new CryptoService();
    const typed = secretDerivation(account.address);
    const revocableKeyIndex = "0x0";
    const keys = {
        ...cryptoService.deriveKeysFromSignature({
            signature: await account.signTypedData(typed),
            signerAddress: account.address,
            addressHash: typed.message.addressHash,
            revocableKeyIndex,
        }),
        revocableKeyIndex,
    };
    // Note secrets rest on disk only sealed, with a key that comes from the wallet and is never written.
    const storage = new EncryptedStorageService({
        inner: new FileStorageService({ dirPath: store.home, filename: "notes" }),
        passphrase: toBytes(keccak256(concat([toHex("quietbill storage"), keys.viewingPrivateKey]))),
    });
    const hashService = await PoseidonHashService.create();
    const keystoreManager = new KeystoreManager(keys);
    const requests = new PaymentRequestService({
        ownerAddress: account.address,
        cryptoService,
        hashService,
        noteComputationService: new NoteComputationService({ hashService, cryptoService }),
        keystoreManager,
        storageAdapter: new PaymentRequestStorageAdapter(CHAIN_ID, storage, account.address),
        requestExpiryMs: requestMs,
    });
    await requests.loadFromStorage();
    return { account, keys, storage, requests, hashService, keystoreManager };
}
/** A payment request whose secrets come from `secret` and not from chance. It is not kept anywhere. */
export async function requestFrom({ account, hashService, keystoreManager }, secret, t) {
    let i = 0;
    const cryptoService = new (class extends CryptoService {
        generateSecret = () => secret(i++);
    })();
    const once = new PaymentRequestService({
        ownerAddress: account.address,
        cryptoService,
        hashService,
        noteComputationService: new NoteComputationService({ hashService, cryptoService }),
        keystoreManager,
        storageAdapter: { saveState: async () => { }, getState: async () => null, clearState: async () => { } },
    });
    await once.generate({ amount: toHex(t.amount), tokenId: t.token });
    return { ...once.exportState()[0], createdAt: toHex(t.issuedAt * 1000), expiresAt: toHex(t.expiresAt * 1000) };
}
export const asp = () => new HttpASPDataProvider({ aspUrl: settings.asp, chainId: CHAIN_ID, entrypointAddress: ENTRYPOINT, httpClient: new HTTPClient({ timeout: 60_000 }) });
/** The pool's two trees from the ASP, so the SDK reads only the last blocks from the chain. A wrong leaf makes the proof fail, no more. */
async function seeds() {
    const snapshot = await asp().getEventSnapshot();
    const toBlock = BigInt(snapshot.snapshotBlockNumber);
    const tree = (rows, what) => {
        const leaves = [];
        for (const { leaf, leafIndex } of rows)
            if (leaf !== null && leafIndex !== null)
                leaves[Number(leafIndex)] = leaf;
        if (leaves.length === 0 || Object.keys(leaves).length !== leaves.length)
            throw new Refusal(`The ASP's list of ${what} has holes. Try again later.`);
        return { toBlock, leaves };
    };
    return { stateLeafCacheSeed: tree(snapshot.leaves, "notes"), keystoreLeafCacheSeed: tree(snapshot.keystoreLeaves, "accounts") };
}
export const relayers = new RelayerInteractor({
    // Only the address book of the class: every call below passes the relayer explicitly.
    relayers: [{ name: "relayer", url: settings.relayer, chainId: CHAIN_ID, chainType: "evm", status: "active", address: RELAY, processorAddress: RELAY }],
    httpClient: new HTTPClient({ timeout: 60_000 }),
    addressSchema: AddressSchema,
});
export async function relayer() {
    const answer = await fetch(`${settings.relayer}/v1/details/evm/${CHAIN_ID}`, { signal: AbortSignal.timeout(20_000) }).catch(() => undefined);
    // Google, where it runs, turns most of Tor's addresses away.
    if (answer?.status === 403)
        throw new Refusal(`The relayer refuses this internet address (403). Nothing was sent.${process.env.QUIETBILL_PROXY === "nym" ? " Run the same command again, each start takes another Nym exit." : process.env.QUIETBILL_PROXY ? " It turns most Tor exits away. Every HTTPTunnelPort in torrc has an exit of its own, so try another port." : ""}`);
    if (!answer?.ok)
        throw new Refusal("The relayer does not answer. Nothing was sent.");
    const details = RelayerChainDetailsSchema.parse(await answer.json());
    const { relay, poolVault, entrypoint } = details.contracts;
    if (details.id !== CHAIN_ID || !isAddressEqual(relay, RELAY) || !isAddressEqual(poolVault, POOL) || !isAddressEqual(entrypoint, ENTRYPOINT))
        throw new Refusal("The relayer works with other contracts than the ones we know. Nothing was sent.");
    return relayerInfoFromDetails({ url: settings.relayer, name: "relayer" }, details);
}
/** QUIETBILL_DEBUG=1 shows what the SDK is doing, on stderr. It logs public data and errors, no keys. */
const say = (level) => (message, more) => console.error(level, message, more ?? "");
const loud = { child: () => loud, level: "debug", debug: say("debug"), info: say("info"), warn: say("warn"), error: say("error"), fatal: say("fatal") };
const logger = process.env.QUIETBILL_DEBUG ? loud : undefined;
export async function openSession(wallet) {
    const walletClient = createWalletClient({ account: wallet.account, chain: bsc, transport: counting(http(settings.rpc, { timeout: 20_000 })) });
    const session = await PoolSessionBuilder.fromConfig({
        chainId: CHAIN_ID,
        rpcUrl: settings.rpc,
        ownerAddress: wallet.account.address,
        deployment: { poolAddress: POOL, entrypointAddress: ENTRYPOINT, keystoreAddress: KEYSTORE, aspRegistryAddress: ASP_REGISTRY, relaySwapsAddress: RELAY_SWAPS },
        deploymentBlock: toHex(DEPLOY_BLOCK),
        protocolKeys: wallet.keys,
        ...(logger ? { logger } : {}),
        walletInteractor: { type: "viem", walletClient },
        ...(await seeds()),
    })
        .withAspDataProvider(asp())
        .withRelayerInteractor(relayers)
        .withCircuitArtifacts(new Circuits())
        .withStorageService(wallet.storage)
        .withPaymentRequestService(wallet.requests)
        // Only asked by "withdraw --as": it learns the address, the amount and the time, and sees the internet address like the others. It goes by the name of
        // the SDK: still in November 2026 LI.FI wrote the name into the chain, and one of our own would mark every withdrawal made with Quiet Bill.
        .withSwapQuoteProvider(new LiFiSwapQuoteProvider({}, { fetch: (at, how) => fetch(at, { ...how, signal: AbortSignal.timeout(30_000) }) }))
        .withYieldDeployment({
        ppRouter: YIELD_ROUTER, zap: YIELD_ZAP, ppUSDC: TOKENS.USDT.id, ppUSDCDecimals: 18, underlying: USDT, underlyingDecimals: 18, underlyingSymbol: "USDT",
    })
        .create();
    return session;
}
