import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  handleInteractionCallback,
  renderCard,
  shortId,
  takeInteractionText,
  wantsHuman,
  type CardState,
  type Interaction,
} from "../src/interactions.js";

function card(kind: string, payload: Record<string, unknown>, extra: Partial<CardState> = {}): CardState {
  return {
    sid: "abc123def456",
    companyId: "c1",
    issueId: "i1",
    interactionId: "abc123de-f456-0000-0000-000000000000",
    label: "ARS-1 — Test",
    kind,
    payload,
    chatId: "42",
    messageId: 7,
    selected: [],
    qIndex: 0,
    answers: [],
    closed: false,
    ...extra,
  };
}

function makeCtx(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));
  const calls: Array<{ url: string; body: string }> = [];
  const ctx = {
    state: {
      get: vi.fn(async (k: { stateKey: string }) => store.get(k.stateKey) ?? null),
      set: vi.fn(async (k: { stateKey: string }, v: unknown) => { store.set(k.stateKey, v); }),
      delete: vi.fn(async (k: { stateKey: string }) => { store.delete(k.stateKey); }),
    },
    http: {
      fetch: vi.fn(async (url: string, init?: { body?: string }) => {
        calls.push({ url, body: init?.body ?? "" });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 9 } }), text: async () => "" };
      }),
    },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    metrics: { write: vi.fn() },
  };
  return { ctx: ctx as never, store, calls };
}

const api = (calls: Array<{ url: string; body: string }>) => calls.filter((c) => c.url.includes("/api/issues/"));

describe("renderCard", () => {
  it("shows accept and reject buttons for a confirmation", () => {
    const { text, keyboard } = renderCard(card("request_confirmation", { prompt: "Send it?", acceptLabel: "Yes", rejectLabel: "No" }));
    expect(text).toContain("ARS-1");
    expect(text).toContain("Send it?");
    expect(keyboard[0]!.map((b) => b.callback_data)).toEqual(["ix:acc:abc123def456", "ix:rej:abc123def456"]);
  });

  it("shows one toggle per option for a checkbox confirmation and marks the selected ones", () => {
    const { keyboard, text } = renderCard(card("request_checkbox_confirmation",
      { prompt: "Pick", options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }] }, { selected: [1] }));
    expect(keyboard).toHaveLength(3);
    expect(keyboard[0]![0]!.text).toContain("☐");
    expect(keyboard[1]![0]!.text).toContain("☑");
    expect(text).toContain("Beta");
  });

  it("offers a type-your-answer button for a free text question", () => {
    const { keyboard } = renderCard(card("ask_user_questions",
      { questions: [{ id: "q", prompt: "Code?", options: [{ id: "paperclip_text_answer", label: "Type an answer", freeText: true }] }] }));
    expect(keyboard.flat().map((b) => b.callback_data)).toEqual(["ix:ans:abc123def456"]);
  });

  it("says a request cannot be answered here when the kind is unsupported", () => {
    const { text, keyboard } = renderCard(card("suggest_tasks", { prompt: "Create tasks?" }));
    expect(keyboard).toEqual([]);
    expect(text).toContain("Paperclip");
  });
});

describe("helpers", () => {
  it("builds a 12 character id without dashes", () => {
    expect(shortId("abc123de-f456-7890-aaaa-bbbbbbbbbbbb")).toBe("abc123def456");
  });
  it("skips requests that only an agent may answer", () => {
    const base = { id: "x", issueId: "i", kind: "request_confirmation", payload: {} } as Interaction;
    expect(wantsHuman({ ...base, status: "pending", effectiveResolverPolicy: "human_only" })).toBe(true);
    expect(wantsHuman({ ...base, status: "pending", effectiveResolverPolicy: "agent_only" })).toBe(false);
    expect(wantsHuman({ ...base, status: "accepted", effectiveResolverPolicy: "human_only" })).toBe(false);
  });
});

describe("button presses", () => {
  let env: ReturnType<typeof makeCtx>;
  beforeEach(() => { env = makeCtx(); });

  it("accepts a confirmation and closes the card", async () => {
    const state = card("request_confirmation", { prompt: "ok?" });
    env.store.set("ix_abc123def456", state);
    await handleInteractionCallback(env.ctx, "tok", "q1", "ix:acc:abc123def456", "http://hub", "board");
    const sent = api(env.calls);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("http://hub/api/issues/i1/interactions/abc123de-f456-0000-0000-000000000000/accept");
    expect((env.store.get("ix_abc123def456") as CardState).closed).toBe(true);
  });

  it("sends the selected option ids when a checkbox list is approved", async () => {
    const state = card("request_checkbox_confirmation", { options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    env.store.set("ix_abc123def456", state);
    await handleInteractionCallback(env.ctx, "tok", "q1", "ix:t:abc123def456:1", "http://hub", "board");
    await handleInteractionCallback(env.ctx, "tok", "q2", "ix:apv:abc123def456", "http://hub", "board");
    expect(JSON.parse(api(env.calls)[0]!.body)).toEqual({ selectedOptionIds: ["b"] });
  });

  it("asks for a reason before rejecting when the card requires one", async () => {
    env.store.set("ix_abc123def456", card("request_confirmation", { rejectRequiresReason: true }));
    await handleInteractionCallback(env.ctx, "tok", "q1", "ix:rej:abc123def456", "http://hub", "board");
    expect(api(env.calls)).toHaveLength(0);
    expect(env.store.get("ix_wait_42")).toMatchObject({ sid: "abc123def456", mode: "reason" });
  });

  it("answers a single choice question in one tap", async () => {
    env.store.set("ix_abc123def456", card("ask_user_questions",
      { questions: [{ id: "q1", prompt: "Which?", options: [{ id: "one", label: "One" }, { id: "two", label: "Two" }] }] }));
    await handleInteractionCallback(env.ctx, "tok", "q1", "ix:pick:abc123def456:1", "http://hub", "board");
    const sent = api(env.calls);
    expect(sent[0]!.url).toMatch(/\/respond$/);
    expect(JSON.parse(sent[0]!.body)).toEqual({ answers: [{ questionId: "q1", optionIds: ["two"] }] });
  });

  it("does nothing for a card that is already closed or unknown", async () => {
    env.store.set("ix_abc123def456", card("request_confirmation", {}, { closed: true }));
    await handleInteractionCallback(env.ctx, "tok", "q1", "ix:acc:abc123def456", "http://hub", "board");
    await handleInteractionCallback(env.ctx, "tok", "q2", "ix:acc:zzzzzzzzzzzz", "http://hub", "board");
    expect(api(env.calls)).toHaveLength(0);
  });
});

describe("typed answers", () => {
  it("sends the next text message as the answer to the waiting question", async () => {
    const env = makeCtx({
      ix_abc123def456: card("ask_user_questions", { questions: [{ id: "otp", prompt: "Code?", options: [{ id: "paperclip_text_answer", label: "Type", freeText: true }] }] }),
      ix_wait_42: { sid: "abc123def456", mode: "answer", until: Date.now() + 60_000 },
    });
    const consumed = await takeInteractionText(env.ctx, "tok", "42", " 123456 ", "http://hub", "board");
    expect(consumed).toBe(true);
    expect(JSON.parse(api(env.calls)[0]!.body)).toEqual({ answers: [{ questionId: "otp", optionIds: [], otherText: "123456" }] });
    expect(env.store.has("ix_wait_42")).toBe(false);
  });

  it("leaves ordinary messages alone when nothing is waiting or the wait ran out", async () => {
    const none = makeCtx();
    expect(await takeInteractionText(none.ctx, "tok", "42", "hello", "http://hub", "board")).toBe(false);
    const old = makeCtx({ ix_wait_42: { sid: "abc123def456", mode: "answer", until: Date.now() - 1 } });
    expect(await takeInteractionText(old.ctx, "tok", "42", "hello", "http://hub", "board")).toBe(false);
  });
});
