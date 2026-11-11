import { expect, test } from "vitest";
import { maskSecrets } from "./mask";

test("masks fake demo key", () => {
  const r = maskSecrets("key sk-DEMO-not-a-real-key-0000 end");
  expect(r.text).toBe("key [MASKED:api_key] end");
  expect(r.text).not.toContain("sk-DEMO");
  expect(r.findings).toEqual([{ kind: "api_key" }]);
});

test("does not mask sk- inside an ordinary word", () => {
  const r = maskSecrets("run task-runner-configuration now");
  expect(r.text).toBe("run task-runner-configuration now");
  expect(r.findings).toEqual([]);
});

test("masks sk- key after an equals sign", () => {
  const r = maskSecrets("key=sk-DEMO-not-a-real-key-0000");
  expect(r.text).toBe("key=[MASKED:api_key]");
  expect(r.findings).toEqual([{ kind: "api_key" }]);
});

test("masks value but keeps label", () => {
  expect(maskSecrets("password: hunter2").text).toBe("password: [MASKED:password]");
  expect(maskSecrets("Пароль: qwerty").text).toBe("Пароль: [MASKED:password]");
});

test("label does not re-mask a token already masked", () => {
  const r = maskSecrets("token: sk-DEMO-not-a-real-key-0000");
  expect(r.text).toBe("token: [MASKED:api_key]");
  expect(r.findings).toEqual([{ kind: "api_key" }]);
});

test("masks multi-line private key block", () => {
  const block = "-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAKj\nabc123\n-----END RSA PRIVATE KEY-----";
  const r = maskSecrets(`before\n${block}\nafter`);
  expect(r.text).toBe("before\n[MASKED:private_key]\nafter");
  expect(r.findings).toEqual([{ kind: "private_key" }]);
});

test("masks github and aws key patterns", () => {
  const gh = `ghp_${"a1".repeat(18)}`;
  const aws = "AKIA0123456789ABCDEF";
  const r = maskSecrets(`gh ${gh} aws ${aws}`);
  expect(r.text).toBe("gh [MASKED:github_token] aws [MASKED:aws_key]");
  expect(r.findings).toEqual([{ kind: "github_token" }, { kind: "aws_key" }]);
});

test("masks the whole Bearer token", () => {
  const r = maskSecrets("Authorization: Bearer abcdefghijklmnopqrstu.v-w_x~y+z/12==");
  expect(r.text).toBe("Authorization: [MASKED:bearer]");
  expect(r.findings).toEqual([{ kind: "bearer" }]);
});

test("plain text unchanged", () => {
  const r = maskSecrets("src/auth/session.ts ERR_CONNECTION_REFUSED");
  expect(r.text).toBe("src/auth/session.ts ERR_CONNECTION_REFUSED");
  expect(r.findings).toEqual([]);
});
