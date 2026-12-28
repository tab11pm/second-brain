import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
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
  parallelRequests: 3,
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
    expect(key.placeholder).toBe("••••••••••••");
    expect(screen.getByText("Ключ сохранён. Введите новый, только если хотите заменить.")).toBeTruthy();
  });

  it("without a saved key the field has no mask and says the key is not set", async () => {
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => SETTINGS, getUsage: async () => USAGE }) });
    const key = (await screen.findByLabelText("API-ключ")) as HTMLInputElement;
    expect(key.placeholder).toBe("");
    expect(screen.getByText("Ключ не задан")).toBeTruthy();
  });

  it("the mask appears after a key is saved, without reopening the screen, and an empty field keeps the key", async () => {
    let hasKey = false;
    const saveProviderSettings = vi.fn<(input: ProviderSettingsInput) => Promise<void>>(async () => {
      hasKey = true;
    });
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, hasKey, configured: hasKey }),
        getUsage: async () => USAGE,
        saveProviderSettings,
      }),
    });
    const key = (await screen.findByLabelText("API-ключ")) as HTMLInputElement;
    expect(key.placeholder).toBe("");
    fireEvent.change(key, { target: { value: "sk-typed-not-real" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    fireEvent.click(await screen.findByRole("button", { name: "Понимаю, сохранить" }));
    await waitFor(() => expect(saveProviderSettings).toHaveBeenCalledWith(expect.objectContaining({ apiKey: "sk-typed-not-real" })));
    await waitFor(() => expect((screen.getByLabelText("API-ключ") as HTMLInputElement).placeholder).toBe("••••••••••••"));
    expect((screen.getByLabelText("API-ключ") as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    await waitFor(() => expect(saveProviderSettings).toHaveBeenCalledTimes(2));
    expect(saveProviderSettings.mock.calls[1]![0]).not.toHaveProperty("apiKey");
  });

  it("the key hint is linked to the key field, with the memory-only note too", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, hasKey: true, configured: true, keyStorage: "memory" }),
        getUsage: async () => USAGE,
      }),
    });
    const key = (await screen.findByLabelText("API-ключ")) as HTMLInputElement;
    const described = (key.getAttribute("aria-describedby") ?? "").split(" ").map((i) => document.getElementById(i)?.textContent);
    expect(described).toEqual(["Ключ сохранён. Введите новый, только если хотите заменить.", MEMORY_ONLY]);
  });

  it("warns before saving when key storage is memory", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, keyStorage: "memory" }),
        getUsage: async () => USAGE,
      }),
    });
    const warning = await screen.findByText(MEMORY_ONLY);
    const described = (screen.getByLabelText("API-ключ").getAttribute("aria-describedby") ?? "").split(" ");
    expect(described).toHaveLength(2);
    expect(described).toContain(warning.id);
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
    // Only the hint is linked, never the memory-only note.
    const described = (screen.getByLabelText("API-ключ").getAttribute("aria-describedby") ?? "").split(" ");
    expect(described).toHaveLength(1);
    expect(document.getElementById(described[0]!)?.textContent).toBe("Ключ не задан");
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
    const details = (await screen.findByText("Таймаут, размер и число запросов, тариф")).closest("details")!;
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
    const details = (await screen.findByText("Таймаут, размер и число запросов, тариф")).closest("details")!;
    expect(details.open).toBe(true);
  });

  it("parallel requests field shows the saved number and saves the typed one", async () => {
    const saveProviderSettings = vi.fn<(input: ProviderSettingsInput) => Promise<void>>(async () => {});
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({ ...SETTINGS, parallelRequests: 4 }),
        getUsage: async () => USAGE,
        saveProviderSettings,
      }),
    });
    const parallel = (await screen.findByLabelText("Запросов одновременно")) as HTMLInputElement;
    expect(parallel.value).toBe("4");
    fireEvent.change(parallel, { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    fireEvent.click(await screen.findByRole("button", { name: "Понимаю, сохранить" }));
    await waitFor(() => expect(saveProviderSettings).toHaveBeenCalledWith(expect.objectContaining({ parallelRequests: 5 })));
  });
});

const CODEX_OPTION: ProviderOptionDto = {
  id: "codex-provider",
  name: "Codex (подписка ChatGPT)",
  auth: "none",
  executable: "codex",
  hasKey: false,
  settings: { baseUrl: "", model: "", executablePath: "", timeoutMs: 300000, maxInputChars: 40000, parallelRequests: 3, tokenLimit: null, tariff: null },
};
const API_OPTION: ProviderOptionDto = {
  id: "openai-compatible",
  name: "OpenAI-совместимый провайдер",
  auth: "api-key",
  executable: "",
  hasKey: false,
  settings: { baseUrl: "https://llm.example/v1", model: "gpt-demo", executablePath: "", timeoutMs: 30000, maxInputChars: 20000, parallelRequests: 3, tokenLimit: null, tariff: null },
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
      executable: "",
      hasKey: false,
      settings: { baseUrl: "", model: "", executablePath: "", timeoutMs: 30000, maxInputChars: 20000, parallelRequests: 3, tokenLimit: null, tariff: null },
    };
    renderWithApp(<Model />, {
      core: createFakeCore({ getProviderSettings: async () => ({ ...TWO, providers: [API_OPTION, CODEX_OPTION, OTHER] }), getUsage: async () => USAGE }),
    });
    fireEvent.click(await screen.findByRole("radio", { name: "Другой провайдер" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("будет передан плагину «Другой провайдер», а он отправит его своей модели.");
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

const MODELS = [
  { id: "gpt-a", name: "gpt-a" },
  { id: "gpt-b", name: "GPT B" },
];
const listed = (models = MODELS) => async () => ({ ok: true as const, models });
const SAVED_API: ProviderSettingsDto = {
  ...TWO,
  pluginId: "openai-compatible",
  baseUrl: "https://llm.example/v1",
  model: "gpt-demo",
  providers: [{ ...API_OPTION, hasKey: true }, CODEX_OPTION],
};
const TYPED_API: ProviderSettingsDto = { ...SAVED_API, providers: [API_OPTION, CODEX_OPTION] };

async function choose(trigger: HTMLElement, option: string): Promise<void> {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("model screen: program path", () => {
  const CLAUDE_OPTION: ProviderOptionDto = {
    id: "claude-subscription",
    name: "Claude (подписка, личный плагин)",
    auth: "none",
    executable: "claude",
    hasKey: false,
    settings: { baseUrl: "", model: "", executablePath: "", timeoutMs: 300000, maxInputChars: 40000, parallelRequests: 3, tokenLimit: null, tariff: null },
  };
  const PLAIN_OPTION: ProviderOptionDto = { ...CLAUDE_OPTION, id: "llm.plain", name: "Простой плагин", executable: "" };
  const ALL = (providers: ProviderOptionDto[]) => ({ ...TWO, pluginId: "", baseUrl: "", model: "", providers });

  it("a program path field is named for the provider's program; Codex keeps its own words", async () => {
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => ALL([CLAUDE_OPTION, CODEX_OPTION]), getUsage: async () => USAGE }) });
    fireEvent.click(await screen.findByRole("radio", { name: "Claude (подписка, личный плагин)" }));
    expect(screen.getByLabelText("Путь к программе")).toBeTruthy();
    expect(screen.getByText("Необязательно. Укажите, если приложение не нашло программу само.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" }));
    expect(screen.getByLabelText("Путь к Codex")).toBeTruthy();
    expect(screen.queryByLabelText("Путь к программе")).toBeNull();
  });

  it("a provider without an executable has no program path field", async () => {
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => ALL([PLAIN_OPTION, CODEX_OPTION]), getUsage: async () => USAGE }) });
    fireEvent.click(await screen.findByRole("radio", { name: "Простой плагин" }));
    expect(screen.queryByLabelText("Путь к программе")).toBeNull();
    expect(screen.queryByLabelText("Путь к Codex")).toBeNull();
  });

  it("the optional model hint and the warning name Codex only for Codex", async () => {
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => ALL([PLAIN_OPTION, CODEX_OPTION]), getUsage: async () => USAGE }) });
    fireEvent.click(await screen.findByRole("radio", { name: "Простой плагин" }));
    expect(screen.getByText("Необязательно. Пусто — модель по умолчанию.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain(
      "Подготовленный (замаскированный) текст сессий будет передан плагину «Простой плагин», а он отправит его своей модели.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    fireEvent.click(screen.getByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" }));
    expect(screen.getByText("Необязательно. Пусто — модель выберет Codex.")).toBeTruthy();
  });
});

describe("model screen: model list", () => {
  it("codex loads its models by itself, and the default choice saves an empty model", async () => {
    const listModels = vi.fn(listed());
    const saveProviderSettings = vi.fn<(input: ProviderSettingsInput) => Promise<void>>(async () => {});
    renderWithApp(<Model />, {
      core: createFakeCore({ getProviderSettings: async () => TWO, getUsage: async () => USAGE, listModels, saveProviderSettings }),
    });
    const model = await screen.findByRole("combobox", { name: "Модель" });
    await waitFor(() => expect(listModels).toHaveBeenCalledWith({ pluginId: "codex-provider", baseUrl: "", executablePath: "" }));
    await choose(model, "GPT B");
    await choose(model, "По умолчанию (выберет Codex)");
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    fireEvent.click(await screen.findByRole("button", { name: "Понимаю, сохранить" }));
    await waitFor(() => expect(saveProviderSettings).toHaveBeenCalledWith(expect.objectContaining({ pluginId: "codex-provider", model: "" })));
  });

  it("the model list opens from the keyboard", async () => {
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => TWO, getUsage: async () => USAGE, listModels: listed() }) });
    const model = await screen.findByRole("combobox", { name: "Модель" });
    fireEvent.keyDown(model, { key: "Enter" });
    expect(await screen.findByRole("option", { name: "GPT B" })).toBeTruthy();
  });

  it("a saved API key loads the list by itself; a saved model missing from it stays selected", async () => {
    const listModels = vi.fn(listed());
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => SAVED_API, getUsage: async () => USAGE, listModels }) });
    const model = await screen.findByRole("combobox", { name: "Модель" });
    await waitFor(() => expect(listModels).toHaveBeenCalledWith({ pluginId: "openai-compatible", baseUrl: "https://llm.example/v1", executablePath: "" }));
    expect(model.textContent).toContain("gpt-demo");
    fireEvent.pointerDown(model, { button: 0, ctrlKey: false, pointerType: "mouse" });
    expect(await screen.findByRole("option", { name: "gpt-demo" })).toBeTruthy();
  });

  it("a typed key is sent only by the button, never while typing", async () => {
    const listModels = vi.fn(listed());
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => TYPED_API, getUsage: async () => USAGE, listModels }) });
    const key = await screen.findByLabelText("API-ключ", { selector: "input[type=password]" });
    for (const value of ["s", "sk", "sk-typed-not-real"]) fireEvent.change(key, { target: { value } });
    expect(listModels).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Загрузить список моделей" }));
    await waitFor(() =>
      expect(listModels).toHaveBeenCalledWith({
        pluginId: "openai-compatible",
        baseUrl: "https://llm.example/v1",
        apiKey: "sk-typed-not-real",
        executablePath: "",
      }),
    );
    expect(await screen.findByRole("button", { name: "Обновить список" })).toBeTruthy();
  });

  it("a failed list shows the reason and keeps the model field usable", async () => {
    const listModels = async () => ({ ok: false as const, error: { code: "auth_failed", message: "denied", retryable: false } });
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => SAVED_API, getUsage: async () => USAGE, listModels }) });
    expect(await screen.findByText("Провайдер отклонил ключ.")).toBeTruthy();
    expect(screen.getByText("Можно ввести название модели вручную.")).toBeTruthy();
    const input = screen.getByLabelText("Модель") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "typed-model" } });
    expect(input.value).toBe("typed-model");
  });

  it("Другая… opens a field for any id, and that id is saved", async () => {
    const saveProviderSettings = vi.fn<(input: ProviderSettingsInput) => Promise<void>>(async () => {});
    renderWithApp(<Model />, {
      core: createFakeCore({ getProviderSettings: async () => SAVED_API, getUsage: async () => USAGE, listModels: listed(), saveProviderSettings }),
    });
    await choose(await screen.findByRole("combobox", { name: "Модель" }), "Другая…");
    fireEvent.change(screen.getByRole("textbox", { name: "Название модели" }), { target: { value: "my-model" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
    fireEvent.click(await screen.findByRole("button", { name: "Понимаю, сохранить" }));
    await waitFor(() => expect(saveProviderSettings).toHaveBeenCalledWith(expect.objectContaining({ model: "my-model" })));
  });

  it("the text typed into Другая… is not offered as a list option", async () => {
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => SAVED_API, getUsage: async () => USAGE, listModels: listed() }) });
    await choose(await screen.findByRole("combobox", { name: "Модель" }), "Другая…");
    fireEvent.change(screen.getByRole("textbox", { name: "Название модели" }), { target: { value: "my-model" } });
    fireEvent.pointerDown(screen.getByRole("combobox", { name: "Модель" }), { button: 0, ctrlKey: false, pointerType: "mouse" });
    expect(await screen.findByRole("option", { name: "GPT B" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "my-model" })).toBeNull();
  });

  it("a list with no model chosen shows a placeholder", async () => {
    renderWithApp(<Model />, {
      core: createFakeCore({
        getProviderSettings: async () => ({
          ...SAVED_API,
          providers: [{ ...API_OPTION, hasKey: true, settings: { ...API_OPTION.settings, model: "" } }, CODEX_OPTION],
        }),
        getUsage: async () => USAGE,
        listModels: listed(),
      }),
      simulator: null,
    });
    expect(await screen.findByText("Выберите модель")).toBeTruthy();
  });

  it("an answer for a provider the user has left is ignored", async () => {
    const late = deferred<{ ok: true; models: { id: string; name: string }[] }>();
    const listModels = vi.fn(async (q: { pluginId: string }) =>
      q.pluginId === "openai-compatible" ? late.promise : { ok: true as const, models: MODELS },
    );
    renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => ({ ...TYPED_API, providers: [{ ...API_OPTION, hasKey: true }, CODEX_OPTION] }), getUsage: async () => USAGE, listModels }) });
    fireEvent.click(await screen.findByRole("radio", { name: "API-ключ" }));
    await waitFor(() => expect(listModels).toHaveBeenCalledWith(expect.objectContaining({ pluginId: "openai-compatible" })));
    fireEvent.click(screen.getByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" }));
    await waitFor(() => expect(listModels).toHaveBeenLastCalledWith(expect.objectContaining({ pluginId: "codex-provider" })));
    await act(async () => late.resolve({ ok: true, models: [{ id: "api-only", name: "api-only" }] }));
    await choose(await screen.findByRole("combobox", { name: "Модель" }), "GPT B");
    expect(screen.queryByRole("option", { name: "api-only" })).toBeNull();
  });
});
