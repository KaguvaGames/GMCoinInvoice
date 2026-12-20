// The shop: prices, orders, who gets what. Node 20 or newer, no packages. One process, data in one JSON file: enough for a small
// game; docs/GUIDE.md says what to change for a bigger one.
import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
import { decide, isOpen, mayChange } from "./decide.mjs";
import { compare, isAmount } from "./amounts.mjs";
import { sameSignature } from "./services/common.mjs";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const now = () => Math.floor(Date.now() / 1000);

/**
 * items: { id: { title, details, price: "4.99", currency: "USD", gives: { coins: 500 } } } or a function that returns them
 * service: what services/*.mjs returns. player_secret: signs the players' passes.
 * rules: { coins: ["BTC@Bitcoin"], accept_late, accept_marked }; minutes: how long an invoice is open
 * onPaid(order) is called once for each paid order, onReview(order) when a person is needed.
 */
export function makeShop({ items, service, player_secret, file = "orders.json", origins = [], admin_key = "", rules = {}, minutes = 15, max_open = 5,
  guests = true, recheck = 10, onPaid = () => {}, onReview = () => {}, log = console.log }) {
  if (!player_secret || player_secret.length < 16) throw new Error("player_secret: at least 16 characters");
  if (admin_key && admin_key.length < 16) throw new Error("admin_key: at least 16 characters");
  const list = () => (typeof items === "function" ? items() : items);
  for (const [id, i] of Object.entries(list())) if (!ID.test(id) || !isAmount(i.price) || compare(i.price, "0") <= 0 || !/^[A-Z]{3,10}$/.test(i.currency)) throw new Error(`item ${id}: price must be text above 0, currency in capitals`);

  // ---- data
  let db = { pretend: service.pretend, orders: {}, players: {} };
  if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, "utf8"));       // a damaged file stops the server: never start without the orders
  if (db.pretend !== service.pretend) throw new Error(`${file} holds ${db.pretend ? "pretend" : "real"} orders: use another file`);
  const save = () => {
    const f = fs.openSync(file + ".new", "w");
    fs.writeSync(f, JSON.stringify(db)); fs.fsyncSync(f); fs.closeSync(f); fs.renameSync(file + ".new", file);
  };
  // the server stopped in the middle of making these: nobody has seen their invoice
  for (const o of Object.values(db.orders)) if (o.state === "creating") { o.state = "failed"; o.reason = "service"; }
  const checked = new Map();                     // order_id -> when the service was last asked
  const making = new Map();                      // player + request_id -> the order being made

  // ---- players: "<id>.<signature>", made by this server. A game with its own log-in makes the pass there with signPlayer().
  const signPlayer = (id) => `${id}.${crypto.createHmac("sha256", player_secret).update("player:" + id).digest("base64url")}`;
  function playerOf(req) {
    const t = /^Bearer ([A-Za-z0-9_-]{1,64})\.[A-Za-z0-9_-]{43}$/.exec(String(req.headers.authorization || ""));
    return t && sameSignature(req.headers.authorization.slice(7), signPlayer(t[1])) ? t[1] : "";
  }

  // ---- orders
  /** What the game may see. Every amount is text. */
  function view(o) {
    const open = isOpen(o.state);
    return {
      order_id: o.order_id, item_id: o.item_id, title: o.title, price: o.price, currency: o.currency, state: o.state, reason: o.reason || "",
      pay_page: open ? o.pay_page || "" : "", ways: open ? o.ways || [] : [], seconds_left: open ? Math.max(0, (o.ends || 0) - now()) : 0,
      created_at: o.created, finished: !!o.finished, pretend: service.pretend,
    };
  }

  /** Puts what the service says into an order. Runs without a pause, so two messages at the same time can't both give the item. */
  function apply(o, facts) {
    if (!facts) return;
    if (facts.repeated) { if (o.notes?.some((n) => n.payment_id === facts.payment_id && n.paid === facts.paid)) return; (o.notes ||= []).push({ at: now(), note: "another payment to the same address", payment_id: facts.payment_id, paid: facts.paid, coin: facts.coin }); save(); onReview(o); return; }
    if (facts.payment_id) o.payment_id = facts.payment_id;
    // a service whose invoices never end: money that first shows up after our own end is late
    if (!service.ends_itself && (facts.phase === "settled" || facts.phase === "confirming") && (o.late || (["waiting", "expired"].includes(o.state) && now() > o.ends + 60))) { o.late = true; facts.late = true; }
    const d = decide(o, facts, rules);
    if (d.ignore) return log(`order ${o.order_id}: message left out, ${d.ignore}`);
    if (facts.ways?.length) o.ways = facts.ways;
    if (facts.paid) { o.paid = facts.paid; o.paid_coin = facts.coin; o.paid_network = facts.network; }
    if (!mayChange(o.state, d.state)) return log(`order ${o.order_id}: stays ${o.state}, the service says ${d.state}`);
    move(o, d.state, d.reason);
  }
  function move(o, state, reason = "") {
    if (o.state === state && (o.reason || "") === reason) return save();
    const was = o.state;
    o.state = state; o.reason = reason; (o.history ||= []).push({ at: now(), state, reason });
    if (state === "paid" && !o.given) {
      o.given = now();                           // the mark and the goods are saved together, in one file
      const p = (db.players[o.player] ||= {});
      for (const [k, n] of Object.entries(o.gives || {})) p[k] = (p[k] || 0) + n;
      save();
      try { onPaid(o); } catch (e) { log("onPaid: " + e.message); }
    } else save();
    log(`order ${o.order_id}: ${was} -> ${state}${reason ? " (" + reason + ")" : ""}`);
    if (state === "review") try { onReview(o); } catch (e) { log("onReview: " + e.message); }
  }
  /** Asks the service, at most every `recheck` seconds for one order: a lost message doesn't lose a purchase. */
  async function refresh(o, hint) {
    if (!o.invoice_id) return;
    if (!hint && now() - (checked.get(o.order_id) || 0) < recheck) return;
    checked.set(o.order_id, now());
    apply(o, await service.facts(o.invoice_id, hint, o));
  }
  function endByClock(o) { if (!service.ends_itself && o.state === "waiting" && now() > o.ends + 60) move(o, "expired"); }

  async function create(player, b) {
    const all = list(), item = Object.hasOwn(all, b.item_id) ? all[b.item_id] : null;
    if (!item) return [404, { error: "no_item" }];
    const key = player + "/" + b.request_id;
    const before = Object.values(db.orders).find((o) => o.player === player && o.request_id === b.request_id);
    if (before) return before.item_id === b.item_id ? [200, { order: view(before) }] : [409, { error: "bad_request" }];     // asked again because the answer got lost
    if (making.has(key)) return making.get(key);
    // the player must have seen this price
    if (b.currency !== item.currency || !isAmount(b.price) || compare(b.price, item.price) !== 0) return [409, { error: "price_changed", item: itemView(b.item_id, item) }];
    const open = Object.values(db.orders).filter((o) => o.player === player && isOpen(o.state) && now() <= (o.ends || now()));
    if (open.length >= max_open) return [429, { error: "too_many_orders" }];
    const o = { order_id: crypto.randomUUID(), request_id: b.request_id, player, item_id: b.item_id, title: item.title, gives: item.gives || {}, price: item.price, currency: item.currency, minutes, state: "creating", created: now(), ends: now() + minutes * 60 };
    const job = (async () => {
      db.orders[o.order_id] = o; save();
      try {
        const v = await service.create(o, page());
        if (!v.invoice_id || !/^https?:\/\//.test(v.pay_page || "")) throw new Error("the service's answer has no invoice or page");
        Object.assign(o, { invoice_id: String(v.invoice_id), pay_page: v.pay_page, ways: v.ways || [], ends: v.ends || o.ends });
        move(o, "waiting");
        return [200, { order: view(o) }];
      } catch (e) {
        log(`order ${o.order_id}: no invoice, ${e.message}`);
        move(o, "failed", "service");
        return [502, { error: "service_down" }];
      }
    })();
    making.set(key, job);
    try { return await job; } finally { making.delete(key); }
  }
  let public_url = "";
  const page = () => (public_url || "http://localhost") + "/shop/thanks";
  const itemView = (id, i) => ({ item_id: id, title: i.title, details: i.details || "", price: i.price, currency: i.currency });

  // ---- requests
  const read = (req) => new Promise((ok, no) => {
    const c = []; let n = 0;
    req.on("data", (d) => { n += d.length; if (n > 65536) { no(Object.assign(new Error("too long"), { code: 413 })); req.destroy(); } else c.push(d); });
    req.on("end", () => ok(Buffer.concat(c).toString("utf8"))); req.on("error", no);
  });
  function object(text) {
    let v; try { v = JSON.parse(text); } catch { v = null; }
    if (!v || typeof v !== "object" || Array.isArray(v)) throw Object.assign(new Error("not a JSON object"), { code: 400 });
    return v;
  }
  async function route(req, path) {
    if (path.startsWith("/hook/") && req.method === "POST") {
      if (path !== "/hook/" + service.name) return [404, { error: "not_found" }];
      const raw = await read(req);
      let hint = null; try { hint = service.hook(req.headers, raw); } catch { }
      if (!hint) return [401, { error: "bad_signature" }];
      const o = typeof hint.order_id === "string" && Object.hasOwn(db.orders, hint.order_id) ? db.orders[hint.order_id] : null;
      if (!o || o.invoice_id !== hint.invoice_id) { log("message about an unknown invoice"); return [200, {}]; }
      await refresh(o, hint);                    // an error here answers 500, and the service sends the message again
      return [200, {}];
    }
    if (path === "/shop/thanks") return [200, "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>Thank you</title><body style='font:20px sans-serif;text-align:center;padding:15vh 1em'>You can go back to the game now. It shows the purchase when the payment is confirmed."];
    if (path === "/shop/items" && req.method === "GET") return [200, { protocol: 1, pretend: service.pretend, items: Object.entries(list()).map(([id, i]) => itemView(id, i)) }];
    if (path === "/shop/player" && req.method === "POST") return guests ? [200, { pass: signPlayer(crypto.randomUUID()) }] : [403, { error: "no_guests" }];
    if (path.startsWith("/admin/")) return admin(req, path);
    if (!path.startsWith("/shop/")) return [404, { error: "not_found" }];

    const player = playerOf(req);
    if (!player) return [401, { error: "no_player" }];
    if (path === "/shop/owned" && req.method === "GET") return [200, { owned: Object.entries(db.players[player] || {}).map(([k, n]) => ({ what: k, amount: n })) }];
    if (path === "/shop/orders" && req.method === "GET") {
      const mine = Object.values(db.orders).filter((o) => o.player === player && !o.finished && (isOpen(o.state) || ["paid", "review"].includes(o.state)));
      for (const o of mine) { if (isOpen(o.state)) await refresh(o).catch((e) => log(e.message)); endByClock(o); }
      return [200, { orders: mine.slice(-20).map(view) }];
    }
    if (path === "/shop/orders" && req.method === "POST") {
      const b = object(await read(req));
      if (typeof b.item_id !== "string" || !ID.test(b.request_id || "")) return [400, { error: "bad_request" }];
      return create(player, b);
    }
    const m = /^\/shop\/orders\/([0-9a-f-]{36})(\/finish)?$/.exec(path), o = m && Object.hasOwn(db.orders, m[1]) ? db.orders[m[1]] : null;
    if (!o || o.player !== player) return [404, { error: "no_order" }];      // the same answer for another player's order
    if (m[2] && req.method === "POST") {
      if (o.state !== "paid") return [409, { error: "not_paid" }];
      const first = !o.finished; if (first) { o.finished = now(); save(); }
      return [200, { first, order: view(o) }];
    }
    if (!m[2] && req.method === "GET") {
      if (isOpen(o.state) || o.state === "expired") await refresh(o).catch((e) => log(`order ${o.order_id}: ${e.message}`));
      endByClock(o);
      return [200, { order: view(o) }];
    }
    return [404, { error: "not_found" }];
  }
  /** For the shop's owner: what waits for a person. */
  async function admin(req, path) {
    if (!admin_key || !sameSignature(req.headers.authorization, "Bearer " + admin_key)) return [404, { error: "not_found" }];
    if (path === "/admin/review" && req.method === "GET") return [200, { orders: Object.values(db.orders).filter((o) => (o.state === "review" && !o.closed) || (o.notes?.length && !o.closed)) }];
    const m = /^\/admin\/orders\/([0-9a-f-]{36})\/(give|close)$/.exec(path), o = m && Object.hasOwn(db.orders, m[1]) ? db.orders[m[1]] : null;
    if (!o || req.method !== "POST") return [404, { error: "not_found" }];
    if (m[2] === "give") { if (o.state !== "review") return [409, { error: "not_in_review" }]; move(o, "paid", "by_hand"); }
    o.closed = now(); save();                    // "close": paid back in the service's own pages, or nothing to do
    return [200, { order: o }];
  }

  const server = http.createServer(async (req, res) => {
    const from = req.headers.origin, allowed = from && origins.includes(from);
    const head = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", Vary: "Origin", ...(allowed ? { "Access-Control-Allow-Origin": from, "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Max-Age": "600" } : {}) };
    let code = 500, body = { error: "failed" };
    try {
      if (service.pretend && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || "")) [code, body] = [403, { error: "pretend_is_local_only" }];
      else if (req.method === "OPTIONS") { res.writeHead(204, head); return res.end(); }
      else [code, body] = await route(req, new URL(req.url, "http://x").pathname);
    } catch (e) { if (e.code === 400 || e.code === 413) [code, body] = [e.code, { error: "bad_request" }]; else log("request failed: " + e.message); }
    if (res.destroyed) return;
    const html = typeof body === "string";
    res.writeHead(code, { ...head, "Content-Type": html ? "text/html; charset=utf-8" : "application/json" });
    res.end(html ? body : JSON.stringify(body));
  });
  server.headersTimeout = 15000; server.requestTimeout = 20000;
  return { server, signPlayer, orders: () => db.orders, owned: (id) => db.players[id] || {}, setAddress: (u) => { public_url = u.replace(/\/+$/, ""); } };
}
