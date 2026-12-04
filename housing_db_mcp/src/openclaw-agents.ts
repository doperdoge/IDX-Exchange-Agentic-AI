import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
type AgentId = "knowledge" | "market-statistics" | "property-search" | "recommendation";

async function callAgent(agent: AgentId, query: string, userId: string): Promise<string> {
  if (!query.trim() || !userId.trim()) throw new Error("Provide a query and a user ID.");
  const session = "user-" + Buffer.from(userId, "utf8").toString("hex");
  const { stdout } = await run("openclaw", [
    "agent", "--agent", agent,
    "--session-key", session,
    "--message", query,
  ], { encoding: "utf8" });
  return stdout.trim();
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
