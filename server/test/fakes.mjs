// Stand-ins for the real services, on this computer, made from their public API descriptions (docs/SERVICES.md). They check the
// request the way the service would, answer in its form and sign its messages. They are not the services: see README.md.
import http from "node:http";
import crypto from "node:crypto";

const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${s.address().port}`)));
function web(handle) {
  return http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => raw += d);
    req.on("end", async () => {
      let code = 500, body = {};
      try { [code, body] = await handle(req, raw ? JSON.parse(raw) : {}, raw); } catch (e) { body = { error: e.message }; }
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
}
const mac = (k, s, t) => crypto.createHmac(k, s).update(t).digest("hex");
const post = async (url, raw, headers) => (await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: raw })).status;

export async function fakeBtcpay(shop) {
  const KEY = "btcpay-test-key", SECRET = "btcpay-hook", inv = {}, asked = [];
  let down = false;
  const s = web((req, b) => {
    asked.push([req.method, req.url, b]);
    if (down) return [503, {}];
    if (req.headers.authorization !== `token ${KEY}`) return [401, {}];
    if (req.method === "POST" && req.url === "/api/v1/stores/store1/invoices") {
      const id = crypto.randomBytes(11).toString("hex"), btc = "0.00010370";
      inv[id] = {
        id, storeId: "store1", amount: b.amount, currency: b.currency, metadata: b.metadata, checkoutLink: `https://pay.example/i/${id}`, status: "New",
        additionalStatus: "None", expirationTime: Math.floor(Date.now() / 1000) + b.checkout.expirationMinutes * 60,
        ways: [
          { paymentMethodId: "BTC-CHAIN", currency: "BTC", destination: "bcrt1-test-" + id, paymentLink: `bitcoin:bcrt1-test-${id}?amount=${btc}`, rate: "96432.10", amount: btc, due: btc, paymentMethodPaid: "0", totalPaid: "0", activated: true, payments: [] },
          { paymentMethodId: "BTC-LN", currency: "BTC", destination: "lnbcrt-test-" + id, paymentLink: "lightning:lnbcrt-test-" + id, amount: btc, due: btc, paymentMethodPaid: "0", totalPaid: "0", activated: true, payments: [] }],
      };
      const { ways, ...v } = inv[id];
      return [200, v];
    }
    const m = /^\/api\/v1\/invoices\/(\w+)(\/payment-methods)?$/.exec(req.url);
    if (m && inv[m[1]]) { const { ways, ...v } = inv[m[1]]; return [200, m[2] ? ways : v]; }
    return [404, {}];
  });
  const address = await listen(s);
  const message = (v, type) => JSON.stringify({ deliveryId: crypto.randomUUID(), webhookId: "w1", originalDeliveryId: "x", isRedelivery: false, type, timestamp: 1, storeId: "store1", invoiceId: v.id, metadata: v.metadata });
  return {
    server: s, address, inv, asked, settings: { address, api_key: KEY, store_id: "store1", webhook_secret: SECRET }, setDown: (d) => { down = d; },
    set(v, status, extra = "None", paid) { Object.assign(v, { status, additionalStatus: extra }); if (paid !== undefined) v.ways[0].paymentMethodPaid = paid; },
    send: (v, type, { secret = SECRET, change = (x) => x } = {}) => { const raw = message(v, type); return post(shop() + "/hook/btcpay", change(raw), { "BTCPay-Sig": "sha256=" + mac("sha256", secret, raw) }); },
  };
}

export async function fakeCoinbase(shop, kind = "ed25519") {
  const ed = kind === "ed25519";
  const { publicKey, privateKey } = ed ? crypto.generateKeyPairSync("ed25519") : crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const secret = ed ? Buffer.concat([privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32), publicKey.export({ format: "der", type: "spki" }).subarray(-32)]).toString("base64") : privateKey.export({ format: "pem", type: "sec1" });
  const SECRET = "coinbase-hook", all = {}, seen = {}, asked = [];
  const s = web((req, b) => {
    asked.push([req.method, req.url, b]);
    const [h, c, sig] = String(req.headers.authorization || "").replace("Bearer ", "").split(".");
    const head = JSON.parse(Buffer.from(h, "base64url")), claims = JSON.parse(Buffer.from(c, "base64url")), t = Date.now() / 1000, signed = Buffer.from(`${h}.${c}`), got = Buffer.from(sig, "base64url");
    const ok = ed ? head.alg === "EdDSA" && crypto.verify(null, signed, publicKey, got) : head.alg === "ES256" && crypto.verify("sha256", signed, { key: publicKey, dsaEncoding: "ieee-p1363" }, got);
    if (!ok || claims.uri !== `${req.method} ${req.headers.host}${req.url}` || claims.iss !== "cdp" || claims.exp - claims.nbf > 120 || claims.exp < t || claims.nbf > t + 5) return [401, { errorType: "unauthorized" }];
    if (req.method === "POST" && /^(\/sandbox)?\/api\/v1\/checkouts$/.test(req.url)) {
      if (!/^\d+(\.\d{1,2})?$/.test(b.amount) || (b.successRedirectUrl && !b.successRedirectUrl.startsWith("https://"))) return [400, { errorType: "invalid_request" }];
      const k = req.headers["x-idempotency-key"];
      if (seen[k]) return [201, seen[k]];
      const id = crypto.randomBytes(12).toString("hex"), fiat = b.currency !== "USDC";
      seen[k] = all[id] = { id, url: "https://payments.coinbase.com/payment-links/pl_" + id, amount: fiat ? "10.01" : b.amount, currency: "USDC", network: "base", address: "0xtest", metadata: b.metadata, expiresAt: b.expiresAt, status: "ACTIVE", ...(fiat ? { fiatAmount: b.amount, fiatCurrency: b.currency } : {}) };
      return [201, seen[k]];
    }
    const m = /^(?:\/sandbox)?\/api\/v1\/checkouts\/(\w+)$/.exec(req.url);
    return m && all[m[1]] ? [200, all[m[1]]] : [404, { errorType: "not_found" }];
  });
  const address = await listen(s);
  return {
    server: s, address, all, asked, settings: { address, api_key: "key-id-1", api_secret: secret, webhook_secret: SECRET },
    send(v, type, { secret: k = SECRET, at = Math.floor(Date.now() / 1000), change = (x) => x } = {}) {
      const raw = JSON.stringify({ ...v, eventType: type }), h = "content-type x-event-id", id = crypto.randomUUID();
      return post(shop() + "/hook/coinbase", change(raw), { "X-Event-Id": id, "X-Webhook-Signature": `t=${at},h=${h},v1=${mac("sha256", k, `${at}.${h}.application/json.${id}.${raw}`)}` });
    },
  };
}

// what the sample code in NOWPayments' documents does: names in order, at every depth
function sortObject(v) {
  const out = {};
  for (const k of Object.keys(v).sort()) out[k] = v[k] && typeof v[k] === "object" ? sortObject(v[k]) : v[k];
  return out;
}
export async function fakeNowpayments(shop) {
  const KEY = "now-key", SECRET = "now-ipn", inv = {}, pay = {}, asked = [];
  let n = 5000000000;
  const s = web((req, b) => {
    asked.push([req.method, req.url, b]);
    if (req.headers["x-api-key"] !== KEY) return [403, {}];
    if (req.method === "POST" && req.url === "/v1/invoice") {
      const id = String(++n);
      inv[id] = { id, order_id: b.order_id, price_amount: String(b.price_amount), price_currency: b.price_currency.toUpperCase(), invoice_url: "https://nowpayments.io/payment/?iid=" + id };
      return [200, inv[id]];
    }
    const m = /^\/v1\/payment\/(\d+)$/.exec(req.url);
    return m && pay[m[1]] ? [200, pay[m[1]]] : [404, {}];
  });
  const address = await listen(s);
  return {
    server: s, address, inv, pay, asked, settings: { address, api_key: KEY, ipn_secret: SECRET, public_url: "https://shop.example" },
    /** the player chose a coin on the page: a payment appears */
    payment(v, more = {}) {
      const id = ++n;
      pay[id] = { payment_id: id, parent_payment_id: null, invoice_id: Number(v.id), payment_status: "waiting", pay_address: "ttest", price_amount: Number(v.price_amount), price_currency: "usd", pay_amount: 1e-7, actually_paid: 0, pay_currency: "btc", network: "btc", order_id: v.order_id, purchase_id: ++n, fee: { withdrawalFee: 0, currency: "btc", depositFee: 0.000000012 }, payment_extra_ids: null, ...more };
      return pay[id];
    },
    send(p, { secret = SECRET, change = (x) => x } = {}) { return post(shop() + "/hook/nowpayments", change(JSON.stringify(p)), { "x-nowpayments-sig": mac("sha512", secret, JSON.stringify(sortObject(p))) }); },
  };
}
