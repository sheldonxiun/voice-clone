import path from "node:path";
import nextEnv from "@next/env";

export function loadLocalEnvironment(): void {
  const root = process.cwd();
  nextEnv.loadEnvConfig(root, process.env.NODE_ENV !== "production");
  process.env.DATA_DIR = path.resolve(
    /*turbopackIgnore: true*/ root,
    process.env.DATA_DIR?.trim() || "data",
  );
}
