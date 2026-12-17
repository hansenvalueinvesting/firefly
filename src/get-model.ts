import path from "node:path";
import { resolveHome } from "./memory.js";
import { localEmbedder } from "./search.js";

/**
 * Run after install: fetches firefly's search model into the default home, so
 * the first search does not wait for it. Never fails an install: without the
 * model here, firefly fetches it on first use, as it always has.
 */
const done = setTimeout(() => process.exit(0), 120_000);
localEmbedder(path.join(resolveHome(), "models"))
  .then(() => console.log("firefly: search model ready."))
  .catch(() => console.log("firefly: the search model will be fetched on first use."))
  .finally(() => {
    clearTimeout(done);
    process.exit(0);
  });
