import type { PluginContext } from "@paperclipai/plugin-sdk";

export const TELEGRAM_LAST_UPDATE_ID_STATE_KEY = "telegram-last-update-id";

export async function getPersistedTelegramUpdateOffset(ctx: PluginContext): Promise<number> {
  const saved = await ctx.state.get({
    scopeKind: "instance",
    stateKey: TELEGRAM_LAST_UPDATE_ID_STATE_KEY,
  });

  const updateId =
    typeof saved === "number"
      ? saved
      : typeof saved === "string"
        ? Number.parseInt(saved, 10)
        : null;

  return updateId !== null && Number.isSafeInteger(updateId) && updateId >= 0
    ? updateId
    : 0;
}

export async function persistTelegramUpdateOffset(
  ctx: PluginContext,
  updateId: number,
): Promise<void> {
  if (!Number.isSafeInteger(updateId) || updateId < 0) return;

  await ctx.state.set(
    {
      scopeKind: "instance",
      stateKey: TELEGRAM_LAST_UPDATE_ID_STATE_KEY,
    },
    updateId,
  );
}

type PollingLogger = Pick<PluginContext["logger"], "error">;

/** A failing update is tried this many times, then skipped, so it cannot hold back every later update. */
export const MAX_UPDATE_ATTEMPTS = 3;
const updateFailures = new Map<number, number>();

/** For tests: forget earlier failures. */
export function resetUpdateFailures(): void {
  updateFailures.clear();
}

export async function handleTelegramUpdateThenPersistOffset(options: {
  updateId: number;
  lastUpdateId: number;
  handleUpdate: () => Promise<void>;
  persistOffset: (updateId: number) => Promise<void>;
  logger: PollingLogger;
  retryDelayMs?: number;
}): Promise<number> {
  const { updateId, lastUpdateId, handleUpdate, persistOffset, logger } = options;

  try {
    await handleUpdate();
    updateFailures.delete(updateId);
  } catch (err) {
    const attempts = (updateFailures.get(updateId) ?? 0) + 1;
    // The host drops an "error" field from the log, so the reason is part of the message.
    logger.error(`Telegram update handling failed: ${String(err).slice(0, 300)}`, {
      updateId,
      attempt: attempts,
    });
    if (attempts < MAX_UPDATE_ATTEMPTS) {
      updateFailures.set(updateId, attempts);
      await new Promise((r) => setTimeout(r, options.retryDelayMs ?? 1000));
      return lastUpdateId;
    }
    updateFailures.delete(updateId);
    logger.error(`Telegram update ${updateId} skipped after ${attempts} failed attempts`, { updateId });
  }

  const nextUpdateId = Math.max(lastUpdateId, updateId);
  if (nextUpdateId <= lastUpdateId) return lastUpdateId;

  try {
    await persistOffset(nextUpdateId);
  } catch (err) {
    logger.error("Failed to persist Telegram polling offset", {
      updateId: nextUpdateId,
      error: String(err),
    });
  }

  return nextUpdateId;
}

export async function processTelegramUpdateBatch<TUpdate extends { update_id: number }>(options: {
  updates: TUpdate[];
  lastUpdateId: number;
  handleUpdate: (update: TUpdate) => Promise<void>;
  persistOffset: (updateId: number) => Promise<void>;
  logger: PollingLogger;
  retryDelayMs?: number;
}): Promise<number> {
  const { updates, handleUpdate, persistOffset, logger } = options;
  let lastUpdateId = options.lastUpdateId;

  for (const update of updates) {
    const nextUpdateId = await handleTelegramUpdateThenPersistOffset({
      updateId: update.update_id,
      lastUpdateId,
      handleUpdate: () => handleUpdate(update),
      persistOffset,
      logger,
      retryDelayMs: options.retryDelayMs,
    });

    if (nextUpdateId === lastUpdateId && update.update_id > lastUpdateId) {
      break;
    }

    lastUpdateId = nextUpdateId;
  }

  return lastUpdateId;
}
