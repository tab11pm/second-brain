import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderSettingsDto, UsageSummary } from "@second-brain/plugin-sdk";
import { detailsCard, detailValue } from "../../testing/details-card";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { Model } from "./Model";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const SETTINGS: ProviderSettingsDto = {
  pluginId: "openai-compatible",
  baseUrl: "https://demo.invalid/v1",
  model: "demo-model",
  hasKey: false,
  timeoutMs: 30000,
  maxInputChars: 20000,
  tokenLimit: null,
  tariff: null,
  configured: false,
};

const USAGE: UsageSummary = { inputTokens: 150, outputTokens: 15, cost: null };

describe("model screen", () => {
  it("cloud warning must be accepted before save", async () => {
    const saveProviderSettings = vi.fn(async () => {});
    renderWithApp(<Model />, {
      core: createFakeCore({ getProviderSettings: async () => SETTINGS, getUsage: async () => USAGE, saveProviderSettings }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Сохранить настройки" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(saveProviderSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Понимаю, сохранить" }));
    await waitFor(() => expect(saveProviderSettings).toHaveBeenCalledTimes(1));
  });

  it("model field is prefilled with the demo model when none is saved", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({ getProviderSettings: async () => ({ ...SETTINGS, model: "", baseUrl: "" }), getUsage: async () => USAGE }),
    });
    expect(await screen.findByLabelText("Модель")).toHaveProperty("value", "demo-model");
    expect(screen.getByLabelText("Базовый URL")).toHaveProperty("value", "https://demo.invalid/v1");
  });

  it("key field never prefilled after reload", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, hasKey: true, configured: true }),
        getUsage: async () => USAGE,
      }),
    });
    const key = (await screen.findByLabelText("API-ключ")) as HTMLInputElement;
    expect(key.value).toBe("");
    expect(screen.getByText("Ключ задан (в памяти)")).toBeTruthy();
  });

  it("test connection shows auth error text", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => SETTINGS,
        getUsage: async () => USAGE,
        testProvider: async () => ({ ok: false, error: { code: "auth_failed", message: "denied", retryable: false } }),
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Проверить подключение" }));
    expect(await screen.findByText("Провайдер отклонил ключ.")).toBeTruthy();
  });

  it("cost unknown without tariff", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({ getProviderSettings: async () => SETTINGS, getUsage: async () => USAGE }),
    });
    const usage = await detailsCard("Расход");
    await waitFor(() => expect(detailValue(usage, "Стоимость")).toBe("неизвестно"));
  });

  it("cost shows amount and currency with tariff", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => SETTINGS,
        getUsage: async () => ({ ...USAGE, cost: { amount: 0.75, currency: "USD" } }),
      }),
    });
    const usage = await detailsCard("Расход");
    await waitFor(() => expect(detailValue(usage, "Стоимость")).toBe("0,75 USD"));
  });

  it("token limit shows the limit and the amount used", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, tokenLimit: 1000 }),
        getUsage: async () => USAGE,
      }),
    });
    const usage = await detailsCard("Расход");
    await waitFor(() => expect(detailValue(usage, "Лимит токенов")).toBe("1000"));
    expect(detailValue(usage, "Использовано токенов")).toBe("165");
  });

  it("base URL defaults to the demo endpoint", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, baseUrl: "" }),
        getUsage: async () => USAGE,
      }),
    });
    const base = (await screen.findByLabelText("Базовый URL")) as HTMLInputElement;
    expect(base.value).toBe("https://demo.invalid/v1");
  });
});
