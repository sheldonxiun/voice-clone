import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { VoiceStore } from "../apps/local/src/server/db";

const root = fileURLToPath(new URL("../", import.meta.url));
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function environment(files: Record<string, string>, overrides: Record<string, string> = {}, dev = false) {
  const dir = mkdtempSync(path.join(tmpdir(), "voice-env-"));
  dirs.push(dir);
  for (const [name, contents] of Object.entries(files)) writeFileSync(path.join(dir, name), contents);
  const env = { ...process.env };
  for (const key of ["NODE_ENV", "DATA_DIR", "FISH_MODEL", "FISH_API_KEY", "__NEXT_PROCESSED_ENV"]) delete env[key];
  Object.assign(env, overrides);
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { prepareLocalEnvironment } from ${JSON.stringify(new URL("../scripts/local-environment.mjs", import.meta.url).href)};
    prepareLocalEnvironment(${JSON.stringify(dir)}, ${dev});
    console.log(JSON.stringify({ dataDir: process.env.DATA_DIR, model: process.env.FISH_MODEL }));
  `], { env, cwd: tmpdir(), encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  return { dir, ...JSON.parse(result.stdout.trim().split("\n").at(-1)!) };
}

it("loads root environment files from another working directory and preserves environment precedence", () => {
  const files = { ".env": "FISH_MODEL=s1\nDATA_DIR=base", ".env.local": "FISH_MODEL=s2-pro\nDATA_DIR=local" };
  const fromFile = environment(files);
  expect(fromFile.model).toBe("s2-pro");
  expect(fromFile.dataDir).toBe(path.join(fromFile.dir, "local"));
  const system = environment(files, { FISH_MODEL: "s3-pro", DATA_DIR: tmpdir() });
  expect(system.model).toBe("s3-pro");
  expect(system.dataDir).toBe(path.resolve(tmpdir()));
});

it("uses the repository-relative default and development environment override", () => {
  const defaults = environment({});
  expect(defaults.dataDir).toBe(path.join(defaults.dir, "data"));
  const dev = environment({ ".env.local": "FISH_MODEL=s1", ".env.development.local": "FISH_MODEL=s2-pro" }, {}, true);
  expect(dev.model).toBe("s2-pro");
});

it("keeps records after reopening a database at an absolute launch-resolved path", () => {
  const { dataDir } = environment({ ".env": "DATA_DIR=storage" });
  const dbPath = path.join(dataDir, "voices.db");
  const first = new VoiceStore(dbPath);
  try { first.insert({ id: "persistent", name: "保留的声音", state: "trained" }); } finally { first.close(); }
  const reopened = new VoiceStore(dbPath);
  try { expect(reopened.get("persistent")?.name).toBe("保留的声音"); } finally { reopened.close(); }
});

it("keeps preview and migrations on the original local D1 storage and migration identity", () => {
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  for (const name of ["cloud:preview", "cloud:db:migrate"]) {
    expect(pkg.scripts[name]).toContain("--persist-to deploy/.wrangler/state");
    expect(pkg.scripts[name]).toContain("--config deploy/wrangler.jsonc");
  }
  const config = JSON.parse(readFileSync(path.join(root, "deploy/wrangler.jsonc"), "utf8"));
  expect(path.resolve(root, "deploy", config.d1_databases[0].migrations_dir)).toBe(path.join(root, "deploy/migrations"));
  expect(config.d1_databases[0].database_name).toBe("voice-clone-studio");
});
