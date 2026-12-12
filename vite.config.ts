import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// No dev proxy: staff sign in through Keycloak via the Worker's /sso/* routes (worker/index.ts),
// so sign-in needs `wrangler dev`. ficium-auth, which /auth/* used to proxy to, retired 11 Dec 2026.
export default defineConfig({ plugins: [react()] });
