// The folder of one agent: wallet key, limits, bills, payments, receipts, and the sealed note store of the SDK.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { generatePrivateKey, nonceManager, privateKeyToAccount } from "viem/accounts";
import { Refusal } from "./bill.js";
import { DEFAULT_LIMITS } from "./limits.js";
export class Store {
    home;
    constructor(home = process.env.QUIETBILL_HOME ?? join(homedir(), ".quietbill")) {
        this.home = home;
    }
    path(...parts) {
        return join(this.home, ...parts);
    }
    read(name, otherwise) {
        const file = this.path(name);
        if (!existsSync(file))
            return otherwise;
        try {
            return JSON.parse(readFileSync(file, "utf8"));
        }
        catch {
            throw new Refusal(`${file} is not valid JSON.`);
        }
    }
    /** Written next to the old file and then swapped, so a crash leaves the old one. Only when both are on the disk itself does it return:
     *  a payment that a power cut makes us forget would be made again. */
    write(name, value) {
        return this.writeBytes(name, JSON.stringify(value, null, 2) + "\n");
    }
    writeBytes(name, value) {
        const file = this.path(name);
        mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
        const kept = (path, flags, fill) => {
            const fd = openSync(path, flags, 0o600);
            try {
                fill?.(fd);
                fsyncSync(fd);
            }
            finally {
                closeSync(fd);
            }
        };
        kept(`${file}.new`, "w", (fd) => writeFileSync(fd, value));
        renameSync(`${file}.new`, file);
        if (process.platform !== "win32")
            kept(dirname(file), "r"); // the swap is a change of the folder; Windows cannot do this
        return file;
    }
    remove(name) {
        rmSync(this.path(name), { force: true });
    }
    account(create = false) {
        const file = this.path("wallet.key");
        let key = process.env.QUIETBILL_KEY?.trim();
        if (!key && existsSync(file))
            key = readFileSync(file, "utf8").trim();
        if (!key && create) {
            key = generatePrivateKey();
            mkdirSync(this.home, { recursive: true, mode: 0o700 });
            writeFileSync(file, key + "\n", { mode: 0o600, flag: "wx" });
        }
        if (!key)
            throw new Refusal('No wallet yet. Run "quietbill setup" first, or set QUIETBILL_KEY.');
        if (!/^0x[0-9a-fA-F]{64}$/.test(key))
            throw new Refusal("The wallet key must be 0x and 64 hex digits.");
        // Public nodes are many servers, and one that lags reports an old count. So our own count goes on from the last transaction.
        return privateKeyToAccount(key, { nonceManager });
    }
    limits() {
        const limits = this.read("limits.json", null);
        if (!limits)
            throw new Refusal(`No limits.json in ${this.home}, so nothing can be spent. "quietbill setup" writes one to start from.`);
        return limits;
    }
    /** Never touches a file the owner already has. */
    startLimits() {
        if (existsSync(this.path("limits.json")))
            return false;
        this.write("limits.json", DEFAULT_LIMITS);
        return true;
    }
    payments = () => this.read("payments.json", []);
    savePayment(entry) {
        this.write("payments.json", [...this.payments().filter((e) => e.id !== entry.id), entry]);
    }
    bills = () => this.read("bills.json", []);
    saveBill(bill) {
        this.write("bills.json", [...this.bills(), bill]);
    }
    queue = Promise.resolve();
    /** One command at a time: two payments at once could both pass the limit for a day. SQLite holds the lock,
     *  so the system lets go of it when a command crashes. The database itself stays empty. */
    locked(work) {
        const mine = this.queue.then(() => this.exclusive(work));
        this.queue = mine.catch(() => { });
        return mine;
    }
    /** The same for one thing with a lock of its own. */
    async exclusive(work, name = "lock.db", patience = 120_000) {
        const file = this.path(name);
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        const db = new DatabaseSync(file, { timeout: 0 });
        try {
            for (const until = Date.now() + patience;; await new Promise((r) => setTimeout(r, 200))) {
                try {
                    db.exec("BEGIN EXCLUSIVE");
                    break;
                }
                catch (e) {
                    if (e.errcode !== 5)
                        throw e; // 5: somebody else has it
                    if (Date.now() > until)
                        throw new Refusal(`Another command is still running in ${this.home}. It holds ${file}. Wait for it, or stop it.`);
                }
            }
            return await work();
        }
        finally {
            db.close();
        }
    }
}
