// Quote form rules shared by the server actions and tests.

export const QUOTE_STATUSES = {
  draft: "Draft",
  sent: "Sent",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
};

/** Statuses an operator can set by hand. Accepting goes through accept_quote(). */
export const MANUAL_TRANSITIONS = {
  draft: ["sent", "declined"],
  sent: ["draft", "declined", "expired"],
  accepted: [],
  declined: ["draft"],
  expired: ["draft"],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function text(formData, name, max) {
  return String(formData.get(name) ?? "").trim().slice(0, max);
}

function number(formData, name) {
  const raw = String(formData.get(name) ?? "").trim().replace(/[$,%\s]/g, "");
  return raw === "" ? NaN : Number(raw);
}

export function isUuid(value) {
  return typeof value === "string" && UUID.test(value);
}

/** New-quote form. Tax is entered as a percent (7 = 7%). */
export function parseQuoteForm(formData) {
  const customerId = text(formData, "customer_id", 64);
  const title = text(formData, "title", 160);
  const dueDate = text(formData, "due_date", 10);
  const taxPercent = formData.get("tax_percent") === "" || formData.get("tax_percent") == null ? 0 : number(formData, "tax_percent");

  if (!isUuid(customerId)) return { error: "Choose a customer." };
  if (!title) return { error: "Give the quote a title, for example “Listing sign package”." };
  if (dueDate && (!DATE.test(dueDate) || Number.isNaN(Date.parse(dueDate)))) return { error: "Due date is not a valid date." };
  if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent >= 25) return { error: "Tax rate must be between 0 and 25%." };

  return {
    value: {
      customer_id: customerId,
      title,
      due_date: dueDate || null,
      tax_rate: Math.round(taxPercent * 100) / 10000,
      notes: text(formData, "notes", 4000) || null,
    },
  };
}

/** Quote line form: from the catalog (product_id) or custom. */
export function parseLineForm(formData) {
  const productId = text(formData, "product_id", 64);
  const description = text(formData, "description", 200);
  const quantity = number(formData, "quantity");
  const unitPrice = number(formData, "unit_price");

  if (productId && !isUuid(productId)) return { error: "Unknown product." };
  if (!description) return { error: "Describe the line item." };
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) return { error: "Quantity must be a whole number from 1 to 100,000." };
  if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1000000) return { error: "Unit price must be between $0 and $1,000,000." };

  return {
    value: {
      product_id: productId || null,
      description,
      details: text(formData, "details", 300) || null,
      quantity,
      unit_price: Math.round(unitPrice * 100) / 100,
    },
  };
}

/** Accept-quote form. Deposit is entered as a percent of the total. */
export function parseAcceptForm(formData) {
  const acceptedBy = text(formData, "accepted_by", 120);
  const depositPercent = number(formData, "deposit_percent");
  if (!acceptedBy) return { error: "Enter the name of the person who accepted the quote." };
  if (!Number.isFinite(depositPercent) || depositPercent < 0 || depositPercent > 100) return { error: "Deposit must be between 0 and 100%." };
  return { value: { acceptedBy, depositFraction: Math.round(depositPercent * 100) / 10000 } };
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatMoney(value) {
  const amount = Number(value);
  return usd.format(Number.isFinite(amount) ? amount : 0);
}

export function formatPercent(fraction) {
  return `${(Number(fraction) * 100).toFixed(2).replace(/\.?0+$/, "")}%`;
}
