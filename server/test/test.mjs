// All tests of the server, on this computer only, with made-up keys and stand-ins for the services:   node test/test.mjs
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compare, isAmount, parseExact, plain, subtract, trim } from "../amounts.mjs";
import { decide, mayChange } from "../decide.mjs";
import { makeShop } from "../shop.mjs";
import { btcpay } from "../services/btcpay.mjs";
import { coinbase } from "../services/coinbase.mjs";
import { nowpayments } from "../services/nowpayments.mjs";
import { startPretend } from "../pretend.mjs";
import { fakeBtcpay, fakeCoinbase, fakeNowpayments } from "./fakes.mjs";

let passed = 0, failed = 0, part = "", files = 0;
const check = (ok, what) => { if (ok) passed++; else { failed++; console.log(`FAIL ${part}: ${what}`); } return !!ok; };
const is = (a, b, what) => check(a === b, `${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);
const throws = (f, what) => { let t = false; try { f(); } catch { t = true; } check(t, what); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coininvoice-")), file = () => path.join(dir, `orders${++files}.json`);
const until = async (f, what, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await f()) return true; await new Promise((r) => setTimeout(r, 25)); } return check(false, what + ": never happened"); };
const SECRET = "player-secret-for-tests", ADMIN = "admin-key-for-tests", open = [], name = (v) => JSON.stringify(v).replace(/\W/g, "").slice(0, 60);

// ---- amounts
part = "amounts";
is(compare("0.1", "0.10"), 0, "same"); is(compare("0.000000000000000001", "0"), 1, "18 places"); is(compare("9007199254740993", "9007199254740992"), 1, "above 2^53"); is(compare("2", "10"), -1, "as numbers, not letters");
is(subtract("1", "0.000000000000000001"), "0.999999999999999999", "subtract"); is(subtract("0.3", "0.1"), "0.2", "0.3 - 0.1"); is(subtract("1", "2"), "0", "never below 0"); is(subtract("10", "3"), "7", "whole");
is(trim("0010.500"), "10.5", "trim"); is(trim("0.000"), "0", "trim zero"); is(trim("100"), "100", "whole zeros stay");
for (const [a, b] of [["1e-7", "0.0000001"], ["1.5E+3", "1500"], ["12.345e1", "123.45"], [-2, "0"], ["-0.001", "0"], ["x", ""], [null, ""], ["12.5e-1", "1.25"]]) is(plain(a), b, "plain " + a);
for (const t of ["", " 1", "1 ", "+1", "-1", "1.", ".5", "1e3", "1,5", "0x1", "NaN", "1\n", 1, null, undefined, "\u0661"]) check(!isAmount(t), "not an amount: " + JSON.stringify(t));
throws(() => compare("1", "x"), "compare with nonsense");
const ex = parseExact('{"a":0.10000000000000000001,"b":"1\\"2.5","c":[1e-7,-3],"d":{"e5":12345678901234567890},"f":null,"g":true}');
is(ex.a, "0.10000000000000000001", "exact number"); is(ex.b, '1"2.5', "text stays"); is(ex.c[0], "1e-7", "in a list"); is(ex.d.e5, "12345678901234567890", "long"); is(ex.f, null, "null stays"); is(ex.g, true, "true stays");
throws(() => parseExact("{"), "broken JSON");

// ---- the rules: facts over the normal ones, rules, expected state and reason
part = "decide";
const order = { order_id: "o", invoice_id: "i", price: "9.99", currency: "USD" }, normal = { order_id: "o", invoice_id: "i", price: "9.990", currency: "USD", coin: "BTC", network: "Bitcoin", amount: "0.5", paid: "0.5" };
for (const [facts, rules, state, reason] of [
  [{ phase: "settled" }, {}, "paid", ""], [{ phase: "settled", overpaid: true, paid: "1" }, {}, "paid", "overpaid"],
  [{ phase: "settled", paid: "0.49999999999999999999" }, {}, "review", "underpaid"], [{ phase: "settled", underpaid: true }, {}, "review", "underpaid"],
  [{ phase: "settled", price: "9.98" }, {}, "review", "price"], [{ phase: "settled", currency: "EUR" }, {}, "review", "price"], [{ phase: "settled", price: "" }, {}, "review", "price"], [{ phase: "confirming", price: "1" }, {}, "review", "price"],
  [{ phase: "settled" }, { coins: ["BTC@Bitcoin"] }, "paid", ""], [{ phase: "settled" }, { coins: ["BTC@Lightning"] }, "review", "coin"], [{ phase: "settled", coin: "LTC" }, { coins: ["BTC@Bitcoin"] }, "review", "coin"],
  [{ phase: "settled", late: true }, {}, "review", "late"], [{ phase: "settled", late: true }, { accept_late: true }, "paid", ""], [{ phase: "settled", marked: true }, {}, "review", "marked"], [{ phase: "settled", marked: true }, { accept_marked: true }, "paid", ""],
  [{ phase: "waiting", paid: "0" }, {}, "waiting", ""], [{ phase: "waiting", paid: "0.1" }, {}, "underpaid", ""], [{ phase: "confirming" }, {}, "confirming", ""],
  [{ phase: "expired", paid: "0" }, {}, "expired", ""], [{ phase: "expired", paid: "0.1" }, {}, "review", "underpaid"], [{ phase: "expired", late: true }, {}, "review", "late"],
  [{ phase: "failed", paid: "" }, {}, "failed", ""], [{ phase: "failed" }, {}, "review", "failed"], [{ phase: "refunded" }, {}, "refunded", ""],
]) { const d = decide(order, { ...normal, ...facts }, rules); check(d.state === state && d.reason === reason, `${JSON.stringify(facts)} ${JSON.stringify(rules)} -> ${JSON.stringify(d)}, not ${state} ${reason}`); }
for (const f of [null, { ...normal, invoice_id: "x", phase: "settled" }, { ...normal, order_id: "x", phase: "settled" }, { ...normal, phase: "new idea" }, { ...normal }]) check(decide(order, f).ignore, "left out");
for (const s of ["waiting", "underpaid", "confirming", "expired", "failed", "review"]) check(!mayChange("paid", s), "paid never becomes " + s);
for (const s of ["paid", "waiting", "review"]) check(!mayChange("refunded", s), "refunded is the end");

// ---- a player that talks to the shop
async function shopWith(service, more = {}) {
  const logs = [], given = [], reviews = [], f = more.file || file();
  const items = { gems: { title: "Gems", price: "9.99", currency: "USD", gives: { gems: 100 } }, usdc: { title: "In USDC", price: "5", currency: "USDC", gives: { gems: 5 } } };
  const shop = makeShop({ items: () => items, service, player_secret: SECRET, file: f, recheck: 0, log: (t) => logs.push(t), onPaid: (o) => given.push(o.order_id), onReview: (o) => reviews.push(o.reason), admin_key: ADMIN, origins: ["https://game.example"], ...more });
  await new Promise((ok) => shop.server.listen(0, "127.0.0.1", ok));
  shop.setAddress("https://shop.example");
  const base = `http://127.0.0.1:${shop.server.address().port}`;
  open.push(shop.server);
  const call = async (method, p, body, pass, headers = {}) => {
    const r = await fetch(base + p, { method, headers: { ...(pass ? { Authorization: "Bearer " + pass } : {}), ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    const text = await r.text();
    let j = {};
    try { j = JSON.parse(text); } catch { }
    return { code: r.status, head: r.headers, text, ...j };
  };
  let n = 0;
  return {
    shop, base, call, logs, given, reviews, items, file: f, pass: (id = "ana") => shop.signPlayer(id),
    buy: (b = {}, pass = shop.signPlayer("ana")) => call("POST", "/shop/orders", { item_id: "gems", price: "9.99", currency: "USD", request_id: "r" + ++n, ...b }, pass),
    look: (o, pass = shop.signPlayer("ana")) => call("GET", "/shop/orders/" + o.order_id, undefined, pass),
  };
}

// ---- BTCPay
part = "btcpay";
{
  let s;
  const b = await fakeBtcpay(() => s.base), last = () => Object.values(b.inv).at(-1);
  open.push(b.server);
  s = await shopWith(btcpay(b.settings));
  const made = await s.buy();
  is(made.code, 200, "order");
  const o = made.order, v = last();
  is(o.state, "waiting", "state"); is(o.price, "9.99", "price is text"); is(o.ways.length, 2, "two ways"); is(o.ways[0].amount, "0.0001037", "coin amount, exact"); is(o.ways[0].network, "Bitcoin", "network"); is(o.ways[1].network, "Lightning", "lightning");
  check(o.ways[0].link.startsWith("bitcoin:"), "wallet link"); check(o.seconds_left > 880 && o.seconds_left <= 900, "time left"); is(o.pretend, false, "not pretend");
  const sent = b.asked[0][2];
  is(sent.amount, "9.99", "amount sent as text"); is(sent.checkout.paymentTolerance, 0, "no tolerance"); is(sent.checkout.speedPolicy, "MediumSpeed", "one confirmation"); is(sent.metadata.orderId, o.order_id, "order id sent");
  check(!made.text.includes("test-key") && !made.text.includes("request_id") && !made.text.includes('"player"'), "the game sees no keys and no inside fields");
  b.set(v, "Settled", "None", "0.00010370");
  is(await b.send(v, "InvoiceSettled", { secret: "wrong" }), 401, "wrong signature"); is(await b.send(v, "InvoiceSettled", { change: (r) => r.replace("InvoiceSettled", "InvoiceSettled ") }), 401, "changed after signing");
  is((await s.call("POST", "/hook/btcpay", { invoiceId: v.id })).code, 401, "no signature"); is((await s.call("POST", "/hook/coinbase", {})).code, 404, "another service's door"); is(s.given.length, 0, "nothing given so far");
  b.set(v, "New", "None", "0"); await b.send(v, "InvoiceSettled"); is((await s.look(o)).order.state, "waiting", "a signed message alone pays nothing: the service is asked");
  b.set(v, "Processing", "None", "0.00010370"); await b.send(v, "InvoiceProcessing"); is((await s.look(o)).order.state, "confirming", "confirming"); is(s.given.length, 0, "not given before it is confirmed");
  b.set(v, "Settled");
  check((await Promise.all(Array.from({ length: 12 }, () => b.send(v, "InvoiceSettled")))).every((c) => c === 200), "12 messages at once");
  await b.send(v, "InvoiceSettled");
  is(s.given.length, 1, "given once"); is(s.shop.owned("ana").gems, 100, "gems once");
  const done = (await s.look(o)).order;
  is(done.state, "paid", "paid"); is(done.pay_page, "", "no page when it is over"); is(done.ways.length, 0, "no address when it is over");
  b.set(v, "Expired", "None"); await b.send(v, "InvoiceExpired"); is((await s.look(o)).order.state, "paid", "paid stays paid");

  is((await s.call("GET", "/shop/orders", undefined, s.pass())).orders.length, 1, "listed until finished");
  const f1 = await s.call("POST", `/shop/orders/${o.order_id}/finish`, {}, s.pass()), f2 = await s.call("POST", `/shop/orders/${o.order_id}/finish`, {}, s.pass());
  is(f1.first, true, "finish, first time"); is(f2.first, false, "finish, second time"); is((await s.call("GET", "/shop/orders", undefined, s.pass())).orders.length, 0, "not listed any more");

  for (const [status, extra, paid, state, reason] of [["New", "PaidPartial", "0.00005", "underpaid", ""], ["Expired", "PaidPartial", "0.00005", "review", "underpaid"], ["Expired", "PaidLate", "0.0001037", "review", "late"], ["Settled", "PaidOver", "0.0002", "paid", "overpaid"], ["Settled", "Marked", "0", "review", "marked"], ["Settled", "Marked", "0.0001037", "review", "marked"], ["Invalid", "None", "0.0001037", "review", "failed"], ["Invalid", "None", "0", "failed", ""], ["Expired", "None", "0", "expired", ""]]) {
    const p = s.pass(name([status, extra, paid])), before = s.given.length, x = (await s.buy({}, p)).order, w = last();
    b.set(w, status, extra, paid); await b.send(w, "InvoiceX");
    const y = (await s.look(x, p)).order;
    check(y.state === state && y.reason === reason, `${status} ${extra} ${paid} -> ${y.state} ${y.reason}`); is(s.given.length - before, state === "paid" ? 1 : 0, "given " + status + extra);
  }
  {
    const p = s.pass("half"), x = (await s.buy({}, p)).order, w = last();
    b.set(w, "New", "PaidPartial", "0.00005"); w.ways[0].due = "0.00005370"; await b.send(w, "InvoiceReceivedPayment");
    const y = (await s.look(x, p)).order; is(y.state, "underpaid", "half"); is(y.ways[0].due, "0.0000537", "what is left");
    b.set(w, "Settled", "None", "0.0001037"); await b.send(w, "InvoiceSettled"); is((await s.look(x, p)).order.state, "paid", "then the rest");
  }
  {
    const p = s.pass("cheap"), x = (await s.buy({}, p)).order, w = last();
    w.amount = "0.01"; b.set(w, "Settled", "None", "0.0001037"); await b.send(w, "InvoiceSettled");
    const y = (await s.look(x, p)).order; is(y.state + " " + y.reason, "review price", "another price at the service");
  }
  {
    const p = s.pass("mix"), x = (await s.buy({}, p)).order, w = last();
    w.metadata = { orderId: o.order_id }; b.set(w, "Settled", "None", "0.0001037"); is(await b.send(w, "InvoiceSettled"), 200, "accepted but left out"); is((await s.look(x, p)).order.state, "waiting", "not paid by a mixed-up invoice");
  }
  {
    const p = s.pass("down"), x = (await s.buy({}, p)).order, w = last();
    b.set(w, "Settled", "None", "0.0001037"); b.setDown(true);
    is(await b.send(w, "InvoiceSettled"), 500, "service down: asks for another try"); is((await s.look(x, p)).order.state, "waiting", "the game gets the last state"); is((await s.buy({}, s.pass("down2"))).error, "service_down", "no new order");
    b.setDown(false); is((await s.look(x, p)).order.state, "paid", "a lost message: the shop asks by itself");
  }
  {
    const p = s.pass("price");
    s.items.gems.price = "12.00";
    const r = await s.buy({}, p); is(r.code + r.error, "409price_changed", "the old price"); is(r.item.price, "12.00", "the new price comes back");
    is((await s.buy({ price: "12.0" }, p)).code, 200, "the new price works"); is((await s.buy({ price: "0.01" }, p)).code, 409, "a made-up price"); is((await s.buy({ price: 12 }, p)).code, 409, "a price as a number"); is((await s.buy({ price: "12", currency: "JPY" }, p)).code, 409, "another currency");
    const x = (await s.buy({ price: "12" }, p)).order, w = last();
    s.items.gems.price = "20"; b.set(w, "Settled", "None", "0.0001037"); await b.send(w, "InvoiceSettled"); is((await s.look(x, p)).order.state, "paid", "an open order keeps its price");
    s.items.gems.price = "9.99";
  }
  {
    const p = s.pass("twice"), n = Object.keys(b.inv).length, [a, c] = await Promise.all([s.buy({ request_id: "same" }, p), s.buy({ request_id: "same" }, p)]), d = await s.buy({ request_id: "same" }, p);
    check(a.order && c.order && d.order && a.order.order_id === c.order.order_id && a.order.order_id === d.order.order_id, "asked three times, one order"); is(Object.keys(b.inv).length - n, 1, "one invoice"); is((await s.buy({ request_id: "same", item_id: "usdc" }, p)).code, 409, "same number for another item");
  }
  {
    const p = s.pass("many"), r = await Promise.all(Array.from({ length: 9 }, () => s.buy({}, p)));
    is(r.filter((x) => x.code === 200).length, 5, "five open orders"); is(r.filter((x) => x.error === "too_many_orders").length, 4, "no more");
  }
  for (const [body, code] of [["{", 400], ["[]", 400], ["null", 400], [{}, 400], [{ item_id: "nothing", request_id: "q" }, 404], [{ item_id: "__proto__", request_id: "q" }, 404], [{ item_id: "gems", request_id: "a b" }, 400], [{ item_id: 5, request_id: "q" }, 400]]) is((await s.call("POST", "/shop/orders", body, s.pass("bad"))).code, code, "body " + JSON.stringify(body));
  { const big = await s.call("POST", "/shop/orders", "x".repeat(200000), s.pass("bad")).catch(() => ({ code: 413 })); is(big.code, 413, "too long"); }
  const good = s.pass();
  for (const p of ["", "x", "ana.x", good.slice(0, 10) + (good[10] === "A" ? "B" : "A") + good.slice(11), "bob." + good.split(".")[1]]) is((await s.call("GET", "/shop/orders", undefined, p)).code, 401, "pass " + p.slice(0, 8));
  is((await s.look(o, s.pass("bob"))).code, 404, "another player's order"); is((await s.call("POST", `/shop/orders/${o.order_id}/finish`, {}, s.pass("bob"))).code, 404, "finish another player's order");
  { const x = (await s.buy({}, s.pass("nf"))).order; is((await s.call("POST", `/shop/orders/${x.order_id}/finish`, {}, s.pass("nf"))).code, 409, "finish before it is paid"); }
  is((await s.call("GET", "/shop/items", undefined, "", { Origin: "https://game.example" })).head.get("access-control-allow-origin"), "https://game.example", "our page"); is((await s.call("GET", "/shop/items", undefined, "", { Origin: "https://evil.example" })).head.get("access-control-allow-origin"), null, "another page");
  const guest = (await s.call("POST", "/shop/player", {})).pass; is((await s.call("GET", "/shop/owned", undefined, guest)).owned.length, 0, "a guest");

  is((await s.call("GET", "/admin/review")).code, 404, "admin without key"); is((await s.call("GET", "/admin/review", undefined, "admin-key-for-testz")).code, 404, "admin, wrong key");
  const r = (await s.call("GET", "/admin/review", undefined, ADMIN)).orders, n0 = s.given.length;
  check(r.length >= 5, "orders to look at: " + r.length); is((await s.call("POST", `/admin/orders/${r[0].order_id}/give`, {}, ADMIN)).order.state, "paid", "given by hand"); is((await s.call("POST", `/admin/orders/${r[0].order_id}/give`, {}, ADMIN)).code, 409, "only once"); is(s.given.length - n0, 1, "once by hand");
  is((await s.call("POST", `/admin/orders/${r[1].order_id}/close`, {}, ADMIN)).code, 200, "closed"); is((await s.call("GET", "/admin/review", undefined, ADMIN)).orders.length, r.length - 2, "gone from the list");

  const first = s;
  s.shop.server.closeAllConnections(); await new Promise((ok) => s.shop.server.close(ok));
  s = await shopWith(btcpay(b.settings), { file: first.file });
  is(s.shop.owned("ana").gems, 100, "kept on disk"); b.set(v, "Settled"); await b.send(v, "InvoiceSettled"); is(s.given.length, 0, "not given again after a restart"); is((await s.look(o)).order.state, "paid", "still paid");
  fs.writeFileSync(path.join(dir, "broken.json"), "{"); throws(() => makeShop({ items: {}, service: btcpay(b.settings), player_secret: SECRET, file: path.join(dir, "broken.json") }), "a damaged file stops the start");
  check(![...first.logs, ...s.logs].join().match(/btcpay-test-key|btcpay-hook/), "no keys in the log");
  throws(() => btcpay({ ...b.settings, address: "http://pay.example" }), "http address"); throws(() => btcpay({ ...b.settings, webhook_secret: "" }), "no webhook secret"); throws(() => btcpay({ ...b.settings, confirmations: 0 }), "0 confirmations");
}

// ---- Coinbase
for (const kind of ["ed25519", "p256"]) {
  part = "coinbase " + kind;
  let s;
  const c = await fakeCoinbase(() => s.base, kind), last = () => Object.values(c.all).at(-1);
  open.push(c.server);
  s = await shopWith(coinbase(c.settings), { rules: { coins: ["USDC@base"] } });
  const made = await s.buy();
  if (!is(made.code, 200, "order " + s.logs)) continue;
  const o = made.order, v = last(), sec = () => Math.floor(Date.now() / 1000);
  is(o.state, "waiting", "state"); is(o.ways.length, 0, "page only"); check(o.pay_page.startsWith("https://payments.coinbase.com/"), "page"); is(c.asked[0][2].successRedirectUrl, "https://shop.example/shop/thanks", "way back");
  Object.assign(v, { status: "COMPLETED", settlement: { totalAmount: "10.01", feeAmount: "0.1", netAmount: "9.91", currency: "USDC" } });
  is(await c.send(v, "checkout.payment.success", { secret: "x" }), 401, "wrong signature"); is(await c.send(v, "checkout.payment.success", { change: (r) => r + " " }), 401, "changed"); is(await c.send(v, "checkout.payment.success", { at: sec() - 301 }), 401, "an old message"); is(await c.send(v, "checkout.payment.success", { at: sec() + 400 }), 401, "from the future");
  for (const h of ["", "t=1", "t=x,h=,v1=00", "v1=" + "0".repeat(64), "t=1,t=2,h=a,v1=b"]) is((await s.call("POST", "/hook/coinbase", {}, "", { "X-Webhook-Signature": h })).code, 401, "header " + h);
  is(s.given.length, 0, "nothing so far"); is(await c.send(v, "checkout.payment.success"), 200, "right"); await c.send(v, "checkout.payment.success"); is(s.given.length, 1, "given once"); is((await s.look(o)).order.state, "paid", "paid");
  v.status = "REFUNDED"; await c.send(v, "checkout.refund.success"); is((await s.look(o)).order.state, "refunded", "paid back"); v.status = "COMPLETED"; await c.send(v, "checkout.payment.success"); is(s.given.length, 1, "an old success after the refund");
  for (const [change, state, reason] of [[{ status: "EXPIRED" }, "expired", ""], [{ status: "DEACTIVATED" }, "failed", ""], [{ status: "PROCESSING" }, "confirming", ""], [{ status: "COMPLETED", network: "polygon" }, "review", "coin"], [{ status: "COMPLETED", settlement: { totalAmount: "10.00" } }, "review", "underpaid"], [{ status: "COMPLETED", fiatAmount: "1.00" }, "review", "price"], [{ status: "SOMETHING_NEW" }, "waiting", ""]]) {
    const p = s.pass(name(change)), x = (await s.buy({}, p)).order, w = last();
    Object.assign(w, change); await c.send(w, "x");
    const y = (await s.look(x, p)).order; check(y.state === state && y.reason === reason, `${JSON.stringify(change)} -> ${y.state} ${y.reason}`);
  }
  { const p = s.pass("usdc"), x = (await s.buy({ item_id: "usdc", price: "5.00", currency: "USDC" }, p)).order, w = last(); w.status = "COMPLETED"; await c.send(w, "checkout.payment.success"); is((await s.look(x, p)).order.state, "paid", "a price in USDC"); }
}
part = "coinbase"; throws(() => coinbase({ api_key: "a", api_secret: "short", webhook_secret: "b" }), "a broken key");
{ // the test places give coins that are worth nothing: their orders count as pretend money
  const c = await fakeCoinbase(() => "", "ed25519"); open.push(c.server);
  const a = coinbase({ ...c.settings, sandbox: true }), v = await a.create({ order_id: "o1", price: "1.00", currency: "USDC", title: "x", minutes: 15 }, "");
  is(a.pretend, true, "sandbox is pretend"); is((await a.facts(v.invoice_id)).phase, "waiting", "asks the sandbox"); check(c.asked.every((r) => r[1].startsWith("/sandbox/")), "sandbox paths"); is(coinbase(c.settings).pretend, false, "the real one isn't");
  const n = { api_key: "k", ipn_secret: "s", public_url: "https://shop.example" };
  is(nowpayments({ ...n, address: "https://api-sandbox.nowpayments.io" }).pretend, true, "NOWPayments' sandbox is pretend"); is(nowpayments(n).pretend, false, "its real one isn't");
}

// ---- NOWPayments
part = "nowpayments";
{
  let s;
  const n = await fakeNowpayments(() => s.base), last = () => Object.values(n.inv).at(-1);
  open.push(n.server);
  s = await shopWith(nowpayments(n.settings));
  const o = (await s.buy()).order, v = last();
  is(o.state, "waiting", "state"); is(n.asked[0][2].ipn_callback_url, "https://shop.example/hook/nowpayments", "where messages go"); is((await s.look(o)).order.state, "waiting", "nothing known yet");
  const p = n.payment(v);
  is(await n.send(p, { secret: "x" }), 401, "wrong signature"); is(await n.send(p, { change: (r) => r.replace('"waiting"', '"finished"') }), 401, "changed"); is(await n.send(p), 200, "waiting");
  for (const st of ["confirming", "confirmed", "sending"]) { p.payment_status = st; p.actually_paid = 1e-7; await n.send(p); is((await s.look(o)).order.state, "confirming", st); }
  is(s.given.length, 0, "not yet"); p.payment_status = "finished"; await n.send(p); await n.send(p); is((await s.look(o)).order.state, "paid", "finished"); is(s.given.length, 1, "given once");
  const again = n.payment(v, { parent_payment_id: p.payment_id, payment_status: "finished", actually_paid: 1e-7 });
  await n.send(again); await n.send(again); is(s.given.length, 1, "a second transfer gives nothing"); is(Object.values(s.shop.orders())[0].notes?.length, 1, "but it is noted, once");
  for (const [more, state, reason] of [[{ payment_status: "partially_paid", actually_paid: 5e-8 }, "review", "underpaid"], [{ payment_status: "finished", actually_paid: 9.9e-8 }, "review", "underpaid"], [{ payment_status: "expired" }, "expired", ""], [{ payment_status: "failed" }, "failed", ""], [{ payment_status: "failed", actually_paid: 1e-7 }, "review", "failed"], [{ payment_status: "refunded" }, "refunded", ""], [{ payment_status: "finished", actually_paid: 1e-7, price_amount: 1 }, "review", "price"], [{ payment_status: "finished", actually_paid: 2e-7 }, "paid", ""], [{ payment_status: "finished", actually_paid: 1e-7, invoice_id: 7 }, "waiting", ""], [{ payment_status: "finished", actually_paid: 1e-7, order_id: "x" }, "waiting", ""]]) {
    const a = s.pass(name(more)), x = (await s.buy({}, a)).order;
    await n.send(n.payment(last(), more));
    const y = (await s.look(x, a)).order; check(y.state === state && y.reason === reason, `${JSON.stringify(more)} -> ${y.state} ${y.reason}`);
  }
  {
    const a = s.pass("late"), x = (await s.buy({}, a)).order;
    s.shop.orders()[x.order_id].ends -= 2000; is((await s.look(x, a)).order.state, "expired", "ended by our clock");
    const q = n.payment(last(), { payment_status: "confirming", actually_paid: 1e-7 }); await n.send(q); q.payment_status = "finished"; await n.send(q);
    const y = (await s.look(x, a)).order; is(y.state + " " + y.reason, "review late", "paid after our end");
  }
}

// ---- pretend money
part = "pretend";
{
  const f = file(), p = await startPretend({ port: 0, file: f, log: () => {}, confirm: 0.1, recheck: 0 });
  const call = async (m, u, body, pass) => { const r = await fetch(u.startsWith("http") ? u : p.address + u, { method: m, headers: pass ? { Authorization: "Bearer " + pass } : {}, body: body && JSON.stringify(body) }); return { code: r.status, ...(await r.json().catch(() => ({}))) }; };
  const me = (await call("POST", "/shop/player", {})).pass;
  let i = 0;
  const buy = async () => (await call("POST", "/shop/orders", { item_id: "gems_small", price: "0.99", currency: "USD", request_id: "q" + ++i }, me)).order, look = async (o) => (await call("GET", "/shop/orders/" + o.order_id, undefined, me)).order;
  const act = (o, what) => call("POST", o.pay_page.replace("/pay/", "/do/") + "/" + what);
  const o = await buy();
  is(o.pretend, true, "marked"); check(o.ways.every((w) => w.address.includes("NOT-A-REAL-ADDRESS")), "no address"); is(o.ways[1].amount, "0.99000000000000000099".slice(0, 19) + "1", "long amount, rounded up at the last place"); is(o.ways[0].amount, "0.00001027", "8 places, rounded up");
  await act(o, "pay_half"); const h = await look(o); is(h.state, "underpaid", "half"); is(h.ways[0].due, "0.00000513", "due");
  await act(o, "pay_rest"); await until(async () => (await look(o)).state === "paid", "paid"); await act(o, "repeat"); await act(o, "repeat"); is((await call("GET", "/shop/owned", undefined, me)).owned[0].amount, 100, "given once");
  for (const [what, state, reason] of [["pay_double", "paid", "overpaid"], ["expire", "expired", ""], ["pay_late", "review", "late"], ["fail", "failed", ""], ["mark", "review", "marked"], ["wrong_price", "review", "price"]]) { const x = await buy(); await act(x, what); await until(async () => (await look(x)).state === state, what); is((await look(x)).reason, reason, what); }
  { const x = await buy(); p.bank.silence(true); await act(x, "pay"); await until(async () => (await look(x)).state === "paid", "no message at all"); p.bank.silence(false); }
  { const x = await buy(), v = p.bank.invoices.get(x.pay_page.split("/").pop()); is(await p.bank.tell(v, (r) => r + " "), 401, "a changed message"); }
  for (const u of [p.address + "/shop/items", p.bank_address + "/pay/x"]) is(await new Promise((ok) => http.get(u, { headers: { Host: "shop.example" } }, (r) => { r.resume(); ok(r.statusCode); })), 403, "by another name");
  p.close();
  throws(() => makeShop({ items: {}, service: btcpay({ address: "https://a.example", api_key: "a", store_id: "b", webhook_secret: "c" }), player_secret: SECRET, file: f }), "pretend orders in a real shop");
  const run = (program, env) => new Promise((ok) => {
    const c = spawn(process.execPath, [fileURLToPath(new URL(program, import.meta.url))], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: "0", ...env }, timeout: 20000 });
    let err = ""; c.stderr.on("data", (d) => err += d); c.on("close", (code) => ok({ code, err }));
  });
  const all = await Promise.all([run("../pretend.mjs", {}), run("../pretend.mjs", { COININVOICE_PRETEND: "yes", NODE_ENV: "production" }), run("../pretend.mjs", { COININVOICE_PRETEND: "yes", BTCPAY_API_KEY: "x" }),
    run("../server.mjs", { COININVOICE_PRETEND: "yes", PUBLIC_URL: "https://a.example", SERVICE: "btcpay" }), run("../server.mjs", { PUBLIC_URL: "http://a.example", SERVICE: "btcpay" }), run("../server.mjs", { PUBLIC_URL: "https://a.example", SERVICE: "pretend" })]);
  ["PRETEND", "production", "BTCPAY_API_KEY", "pretend.mjs", "https://", "SERVICE must be"].forEach((t, k) => check(all[k].code === 1 && all[k].err.includes(t), `refuses to start (${t}): ${all[k].err.slice(0, 200)}`));
}

for (const s of open) { s.close(); s.closeAllConnections(); }
fs.rmSync(dir, { recursive: true, force: true });
console.log(`checks: ${passed} passed, ${failed} failed\nRESULT=${failed ? "FAIL" : "PASS"}`);
process.exitCode = failed ? 1 : 0;
