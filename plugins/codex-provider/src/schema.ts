// Codex structured output needs every property required; optional ones become nullable and
// dropNulls removes those nulls again before the core validates the answer.
type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

export function toStrictSchema(schema: object): object {
  return strict(schema) as object;
}

function strict(node: unknown): unknown {
  if (!isObject(node)) return node;
  const out: Json = { ...node };
  delete out.$schema;
  if (isObject(out.items)) out.items = strict(out.items);
  if (isObject(out.properties)) {
    const required = Array.isArray(out.required) ? out.required : [];
    const properties: Json = {};
    for (const [key, sub] of Object.entries(out.properties)) {
      const s = strict(sub);
      properties[key] = required.includes(key) ? s : { anyOf: [s, { type: "null" }] };
    }
    out.properties = properties;
    out.required = Object.keys(properties);
    out.additionalProperties = false;
  }
  return out;
}

export function dropNulls(value: unknown, schema: object): unknown {
  const s = schema as Json;
  if (Array.isArray(value) && isObject(s.items)) return value.map((item) => dropNulls(item, s.items as object));
  if (!isObject(value) || !isObject(s.properties)) return value;
  const required = Array.isArray(s.required) ? s.required : [];
  const out: Json = {};
  for (const [key, v] of Object.entries(value)) {
    const sub = (s.properties as Json)[key];
    if (v === null && isObject(sub) && !required.includes(key)) continue;
    out[key] = isObject(sub) ? dropNulls(v, sub) : v;
  }
  return out;
}
