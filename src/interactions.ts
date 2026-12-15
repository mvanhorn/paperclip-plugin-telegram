// Telegram cards for Paperclip's "needs a human" requests that are not approvals:
// confirmations, checkbox confirmations and question cards (issue thread interactions).
// The card carries buttons; the answer goes straight back to Paperclip, so nobody has to relay it.
import type { PluginContext } from "@paperclipai/plugin-sdk";
import { answerCallbackQuery, editMessage, sendMessage } from "./telegram-api.js";
import { buildPaperclipAuthHeaders, fetchPaperclipApi } from "./paperclip-api.js";

export type InteractionOption = { id: string; label: string; description?: string; freeText?: boolean };
export type InteractionQuestion = {
  id: string;
  prompt: string;
  selectionMode?: "single" | "multiple";
  allowOther?: boolean;
  options?: InteractionOption[];
};
export type Interaction = {
  id: string;
  issueId: string;
  kind: string;
  status: string;
  title?: string | null;
  effectiveResolverPolicy?: string;
  payload: Record<string, unknown>;
};
type Answer = { questionId: string; optionIds: string[]; otherText?: string };

export type CardState = {
  sid: string;
  companyId: string;
  issueId: string;
  interactionId: string;
  label: string;
  kind: string;
  payload: Record<string, unknown>;
  chatId: string;
  messageId: number | null;
  selected: number[];
  qIndex: number;
  answers: Answer[];
  closed: boolean;
};
type Button = { text: string; callback_data: string };

export const CONFIRM_KINDS = ["request_confirmation"];
export const CHECKBOX_KINDS = ["request_checkbox_confirmation"];
export const QUESTION_KINDS = ["ask_user_questions"];
const WAIT_MINUTES = 30;
const SEEN_LIMIT = 300;

const stateKey = (key: string) => ({ scopeKind: "instance" as const, stateKey: key });

export function shortId(interactionId: string): string {
  return interactionId.replace(/-/g, "").slice(0, 12);
}

export function wantsHuman(interaction: Interaction): boolean {
  return interaction.status === "pending" && interaction.effectiveResolverPolicy !== "agent_only";
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\r/g, "").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function asStr(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function options(state: CardState): InteractionOption[] {
  return (state.payload.options as InteractionOption[] | undefined) ?? [];
}

function questions(state: CardState): InteractionQuestion[] {
  return (state.payload.questions as InteractionQuestion[] | undefined) ?? [];
}

function currentQuestion(state: CardState): InteractionQuestion | undefined {
  return questions(state)[state.qIndex];
}

function freeTextOption(question: InteractionQuestion): boolean {
  return Boolean(question.allowOther) || (question.options ?? []).some((o) => o.freeText);
}

export function renderCard(state: CardState): { text: string; keyboard: Button[][] } {
  const head = `🔔 ${state.label}`;
  const cb = (action: string, n?: number) => `ix:${action}:${state.sid}${n === undefined ? "" : `:${n}`}`;

  if (CONFIRM_KINDS.includes(state.kind)) {
    const p = state.payload;
    const body = [asStr(p.prompt), asStr(p.detailsMarkdown)].filter(Boolean).join("\n\n");
    return {
      text: `${head}\n\n${clip(body, 3000)}`,
      keyboard: [[
        { text: `✅ ${asStr(p.acceptLabel, "Confirm")}`, callback_data: cb("acc") },
        { text: `✋ ${asStr(p.rejectLabel, "Reject")}`, callback_data: cb("rej") },
      ]],
    };
  }

  if (CHECKBOX_KINDS.includes(state.kind)) {
    const p = state.payload;
    const opts = options(state);
    const lines = opts.map((o, i) => `${state.selected.includes(i) ? "☑" : "☐"} ${i + 1}. ${o.label}${o.description ? `\n    ${clip(o.description, 220)}` : ""}`);
    const body = [asStr(p.prompt), asStr(p.detailsMarkdown), lines.join("\n")].filter(Boolean).join("\n\n");
    const rows: Button[][] = opts.map((o, i) => [
      { text: `${state.selected.includes(i) ? "☑" : "☐"} ${i + 1}. ${clip(o.label, 40)}`, callback_data: cb("t", i) },
    ]);
    rows.push([
      { text: `✅ ${asStr(p.acceptLabel, "Approve selected")}`, callback_data: cb("apv") },
      { text: `✋ ${asStr(p.rejectLabel, "Request changes")}`, callback_data: cb("rej") },
    ]);
    return { text: `${head}\n\n${clip(body, 3000)}`, keyboard: rows };
  }

  if (QUESTION_KINDS.includes(state.kind)) {
    const q = currentQuestion(state);
    if (!q) return { text: `${head}\n\nNo question found. Open it in Paperclip.`, keyboard: [] };
    const total = questions(state).length;
    const progress = total > 1 ? ` (${state.qIndex + 1}/${total})` : "";
    const multiple = q.selectionMode === "multiple";
    const fixed = (q.options ?? []).filter((o) => !o.freeText);
    const lines = fixed.map((o, i) => `${multiple ? (state.selected.includes(i) ? "☑" : "☐") : "•"} ${o.label}${o.description ? ` — ${clip(o.description, 160)}` : ""}`);
    const rows: Button[][] = fixed.map((o, i) => [
      { text: `${multiple ? (state.selected.includes(i) ? "☑ " : "☐ ") : ""}${clip(o.label, 48)}`, callback_data: cb(multiple ? "t" : "pick", i) },
    ]);
    const last: Button[] = [];
    if (multiple) last.push({ text: "Done", callback_data: cb("done") });
    if (freeTextOption(q)) last.push({ text: "✏️ Type my answer", callback_data: cb("ans") });
    if (last.length) rows.push(last);
    const text = `${head}${progress}\n\n${clip(q.prompt, 1500)}${lines.length ? `\n\n${lines.join("\n")}` : ""}${freeTextOption(q) ? "\n\nTap “Type my answer”, then send your answer as your next message." : ""}`;
    return { text, keyboard: rows };
  }

  return {
    text: `${head}\n\n${clip(asStr(state.payload.prompt) || state.kind, 600)}\n\nThis request needs you in Paperclip: it cannot be answered here.`,
    keyboard: [],
  };
}

async function getJson(ctx: PluginContext, url: string, boardToken?: string): Promise<unknown> {
  const res = await fetchPaperclipApi(ctx, url, { headers: buildPaperclipAuthHeaders(boardToken) });
  return res.json();
}

async function postJson(ctx: PluginContext, url: string, boardToken: string | undefined, body: unknown): Promise<void> {
  await fetchPaperclipApi(ctx, url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...buildPaperclipAuthHeaders(boardToken) },
    body: JSON.stringify(body),
  });
}

async function loadCard(ctx: PluginContext, sid: string): Promise<CardState | null> {
  return ((await ctx.state.get(stateKey(`ix_${sid}`))) as CardState | null) ?? null;
}

/** The company a card belongs to, read from the card the button was pressed on ("ix:<action>:<sid>[:<n>]"). */
export async function cardCompanyId(ctx: PluginContext, data: string): Promise<string | null> {
  const sid = data.split(":")[2];
  const state = sid ? await loadCard(ctx, sid) : null;
  return state?.companyId ?? null;
}

async function saveCard(ctx: PluginContext, state: CardState): Promise<void> {
  await ctx.state.set(stateKey(`ix_${state.sid}`), state);
}

async function refresh(ctx: PluginContext, token: string, state: CardState, note?: string): Promise<void> {
  if (!state.messageId) return;
  if (note) {
    await editMessage(ctx, token, state.chatId, state.messageId, `${renderCard(state).text.split("\n\n")[0]}\n\n${note}`);
    return;
  }
  const card = renderCard(state);
  await editMessage(ctx, token, state.chatId, state.messageId, card.text, { inlineKeyboard: card.keyboard });
}

/** Send one card and remember it. Returns false when it could not be sent. */
export async function deliverInteraction(
  ctx: PluginContext,
  token: string,
  chatId: string,
  companyId: string,
  interaction: Interaction,
  issueLabel: string,
): Promise<boolean> {
  const sid = shortId(interaction.id);
  const state: CardState = {
    sid,
    companyId,
    issueId: interaction.issueId,
    interactionId: interaction.id,
    label: issueLabel,
    kind: interaction.kind,
    payload: interaction.payload,
    chatId,
    messageId: null,
    selected: Array.isArray(interaction.payload.defaultSelectedOptionIds)
      ? options({ payload: interaction.payload } as CardState).flatMap((o, i) =>
        (interaction.payload.defaultSelectedOptionIds as string[]).includes(o.id) ? [i] : [])
      : [],
    qIndex: 0,
    answers: [],
    closed: false,
  };
  const card = renderCard(state);
  const messageId = await sendMessage(ctx, token, chatId, card.text, { inlineKeyboard: card.keyboard.length ? card.keyboard : undefined });
  if (messageId === null) return false;
  state.messageId = messageId;
  await saveCard(ctx, state);
  return true;
}

async function submit(
  ctx: PluginContext,
  token: string,
  state: CardState,
  baseUrl: string,
  boardToken: string | undefined,
  action: "accept" | "reject" | "respond",
  body: unknown,
  doneNote: string,
): Promise<string> {
  try {
    await postJson(ctx, `${baseUrl}/api/issues/${state.issueId}/interactions/${state.interactionId}/${action}`, boardToken, body);
  } catch (err) {
    ctx.logger.error(`Interaction answer failed: ${String(err).slice(0, 200)}`, { interactionId: state.interactionId });
    return `Failed: ${String(err).slice(0, 160)}`;
  }
  state.closed = true;
  await saveCard(ctx, state);
  await refresh(ctx, token, state, doneNote);
  return "Sent";
}

async function setWaiting(ctx: PluginContext, chatId: string, sid: string, mode: "reason" | "answer"): Promise<void> {
  await ctx.state.set(stateKey(`ix_wait_${chatId}`), { sid, mode, until: Date.now() + WAIT_MINUTES * 60_000 });
}

async function finishQuestion(
  ctx: PluginContext,
  token: string,
  state: CardState,
  baseUrl: string,
  boardToken: string | undefined,
  answer: Answer,
): Promise<string> {
  state.answers.push(answer);
  state.selected = [];
  if (state.qIndex + 1 < questions(state).length) {
    state.qIndex += 1;
    await saveCard(ctx, state);
    await refresh(ctx, token, state);
    return "Next question";
  }
  return submit(ctx, token, state, baseUrl, boardToken, "respond", { answers: state.answers }, "✅ Answered from Telegram.");
}

/** Handle a button press whose data starts with "ix:". */
export async function handleInteractionCallback(
  ctx: PluginContext,
  token: string,
  queryId: string,
  data: string,
  baseUrl: string,
  boardToken: string | undefined,
): Promise<void> {
  const [, action, sid, rawIndex] = data.split(":");
  const state = sid ? await loadCard(ctx, sid) : null;
  if (!state) {
    await answerCallbackQuery(ctx, token, queryId, "This card is no longer available. Open it in Paperclip.");
    return;
  }
  if (state.closed) {
    await answerCallbackQuery(ctx, token, queryId, "Already answered.");
    return;
  }
  const index = rawIndex === undefined ? -1 : Number(rawIndex);
  let reply = "";

  if (action === "acc") {
    reply = await submit(ctx, token, state, baseUrl, boardToken, "accept", {}, "✅ Confirmed from Telegram.");
  } else if (action === "apv") {
    const ids = state.selected.map((i) => options(state)[i]?.id).filter((x): x is string => Boolean(x));
    reply = await submit(ctx, token, state, baseUrl, boardToken, "accept", { selectedOptionIds: ids },
      ids.length ? `✅ Approved ${ids.length} from Telegram.` : "✅ Confirmed (none selected) from Telegram.");
  } else if (action === "rej") {
    if (state.payload.rejectRequiresReason === true) {
      await setWaiting(ctx, state.chatId, state.sid, "reason");
      await sendMessage(ctx, token, state.chatId, `${asStr(state.payload.rejectReasonLabel, "What should change?")} Send your answer as your next message.`);
      reply = "Waiting for your reason";
    } else {
      reply = await submit(ctx, token, state, baseUrl, boardToken, "reject", {}, "✋ Declined from Telegram.");
    }
  } else if (action === "t" && index >= 0) {
    state.selected = state.selected.includes(index) ? state.selected.filter((i) => i !== index) : [...state.selected, index];
    await saveCard(ctx, state);
    await refresh(ctx, token, state);
    reply = "Updated";
  } else if (action === "pick" && index >= 0) {
    const q = currentQuestion(state);
    const option = q ? (q.options ?? []).filter((o) => !o.freeText)[index] : undefined;
    if (!q || !option) reply = "Option not found";
    else reply = await finishQuestion(ctx, token, state, baseUrl, boardToken, { questionId: q.id, optionIds: [option.id] });
  } else if (action === "done") {
    const q = currentQuestion(state);
    if (!q) reply = "Question not found";
    else {
      const fixed = (q.options ?? []).filter((o) => !o.freeText);
      const ids = state.selected.map((i) => fixed[i]?.id).filter((x): x is string => Boolean(x));
      reply = await finishQuestion(ctx, token, state, baseUrl, boardToken, { questionId: q.id, optionIds: ids });
    }
  } else if (action === "ans") {
    await setWaiting(ctx, state.chatId, state.sid, "answer");
    reply = "Send your answer as your next message";
  } else {
    reply = "Unknown action";
  }
  await answerCallbackQuery(ctx, token, queryId, reply.slice(0, 190));
}

/**
 * A plain text message that follows "Type my answer" or a reason prompt belongs to that card.
 * Returns true when the message was consumed, so it is not forwarded to the chat agent.
 */
export async function takeInteractionText(
  ctx: PluginContext,
  token: string,
  chatId: string,
  text: string,
  baseUrl: string,
  boardToken: string | undefined,
): Promise<boolean> {
  const wait = (await ctx.state.get(stateKey(`ix_wait_${chatId}`))) as { sid: string; mode: "reason" | "answer"; until: number } | null;
  if (!wait) return false;
  await ctx.state.set(stateKey(`ix_wait_${chatId}`), null);
  if (wait.until < Date.now()) return false;
  const state = await loadCard(ctx, wait.sid);
  if (!state || state.closed) return false;
  const answer = text.trim();
  if (!answer) return false;

  let outcome: string;
  if (wait.mode === "reason") {
    outcome = await submit(ctx, token, state, baseUrl, boardToken, "reject", { reason: answer }, "✋ Changes requested from Telegram.");
  } else {
    const q = currentQuestion(state);
    if (!q) return false;
    const textOption = (q.options ?? []).find((o) => o.freeText);
    outcome = await finishQuestion(ctx, token, state, baseUrl, boardToken, {
      questionId: q.id,
      optionIds: [],
      otherText: answer,
    });
    void textOption;
  }
  await sendMessage(ctx, token, chatId, outcome === "Sent" || outcome === "Next question" ? "Got it, sent to Paperclip." : outcome);
  return true;
}

type ActivityEntry = { action?: string; entityId?: string; createdAt?: string; details?: { interactionId?: string } };

/** Find new interaction cards in the activity log and send each one once. */
export async function pollInteractions(
  ctx: PluginContext,
  token: string,
  chatId: string,
  companyId: string,
  baseUrl: string,
  boardToken: string | undefined,
): Promise<number> {
  const raw = (await getJson(ctx, `${baseUrl}/api/companies/${companyId}/activity?limit=80`, boardToken)) as
    | ActivityEntry[]
    | { activity?: ActivityEntry[]; items?: ActivityEntry[] };
  const list = Array.isArray(raw) ? raw : raw.activity ?? raw.items ?? [];
  const seen = new Set(((await ctx.state.get(stateKey("ix_seen"))) as string[] | null) ?? []);
  const cutoff = Date.now() - 24 * 3600_000;
  const fresh = list
    .filter((a) => a.action === "issue.thread_interaction_created" && a.entityId && a.details?.interactionId)
    .filter((a) => !a.createdAt || Date.parse(a.createdAt) >= cutoff)
    .filter((a) => !seen.has(a.details!.interactionId!))
    .reverse();

  let sent = 0;
  for (const entry of fresh) {
    const id = entry.details!.interactionId!;
    try {
      const all = (await getJson(ctx, `${baseUrl}/api/issues/${entry.entityId}/interactions`, boardToken)) as Interaction[];
      const interaction = all.find((i) => i.id === id);
      if (!interaction || !wantsHuman(interaction)) {
        seen.add(id);
        continue;
      }
      const issue = (await getJson(ctx, `${baseUrl}/api/issues/${entry.entityId}`, boardToken)) as { identifier?: string; title?: string };
      const label = [issue.identifier, issue.title ? clip(issue.title, 90) : ""].filter(Boolean).join(" — ") || interaction.title || "Request";
      if (await deliverInteraction(ctx, token, chatId, companyId, { ...interaction, issueId: entry.entityId! }, label)) {
        seen.add(id);
        sent += 1;
      }
    } catch (err) {
      ctx.logger.warn("Interaction card failed", { interactionId: id, error: String(err) });
    }
  }
  await ctx.state.set(stateKey("ix_seen"), [...seen].slice(-SEEN_LIMIT));
  return sent;
}
