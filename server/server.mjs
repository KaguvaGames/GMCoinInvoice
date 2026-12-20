// The shop with a real service. Settings come from environment variables, see README.md.   node server.mjs
import fs from "node:fs";
import { makeShop } from "./shop.mjs";
import { btcpay } from "./services/btcpay.mjs";
import { coinbase } from "./services/coinbase.mjs";
import { nowpayments } from "./services/nowpayments.mjs";

const env = process.env, words = (t) => (t || "").split(",").map((s) => s.trim()).filter(Boolean);
if (env.COININVOICE_PRETEND) throw new Error("COININVOICE_PRETEND is set: pretend money has its own program, pretend.mjs");
const public_url = env.PUBLIC_URL || "";
if (!public_url.startsWith("https://")) throw new Error("PUBLIC_URL must be this server's https:// address");
const makers = {
  btcpay: () => btcpay({ address: env.BTCPAY_URL, api_key: env.BTCPAY_API_KEY, store_id: env.BTCPAY_STORE_ID, webhook_secret: env.BTCPAY_WEBHOOK_SECRET, confirmations: Number(env.BTCPAY_CONFIRMATIONS || 1) }),
  coinbase: () => coinbase({ api_key: env.COINBASE_API_KEY, api_secret: env.COINBASE_API_SECRET, webhook_secret: env.COINBASE_WEBHOOK_SECRET, sandbox: env.COINBASE_SANDBOX === "yes" }),
  nowpayments: () => nowpayments({ api_key: env.NOWPAYMENTS_API_KEY, ipn_secret: env.NOWPAYMENTS_IPN_SECRET, public_url, address: env.NOWPAYMENTS_URL }),
};
if (!Object.hasOwn(makers, env.SERVICE || "")) throw new Error("SERVICE must be one of: " + Object.keys(makers).join(", "));
const shop = makeShop({
  items: JSON.parse(fs.readFileSync(env.ITEMS || new URL("./items.json", import.meta.url), "utf8")),
  service: makers[env.SERVICE](), player_secret: env.PLAYER_SECRET, admin_key: env.ADMIN_KEY || "", file: env.ORDERS || "orders.json",
  origins: words(env.ORIGINS), minutes: Number(env.MINUTES || 15), guests: env.GUESTS !== "no",
  rules: { coins: words(env.COINS), accept_late: env.ACCEPT_LATE === "yes", accept_marked: env.ACCEPT_MARKED === "yes" },
});
shop.setAddress(public_url);
// it listens on this computer only: put it behind a web server that does https (README.md)
shop.server.listen(Number(env.PORT || 8787), env.LISTEN || "127.0.0.1", () => console.log(`${env.SERVICE} shop for ${public_url}`));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { shop.server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); });
