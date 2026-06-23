import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Pure unit tests (node env). Path alias mirrors tsconfig "@/*" → ./src/*.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/__tests__/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
