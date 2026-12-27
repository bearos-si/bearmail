import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

const base = process.env.MTNMAIL_WEBUI_BASE || "/";
const hostedWebmail = base.startsWith("/mtnmail");

export default defineConfig({
  base,
  plugins: [react(), {
    name: "hosted-webmail-brand",
    transformIndexHtml: (html) => hostedWebmail
      ? html.replace('<html lang="en">', '<html lang="en" data-product="mtnmail">')
        .replace("<title>BearMail</title>", "<title>MTNMail</title>")
        .replace('content="#f5f5f7"', 'content="#f5f5ef"')
        .replace(/<link rel="icon" href="[^"]*icon\.svg"[^>]*>/,
          [
            '<link rel="icon" href="/favicon.ico?v=2" sizes="16x16 32x32 48x48 64x64" />',
            '<link rel="icon" href="/favicon-32.png?v=2" type="image/png" sizes="32x32" />',
            '<link rel="icon" href="/brand.svg" type="image/svg+xml" sizes="any" />',
            '<link rel="mask-icon" href="/safari-pinned-tab.svg" color="#194d3c" />',
          ].join("\n    ")) : html,
    generateBundle() {
      if (!hostedWebmail) return;
      const manifest = JSON.parse(readFileSync(new URL("./public/manifest.webmanifest", import.meta.url), "utf8"));
      Object.assign(manifest, {
        name: "MTNMail", short_name: "MTNMail", start_url: base,
        background_color: "#f5f5ef", theme_color: "#f5f5ef",
        icons: [{ src: "/brand.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
      });
      this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: JSON.stringify(manifest, null, 2) });
    },
  }],
  server: { port: 4173 },
  preview: { port: 4173 },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
  },
});
