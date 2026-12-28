import { describe, expect, it } from "vitest";
import { ru } from "./ru";

// The shared texts name no provider: a plugin's program or subscription must not be named Codex to its user.
describe("shared provider texts", () => {
  it("CLI provider errors are neutral", () => {
    expect(ru["error.cli_not_found"]).toBe("Программа не найдена. Установите её или укажите путь в настройках модели.");
    expect(ru["error.cli_not_logged_in"]).toBe("Программа не вошла в аккаунт. Войдите в неё в терминале.");
    expect(ru["error.cli_api_key_login"]).toBe("Программа вошла по API-ключу, а не по подписке. Войдите в аккаунт с подпиской.");
    expect(ru["error.cli_outdated"]).toBe("Эта версия программы не подходит. Обновите её.");
  });

  it("the codex errors keep their own texts", () => {
    expect(ru["error.codex_not_found"]).toBe("Codex не найден. Установите его или укажите путь в настройках модели.");
    expect(ru["error.codex_api_key_login"]).toBe("Codex вошёл по API-ключу. Войдите через ChatGPT: codex login");
  });

  it("the quota, unsafe output and invalid output texts are neutral", () => {
    expect(ru["error.quota_exceeded"]).toBe("Лимит подписки исчерпан.");
    expect(ru["status.blocked.quota_exhausted"]).toBe("Лимит подписки исчерпан. Следующая попытка в течение 30 минут.");
    expect(ru["error.unsafe_output"]).toBe("Модель попыталась выполнить действие вместо ответа. Запрос остановлен.");
    expect(ru["error.invalid_output.stream"]).toBe("программа прислала непонятную служебную строку");
    expect(ru["error.invalid_output.no_answer"]).toBe("программа завершилась без ответа");
  });
});
