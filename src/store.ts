// The folder of one agent: wallet key, limits, bills, payments, receipts, and the sealed note store of the SDK.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { generatePrivateKey, nonceManager, privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { Refusal } from "./bill.ts";
import { DEFAULT_LIMITS } from "./limits.ts";
import type { Entry, Limits } from "./limits.ts";
import type { Bill } from "./bill.ts";

export class Store {
  readonly home: string;
  constructor(home = process.env.QUIETBILL_HOME ?? join(homedir(), ".quietbill")) {
    this.home = home;
  }
  path(...parts: string[]) {
    return join(this.home, ...parts);
  }

  read<T>(name: string, otherwise: T): T {
    const file = this.path(name);
    if (!existsSync(file)) return otherwise;
    try {
      return JSON.parse(readFileSync(file, "utf8")) as T;
    } catch {
      throw new Refusal(`${file} is not valid JSON.`);
    }
  }
  /** Written next to the old file and then swapped, so a crash leaves the old one. Only when both are on the disk itself does it return:
   *  a payment that a power cut makes us forget would be made again. */
  write(name: string, value: unknown): string {
    return this.writeBytes(name, JSON.stringify(value, null, 2) + "\n");
  }
  writeBytes(name: string, value: string | Uint8Array): string {
    const file = this.path(name);
    mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
    const kept = (path: string, flags: string, fill?: (fd: number) => void) => {
      const fd = openSync(path, flags, 0o600);
      try {
        fill?.(fd);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    };
    kept(`${file}.new`, "w", (fd) => writeFileSync(fd, value));
    renameSync(`${file}.new`, file);
    if (process.platform !== "win32") kept(dirname(file), "r"); // the swap is a change of the folder; Windows cannot do this
    return file;
  }
  remove(name: string) {
    rmSync(this.path(name), { force: true });
  }

  account(create = false) {
    const file = this.path("wallet.key");
    let key = process.env.QUIETBILL_KEY?.trim();
    if (!key && existsSync(file)) key = readFileSync(file, "utf8").trim();
    if (!key && create) {
      key = generatePrivateKey();
      mkdirSync(this.home, { recursive: true, mode: 0o700 });
      writeFileSync(file, key + "\n", { mode: 0o600, flag: "wx" });
    }
    if (!key) throw new Refusal('No wallet yet. Run "quietbill setup" first, or set QUIETBILL_KEY.');
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Refusal("The wallet key must be 0x and 64 hex digits.");
    // Public nodes are many servers, and one that lags reports an old count. So our own count goes on from the last transaction.
    return privateKeyToAccount(key as Hex, { nonceManager });
  }

  limits(): Limits {
    const limits = this.read<Limits | null>("limits.json", null);
    if (!limits) throw new Refusal(`No limits.json in ${this.home}, so nothing can be spent. "quietbill setup" writes one to start from.`);
    return limits;
  }
  /** Never touches a file the owner already has. */
  startLimits(): boolean {
    if (existsSync(this.path("limits.json"))) return false;
    this.write("limits.json", DEFAULT_LIMITS);
    return true;
  }

  payments = () => this.read<Entry[]>("payments.json", []);
  savePayment(entry: Entry) {
    this.write("payments.json", [...this.payments().filter((e) => e.id !== entry.id), entry]);
  }
  bills = () => this.read<Bill[]>("bills.json", []);
  saveBill(bill: Bill) {
    this.write("bills.json", [...this.bills(), bill]);
  }

  private queue: Promise<unknown> = Promise.resolve();
  /** One command at a time: two payments at once could both pass the limit for a day. SQLite holds the lock,
   *  so the system lets go of it when a command crashes. The database itself stays empty. */
  locked<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.queue.then(() => this.exclusive(work));
    this.queue = mine.catch(() => {});
    return mine;
  }
  /** The same for one thing with a lock of its own. */
  async exclusive<T>(work: () => Promise<T>, name = "lock.db", patience = 120_000): Promise<T> {
    const file = this.path(name);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(file, { timeout: 0 });
    try {
      for (const until = Date.now() + patience; ; await new Promise((r) => setTimeout(r, 200))) {
        try {
          db.exec("BEGIN EXCLUSIVE");
          break;
        } catch (e) {
          if ((e as { errcode?: number }).errcode !== 5) throw e; // 5: somebody else has it
          if (Date.now() > until) throw new Refusal(`Another command is still running in ${this.home}. It holds ${file}. Wait for it, or stop it.`);
        }
      }
      return await work();
    } finally {
      db.close();
    }
  }
}
