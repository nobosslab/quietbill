// The public address of "sell --tunnel": a quick tunnel of cloudflared, which needs no account and gets a new address with every start.
// The first outside sellers, December 25, 2026, read it out of cloudflared's log themselves, and one of them asked for this.
import { spawn } from "node:child_process";
import { Refusal } from "./bill.js";
/** cloudflared names its own server, api.trycloudflare.com, when it gets no address. */
const ADDRESS = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
/** Leads a public address to this port and stays until this process ends. When the tunnel breaks off it starts a new one, and `tell` hears each address. */
export async function tunnel(port, tell, { command = "cloudflared", wait = 60_000, pause = 5_000 } = {}) {
    let child, over = false;
    const start = () => new Promise((ready, fail) => {
        const { QUIETBILL_KEY: _, ...env } = process.env;
        const mine = (child = spawn(command, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "ignore", "pipe"], env }));
        let said = "", url = "";
        const late = setTimeout(() => mine.kill(), wait);
        mine.stderr.on("data", (d) => {
            if (url)
                return;
            url = ADDRESS.exec((said = (said + d).slice(-20_000)))?.[0] ?? "";
            if (url)
                ready((clearTimeout(late), url));
        });
        mine.on("error", (e) => fail(e.code !== "ENOENT" ? e : new Refusal("--tunnel needs the program cloudflared: https://github.com/cloudflare/cloudflared/releases. Or name your own address with --url.")));
        mine.on("close", () => {
            clearTimeout(late);
            // An outside seller met this one on a server that many share, December 26, 2026.
            if (!url && /\b429\b|too many requests/i.test(said))
                return fail(new Refusal(`Cloudflare gives your internet address no new tunnel at the moment (429, too many asked). Try again later, or lead another tunnel to port ${port} and name its address with --url.`));
            if (!url)
                return fail(new Refusal(`cloudflared gave no address. ${said.trim().split("\n").slice(-3).join("\n")}`));
            if (over)
                return;
            console.error("The tunnel broke off. A new one gets a new address.");
            void again();
        });
    });
    async function again() {
        for (let i = 1; !over; i = Math.min(i * 2, 60)) {
            await new Promise((go) => setTimeout(go, pause * i));
            try {
                return tell(await start());
            }
            catch (e) {
                console.error(e.message);
            }
        }
    }
    const close = () => {
        over = true;
        child?.kill();
    };
    process.once("exit", close);
    tell(await start());
    return close;
}
