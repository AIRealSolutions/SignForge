export const ORDER_STATUSES = {
  awaiting_artwork: "Awaiting artwork",
  awaiting_proof: "Proof sent",
  approved: "Artwork approved",
  in_production: "In production",
  ready: "Ready",
  completed: "Completed",
  canceled: "Canceled",
};

export const ORDER_PILL = { awaiting_artwork: "warning", awaiting_proof: "info", approved: "success", in_production: "info", ready: "success", completed: "", canceled: "" };

export const PROOF_STATUSES = { pending: "Waiting for customer", approved: "Approved", changes_requested: "Changes requested" };

/** What the shop should do next for an order. */
export function nextStep(status) {
  return {
    awaiting_artwork: "Design the artwork and send a proof.",
    awaiting_proof: "Waiting for the customer to answer the proof.",
    approved: "Start production: put the cut jobs on the production board.",
    in_production: "Cutting: follow it on the production board.",
    ready: "Ready for pickup or install.",
    completed: "Done.",
    canceled: "Canceled.",
  }[status] || "";
}
