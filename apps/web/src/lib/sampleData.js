// Shown on the Customers page until Supabase is connected. Fictional data only.
export const SAMPLE_CUSTOMERS = [
  { id: "sample-1", name: "Harbor Point Realty", customer_type: "brokerage", contact_name: "Jamie Rivera", email: "office@example.com", phone: "910-555-0101", status: "active" },
  { id: "sample-2", name: "Cape Fear Builders", customer_type: "builder", contact_name: "Jordan Ellis", email: "jordan@example.com", phone: "910-555-0148", status: "active" },
  { id: "sample-3", name: "Southport Community Church", customer_type: "church_school", contact_name: "Angela Moore", email: "church@example.com", phone: "910-555-0182", status: "lead" },
];

// Shown on the Quotes page until Supabase is connected. Fictional data only.
export const SAMPLE_QUOTES = [
  { id: "sample-q1", number: "Q-1008", title: "Listing sign package", customer: "Harbor Point Realty", total: 410.88, status: "draft" },
  { id: "sample-q2", number: "Q-1007", title: "Jobsite signs and truck lettering", customer: "Cape Fear Builders", total: 1840, status: "sent" },
  { id: "sample-q3", number: "Q-1006", title: "Volunteer shirts", customer: "Southport Community Church", total: 1150, status: "accepted" },
];
