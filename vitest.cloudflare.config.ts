import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./cloudflare/terry-bridge/wrangler.toml" },
      remoteBindings: false,
      miniflare: {
        bindings: {
          TERRY_BRIDGE_TOKEN: "bridge-test-token",
          TERRY_AGENT_CONNECTOR_TOKEN: "connector-test-token",
        },
      },
    }),
  ],
  test: {
    include: ["cloudflare/terry-bridge/test/**/*.test.ts"],
    testTimeout: 30_000,
    teardownTimeout: 5_000,
  },
});
