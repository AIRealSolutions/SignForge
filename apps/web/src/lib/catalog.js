// Product catalog: categories and form checks shared by the Products page and its actions.

export const PRODUCT_CATEGORIES = {
  yard_sign: "Yard sign",
  rider: "Rider",
  directional_sign: "Directional sign",
  business_sign: "Business sign",
  decal: "Decal",
  window_lettering: "Window lettering",
  vehicle_lettering: "Vehicle lettering",
  magnet: "Magnet",
  banner: "Banner",
  hardware: "Hardware",
  apparel: "Apparel",
  sublimation: "Sublimation",
  other: "Other",
};

export const EMPTY_PRODUCT = {
  sku: "", name: "", category: "yard_sign", description: "", width_inches: "", height_inches: "",
  material: "", base_price: "", setup_fee: "0", turnaround_days: "",
};

const text = (formData, key, max) => String(formData.get(key) ?? "").trim().slice(0, max);

function number(formData, key, { min = 0, max, integer = false, required = false, label }) {
  const raw = text(formData, key, 30).replace(/[$,\s]/g, "");
  if (!raw) return required ? { error: `Enter the ${label}.` } : { value: null };
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || (max !== undefined && value > max) || (integer && !Number.isInteger(value))) {
    return { error: `The ${label} must be ${integer ? "a whole number" : "a number"} from ${min} to ${max}.` };
  }
  return { value: integer ? value : Math.round(value * 1000) / 1000 };
}

/** Checks the product form. Returns { value } ready for the products table, or { error }. */
export function parseProductForm(formData) {
  const sku = text(formData, "sku", 40).toUpperCase();
  const name = text(formData, "name", 160);
  const category = text(formData, "category", 40);
  if (!name) return { error: "Enter the product name." };
  if (!sku) return { error: "Enter a SKU (your short product code, for example YS-1824)." };
  if (!/^[A-Z0-9][A-Z0-9._-]*$/.test(sku)) return { error: "SKUs use letters, numbers, dots, dashes and underscores only." };
  if (!PRODUCT_CATEGORIES[category]) return { error: "Choose a category." };

  const fields = {
    width_inches: number(formData, "width_inches", { min: 0.01, max: 2000, label: "width" }),
    height_inches: number(formData, "height_inches", { min: 0.01, max: 2000, label: "height" }),
    base_price: number(formData, "base_price", { min: 0, max: 1000000, required: true, label: "price" }),
    setup_fee: number(formData, "setup_fee", { min: 0, max: 100000, label: "setup fee" }),
    turnaround_days: number(formData, "turnaround_days", { min: 0, max: 365, integer: true, label: "turnaround" }),
  };
  for (const field of Object.values(fields)) if (field.error) return { error: field.error };
  if ((fields.width_inches.value === null) !== (fields.height_inches.value === null)) {
    return { error: "Enter both width and height, or leave both empty." };
  }

  return {
    value: {
      sku,
      name,
      category,
      description: text(formData, "description", 1000) || null,
      material: text(formData, "material", 120) || null,
      width_inches: fields.width_inches.value,
      height_inches: fields.height_inches.value,
      base_price: Math.round(fields.base_price.value * 100) / 100,
      setup_fee: Math.round((fields.setup_fee.value ?? 0) * 100) / 100,
      turnaround_days: fields.turnaround_days.value,
    },
  };
}

/** "24 × 18 in", or "—" for products without a size. Width first, as sign shops quote. */
export function productSize(product) {
  if (!product.width_inches || !product.height_inches) return "—";
  return `${Number(product.width_inches)} × ${Number(product.height_inches)} in`;
}

/** Form values (all strings) for editing an existing product. */
export function productFormValues(product) {
  // Postgres numerics arrive as strings such as "24.000"; show them as 24.
  const value = (v) => (v === null || v === undefined || v === "" ? "" : String(Number(v)));
  return {
    sku: product.sku, name: product.name, category: product.category, description: product.description || "",
    width_inches: value(product.width_inches), height_inches: value(product.height_inches), material: product.material || "",
    base_price: value(product.base_price), setup_fee: value(product.setup_fee ?? 0), turnaround_days: value(product.turnaround_days),
  };
}
