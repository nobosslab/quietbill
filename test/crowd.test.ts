// The numbers that our public shop sells.
import assert from "node:assert/strict";
import { test } from "node:test";
import { RELAY, TOKENS } from "../src/chain.ts";
import { crowd } from "../examples/crowd.ts";
import { company } from "../examples/lists.ts";

const DAY = 86_400_000, now = Date.parse("2026-12-25T00:00:00Z"), BNB = TOKENS.BNB.id, [a, b, c, relayer] = ["0xAa", "0xbb", "0xcc", "0x9e"];
const event = (days: number, who: string, value = 10n ** 18n, token: string = BNB) => ({ at: now - days * DAY, who, token, value });

test("others since a deposit: addresses, not deposits, not one's own, only this token", () => {
  const r = crowd(BNB, [event(40, b), event(9, a), event(8, b), event(5, "0xBB"), event(3, "0xaa"), event(2, c, 1n, TOKENS.USDT.id), event(0.5, c)], [], now);
  assert.deepEqual(r.othersSince.map((o) => o.others), [0, 1, 2, 2, 2]); // newest first: c, a, b, b, a. The one 40 days old has no line
  assert.deepEqual([r.deposits, r.depositors], [{ day: 1, week: 3, month: 5, all: 6 }, { day: 1, week: 3, month: 3, all: 3 }]);
  assert.equal(r.lastDeposit, new Date(now - DAY / 2).toISOString());
});
test("a payment inside lets out a fee and goes through no way out", () => {
  const fee = 49_500_000_000_000n;
  const r = crowd(BNB, [], [event(1.5, relayer, fee), event(1.5, RELAY, fee), event(1.5, relayer, 10n ** 16n), event(1.5, relayer, fee, TOKENS.USDT.id)], now);
  assert.deepEqual([r.paymentsInside.week, r.withdrawals.week, r.lastDeposit], [1, 2, null]);
});
test("company between two lists: addresses, not deposits, and only where the list before is known", () => {
  const d = (block: number, who: string) => ({ block, who });
  assert.deepEqual(company([d(5, a!), d(11, a!), d(12, "0xaa"), d(20, b!), d(21, b!), d(22, c!), d(31, a!)], [10, 20, 30]), [2, 2, 2, 2, 2]);
  assert.deepEqual(company([d(11, a!), d(12, "0xaa"), d(25, b!)], [10, 20, 30]), [1, 1, 1]);
});
