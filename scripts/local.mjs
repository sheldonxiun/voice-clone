import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { prepareLocalEnvironment } from "./local-environment.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const [command = "dev", ...args] = process.argv.slice(2);
if (!["dev", "build", "start"].includes(command)) throw new Error("Unsupported local command");
prepareLocalEnvironment(root, command === "dev");
const require = createRequire(new URL("../apps/local/package.json", import.meta.url));
const defaults = command === "build" ? [] : ["--hostname", "127.0.0.1", "--port", "3000"];
process.chdir(root);
const cli = require.resolve("next/dist/bin/next");
process.argv = [process.execPath, cli, command, path.join(root, "apps/local"), ...defaults, ...args];
await import(pathToFileURL(cli).href);
