import {describe, expect, it} from 'vitest';
import {decodeCodexLine, decodeLine, parseNative} from './index';

const claudeRecords = [
  {type: 'user', message: {role: 'user', content: 'Fix the bug'}},
  {type: 'assistant', message: {role: 'assistant', model: 'claude-opus-5', content: [
    {type: 'thinking', thinking: 'Look first'},
    {type: 'text', text: 'Reading the file'},
    {type: 'tool_use', id: 'toolu_1', name: 'Read', input: {path: 'a.ts'}},
  ]}},
  {type: 'user', message: {role: 'user', content: [{type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok'}]}},
  {type: 'assistant', message: {role: 'assistant', model: 'claude-opus-5.5', content: [{type: 'text', text: 'Done'}]}},
];

const codexRecords = [
  {type: 'turn_context', payload: {model: 'gpt-6.1', effort: 'high'}},
  {type: 'response_item', payload: {type: 'message', role: 'user', content: [{type: 'input_text', text: 'hello'}]}},
  {type: 'response_item', payload: {type: 'function_call', name: 'shell', call_id: 'c1', arguments: '{"command":"ls"}'}},
  {type: 'response_item', payload: {type: 'function_call_output', call_id: 'c1', output: 'file.txt'}},
  {type: 'response_item', payload: {type: 'function_call_output', call_id: 'missing', output: 'orphan'}},
  {type: 'response_item', payload: {type: 'message', role: 'assistant', content: [{type: 'output_text', text: 'hi'}]}},
];

describe('parseNative', () => {
  it('is exactly the decoder, record by record, for Claude Code', () => {
    const parsed = parseNative('claude_code', claudeRecords);
    expect(parsed.events).toEqual(claudeRecords.flatMap(record => decodeLine(record).events));
    expect(parsed.notes).toEqual(claudeRecords.flatMap(record => decodeLine(record).notes));
    expect(parsed.events.map(event => event.type)).toEqual(['user.message', 'agent.message', 'agent.tool_use', 'agent.tool_result', 'agent.message']);
    expect(parsed.spec.llm).toBe('claude-opus-5.5');
  });

  it('is exactly the decoder, record by record, for Codex', () => {
    const parsed = parseNative('codex', codexRecords);
    expect(parsed.events).toEqual(codexRecords.flatMap(record => decodeCodexLine(record).events));
    expect(parsed.spec).toEqual({llm: 'gpt-6.1', reasoningEffort: 'high'});
    expect(parsed.unattachedResults).toBe(codexRecords.filter(record => decodeCodexLine(record).unattachedResult).length);
  });

  it('reads an empty transcript as nothing', () => {
    expect(parseNative('codex', [])).toEqual({events: [], notes: [], spec: {}, unattachedResults: 0});
    expect(parseNative('claude_code', [])).toEqual({events: [], notes: [], spec: {}, unattachedResults: 0});
  });
});
