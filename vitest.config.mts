import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(root, "./src"),
      // `server-only` throws outside the react-server condition, which Vitest
      // does not set. The guard still applies to the real Next build.
      "server-only": path.resolve(root, "./src/test/helpers/server-only-stub.ts"),
    },
  },
  test: {
    // Node by default; component tests opt into jsdom with a
    // `// @vitest-environment jsdom` docblock at the top of the file.
    environment: "node",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "src/**/*.int.test.ts"],
    exclude: ["node_modules/**", ".next/**", "e2e/**"],
    // Integration suites share one database, so they must not interleave.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/lib/**", "src/server/**", "src/schemas/**"],
    },
  },
});
