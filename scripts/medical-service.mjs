import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const checkout = new URL("../medical-service/", import.meta.url);
const require = createRequire(new URL("package.json", checkout));
const { register } = require("tsx/esm/api");
const { serve } = require("@hono/node-server");

const typescript = register({ namespace: "medical-service" });
const [{ app }, { store }] = await Promise.all([
  typescript.import(new URL("src/service/app.ts", checkout).href, import.meta.url),
  typescript.import(new URL("src/service/store.ts", checkout).href, import.meta.url),
]);

const hostname = "127.0.0.1";
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

await store.bootstrap(fileURLToPath(new URL("data/", checkout)));
serve({ fetch: app.fetch, hostname, port }, () => {
  console.log(`Medical appointment service listening on http://${hostname}:${port}`);
});
