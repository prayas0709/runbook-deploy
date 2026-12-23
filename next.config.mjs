/** @type {import('next').NextConfig} */
const repo = "runbook-deploy";
const nextConfig = {
  output: "export",
  trailingSlash: true,
  basePath: `/${repo}`,
  images: { unoptimized: true },
  // The runtime is plain TypeScript written for Node, so its relative imports carry .js extensions.
  webpack: (config) => {
    config.resolve.extensionAlias = { ...(config.resolve.extensionAlias || {}), ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
};
export default nextConfig;
