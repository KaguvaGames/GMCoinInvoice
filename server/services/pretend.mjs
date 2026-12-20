// PRETEND MONEY. A made-up payment service on this computer, to build and test a shop with. No coins, no network, no addresses:
// every "address" says that it is none. It can't be used by accident in a finished game:
//  - it starts only with COININVOICE_PRETEND=yes, never with NODE_ENV=production, and never beside a real service's key;
//  - it and the shop listen on 127.0.0.1 only and refuse every other host name;
//  - orders are marked "pretend", kept in a file of their own, and GMCoinInvoice accepts such orders only from localhost and
//    only with allow_pretend on.
import http from "node:http";
import crypto from "node:crypto";
import { ask, hmac, sameSignature } from "./common.mjs";
import { compare, plain, subtract } from "../amounts.mjs";

const RATES = { FAKEBTC: ["Pretend chain", "0.00001037", 8], FAKEUSD: ["Pretend dollars", "1.000000000000000001", 18] };   // coins for 1 unit of any currency

/** price x rate, exact, rounded up at the last decimal place of the coin */
function convert(price, rate, places) {
  const n = (t) => { const [i, f = ""] = t.split("."); return [BigInt(i + f), f.length]; };
  const [a, ad] = n(price), [b, bd] = n(rate), extra = ad + bd - places, by = 10n ** BigInt(Math.max(0, extra)), up = 10n ** BigInt(Math.max(0, -extra));
  const v = ((a * b * up + by - 1n) / by).toString().padStart(places + 1, "0");
  return plain(v.slice(0, -places) + "." + v.slice(-places));
}

/** The service itself. shop: where its messages go. confirm: seconds until a payment is confirmed. */
export function pretendServer({ key, hook_secret, shop, confirm = 2, log = () => {} }) {
  const invoices = new Map(), prices = {}, now = () => Math.floor(Date.now() / 1000);
  let silent = false;                            // tests: a service whose messages get lost
  async function tell(v, change = (x) => x) {
    if (silent) return 0;
    const raw = JSON.stringify({ kind: "invoice", invoice_id: v.invoice_id, order_id: v.order_id, at: now() });
    try { return (await fetch(shop() + "/hook/pretend", { method: "POST", headers: { "Content-Type": "application/json", "X-Pretend-Signature": hmac("sha256", hook_secret, raw) }, body: change(raw) })).status; } catch (e) { log(e.message); return 0; }
  }
  function end(v) { if (v.phase === "waiting") { v.phase = "expired"; tell(v); } }
  /** what: pay, pay_half, pay_rest, pay_double, pay_late, expire, refund, fail, mark, wrong_price, repeat */
  function act(v, what, way_id) {
    const way = v.ways.find((w) => w.way_id === way_id) || v.ways[0];
    const pay = (amount) => {
      way.paid = amount; way.due = subtract(way.amount, way.paid); v.used = way.way_id;
      const c = compare(way.paid, way.amount); v.underpaid = c < 0; v.overpaid = c > 0;
      if (v.phase === "waiting" && c >= 0) { v.phase = "confirming"; setTimeout(() => { if (v.phase === "confirming") { v.phase = "settled"; tell(v); } }, confirm * 1000); }
    };
    if (what === "pay" || what === "pay_rest") pay(way.amount);
    else if (what === "pay_half") pay(convert(way.amount, "0.5", RATES[way.coin][2]));
    else if (what === "pay_double") pay(convert(way.amount, "2", RATES[way.coin][2]));
    else if (what === "pay_late") { v.phase = "expired"; pay(way.amount); v.late = true; }
    else if (what === "expire") { v.phase = "expired"; }
    else if (what === "refund") v.phase = "refunded";
    else if (what === "fail") v.phase = "failed";
    else if (what === "mark") { v.phase = "settled"; v.marked = true; }
    else if (what === "wrong_price") { v.price = "0.01"; v.phase = "settled"; v.used = way.way_id; way.paid = way.amount; }
    else if (what !== "repeat") return false;
    return true;
  }
  const page = (v) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>Pretend payment</title>
<style>body{font:18px system-ui;margin:0;background:#fff8e1;color:#222}header{background:#c62828;color:#fff;padding:18px;font-size:24px;font-weight:700;text-align:center}main{max-width:560px;margin:auto;padding:20px}button{font:inherit;display:block;width:100%;padding:14px;margin:10px 0;border:0;border-radius:10px;background:#37474f;color:#fff}</style>
<header>PRETEND MONEY - nothing here is real</header><main><p>${v.price} ${v.currency}, state: <b>${v.phase}</b></p>
${[["pay", "Pay the exact amount"], ["pay_half", "Pay only half"], ["pay_rest", "Pay the rest"], ["pay_double", "Pay double"], ["expire", "Let it run out"], ["pay_late", "Pay after the end"]].map(([w, t]) => `<form method=post action="/do/${v.invoice_id}/${w}"><button>${t}</button></form>`).join("")}</main>`;

  const server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (d) => { raw += d; if (raw.length > 65536) req.destroy(); });
    req.on("end", async () => {
      const send = (code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type, "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type" }); res.end(type === "application/json" ? JSON.stringify(body) : body); };
      try {
        if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || "")) return send(403, { error: "pretend_is_local_only" });
        if (req.method === "OPTIONS") return send(200, {});
        const p = req.url.split("/").slice(1), v = invoices.get(p[1]);
        if (p[0] === "pay" && v) return send(200, page(v), "text/html; charset=utf-8");
        if (p[0] === "do" && v && req.method === "POST") {
          if (!act(v, p[2], p[3])) return send(400, { error: "unknown" });
          const code = await tell(v);
          if ((req.headers["content-type"] || "").includes("form")) { res.writeHead(303, { Location: `/pay/${v.invoice_id}` }); return res.end(); }
          return send(200, { phase: v.phase, shop_answered: code });
        }
        if (p[0] === "price" && req.method === "POST") { prices[p[1]] = p[2]; return send(200, prices); }      // as if the owner changed a price
        if (p[0] === "silence" && req.method === "POST") { silent = p[1] === "on"; return send(200, {}); }
        if (req.headers.authorization !== "Bearer " + key) return send(401, { error: "key" });
        if (p[0] === "invoices" && req.method === "POST") {
          const b = JSON.parse(raw), invoice_id = crypto.randomBytes(9).toString("hex");
          const ways = Object.entries(RATES).map(([coin, [network, rate, places]]) => { const amount = convert(b.price, rate, places); return { way_id: coin, coin, network, address: `PRETEND-${coin}-NOT-A-REAL-ADDRESS-${invoice_id}`, link: "", amount, due: amount, paid: "0" }; });
          const w = { ...b, invoice_id, ways, phase: "waiting", ends: now() + b.seconds, used: "" };
          invoices.set(invoice_id, w); setTimeout(() => end(w), b.seconds * 1000).unref();
          return send(200, { ...w, page: `http://${req.headers.host}/pay/${invoice_id}` });
        }
        return v ? send(200, v) : send(404, { error: "no invoice" });
      } catch (e) { send(500, { error: e.message }); }
    });
  });
  return { server, invoices, prices, act, tell, silence: (on) => { silent = on; } };
}

/** The adapter, the same shape as the real ones. */
export function pretend({ address, key, hook_secret, seconds }) {
  const auth = { Authorization: "Bearer " + key };
  const ways = (v) => v.ways.map(({ paid, ...w }) => w);
  return {
    name: "pretend", pretend: true, ends_itself: true,
    async create(order) {
      const v = await ask("POST", `${address()}/invoices`, auth, { order_id: order.order_id, price: order.price, currency: order.currency, seconds: seconds || order.minutes * 60 });
      return { invoice_id: v.invoice_id, pay_page: v.page, ends: Number(v.ends), ways: ways(v) };
    },
    async facts(invoice_id) {
      const v = await ask("GET", `${address()}/invoices/${encodeURIComponent(invoice_id)}`, auth), w = v.ways.find((x) => x.way_id === v.used);
      return { invoice_id: v.invoice_id, order_id: v.order_id, price: v.price, currency: v.currency, phase: v.phase, coin: w?.coin || "", network: w?.network || "", amount: w?.amount || "", paid: w?.paid || "", underpaid: !!v.underpaid, overpaid: !!v.overpaid, late: !!v.late, marked: !!v.marked, ways: ways(v) };
    },
    hook(headers, raw) {
      if (!sameSignature(headers["x-pretend-signature"], hmac("sha256", hook_secret, raw))) return null;
      const m = JSON.parse(raw); return { invoice_id: m.invoice_id, order_id: m.order_id };
    },
  };
}
