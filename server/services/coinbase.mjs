// Coinbase Business, Checkouts API (USDC). It took the place of Coinbase Commerce and of the Payment Link API.
// https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/overview
import crypto from "node:crypto";
import { ask, checkAddress, hmac, need, sameSignature } from "./common.mjs";
import { plain } from "../amounts.mjs";

/** The key that Coinbase's portal gives: 64 bytes in base64 (Ed25519), or an older PEM text (ES256). */
function readKey(secret) {
  if (secret.includes("-----BEGIN")) return { alg: "ES256", key: crypto.createPrivateKey(secret.replaceAll("\\n", "\n")) };
  const b = Buffer.from(secret, "base64");
  if (b.length !== 64) throw new Error("coinbase: api_secret must be the 64 byte key in base64");
  return { alg: "EdDSA", key: crypto.createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), b.subarray(0, 32)]), format: "der", type: "pkcs8" }) };
}

/**
 * settings: { api_key, api_secret, webhook_secret, sandbox, address (tests only) }
 * sandbox: true uses Coinbase's test place. Its coins are worth nothing, so its orders count as pretend money: this computer only.
 */
export function coinbase(settings) {
  need(settings, "api_key", "api_secret", "webhook_secret");
  const list = settings.sandbox ? "/sandbox/api/v1/checkouts" : "/api/v1/checkouts";
  const base = checkAddress(settings.address || "https://business.coinbase.com"), { alg, key } = readKey(settings.api_secret);
  const b64 = (v) => Buffer.from(v).toString("base64url");
  // each request needs its own pass, good for this method and address only, for two minutes
  function pass(method, path) {
    const now = Math.floor(Date.now() / 1000);
    const text = b64(JSON.stringify({ alg, typ: "JWT", kid: settings.api_key, nonce: crypto.randomBytes(16).toString("hex") })) + "." +
      b64(JSON.stringify({ sub: settings.api_key, iss: "cdp", aud: ["cdp_service"], nbf: now, exp: now + 120, uri: `${method} ${new URL(base).host}${path}` }));
    const sig = alg === "EdDSA" ? crypto.sign(null, Buffer.from(text), key) : crypto.sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" });
    return { Authorization: `Bearer ${text}.${b64(sig)}` };
  }
  const call = (method, path, body, more = {}) => ask(method, base + path, { ...pass(method, path), ...more }, body);

  return {
    name: "coinbase", pretend: !!settings.sandbox, ends_itself: true,
    async facts(invoice_id) {
      const v = await call("GET", `${list}/${encodeURIComponent(invoice_id)}`);
      const phase = { ACTIVE: "waiting", PROCESSING: "confirming", COMPLETED: "settled", EXPIRED: "expired", DEACTIVATED: "failed", FAILED: "failed", REFUNDED: "refunded", PARTIALLY_REFUNDED: "refunded" }[v.status];
      const done = phase === "settled";
      return {
        // a price in dollars is kept in fiatAmount, and amount holds the USDC
        invoice_id: v.id, order_id: v.metadata?.orderId, price: plain(v.fiatAmount || v.amount), currency: v.fiatCurrency || v.currency, phase,
        coin: "USDC", network: v.network || "", amount: plain(v.amount), paid: done ? plain(v.settlement?.totalAmount || v.amount) : "", ways: [],
      };
    },
    async create(order, page) {
      const v = await call("POST", list, {
        amount: order.price, currency: order.currency, description: order.title.slice(0, 500), metadata: { orderId: order.order_id },
        expiresAt: new Date(Date.now() + order.minutes * 60000).toISOString(),
        ...(page.startsWith("https://") ? { successRedirectUrl: page, failRedirectUrl: page } : {}),
      }, { "X-Idempotency-Key": order.order_id });               // the same order asked twice makes one checkout
      // the documents don't say that coins sent straight to "address" are counted, so players get the page only
      return { invoice_id: v.id, pay_page: v.url, ends: Math.floor(Date.parse(v.expiresAt) / 1000), ways: [] };
    },
    hook(headers, raw) {
      const part = {};
      for (const p of String(headers["x-webhook-signature"] || headers["x-hook0-signature"] || "").split(",")) { const i = p.indexOf("="); if (i > 0) part[p.slice(0, i).trim()] = p.slice(i + 1); }
      if (!/^\d{1,12}$/.test(part.t || "") || !part.v1 || part.h === undefined) return null;
      if (Math.abs(Date.now() / 1000 - Number(part.t)) > 300) return null;                       // an old message sent again
      const values = part.h.split(" ").map((n) => headers[n.toLowerCase()] || "").join(".");
      if (!sameSignature(part.v1, hmac("sha256", settings.webhook_secret, `${part.t}.${part.h}.${values}.${raw}`))) return null;
      const m = JSON.parse(raw);
      return { invoice_id: m.id, order_id: m.metadata?.orderId };
    },
  };
}
