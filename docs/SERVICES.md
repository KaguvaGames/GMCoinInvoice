# Payment services

Read on 2026-12-19 from the pages named below. Prices and rules change: look again before you choose. Nothing here is legal advice, and none of the services was tried: no account was made and no coin was sent.

## Adapters in this repository

| | BTCPay Server | Coinbase Business (Checkouts) | NOWPayments |
|---|---|---|---|
| Who runs it | You, on your own server. Free software, MIT licence, version 2.5.1 ([GitHub](https://github.com/btcpayserver/btcpayserver)) | Coinbase | FD Transfers LLC, St. Vincent and the Grenadines ([terms](https://nowpayments.io/doc/fd-tos.pdf?v=1.7)) |
| Who holds the money | You | Coinbase, in your account | Passed on to your wallet |
| Coins | Bitcoin and Lightning. Others by choice: Liquid, Litecoin, Dogecoin, Dash, Monero, Zcash, USDt on Tron ([FAQ](https://docs.btcpayserver.org/FAQ/Altcoin/)) | USDC on Ethereum, Base, Polygon, Optimism, Arbitrum and Solana, USDT on Ethereum. You get USDC ([FAQ](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/migrate/faq)) | More than 350 ([prices](https://nowpayments.io/pricing)) |
| Fee | None, only the network's | There is one; your rate is shown in your account only ([overview](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/overview)) | 1 % plus the network's and exchange costs ([prices](https://nowpayments.io/pricing)) |
| Countries | Your own responsibility | Said to be the USA and Singapore, with more to come. From a search result, the help page itself could not be opened | **Not for residents or citizens of the EU, UK, USA, UAE or Russia** (terms of 8 December 2026, 15.1) |
| Identity check | Not stated | A business account needs one; details not found | May be asked for, may become a must (13.5) |
| Test place | Your own with Docker (regtest), or the [public testnet demo](https://testnet.demo.btcpayserver.org) | [Sandbox](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/sandbox) with test coins; needs a Coinbase Business account | [Sandbox](https://api-sandbox.nowpayments.io), "no longer actively maintained" |
| Message signature | HMAC-SHA256, `BTCPay-Sig` | HMAC-SHA256 with time, `X-Webhook-Signature` | HMAC-SHA512 of the sorted text, `x-nowpayments-sig` |
| Messages sent again | After 10 s, 1 min, then every 10 min, 6 times | Yes; details not found | Yes; none after the end of an invoice |
| In the game | Address, amount and QR code, or the page | The page only | The page only |
| Documents | [API](https://docs.btcpayserver.org/API/Greenfield/v1/) | [Checkouts](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/overview) | [API](https://documenter.getpostman.com/view/7907941/2s93JusNJt) |

Notes:

- **Coinbase Commerce closed on 31 March 2026.** Coinbase Business took its place. Old examples with Commerce no longer work.
- **Coinbase:** its pages disagree on the key's kind (Ed25519 or ES256). The adapter accepts both.
- **BTCPay Server on a test network:** its orders look like real ones to this server. Never connect a finished game to it.
- **BTCPay Server:** money that comes after the end stays "Expired" there, with "PaidLate". Here it goes to review.
- **NOWPayments:** an invoice can be paid for 7 days. This server uses its own time (15 minutes) and puts later money into review. A second payment to the same address is noted for you and not counted.

## Others, compared only

| | |
|---|---|
| CoinGate | [API 2](https://developer.coingate.com/), sandbox, 1 % fee. Its messages carry a token you chose instead of a signature |
| BitPay | [API](https://developer.bitpay.com/), signed messages, test place with testnet. 2 % + 25 cents a payment below $500,000 a month, less above ([prices](https://bitpay.com/pricing)) |
| Stripe stablecoins | [USDC](https://docs.stripe.com/payments/stablecoin-payments), businesses in the USA except New York, test mode |
| Cryptomus | Canada's FINTRAC fined its operator Xeltox Enterprises Ltd. 176,960,190 dollars on 16 October 2025 ([notice](https://fintrac-canafe.canada.ca/new-neuf/nr/2025-10-22-eng)). No adapter |
| OpenNode | Not read |

YoYo Games has extensions for Apple's and Google's stores and none for cryptocurrency (its GitHub page, same day).
