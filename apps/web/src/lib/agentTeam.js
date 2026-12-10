// The shop's AI team, one agent per department. Each one prepares work for a
// person to check; none of them sends anything to a customer on its own.

export const AGENT_TEAM = [
  {
    key: "design",
    name: "Design",
    role: "Graphic designer",
    status: "ready",
    does: "Lays out a first draft of a sign from a short brief: size, blank, headline, phone, arrows and panels, in the customer's brand colors. Checks spacing, contrast, letter height and the safe area, then saves it for you to finish in the Design Studio.",
    never: "Never sends a proof. Never makes up phone numbers, addresses or prices.",
  },
  {
    key: "sales",
    name: "Sales",
    role: "Estimator",
    status: "planned",
    does: "Turns a customer's request (email or call notes) into a draft quote from your products and prices, and flags anything it could not price.",
    never: "Never sends a quote or changes prices.",
  },
  {
    key: "service",
    name: "Customer service",
    role: "Front desk",
    status: "planned",
    does: "Drafts replies and follow-ups: proofs waiting on the customer, quotes with no answer, orders ready for pickup.",
    never: "Never sends a message without your OK.",
  },
  {
    key: "production",
    name: "Production",
    role: "Shop floor planner",
    status: "planned",
    does: "Orders the cut queue by due date and material, groups jobs that share a vinyl color, and warns about orders that will be late.",
    never: "Never starts the cutter.",
  },
  {
    key: "bookkeeping",
    name: "Bookkeeping",
    role: "Office manager",
    status: "planned",
    does: "Lists balances due and deposits not yet collected, and drafts payment reminders.",
    never: "Never takes or refunds a payment.",
  },
];

/** Starting briefs the shop can pick and edit. */
export const BRIEF_EXAMPLES = [
  "Open house yard sign for this Sunday 1–4 PM. Headline OPEN HOUSE, arrow pointing right, agent phone 910-555-0142.",
  "For sale sign for a HUD home: FOR SALE, HUD HOME, call 910-555-0142. Bold and simple, readable from the road.",
  "Grand opening banner-style sign for a coffee shop called Harbor Grounds: GRAND OPENING, Saturday 8 AM, free coffee.",
];
