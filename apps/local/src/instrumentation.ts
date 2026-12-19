export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { loadLocalEnvironment } = await import("./instrumentation-node");
    loadLocalEnvironment();
  }
}
