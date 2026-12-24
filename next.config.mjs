/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  trailingSlash: true,
  images: { unoptimized: true },
  transpilePackages: ["three"],
  // Jalebi Games replaced Meter Mama in the portfolio; keep old links working.
  redirects: async () => [{ source: "/work/meter-mama", destination: "/work/jalebi-games/", permanent: true }],
};

export default nextConfig;
