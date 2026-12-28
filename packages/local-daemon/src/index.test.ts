import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  matchLocalAgent,
  parseStreamJsonLine,
  processPendingMessage,
  resolveExecutionCwd,
  type LocalAgentConfig,
} from "./index.ts";

const AGY_AGENT: LocalAgentConfig = {
  id: "antigravity",
  label: "Antigravity",
  bin: "agy",
  aliases: ["antigravity", "ag"],
  buildArgs: (prompt) => ["-p", prompt],
};

describe("local-daemon helpers", () => {
  it("matches @mentions to available local CLI agents without hijacking cloud @gemini", () => {
    const geminiCli: LocalAgentConfig = {
      id: "gemini-cli",
      label: "Gemini CLI",
      bin: "gemini",
      aliases: ["gemini-cli"],
      buildArgs: (p) => ["-p", p],
    };
    assert.equal(matchLocalAgent(["ag"], [AGY_AGENT])?.id, "antigravity");
    assert.equal(matchLocalAgent(["gemini"], [AGY_AGENT, geminiCli]), null);
    assert.equal(matchLocalAgent(["gemini-cli"], [AGY_AGENT, geminiCli])?.id, "gemini-cli");
  });

  it("resolves project workspace_path when present and valid", () => {
    const res = resolveExecutionCwd(
      "proj-1",
      [{ id: "proj-1", name: "Demo", workspace_path: "/repo/demo" }],
      "/fallback",
      (p) => p === "/repo/demo"
    );
    assert.equal(res.cwd, "/repo/demo");
    assert.equal(res.projectName, "Demo");

    const fallback = resolveExecutionCwd(
      "proj-1",
      [{ id: "proj-1", name: "Demo", workspace_path: "/missing" }],
      "/fallback",
      () => false
    );
    assert.equal(fallback.cwd, "/fallback");
  });

  it("reports honest in_progress -> review lifecycle on CLI success", async () => {
    const patches: Array<{ status: string; error: string | null }> = [];
    const replies: Array<{ content: string; reply_to_id: string }> = [];

    const out = await processPendingMessage(
      {
        id: "m1",
        thread_id: "main",
        sender: "human",
        mentions: ["antigravity"],
        dispatch_status: "pending",
        content: "检查构建状态",
        created_at: new Date().toISOString(),
      },
      {
        agent: AGY_AGENT,
        projects: [],
        fallbackDir: process.cwd(),
        deviceName: "test-pc (CLI)",
        patchMessage: async (_id, body) => {
          if (body.dispatch_status) {
            patches.push({
              status: body.dispatch_status,
              error: body.dispatch_error ?? null,
            });
          }
        },
        postReply: async (body) => {
          replies.push({ content: body.content, reply_to_id: body.reply_to_id });
        },
        executeCli: async () => "构建正常",
      }
    );

    assert.equal(out.status, "review");
    assert.deepEqual(patches, [
      { status: "in_progress", error: null },
      { status: "review", error: null },
    ]);
    assert.equal(replies.length, 1);
    assert.equal(replies[0].content, "构建正常");
    assert.equal(replies[0].reply_to_id, "m1");
  });

  it("reports honest failed + dispatch_error on CLI error", async () => {
    const patches: Array<{ status: string; error: string | null }> = [];

    const out = await processPendingMessage(
      {
        id: "m2",
        thread_id: "main",
        sender: "human",
        mentions: ["antigravity"],
        dispatch_status: "pending",
        content: "触发失败",
        created_at: new Date().toISOString(),
      },
      {
        agent: AGY_AGENT,
        projects: [],
        fallbackDir: process.cwd(),
        deviceName: "test-pc (CLI)",
        patchMessage: async (_id, body) => {
          if (body.dispatch_status) {
            patches.push({
              status: body.dispatch_status,
              error: body.dispatch_error ?? null,
            });
          }
        },
        postReply: async () => {
          throw new Error("should not post reply on failure");
        },
        executeCli: async () => {
          throw new Error("CLI timeout");
        },
      }
    );

    assert.equal(out.status, "failed");
    assert.deepEqual(patches, [
      { status: "in_progress", error: null },
      { status: "failed", error: "CLI timeout" },
    ]);
  });

  it("parses stream-json tool, delta, and plain-text lines", () => {
    const tool = parseStreamJsonLine('{"type":"tool_use","tool_name":"read_file","summary":"README.md"}');
    assert.equal(tool?.kind, "tool");
    assert.match(String(tool?.text), /read_file/);

    const delta = parseStreamJsonLine('{"type":"content_block_delta","delta":"你好"}');
    assert.equal(delta?.isDelta, true);
    assert.equal(delta?.text, "你好");

    const plain = parseStreamJsonLine("正在构建项目...");
    assert.equal(plain?.kind, "text");
    assert.equal(plain?.text, "正在构建项目...");
  });
});
