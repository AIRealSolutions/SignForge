"use client";

import { usePathname } from "next/navigation";

/** Hides the shop's navigation on pages meant for customers (proof links). */
export default function SiteChrome({ children }) {
  const pathname = usePathname();
  if (pathname?.startsWith("/p/")) return null;
  return children;
}
