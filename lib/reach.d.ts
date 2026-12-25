import type { Address } from "viem";
/** Asks for the price like a buyer who has no wallet yet. "" when the answer is a bill of this wallet, else what came instead. A new tunnel needs
 *  some seconds until its name works, so it asks a few times. */
export declare function reach(url: string, payee: Address, tries?: number, pause?: number): Promise<string>;
