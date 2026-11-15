import { describe, expect, it } from "vitest";
import { formatPayload, formatResultPayload, leftoverResultFields } from "../tool-payload-format";
import { publicPayloadText } from "../tool-payload-text";

describe("trace payload presentation", () => {
  const full = "START\n" + "x".repeat(14000) + "\nEND";

  it("preserves generic results for the existing full-content and copy controls", () => {
    expect(formatResultPayload({ output: full })).toBe(full);
    expect(formatResultPayload({ stdout: full, code: 0 })).toContain("END");
    expect(leftoverResultFields({ output: "ok", detail: full }, "ok")).toContain("END");
  });

  it("preserves indentation and trailing newlines in full tool output", () => {
    const content = "  indented output\n\n";
    expect(formatResultPayload({ output: content })).toBe(content);
  });

  it("redacts structured credentials before formatting while preserving ordinary fields", () => {
    const input = { password: "a!", nested: [{ api_key: "two words!", path: "src/app.ts" }] };
    const formatted = formatPayload(input)!;
    expect(formatted).not.toContain("a!");
    expect(formatted).not.toContain("two words!");
    expect(formatted).toContain("src/app.ts");
    expect(input.password).toBe("a!");
  });

  it.each(["access_token", "refresh_token", "client_secret", "private_key", "secret_access_key", "accessToken", "clientSecret", "secretKey"])("masks compound credential key %s across structured and text output", (key) => {
    expect(formatPayload({ [key]: "synthetic-value" })).not.toContain("synthetic-value");
    expect(publicPayloadText(`${key}: "synthetic-value"`)).not.toContain("synthetic-value");
  });

  it("preserves ordinary compound field values", () => {
    expect(formatPayload({ token_count: 12, file_path: "src/app.ts" })).toContain("src/app.ts");
    expect(publicPayloadText("token_count: 12")).toBe("token_count: 12");
  });

  it("finds credentials after ordinary prose and inside a URL", () => {
    expect(publicPayloadText("Error: Authorization: Bearer synthetic-value")).toBe("Error: Authorization: Bearer ●●●");
    expect(publicPayloadText("https://api.example.com/items?token=synthetic-value")).not.toContain("synthetic-value");
  });

  it.each(["token", "TOKEN", "api_key", "API_KEY", "access_token"])("preserves unrelated URL parameters after %s", (key) => {
    expect(publicPayloadText(`https://example.test/?${key}=synthetic-value&status=ok`)).toBe(`https://example.test/?${key}=●●●&status=ok`);
  });

  it.each(["token", "TOKEN", "api_key", "API_KEY", "authorization"])("preserves URL fragments after %s", (key) => {
    expect(publicPayloadText(`https://example.test/?${key}=synthetic-value#section`)).toBe(`https://example.test/?${key}=●●●#section`);
    expect(publicPayloadText(`https://example.test/?${key}=synthetic-value&status=ok#section`)).toBe(`https://example.test/?${key}=●●●&status=ok#section`);
  });

  it.each(["abc&def", "abc'def", "!#$%&'*+-.^_`|~"])("masks valid auth-param token punctuation %s", (value) => {
    expect(publicPayloadText(`Authorization: Custom credential=${value}\nAccept: text/plain`)).toBe("Authorization: Custom ●●●\nAccept: text/plain");
  });

  it("keeps URL-shaped and fragment-shaped credentials masked outside query context", () => {
    expect(publicPayloadText("--token https://secret.example/value#tail")).toBe("--token ●●●");
    expect(publicPayloadText("TOKEN=synthetic#tail")).toBe("TOKEN=●●●");
    expect(publicPayloadText("Authorization=Basic dXNlcjpwYXNz")).toBe("Authorization=Basic ●●●");
  });

  it.each(["token", "TOKEN", "api_key", "API_KEY"])("masks complete query values for %s", (key) => {
    for (const value of ["abc,def", "abc;def", "abc'def", "abc=def", "abc%2Cdef", "abc/def?ghi"]) {
      expect(publicPayloadText(`https://example.test/?${key}=${value}&status=ok#section`)).toBe(`https://example.test/?${key}=●●●&status=ok#section`);
    }
  });

  it.each(["Bearer", "Basic", "Negotiate", "Custom"])("preserves the %s scheme in structured authorization", (scheme) => {
    expect(formatPayload({ authorization: `${scheme} synthetic` })).toBe(JSON.stringify({ authorization: `${scheme} ●●●` }, null, 2));
    expect(formatPayload({ nested: { Authorization: `${scheme} synthetic` } })).toContain(`${scheme} ●●●`);
  });

  it("projects nested text before JSON escaping without corrupting JSON", () => {
    for (const input of [
      { content: JSON.stringify({ authorization: "Bearer synthetic-secret" }) },
      { content: [JSON.stringify({ token: "synthetic-secret" })] },
      { output: JSON.stringify({ token: "synthetic-secret" }), code: 0 },
      { url: 'https://example.test/?token=abc"synthetic-secret&ok=yes' },
    ]) {
      const formatted = formatPayload(input)!;
      expect(formatted).not.toContain("synthetic-secret");
      expect(() => JSON.parse(formatted)).not.toThrow();
    }
  });

  it("preserves authorization scheme whitespace across structured projection", () => {
    for (const value of ["Bearer\tsynthetic-secret", " Bearer synthetic-secret"]) {
      const formatted = formatPayload({ Authorization: value })!;
      expect(JSON.parse(formatted).Authorization).toBe(value.replace("synthetic-secret", "●●●"));
    }
  });

  it("projects explicit header entries without treating unrelated name/value pairs as headers", () => {
    const input = { headers: [["Authorization", "Bearer synthetic-secret"], { name: "Authorization", value: "Basic synthetic-secret" }], other: { name: "Authorization", value: "ordinary" } };
    const formatted = JSON.parse(formatPayload(input)!);
    expect(formatted.headers).toEqual([["Authorization", "Bearer ●●●"], { name: "Authorization", value: "Basic ●●●" }]);
    expect(formatted.other).toEqual(input.other);
    expect(input.headers[0]).toEqual(["Authorization", "Bearer synthetic-secret"]);
  });

  it("masks quoted credentials before applying a caller-requested preview limit", () => {
    expect(formatPayload('password: "synthetic-secret"', 22)).not.toContain("synthetic");
  });

  it.each(["url=", "Download from "])("masks a quote-bearing embedded query after %s", (prefix) => {
    expect(publicPayloadText(`${prefix}https://example.test/?token=abc"synthetic-secret&status=ok#section`)).toBe(`${prefix}https://example.test/?token=●●●&status=ok#section`);
  });

  it("preserves explicit quote boundaries around embedded URLs", () => {
    expect(publicPayloadText('url="https://example.test/?token=synthetic-secret&status=ok" tail')).toBe('url="https://example.test/?token=●●●&status=ok" tail');
    expect(publicPayloadText("curl 'https://example.test/?token=synthetic-secret&status=ok' tail")).toBe("curl 'https://example.test/?token=●●●&status=ok' tail");
    expect(publicPayloadText('{"url":"https://example.test/?token=synthetic-secret&status=ok","other":"kept"}')).toBe('{"url":"https://example.test/?token=●●●&status=ok","other":"kept"}');
  });

  it.each(["tok%65n", "api%5Fkey", "access%5Ftoken"])("projects successive quoted URLs with encoded %s", (key) => {
    const text = `{"a":"https://example.test/?token=first","b":"https://example.test/?${key}=synthetic-secret&status=ok#section"}`;
    expect(publicPayloadText(text)).toBe('{"a":"https://example.test/?token=●●●","b":"https://example.test/?'+key+'=●●●&status=ok#section"}');
  });

  it("uses escaped quote boundaries without consuming the next JSON field", () => {
    const text = JSON.stringify({ url: 'https://example.test/?token=synthetic-secret\\', other: "kept" });
    expect(publicPayloadText(text)).toBe(JSON.stringify({ url: 'https://example.test/?token=●●●', other: "kept" }));
  });

  it.each(["Basic", "Negotiate", "Custom"])("masks credentials for the %s authorization scheme", (scheme) => {
    expect(publicPayloadText(`Authorization: ${scheme} dXNlcjpwYXNz`)).toBe(`Authorization: ${scheme} ●●●`);
  });

  it("masks a Digest parameter list without changing the following header", () => {
    const header = 'Authorization: Digest username="synthetic-user", response="synthetic-response"\nAccept: text/plain';
    expect(publicPayloadText(header)).toBe("Authorization: Digest ●●●\nAccept: text/plain");
  });

  it("masks extended authorization parameter values", () => {
    const header = "Authorization: AWS4-HMAC-SHA256 Credential=synthetic/region/service, SignedHeaders=host;x-date, Signature=synthetic-signature";
    expect(publicPayloadText(header)).toBe("Authorization: AWS4-HMAC-SHA256 ●●●");
  });

  it("preserves quoted command boundaries around an authorization header", () => {
    expect(publicPayloadText('curl -H "Authorization: Basic dXNlcjpwYXNz" https://example.test')).toBe('curl -H "Authorization: Basic ●●●" https://example.test');
  });

  it("retains a shell quote around a parameterized authorization header", () => {
    expect(publicPayloadText("curl -H 'Authorization: Custom credential=abc&def' https://example.test")).toBe("curl -H 'Authorization: Custom ●●●' https://example.test");
  });

  it("keeps already masked authorization stable across display projections", () => {
    const once = publicPayloadText("Authorization: Basic dXNlcjpwYXNz")!;
    expect(publicPayloadText(once)).toBe(once);
    expect(publicPayloadText("Authorization: Bearer ●●●")).toBe("Authorization: Bearer ●●●");
  });

  it("retains the authorization scheme while masking its value", () => {
    expect(publicPayloadText("Authorization: Bearer short")).toBe("Authorization: Bearer ●●●");
    expect(publicPayloadText('Authorization: "Bearer short"')).toBe('Authorization: "Bearer ●●●"');
  });

  it("masks complete quoted and short credential values in text", () => {
    expect(publicPayloadText('password: "two words!"')).not.toContain("words");
    expect(publicPayloadText("password: a!")).not.toContain("a!");
    expect(publicPayloadText('{"token":"ab"}')).not.toContain('"ab"');
  });


  describe("personal-context grant", () => {
    const grant = "xdM6Qe1r9Zb0aLk3pT7vYw2nHc5sJf8gUo4iEx6dRmA";

    it.each([
      `export ACTL_PERSONAL_CONTEXT=${grant}`,
      `ACTL_PERSONAL_CONTEXT="${grant}" actl grep everything "launch notes"`,
      `curl -H "X-Personal-Context: ${grant}" -H "Authorization: Bearer $ACTL_AUTH_TOKEN" "$ACTL_BASE_URL/api/agent/memory"`,
      `curl -H 'x-personal-context:${grant}' http://localhost:4312/api/context/search?q=a`,
      `{"X-Personal-Context": "${grant}"}`,
      `Include X-Personal-Context: ${grant} on memory and context API requests.`,
    ])("masks a literal grant in %s", (text) => {
      expect(publicPayloadText(text)).not.toContain(grant);
    });

    it("keeps a by-reference grant readable", () => {
      const text = 'ACTL_PERSONAL_CONTEXT="$(cat ~/.config/agentsky/personal-context)" actl grep everything "q" && curl -H "X-Personal-Context: $(cat ~/.config/agentsky/personal-context)" "$URL"';
      expect(publicPayloadText(text)).toBe(text);
    });

    it("masks the grant in structured headers and environments", () => {
      const formatted = formatPayload({ headers: { "X-Personal-Context": grant }, env: { ACTL_PERSONAL_CONTEXT: grant }, path: "src/app.ts" })!;
      expect(formatted).not.toContain(grant);
      expect(formatted).toContain("src/app.ts");
    });
  });
});
