// The shop's AI team, one agent per department. Each one prepares work for a
// person to check; none of them sends anything to a customer on its own.

export const AGENT_TEAM = [
  {
    key: "reception",
    name: "Receptionist",
    role: "Client onboarding",
    status: "ready",
    href: "/intake",
    does: "Takes in new clients from your Start your project page (or your notes from a call), looks at the logos and photos they send, and writes the designer's brief: wording, brand colors, style, what each file shows, and what to ask the client. One click sends it to the Design agent.",
    never: "Never replies to the client or quotes a price. Flags any phone number the client did not give you.",
  },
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
    status: "ready",
    does: "Turns a customer's email or your call notes into a draft quote from your products and prices. Adds setup fees once, marks anything not in your catalog PRICE NEEDED, and lists what to check with the customer.",
    never: "Never sends a quote or changes prices.",
  },
  {
    key: "service",
    name: "Customer service",
    role: "Front desk",
    status: "ready",
    does: "Drafts follow-ups for proofs waiting on the customer, quotes with no answer and orders ready for pickup, and replies to a customer's message from what SignForge knows about their work. Every link, phone number and amount is checked against your records.",
    never: "Never sends anything: you open each draft in your own email or messages app.",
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

/** Starting customer requests for the sales agent. */
export const REQUEST_EXAMPLES = [
  "Hi! New listing going up Monday. I need 10 Just Listed yard signs (18x24) with stakes, plus 2 name riders with my name. Can I have them by Friday?",
  "Phone call: wants lettering on both doors of a white F-150, company name and phone, and 2 magnets for the tailgate. Also asked about a 4x8 sign for a job site.",
];
