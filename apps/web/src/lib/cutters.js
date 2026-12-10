// Cutters connected over the internet (the Raspberry Pi by the GS-24).

const STATUS_LABELS = {
  sent: "Waiting for the cutter",
  received: "At the cutter: approve to cut",
  running: "Cutting",
  completed: "Cut",
  failed: "Problem",
  canceled: "Canceled",
};

export function cutterJobLabel(status) {
  return STATUS_LABELS[status] || status;
}

/** "Seen 3 minutes ago", from the last time the cutter checked in. */
export function seenLabel(lastSeenAt, now = new Date()) {
  if (!lastSeenAt) return "Not connected yet";
  const minutes = Math.floor((now - new Date(lastSeenAt)) / 60000);
  if (minutes < 2) return "Online";
  if (minutes < 60) return `Seen ${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `Seen ${hours} hour${hours === 1 ? "" : "s"} ago`;
  return `Seen ${Math.floor(hours / 24)} days ago`;
}

/** The one line to paste on the Pi. The URL and publishable key are public; the cutter key is the secret. */
export function cutterConnectCommand(config, key) {
  if (!config || !key) return null;
  return `./target/release/signforge-engine connect ${config.url} ${config.key} ${key}`;
}
