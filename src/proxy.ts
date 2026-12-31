// QUIETBILL_PROXY=http://127.0.0.1:9080 sends everything through that proxy: seller, relayer, screening service, chain node and circuit files.
// Then they see its internet address and not yours. For Tor this is its HTTPTunnelPort. Names are looked up by the proxy too.
// QUIETBILL_PROXY=nym takes Nym's mixnet instead, see mixnet.ts.
import { Refusal } from "./bill.ts";

export const throughNym = (env: NodeJS.ProcessEnv) => env.QUIETBILL_PROXY === "nym";
/** What Node needs to see when it starts, or undefined when nothing is asked for or all of it is there. Only addresses on this machine go directly. */
export function proxied(env: NodeJS.ProcessEnv): Record<string, string> | undefined {
  const proxy = env.QUIETBILL_PROXY;
  if (!proxy || throughNym(env)) return undefined;
  if (!/^https?:\/\/[^\s/]+\/?$/.test(proxy)) throw new Refusal('QUIETBILL_PROXY must be like "http://127.0.0.1:9080", or "nym" for the Nym mixnet. A SOCKS address does not work, Tor has HTTPTunnelPort for this.');
  const direct = "localhost,127.0.0.1", want = { NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy, NO_PROXY: direct, no_proxy: direct };
  return Object.entries(want).every(([k, v]) => env[k] === v) ? undefined : want;
}
/** Node reads these once, at its start. So the command starts anew in the same process, with them. */
export function throughProxy() {
  const want = proxied(process.env);
  if (!want) return;
  if (!process.execve) throw new Refusal(`QUIETBILL_PROXY does not work on this system. Set these yourself before you start: ${Object.entries(want).slice(0, 3).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  process.execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], { ...process.env, ...want } as NodeJS.ProcessEnv);
}
/** Inside somebody else's program we cannot do that. Better nothing at all than a request that shows the address. */
export function mustBeProxied() {
  if (throughNym(process.env)) throw new Refusal("QUIETBILL_PROXY=nym works for the command quietbill and its MCP server only, not inside a program of your own.");
  const want = proxied(process.env);
  if (want) throw new Refusal(`QUIETBILL_PROXY works for the command quietbill only. For a program of your own set these before Node starts: ${Object.entries(want).slice(0, 3).map(([k, v]) => `${k}=${v}`).join(" ")}`);
}
