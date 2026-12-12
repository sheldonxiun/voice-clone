import path from "node:path";
import nextEnv from "@next/env";

export function prepareLocalEnvironment(root, dev) {
  nextEnv.loadEnvConfig(root, dev);
  process.env.DATA_DIR = path.resolve(root, process.env.DATA_DIR?.trim() || "data");
}
