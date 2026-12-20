// The self-test. It talks to server/test/game_test.mjs on this computer (pretend money), over real HTTP.
#macro TEST_SHOP "http://127.0.0.1:8787"
#macro TEST_BANK "http://127.0.0.1:8788"
#macro TEST_BAD ("http://127.0.0.1:8789/" + obj_demo_test.run + "-")

function test_create()
{
    run = string(floor(frac(date_current_datetime()) * 86400));     // counters of its own on the test server
    passed = 0;
    failed = 0;
    lines = "";
    ended = false;
    step_i = -1;
    step_name = "";
    until = 0;
    after = [];                 // [time, function]
    calls = [];                 // [http id, function]
    player = "";
    items = [];
    data = {};                  // of the step that runs
    bad_i = -1;
    steps = [
        ["amounts", t_amounts], ["addresses", t_addresses], ["before init", t_before], ["init", t_init], ["items", t_items], ["player", t_player], ["buy", t_buy], ["half and rest", t_half],
        ["double", t_double], ["expire", t_expire], ["late", t_late], ["other price", t_wrong_price], ["by hand", t_mark], ["refund", t_refund], ["no message", t_silence], ["price changed", t_price], ["start again", t_again],
        ["others", t_others], ["wrong pass", t_wrong_pass], ["deactivated", t_deactivated], ["gone", t_gone], ["shutdown", t_shutdown], ["twice", t_twice], ["lost answer", t_lost], ["pretend refused", t_refused],
        ["bad answers", t_bad], ["slow", t_slow], ["cut", t_cut], ["error 500", t_error500], ["nobody there", t_nobody], ["watch offline", t_offline], ["code", t_code]];
    t_next();
}

function test_step()
{
    var _now = current_time, _list = after;
    after = [];
    for (var _i = 0; _i < array_length(_list); _i++)
    {
        if (_now >= _list[_i][0]) { var _f = _list[_i][1]; _f(); }
        else array_push(after, _list[_i]);
    }
    if (!ended && _now > until)
    {
        t_ok(false, "took too long");
        t_next();
    }
    if (ended && _now > until && os_browser == browser_not_a_browser) game_end(failed > 0 ? 1 : 0);
}

function test_answer()
{
    if (async_load[? "status"] == 1) return;
    for (var _i = 0; _i < array_length(calls); _i++)
    {
        if (calls[_i][0] != async_load[? "id"]) continue;
        var _f = calls[_i][1];
        array_delete(calls, _i, 1);
        if (_f != undefined) _f(async_load[? "result"]);
        return;
    }
}

function test_draw()
{
    ui_begin(#10202E);
    ui_text(20, 20, "Self-test: " + step_name, 24, c_white);
    ui_text(20, 60, string(passed) + " right, " + string(failed) + " wrong" + (ended ? ". Finished" : ""), 24, failed > 0 ? #FF8A80 : #A5E6C8);
}

function t_log(_text)
{
    show_debug_message("[GMCoinInvoice autotest] " + _text);
    obj_demo_test.lines += _text + "\n";
}
function t_ok(_ok, _text)
{
    if (_ok) obj_demo_test.passed++;
    else { obj_demo_test.failed++; t_log("FAIL " + obj_demo_test.step_name + ": " + _text); }
    return _ok;
}
function t_is(_a, _b, _text) { return t_ok(typeof(_a) == typeof(_b) ? _a == _b : (is_numeric(_a) && is_numeric(_b) && _a == _b), _text + ": " + string(_a) + " instead of " + string(_b)); }

function t_next()
{
    with (obj_demo_test)
    {
        after = [];
        data = {};
        step_i++;
        until = current_time + 40000;
        if (step_i >= array_length(steps)) { t_end(); return; }
        step_name = steps[step_i][0];
        var _f = steps[step_i][1];
        _f();
    }
}

function t_end()
{
    ended = true;
    coininvoice_shutdown();
    until = current_time + 2500;
    t_log("done pass=" + string(passed) + " fail=" + string(failed) + " " + coininvoice_get_version() + " os " + string(os_type) + " " + GM_runtime_version);
    t_log(failed == 0 && passed > 240 ? "RESULT=PASS" : "RESULT=FAIL");
    if (os_browser == browser_not_a_browser)
    {
        var _f = file_text_open_write("gmcoininvoice_autotest_log.txt");
        file_text_write_string(_f, lines);
        file_text_close(_f);
        return;
    }
    var _m = ds_map_create();
    _m[? "Content-Type"] = "text/plain";
    http_request("save?name=gmcoininvoice_autotest_log.txt", "POST", _m, lines);
    ds_map_destroy(_m);
}

/// Runs a function of the test object a little later
function t_after(_ms, _f) { array_push(obj_demo_test.after, [current_time + _ms, method(obj_demo_test.id, _f)]); }

/// Asks one of the test servers something itself
function t_post(_url, _f = undefined)
{
    var _m = ds_map_create(), _id = http_request(_url, "POST", _m, "x");
    ds_map_destroy(_m);
    array_push(obj_demo_test.calls, [_id, _f == undefined ? undefined : method(obj_demo_test.id, _f)]);
}
function t_act(_order, _what) { t_post(string_replace(_order.pay_page, "/pay/", "/do/") + "/" + _what); }

function t_connect(_address = TEST_SHOP, _pass = undefined, _tries = 3, _patience = 25)
{
    var _o = new CoinInvoiceOptions();
    _o.allow_pretend = true;
    _o.check_seconds = 2;
    _o.tries = _tries;
    _o.timeout_seconds = _patience;
    _o.player_pass = _pass == undefined ? obj_demo_test.player : _pass;
    return coininvoice_init(_address, _o);
}
function t_item(_id) { var _l = obj_demo_test.items; for (var _i = 0; _i < array_length(_l); _i++) if (_l[_i].item_id == _id) return _l[_i]; return undefined; }

// ---- without a server

function t_amounts()
{
    var _good = ["0", "1", "12", "0.1", "0.00010370", "00.5", "123456789012345678901234567890.123456789012345678", string_repeat("9", 40)];
    for (var _i = 0; _i < array_length(_good); _i++) t_ok(coininvoice_amount_is_valid(_good[_i]), "an amount: " + _good[_i]);
    var _bad = ["", ".", "1.", ".5", "1.2.3", "-1", "+1", " 1", "1 ", "1e3", "1,5", "NaN", "0x10", string_repeat("9", 41), "0." + string_repeat("1", 41), 1, undefined, [], {}];
    for (var _i = 0; _i < array_length(_bad); _i++) t_ok(!coininvoice_amount_is_valid(_bad[_i]), "no amount: " + string(_bad[_i]));
    var _pairs = [["0.1", "0.10", 0], ["1", "01.000", 0], ["2", "10", -1], ["10", "9.99999", 1], ["0.000000000000000001", "0", 1], ["9007199254740993", "9007199254740992", 1], ["0.00000001", "0.00000002", -1], ["1.1", "1.09", 1], ["0", "0.0", 0], ["123456789012345678901234567890.1", "123456789012345678901234567890.2", -1]];
    for (var _i = 0; _i < array_length(_pairs); _i++)
    {
        var _p = _pairs[_i];
        t_is(coininvoice_amount_compare(_p[0], _p[1]), _p[2], _p[0] + " and " + _p[1]);
        t_is(coininvoice_amount_compare(_p[1], _p[0]), -_p[2], _p[1] + " and " + _p[0]);
    }
    t_ok(coininvoice_amount_compare("1", "x") == undefined, "compare with nonsense");
    t_is(coininvoice_amount_trim("0.00010370"), "0.0001037", "trim");
    t_is(coininvoice_amount_trim("0010.500"), "10.5", "trim both ends");
    t_is(coininvoice_amount_trim("100"), "100", "trim leaves whole zeros");
    t_is(coininvoice_amount_trim("0.000"), "0", "trim zero");
    t_is(coininvoice_amount_trim("abc"), "", "trim nonsense");
    t_next();
}

function t_addresses()
{
    var _good = ["https://shop.example", "https://shop.example:8443/a", "http://localhost", "http://localhost:8787/", "http://127.0.0.1:8787", "http://LOCALHOST:1"];
    for (var _i = 0; _i < array_length(_good); _i++) t_ok(coininvoice_init(_good[_i]), "address " + _good[_i] + ": " + coininvoice_get_last_error());
    var _bad = ["", "shop.example", "http://shop.example", "http://localhost.evil.example", "http://localhost@evil.example", "http://127.0.0.1:80@evil.example/", "http://evil.example/#localhost", "http://evil.example?localhost", "http://localhost\\@evil.example", "ftp://localhost", "https://", "https:// shop.example", "javascript:alert(1)", "https://a\nb", 5, undefined];
    for (var _i = 0; _i < array_length(_bad); _i++) t_ok(!coininvoice_init(_bad[_i]), "no address: " + string(_bad[_i]));
    var _o = new CoinInvoiceOptions();
    _o.allow_pretend = true;
    t_ok(!coininvoice_init("https://shop.example", _o), "pretend money with a server on the internet");
    t_ok(!coininvoice_init("https://localhost.example", _o), "pretend money with a server that only sounds local");
    t_ok(coininvoice_init("http://localhost:1", _o), "pretend money on this computer");
    _o.player_pass = "a b";
    t_ok(!coininvoice_init("http://localhost:1", _o), "a damaged pass");
    t_ok(!coininvoice_init("http://localhost:1", 5), "options that are none");
    var _links = ["bitcoin:abc?amount=1", "BITCOIN:ABC", "lightning:ln1", "ethereum:0x1@1/transfer"], _no = ["", "file:///a", "javascript:alert(1)", "https://a.example", "bitcoin", ":x", "intent://x"];
    for (var _i = 0; _i < array_length(_links); _i++) t_ok(__coininvoice_wallet_link_ok(_links[_i]), "wallet link " + _links[_i]);
    for (var _i = 0; _i < array_length(_no); _i++) t_ok(!__coininvoice_wallet_link_ok(_no[_i]), "no wallet link " + _no[_i]);
    var _w = new CoinInvoiceWay();
    _w.address = "abc";
    t_is(coininvoice_get_qr_text(_w), "abc", "code of an address");
    t_ok(!coininvoice_open_wallet(_w), "no link, no wallet");
    _w.link = "bitcoin:abc";
    t_is(coininvoice_get_qr_text(_w), "bitcoin:abc", "code of a link");
    coininvoice_shutdown();
    t_next();
}

function t_before()
{
    var _f = function(_r) { t_ok(false, "a callback without a server"); };
    t_ok(!coininvoice_is_ready() && !coininvoice_is_online(), "not ready");
    t_ok(!coininvoice_request_items(_f) && !coininvoice_request_player(_f) && !coininvoice_request_owned(_f) && !coininvoice_request_orders(_f), "requests before init");
    t_ok(!coininvoice_request_order("abc", _f) && !coininvoice_finish("abc", _f) && !coininvoice_set_player("a.b") && !coininvoice_unwatch("abc"), "orders before init");
    t_ok(!coininvoice_create(new CoinInvoiceItem(), _f) && !coininvoice_create(undefined, _f) && !coininvoice_create({}, _f), "buy nothing");
    t_ok(!coininvoice_watch(new CoinInvoiceOrder(), _f), "watch before init");
    coininvoice_shutdown();
    coininvoice_shutdown();
    t_is(coininvoice_get_version(), COININVOICE_VERSION, "version");
    t_next();
}

function t_init()
{
    t_ok(t_connect(TEST_SHOP, ""), "init " + coininvoice_get_last_error());
    t_ok(coininvoice_is_ready(), "ready");
    var _i = new CoinInvoiceItem();
    _i.item_id = "hat"; _i.price = "1"; _i.currency = "USD";
    t_ok(!coininvoice_create(_i, undefined), "buy without a player");
    t_ok(string_pos("player", coininvoice_get_last_error()) > 0, "says why");
    t_ok(!coininvoice_request_items("x"), "a callback that is none");
    t_ok(!coininvoice_request_order("../x", undefined) && !coininvoice_request_order("", undefined) && !coininvoice_request_order(5, undefined), "ids that are none");
    t_ok(!coininvoice_watch({}, function(_o) { }), "watch something else");
    t_is(instance_number(obj_coininvoice), 1, "one listener");
    t_next();
}

// ---- with the shop

function t_items()
{
    coininvoice_request_items(function(_r)
    {
        if (!t_ok(_r.ok, "items: " + _r.message + " (is server/test/game_test.mjs running?)")) { t_next(); return; }
        t_is(array_length(_r.items), 3, "three items");
        items = _r.items;
        var _hat = t_item("hat");
        t_ok(_hat != undefined && _hat.title == "Wizard hat" && _hat.price == "2.50" && is_string(_hat.price) && _hat.currency == "USD", "the hat: " + json_stringify(_hat));
        t_ok(coininvoice_is_online() && _r.http_code == 200 && _r.error == CoinInvoiceError.None, "online");
        t_next();
    });
}

function t_player()
{
    coininvoice_request_player(function(_r)
    {
        t_ok(_r.ok && string_length(_r.player_pass) > 40, "a guest: " + _r.message);
        player = _r.player_pass;
        coininvoice_request_owned(function(_s) { t_ok(_s.ok && array_length(_s.owned) == 0, "owns nothing: " + _s.message); t_next(); });
    });
}

/// Orders the item, does something at the pretend service and collects every state the watch tells
function t_story(_id, _acts, _done)
{
    data = { acts: _acts, states: [], last: undefined, done: method(obj_demo_test.id, _done), at: 0 };
    return coininvoice_create(t_item(_id), function(_r)
    {
        if (!t_ok(_r.ok, "order: " + _r.message)) { t_next(); return; }
        data.last = _r.order;
        data.first = _r.order;
        t_ok(coininvoice_watch(_r.order, function(_o)
        {
            data.last = _o;
            array_push(data.states, _o.state);
            if (data.at < array_length(data.acts)) { t_act(data.first, data.acts[data.at]); data.at++; }
            else if (coininvoice_is_over(_o)) { var _f = data.done; _f(_o); }
        }), "watch");
        t_act(data.first, data.acts[data.at]);
        data.at++;
    });
}
function t_ends(_id, _act, _state, _reason)
{
    data_state = _state;
    data_reason = _reason;
    t_story(_id, [_act], function(_o)
    {
        t_ok(_o.state == data_state && _o.reason == data_reason, "ended as " + string(_o.state) + " " + _o.reason + ", not " + string(data_state) + " " + data_reason);
        t_ok(_o.pay_page == "" && array_length(_o.ways) == 0 && coininvoice_get_seconds_left(_o) == 0 && !coininvoice_open_page(_o), "nothing to pay on any more");
        t_next();
    });
}

function t_buy()
{
    t_story("hat", ["pay"], function(_o)
    {
        var _f = data.first;
        t_ok(_f.state == CoinInvoiceState.Waiting && _f.item_id == "hat" && _f.price == "2.50" && _f.currency == "USD" && _f.pretend && !_f.finished, "the order: " + json_stringify(_f));
        t_is(array_length(_f.ways), 2, "two ways");
        t_is(_f.ways[0].coin, "FAKEBTC", "coin");
        t_is(_f.ways[0].amount, "0.00002593", "amount, exact");
        t_is(_f.ways[1].amount, "2.500000000000000003", "18 places, exact");
        t_is(_f.ways[1].due, "2.500000000000000003", "due, exact");
        t_ok(string_pos("NOT-A-REAL-ADDRESS", _f.ways[0].address) > 0 && coininvoice_get_qr_text(_f.ways[0]) == _f.ways[0].address, "a pretend address");
        t_ok(string_pos("http://127.0.0.1:8788/pay/", _f.pay_page) == 1, "page " + _f.pay_page);
        t_is(_o.state, CoinInvoiceState.Paid, "paid");
        t_ok(array_length(data.states) <= 2 && data.states[array_length(data.states) - 1] == CoinInvoiceState.Paid, "told once: " + string(data.states));
        t_ok(!coininvoice_unwatch(_o.order_id), "the watch has ended by itself");
        coininvoice_finish(_o.order_id, function(_r)
        {
            t_ok(_r.ok && _r.first && _r.order.finished, "finished, first time: " + _r.message);
            coininvoice_finish(_r.order.order_id, function(_s)
            {
                t_ok(_s.ok && !_s.first, "finished, second time");
                coininvoice_request_owned(function(_q) { t_ok(_q.ok && array_length(_q.owned) == 1 && _q.owned[0].what == "hat" && _q.owned[0].amount == 1, "owns one hat: " + json_stringify(_q.owned)); t_next(); });
            });
        });
    });
    // the clock of an order
    var _o = new CoinInvoiceOrder();
    _o.__ends = get_timer() / 1000000 + 605;
    t_is(coininvoice_get_time_text(_o), "10:05", "time left");
    _o.__ends = get_timer() / 1000000 + 59.5;
    t_is(coininvoice_get_time_text(_o), "1:00", "rounded up");
    _o.__ends = 0;
    t_is(coininvoice_get_time_text(_o), "0:00", "never below 0");
}

function t_half()
{
    t_story("gems_small", ["pay_half", "pay_rest"], function(_o)
    {
        t_is(data.states[0], CoinInvoiceState.Underpaid, "half is too little");
        t_is(_o.state, CoinInvoiceState.Paid, "the rest makes it paid");
        coininvoice_request_owned(function(_r)
        {
            var _n = 0;
            for (var _i = 0; _i < array_length(_r.owned); _i++) if (_r.owned[_i].what == "gems") _n = _r.owned[_i].amount;
            t_is(_n, 100, "gems given once");
            t_next();
        });
    });
}
function t_double() { t_ends("hat", "pay_double", CoinInvoiceState.Paid, "overpaid"); }
function t_expire() { t_ends("hat", "expire", CoinInvoiceState.Expired, ""); }
function t_late() { t_ends("hat", "pay_late", CoinInvoiceState.Review, "late"); }
function t_wrong_price() { t_ends("hat", "wrong_price", CoinInvoiceState.Review, "price"); }
function t_mark() { t_ends("hat", "mark", CoinInvoiceState.Review, "marked"); }
function t_refund() { t_ends("hat", "refund", CoinInvoiceState.Refunded, ""); }

/// The service's messages get lost: the shop asks by itself
function t_silence()
{
    t_post(TEST_BANK + "/silence/on", function(_t)
    {
        t_story("hat", ["pay"], function(_o) { t_is(_o.state, CoinInvoiceState.Paid, "paid without a message"); t_post(TEST_BANK + "/silence/off", function(_t) { t_next(); }); });
    });
}

function t_price()
{
    t_post(TEST_BANK + "/price/gems_big/12.50", function(_t)
    {
        coininvoice_create(t_item("gems_big"), function(_r)
        {
            t_ok(!_r.ok && _r.error == CoinInvoiceError.PriceChanged && _r.http_code == 409 && _r.order == undefined, "the old price: " + string(_r.error) + " " + _r.message);
            if (!t_ok(_r.item != undefined && _r.item.price == "12.50" && _r.item.item_id == "gems_big", "the new price comes back")) { t_next(); return; }
            coininvoice_create(_r.item, function(_s)
            {
                t_ok(_s.ok && _s.order.price == "12.50", "bought at the new price: " + _s.message);
                t_post(TEST_BANK + "/price/gems_big/9.99", function(_t) { t_next(); });
            });
        });
    });
}

/// The game is closed with an open order, the payment comes, the game starts again
function t_again()
{
    coininvoice_create(t_item("hat"), function(_r)
    {
        if (!t_ok(_r.ok, "order")) { t_next(); return; }
        data.one = _r.order;
        t_act(_r.order, "pay");
        coininvoice_shutdown();
        t_ok(!coininvoice_is_ready() && !instance_exists(obj_coininvoice), "closed");
        t_after(2500, function()
        {
            t_ok(t_connect(), "started again");
            coininvoice_request_orders(function(_r)
            {
                var _found = undefined, _finished = 0;
                for (var _i = 0; _i < array_length(_r.orders); _i++) { if (_r.orders[_i].order_id == data.one.order_id) _found = _r.orders[_i]; if (_r.orders[_i].finished) _finished++; }
                t_ok(_found != undefined && _found.state == CoinInvoiceState.Paid, "paid while the game was closed");
                t_is(_finished, 0, "finished orders are not listed");
                coininvoice_request_order(data.one.order_id, function(_s) { t_ok(_s.ok && _s.order.state == CoinInvoiceState.Paid, "asked for one order"); t_next(); });
            });
        });
    });
}

function t_others()
{
    coininvoice_create(t_item("hat"), function(_r)
    {
        if (!t_ok(_r.ok, "order")) { t_next(); return; }
        data.one = _r.order;
        coininvoice_request_player(function(_p)
        {
            t_ok(_p.ok && _p.player_pass != player, "another guest");
            coininvoice_request_order(data.one.order_id, function(_s)
            {
                t_ok(!_s.ok && _s.error == CoinInvoiceError.NoOrder && _s.order == undefined, "another player's order: " + _s.message);
                coininvoice_watch(data.one, function(_o) { t_ok(false, "news about another player's order"); });
                t_after(3500, function()
                {
                    t_ok(!coininvoice_unwatch(data.one.order_id), "such a watch ends");
                    t_ok(coininvoice_set_player(player) && !coininvoice_set_player("a b") && !coininvoice_set_player(5), "back to the first player");
                    t_next();
                });
            });
        });
    });
}

function t_wrong_pass()
{
    t_connect(TEST_SHOP, "nobody.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    coininvoice_request_orders(function(_r) { t_ok(!_r.ok && _r.error == CoinInvoiceError.NoPlayer && _r.http_code == 401, "a made-up pass: " + string(_r.http_code) + " " + _r.message); t_connect(); t_next(); });
}

function t_deactivated()
{
    instance_deactivate_all(true);
    t_is(instance_number(obj_coininvoice), 0, "the listener is asleep");
    coininvoice_request_items(function(_r) { t_ok(_r.ok, "it woke up for a request"); t_is(instance_number(obj_coininvoice), 1, "still one listener"); t_next(); });
}

function t_gone()
{
    var _i = instance_create_depth(0, 0, 0, obj_demo_nothing);
    with (_i) coininvoice_request_items(function(_r) { t_ok(false, "a callback into an instance that is gone"); });
    instance_destroy(_i);
    with (instance_create_depth(0, 0, 0, obj_demo_nothing)) { seen = false; coininvoice_request_items(function(_r) { seen = true; t_ok(_r.ok && object_index == obj_demo_nothing, "a callback runs in its own instance"); instance_destroy(); }); }
    data.s = { hits: 0 };
    coininvoice_request_items(method(data.s, function(_r) { hits++; }));
    t_after(1500, function() { t_is(data.s.hits, 1, "a callback of a struct"); t_is(instance_number(obj_demo_nothing), 0, "both gone"); t_next(); });
}

function t_shutdown()
{
    coininvoice_request_items(function(_r) { t_ok(false, "a callback after shutdown"); });
    coininvoice_shutdown();
    t_connect();
    data.hits = 0;
    coininvoice_request_items(function(_r) { data.hits++; coininvoice_shutdown(); });
    coininvoice_request_items(function(_r) { data.hits++; coininvoice_shutdown(); });
    t_after(1800, function() { t_is(data.hits, 1, "shutdown inside a callback ends the other request"); t_ok(!coininvoice_is_ready(), "down"); t_connect(); t_next(); });
}

/// Two purchases of the same thing are two orders, and two watches of one order are one
function t_twice()
{
    data.ids = [];
    var _f = function(_r) { if (t_ok(_r.ok, "order")) array_push(data.ids, _r.order); if (array_length(data.ids) == 2) { t_ok(data.ids[0].order_id != data.ids[1].order_id, "two orders"); data.old = 0; data.fresh = 0; coininvoice_watch(data.ids[0], function(_o) { data.old++; }); coininvoice_watch(data.ids[0], function(_o) { data.fresh++; }); t_act(data.ids[0], "expire"); t_after(4500, function() { t_ok(data.old == 0 && data.fresh == 1, "the second watch takes over: " + string(data.old) + " " + string(data.fresh)); t_next(); }); } };
    coininvoice_create(t_item("hat"), _f);
    coininvoice_create(t_item("hat"), _f);
}

/// The order is made but its answer gets lost: asking again must not make another one
function t_lost()
{
    coininvoice_request_player(function(_p)
    {
        data.pass = _p.player_pass;
        t_connect(TEST_BAD + "lost", data.pass);
        coininvoice_create(t_item("hat"), function(_r)
        {
            t_ok(_r.ok, "the second answer arrives: " + _r.message);
            t_connect(TEST_SHOP, data.pass);
            coininvoice_request_orders(function(_s) { t_is(array_length(_s.orders), 1, "one order only"); t_connect(); t_next(); });
        });
    });
}

/// Pretend money without allow_pretend: a finished game
function t_refused()
{
    var _o = new CoinInvoiceOptions();
    _o.player_pass = player;
    coininvoice_init(TEST_SHOP, _o);
    coininvoice_request_items(function(_r)
    {
        t_ok(!_r.ok && _r.error == CoinInvoiceError.PretendRefused && array_length(_r.items) == 0, "a pretend shop");
        coininvoice_create(t_item("hat"), function(_s)
        {
            t_ok(!_s.ok && _s.error == CoinInvoiceError.PretendRefused && _s.order == undefined, "a pretend order");
            coininvoice_request_orders(function(_q) { t_ok(!_q.ok && _q.error == CoinInvoiceError.PretendRefused && array_length(_q.orders) == 0, "pretend orders"); t_connect(); t_next(); });
        });
    });
}

// ---- wrong answers: kind of answer, and the error it must give (undefined: it is fine)
function t_bad()
{
    static _kinds = [["good", undefined], ["broken", 0], ["html", 0], ["nothing", 2], ["list", 0], ["number", 0], ["nulls", 0], ["otheritem", 0], ["otherprice", 0], ["othercurrency", 0], ["priceasnumber", 0], ["amountasnumber", 0], ["dueempty", 0], ["exponent", 0], ["noaddress", 0], ["badstate", 0],
        ["nopay", 0], ["script", 0], ["plainhttp", 0], ["tricky", 0], ["space", 0], ["badlink", undefined], ["goodlink", undefined], ["real", undefined], ["localreal", 0], ["unmarked", undefined], ["unicode", undefined], ["huge", 0], ["badid", 0], ["time", 0], ["no_such_kind", 1]];
    bad_i++;
    if (bad_i >= array_length(_kinds)) { t_bad_more(); return; }
    bad_kind = _kinds[bad_i][0];
    bad_want = _kinds[bad_i][1];
    until = current_time + 40000;
    t_connect(TEST_BAD + bad_kind);
    coininvoice_create(t_item("hat"), function(_r)
    {
        if (bad_want == undefined)
        {
            t_ok(_r.ok && _r.order != undefined, bad_kind + " is fine: " + _r.message);
            if (_r.ok && bad_kind == "badlink") t_is(_r.order.ways[0].link, "", "a strange link is left out");
            if (_r.ok && bad_kind == "goodlink") t_is(coininvoice_get_qr_text(_r.order.ways[0]), "bitcoin:abc?amount=0.1", "a wallet link stays");
            if (_r.ok && bad_kind == "real") t_ok(!_r.order.pretend && _r.order.pay_page == "https://pay.example/x", "a real order");
            if (_r.ok && bad_kind == "unmarked") t_ok(_r.order.pretend, "no mark counts as pretend");
            if (_r.ok && bad_kind == "unicode") t_is(_r.order.title, "Sombrero " + chr($F1) + " " + chr($20BF) + " " + chr($5E3D), "letters of other languages");
        }
        else t_ok(!_r.ok && _r.error == [CoinInvoiceError.BadAnswer, CoinInvoiceError.Server, CoinInvoiceError.Network][bad_want] && _r.order == undefined && _r.message != "", bad_kind + " gives " + string(_r.error) + " " + _r.message);
        t_bad();
    });
}

function t_bad_more()
{
    t_connect(TEST_BAD + "nulls");
    coininvoice_request_items(function(_r)
    {
        t_ok(_r.error == CoinInvoiceError.PretendRefused || _r.error == CoinInvoiceError.BadAnswer, "no items");
        coininvoice_request_orders(function(_r) { t_ok(_r.error == CoinInvoiceError.BadAnswer, "no orders"); coininvoice_request_owned(function(_r) { t_ok(_r.error == CoinInvoiceError.BadAnswer, "nothing owned"); coininvoice_request_player(function(_r) { t_ok(_r.error == CoinInvoiceError.BadAnswer && _r.player_pass == "", "no pass"); t_bad_other(); }); }); });
    });
}
function t_bad_other()
{
    t_connect(TEST_BAD + "otherorder");
    coininvoice_request_order("00000000-0000-4000-8000-000000000000", function(_r) { t_ok(_r.error == CoinInvoiceError.BadAnswer, "another order came back: " + _r.message); t_connect(); t_next(); });
}

function t_slow()
{
    t_connect(TEST_BAD + "slow", undefined, 1, 1.5);
    data.start = current_time;
    coininvoice_request_order("abc", function(_r) { t_ok(_r.error == CoinInvoiceError.Timeout && !coininvoice_is_online(), "no answer in time: " + string(_r.error)); t_ok(current_time - data.start < 6000, "soon enough"); t_connect(); t_next(); });
}

function t_count(_kind, _f) { t_post("http://127.0.0.1:8789/count/" + obj_demo_test.run + "-" + _kind, _f); }

function t_cut()
{
    t_connect(TEST_BAD + "cut", undefined, 2, 3);
    coininvoice_request_order("abc", function(_r)
    {
        t_ok((_r.error == CoinInvoiceError.Network || _r.error == CoinInvoiceError.Timeout) && _r.http_code == 0 && !coininvoice_is_online(), "a cut connection: " + string(_r.error) + " " + string(_r.http_code));
        t_count("cut", function(_t) { var _n = json_parse(_t).asked; t_ok(_n >= 2, "tried twice or more (some systems try again by themselves): " + string(_n)); t_connect(); t_next(); });
    });
}

function t_error500()
{
    t_connect(TEST_BAD + "error500", undefined, 2);
    coininvoice_request_order("abc", function(_r) { t_ok(_r.error == CoinInvoiceError.Server && _r.http_code == 500, "the server's own mistake: " + string(_r.error) + " " + string(_r.http_code)); t_count("error500", function(_t) { t_is(json_parse(_t).asked, 2, "tried twice"); t_connect(); t_next(); }); });
}

function t_nobody()
{
    t_connect("http://127.0.0.1:8799", undefined, 1, 8);
    coininvoice_request_items(function(_r) { t_ok(!_r.ok && (_r.error == CoinInvoiceError.Network || _r.error == CoinInvoiceError.Timeout), "nobody there: " + string(_r.error)); t_connect(); t_next(); });
}

/// A watch goes on while the server is away
function t_offline()
{
    coininvoice_create(t_item("hat"), function(_r)
    {
        if (!t_ok(_r.ok, "order")) { t_next(); return; }
        data.one = _r.order;
        data.news = 0;
        coininvoice_watch(_r.order, function(_o) { data.news++; data.last = _o; });
        global.__coininvoice_data.patience = 2;                     // some systems don't tell that a line was cut
        global.__coininvoice_data.address = TEST_BAD + "cut_again";       // the line goes dead
        t_act(_r.order, "pay");
        t_after(6000, function()
        {
            t_is(data.news, 0, "no news without a line");
            t_ok(!coininvoice_is_online(), "offline");
            global.__coininvoice_data.address = TEST_SHOP;
            t_after(11000, function() { t_ok(data.news == 1 && data.last.state == CoinInvoiceState.Paid && coininvoice_is_online(), "the news comes when the line is back: " + string(data.news)); t_next(); });
        });
    });
}

function t_code()
{
    var _code = qrcode_create("bitcoin:bc1qexampleexampleexampleexampleexample?amount=0.00002593");
    t_ok(_code != undefined, "a QR code for a wallet");
    coininvoice_create(t_item("hat"), function(_r) { if (t_ok(_r.ok, "order: " + string(_r.error) + " " + _r.message)) t_ok(qrcode_create(coininvoice_get_qr_text(_r.order.ways[1])) != undefined, "a QR code for an order"); t_next(); });
}
