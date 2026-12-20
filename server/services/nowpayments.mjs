// NOWPayments. https://documenter.getpostman.com/view/7907941/2s93JusNJt
// Read in docs/SERVICES.md first for which countries its terms leave out.
import { ask, checkAddress, hmac, need, sameSignature } from "./common.mjs";
import { plain } from "../amounts.mjs";

// the service signs its message with the names in alphabetical order, inside too (its own sample code, word for word in effect:
// a list becomes an object there, so both forms are tried)
const sorted = (v, lists) => !v || typeof v !== "object" ? v : lists && Array.isArray(v) ? v.map((x) => sorted(x, lists))
  : Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k], lists)]));

/** settings: { api_key, ipn_secret, public_url (this server, for the messages), address (tests and the sandbox) } */
export function nowpayments(settings) {
  need(settings, "api_key", "ipn_secret", "public_url");
  const base = checkAddress(settings.address || "https://api.nowpayments.io"), auth = { "x-api-key": settings.api_key };
  return {
    name: "nowpayments", pretend: new URL(base).hostname.includes("sandbox"), ends_itself: false,
    async create(order, page) {
      const v = await ask("POST", `${base}/v1/invoice`, auth, {
        price_amount: Number(order.price), price_currency: order.currency.toLowerCase(), order_id: order.order_id, order_description: order.title,
        ipn_callback_url: settings.public_url.replace(/\/+$/, "") + "/hook/nowpayments", success_url: page, cancel_url: page, is_fixed_rate: true, is_fee_paid_by_user: false,
      });
      // its invoice has no end; ours has, and what comes later goes to "review"
      return { invoice_id: String(v.id), pay_page: v.invoice_url, ends: Math.floor(Date.now() / 1000) + order.minutes * 60, ways: [] };
    },
    /** The payment's number is only known from a message, so without one there is nothing to ask. */
    async facts(invoice_id, hint, order) {
      const payment = hint?.payment_id || order?.payment_id;
      if (!payment) return null;
      const v = await ask("GET", `${base}/v1/payment/${encodeURIComponent(payment)}`, auth);
      const s = v.payment_status, paid = plain(v.actually_paid) || "0";
      const phase = { waiting: "waiting", confirming: "confirming", confirmed: "confirming", sending: "confirming", finished: "settled", partially_paid: "settled", failed: "failed", refunded: "refunded", expired: "expired" }[s];
      return {
        invoice_id: String(v.invoice_id ?? ""), order_id: v.order_id, price: plain(v.price_amount), currency: String(v.price_currency || "").toUpperCase(), phase,
        coin: String(v.pay_currency || "").toUpperCase(), network: v.network || "", amount: plain(v.pay_amount), paid, payment_id: String(v.payment_id),
        underpaid: s === "partially_paid",
        // a second transfer to the same address is a payment of its own with a "parent": never a reason to give something again
        repeated: !!(hint?.parent_payment_id || (v.parent_payment_id && v.parent_payment_id !== "null")), ways: [],
      };
    },
    hook(headers, raw) {
      const m = JSON.parse(raw), got = headers["x-nowpayments-sig"];
      const good = [false, true].some((lists) => sameSignature(got, hmac("sha512", settings.ipn_secret.trim(), JSON.stringify(sorted(m, lists)))));
      if (!good) return null;
      return { invoice_id: String(m.invoice_id ?? ""), order_id: m.order_id, payment_id: String(m.payment_id), parent_payment_id: m.parent_payment_id ? String(m.parent_payment_id) : "" };
    },
  };
}
