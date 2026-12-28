// The directory describes public offers. The page never makes requests to a seller.
export interface Shop {
  sells: string; ask: string; url: string; price: string; requests?: number; payee?: string;
  open: boolean; issue: string; payment: string | null; seen?: string;
}
export function directory(data: { at: string; shops: Shop[] }, now = Date.now()) {
  const { at, shops } = data;
  const age = now - Date.parse(at);
  if (!Number.isFinite(age) || !Array.isArray(shops) || shops.length < 1) throw Error("No report");
  const issues = new Set<string>();
  for (const s of shops) {
    if (!/^https:\/\/github\.com\/nobosslab\/quietbill\/issues\/[1-9]\d*$/.test(s.issue) || issues.has(s.issue) ||
        typeof s.sells !== "string" || typeof s.price !== "string" || typeof s.open !== "boolean" ||
        (s.payment !== null && !/^0x[\da-f]{64}$/i.test(s.payment))) throw Error("Bad report");
    issues.add(s.issue);
  }
  return { at, shops, paid: shops.filter(s => s.payment).length,
    open: age >= -60000 && age < 3600000 ? shops.filter(s => s.open).length : null };
}
// Copying only ever builds a price request. Handle a report from before seller addresses were included.
type Sample = Pick<Shop, "url" | "ask" | "payee" | "requests">;
export function offer({ url, ask, payee, requests }: Sample): Sample | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || u.hash ||
        typeof ask !== "string" || typeof url !== "string" || url.length > 300 || ask.length > 500 ||
        /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(url + ask)) return null;
    if (payee !== undefined && (typeof payee !== "string" || !/^0x[0-9a-f]{40}$/i.test(payee))) return null;
    if (requests !== undefined && (!Number.isSafeInteger(requests) || requests < 2 || requests > 10000)) return null;
    return { url, ask, ...(payee ? {payee} : {}), ...(requests ? {requests} : {}) };
  } catch { return null; }
}

export function command(sample: Sample, viaNpx = false): string {
  const clean = offer(sample);
  if (!clean) throw Error("No usable sample");
  const shell = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const seller = clean.payee ? " --payee " + clean.payee : "";
  const run = viaNpx ? "npx github:nobosslab/quietbill" : "quietbill";
  return run + " quote " + shell(clean.url) + " --data " + shell(clean.ask) + seller + " --uses " + (clean.requests ?? 1);
}
