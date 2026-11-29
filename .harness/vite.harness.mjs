import { fileURLToPath } from "node:url";
import base from "../vite.config.ts";
const config = typeof base === "function" ? await base({ command: "serve", mode: "development" }) : base;
export default { ...config, root: fileURLToPath(new URL("..", import.meta.url)), cacheDir: "node_modules/.vite-harness", server: { ...config.server, port: 1421, strictPort: true, hmr: false } };
