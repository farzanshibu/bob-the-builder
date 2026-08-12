/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    /**
     * TypeScript 7 is the native port and no longer exposes the JS compiler API
     * Next reaches for during `next build`. This runs `tsc` as a CLI instead,
     * which is what the build error itself recommends.
     */
    useTypeScriptCli: true
  },
  /**
   * Dev-only asset requests are blocked unless they come from the host the
   * server was started with. This machine's LAN address needs listing so the
   * app is reachable from other devices on the network during development.
   */
  allowedDevOrigins: ["10.10.10.60"],
  /**
   * These packages read files, spawn processes or use Node built-ins, so they
   * must stay outside the server bundle. Renamed from
   * `experimental.serverComponentsExternalPackages` in Next 15.
   */
  serverExternalPackages: [
    "docxtemplater",
    "docxtemplater-image-module-free",
    "pizzip",
    "exceljs",
    "mammoth",
    "archiver"
  ]
};
export default nextConfig;
