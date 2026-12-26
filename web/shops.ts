// The directory describes public offers. The page never makes requests to a seller.
export interface Shop {
  sells: string; ask: string; url: string; price: string; requests?: number;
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
export function offer({ url, ask }: Shop) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password ||
        typeof ask !== "string" || /[\r\n]/.test(ask)) return null;
    return { url, ask };
  } catch { return null; }
}

export function command(sample: {url: string; ask: string}): string {
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  return "quietbill buy " + quote(sample.url) + " --data " + quote(sample.ask);
}
