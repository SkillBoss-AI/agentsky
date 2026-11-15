import { expect, it } from "vitest";
import { redactSecretValues } from "./import-redact";

it("masks secret-shaped values and leaves code that merely names a credential untouched", () => {
  const code = [
    'const token = await getToken();',
    'const apiKey = process.env.API_KEY;',
    'const key = "sk-ant-api03-AAAABBBBCCCCDDDDEEEEFFFF";',
    'DATABASE_URL=postgres://app:hunter2@db.internal/app',
  ].join("\n");
  const { text, hits } = redactSecretValues(code);
  expect(text.split("\n").slice(0, 2)).toEqual(['const token = await getToken();', 'const apiKey = process.env.API_KEY;']);
  expect(text).not.toContain("AAAABBBBCCCCDDDD");
  expect(text).not.toContain("hunter2");
  expect(text).toContain("postgres://app:");
  expect(Object.keys(hits).sort()).toEqual(["anthropic key", "database url"]);
});
