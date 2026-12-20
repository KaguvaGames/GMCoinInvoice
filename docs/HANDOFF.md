# Hand-over notes

- `scripts/GMCoinInvoice` is the whole game side, in GML. `obj_coininvoice` only passes on the Async HTTP event; the script makes it, wakes it up and removes it. Project files are written by `tools/gen_project.py`, never by hand.
- Everything runs from one global time source, four times a second: time limits, second tries, watches.
- **Amounts are text everywhere.** The GML side refuses an amount that came as a JSON number. The server counts with BigInt and reads the services' JSON with `parseExact`, which keeps numbers as text.
- **One purchase, one `request_id`:** it goes out again with each retry, so a lost answer never makes a second order.
- **Answers are not trusted:** `__coininvoice_read` checks id, item, price, states, amounts and addresses. A missing `pretend` mark counts as pretend.
- The server's rules are in `server/decide.mjs`, the same for all services. Services only give facts.
- The QR code in the demo comes from GMQRCode (scripts `GMQRCode`, `GMQRCode_draw`, shader `shd_qrcode`): copies, change them there.

## Tests

- `node server/test/test.mjs`: the server, with stand-ins of the services.
- The game's self-test needs `node server/test/game_test.mjs` on the same computer (ports 8787 to 8789). For another machine, forward them: `ssh -R 8787:127.0.0.1:8787 -R 8788:127.0.0.1:8788 -R 8789:127.0.0.1:8789 <machine>`; for an Android emulator `adb reverse tcp:8787 tcp:8787`, and so on.
- Then `tools/windows/run_windows.ps1`, `tools/web/run_web.ps1`, `tools/mac/run_mac.sh`, `tools/mac/run_ios_sim.sh`, `tools/windows/apk.ps1 -Autotest`, `tools/linux/run_linux.sh`. `run_windows.ps1 -Shots` makes pictures of the demo.

## Traps

- **Apple's systems ask again without end** when a server cuts the line of a GET request, and tell the game nothing. Only the script's own time limit ends the wait.
- Apple's systems leave out the text of an answer with code 401, so the code alone must say "unknown player".
- Answers can come in another order than the questions.
- Windows reports a cut line or a missing server as code 200 with no text and a status below 0.
- Linux sends one request after the other: one without an answer holds up those behind it, longer than the script's own time limit. With a 60 s wait on the test server the next test failed, with 10 s it passes.
- `is_callable(5)` is true in GML: numbers are script indexes.
- Android reports every failed connection as http_status 404, with status -1 and no text (RunnerJNILib.java in the runtime makes up the 404). The script treats a 404 without the shop's text as "no connection" and tries again.
- Android may close an app opened in the first seconds after an emulator has booted (its screen is made anew, and GameMaker's runner then ends itself). Open it again.
- Android blocks plain http, also to the same computer. `tools/windows/apk.ps1` allows it for the demo; a real game uses https.
- HTML5: opening a page works only right when a button is pressed.
- The two test servers keep changed prices until they stop.

## Open

- A run with each real service, and one real payment. It needs the developer's own account.
- The stand-ins follow the documents. Where those were unclear (Coinbase's key kind, networks and fees; NOWPayments' list signing), the adapters accept both forms.
