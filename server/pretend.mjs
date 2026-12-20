// The shop with PRETEND MONEY, for development on this computer:   node pretend.mjs
// Shop: http://127.0.0.1:8787   pretend service: http://127.0.0.1:8788
import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { makeShop } from "./shop.mjs";
import { pretend, pretendServer } from "./services/pretend.mjs";

export async function startPretend({ port = 8787, file, origins = ["http://localhost:8080", "http://127.0.0.1:8080"], log = console.log, confirm = 2, recheck = 1, ...more } = {}) {
  if (process.env.NODE_ENV === "production") throw new Error("pretend money never runs in production");
  const real = Object.keys(process.env).filter((k) => /^(BTCPAY|COINBASE|NOWPAYMENTS)_/.test(k));
  if (real.length) throw new Error(`pretend money never runs beside a real service: ${real.join(", ")} is set`);
  const key = crypto.randomBytes(16).toString("hex"), hook_secret = crypto.randomBytes(16).toString("hex");
  const where = (s) => `http://127.0.0.1:${s.address().port}`, listen = (s, p) => new Promise((ok, no) => { s.once("error", no); s.listen(p, "127.0.0.1", ok); });
  const bank = pretendServer({ key, hook_secret, confirm, shop: () => where(shop.server), log });
  const items = () => {                          // read each time: change a price in the file while it runs
    const all = JSON.parse(fs.readFileSync(new URL("./items.json", import.meta.url), "utf8"));
    for (const [id, price] of Object.entries(bank.prices)) if (all[id]) all[id].price = price;
    return all;
  };
  const shop = makeShop({ items, service: pretend({ address: () => where(bank.server), key, hook_secret }), player_secret: "pretend-player-secret", admin_key: "pretend-admin-key", file: file || fileURLToPath(new URL("./pretend_orders.json", import.meta.url)), origins, log, recheck, ...more });
  await listen(bank.server, port ? port + 1 : 0); await listen(shop.server, port);
  shop.setAddress(where(shop.server));
  return { shop, bank, address: where(shop.server), bank_address: where(bank.server), close: () => { for (const s of [shop.server, bank.server]) { s.close(); s.closeAllConnections(); } } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.COININVOICE_PRETEND !== "yes") { console.error("This is PRETEND MONEY, for development only. Start it with the environment variable COININVOICE_PRETEND=yes"); process.exit(1); }
  const extra = (process.env.ORIGINS || "").split(",").filter(Boolean);
  const p = await startPretend({ port: Number(process.env.PORT || 8787), ...(extra.length ? { origins: extra } : {}) });
  console.log(`PRETEND MONEY. Nothing here is real.\nshop ${p.address}   pretend service ${p.bank_address}`);
}
