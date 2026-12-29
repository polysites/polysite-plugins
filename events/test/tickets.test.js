import assert from "node:assert/strict";
import { test } from "node:test";

import { buildMessage } from "../src/mail.js";
import { completeOrder, createOrder, holdAfterReport, providerFor, providersOf } from "../src/orders.js";
import { orderPersonalData, rsvpPersonalData } from "../src/personalData.js";
import { pruneOrderDetails } from "../src/reminders.js";
import { SLUGS } from "../src/slugs.js";
import { contribution, promoteWaitlist } from "../src/service.js";
import { dollars, holdExpiry, isPaidEvent, newReference, priceOrder, publicTickets, ticketCsv, ticketTypes } from "../src/tickets.js";

process.env.PAYLOAD_SECRET = "test-secret-for-the-events-plugin";

const event = (tickets) => ({ id: 7, title: "Gala", tickets });
const GALA = [
  { code: "general", label: "General admission", price: 25, nonReceiptable: 10 },
  { code: "student", label: "Student", price: 12.5 },
  { code: "sponsor", label: "Sponsor a seat", price: 100, sponsorship: true },
  { code: "free", label: "Volunteer", price: 0 },
];

// ---- what is on sale ---------------------------------------------------------------------------------------------------------

test("an event with a priced ticket sells tickets; one with none, or only free ones, takes RSVPs", () => {
  assert.equal(isPaidEvent(event(GALA)), true);
  assert.equal(isPaidEvent(event([])), false);
  assert.equal(isPaidEvent(event(undefined)), false);
  assert.equal(isPaidEvent(event([{ code: "free", label: "Free", price: 0 }])), false);
});

test("ticket prices become whole cents, and a non-receiptable part can never exceed the price", () => {
  const types = ticketTypes(event([...GALA, { code: "odd", label: "Odd", price: 10, nonReceiptable: 99 }]));
  assert.equal(types.find((t) => t.code === "general").unitCents, 2500);
  assert.equal(types.find((t) => t.code === "student").unitCents, 1250);
  assert.equal(types.find((t) => t.code === "general").nonReceiptableCents, 1000);
  assert.equal(types.find((t) => t.code === "odd").nonReceiptableCents, 1000, "capped at the price");
  assert.equal(ticketTypes(event([{ code: "x", label: "x", price: 19.99 }]))[0].unitCents, 1999, "no floating point drift");
  assert.equal(ticketTypes(event([{ code: "x", label: "x", price: 0.1 + 0.2 }]))[0].unitCents, 30);
});

test("an unusable ticket is dropped, not guessed at", () => {
  const types = ticketTypes(event([{ code: "Bad Code", label: "x", price: 5 }, { code: "ok", label: "x", price: -1 }, { code: "dup", label: "a", price: 5 }, { code: "dup", label: "b", price: 6 }, { label: "no code", price: 5 }, { code: "nan", label: "x", price: "abc" }]));
  assert.deepEqual(types.map((t) => t.code), ["dup"]);
  assert.equal(types[0].label, "a", "the first of two with one code wins");
});

test("visitors are shown prices in cents and labels, never the receipt accounting", () => {
  const shown = publicTickets(event(GALA));
  assert.deepEqual(shown.find((t) => t.code === "general"), { code: "general", label: "General admission", description: "", priceCents: 2500, sponsorship: false, maxPerOrder: 20 });
  assert.equal(JSON.stringify(shown).includes("nonReceiptable"), false);
});

// ---- what an order comes to ---------------------------------------------------------------------------------------------------

test("an order is priced on the server from the event's own tickets", () => {
  const out = priceOrder(event(GALA), [{ code: "general", quantity: 2 }, { code: "student", quantity: 1 }]);
  assert.equal(out.ok, true);
  assert.equal(out.totals.totalCents, 6250);
  assert.equal(out.totals.nonReceiptableCents, 2000);
  assert.equal(out.totals.receiptableCents, 4250);
  assert.equal(out.totals.sponsorshipCents, 0);
  assert.equal(out.totals.attendeeUnits, 3);
  assert.deepEqual(out.items.map((i) => [i.code, i.units, i.unitCents, i.totalCents]), [["general", 2, 2500, 5000], ["student", 1, 1250, 1250]]);
});

test("a sponsorship adds to the total and to nothing else: no seat, no receipt", () => {
  const out = priceOrder(event(GALA), [{ code: "general", quantity: 1 }, { code: "sponsor", quantity: 2 }]);
  assert.equal(out.totals.totalCents, 22500);
  assert.equal(out.totals.sponsorshipCents, 20000);
  assert.equal(out.totals.attendeeUnits, 1, "a sponsorship is not a person");
  assert.equal(out.totals.receiptableCents, 22500 - 1000 - 20000);
});

test("the same ticket asked for twice is one line", () => {
  const out = priceOrder(event(GALA), [{ code: "general", quantity: 1 }, { code: "general", quantity: 2 }]);
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].units, 3);
});

test("the browser cannot choose a price, a ticket that does not exist, or a nonsense amount", () => {
  assert.equal(priceOrder(event(GALA), [{ code: "vip", quantity: 1 }]).ok, false);
  assert.equal(priceOrder(event(GALA), [{ code: "general", quantity: -1 }]).ok, false);
  assert.equal(priceOrder(event(GALA), [{ code: "general", quantity: 1.5 }]).ok, false);
  assert.equal(priceOrder(event(GALA), [{ code: "general", quantity: "2; DROP TABLE" }]).ok, false);
  assert.equal(priceOrder(event(GALA), []).ok, false);
  assert.equal(priceOrder(event(GALA), [{ code: "general", quantity: 0 }]).ok, false, "nothing chosen");
  assert.equal(priceOrder(event(GALA), [{ code: "general", quantity: 1, price: 0.01, unitCents: 1 }]).totals.totalCents, 2500, "a price sent by the page is ignored");
  assert.equal(priceOrder(event([]), [{ code: "general", quantity: 1 }]).ok, false);
});

test("an order is limited in size, per ticket and in all", () => {
  assert.equal(priceOrder(event(GALA), [{ code: "general", quantity: 21 }]).ok, false);
  assert.equal(priceOrder(event([{ code: "g", label: "G", price: 5, maxPerOrder: 2 }]), [{ code: "g", quantity: 3 }]).ok, false);
  assert.equal(priceOrder(event([{ code: "g", label: "G", price: 5, maxPerOrder: 2 }]), [{ code: "g", quantity: 2 }]).ok, true);
  assert.equal(priceOrder(event(GALA), [{ code: "general", quantity: 15 }, { code: "student", quantity: 10 }]).ok, false, "25 tickets in all");
});

test("money is shown as dollars and written in a compact ticket form for a payment provider", () => {
  assert.equal(dollars(2500), "25.00");
  assert.equal(dollars(1999), "19.99");
  const out = priceOrder(event(GALA), [{ code: "general", quantity: 2 }, { code: "student", quantity: 1 }]);
  assert.equal(ticketCsv(out.items), "code,units,unit_amount,total_amount;general,2,25.00,50.00;student,1,12.50,12.50");
});

test("a reference is twelve characters, safe to read aloud, and never repeats in practice", () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const ref = newReference();
    assert.match(ref, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/);
    seen.add(ref);
  }
  assert.equal(seen.size, 500);
});

test("unpaid places are held for twenty minutes", () => {
  const now = new Date("2026-11-01T12:00:00Z");
  assert.equal(holdExpiry(now).toISOString(), "2026-11-01T12:20:00.000Z");
});

test("a place held for someone who is paying counts as taken", () => {
  assert.deepEqual(contribution({ status: "pending_payment", guests: 3 }), { confirmed: 3, waitlisted: 0 });
});

// ---- the payment provider ---------------------------------------------------------------------------------------------------------

const payloadWith = (providers) => ({ config: { custom: { polysitePayments: providers } } });

test("the provider is the one the site names, or the only one installed, and otherwise there is none", () => {
  const a = { id: "alpha" };
  const b = { id: "other" };
  assert.equal(providerFor(payloadWith({ alpha: a }), null), a);
  assert.equal(providerFor(payloadWith({ alpha: a, other: b }), null), null, "two installed and none chosen");
  assert.equal(providerFor(payloadWith({ alpha: a, other: b }), { paymentProvider: "other" }), b);
  assert.equal(providerFor(payloadWith({ alpha: a }), { paymentProvider: "nope" }), null, "a named one that is not installed");
  assert.equal(providerFor(payloadWith({}), null), null);
  assert.deepEqual(providersOf({ config: {} }), {});
});

// ---- held places --------------------------------------------------------------------------------------------------------------------

const REF = "ABCDEFGHJKLM";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// Just enough of Payload for the order code: one buyer with one order, and a provider that answers `verdict`.
function shop({ status = "pending", age = 0, verdict } = {}) {
  const created = Date.now() - age;
  const order = { id: 1, reference: REF, status, event: 7, rsvp: 5, provider: "mock", createdAt: new Date(created).toISOString(), holdExpiresAt: new Date(created + 20 * MINUTE).toISOString() };
  const rsvp = { id: 5, status: "pending_payment" };
  const orders = (where) => {
    const wanted = where.and?.find((c) => c.status)?.status;
    return !wanted || wanted.equals === order.status || wanted.in?.includes(order.status) ? [order] : [];
  };
  const payload = {
    config: { custom: { polysitePayments: { mock: { id: "mock", verify: async () => verdict, begin: async () => ({}) } } } },
    find: async ({ collection, where }) => {
      const docs = collection === SLUGS.orders ? orders(where) : collection === SLUGS.rsvps ? [rsvp] : collection === SLUGS.stats ? [{ id: 1 }] : [];
      return { docs, totalDocs: docs.length };
    },
    count: async ({ where }) => ({ totalDocs: orders(where).length }),
    findByID: async () => ({ id: 7, site: { id: 1 } }),
    update: async ({ collection, data }) => Object.assign(collection === SLUGS.orders ? order : rsvp, data),
    create: async ({ collection, data }) => ({ id: collection === SLUGS.rsvps ? 6 : 2, ...data }),
    db: { drizzle: {}, execute: async () => ({ rows: [{ confirmed_guests: 1 }] }) },
  };
  const buy = (replaces) =>
    createOrder({ payload, event: { ...event(GALA), site: { id: 1 }, startsAt: new Date(Date.now() + 14 * DAY).toISOString(), rsvp: { open: true } }, site: { id: 1 }, requested: [{ code: "general", quantity: 1 }], person: { name: "A", email: "a@example.test" }, replaces });
  return { payload, order, rsvp, buy };
}

test("saying it was paid, again and again, never holds places beyond a day from the start of the order", async () => {
  for (const status of ["unverified", "mismatch"]) {
    const { payload, order } = shop({ verdict: { status }, age: 5 * MINUTE });
    const limit = new Date(order.createdAt).getTime() + DAY;
    for (let i = 0; i < 3; i++) {
      await completeOrder({ payload, reference: REF, transaction: {} });
      assert.equal(new Date(order.holdExpiresAt).getTime(), limit, status);
    }
  }
  const old = { createdAt: new Date(0).toISOString(), holdExpiresAt: new Date(2 * DAY).toISOString() };
  assert.equal(holdAfterReport(old), old.holdExpiresAt, "a hold that is already longer is not cut short");
});

test("an order can only be replaced by someone who holds its reference", async () => {
  for (const replaces of [undefined, "", "MLKJHGFEDCBA", { $ne: null }]) {
    const { order, rsvp, buy } = shop();
    const out = await buy(replaces);
    assert.deepEqual([out.ok, out.status, out.reason], [false, 409, "in-progress"]);
    assert.deepEqual([order.status, rsvp.status], ["pending", "pending_payment"], "the first order is untouched");
  }
  const { order, rsvp, buy } = shop();
  assert.equal((await buy(REF)).ok, true, "the buyer themselves can start again");
  assert.deepEqual([order.status, rsvp.status], ["expired", "cancelled"]);
});

test("an order whose payment was reported is never replaced, even with its reference", async () => {
  for (const status of ["payment_reported", "payment_problem"]) {
    const { order, rsvp, buy } = shop({ status });
    const out = await buy(REF);
    assert.deepEqual([out.ok, out.status], [false, 409]);
    assert.deepEqual([order.status, rsvp.status], [status, "pending_payment"]);
  }
});

// ---- personal details --------------------------------------------------------------------------------------------------------------

test("erasing a buyer clears who they are and keeps the accounts; not while a payment is unsettled", async () => {
  const { payload, order } = shop({ status: "paid" });
  Object.assign(order, { name: "A", email: "a@example.test", phone: "1", lastTransaction: { name: "A" }, totalCents: 2500, providerRef: "9" });
  assert.equal(orderPersonalData.eraseBlocked(order), undefined);
  await orderPersonalData.erase({ payload, doc: order });
  assert.deepEqual([order.name, order.email, order.phone, order.lastTransaction], [null, null, null, null]);
  assert.deepEqual([order.reference, order.status, order.totalCents, order.providerRef], [REF, "paid", 2500, "9"]);
  for (const status of ["pending", "payment_reported", "payment_problem"]) assert.match(orderPersonalData.eraseBlocked({ status, reference: REF }), new RegExp(REF));
  for (const status of ["paid", "expired", "refunded"]) assert.equal(orderPersonalData.eraseBlocked({ status, reference: REF }), undefined);
});

test("a person's copy names the event and leaves out internal keys", () => {
  const out = rsvpPersonalData.toExport({ name: "A", email: "a@example.test", status: "confirmed", dedupeKey: "secret", event: { title: "Gala", startsAt: "2026-01-01T00:00:00Z" } });
  assert.equal(out.event, "Gala");
  assert.equal(JSON.stringify(out).includes("secret"), false);
});

test("buyers' details go only on sites that set a period, and only once the event ended that long ago", async () => {
  const now = new Date("2026-06-01T00:00:00Z");
  const ago = (days) => new Date(now.getTime() - days * DAY).toISOString();
  const cleared = [];
  const searched = [];
  const payload = {
    find: async ({ collection, where }) => {
      if (collection === SLUGS.settings) return { docs: [{ site: 1, orderRetentionDays: 30 }, { site: 2, orderRetentionDays: null }] };
      searched.push(where.and[0].site.equals);
      return { docs: [{ id: 1, event: { startsAt: ago(40) } }, { id: 2, event: { startsAt: ago(40), endsAt: ago(10) } }, { id: 3, event: null }] };
    },
    update: async ({ id, data }) => cleared.push([id, data.email]),
  };
  assert.equal(await pruneOrderDetails(payload, now), 1);
  assert.deepEqual(cleared, [[1, null]], "an event that ran on until ten days ago is not old enough");
  assert.deepEqual(searched, ["1"], "a site without a period keeps its orders as they are");
});

test("nobody is moved off the waiting list of an event that is over", async () => {
  let looked = false;
  const payload = { findByID: async () => ({ id: 7, site: 1, _status: "published", startsAt: new Date(Date.now() - 2 * DAY).toISOString(), rsvp: { open: true } }), find: async () => ((looked = true), { docs: [] }) };
  assert.deepEqual(await promoteWaitlist({ payload, eventId: 7 }), []);
  assert.equal(looked, false);
});

// ---- the email --------------------------------------------------------------------------------------------------------------------

test("the confirmation for a paid order lists the tickets, the total and the reference", () => {
  const order = { reference: "ABCDEFGH2345", currency: "CAD", totalCents: 6250, items: [{ label: "General admission", units: 2, totalCents: 5000 }, { label: "Student", units: 1, totalCents: 1250 }] };
  const m = buildMessage("confirmed", { rsvp: { name: "Alex", guests: 3 }, event: { title: "Gala", startsAt: "2026-11-14T23:30:00Z" }, site: { name: "Example" }, links: {}, order });
  assert.match(m.text, /2 x General admission: 50\.00 CAD/);
  assert.match(m.text, /Total paid: 62\.50 CAD/);
  assert.match(m.text, /Your reference: ABCDEFGH2345/);
  assert.match(m.html, /Total paid: 62\.50 CAD/);
});
