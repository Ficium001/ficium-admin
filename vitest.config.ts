import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["api/**/*.test.ts", "src/**/*.test.ts", "src/**/*.test.tsx", "server/**/*.test.ts", "scripts/**/*.test.ts", "worker/**/*.test.ts"], environment: "node" } });
