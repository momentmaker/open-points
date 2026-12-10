import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig({
  site: "https://op.iexj.com",
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  vite: {
    server: { fs: { allow: [".."] } },
    define: { "process.env.OP_REPO_ROOT": JSON.stringify(repoRoot) },
  },
});
