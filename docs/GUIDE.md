# GMCoinInvoice guide

## How it works

1. The game asks **your** server for an order.
2. Your server makes an invoice at the payment service and sends it to the game.
3. The game shows the amount, address, QR code and time left, or opens the payment page.
4. The player pays with their own wallet, outside the game.
5. Your server hears about it, checks it with the service, and gives the item once.
6. The game is told.

The game never holds a wallet, a seed phrase or a service's key, and it can't send money. Don't put any of these into a game: everything inside one can be read by its players.

## Before you start

- Look at the [store rules](#store-rules). In many stores this can't be used for things inside a game.
- Choose a service: [SERVICES.md](SERVICES.md).
- You need a server with https: [server example](../server/README.md).

## Set up

1. Import the folder **GMCoinInvoice** (the script `GMCoinInvoice` and the object `obj_coininvoice`) into your project. Don't place the object in a room: the script does all that.
2. Start the server with pretend money: [how](../server/README.md#pretend-money-on-your-computer).

```gml
var _options = new CoinInvoiceOptions();
_options.allow_pretend = true;                     // only while you develop
_options.player_pass = saved_pass;                 // "" the first time
coininvoice_init("http://127.0.0.1:8787", _options);

if (saved_pass == "") coininvoice_request_player(function(_result) {
    if (_result.ok) save_pass(_result.player_pass);
});
coininvoice_request_items(function(_result) {
    if (_result.ok) items = _result.items;
});
```

Buy something:

```gml
coininvoice_create(items[0], function(_result) {
    if (!_result.ok) { show_problem(_result.error); return; }
    order = _result.order;
    coininvoice_watch(order, function(_order) {
        order = _order;
        if (_order.state == CoinInvoiceState.Paid) coininvoice_finish(_order.order_id, function(_r) {
            if (_r.ok && _r.first) celebrate(_r.order);
        });
    });
});
```

Each time the game starts, ask `coininvoice_request_orders`: a payment may have come while it was closed. The demo does all of this.

## For the finished game

- Remove `allow_pretend` and use your `https://` address. `coininvoice_init` refuses `allow_pretend` with any address but this computer's, and orders with pretend money are refused without it.
- What a player owns is counted by the server (`coininvoice_request_owned`). What a game counts by itself can be changed by its player.
- **Keep the pass safe.** Whoever has it owns that player's purchases, and a lost guest pass can't be found again. With accounts, let your own log-in make the pass.

## Show the player

- The amount as text, exactly as it comes, and `due` instead of `amount` after a part was paid.
- **The network.** Coins sent on another network can be lost.
- The time left, and that nothing should be sent after it.
- For `Review`: that the payment arrived and that they shouldn't pay again, with a way to write to you.
- What happens with refunds, before they pay.

## Functions

Functions that can fail at once return `false`, and `coininvoice_get_last_error()` says why. Callbacks run once, in the instance or struct they were written in. If that instance is gone or deactivated, the callback is left out; the order itself goes on.

### Start and end

| Function | |
|---|---|
| `coininvoice_init(address, [options])` | Connects to your server. `https://`, or `http://` for `localhost` and `127.0.0.1` only |
| `coininvoice_shutdown()` | Stops. No callback comes after it |
| `coininvoice_set_player(pass)` | Another player. Watches of the one before end |
| `coininvoice_is_ready()` | |
| `coininvoice_is_online()` | `false` after a request got no answer, until one does |
| `coininvoice_get_last_error()` | Text for a log |
| `coininvoice_get_version()` | |

`CoinInvoiceOptions`: `player_pass` (""), `allow_pretend` (false), `check_seconds` (4, at least 2), `timeout_seconds` (25), `tries` (3).

### Requests

Each calls `callback(result)` with a `CoinInvoiceResult`: `ok`, `error`, `message` (for a log), `http_code` and the fields named here.

| Function | Result |
|---|---|
| `coininvoice_request_player(callback)` | `player_pass` of a new guest. It is used at once |
| `coininvoice_request_items(callback)` | `items` |
| `coininvoice_request_owned(callback)` | `owned`: array of `{ what, amount }` |
| `coininvoice_create(item, callback)` | `order`. If the price has changed, nothing is ordered: `error` is `PriceChanged`, and `item` has the new price |
| `coininvoice_request_order(order_id, callback)` | `order` |
| `coininvoice_request_orders(callback)` | `orders`: open, paid but not finished, in review |
| `coininvoice_finish(order_id, [callback])` | `first`: `true` one time only. The order isn't listed any more |
| `coininvoice_watch(order, callback)` | Calls `callback(order)` on every change until the order is over. Goes on through lost connections |
| `coininvoice_unwatch(order_id)` | |

### About an order

| Function | |
|---|---|
| `coininvoice_is_over(order)` | Nothing more to pay here |
| `coininvoice_get_seconds_left(order)` | |
| `coininvoice_get_time_text(order)` | `"14:05"` |
| `coininvoice_get_qr_text(way)` | Text for a QR code: the wallet link with the amount, or the address. Draw it with [GMQRCode](https://github.com/KaguvaGames/GMQRCode) or any other |
| `coininvoice_open_page(order)` | The payment page in the browser. In HTML5 call it right when a button is pressed |
| `coininvoice_open_wallet(way)` | A wallet app on this device, when the way has a link |

### Amounts

Never use `real()` on an amount: coins have up to 18 decimal places, more than a number in GameMaker can hold.

| Function | |
|---|---|
| `coininvoice_amount_is_valid(text)` | |
| `coininvoice_amount_compare(a, b)` | -1, 0 or 1, exact. `undefined` if one is no amount |
| `coininvoice_amount_trim(text)` | `"0.00010370"` gives `"0.0001037"` |

### Structs

- `CoinInvoiceItem`: `item_id`, `title`, `details`, `price`, `currency`.
- `CoinInvoiceOrder`: `order_id`, `item_id`, `title`, `price`, `currency`, `state`, `reason`, `pay_page`, `ways`, `finished`, `pretend`.
- `CoinInvoiceWay`: `way_id`, `coin`, `network`, `address`, `link`, `amount`, `due`. Some services have only a page: then `ways` is empty.

### States and errors

| `CoinInvoiceState` | |
|---|---|
| `Creating`, `Waiting` | Not paid yet |
| `Underpaid` | A part came. `due` is the rest |
| `Confirming` | Seen, not sure yet |
| `Paid` | Given by the server. `reason` can be `"overpaid"` |
| `Expired`, `Failed` | Over, nothing paid |
| `Review` | Money came, but not as agreed. `reason`: `late`, `underpaid`, `coin`, `price`, `marked`, `failed` |
| `Refunded` | |

`CoinInvoiceError`: `None`, `Network`, `Timeout`, `BadAnswer` (the server's answer is damaged or doesn't fit), `NoPlayer` (the pass isn't known), `PriceChanged`, `NoItem`, `TooManyOrders`, `ServiceDown`, `NoOrder`, `NotPaid`, `PretendRefused`, `Server`.

## Platforms

The game side is plain GML, so it runs everywhere GameMaker has `http_request`. In HTML5, the server must allow your page's address (`ORIGINS`).

The pretend server works with a game on the same computer. An Android device reaches it with `adb reverse tcp:8787 tcp:8787` (and 8788), in a test build that allows plain http: [tools/windows/apk.ps1](../tools/windows/apk.ps1) makes one of the demo.

## Store rules

What the stores' own pages said on 2026-12-19. These are short notes, not legal advice: read the page before you publish.

| Store | For things inside a game | Page |
|---|---|---|
| Google Play | Google Play's billing is required for digital goods, with exceptions (sections 3, 8, 9). For players in the USA other ways are allowed, with reports and fees from 1 October 2026; cryptocurrency isn't mentioned there. Apps with tokens must declare them | [Payments](https://support.google.com/googleplay/android-developer/answer/9858738), [USA](https://support.google.com/googleplay/android-developer/answer/15582165), [blockchain content](https://support.google.com/googleplay/android-developer/answer/13607354) |
| App Store | Not allowed: apps may not unlock things by their own means, and cryptocurrencies and wallets are named. Links to other ways to pay have their own rules, different in the US store | [Guidelines 3.1.1, 3.1.3, 3.1.5](https://developer.apple.com/app-store/review/guidelines/) |
| Steam | Not allowed: purchases inside a game go through the Steam Wallet. Games that issue or exchange cryptocurrencies or NFTs aren't accepted at all | [Rules](https://partner.steamgames.com/doc/gettingstarted/onboarding), [microtransactions](https://partner.steamgames.com/doc/features/microtransactions) |
| itch.io | Nothing found about cryptocurrency or purchases inside games. Its payment partners' rules apply | [Terms](https://itch.io/docs/legal/terms), [quality rules](https://itch.io/docs/creators/quality-guidelines) |
| Poki | Not allowed: no purchases in games, and requests to other servers are blocked | [Requirements](https://developers.poki.com/guide/requirements-quality), [outside resources](https://developers.poki.com/guide/external-resources-policy) |
| CrazyGames | By invitation only, through Xsolla | [In-game purchases](https://docs.crazygames.com/sdk/in-game-purchases/) |
| Telegram Mini Apps | Not allowed: digital goods only with Telegram Stars | [Stars](https://core.telegram.org/bots/payments-stars), [blockchain rules](https://core.telegram.org/bots/blockchain-guidelines) |
| Epic, Newgrounds, Game Jolt, Discord | Not known: their pages could not be read | |
| Your own website | No store's rules. The law of your country and your players' countries applies | |

## What stays your job

- **Taxes.** What you earn in coins is income at its value that day ([IRS](https://www.irs.gov/filing/digital-assets), [HMRC](https://www.gov.uk/hmrc-internal-manuals/cryptoassets-manual/crypto45000)). In the EU and the UK, VAT on digital goods is due where the player lives; the EU has one place to report it ([EU](https://vat-one-stop-shop.ec.europa.eu), [UK](https://www.gov.uk/guidance/the-vat-rules-if-you-supply-digital-services-to-private-consumers)). A store does this for you, a payment service doesn't.
- **Refunds.** A coin payment can't be called back: you pay back by hand from your service. Buyers in the EU have 14 days to change their mind; for digital goods this ends only after they agreed to that before ([EU](https://europa.eu/youreurope/citizens/consumers/shopping/returns/index_en.htm)).
- **Money rules.** Taking coins for your own goods is not the same as exchanging or sending money for others, which needs a licence in many places ([USA, FinCEN](https://www.fincen.gov/resources/statutes-regulations/guidance/application-fincens-regulations-persons-administering), [EU, ESMA](https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/markets-crypto-assets-regulation-mica)). Let nobody cash out or trade through your game without advice.
- **Sanctions.** They hold for coins as for any money ([USA, OFAC](https://ofac.treasury.gov/faqs/560)).
- **Children.** Many players are. Ask for an adult before a purchase.
- **Prices move.** The amount in coins holds for the time of the invoice only.
