// The demo: a small shop with PRETEND MONEY. Start the server first, on the same computer:
//     set COININVOICE_PRETEND=yes      (PowerShell: $env:COININVOICE_PRETEND = "yes")
//     node server/pretend.mjs
#macro DEMO_SERVER "http://127.0.0.1:8787"
#macro DEMO_FILE "coininvoice_demo.ini"

#macro DEMO_BACK #E9EDF2
#macro DEMO_CARD #FFFFFF
#macro DEMO_INK #1E2A38
#macro DEMO_SOFT #5B6B7D
#macro DEMO_GREEN #13705A
#macro DEMO_RED #B3261E
#macro DEMO_GREY #46566A

/// A switch from the command line (-name), the page's address (?name=1), an environment variable (GMCOININVOICE_NAME=1) or the included file
/// demo_switches.txt ("name=1")
function demo_switch(_name)
{
    if (ui_has_switch(_name)) return true;
    if (environment_get_variable("GMCOININVOICE_" + string_upper(_name)) == "1") return true;
    if (!file_exists("demo_switches.txt")) return false;
    var _f = file_text_open_read("demo_switches.txt"), _t = file_text_read_string(_f);
    file_text_close(_f);
    return string_pos(_name + "=1", _t) > 0;
}

function demo_create()
{
    testing = demo_switch("autotest");
    if (testing) { room_goto(rm_test); return; }
    items = [];
    owned = [];
    order = undefined;          // the order on the screen
    way = 0;                    // the chosen coin
    code = undefined;           // its QR code
    code_text = "";
    asked = undefined;          // an item whose price has changed
    note = "";
    busy = false;
    connected = false;
    shots = demo_switch("shots") ? 1 : 0;
    shot_at = current_time + 1500;

    ini_open(DEMO_FILE);
    var _pass = ini_read_string("player", "pass", "");
    ini_close();
    var _o = new CoinInvoiceOptions();
    _o.allow_pretend = true;    // this demo is for pretend money only. Leave this out of a real game
    _o.check_seconds = 2;
    _o.player_pass = _pass;
    if (!coininvoice_init(DEMO_SERVER, _o)) note = coininvoice_get_last_error();
    else demo_connect();
}

/// Prices first, then who we are, then what happened while the game was closed
function demo_connect()
{
    busy = true;
    note = "";
    coininvoice_request_items(function(_r)
    {
        busy = false;
        if (!_r.ok) { note = _r.error == CoinInvoiceError.Network || _r.error == CoinInvoiceError.Timeout ? "The shop server doesn't answer. On this computer, start:  node server/pretend.mjs" : _r.message; return; }
        items = _r.items;
        connected = true;
        demo_hello();
    });
}

function demo_hello()
{
    ini_open(DEMO_FILE);
    var _pass = ini_read_string("player", "pass", "");
    ini_close();
    if (_pass == "")
    {
        coininvoice_request_player(function(_r)
        {
            if (!_r.ok) { note = _r.message; return; }
            // whoever has this text owns the purchases: a real game keeps it with the save game, better with an account
            ini_open(DEMO_FILE);
            ini_write_string("player", "pass", _r.player_pass);
            ini_close();
            demo_refresh();
        });
        return;
    }
    demo_refresh();
    coininvoice_request_orders(function(_r)
    {
        if (_r.error == CoinInvoiceError.NoPlayer) { ini_open(DEMO_FILE); ini_section_delete("player"); ini_close(); demo_hello(); return; }
        for (var _i = 0; _i < array_length(_r.orders); _i++)
        {
            var _o = _r.orders[_i];
            if (_o.state == CoinInvoiceState.Paid) { note = "Paid while you were away: " + _o.title; coininvoice_finish(_o.order_id); }
            else if (!coininvoice_is_over(_o) && order == undefined) demo_show(_o);
        }
    });
}

function demo_refresh() { coininvoice_request_owned(function(_r) { if (_r.ok) owned = _r.owned; }); }

function demo_buy(_item)
{
    if (busy) return;
    note = "";
    asked = undefined;
    busy = coininvoice_create(_item, function(_r)
    {
        busy = false;
        if (_r.ok) { demo_show(_r.order); return; }
        if (_r.error == CoinInvoiceError.PriceChanged)
        {
            asked = _r.item;
            for (var _i = 0; _i < array_length(items); _i++) if (items[_i].item_id == asked.item_id) items[_i] = asked;
            return;
        }
        note = _r.error == CoinInvoiceError.TooManyOrders ? "Too many open orders. Pay or let one run out first" : _r.message;
    });
    if (!busy) note = coininvoice_get_last_error();
}

function demo_show(_order)
{
    order = _order;
    way = 0;
    code = undefined;
    code_text = "";
    if (coininvoice_is_over(_order)) return;
    coininvoice_watch(_order, function(_o)
    {
        if (order != undefined && order.order_id == _o.order_id) order = _o;
        if (_o.state == CoinInvoiceState.Paid)
        {
            // the server has already given the item. Now the game shows it, and says so
            coininvoice_finish(_o.order_id, function(_r) { if (_r.first) note = "You got: " + _r.order.title; });
            demo_refresh();
        }
    });
}

/// What the player reads about an order: [title, text, colour]
function demo_words(_o)
{
    switch (_o.state)
    {
        case CoinInvoiceState.Creating:
        case CoinInvoiceState.Waiting: return ["Waiting for the payment", "Send exactly the amount below, on this network only.", DEMO_INK];
        case CoinInvoiceState.Underpaid: return ["Something is still missing", "Part of it has arrived. Please send the rest shown below.", DEMO_RED];
        case CoinInvoiceState.Confirming: return ["Payment seen", "Waiting until the network confirms it. You can keep playing.", DEMO_GREEN];
        case CoinInvoiceState.Paid: return ["Paid", _o.reason == "overpaid" ? "More than needed arrived. Write to the shop about the difference." : "Thank you! It is yours now.", DEMO_GREEN];
        case CoinInvoiceState.Expired: return ["The time is over", "Don't send anything to this address any more. You can order again.", DEMO_GREY];
        case CoinInvoiceState.Review: return ["The shop has to look at this", "Your payment arrived, but not as agreed (" + _o.reason + "). Don't pay again: write to the shop.", DEMO_RED];
        case CoinInvoiceState.Refunded: return ["Paid back", "This purchase was paid back.", DEMO_GREY];
    }
    return ["This didn't work", "No payment was taken. Please try again.", DEMO_RED];
}

function demo_step()
{
    if (testing) return;
    if (shots > 0) demo_take_shots();
    if (keyboard_check_pressed(vk_escape) && order != undefined) demo_leave();
}

function demo_leave()
{
    order = undefined;                                         // the watch goes on: a payment is noticed here too
    note = "";
}

/// Text of any letters broken at any place: an address has no spaces
function demo_long_text(_x, _y, _text, _size, _color, _width)
{
    var _line = "", _h = 0;
    for (var _i = 1; _i <= string_length(_text); _i++)
    {
        var _c = string_char_at(_text, _i);
        if (string_width(_line + _c) * _size / 40 > _width && _line != "") { ui_text(_x, _y + _h, _line, _size, _color); _h += _size * 1.35; _line = ""; }
        _line += _c;
    }
    ui_text(_x, _y + _h, _line, _size, _color);
    return _h + _size * 1.35;
}

/// One line, made smaller when it is too wide
function demo_fit(_x, _y, _text, _size, _color, _width, _align = fa_left)
{
    draw_set_font(fnt_ui);
    var _s = min(_size, _size * _width / max(1, string_width(_text) * _size / 40));
    ui_text(_x, _y + (_size - _s) * 0.6, _text, _s, _color, -1, _align);
    return _size * 1.35;
}

function demo_card(_x, _y, _w, _h, _color = DEMO_CARD)
{
    draw_set_color(_color);
    draw_roundrect_ext(_x, _y, _x + _w - 1, _y + _h - 1, 16, 16, false);
}

function demo_draw()
{
    if (testing) return;
    var _ui = ui_begin(DEMO_BACK), _u = _ui.u, _w = _ui.w, _p = _u;
    draw_set_color(DEMO_RED);
    draw_rectangle(0, 0, _w, _u * 2.1, false);
    demo_fit(_w / 2, _u * 0.35, "PRETEND MONEY - nothing here is real", _u * 1.05, c_white, _w - _p * 2, fa_center);
    var _y = _u * 3;
    if (order == undefined) demo_draw_shop(_p, _y, _w - _p * 2, _ui.h - _y - _p, _u);
    else demo_draw_order(_p, _y, _w - _p * 2, _ui.h - _y - _p, _u);
}

function demo_draw_shop(_x, _y, _w, _h, _u)
{
    var _have = "";
    for (var _i = 0; _i < array_length(owned); _i++) _have += (_have == "" ? "" : ",  ") + string(owned[_i].amount) + " " + owned[_i].what;
    ui_text(_x, _y, "Shop", _u * 1.7, DEMO_INK);
    demo_fit(_x + _w, _y + _u * 0.6, _have == "" ? "You own nothing yet" : "You own:  " + _have, _u, DEMO_SOFT, _w - _u * 6, fa_right);
    _y += _u * 2.9;
    for (var _i = 0; _i < array_length(items); _i++)
    {
        var _it = items[_i], _bw = min(_u * 9, _w * 0.42);
        demo_card(_x, _y, _w, _u * 4);
        demo_fit(_x + _u, _y + _u * 0.6, _it.title, _u * 1.25, DEMO_INK, _w - _bw - _u * 3);
        demo_fit(_x + _u, _y + _u * 2.25, _it.details, _u * 0.9, DEMO_SOFT, _w - _bw - _u * 3);
        if (ui_button(_x + _w - _bw - _u, _y + _u * 0.8, _bw, _u * 2.4, "Buy  " + _it.price + " " + _it.currency, busy ? DEMO_GREY : DEMO_GREEN)) demo_buy(_it);
        _y += _u * 4.5;
    }
    if (asked != undefined)
    {
        demo_card(_x, _y, _w, _u * 6.4, #FFF3D6);
        ui_text(_x + _u, _y + _u * 0.6, "The price of " + asked.title + " is now " + asked.price + " " + asked.currency + ". Buy it?", _u, DEMO_INK, _w - _u * 2, fa_left, 2);
        var _b = (_w - _u * 3) / 2, _yes = ui_button(_x + _u, _y + _u * 3.8, _b, _u * 2, "Yes", DEMO_GREEN), _no = ui_button(_x + _u * 2 + _b, _y + _u * 3.8, _b, _u * 2, "No", DEMO_GREY);
        if (_yes) demo_buy(asked);
        else if (_no) asked = undefined;
        _y += _u * 6.9;
    }
    if (busy) ui_text(_x, _y, connected ? "One moment..." : "Looking for the shop...", _u, DEMO_SOFT);
    else if (note != "") _y += ui_text(_x, _y, note, _u, DEMO_INK, _w, fa_left, 4) + _u * 0.5;
    if (!connected && !busy && ui_button(_x, _y, min(_w, _u * 12), _u * 2.4, "Try again", DEMO_GREEN)) demo_connect();
}

function demo_draw_order(_x, _y, _w, _h, _u)
{
    var _o = order, _words = demo_words(_o), _over = coininvoice_is_over(_o), _wide = _w > _h * 1.15, _bottom = _y + _h;
    way = clamp(way, 0, max(0, array_length(_o.ways) - 1));
    var _way = array_length(_o.ways) > 0 ? _o.ways[way] : undefined, _pay = !_over && _o.state != CoinInvoiceState.Confirming;

    // the demo's own buttons, at the bottom: what a wallet would do
    if (!_over)
    {
        var _acts = [["Pay", "pay"], ["Pay half", "pay_half"], ["Pay the rest", "pay_rest"], ["Pay double", "pay_double"], ["Time runs out", "expire"], ["Pay too late", "pay_late"]], _cols = _wide ? 6 : 3, _rows = 6 div _cols, _bh = _u * 2, _g = _u * 0.4, _bw = (_w - _g * (_cols - 1)) / _cols;
        var _ay = _bottom - _rows * (_bh + _g);
        for (var _i = 0; _i < 6; _i++) if (ui_button(_x + (_i mod _cols) * (_bw + _g), _ay + (_i div _cols) * (_bh + _g), _bw, _bh, _acts[_i][0], #7A4B00)) demo_act(_acts[_i][1]);
        ui_text(_x, _ay - _u * 1.4, "Pretend service: what does the player do?", _u * 0.85, #7A4B00);
        _bottom = _ay - _u * 1.8;
    }

    var _tx = _x, _tw = _w, _ty = _y;
    if (_pay && _way != undefined)
    {
        // whole pixels per module make the sharpest code
        var _side = _wide ? min(_w * 0.4, _bottom - _y) : min(_w * 0.62, (_bottom - _y) * 0.38);
        var _text = coininvoice_get_qr_text(_way);
        if (_text != code_text) { code_text = _text; code = qrcode_create(_text); }
        var _qx = _wide ? _x : _x + (_w - _side) / 2;
        demo_card(_qx, _y, _side, _side);
        if (code != undefined)
        {
            var _size = qrcode_get_fit_size(code, _side - 16);
            qrcode_draw(code, floor(_qx + (_side - _size) / 2), floor(_y + (_side - _size) / 2), _size);
        }
        if (_wide) { _tx = _x + _side + _u * 1.5; _tw = _w - _side - _u * 1.5; }
        else _ty = _y + _side + _u * 0.6;
    }
    demo_fit(_tx, _ty, _words[0], _u * 1.5, _words[2], _tw);
    _ty += _u * 2.1;
    _ty += ui_text(_tx, _ty, _words[1], _u * 0.95, DEMO_INK, _tw, fa_left, 3) + _u * 0.4;
    _ty += demo_fit(_tx, _ty, _o.title + "   " + _o.price + " " + _o.currency + (_pay ? "   " + coininvoice_get_time_text(_o) + " left" : ""), _u, DEMO_SOFT, _tw) + _u * 0.4;
    if (_pay && _way != undefined)
    {
        var _n = array_length(_o.ways), _tb = (_tw - (_n - 1) * _u * 0.4) / _n;
        for (var _i = 0; _i < _n; _i++) if (ui_button(_tx + _i * (_tb + _u * 0.4), _ty, _tb, _u * 1.9, _o.ways[_i].coin, _i == way ? DEMO_INK : #9AA6B4)) way = _i;
        _ty += _u * 2.4;
        demo_fit(_tx, _ty, _way.due + " " + _way.coin, _u * 1.45, DEMO_INK, _tw);
        _ty += _u * 2;
        _ty += demo_fit(_tx, _ty, "Network: " + _way.network, _u, DEMO_RED, _tw);
        _ty += demo_long_text(_tx, _ty, _way.address, _u * 0.8, DEMO_SOFT, _tw) + _u * 0.3;
        var _c = (_tw - _u * 0.8) / 3;
        if (ui_button(_tx, _ty, _c, _u * 1.9, "Copy address", DEMO_GREY)) clipboard_set_text(_way.address);
        if (ui_button(_tx + _c + _u * 0.4, _ty, _c, _u * 1.9, "Copy amount", DEMO_GREY)) clipboard_set_text(_way.due);
        if (ui_button(_tx + (_c + _u * 0.4) * 2, _ty, _c, _u * 1.9, "Open page", DEMO_GREY)) coininvoice_open_page(_o);
        _ty += _u * 2.3;
    }
    if (!coininvoice_is_online()) _ty += demo_fit(_tx, _ty, "No connection to the shop, trying again...", _u * 0.9, DEMO_RED, _tw);
    if (_over && note != "") _ty += ui_text(_tx, _ty, note, _u * 1.2, DEMO_GREEN, _tw) + _u * 0.5;
    if (ui_button(_tx, _ty, _over ? min(_tw, _u * 12) : _tw, _u * 1.9, "Back to the shop", DEMO_INK)) demo_leave();
}

/// Only for the demo: tells the pretend service what the player's wallet did. A real game has nothing like this
function demo_act(_what)
{
    var _m = ds_map_create(), _id = array_length(order.ways) > 0 ? "/" + order.ways[way].way_id : "";
    http_request(string_replace(order.pay_page, "/pay/", "/do/") + "/" + _what + _id, "POST", _m, "");
    ds_map_destroy(_m);
}

/// -shots: walks through the demo and saves pictures, wide and tall
function demo_take_shots()
{
    if (current_time < shot_at) return;
    static _plan = [
        ["size", 1280, 720], ["shot", "shop"], ["buy", 0], ["wait", 1500], ["shot", "pay"], ["act", "pay_half"], ["wait", 3500], ["shot", "half"], ["act", "pay_rest"], ["wait", 600], ["wait", 7000], ["shot", "paid"], ["back"],
        ["size", 430, 900], ["shot", "shop_phone"], ["buy", 2], ["wait", 1500], ["shot", "pay_phone"], ["act", "pay_late"], ["wait", 3500], ["shot", "review_phone"], ["back"],
        ["price", "hat/3.75"], ["wait", 800], ["old"], ["wait", 1500], ["shot", "price_phone"], ["price", "hat/2.50"], ["end"]];
    if (shots > array_length(_plan)) return;
    var _s = _plan[shots - 1];
    shots++;
    shot_at = current_time + 400;
    switch (_s[0])
    {
        case "size": window_set_size(_s[1], _s[2]); surface_resize(application_surface, _s[1], _s[2]); shot_at += 1000; break;
        case "shot": screen_save("gmcoininvoice_shot_" + _s[1] + ".png"); show_debug_message("shot " + _s[1] + " " + string(window_get_width()) + "x" + string(window_get_height())); break;
        case "buy": demo_buy(items[_s[1]]); break;
        case "act": demo_act(_s[1]); break;
        case "wait": shot_at = current_time + _s[1]; break;
        case "back": demo_leave(); break;
        case "price": var _m = ds_map_create(); http_request("http://127.0.0.1:8788/price/" + _s[1], "POST", _m, ""); ds_map_destroy(_m); break;
        case "old": demo_buy(items[2]); break;
        case "end": show_debug_message("shots done"); game_end(); break;
    }
}
