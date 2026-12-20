// BTCPay Server 2.x, a payment server that you run yourself (or a host you trust). Written from its API description, "Greenfield":
// https://docs.btcpayserver.org/API/Greenfield/v1/
import { ask, checkAddress, hmac, need, sameSignature } from "./common.mjs";
import { compare, plain } from "../amounts.mjs";

const NETWORKS = { CHAIN: "", LN: "Lightning", LNURL: "Lightning" };   // "BTC-CHAIN", "BTC-LN"
function wayOf(id) {
  const i = id.indexOf("-"), coin = i < 0 ? id : id.slice(0, i), kind = i < 0 ? "CHAIN" : id.slice(i + 1);
  return { coin, network: NETWORKS[kind] || (coin === "BTC" ? "Bitcoin" : kind === "CHAIN" ? coin : kind) };
}

/** settings: { address, api_key, store_id, webhook_secret, confirmations } */
export function btcpay(settings) {
  need(settings, "address", "api_key", "store_id", "webhook_secret");
  const base = checkAddress(settings.address), auth = { Authorization: `token ${settings.api_key}` };
  const speed = { 1: "MediumSpeed", 2: "LowMediumSpeed", 6: "LowSpeed" }[settings.confirmations ?? 1];
  if (!speed) throw new Error("btcpay: confirmations must be 1, 2 or 6");
  const id = (s) => encodeURIComponent(s);

  async function facts(invoice_id) {
    const v = await ask("GET", `${base}/api/v1/invoices/${id(invoice_id)}`, auth);
    const ways = await ask("GET", `${base}/api/v1/invoices/${id(invoice_id)}/payment-methods`, auth);
    const used = ways.filter((w) => compare(plain(w.paymentMethodPaid) || "0", "0") > 0);
    const one = used.length === 1 ? used[0] : null;                     // paid with two coins: BTCPay adds them up itself
    const extra = v.additionalStatus;
    const phase = { New: "waiting", Processing: "confirming", Settled: "settled", Expired: "expired", Invalid: "failed" }[v.status];
    return {
      invoice_id: v.id, order_id: v.metadata?.orderId, price: plain(v.amount), currency: v.currency, phase,
      ...(one ? wayOf(one.paymentMethodId) : { coin: used.length ? "several" : "", network: "" }),
      amount: one ? plain(one.amount) : "", paid: one ? plain(one.paymentMethodPaid) : "",
      underpaid: extra === "PaidPartial" || ((phase === "waiting" || phase === "expired") && used.length > 0 && extra !== "PaidLate"),
      overpaid: extra === "PaidOver", late: extra === "PaidLate", marked: extra === "Marked",
      ways: list(ways),
    };
  }
  const list = (ways) => ways.filter((w) => w.destination && w.activated !== "false" && w.activated !== false).map((w) => ({
    way_id: w.paymentMethodId, ...wayOf(w.paymentMethodId), address: w.destination, link: w.paymentLink || "", amount: plain(w.amount), due: plain(w.due),
  }));

  return {
    name: "btcpay", pretend: false, ends_itself: true, facts,
    async create(order, page) {
      const v = await ask("POST", `${base}/api/v1/stores/${id(settings.store_id)}/invoices`, auth, {
        amount: order.price, currency: order.currency, metadata: { orderId: order.order_id, itemDesc: order.title },
        // a tolerance in the store's settings would let a smaller payment through: always 0 here
        checkout: { speedPolicy: speed, paymentTolerance: 0, expirationMinutes: order.minutes, redirectURL: page, lazyPaymentMethods: false },
      });
      const ways = await ask("GET", `${base}/api/v1/invoices/${id(v.id)}/payment-methods`, auth);
      return { invoice_id: v.id, pay_page: v.checkoutLink, ends: Number(v.expirationTime), ways: list(ways) };
    },
    /** The message is only a hint that something happened: facts() then asks BTCPay itself. */
    hook(headers, raw) {
      if (!sameSignature(headers["btcpay-sig"], "sha256=" + hmac("sha256", settings.webhook_secret, raw))) return null;
      const m = JSON.parse(raw);
      return { invoice_id: m.invoiceId, order_id: m.metadata?.orderId };
    },
  };
}
