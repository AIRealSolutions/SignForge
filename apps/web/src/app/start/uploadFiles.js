"use client";

import { EPS_TYPE, EPS_TYPES } from "../../lib/eps";
import { filePath } from "../../lib/intake";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";

// Phones often hand over HEIC and some PDFs without a type.
// EPS arrives under several names (or none); it is stored as application/postscript.
const TYPE_BY_EXTENSION = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", heic: "image/heic", pdf: "application/pdf", eps: EPS_TYPE };
export function typeOf(file) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "eps" || EPS_TYPES.includes(file.type)) return EPS_TYPE;
  return file.type || TYPE_BY_EXTENSION[extension] || "";
}

/**
 * Sends files straight from the browser into the request's private folder,
 * then records each one on the request. `items` are { key, file, kind };
 * `onStatus(key, status)` reports uploading / sent / failed. Returns the names
 * that failed. `firstIndex` numbers the files after ones already there.
 */
export async function uploadIntakeFiles(intakeId, items, onStatus, firstIndex = 0) {
  const supabase = createSupabaseBrowserClient();
  const failed = [];
  for (const [index, item] of items.entries()) {
    onStatus(item.key, "uploading");
    const path = filePath(intakeId, firstIndex + index, item.file.name);
    const type = typeOf(item.file);
    try {
      const body = await item.file.arrayBuffer();
      const upload = await supabase.storage.from("client-files").upload(path, body, { contentType: type, upsert: false });
      if (upload.error) throw upload.error;
      const attach = await supabase.rpc("attach_intake_file", {
        p_intake: intakeId, p_path: path, p_name: item.file.name, p_kind: item.kind, p_type: type, p_size: item.file.size,
      });
      if (attach.error) throw attach.error;
      onStatus(item.key, "sent");
    } catch {
      onStatus(item.key, "failed");
      failed.push(item.file.name);
    }
  }
  return failed;
}
