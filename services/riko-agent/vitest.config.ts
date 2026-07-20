import { defineConfig } from "vitest/config";

// Standalone service test config (node env). No path alias — the service uses
// relative imports only and never imports Next.js/@ app code.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/__tests__/**/*.test.ts"],
  },
});
