// SIMULATED shop backend for the demo's order-checkout train. In a real yard
// this file does not exist: checkout writes to Stripe, the warehouse, Okta,
// SendGrid, Jira and DocuSign, and the cars read those services.
//
// placeOrder() stands in for the checkout's backend: it schedules every
// downstream record on a timetable the `scenario` param picks. State lives in
// memory for the life of the process (one run), like sim/mock-services.mjs.
//   happy           everything arrives
//   slow_warehouse  the stock reservation takes ~3.5 s (the coupling waits)
//   out_of_stock    no reservation ever arrives (broken)
//   card_declined   the payment fails (expectation not met: broken)
//   okta_down       the identity lookup errors (an optional car: the run still passes)
// Timings scale with SWITCHYARD_SIM_SPEED (default 1; tests use 0.3).
const speed = Number(process.env.SWITCHYARD_SIM_SPEED ?? 1);
const later = (ms, fn) => setTimeout(fn, ms * speed).unref?.();
const KEY = Symbol.for("switchyard.demo.shop");
const state = () => (globalThis[KEY] ??= { orders: new Map(), seq: 0 });
const now = () => new Date().toISOString();

export function placeOrder({ sku, quantity, method, email, scenario = "happy" }) {
  const s = state();
  const n = 4100 + ++s.seq + Math.floor(Math.random() * 900);
  const id = `ORD-${n}`;
  const total = Math.round(quantity * 24.5 * 100) / 100;
  const o = { id, sku, quantity, method, email, total, scenario, created: now(), payment: null, stock: null, mail: null, task: null, envelope: null };
  s.orders.set(id, o);

  later(600, () => {
    o.payment = {
      id: `pi_${n}`, amount: Math.round(total * 100), currency: "usd", method,
      status: scenario === "card_declined" ? "failed" : method === "invoice" ? "open" : "succeeded",
      failure: scenario === "card_declined" ? "card_declined" : null, created: now(),
    };
    if (method === "invoice" && scenario !== "card_declined") later(700, () => (o.envelope = { id: `env-${n}`, status: "completed", subject: `Net-30 terms for ${id}`, completed: now() }));
  });
  if (scenario !== "out_of_stock") later(scenario === "slow_warehouse" ? 3500 : 800, () => (o.stock = { id: `res-${n}`, sku, quantity, location: `A${(n % 12) + 1}-${(n % 7) + 1}`, status: "reserved", at: now() }));
  // Dispatch follows once the order is settled: paid (or invoiced) and reserved.
  const dispatch = () => {
    if (o.mail || !o.stock || !o.payment || o.payment.status === "failed") return later(300, () => o.voided || dispatch());
    later(500, () => (o.mail = { id: `msg-${n}`, to: email, subject: `Your order ${id} is confirmed`, at: now() }));
    later(700, () => (o.task = { key: `PICK-${n}`, summary: `Pick ${quantity} x ${sku} for ${id} from ${o.stock.location}`, status: "To Do", at: now() }));
  };
  later(900, dispatch);
  return { order_id: id, total, method, email };
}

export const order = (id) => state().orders.get(id);

export function okta(email) {
  // The newest order for this address: two runs in the same second share a stamp, and so an email.
  const o = [...state().orders.values()].reverse().find((x) => x.email === email);
  if (o?.scenario === "okta_down") throw new Error("Okta returned 503 Service Unavailable for /api/v1/users");
  return { id: `00u${Buffer.from(email).toString("hex").slice(0, 14)}`, status: "ACTIVE", login: email };
}

/** The cleanup car's stand-in: refunds/voids the payment, releases stock, deletes the task and envelope. */
export function voidOrder(id) {
  const o = state().orders.get(id);
  if (!o) return [];
  const gone = [];
  if (o.payment) gone.push(o.payment.status === "succeeded" ? "refund" : "void");
  if (o.stock) gone.push("stock");
  if (o.task) gone.push("task");
  if (o.envelope) gone.push("envelope");
  o.voided = true;
  o.payment = o.stock = o.task = o.envelope = null;
  return gone;
}
