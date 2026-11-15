import { describe, expect, it } from "vitest";
import { redactLine } from "./import-redact";

const strict = { requireStructured: true };

describe("duplicate-key source records", () => {
  it.each([
    '"credentials":{"value":"REVIEW_SENTINEL"}',
    '"token":["REVIEW_SENTINEL",{"value":"SECOND_SENTINEL"}]',
    '"token":123456789',
    '"password":true',
    '"credentials":{"token":"FIRST_SENTINEL"},"credentials":{"token":"SECOND_SENTINEL"}',
  ])("masks the entire credential value while retaining other raw tokens: %s", (secret) => {
    const source = `{ "duplicate":1, "duplicate":2, "large":9007199254740993, ${secret} }`;
    const result = redactLine(source, strict).line;
    expect(result).toContain('"duplicate":1, "duplicate":2, "large":9007199254740993');
    expect(result).not.toMatch(/SENTINEL|123456789|"password":true/);
  });

  it("decodes escaped provider tokens before masking strings", () => {
    const result = redactLine('{"duplicate":1,"duplicate":2,"text":"sk-\\u0070roj-abcdefghijklmno"}', strict);
    expect(result.line).not.toContain("abcdefghijklmno");
    expect(result.hits["openai key"]).toBe(1);
  });

  it("redacts declared text payloads but preserves opaque image payloads", () => {
    const encoded = Buffer.from("API_KEY=REVIEW_SENTINEL").toString("base64");
    const source = `{"duplicate":1,"duplicate":2,"attachments":[{"media_type":"text/plain","data":"${encoded}"},{"media_type":"image/png","data":"${encoded}"}]}`;
    const result = JSON.parse(redactLine(source, strict).line);
    expect(Buffer.from(result.attachments[0].data, "base64").toString()).not.toContain("REVIEW_SENTINEL");
    expect(result.attachments[1].data).toBe(encoded);
  });

  it("fails closed on conflicting encoded-payload metadata", () => {
    expect(() => redactLine('{"media_type":"text/plain","media_type":"image/png","data":"QUJD"}', strict)).toThrow(/Conflicting attachment/);
  });
});

describe("native trace identity option", () => {
  it.each([false, true])("preserves only the trace's ownership ID, including duplicate records: duplicate=%s", (duplicate) => {
    const source = `{"type":"user","sessionId":"trace-native-id",${duplicate ? '"a":1,"a":2,' : ''}"auth":{"sessionId":"AUTH_SENTINEL","session_token":"TOKEN_SENTINEL","cookie":"COOKIE_SENTINEL"}}`;
    const result = JSON.parse(redactLine(source, { ...strict, preserveTraceSessionIds: true }).line);
    expect(result.sessionId).toBe("trace-native-id");
    expect(JSON.stringify(result.auth)).not.toMatch(/SENTINEL/);
    expect(redactLine(source, strict).line).not.toContain("trace-native-id");
  });

  it("preserves the collector message row's session ID without exempting an auth-shaped root", () => {
    const row = '{"table":"messages","row":{"session_id":"trace-native-id","cookie":"COOKIE_SENTINEL"}}';
    const result = JSON.parse(redactLine(row, { ...strict, preserveTraceSessionIds: true, expectedTraceSessionId: "trace-native-id" }).line);
    expect(result.row.session_id).toBe("trace-native-id");
    expect(result.row.cookie).not.toBe("COOKIE_SENTINEL");
    expect(redactLine('{"type":"authentication","session_id":"AUTH_SENTINEL","messages":[]}', { ...strict, preserveTraceSessionIds: true }).line).not.toContain("AUTH_SENTINEL");
  });
});


it("does not exempt IDs when duplicate discriminator fields disagree", () => {
  const source = '{"type":"authentication","type":"user","sessionId":"AUTH_SENTINEL"}';
  expect(redactLine(source, { requireStructured: true, preserveTraceSessionIds: true }).line).not.toContain("AUTH_SENTINEL");
});


it.each([
  '{"type":"authentication","format":"trace/v1","session_id":"AUTH_SENTINEL"}',
  '{"type":"authentication","table":"messages","row":{"session_id":"AUTH_SENTINEL"}}',
  '{"type":"login","format":"trace/v1","sessionId":"AUTH_SENTINEL"}',
  '{"type":"session-token","messages":[],"sessionId":"AUTH_SENTINEL"}',
])("rejects identity exemptions when an auth discriminator is present: %s", (source) => {
  expect(redactLine(source, { requireStructured: true, preserveTraceSessionIds: true, expectedTraceSessionId: "AUTH_SENTINEL" }).line).not.toContain("AUTH_SENTINEL");
});

it.each([false, true])("preserves only bound IDs in known trace relation tables: duplicate=%s", (duplicate) => {
  const source = `{"table":"intermediate_events",${duplicate ? '"a":1,"a":2,' : ''}"row":{"session_id":"trace-native-id","sessionId":"OTHER_SENTINEL","cookie":"COOKIE_SENTINEL"}}`;
  const result = JSON.parse(redactLine(source, { requireStructured: true, preserveTraceSessionIds: true, expectedTraceSessionId: "trace-native-id" }).line);
  expect(result.row.session_id).toBe("trace-native-id");
  expect(JSON.stringify(result)).not.toMatch(/OTHER_SENTINEL|COOKIE_SENTINEL/);
  expect(redactLine(source.replace('intermediate_events', 'unknown_table'), { requireStructured: true, preserveTraceSessionIds: true, expectedTraceSessionId: "trace-native-id" }).line).not.toContain("trace-native-id");
});


it.each([false, true])("checks each duplicate sidecar identity value against the expected session: reverse=%s", (reverse) => {
  const pair = ['"session_id":"AUTH_SENTINEL"', '"session_id":"trace-native-id"'];
  if (reverse) pair.reverse();
  const source = `{"table":"messages","row":{${pair.join(',')}}}`;
  const result = redactLine(source, { requireStructured: true, preserveTraceSessionIds: true, expectedTraceSessionId: "trace-native-id" }).line;
  expect(result).not.toContain("AUTH_SENTINEL");
  expect(result).toContain("trace-native-id");
  expect(result.match(/"session_id"/g)).toHaveLength(2);
});


it.each([false, true])("never exempts a credential-shaped container merely named sessionId: duplicate=%s", (duplicate) => {
  const source = `{"type":"user",${duplicate ? '"a":1,"a":2,' : ''}"sessionId":{"value":"AUTH_SENTINEL"}}`;
  expect(redactLine(source, { requireStructured: true, preserveTraceSessionIds: true }).line).not.toContain("AUTH_SENTINEL");
});
