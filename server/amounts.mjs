// Amounts of money as text, exact to the last digit. A JavaScript number can't hold 0.1 or 18 decimal places, so no amount
// is ever turned into one here.

const PLAIN = /^(\d{1,40})(?:\.(\d{1,40}))?$/;

/** True for text such as "12", "0.00012345". No sign, no exponent, no spaces. */
export const isAmount = (t) => typeof t === "string" && PLAIN.test(t);

function parts(t) {
  const m = typeof t === "string" ? PLAIN.exec(t) : null;
  if (!m) throw new Error("not an amount");
  return [m[1], m[2] || ""];
}

/** -1, 0 or 1 */
export function compare(a, b) {
  const [ai, af] = parts(a), [bi, bf] = parts(b), n = Math.max(af.length, bf.length);
  const x = BigInt(ai + af.padEnd(n, "0")), y = BigInt(bi + bf.padEnd(n, "0"));
  return x < y ? -1 : x > y ? 1 : 0;
}

/** a - b, never below "0" */
export function subtract(a, b) {
  const [ai, af] = parts(a), [bi, bf] = parts(b), n = Math.max(af.length, bf.length);
  const d = BigInt(ai + af.padEnd(n, "0")) - BigInt(bi + bf.padEnd(n, "0"));
  if (d <= 0n) return "0";
  const s = d.toString().padStart(n + 1, "0");
  return trim(n ? s.slice(0, -n) + "." + s.slice(-n) : s);
}

/** "00.50" -> "0.5": the same amount without zeros that say nothing */
export function trim(t) {
  const [i, f] = parts(t), g = f.replace(/0+$/, "");
  return i.replace(/^0+(?=\d)/, "") + (g ? "." + g : "");
}

/** Text or number as a service wrote it ("1.5E-7", "0.10", "-3") to plain text; "" when it is no amount. Negative becomes "0". */
export function plain(v) {
  const m = /^([+-]?)(\d{1,40})(?:\.(\d{1,40}))?(?:[eE]([+-]?\d{1,2}))?$/.exec(String(v ?? ""));
  if (!m) return "";
  if (m[1] === "-") return "0";
  const e = Number(m[4] || 0);
  let i = m[2], f = m[3] || "";
  if (e > 0) { f = f.padEnd(e, "0"); i += f.slice(0, e); f = f.slice(e); }
  if (e < 0) { i = i.padStart(1 - e, "0"); f = i.slice(e) + f; i = i.slice(0, e); }
  return trim(i + (f ? "." + f : ""));
}

/** JSON.parse that gives every number as the text it was written with, so nothing is rounded. */
export function parseExact(text) {
  JSON.parse(text);                              // throws on broken JSON
  return JSON.parse(text.replace(/"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (t) => t[0] === '"' ? t : `"${t}"`));
}
