import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PluginContext } from "@paperclipai/plugin-sdk";

let answeredCallbacks: Array<{ id: string; text?: string }> = [];
let stateStore: Record<string, unknown> = {};
let paperclipCalls: Array<{ url: string; auth?: string; body?: string }> = [];

vi.mock("../src/telegram-api.js", async () => {
  const actual = await vi.importActual("../src/telegram-api.js");
  return {
    ...actual,
    sendMessage: vi.fn(async () => 1),
    sendChatAction: vi.fn(),
    editMessage: vi.fn(async () => true),
    answerCallbackQuery: vi.fn(async (_c: unknown, _t: string, id: string, text?: string) => {
      answeredCallbacks.push({ id, text });
    }),
  };
});

const { handleUpdate } = await import("../src/worker.js");

const TOKEN_REF = "7f3c1e52-9b64-4c0a-8d21-5a6b7c8d9e0f";

// The board token can only be read when the company is known, like the real host.
function mockCtx(): PluginContext {
  return {
    http: {
      fetch: vi.fn(async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
        paperclipCalls.push({ url, auth: init?.headers?.Authorization, body: init?.body });
        return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => "" };
      }),
    },
    metrics: { write: vi.fn() },
    state: {
      get: vi.fn(async (key: { stateKey: string }) => stateStore[key.stateKey] ?? null),
      set: vi.fn(async (key: { stateKey: string }, value: unknown) => { stateStore[key.stateKey] = value; }),
      delete: vi.fn(async (key: { stateKey: string }) => { delete stateStore[key.stateKey]; }),
    },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    config: { get: vi.fn().mockResolvedValue({}) },
    secrets: {
      resolve: vi.fn(async (_ref: string, opts?: { companyId?: string }) => {
        if (!opts?.companyId) throw new Error("company required");
        return "board-secret";
      }),
    },
    issues: { get: vi.fn(), update: vi.fn() },
    agents: { invoke: vi.fn(), list: vi.fn().mockResolvedValue([]) },
    companies: { list: vi.fn().mockResolvedValue([]) },
  } as unknown as PluginContext;
}

const CONFIG = {
  telegramBotTokenRef: "tok-ref",
  defaultChatId: "999",
  approvalsChatId: "",
  approvalsTopicId: "",
  errorsChatId: "",
  errorsTopicId: "",
  digestChatId: "",
  digestTopicId: "",
  paperclipBaseUrl: "https://paperclip.example",
  paperclipBoardApiTokenRef: TOKEN_REF,
  paperclipPublicUrl: "",
  notifyOnIssueCreated: false,
  notifyOnIssueDone: false,
  notifyOnIssueAssigned: false,
  onlyNotifyIfAssignedTo: "",
  notifyOnApprovalCreated: false,
  onlyNotifyBoardApprovals: false,
  notifyOnAgentError: false,
  notifyOnAgentRunStarted: false,
  notifyOnAgentRunFinished: false,
  enableCommands: false,
  enableInbound: true,
  allowedTelegramUserIds: [],
  allowedTelegramChatIds: [],
  digestMode: "off" as const,
  dailyDigestTime: "",
  bidailySecondTime: "",
  tridailyTimes: "",
  topicRouting: false,
  maxAgentsPerThread: 5,
  escalationChatId: "",
  escalationTimeoutMs: 0,
  escalationDefaultAction: "defer" as const,
  escalationHoldMessage: "",
  briefAgentId: "",
  briefAgentChatIds: [],
  transcriptionApiKeyRef: "",
  maxSuggestionsPerHourPerCompany: 10,
  watchDeduplicationWindowMs: 86400000,
};

beforeEach(() => {
  answeredCallbacks = [];
  stateStore = {};
  paperclipCalls = [];
});

describe("card button pressed through handleUpdate", () => {
  it("answers Paperclip with the board token of the card's company", async () => {
    const ctx = mockCtx();
    // A card message has no msg_<chat>_<message> mapping: only the card's own state names the company.
    stateStore["ix_abc123def456"] = {
      sid: "abc123def456",
      companyId: "co-1",
      issueId: "issue-1",
      interactionId: "int-1",
      label: "ARS-1 — Test",
      kind: "request_confirmation",
      payload: { prompt: "ok?" },
      chatId: "999",
      messageId: 42,
      selected: [],
      qIndex: 0,
      answers: [],
      closed: false,
    };
    await handleUpdate(ctx, "bot-token", CONFIG as never, {
      update_id: 1,
      callback_query: {
        id: "cbq-1",
        from: { id: 555, username: "tester" },
        message: { message_id: 42, chat: { id: 999 }, text: "card" },
        data: "ix:acc:abc123def456",
      },
    } as never, "https://paperclip.example");

    expect(paperclipCalls).toHaveLength(1);
    expect(paperclipCalls[0]!.url).toBe("https://paperclip.example/api/issues/issue-1/interactions/int-1/accept");
    expect(paperclipCalls[0]!.auth).toBe("Bearer board-secret");
    expect(answeredCallbacks.at(-1)?.text).toBe("Sent");
  });
});
