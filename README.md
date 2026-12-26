# GMCoinInvoice

Buying things in a GameMaker game with cryptocurrency, through the developer's own server. Functions start with `coininvoice_`.

- The game shows an invoice: exact amount, address, QR code, time left, or the payment page. It is told when the payment is confirmed.
- **The game holds no wallet, no seed phrase and no secret key, and it can't send money.**
- A server example in Node.js with adapters for BTCPay Server, Coinbase Business and NOWPayments. It checks every message with the service and gives each order once.
- Paid too little, too much, too late, with another coin, or at an old price: each case has a clear answer.
- A pretend service for development, with pretend money, that a finished game refuses.
- Plain GML, no native library.

**Many stores don't allow this for things inside a game.** See the table of [store rules](docs/GUIDE.md#store-rules) first.

[Guide](docs/GUIDE.md) with every function, the store rules and what stays your job. [Payment services](docs/SERVICES.md) compared. [Server](server/README.md).

## When to use it

**A good choice for:**

- Games on your own website that accept cryptocurrency through your own server and a payment service.
- Keeping risk out of the game: it holds no wallet and no secret key, and it can't send money.

**Better with something else:**

- Phone and Steam games: the App Store and Steam don't allow this for things in a game, and Google Play limits it. Use their own payments.
- Developers without a server or time for taxes, refunds and the laws of each country: those stay your job.
- Taking money right away: no real payment has been tried yet. Test with small amounts and ask an expert about the rules.

## Try it

1. Start the pretend shop: `COININVOICE_PRETEND=yes node server/pretend.mjs` (PowerShell: `$env:COININVOICE_PRETEND = "yes"`, then `node server/pretend.mjs`).
2. Open `source/GMCoinInvoice_gml/GMCoinInvoice.yyp` and run it. The brown buttons play the customer.

## Tests

| Where | Result |
|---|---|
| Server example (`node server/test/test.mjs`) | 303 passed, 0 failed |
| macOS | 252 passed, 0 failed |
| iOS simulator | 252 passed, 0 failed |
| Windows | 252 passed, 0 failed |
| HTML5 (Edge) | 252 passed, 0 failed |
| Linux (Ubuntu 24.04) | 252 passed, 0 failed |
| Android emulator | 252 passed, 0 failed |

**Not tried:** real services, their test places, and real payments. No account was made and no coin was sent. The adapters were written from the services' public documents and tested against stand-ins. Real phones were not tried either.

## Support

GMCoinInvoice is free, also in games that you sell (see the licence). If it helps your game, you can support Kaguva Games
on Ko-fi: https://ko-fi.com/kaguva. Tips pay for new extensions and test devices. They are never required.

## Licence

Free to use, also in games you sell: put "Uses GMCoinInvoice by Kaguva Games" in the credits. See [LICENSE](LICENSE) and [LICENSE-THIRD-PARTY.txt](LICENSE-THIRD-PARTY.txt). This project isn't made or approved by the payment services named here.
