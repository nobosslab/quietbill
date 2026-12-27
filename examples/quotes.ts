// The other thing our public shop sells, and what the live counter on our page sells: what a trade in one token on BNB Chain costs right now.
// The buyer's request comes on standard input, the name of a token or its address: echo CAKE | node examples/quotes.ts
import { text } from "node:stream/consumers";
import { NOBODY, asked, market } from "../src/market.ts";

const said = (await text(process.stdin)).trim(), wants = await asked(said);
// Whoever asks has paid already, so a wrong name gets an answer too. The price list says before what the shop knows.
console.log("error" in wants ? wants.error.replace(" Nothing was bought.", "") : ((await market(wants.text)) ?? NOBODY));

// New function to handle the new task
function handleNewTask(task: Task) {
  // Implementation for handling the new task
}
