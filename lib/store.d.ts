import type { Hex } from "viem";
import type { Entry, Limits } from "./limits.ts";
import type { Bill } from "./bill.ts";
export declare class Store {
    readonly home: string;
    constructor(home?: string);
    path(...parts: string[]): string;
    read<T>(name: string, otherwise: T): T;
    /** Written next to the old file and then swapped, so a crash leaves the old one. Only when both are on the disk itself does it return:
     *  a payment that a power cut makes us forget would be made again. */
    write(name: string, value: unknown): string;
    writeBytes(name: string, value: string | Uint8Array): string;
    remove(name: string): void;
    account(create?: boolean): {
        address: import("viem").Address;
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
    limits(): Limits;
    /** Never touches a file the owner already has. */
    startLimits(): boolean;
    payments: () => Entry[];
    savePayment(entry: Entry): void;
    bills: () => Bill[];
    saveBill(bill: Bill): void;
    private queue;
    /** One command at a time: two payments at once could both pass the limit for a day. SQLite holds the lock,
     *  so the system lets go of it when a command crashes. The database itself stays empty. */
    locked<T>(work: () => Promise<T>): Promise<T>;
    /** The same for one thing with a lock of its own. */
    exclusive<T>(work: () => Promise<T>, name?: string, patience?: number): Promise<T>;
}
