# The shop server

A small example for your own server. Node.js 20 or newer, no packages to install. One process, orders in one JSON file: enough for a small game.

## Pretend money, on your computer

PowerShell:

```
$env:COININVOICE_PRETEND = "yes"
node pretend.mjs
```

Mac and Linux: `COININVOICE_PRETEND=yes node pretend.mjs`

- The shop is at `http://127.0.0.1:8787`, the pretend payment service at `http://127.0.0.1:8788`. Orders go to `pretend_orders.json`.
- An order's `pay_page` opens a page with buttons: pay, pay half, pay the rest, pay double, let it run out, pay after the end.
- For an HTML5 game, name the page's address: `ORIGINS=http://localhost:8000`.
- It can't be used in a finished game by accident: it needs that variable, listens on this computer only, refuses other host names, refuses to start next to a real service's keys or with `NODE_ENV=production`, marks every order as pretend, and the game refuses such orders unless `allow_pretend` is on and the server is `localhost`.

## A real service

`node server.mjs`, with these environment variables. Keep them out of the game and out of your repository.

| Variable | |
|---|---|
| `SERVICE` | `btcpay`, `coinbase` or `nowpayments`. Read [SERVICES.md](../docs/SERVICES.md) first |
| `PUBLIC_URL` | This server's address, `https://...` |
| `PLAYER_SECRET` | Long random text. Signs the players' passes. Never change it: passes made before stop working |
| `BTCPAY_URL`, `BTCPAY_API_KEY`, `BTCPAY_STORE_ID`, `BTCPAY_WEBHOOK_SECRET` | The key needs only `btcpay.store.cancreateinvoice` and `btcpay.store.canviewinvoices`, for one store |
| `BTCPAY_CONFIRMATIONS` | 1 (default), 2 or 6 |
| `COINBASE_API_KEY`, `COINBASE_API_SECRET`, `COINBASE_WEBHOOK_SECRET` | |
| `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET` | |
| `COINBASE_SANDBOX` | `yes`: Coinbase's test place. `NOWPAYMENTS_URL=https://api-sandbox.nowpayments.io` is the one of NOWPayments. Their orders count as pretend money: only a game and server on the same computer, with `allow_pretend`. Messages can't reach it there, so the server asks by itself |
| `ORIGINS` | Pages that may call the shop, for HTML5 games: `https://game.example,https://www.game.example` |
| `COINS` | Only these are accepted, others go to review: `BTC@Bitcoin`. Empty: what the service offers |
| `ADMIN_KEY` | Long random text for the review pages below. Empty: they are off |
| `ACCEPT_LATE`, `ACCEPT_MARKED` | `yes`: orders paid late but settled, or marked as paid by hand in the service, are given without review |
| `GUESTS` | `no`: no guest players; your own log-in makes the passes |
| `MINUTES`, `ITEMS`, `ORDERS`, `PORT`, `LISTEN` | 15, `items.json`, `orders.json`, 8787, 127.0.0.1 |

- The server speaks http on this computer only. Put a web server with https (Caddy, nginx) in front, and limit there how many requests one address can make.
- The service's webhook address is `PUBLIC_URL` + `/hook/` + the service's name, such as `https://shop.example.com/hook/btcpay`.
- Keep copies of `orders.json`. If it is damaged the server doesn't start, on purpose.

## What is for sale

`items.json`. The price is text. `gives` is what the player gets, counted by the server.

```json
{ "gems_small": { "title": "100 gems", "details": "A small bag", "price": "0.99", "currency": "USD", "gives": { "gems": 100 } } }
```

## How an order is decided

A webhook is only a hint. Its signature is checked, then the server asks the service itself about that invoice. `decide.mjs` decides, for all services the same way:

| What happened | Order |
|---|---|
| The exact amount, confirmed | `paid`, given once |
| More than the amount | `paid`, reason `overpaid`. Paying back the difference is up to you |
| Less, while there is time | `underpaid`: the game shows what is missing |
| Less, and the time is over | `review`, reason `underpaid` |
| After the time | `review`, reason `late` |
| A coin or network that isn't in `COINS` | `review`, reason `coin` |
| The invoice at the service has another price | `review`, reason `price`, when money came |
| Marked as paid by hand in the service | `review`, reason `marked` |
| Paid back | `refunded`. What was given is not taken away: that is your choice |
| A false signature | Refused, nothing changes |
| The same message again | Nothing changes |
| No message at all | The server asks the service while the game watches the order |

A paid order can only become `refunded`.

**Review** means that money came and a person must decide:

- `GET /admin/review` lists these orders. `POST /admin/orders/<id>/give` gives the item. `POST /admin/orders/<id>/close` closes it, for example after paying back in the service's own pages. All with `Authorization: Bearer <ADMIN_KEY>`.
- This server never sends money.

## Requests of the game

| Request | Answer |
|---|---|
| `GET /shop/items` | `{ protocol, pretend, items }` |
| `POST /shop/player` | `{ pass }`, a new guest |
| `GET /shop/owned` | `{ owned: [{ what, amount }] }` |
| `GET /shop/orders` | `{ orders }`: open, paid but not finished, in review |
| `POST /shop/orders` `{ item_id, price, currency, request_id }` | `{ order }`. The same `request_id` gives the same order |
| `GET /shop/orders/<id>` | `{ order }` |
| `POST /shop/orders/<id>/finish` | `{ first, order }` |

All but the first two need `Authorization: Bearer <pass>`.

Your own log-in makes a pass with `shop.signPlayer("<your player id>")`: letters, digits, `-` and `_`, at most 64.

## A bigger game

- One process only: two would give an order twice. For more, put the orders in a database and change the state and the goods in one transaction, with a lock on the order (`move` in `shop.mjs`).
- `onPaid(order)` and `onReview(order)` are the places to tell your game server or to send yourself a message. If the process stops between saving and `onPaid`, the order is paid but `onPaid` was not called: check `orders` at start when you use it.

## Another service

Write one file like those in `services/`: `create(order)` makes an invoice, `hook(headers, raw)` checks the signature, `facts(invoice_id)` asks the service and returns plain facts. The rules stay in `decide.mjs`.

## Tests

`node test/test.mjs`: false, changed, old and repeated messages, too little, too much, too late, changed price, wrong coin, lost messages, restart. It uses stand-ins made from the services' documents, never the services. `node test/game_test.mjs` is what the game's self-test talks to.
