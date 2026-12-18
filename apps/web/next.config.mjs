/** @type {import('next').NextConfig} */
const nextConfig = {
  // Cut jobs are built on the server, which outlines text with the Design
  // Studio's fonts (lib/serverFonts.js). Ship the font files with the pages
  // that build jobs.
  outputFileTracingIncludes: {
    "/orders/[id]": ["./public/fonts/*.woff"],
    "/production": ["./public/fonts/*.woff"],
  },
};

export default nextConfig;
