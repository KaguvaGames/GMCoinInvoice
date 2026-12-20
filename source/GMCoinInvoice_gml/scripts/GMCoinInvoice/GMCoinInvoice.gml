// GMCoinInvoice: buying things in a game with cryptocurrency, through the developer's own server (folder "server").
// The game holds no wallet, no seed phrase and no key of a payment service, and it can't send money. It asks the server for an
// invoice, shows it, and hears from the server when it is paid. Every amount is text and is never turned into a number.

#macro COININVOICE_VERSION "1.0.0"

/// What an order is doing. Review: money came, but not as agreed (too late, too little, another coin); the shop's owner decides.
enum CoinInvoiceState { Creating, Waiting, Underpaid, Confirming, Paid, Expired, Failed, Review, Refunded }

/// Why a request didn't work
enum CoinInvoiceError { None, NotReady, BadArgument, Network, Timeout, BadAnswer, NoPlayer, PriceChanged, NoItem, TooManyOrders, ServiceDown, NoOrder, NotPaid, PretendRefused, Server }

global.__coininvoice_data = undefined;
global.__coininvoice_problem = "";
global.__coininvoice_count = 0;

/// Settings for coininvoice_init
function CoinInvoiceOptions() constructor
{
    player_pass = "";        // who buys: what coininvoice_request_player gave, or your own log-in server
    allow_pretend = false;   // true: take orders with pretend money. Works only with a server on this computer (localhost)
    check_seconds = 4;       // how often a watched order is asked for, 2 at least
    timeout_seconds = 25;    // how long to wait for an answer
    tries = 3;               // how often to try when there is no connection
}

/// What a callback gets. Only the fields of that request are filled in
function CoinInvoiceResult() constructor
{
    ok = false;
    error = CoinInvoiceError.None;
    message = "";            // for a log, not for players
    http_code = 0;
    items = [];              // coininvoice_request_items: array of CoinInvoiceItem
    item = undefined;        // coininvoice_create with PriceChanged: the item with its new price
    order = undefined;       // a CoinInvoiceOrder
    orders = [];
    owned = [];              // array of { what, amount }
    player_pass = "";
    first = false;           // coininvoice_finish: true the first time only
}

/// Something for sale
function CoinInvoiceItem() constructor
{
    item_id = "";
    title = "";
    details = "";
    price = "";              // text, such as "4.99"
    currency = "";           // "USD", "EUR", "USDC"...
}

/// One way to pay an order: a coin on a network
function CoinInvoiceWay() constructor
{
    way_id = "";
    coin = "";
    network = "";            // show it: coins sent on another network can be lost
    address = "";
    link = "";               // for a wallet app, such as "bitcoin:...", or ""
    amount = "";             // the whole price in this coin
    due = "";                // what is still to pay
}

/// An order as the server sees it
function CoinInvoiceOrder() constructor
{
    order_id = "";
    item_id = "";
    title = "";
    price = "";
    currency = "";
    state = CoinInvoiceState.Waiting;
    reason = "";             // with Paid: "overpaid"; with Review: "underpaid", "late", "coin", "price", "marked", "failed"
    pay_page = "";           // the service's payment page, while the order is open
    ways = [];               // array of CoinInvoiceWay. Empty when the service takes payments on its page only
    finished = false;
    pretend = false;
    __ends = 0;
}

// ---- start and end

/// Connects to your shop server. The address must start with https://, only localhost may use http://
/// @param {String} _address  such as "https://shop.example.com"
/// @param {Struct.CoinInvoiceOptions} _options
/// @returns {Bool} false: see coininvoice_get_last_error
function coininvoice_init(_address, _options = undefined)
{
    if (_options == undefined) _options = new CoinInvoiceOptions();
    if (!is_string(_address) || !__coininvoice_address_ok(_address)) return __coininvoice_fail("the address must be https://..., or http://localhost for tests");
    if (!is_struct(_options)) return __coininvoice_fail("the options must be a CoinInvoiceOptions");
    var _local = __coininvoice_is_local(_address);
    if (_options.allow_pretend && !_local) return __coininvoice_fail("allow_pretend works with a server on this computer only: a finished game must not have it");
    if (!is_string(_options.player_pass) || (_options.player_pass != "" && !__coininvoice_pass_ok(_options.player_pass))) return __coininvoice_fail("player_pass is damaged");
    coininvoice_shutdown();
    while (string_char_at(_address, string_length(_address)) == "/") _address = string_delete(_address, string_length(_address), 1);
    var _d = {
        address: _address, pass: _options.player_pass, pretend: _options.allow_pretend && _local,
        pause: max(2, _options.check_seconds), patience: max(1, _options.timeout_seconds), tries: clamp(_options.tries, 1, 10),
        requests: [], watches: [], online: true, source: undefined
    };
    global.__coininvoice_data = _d;
    _d.source = time_source_create(time_source_global, 0.25, time_source_units_seconds, __coininvoice_tick, [], -1);
    time_source_start(_d.source);
    __coininvoice_keep_object();
    return true;
}

/// Stops everything. No callback comes after this. Orders stay on the server
function coininvoice_shutdown()
{
    var _d = global.__coininvoice_data;
    if (_d == undefined) return;
    time_source_stop(_d.source);
    time_source_destroy(_d.source);
    global.__coininvoice_data = undefined;
    instance_activate_object(obj_coininvoice);
    instance_destroy(obj_coininvoice);
}

/// @returns {Bool}
function coininvoice_is_ready() { return global.__coininvoice_data != undefined; }

/// False after a request got no answer, until one does
/// @returns {Bool}
function coininvoice_is_online() { return global.__coininvoice_data != undefined && global.__coininvoice_data.online; }

/// What was wrong with the last call that returned false
/// @returns {String}
function coininvoice_get_last_error() { return global.__coininvoice_problem; }

/// @returns {String}
function coininvoice_get_version() { return COININVOICE_VERSION; }

/// Who buys from now on. Watches of the player before end here
/// @param {String} _pass
/// @returns {Bool}
function coininvoice_set_player(_pass)
{
    var _d = global.__coininvoice_data;
    if (_d == undefined) return __coininvoice_fail("call coininvoice_init first");
    if (!is_string(_pass) || (_pass != "" && !__coininvoice_pass_ok(_pass))) return __coininvoice_fail("the pass is damaged");
    if (_d.pass != _pass) _d.watches = [];
    _d.pass = _pass;
    return true;
}

// ---- requests. Each calls _callback(result) once, with a CoinInvoiceResult

/// Asks the server for a new guest player. Save result.player_pass: whoever has it owns what this player bought, and a lost one is gone.
/// The pass is used at once, no coininvoice_set_player needed. A game with a log-in of its own gets the pass there instead
/// @param {Function} _callback
/// @returns {Bool}
function coininvoice_request_player(_callback) { return __coininvoice_ask("POST", "/shop/player", "{}", "player", _callback, false); }

/// What is for sale: result.items
/// @param {Function} _callback
/// @returns {Bool}
function coininvoice_request_items(_callback) { return __coininvoice_ask("GET", "/shop/items", "", "items", _callback, false); }

/// What this player owns, counted by the server: result.owned
/// @param {Function} _callback
/// @returns {Bool}
function coininvoice_request_owned(_callback) { return __coininvoice_ask("GET", "/shop/owned", "", "owned", _callback, true); }

/// Makes an order for an item as the player saw it: result.order. When the price has changed meanwhile, nothing is ordered,
/// result.error is PriceChanged and result.item has the new price: show it and let the player decide again
/// @param {Struct.CoinInvoiceItem} _item  from coininvoice_request_items
/// @param {Function} _callback
/// @returns {Bool}
function coininvoice_create(_item, _callback)
{
    if (!is_struct(_item) || !is_string(_item[$ "item_id"]) || !coininvoice_amount_is_valid(_item[$ "price"]) || !is_string(_item[$ "currency"])) return __coininvoice_fail("not an item of the shop");
    // a number of its own for this purchase: when the answer gets lost, asking again gives the same order and not a second one
    global.__coininvoice_count++;
    var _once = md5_string_utf8(string_format(date_current_datetime(), 1, 10) + ":" + string(get_timer()) + ":" + string(current_time) + ":" + string(global.__coininvoice_count) + ":" + string(irandom(1000000000)));
    return __coininvoice_ask("POST", "/shop/orders", json_stringify({ item_id: _item.item_id, price: _item.price, currency: _item.currency, request_id: _once }), "create", _callback, true, _item);
}

/// One order as it is now: result.order
/// @param {String} _order_id
/// @param {Function} _callback
/// @returns {Bool}
function coininvoice_request_order(_order_id, _callback)
{
    if (!__coininvoice_id_ok(_order_id)) return __coininvoice_fail("not an order's id");
    return __coininvoice_ask("GET", "/shop/orders/" + _order_id, "", "order", _callback, true);
}

/// Orders that are open, paid but not finished, or in review: result.orders. Ask when the game starts: a payment may have come
/// while it was closed
/// @param {Function} _callback
/// @returns {Bool}
function coininvoice_request_orders(_callback) { return __coininvoice_ask("GET", "/shop/orders", "", "orders", _callback, true); }

/// Says that the game has shown or given a paid order, so it is not listed again. result.first is true one time only
/// @param {String} _order_id
/// @param {Function} _callback
/// @returns {Bool}
function coininvoice_finish(_order_id, _callback = undefined)
{
    if (!__coininvoice_id_ok(_order_id)) return __coininvoice_fail("not an order's id");
    return __coininvoice_ask("POST", "/shop/orders/" + _order_id + "/finish", "{}", "finish", _callback, true);
}

/// Follows an order: calls _callback(order) each time something about it changed, the last time when it is over.
/// It goes on through lost connections. Watching one order twice replaces the callback
/// @param {Struct.CoinInvoiceOrder} _order
/// @param {Function} _callback
/// @returns {Bool}
function coininvoice_watch(_order, _callback)
{
    var _d = global.__coininvoice_data;
    if (_d == undefined) return __coininvoice_fail("call coininvoice_init first");
    if (!is_instanceof(_order, CoinInvoiceOrder) || !is_callable(_callback)) return __coininvoice_fail("an order and a function are needed");
    coininvoice_unwatch(_order.order_id);
    array_push(_d.watches, { order_id: _order.order_id, callback: _callback, last: __coininvoice_mark(_order), next_at: __coininvoice_now() + _d.pause, busy: false, misses: 0, ended: false });
    return true;
}

/// Stops following an order. The order itself goes on, and a payment still counts
/// @param {String} _order_id
/// @returns {Bool} true when it was watched
function coininvoice_unwatch(_order_id)
{
    var _d = global.__coininvoice_data;
    if (_d == undefined) return false;
    for (var _i = 0; _i < array_length(_d.watches); _i++)
    {
        if (_d.watches[_i].order_id == _order_id)
        {
            _d.watches[_i].ended = true;
            array_delete(_d.watches, _i, 1);
            return true;
        }
    }
    return false;
}

// ---- about an order

/// True when nothing more is to pay here: paid, expired, failed, in review or refunded
/// @param {Struct.CoinInvoiceOrder} _order
/// @returns {Bool}
function coininvoice_is_over(_order)
{
    var _s = _order.state;
    return !(_s == CoinInvoiceState.Creating || _s == CoinInvoiceState.Waiting || _s == CoinInvoiceState.Underpaid || _s == CoinInvoiceState.Confirming);
}

/// Whole seconds until the invoice ends, 0 when it is over
/// @param {Struct.CoinInvoiceOrder} _order
/// @returns {Real}
function coininvoice_get_seconds_left(_order)
{
    if (coininvoice_is_over(_order)) return 0;
    return max(0, ceil(_order.__ends - __coininvoice_now()));
}

/// The same as text: "14:05"
/// @param {Struct.CoinInvoiceOrder} _order
/// @returns {String}
function coininvoice_get_time_text(_order)
{
    var _s = coininvoice_get_seconds_left(_order), _m = _s div 60, _r = _s mod 60;
    return string(_m) + ":" + (_r < 10 ? "0" : "") + string(_r);
}

/// What to put into a QR code for a wallet: the link with the amount when there is one, or the address alone. With an address alone the
/// player types the amount, so show it
/// @param {Struct.CoinInvoiceWay} _way
/// @returns {String}
function coininvoice_get_qr_text(_way) { return _way.link != "" ? _way.link : _way.address; }

/// Opens the service's payment page in the browser. In a web game call it right in the press of a button, or the browser blocks it
/// @param {Struct.CoinInvoiceOrder} _order
/// @returns {Bool}
function coininvoice_open_page(_order)
{
    if (_order.pay_page == "") return __coininvoice_fail("this order has no page to pay on");
    if (os_browser != browser_not_a_browser) url_open_ext(_order.pay_page, "_blank");
    else url_open(_order.pay_page);
    return true;
}

/// Opens a wallet app on this device with the address and the amount filled in. False when this way has no link
/// @param {Struct.CoinInvoiceWay} _way
/// @returns {Bool}
function coininvoice_open_wallet(_way)
{
    if (!__coininvoice_wallet_link_ok(_way.link)) return __coininvoice_fail("no wallet link");
    url_open(_way.link);
    return true;
}

// ---- amounts as text

/// True for text such as "12" or "0.00012345". No sign, no exponent, no spaces, at most 40 digits on each side
/// @param {Any} _amount
/// @returns {Bool}
function coininvoice_amount_is_valid(_amount)
{
    if (!is_string(_amount)) return false;
    var _n = string_length(_amount), _point = 0;
    if (_n < 1 || _n > 81) return false;
    for (var _i = 1; _i <= _n; _i++)
    {
        var _c = string_ord_at(_amount, _i);
        if (_c == 46)
        {
            if (_point > 0) return false;
            _point = _i;
        }
        else if (_c < 48 || _c > 57) return false;
    }
    if (_point == 0) return _n <= 40;
    return _point > 1 && _point < _n && _point <= 41 && _n - _point <= 40;
}

/// Compares two amounts exactly: -1, 0 or 1. undefined when one is no amount
/// @param {String} _a
/// @param {String} _b
/// @returns {Real}
function coininvoice_amount_compare(_a, _b)
{
    if (!coininvoice_amount_is_valid(_a) || !coininvoice_amount_is_valid(_b)) return undefined;
    var _p = __coininvoice_amount_parts(_a), _q = __coininvoice_amount_parts(_b);
    var _i1 = _p[0], _f1 = _p[1], _i2 = _q[0], _f2 = _q[1];
    if (string_length(_i1) != string_length(_i2)) return string_length(_i1) < string_length(_i2) ? -1 : 1;
    var _n = max(string_length(_f1), string_length(_f2));
    _f1 += string_repeat("0", _n - string_length(_f1));
    _f2 += string_repeat("0", _n - string_length(_f2));
    var _s1 = _i1 + _f1, _s2 = _i2 + _f2;
    for (var _i = 1; _i <= string_length(_s1); _i++)
    {
        var _x = string_ord_at(_s1, _i), _y = string_ord_at(_s2, _i);
        if (_x != _y) return _x < _y ? -1 : 1;
    }
    return 0;
}

/// The same amount without zeros that say nothing: "0.00010370" gives "0.0001037"
/// @param {String} _amount
/// @returns {String}
function coininvoice_amount_trim(_amount)
{
    if (!coininvoice_amount_is_valid(_amount)) return "";
    var _p = __coininvoice_amount_parts(_amount);
    return _p[0] + (_p[1] != "" ? "." + _p[1] : "");
}

// ---- inside

function __coininvoice_amount_parts(_t)
{
    var _point = string_pos(".", _t), _i = _point > 0 ? string_copy(_t, 1, _point - 1) : _t, _f = _point > 0 ? string_delete(_t, 1, _point) : "";
    var _k = 1;
    while (_k < string_length(_i) && string_char_at(_i, _k) == "0") _k++;
    _i = string_delete(_i, 1, _k - 1);
    _k = string_length(_f);
    while (_k > 0 && string_char_at(_f, _k) == "0") _k--;
    return [_i, string_copy(_f, 1, _k)];
}

function __coininvoice_fail(_text)
{
    global.__coininvoice_problem = _text;
    return false;
}

function __coininvoice_now() { return get_timer() / 1000000; }

/// The host of an address, "" when there is something odd in it
function __coininvoice_host(_url)
{
    var _a = string_pos("://", _url);
    if (_a == 0) return "";
    var _rest = string_delete(_url, 1, _a + 2), _n = string_length(_rest), _host = "";
    for (var _i = 1; _i <= _n; _i++)
    {
        var _c = string_char_at(_rest, _i);
        if (_c == "/" || _c == "?" || _c == "#") break;
        _host += _c;
    }
    if (string_pos("@", _host) > 0 || string_pos("\\", _url) > 0) return "";
    var _p = string_pos(":", _host);
    return string_lower(_p > 0 ? string_copy(_host, 1, _p - 1) : _host);
}

function __coininvoice_is_local(_url)
{
    var _h = __coininvoice_host(_url);
    return _h == "127.0.0.1" || _h == "localhost";
}

/// https anywhere, http on this computer only; no spaces or control characters
function __coininvoice_address_ok(_url)
{
    if (string_length(_url) > 2048) return false;
    for (var _i = 1; _i <= string_length(_url); _i++) { var _c = string_ord_at(_url, _i); if (_c <= 32 || _c == 34 || _c == 60 || _c == 62 || _c >= 127) return false; }
    if (__coininvoice_host(_url) == "") return false;
    if (string_pos("https://", _url) == 1) return true;
    return string_pos("http://", _url) == 1 && __coininvoice_is_local(_url);
}

function __coininvoice_wallet_link_ok(_link)
{
    static _kinds = ["bitcoin", "lightning", "ethereum", "solana", "litecoin", "monero", "dogecoin", "dash", "zcash", "tron", "ton", "liquidnetwork"];
    var _p = string_pos(":", _link);
    return _p > 1 && string_length(_link) < 4096 && array_contains(_kinds, string_lower(string_copy(_link, 1, _p - 1)));
}

/// Letters, digits, - and _ ; _more: other characters that may come
function __coininvoice_plain(_t, _min, _max, _more = "")
{
    if (!is_string(_t)) return false;
    var _n = string_length(_t);
    if (_n < _min || _n > _max) return false;
    for (var _i = 1; _i <= _n; _i++)
    {
        var _c = string_ord_at(_t, _i);
        if (!((_c >= 48 && _c <= 57) || (_c >= 65 && _c <= 90) || (_c >= 97 && _c <= 122) || _c == 45 || _c == 95 || string_pos(chr(_c), _more) > 0)) return false;
    }
    return true;
}
function __coininvoice_id_ok(_t) { return __coininvoice_plain(_t, 1, 64); }
function __coininvoice_pass_ok(_t) { return __coininvoice_plain(_t, 3, 300, "."); }

/// The object only listens for answers. It comes back when a room or instance_deactivate_all took it away
function __coininvoice_keep_object()
{
    if (instance_exists(obj_coininvoice)) return;
    instance_activate_object(obj_coininvoice);
    if (!instance_exists(obj_coininvoice)) instance_create_depth(0, 0, 0, obj_coininvoice);
}

function __coininvoice_ask(_method, _path, _body, _kind, _callback, _player, _item = undefined)
{
    var _d = global.__coininvoice_data;
    if (_d == undefined) return __coininvoice_fail("call coininvoice_init first");
    if (_callback != undefined && !is_callable(_callback)) return __coininvoice_fail("the callback must be a function");
    if (_player && _d.pass == "") return __coininvoice_fail("no player yet: coininvoice_request_player or coininvoice_set_player");
    var _r = { verb: _method, path: _path, body: _body, kind: _kind, callback: _callback, player: _player, item: _item, pass: _d.pass, watch: undefined, tries: _d.tries, call: -1, sent_at: 0, again_at: 0 };
    array_push(_d.requests, _r);
    __coininvoice_send(_r);
    return true;
}

function __coininvoice_send(_r)
{
    var _d = global.__coininvoice_data, _m = ds_map_create();
    __coininvoice_keep_object();
    _m[? "Accept"] = "application/json";
    if (_r.body != "") _m[? "Content-Type"] = "application/json";
    if (_r.player) _m[? "Authorization"] = "Bearer " + _r.pass;
    _r.tries--;
    _r.sent_at = __coininvoice_now();
    _r.again_at = 0;
    _r.call = http_request(_d.address + _r.path, _r.verb, _m, _r.body);
    ds_map_destroy(_m);
}

/// Four times a second: requests that got no answer, requests to try again, orders to look at
function __coininvoice_tick()
{
    var _d = global.__coininvoice_data;
    if (_d == undefined) return;
    __coininvoice_keep_object();
    var _now = __coininvoice_now(), _list = __coininvoice_copy(_d.requests);
    for (var _i = 0; _i < array_length(_list); _i++)
    {
        var _r = _list[_i];
        if (_r.again_at > 0) { if (_now >= _r.again_at) __coininvoice_send(_r); }
        else if (_now - _r.sent_at > _d.patience) __coininvoice_missed(_r, CoinInvoiceError.Timeout, "no answer in time");
        if (global.__coininvoice_data != _d) return;        // a callback called coininvoice_shutdown or coininvoice_init
    }
    for (var _i = 0; _i < array_length(_d.watches); _i++)
    {
        var _w = _d.watches[_i];
        if (_w.busy || _now < _w.next_at) continue;
        _w.busy = true;
        var _q = { verb: "GET", path: "/shop/orders/" + _w.order_id, body: "", kind: "order", callback: undefined, player: true, item: undefined, pass: _d.pass, watch: _w, tries: 1, call: -1, sent_at: 0, again_at: 0 };
        array_push(_d.requests, _q);
        __coininvoice_send(_q);
    }
}

function __coininvoice_copy(_a)
{
    var _n = array_length(_a), _b = array_create(_n, undefined);
    for (var _i = 0; _i < _n; _i++) _b[_i] = _a[_i];
    return _b;
}

/// No answer: try again a little later, or give up
function __coininvoice_missed(_r, _error, _text)
{
    var _d = global.__coininvoice_data;
    _d.online = false;
    _r.call = -1;
    if (_r.tries > 0)
    {
        _r.again_at = __coininvoice_now() + 1.5;
        return;
    }
    var _result = new CoinInvoiceResult();
    _result.error = _error;
    _result.message = _text;
    __coininvoice_done(_r, _result);
}

/// Called by obj_coininvoice's Async HTTP event
function __coininvoice_async()
{
    var _d = global.__coininvoice_data;
    if (_d == undefined) return;
    var _call = async_load[? "id"], _status = async_load[? "status"], _r = undefined;
    for (var _i = 0; _i < array_length(_d.requests); _i++) if (_d.requests[_i].call == _call && _d.requests[_i].again_at == 0) { _r = _d.requests[_i]; break; }
    if (_r == undefined || _status == 1) return;            // not ours, or still loading
    var _code = async_load[? "http_status"], _text = async_load[? "result"];
    if (!is_real(_code)) _code = is_numeric(_code) ? real(_code) : 0;
    if (!is_string(_text)) _text = "";
    // Android calls every failed connection "404" with no text. The shop's own 404 has text ({...), a web page's too (<...)
    if (os_type == os_android && _code == 404 && string_pos("{", _text) == 0 && string_pos("<", _text) == 0) _code = 0;
    // Windows calls a cut line "200" with no text, and a status below 0
    if (_code < 100 || (_status < 0 && _code < 400) || (_code < 300 && _text == "")) { __coininvoice_missed(_r, CoinInvoiceError.Network, "no connection to the shop"); return; }
    if ((_code == 502 || _code == 503 || _code == 504 || _code == 500) && _r.tries > 0 && string_pos("service_down", _text) == 0) { __coininvoice_missed(_r, CoinInvoiceError.Server, "the server has a problem"); return; }
    _d.online = true;
    __coininvoice_done(_r, __coininvoice_read(_r, _code, _text));
}

/// Takes a request off the list and tells the game
function __coininvoice_done(_r, _result)
{
    var _d = global.__coininvoice_data;
    for (var _i = 0; _i < array_length(_d.requests); _i++) if (_d.requests[_i] == _r) { array_delete(_d.requests, _i, 1); break; }
    if (_r.kind == "player" && _result.ok) { _d.pass = _result.player_pass; _d.watches = []; }
    if (_r.watch == undefined)
    {
        // an answer for a player who has gone meanwhile
        if (_r.player && _r.pass != _d.pass) return;
        __coininvoice_call(_r.callback, _result);
        return;
    }
    var _w = _r.watch;
    if (_w.ended) return;
    _w.busy = false;
    if (!_result.ok)
    {
        _w.misses = min(_w.misses + 1, 4);                  // ask less often while nothing answers
        _w.next_at = __coininvoice_now() + _d.pause * (1 + _w.misses);
        if (_result.error == CoinInvoiceError.NoOrder || _result.error == CoinInvoiceError.NoPlayer) coininvoice_unwatch(_w.order_id);
        return;
    }
    _w.misses = 0;
    _w.next_at = __coininvoice_now() + _d.pause;
    var _mark = __coininvoice_mark(_result.order);
    if (coininvoice_is_over(_result.order)) coininvoice_unwatch(_w.order_id);
    if (_mark == _w.last) return;
    _w.last = _mark;
    __coininvoice_call(_w.callback, _result.order);
}

/// Calls the game's function, unless the instance it belongs to is gone
function __coininvoice_call(_callback, _value)
{
    if (_callback == undefined) return;
    if (is_method(_callback))
    {
        var _self = method_get_self(_callback);
        if (is_struct(_self) && instanceof(_self) == "instance") _self = _self.id;
        if (_self != undefined && !is_struct(_self) && !instance_exists(_self)) return;
    }
    _callback(_value);
}

/// What a watch compares: anything in here that changes is news
function __coininvoice_mark(_o)
{
    var _t = string(real(_o.state)) + "|" + _o.reason;
    for (var _i = 0; _i < array_length(_o.ways); _i++) _t += "|" + _o.ways[_i].way_id + ":" + _o.ways[_i].due;
    return _t;
}

// ---- reading answers. Nothing from the network is believed before it was looked at

function __coininvoice_field(_s, _name) { return is_struct(_s) && variable_struct_exists(_s, _name) ? variable_struct_get(_s, _name) : undefined; }
function __coininvoice_text(_s, _name, _max = 4000)
{
    var _v = __coininvoice_field(_s, _name);
    return is_string(_v) ? string_copy(_v, 1, _max) : "";
}
function __coininvoice_list(_s, _name, _max)
{
    var _v = __coininvoice_field(_s, _name);
    return is_array(_v) && array_length(_v) <= _max ? _v : undefined;
}

function __coininvoice_read(_r, _code, _text)
{
    var _d = global.__coininvoice_data, _out = new CoinInvoiceResult(), _j = undefined;
    _out.http_code = _code;
    if (string_length(_text) <= 1000000) { try { _j = json_parse(_text); } catch (_e) { _j = undefined; } }
    if (!is_struct(_j) && _code == 401) { _out.error = CoinInvoiceError.NoPlayer; _out.message = "the server doesn't know this pass"; return _out; }     // Apple's systems leave the text out
    if (!is_struct(_j)) { __coininvoice_bad(_out, _code >= 400 ? "the server answered " + string(_code) : "the answer is no JSON"); return _out; }

    if (_code >= 300)
    {
        var _why = __coininvoice_text(_j, "error", 100);
        _out.message = _why != "" ? _why : "the server answered " + string(_code);
        switch (_why)
        {
            case "price_changed": _out.error = CoinInvoiceError.PriceChanged; break;
            case "no_item": _out.error = CoinInvoiceError.NoItem; break;
            case "too_many_orders": _out.error = CoinInvoiceError.TooManyOrders; break;
            case "service_down": _out.error = CoinInvoiceError.ServiceDown; break;
            case "no_order": _out.error = CoinInvoiceError.NoOrder; break;
            case "not_paid": _out.error = CoinInvoiceError.NotPaid; break;
            case "no_player": case "no_guests": _out.error = CoinInvoiceError.NoPlayer; break;
            default: _out.error = CoinInvoiceError.Server;
        }
        if (_out.error == CoinInvoiceError.PriceChanged)
        {
            _out.item = __coininvoice_item(__coininvoice_field(_j, "item"));
            if (_out.item == undefined) __coininvoice_bad(_out, "the new price is missing");
        }
        return _out;
    }

    switch (_r.kind)
    {
        case "player":
            _out.player_pass = __coininvoice_text(_j, "pass", 400);
            if (!__coininvoice_pass_ok(_out.player_pass)) { _out.player_pass = ""; __coininvoice_bad(_out, "no pass in the answer"); return _out; }
            break;

        case "items":
            if (__coininvoice_field(_j, "pretend") != false && !_d.pretend) { _out.error = CoinInvoiceError.PretendRefused; _out.message = "this server sells for pretend money"; return _out; }
            var _items = __coininvoice_list(_j, "items", 1000);
            if (_items == undefined) { __coininvoice_bad(_out, "no items in the answer"); return _out; }
            for (var _i = 0; _i < array_length(_items); _i++)
            {
                var _it = __coininvoice_item(_items[_i]);
                if (_it == undefined) { _out.items = []; __coininvoice_bad(_out, "an item is damaged"); return _out; }
                array_push(_out.items, _it);
            }
            break;

        case "owned":
            var _owned = __coininvoice_list(_j, "owned", 10000);
            if (_owned == undefined) { __coininvoice_bad(_out, "nothing about the player in the answer"); return _out; }
            for (var _i = 0; _i < array_length(_owned); _i++)
            {
                var _n = __coininvoice_field(_owned[_i], "amount"), _what = __coininvoice_text(_owned[_i], "what", 200);
                if (!is_numeric(_n) || _what == "") { _out.owned = []; __coininvoice_bad(_out, "what the player owns is damaged"); return _out; }
                array_push(_out.owned, { what: _what, amount: real(_n) });
            }
            break;

        case "orders":
            var _orders = __coininvoice_list(_j, "orders", 1000);
            if (_orders == undefined) { __coininvoice_bad(_out, "no orders in the answer"); return _out; }
            for (var _i = 0; _i < array_length(_orders); _i++)
            {
                var _one = __coininvoice_order(_orders[_i], _out);
                if (_one == undefined) { _out.orders = []; return _out; }
                array_push(_out.orders, _one);
            }
            break;

        default:    // create, order, finish
            var _o = __coininvoice_order(__coininvoice_field(_j, "order"), _out);
            if (_o == undefined) return _out;
            // the server must sell what was asked for, at the price the player saw
            if (_r.item != undefined && (_o.item_id != _r.item.item_id || _o.currency != _r.item.currency || coininvoice_amount_compare(_o.price, _r.item.price) != 0)) { __coininvoice_bad(_out, "the order is for something else"); return _out; }
            if (_r.kind != "create" && string_pos(_o.order_id, _r.path) == 0) { __coininvoice_bad(_out, "another order came back"); return _out; }
            _out.order = _o;
            _out.first = _r.kind == "finish" && __coininvoice_field(_j, "first") == true;
    }
    _out.ok = true;
    return _out;
}

function __coininvoice_bad(_out, _text)
{
    _out.error = CoinInvoiceError.BadAnswer;
    _out.message = _text;
}

function __coininvoice_item(_j)
{
    var _i = new CoinInvoiceItem();
    _i.item_id = __coininvoice_text(_j, "item_id", 65);
    _i.title = __coininvoice_text(_j, "title", 500);
    _i.details = __coininvoice_text(_j, "details", 4000);
    _i.price = __coininvoice_text(_j, "price", 100);
    _i.currency = __coininvoice_text(_j, "currency", 11);
    return __coininvoice_id_ok(_i.item_id) && coininvoice_amount_is_valid(_i.price) && __coininvoice_plain(_i.currency, 3, 10) ? _i : undefined;
}

function __coininvoice_order(_j, _out)
{
    static _states = ["creating", "waiting", "underpaid", "confirming", "paid", "expired", "failed", "review", "refunded"];
    var _o = new CoinInvoiceOrder(), _state = array_get_index(_states, __coininvoice_text(_j, "state", 20)), _left = __coininvoice_field(_j, "seconds_left"), _ways = __coininvoice_list(_j, "ways", 100);
    _o.order_id = __coininvoice_text(_j, "order_id", 65);
    _o.item_id = __coininvoice_text(_j, "item_id", 65);
    _o.title = __coininvoice_text(_j, "title", 500);
    _o.price = __coininvoice_text(_j, "price", 100);
    _o.currency = __coininvoice_text(_j, "currency", 11);
    _o.reason = __coininvoice_text(_j, "reason", 50);
    _o.pay_page = __coininvoice_text(_j, "pay_page", 3000);
    _o.finished = __coininvoice_field(_j, "finished") == true;
    _o.pretend = __coininvoice_field(_j, "pretend") != false;        // a missing mark counts as pretend
    if (_o.pretend && !global.__coininvoice_data.pretend) { _out.error = CoinInvoiceError.PretendRefused; _out.message = "an order with pretend money"; return undefined; }
    if (!__coininvoice_id_ok(_o.order_id) || !__coininvoice_id_ok(_o.item_id) || !coininvoice_amount_is_valid(_o.price) || !__coininvoice_plain(_o.currency, 3, 10) || _state < 0 || !is_numeric(_left) || _ways == undefined)
    {
        __coininvoice_bad(_out, "the order is damaged");
        return undefined;
    }
    _o.state = _state;                                                // the list has the order of CoinInvoiceState
    _o.__ends = __coininvoice_now() + clamp(real(_left), 0, 31536000);
    if (_o.pay_page != "" && (!__coininvoice_address_ok(_o.pay_page) || (__coininvoice_is_local(_o.pay_page) && !_o.pretend))) { __coininvoice_bad(_out, "the payment page has a strange address"); return undefined; }
    for (var _i = 0; _i < array_length(_ways); _i++)
    {
        var _w = new CoinInvoiceWay(), _s = _ways[_i];
        _w.way_id = __coininvoice_text(_s, "way_id", 100);
        _w.coin = __coininvoice_text(_s, "coin", 50);
        _w.network = __coininvoice_text(_s, "network", 100);
        _w.address = __coininvoice_text(_s, "address", 4000);
        _w.link = __coininvoice_text(_s, "link", 4000);
        _w.amount = __coininvoice_text(_s, "amount", 100);
        _w.due = __coininvoice_text(_s, "due", 100);
        if (_w.link != "" && !__coininvoice_wallet_link_ok(_w.link)) _w.link = "";
        // a number that isn't text was rounded somewhere: better no address than a wrong amount
        if (_w.coin == "" || _w.address == "" || !coininvoice_amount_is_valid(_w.amount) || !coininvoice_amount_is_valid(_w.due)) { __coininvoice_bad(_out, "an amount or address is damaged"); return undefined; }
        array_push(_o.ways, _w);
    }
    if (!coininvoice_is_over(_o) && _state != CoinInvoiceState.Creating && _o.pay_page == "" && array_length(_o.ways) == 0) { __coininvoice_bad(_out, "there is no way to pay"); return undefined; }
    return _o;
}
