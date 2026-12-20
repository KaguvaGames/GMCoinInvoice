// The one place that decides whether an order is paid. It knows no service: each file in services/ turns what its service says
// into the same plain facts, and these rules look only at those.
import { compare, isAmount } from "./amounts.mjs";

/**
 * Order states: creating, waiting, underpaid, confirming, paid, expired, failed, review, refunded.
 * "review" means: money arrived, but not as agreed. A person decides (see README.md); nothing is given until then.
 *
 * Facts: { invoice_id, order_id, price, currency,            what the service has on file for this invoice
 *          phase: waiting | confirming | settled | expired | failed | refunded,
 *          coin, network, amount, paid,                      the coin used, what was due and what came, as text ("" = not known)
 *          underpaid, overpaid, late, marked }               true or left out
 * Returns { state, reason } or { ignore: why } when the facts belong to another order.
 */
export function decide(order, facts, rules = {}) {
  if (!facts || facts.invoice_id !== order.invoice_id) return { ignore: "another invoice" };
  if (facts.order_id !== order.order_id) return { ignore: "another order" };
  const came = facts.underpaid || facts.overpaid || (isAmount(facts.paid) && compare(facts.paid, "0") > 0);
  const review = (reason) => ({ state: "review", reason });
  if (facts.phase === "refunded") return { state: "refunded", reason: "" };
  // the service must hold the same price as this order, whatever the shop's price list says today
  const same = isAmount(facts.price) && compare(facts.price, order.price) === 0 && facts.currency === order.currency;
  if (!same) return came || facts.phase === "settled" || facts.phase === "confirming" ? review("price") : { state: "failed", reason: "price" };
  const coinOk = !rules.coins?.length || rules.coins.includes(`${facts.coin}@${facts.network}`);
  const little = facts.underpaid || (isAmount(facts.paid) && isAmount(facts.amount) && compare(facts.paid, facts.amount) < 0);
  switch (facts.phase) {
    case "settled":
      if (!coinOk) return review("coin");
      if (little) return review("underpaid");
      if (facts.marked && !rules.accept_marked) return review("marked");
      if (facts.late && !rules.accept_late) return review("late");
      return { state: "paid", reason: facts.overpaid ? "overpaid" : "" };
    case "confirming":
      return { state: "confirming", reason: facts.overpaid ? "overpaid" : "" };
    case "expired":
      if (facts.late) return review("late");
      return came ? review("underpaid") : { state: "expired", reason: "" };
    case "failed":
      return came ? review("failed") : { state: "failed", reason: "" };
    case "waiting":
      return came ? { state: "underpaid", reason: "" } : { state: "waiting", reason: "" };
  }
  return { ignore: "unknown phase" };
}

// What may follow what. A paid order never goes back, so a late or repeated message can't take it away or give it twice.
const OPEN = ["creating", "waiting", "underpaid", "confirming"];
export function mayChange(from, to) {
  if (from === to) return true;
  if (OPEN.includes(from)) return to !== "creating";
  if (from === "paid") return to === "refunded";
  if (from === "expired" || from === "failed") return ["confirming", "paid", "review", "refunded"].includes(to);
  if (from === "review") return ["paid", "refunded"].includes(to);
  return false;                                  // refunded: the end
}
export const isOpen = (state) => OPEN.includes(state);
