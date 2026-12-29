import { SLUGS } from "./slugs.js";

// What the core's privacy requests (find, export, erase one person) do with this plugin's records. The core reads these from each
// collection's `custom.polysite.personalData`.

const eventOf = (doc) => (doc.event && typeof doc.event === "object" ? { event: doc.event.title ?? null, eventStartsAt: doc.event.startsAt ?? null } : {});

export const UNSETTLED = ["pending", "payment_reported", "payment_problem"];

// Erased by deleting it, which also gives the place back.
export const rsvpPersonalData = {
  emailField: "email",
  toExport: (doc) => ({
    registeredAt: doc.createdAt ?? null,
    ...eventOf(doc),
    name: doc.name,
    email: doc.email,
    phone: doc.phone ?? null,
    guests: doc.guests ?? 1,
    status: doc.status,
    staffNotes: doc.notes ?? null,
    consent: { explicit: Boolean(doc.consent?.given), statement: doc.consent?.statement ?? null },
  }),
};

/** Takes the buyer off an order and leaves what the accounts need: the reference, the tickets, the amounts and the provider's own id. */
export const anonymiseOrder = ({ payload, doc }) =>
  payload.update({ collection: SLUGS.orders, id: doc.id, data: { name: null, email: null, phone: null, lastTransaction: null }, overrideAccess: true });

export const orderPersonalData = {
  emailField: "email",
  toExport: (doc) => ({
    orderedAt: doc.createdAt ?? null,
    ...eventOf(doc),
    reference: doc.reference,
    status: doc.status,
    name: doc.name,
    email: doc.email,
    phone: doc.phone ?? null,
    tickets: doc.items ?? [],
    totalCents: doc.totalCents ?? null,
    currency: doc.currency ?? null,
    paidAt: doc.paidAt ?? null,
    paymentReport: doc.lastTransaction ?? null,
    staffNotes: doc.note ?? null,
  }),
  // Until the payment is settled, the buyer's details are the only way to match the money to a person.
  eraseBlocked: (doc) => (UNSETTLED.includes(doc.status) ? `The payment for ticket order ${doc.reference} isn't settled. Confirm it or release its places on the order's page, then try again.` : undefined),
  erase: anonymiseOrder,
};
