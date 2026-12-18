import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
type AgentId = "knowledge" | "market-statistics" | "property-search" | "recommendation";

// Agent turns can take a while (tool calls + DB queries). Override with OPENCLAW_TIMEOUT_MS.
const TIMEOUT_MS = Number(process.env.OPENCLAW_TIMEOUT_MS) || 5 * 60 * 1000;

// On Windows, npm installs `openclaw` as a .cmd shim. execFile cannot launch .cmd files
// (ENOENT / EINVAL), and running it through a shell would expose user text to cmd.exe.
// So we find the package's openclaw.mjs next to the shim and run it with Node directly.
// Set OPENCLAW_BIN to override (a path to openclaw.mjs or to an executable).
function resolveOpenClaw(): { file: string; prefix: string[] } {
  const override = process.env.OPENCLAW_BIN;
  if (override) {
    return override.endsWith(".mjs") || override.endsWith(".js")
      ? { file: process.execPath, prefix: [override] }
      : { file: override, prefix: [] };
  }
  if (process.platform === "win32") {
    for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
      if (!dir || !existsSync(path.join(dir, "openclaw.cmd"))) continue;
      const script = path.join(dir, "node_modules", "openclaw", "openclaw.mjs");
      if (existsSync(script)) return { file: process.execPath, prefix: [script] };
    }
  }
  return { file: "openclaw", prefix: [] };
}

const openclaw = resolveOpenClaw();

/** Run an OpenClaw CLI command and return its stdout. */
export async function runOpenClaw(args: string[]): Promise<string> {
  const { stdout } = await run(openclaw.file, [...openclaw.prefix, ...args], {
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024, // --json output includes run metadata and can be large
    windowsHide: true,
  });
  return stdout;
}

// `openclaw agent --json` returns { status, result: { payloads: [{ text }] , meta } }.
function extractReply(stdout: string): string {
  const start = stdout.indexOf("{");
  if (start === -1) return stdout.trim();
  try {
    const parsed = JSON.parse(stdout.slice(start));
    if (parsed.status && parsed.status !== "ok") {
      throw new Error(`OpenClaw agent run ended with status "${parsed.status}": ${parsed.summary ?? ""}`);
    }
    const payloads: Array<{ text?: string | null }> = parsed.result?.payloads ?? [];
    return payloads.map(p => p.text ?? "").filter(Boolean).join("\n\n").trim();
  } catch (err) {
    if (err instanceof SyntaxError) return stdout.trim(); // not JSON: return the raw text
    throw err;
  }
}

async function callAgent(agent: AgentId, query: string, userId: string): Promise<string> {
  if (!query.trim() || !userId.trim()) throw new Error("Provide a query and a user ID.");
  const session = "user-" + Buffer.from(userId, "utf8").toString("hex");
  const stdout = await runOpenClaw([
    "agent", "--agent", agent,
    "--session-key", session,
    "--message", query,
    "--json",
  ]);
  return extractReply(stdout);
}

export function searchAgent(query: string, userId: string) {
  return callAgent("property-search", query, userId);
}

export function marketAgent(query: string, userId: string) {
  return callAgent("market-statistics", query, userId);
}

export function recommendationAgent(query: string, userId: string) {
  return callAgent("recommendation", query, userId);
}

export function knowledgeAgent(query: string, userId: string) {
  return callAgent("knowledge", query, userId);
}
