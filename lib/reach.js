// Does the public address of a shop lead to it? Two outside sellers of December 25, 2026 had to find that out with curl.
import { isAddressEqual } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { billFrom, PAYER, REQUIRED } from "./x402.js";
/** Asks for the price like a buyer who has no wallet yet. "" when the answer is a bill of this wallet, else what came instead. A new tunnel needs
 *  some seconds until its name works, so it asks a few times. */
export async function reach(url, payee, tries = 8, pause = 5_000) {
    for (let i = 1;; i++) {
        let why;
        try {
            const answer = await fetch(`${url}/`, { headers: { [PAYER]: privateKeyToAccount(generatePrivateKey()).address }, redirect: "manual", signal: AbortSignal.timeout(15_000) });
            await answer.body?.cancel();
            if (answer.status !== 402)
                why = `it answers ${answer.status} and not 402`;
            else {
                const { bill } = billFrom(answer.headers.get(REQUIRED));
                if (isAddressEqual(bill.payee, payee))
                    return "";
                why = `another shop answers there, for the wallet ${bill.payee}`;
            }
        }
        catch (e) {
            why = (e.cause?.message || e.message).split("\n")[0];
        }
        if (i >= tries)
            return why;
        await new Promise((go) => setTimeout(go, pause));
    }
}
