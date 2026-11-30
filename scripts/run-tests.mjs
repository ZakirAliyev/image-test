// Starts the production server (requires `npm run build`), runs the integration tests, stops the server.
// Set BASE_URL to test an already-running server instead.
import { spawn } from "node:child_process";

const PORT = process.env.TEST_PORT ?? "3123";
let server;
let base = process.env.BASE_URL;

if (!base) {
  base = `http://localhost:${PORT}`;
  server = spawn("npx", ["next", "start", "-p", PORT], { stdio: ["ignore", "inherit", "inherit"] });
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      if ((await fetch(`${base}/images/portrait.jpg`)).ok) break;
    } catch {}
    if (Date.now() > deadline) {
      server.kill();
      throw new Error("Server did not start — did you run `npm run build`?");
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

const tests = spawn(process.execPath, ["--test", "--test-concurrency=1", "tests/"], {
  stdio: "inherit",
  env: { ...process.env, BASE_URL: base },
});
tests.on("exit", (code) => {
  server?.kill();
  process.exit(code ?? 1);
});
