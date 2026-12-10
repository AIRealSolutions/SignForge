"use client";

import { usePathname } from "next/navigation";

/**
 * Hides the shop's staff navigation on pages meant for customers: proof links,
 * the Start your project form, and the shop's own home page (signandscreen.com),
 * which have the shop's own header instead.
 */
export default function SiteChrome({ children, publicHome = false }) {
  const pathname = usePathname();
  if (pathname?.startsWith("/p/") || pathname === "/start") return null;
  if (publicHome && pathname === "/") return null;
  return children;
}
