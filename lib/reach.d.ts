import type { Address } from "viem";
/** Asks for the price like a buyer who has no wallet yet. "" when the answer is a bill of this wallet, else what came instead. A new tunnel needs
 *  some seconds until its name works, so it asks a few times. Who asks too early is told "no such name", and many machines remember that for minutes:
 *  then `first` is the pause before the first question. */
export declare function reach(url: string, payee: Address, tries?: number, pause?: number, first?: number): Promise<string>;
