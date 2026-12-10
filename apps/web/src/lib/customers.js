// Customer form rules shared by the server actions and tests.

export const CUSTOMER_TYPES = {
  brokerage: "Real estate brokerage",
  agent: "Individual real estate agent",
  business: "Local business",
  builder: "Builder or contractor",
  property_manager: "Property manager",
  church_school: "Church or school",
  nonprofit: "Nonprofit or community group",
  government: "Government or campaign",
  individual: "Individual",
  other: "Other",
};

export const CUSTOMER_STATUSES = { lead: "Lead", active: "Active", inactive: "Inactive" };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(formData, name, max) {
  const value = String(formData.get(name) ?? "").trim();
  return value.length > max ? value.slice(0, max) : value;
}

/** Validates the add-customer form. Returns { value } or { error }. */
export function parseCustomerForm(formData) {
  const name = text(formData, "name", 160);
  const customerType = text(formData, "customer_type", 40) || "business";
  const status = text(formData, "status", 20) || "lead";
  const email = text(formData, "email", 254).toLowerCase();
  const phone = text(formData, "phone", 40);

  if (!name) return { error: "Enter the business or customer name." };
  if (!CUSTOMER_TYPES[customerType]) return { error: "Choose a customer type." };
  if (!CUSTOMER_STATUSES[status]) return { error: "Choose a status." };
  if (email && !EMAIL.test(email)) return { error: "That email address doesn't look right." };
  if (phone && !/^[0-9+().\-\s x]{7,}$/i.test(phone)) return { error: "That phone number doesn't look right." };

  return {
    value: {
      name,
      customer_type: customerType,
      status,
      contact_name: text(formData, "contact_name", 120) || null,
      email: email || null,
      phone: phone || null,
      notes: text(formData, "notes", 4000) || null,
      tax_exempt: formData.get("tax_exempt") === "on",
    },
  };
}

/** URL-safe organization slug with a short random suffix so names can repeat. */
export function makeShopSlug(name, random = Math.random) {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "shop";
  const suffix = Math.floor(random() * 36 ** 4).toString(36).padStart(4, "0");
  return `${base}-${suffix}`;
}
