export type SecretKind = "api_key" | "github_token" | "aws_key" | "bearer" | "private_key" | "password";

// Token patterns run first; the label pattern runs last and skips values that are already masked.
const TOKEN_RULES: [SecretKind, RegExp][] = [
  // shortcut: a BEGIN line without its END line is not masked, add an unterminated-block rule if this matters
  ["private_key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ["api_key", /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}/g],
  ["github_token", /ghp_[A-Za-z0-9]{36}/g],
  ["aws_key", /AKIA[0-9A-Z]{16}/g],
  ["bearer", /Bearer\s+[A-Za-z0-9._~+/-]{20,}=*/g],
];

const LABEL_RULE = /((?:password|passwd|secret|token|пароль)\s*[:=]\s*)(?!\[MASKED:)\S+/gi;

export function maskSecrets(text: string): { text: string; findings: { kind: SecretKind }[] } {
  const findings: { kind: SecretKind }[] = [];
  for (const [kind, re] of TOKEN_RULES) {
    text = text.replace(re, () => {
      findings.push({ kind });
      return `[MASKED:${kind}]`;
    });
  }
  text = text.replace(LABEL_RULE, (_match, label: string) => {
    findings.push({ kind: "password" });
    return `${label}[MASKED:password]`;
  });
  return { text, findings };
}
