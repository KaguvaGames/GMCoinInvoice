// What the service files share: signatures and requests.
import crypto from "node:crypto";
import { parseExact } from "../amounts.mjs";

export const hmac = (kind, secret, text) => crypto.createHmac(kind, secret).update(text).digest("hex");

/** Compares two signatures without giving away by its timing how much of them was right. */
export function sameSignature(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/** A request to a service. Every number comes back as text. Redirects are refused: they would carry the key elsewhere. */
export async function ask(method, url, headers, body) {
  const r = await fetch(url, {
    method, redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${new URL(url).host} answered ${r.status}`), { status: r.status });
  return parseExact(text);
}

/** The address of a service must be https, unless it is this computer (tests). */
export function checkAddress(address) {
  const u = new URL(address);
  if (u.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(u.hostname)) throw new Error(`${u.host}: the address must start with https://`);
  return address.replace(/\/+$/, "");
}
export const need = (o, ...names) => { for (const n of names) if (!o[n]) throw new Error(`setting missing: ${n}`); };
