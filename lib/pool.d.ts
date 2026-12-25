import { EncryptedStorageService, HttpASPDataProvider, KeystoreManager, PaymentRequestService, PoseidonHashService, RelayerInteractor } from "@0xbow/privacy-pools-v2-sdk";
import type { EvmPoolSession, Hash, ICircuitArtifacts, RelayerInfo } from "@0xbow/privacy-pools-v2-sdk";
import type { Address, Hex, PrivateKeyAccount, PublicClient, Transport } from "viem";
import { bsc } from "viem/chains";
import type { Store } from "./store.ts";
export declare const settings: {
    rpc: string;
    /** The node that the owner has named, if any. */
    own: string | undefined;
    asp: string;
    relayer: string;
};
/** The public node is many machines, and one of them can be a block behind the one that has just named the newest block. Then the same question again, a moment later. */
export declare const patient: (node: Transport, pause?: number) => Transport;
/** Such a node also gives the number of our last transaction a second time, and the next one is refused ("nonce too low"). So what went out here counts too. */
export declare const counting: (node: Transport) => Transport;
/** The public node refuses everything for some seconds now and then (403). Single questions then go to BNB Chain's own node. The newest block and the
 *  events come from one and the same, or a node that is behind would hide the last payments. A node that the owner has named stays the only one. */
export declare const chainClient: () => PublicClient<Transport, typeof bsc>;
/** Loads a circuit file once and compares it with the checksum in the SDK, every time it is used. */
export declare class Circuits implements ICircuitArtifacts {
    getWasm: (name: string) => Promise<Uint8Array<ArrayBufferLike>>;
    getProvingKey: (name: string) => Promise<Uint8Array<ArrayBufferLike>>;
    getVerificationKey: (name: string) => Promise<Uint8Array<ArrayBufferLike>>;
    /** Before a quote is asked for, because a quote lives about a minute. */
    ready(name: string): Promise<void>;
    private get;
}
/** Keys and sealed storage, without any network. Enough to write a bill. */
export declare function openWallet(store: Store, account: PrivateKeyAccount, requestMs?: number): Promise<{
    account: {
        address: Address;
        nonceManager?: import("viem").NonceManager | undefined;
        sign: (parameters: {
            hash: import("viem").Hash;
        }) => Promise<Hex>;
        signAuthorization: (parameters: import("viem").AuthorizationRequest) => Promise<import("viem/accounts").SignAuthorizationReturnType>;
        signMessage: ({ message }: {
            message: import("viem").SignableMessage;
        }) => Promise<Hex>;
        signTransaction: <serializer extends import("viem").SerializeTransactionFn<import("viem").TransactionSerializable> = import("viem").SerializeTransactionFn<import("viem").TransactionSerializable>, transaction extends Parameters<serializer>[0] = Parameters<serializer>[0]>(transaction: transaction, options?: {
            serializer?: serializer | undefined;
        } | undefined) => Promise<Hex>;
        signTypedData: <const typedData extends import("viem").TypedData | Record<string, unknown>, primaryType extends keyof typedData | "EIP712Domain" = keyof typedData>(parameters: import("viem").TypedDataDefinition<typedData, primaryType>) => Promise<Hex>;
        publicKey: Hex;
        source: "privateKey";
        type: "local";
    };
    keys: {
        revocableKeyIndex: `0x${string}`;
        privateNullifyingKey: import("@0xbow/privacy-pools-v2-sdk").Secret;
        privateRevocableKey: import("@0xbow/privacy-pools-v2-sdk").Secret;
        viewingPrivateKey: import("@0xbow/privacy-pools-v2-sdk").Secret;
        viewingPublicKey: import("@0xbow/privacy-pools-v2-sdk").Hex;
    };
    storage: EncryptedStorageService;
    requests: PaymentRequestService<`0x${string}`>;
    hashService: PoseidonHashService;
    keystoreManager: KeystoreManager;
}>;
export type Wallet = Awaited<ReturnType<typeof openWallet>>;
/** A payment request whose secrets come from `secret` and not from chance. It is not kept anywhere. */
export declare function requestFrom({ account, hashService, keystoreManager }: Wallet, secret: (i: number) => Hex, t: {
    amount: bigint;
    token: Address;
    issuedAt: number;
    expiresAt: number;
}): Promise<{
    createdAt: `0x${string}`;
    expiresAt: `0x${string}`;
    amount: import("@0xbow/privacy-pools-v2-sdk").Hex;
    paymentId: import("@0xbow/privacy-pools-v2-sdk").Hex;
    noteAddressHashes: Hash[];
    tag: import("@0xbow/privacy-pools-v2-sdk").Hex;
    paymentPubKey: import("@0xbow/privacy-pools-v2-sdk").PublicKey;
    tokenId: `0x${string}`;
    status: import("@0xbow/privacy-pools-v2-sdk").PaymentRequestStatus;
    recipientAddress: `0x${string}`;
    fulfilledByCommitments: import("@0xbow/privacy-pools-v2-sdk").Hex[];
    consumedSlots: Hash[];
    scanRetiredAt?: import("@0xbow/privacy-pools-v2-sdk").Hex | undefined;
    noteSecretsMap: [Hash, import("@0xbow/privacy-pools-v2-sdk").Secret][];
}>;
export declare const asp: () => HttpASPDataProvider;
export declare const relayers: RelayerInteractor<`0x${string}`>;
export declare function relayer(): Promise<RelayerInfo>;
export declare function openSession(wallet: Awaited<ReturnType<typeof openWallet>>): Promise<EvmPoolSession>;
