import { describe, it, expect, vi } from "vitest";
import type { PluginContext } from "@paperclipai/plugin-sdk";
import {
  getPersistedTelegramUpdateOffset,
  loadTelegramUpdateOffsetWithRetry,
  handleTelegramUpdateThenPersistOffset,
  persistTelegramUpdateOffset,
  processTelegramUpdateBatch,
  TELEGRAM_LAST_UPDATE_ID_STATE_KEY,
} from "../src/polling-offset.js";

function mockCtx(saved: unknown = null): PluginContext {
  return {
    state: {
      get: vi.fn(async () => saved),
      set: vi.fn(async () => undefined),
    },
  } as unknown as PluginContext;
}

describe("Telegram polling offset persistence", () => {
  it("returns zero when no offset is stored", async () => {
    const ctx = mockCtx(null);
    await expect(getPersistedTelegramUpdateOffset(ctx)).resolves.toBe(0);
  });

  it("loads a numeric offset", async () => {
    const ctx = mockCtx(335106053);
    await expect(getPersistedTelegramUpdateOffset(ctx)).resolves.toBe(335106053);
  });

  it("loads a string offset", async () => {
    const ctx = mockCtx("335106053");
    await expect(getPersistedTelegramUpdateOffset(ctx)).resolves.toBe(335106053);
  });

  it("ignores invalid stored offsets", async () => {
    await expect(getPersistedTelegramUpdateOffset(mockCtx("not-a-number"))).resolves.toBe(0);
    await expect(getPersistedTelegramUpdateOffset(mockCtx(-1))).resolves.toBe(0);
  });

  it("persists a valid update id in instance state", async () => {
    const ctx = mockCtx();
    await persistTelegramUpdateOffset(ctx, 335106054);
    expect(ctx.state.set).toHaveBeenCalledWith(
      { scopeKind: "instance", stateKey: TELEGRAM_LAST_UPDATE_ID_STATE_KEY },
      335106054,
    );
  });

  it("does not persist invalid update ids", async () => {
    const ctx = mockCtx();
    await persistTelegramUpdateOffset(ctx, -1);
    await persistTelegramUpdateOffset(ctx, Number.NaN);
    expect(ctx.state.set).not.toHaveBeenCalled();
  });
});

describe("handleTelegramUpdateThenPersistOffset", () => {
  it("persists the update offset only after handling succeeds", async () => {
    const calls: string[] = [];
    const logger = { error: vi.fn() };

    const nextOffset = await handleTelegramUpdateThenPersistOffset({
      updateId: 42,
      lastUpdateId: 41,
      handleUpdate: vi.fn(async () => {
        calls.push("handle");
      }),
      persistOffset: vi.fn(async (updateId) => {
        calls.push(`persist:${updateId}`);
      }),
      logger,
    });

    expect(nextOffset).toBe(42);
    expect(calls).toEqual(["handle", "persist:42"]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("does not advance or persist the offset when handling fails", async () => {
    const persistOffset = vi.fn(async () => undefined);
    const logger = { error: vi.fn() };

    const nextOffset = await handleTelegramUpdateThenPersistOffset({
      updateId: 42,
      lastUpdateId: 41,
      handleUpdate: vi.fn(async () => {
        throw new Error("boom");
      }),
      persistOffset,
      logger,
    });

    expect(nextOffset).toBe(41);
    expect(persistOffset).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith("Telegram update handling failed", {
      updateId: 42,
      error: "Error: boom",
    });
  });
});

describe("processTelegramUpdateBatch", () => {
  it("stops after a failed update so later updates cannot advance past it", async () => {
    const handledUpdateIds: number[] = [];
    const persistOffset = vi.fn(async () => undefined);
    const logger = { error: vi.fn() };

    const nextOffset = await processTelegramUpdateBatch({
      updates: [{ update_id: 42 }, { update_id: 43 }],
      lastUpdateId: 41,
      handleUpdate: vi.fn(async (update) => {
        handledUpdateIds.push(update.update_id);
        if (update.update_id === 42) {
          throw new Error("boom");
        }
      }),
      persistOffset,
      logger,
    });

    expect(nextOffset).toBe(41);
    expect(handledUpdateIds).toEqual([42]);
    expect(persistOffset).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith("Telegram update handling failed", {
      updateId: 42,
      error: "Error: boom",
    });
  });

  it("persists each contiguous successfully handled update", async () => {
    const persistOffset = vi.fn(async () => undefined);
    const logger = { error: vi.fn() };

    const nextOffset = await processTelegramUpdateBatch({
      updates: [{ update_id: 42 }, { update_id: 43 }],
      lastUpdateId: 41,
      handleUpdate: vi.fn(async () => undefined),
      persistOffset,
      logger,
    });

    expect(nextOffset).toBe(43);
    expect(persistOffset).toHaveBeenNthCalledWith(1, 42);
    expect(persistOffset).toHaveBeenNthCalledWith(2, 43);
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe("loadTelegramUpdateOffsetWithRetry", () => {
  it("loads a valid zero offset without waiting", async () => {
    const loadOffset = vi.fn(async () => 0);
    const wait = vi.fn(async () => undefined);
    const logger = { error: vi.fn() };
    expect(await loadTelegramUpdateOffsetWithRetry({ loadOffset, isActive: () => true, wait, logger })).toBe(0);
    expect(wait).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("retries a failed read without defaulting to zero", async () => {
    const loadOffset = vi.fn().mockRejectedValueOnce(new Error("scope unavailable")).mockResolvedValueOnce(42);
    const wait = vi.fn(async () => undefined);
    const logger = { error: vi.fn() };
    expect(await loadTelegramUpdateOffsetWithRetry({ loadOffset, isActive: () => true, wait, logger })).toBe(42);
    expect(loadOffset).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith("Failed to load Telegram polling offset; retrying", { error: "Error: scope unavailable" });
  });

  it("stops retrying when polling stops during the wait", async () => {
    let active = true;
    const loadOffset = vi.fn().mockRejectedValue(new Error("unavailable"));
    const wait = vi.fn(async () => { active = false; });
    const logger = { error: vi.fn() };
    expect(await loadTelegramUpdateOffsetWithRetry({ loadOffset, isActive: () => active, wait, logger })).toBeNull();
    expect(loadOffset).toHaveBeenCalledTimes(1);
  });

  it("does not return a loaded offset after shutdown", async () => {
    let active = true;
    const loadOffset = vi.fn(async () => { active = false; return 42; });
    const wait = vi.fn(async () => undefined);
    const logger = { error: vi.fn() };
    expect(await loadTelegramUpdateOffsetWithRetry({ loadOffset, isActive: () => active, wait, logger })).toBeNull();
    expect(wait).not.toHaveBeenCalled();
  });
  it("does not retry or log if shutdown occurs during a failed read", async () => {
    let active = true;
    const loadOffset = vi.fn(async () => { active = false; throw new Error("unavailable"); });
    const wait = vi.fn(async () => undefined);
    const logger = { error: vi.fn() };
    expect(await loadTelegramUpdateOffsetWithRetry({ loadOffset, isActive: () => active, wait, logger })).toBeNull();
    expect(wait).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

});
