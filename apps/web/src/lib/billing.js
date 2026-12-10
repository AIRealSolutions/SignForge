// SignForge's own billing: each shop pays for SignForge. Invoiced by hand for
// now; the SignForge admin page records plans and payments.

export const SUBSCRIPTION_STATUSES = {
  trial: "Free trial",
  active: "Active",
  past_due: "Past due",
  canceled: "Canceled",
  comp: "Free (no charge)",
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY = 86_400_000;
const daysUntil = (date, today) => Math.round((Date.parse(date) - Date.parse(today)) / DAY);
const read = (form, key) => String((typeof form.get === "function" ? form.get(key) : form[key]) ?? "").trim();

/**
 * Where a shop stands with SignForge on `today` (YYYY-MM-DD):
 * { label, tone: "success" | "info" | "warning" | "danger", warning (text or null) }.
 * The warning is shown to the shop on its Dashboard.
 */
export function planState(subscription, today) {
  if (!subscription) return { label: "No plan", tone: "", warning: null };
  const { status, trial_ends_on: trialEnds, paid_through: paidThrough } = subscription;
  if (status === "comp") return { label: SUBSCRIPTION_STATUSES.comp, tone: "success", warning: null };
  if (status === "canceled") return { label: "Canceled", tone: "danger", warning: "Your SignForge subscription is canceled. Contact SignForge to keep using it." };
  if (status === "past_due") return { label: "Past due", tone: "danger", warning: "Your SignForge payment is past due. Please pay your invoice to keep your account active." };
  if (status === "trial") {
    if (!trialEnds) return { label: "Free trial", tone: "info", warning: null };
    const left = daysUntil(trialEnds, today);
    if (left < 0) return { label: "Trial ended", tone: "danger", warning: `Your SignForge free trial ended on ${trialEnds}. Contact SignForge to start your subscription.` };
    return { label: `Free trial, ${left} day${left === 1 ? "" : "s"} left`, tone: left <= 7 ? "warning" : "info", warning: left <= 7 ? `Your SignForge free trial ends on ${trialEnds}.` : null };
  }
  // active
  if (paidThrough && paidThrough < today) {
    const late = -daysUntil(paidThrough, today);
    return { label: `Payment due (paid through ${paidThrough})`, tone: "warning", warning: late > 7 ? `Your SignForge subscription was paid through ${paidThrough}. Please pay your latest invoice.` : null };
  }
  return { label: paidThrough ? `Active, paid through ${paidThrough}` : "Active", tone: "success", warning: null };
}

/** The admin's plan form. Returns { value } or { error }. */
export function parseSubscriptionForm(form) {
  const value = {
    plan: read(form, "plan").slice(0, 40) || "standard",
    status: read(form, "status"),
    monthly_price: Number(read(form, "monthly_price") || 0),
    trial_ends_on: read(form, "trial_ends_on") || null,
    paid_through: read(form, "paid_through") || null,
    billing_email: read(form, "billing_email").toLowerCase().slice(0, 254) || null,
    notes: read(form, "notes").slice(0, 2000) || null,
  };
  if (!SUBSCRIPTION_STATUSES[value.status]) return { error: "Choose a status." };
  if (!Number.isFinite(value.monthly_price) || value.monthly_price < 0) return { error: "The monthly price must be 0 or more." };
  value.monthly_price = Math.round(value.monthly_price * 100) / 100;
  for (const key of ["trial_ends_on", "paid_through"]) {
    if (value[key] && (!DATE.test(value[key]) || Number.isNaN(Date.parse(value[key])))) return { error: "A date does not look right." };
  }
  if (value.billing_email && !EMAIL.test(value.billing_email)) return { error: "The billing email does not look right." };
  return { value };
}

/** Adds whole months to a YYYY-MM-DD date, keeping the day where it can. */
export function addMonths(date, months) {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/**
 * The admin's "Record payment" form. `months` (1–24) moves paid-through
 * forward from the later of the current paid-through date and the payment date.
 */
export function parsePaymentForm(form, { paidThrough = null } = {}) {
  const amount = Number(read(form, "amount"));
  const paidOn = read(form, "paid_on");
  const months = Number(read(form, "months") || 1);
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter the amount paid." };
  if (!DATE.test(paidOn) || Number.isNaN(Date.parse(paidOn))) return { error: "Enter the date it was paid." };
  if (!Number.isInteger(months) || months < 0 || months > 24) return { error: "Months covered must be 0 to 24." };
  const start = paidThrough && paidThrough > paidOn ? paidThrough : paidOn;
  return {
    value: {
      amount: Math.round(amount * 100) / 100,
      paid_on: paidOn,
      covers_through: months ? addMonths(start, months) : null,
      method: read(form, "method").slice(0, 40) || null,
      note: read(form, "note").slice(0, 500) || null,
    },
  };
}
