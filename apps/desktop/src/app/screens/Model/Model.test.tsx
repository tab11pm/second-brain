import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderOptionDto, ProviderSettingsDto, ProviderSettingsInput, UsageSummary } from "@second-brain/plugin-sdk";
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
  keyStorage: "system",
  timeoutMs: 30000,
  maxInputChars: 20000,
  tokenLimit: null,
  tariff: null,
  configured: false,
  executablePath: "",
  providers: [],
};

const USAGE: UsageSummary = { inputTokens: 150, outputTokens: 15, cost: null };
const MEMORY_ONLY = "Системное хранилище ключей недоступно. Ключ будет храниться только до выхода из приложения.";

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
    expect(screen.getByText("Ключ задан")).toBeTruthy();
  });

  it("warns before saving when key storage is memory", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, keyStorage: "memory" }),
        getUsage: async () => USAGE,
      }),
    });
    const warning = await screen.findByText(MEMORY_ONLY);
    expect(screen.getByLabelText("API-ключ").getAttribute("aria-describedby")).toBe(warning.id);
  });

  it("no key storage warning when the system keyring is used", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, keyStorage: "system" }),
        getUsage: async () => USAGE,
      }),
    });
    await screen.findByLabelText("API-ключ");
    expect(screen.queryByText(MEMORY_ONLY)).toBeNull();
    expect(screen.queryByText(/в памяти/)).toBeNull();
    expect(screen.getByLabelText("API-ключ").getAttribute("aria-describedby")).toBeNull();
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

  it("timeout and tariff details open by themselves on a tariff validation error", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({ getProviderSettings: async () => SETTINGS, getUsage: async () => USAGE }),
    });
    const details = (await screen.findByText("Таймаут, размер запроса и тариф")).closest("details")!;
    expect(details.open).toBe(false);
    // One price without the other is a validation error, so the details open.
    fireEvent.change(screen.getByLabelText("Цена за 1 млн входных токенов"), { target: { value: "1" } });
    expect(details.open).toBe(true);
    expect(screen.getByText("Для тарифа укажите обе цены и валюту или оставьте все поля пустыми.")).toBeTruthy();
  });

  it("details open from the start when a tariff is saved", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, tariff: { inputPer1M: 1, outputPer1M: 2, currency: "USD" } }),
        getUsage: async () => USAGE,
      }),
    });
    const details = (await screen.findByText("Таймаут, размер запроса и тариф")).closest("details")!;
    expect(details.open).toBe(true);
  });
});

const CODEX_OPTION: ProviderOptionDto = {
  id: "codex-provider",
  name: "Codex (подписка ChatGPT)",
  auth: "none",
  hasKey: false,
  settings: { baseUrl: "", model: "", executablePath: "", timeoutMs: 300000, maxInputChars: 40000, tokenLimit: null, tariff: null },
};
const API_OPTION: ProviderOptionDto = {
  id: "openai-compatible",
  name: "OpenAI-совместимый провайдер",
  auth: "api-key",
  hasKey: false,
  settings: { baseUrl: "https://llm.example/v1", model: "gpt-demo", executablePath: "", timeoutMs: 30000, maxInputChars: 20000, tokenLimit: null, tariff: null },
};
const TWO: ProviderSettingsDto = { ...SETTINGS, pluginId: "", baseUrl: "", model: "", providers: [API_OPTION, CODEX_OPTION] };

describe("model screen: provider choice", () => {
  it("codex is preselected and asks for no key", async () => {
    const saveProviderSettings = vi.fn<(input: ProviderSettingsInput) => Promise<void>>(async () => {});
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => TWO, getUsage: async () => USAGE, saveProviderSettings }) });
    expect(await screen.findByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" })).toHaveProperty("checked", true);
    expect(screen.queryByLabelText("API-ключ", { selector: "input[type=password]" })).toBeNull();
    expect(screen.queryByLabelText("Базовый URL")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    fireEvent.click(await screen.findByRole("button", { name: "Понимаю, сохранить" }));
    await waitFor(() =>
      expect(saveProviderSettings).toHaveBeenCalledWith(
        expect.objectContaining({ pluginId: "codex-provider", baseUrl: "", tariff: null, maxInputChars: 40000, timeoutMs: 300000 }),
      ),
    );
    expect(saveProviderSettings.mock.calls[0]![0]).not.toHaveProperty("apiKey");
  });

  it("switching providers restores saved values and drops a typed key", async () => {
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => TWO, getUsage: async () => USAGE }) });
    fireEvent.click(await screen.findByRole("radio", { name: "API-ключ" }));
    fireEvent.change(screen.getByLabelText("API-ключ", { selector: "input[type=password]" }), { target: { value: "sk-typed-not-real" } });
    fireEvent.click(screen.getByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" }));
    fireEvent.click(screen.getByRole("radio", { name: "API-ключ" }));
    expect((screen.getByLabelText("API-ключ", { selector: "input[type=password]" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Базовый URL") as HTMLInputElement).value).toBe("https://llm.example/v1");
    expect((screen.getByLabelText("Модель") as HTMLInputElement).value).toBe("gpt-demo");
  });

  it("one provider shows no choice", async () => {
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => ({ ...SETTINGS, providers: [API_OPTION] }), getUsage: async () => USAGE }) });
    expect(await screen.findByLabelText("API-ключ", { selector: "input[type=password]" })).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(screen.queryByText("Кто создаёт карточки")).toBeNull();
  });

  it("the warning accepted for the API is asked again for Codex", async () => {
    const saveProviderSettings = vi.fn(async () => {});
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => TWO, getUsage: async () => USAGE, saveProviderSettings }) });
    fireEvent.click(await screen.findByRole("radio", { name: "API-ключ" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    fireEvent.click(await screen.findByRole("button", { name: "Понимаю, сохранить" }));
    await waitFor(() => expect(saveProviderSettings).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(saveProviderSettings).toHaveBeenCalledTimes(1);
  });

  it("radio group works from the keyboard", async () => {
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => TWO, getUsage: async () => USAGE }) });
    const codex = await screen.findByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" });
    fireEvent.keyDown(codex, { key: "ArrowDown" });
    expect(screen.getByRole("radio", { name: "API-ключ" })).toHaveProperty("checked", true);
    fireEvent.keyDown(screen.getByRole("radio", { name: "API-ключ" }), { key: "ArrowUp" });
    expect(screen.getByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" })).toHaveProperty("checked", true);
  });

  it("the Codex warning names OpenAI only for Codex; another no-key provider gets the general text", async () => {
    const OTHER: ProviderOptionDto = {
      id: "llm.other",
      name: "Другой провайдер",
      auth: "none",
      hasKey: false,
      settings: { baseUrl: "", model: "", executablePath: "", timeoutMs: 30000, maxInputChars: 20000, tokenLimit: null, tariff: null },
    };
    renderWithApp(<Model />, {
      core: createFakeCore({ getProviderSettings: async () => ({ ...TWO, providers: [API_OPTION, CODEX_OPTION, OTHER] }), getUsage: async () => USAGE }),
    });
    fireEvent.click(await screen.findByRole("radio", { name: "Другой провайдер" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("будет отправлен указанному провайдеру");
    expect(dialog.textContent).not.toContain("OpenAI");
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    fireEvent.click(screen.getByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("OpenAI");
  });

  it("the status line names the provider when several are enabled", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({ getProviderSettings: async () => ({ ...TWO, pluginId: "codex-provider", configured: true }), getUsage: async () => USAGE }),
    });
    expect(await screen.findByText(/Плагин: Codex \(подписка ChatGPT\)/)).toBeTruthy();
  });
});
