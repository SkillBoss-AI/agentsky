import {describe, expect, it} from 'vitest';

import {redactLine, redactModelPlanRecord, redactModelPlanToolCall, redactPlainText} from './import-redact';
import {redactTraceText} from './trace-content';

const SECRET = 'opaque-plan-secret-value';
const LOGIN_PATH = '/model-subscriptions/openai/logins/l1/code';
const call = (toolName: string, args: Record<string, unknown>) => ({type: 'tool_call', index: 0, call_id: 'c1', tool_name: toolName, args});

describe('a model plan secret', () => {
  it.each([
    ['the named credential tool', call('mcp__agentsky__connect_model_subscription', {provider: 'openai', credential: SECRET})],
    ['the named code tool', call('mcp__agentsky__submit_model_subscription_login_code', {provider: 'openai', login_id: 'l1', code: SECRET})],
    ['a renamed connection', call('sky.submit_model_subscription_login_code', {provider: 'openai', code: SECRET})],
    ['call_api with a credential', call('mcp__agentsky__call_api', {method: 'POST', path: '/model-subscriptions', body: {provider: 'openai', credential: SECRET}})],
    ['call_api with a code', call('call_api', {method: 'POST', path: LOGIN_PATH, body: {code: SECRET}})],
    ['call_api with a serialized body', call('call_api', {method: 'POST', path: LOGIN_PATH, body: JSON.stringify({code: SECRET})})],
    ['sky api with a credential', call('Bash', {command: `sky api POST /model-subscriptions -d '{"provider":"openai","credential":"${SECRET}"}'`})],
    ['sky api with a code', call('Bash', {command: `sky api POST ${LOGIN_PATH} -d '{"code":"${SECRET}"}'`})],
    ['curl with an escaped code', call('Bash', {command: `curl -d "{\\"code\\":\\"${SECRET}\\"}" https://api.agentsky.dev/v1${LOGIN_PATH}`})],
    ['a credential holding auth.json', call('connect_model_subscription', {provider: 'openai', credential: JSON.stringify({tokens: {note: SECRET}})})],
  ])('is masked in %s', (_name, part) => {
    expect(JSON.stringify(redactModelPlanToolCall(part))).not.toContain(SECRET);
  });

  it('is masked in a partial draft of the arguments', () => {
    const part = {...call('submit_model_subscription_login_code', {}), args_partial: `{"provider":"openai","login_id":"l1","code":"${SECRET}`};
    expect(JSON.stringify(redactModelPlanToolCall(part))).not.toContain(SECRET);
  });

  it.each([
    ['Claude Code', {type: 'tool_use', id: 't1', name: 'mcp__agentsky__submit_model_subscription_login_code', input: {login_id: 'l1', code: SECRET}}],
    ['Codex', {type: 'function_call', name: 'mcp__agentsky__submit_model_subscription_login_code', arguments: JSON.stringify({login_id: 'l1', code: SECRET})}],
    ['an MCP frame', {method: 'tools/call', params: {name: 'call_api', arguments: {path: LOGIN_PATH, body: {code: SECRET}}}}],
  ])('is masked in a %s record by the import rules', (_name, record) => {
    expect(redactLine(JSON.stringify(record), {requireStructured: true}).line).not.toContain(SECRET);
    expect(JSON.stringify(redactModelPlanRecord({...record, note: 'model_subscription'}))).not.toContain(SECRET);
  });

  it('is masked in a record with duplicate keys', () => {
    const line = `{"tool_name":"submit_model_subscription_login_code","args":{"code":"${SECRET}","code":"${SECRET}"}}`;
    expect(redactLine(line).line).not.toContain(SECRET);
  });

  it('is masked in the text the trace and work graph redactors keep', () => {
    const text = `POST ${LOGIN_PATH} {"code":"${SECRET}"}`;
    expect(redactPlainText(text).text).not.toContain(SECRET);
    expect(redactTraceText(text).text).not.toContain(SECRET);
  });

  it('keeps no arguments when a call cannot be redacted', () => {
    const part = call('connect_model_subscription', {credential: SECRET, note: `{"a":"${SECRET}","a":"${SECRET}"}`});
    expect(redactModelPlanToolCall(part)).toMatchObject({args: {}, args_partial: null});
  });
});

describe('a code that is not a sign-in code', () => {
  it('is left alone', () => {
    const part = call('Write', {path: 'a.ts', code: 'const a = 1;'});
    expect(redactModelPlanToolCall(part)).toBe(part);
    expect(redactLine(JSON.stringify(part)).line).toBe(JSON.stringify(part));
    expect(redactPlainText('code: 123 and "code":"abc"').text).toBe('code: 123 and "code":"abc"');
  });

  it('is left alone in a part that is not a tool call', () => {
    const part = {type: 'text', index: 0, text: 'model-subscriptions are listed here'};
    expect(redactModelPlanToolCall(part)).toBe(part);
  });
});
