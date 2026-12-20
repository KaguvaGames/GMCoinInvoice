// What the game's self-test talks to:   node test/game_test.mjs
//   127.0.0.1:8787 the shop with pretend money, 8788 the pretend service, 8789 a server that answers wrongly in many ways:
//   http://127.0.0.1:8789/<kind>/shop/... Orders go to a new file each time.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startPretend } from "../pretend.mjs";

const port = Number(process.env.PORT || 8787), dir = fs.mkdtempSync(path.join(os.tmpdir(), "coininvoice-game-"));
const p = await startPretend({ port, file: path.join(dir, "orders.json"), origins: ["http://localhost:18971", "http://127.0.0.1:18971"], confirm: 1, recheck: 0, max_open: 1000, log: (t) => { if (process.env.LOUD) console.log(t); } });
const id = "00000000-0000-4000-8000-000000000000";
const order = (more = {}) => ({ order: { order_id: id, item_id: "hat", title: "Wizard hat", price: "2.50", currency: "USD", state: "waiting", reason: "", pay_page: "http://127.0.0.1:8788/pay/x", seconds_left: 600, finished: false, pretend: true, created_at: 1, ways: [{ way_id: "A", coin: "FAKEBTC", network: "Pretend chain", address: "PRETEND", link: "", amount: "0.1", due: "0.1" }], ...more } });
const way = (more) => order({ ways: [{ ...order().order.ways[0], ...more }] });
const answers = {
  good: order(), broken: "{\"order\":", html: "<html>502 Bad Gateway</html>", nothing: "", list: "[1,2]", number: "5", nulls: { order: null, items: null, orders: null, owned: null },
  otheritem: order({ item_id: "gems_big" }), otherprice: order({ price: "2.49" }), othercurrency: order({ currency: "EUR" }), priceasnumber: order({ price: 2.5 }),
  amountasnumber: way({ amount: 0.1 }), dueempty: way({ due: "" }), exponent: way({ amount: "1e-7" }), noaddress: way({ address: "" }), badstate: order({ state: "given" }), nopay: order({ pay_page: "", ways: [] }),
  script: order({ pay_page: "javascript:alert(1)" }), plainhttp: order({ pay_page: "http://pay.example/x" }), tricky: order({ pay_page: "http://localhost@evil.example/x" }), space: order({ pay_page: "https://pay.example/a b" }),
  badlink: way({ link: "file:///etc/passwd" }), goodlink: way({ link: "bitcoin:abc?amount=0.1" }), real: order({ pretend: false, pay_page: "https://pay.example/x" }), localreal: order({ pretend: false }), unmarked: order({ pretend: undefined }),
  unicode: order({ title: "Sombrero \u00f1 \u20bf \u5e3d" }), huge: "{\"x\":\"" + "y".repeat(1200000) + "\"}", otherorder: order({ order_id: id.replace(/0$/, "1") }), badid: order({ order_id: "../../x" }), time: order({ seconds_left: "soon" }),
};
const seen = {}, first = {};
const bad = http.createServer((req, res) => {
  const [, path, ...rest] = req.url.split("/"), kind = path.replace(/^\d+-/, ""), go = (code, body) => { res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, authorization, content-type, accept" }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
  let raw = "";
  req.on("data", (d) => raw += d);
  req.on("end", async () => {
    if (req.method === "OPTIONS") return go(200, "");
    if (kind === "count") return go(200, { asked: seen[rest[0]] || 0 });
    seen[path] = (seen[path] || 0) + 1;             // "<run>-<kind>": each run of the game counts for itself
    if (kind === "slow") return setTimeout(() => go(200, answers.good), 10000).unref();
    // only for 8 s: Apple's systems ask again by themselves, without end, when a line is cut
    if (kind.startsWith("cut")) { first[path] ||= Date.now(); return Date.now() - first[path] < 8000 ? req.socket.destroy() : go(200, "{}"); }
    if (kind === "error500") return go(500, { error: "failed" });
    // the order is made, and the first answer gets lost on its way back
    if (kind === "lost") {
      const r = await fetch(`${p.address}/${rest.join("/")}`, { method: req.method, headers: { authorization: req.headers.authorization || "" }, body: raw || undefined }), t = await r.text();
      return seen[path] === 1 ? req.socket.destroy() : go(r.status, t);
    }
    if (Object.hasOwn(answers, kind)) return go(200, answers[kind]);
    go(404, { error: "not_found" });
  });
});
bad.listen(port + 2, "127.0.0.1", () => console.log(`PRETEND MONEY for the game's self-test\nready ${p.address} ${p.bank_address} http://127.0.0.1:${port + 2}`));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(0));
setTimeout(() => process.exit(0), Number(process.env.MINUTES || 60) * 60000).unref();
