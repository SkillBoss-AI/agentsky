import {describe, expect, it} from 'vitest';
import {parsePartialJson} from '../partial-json';

describe('parsePartialJson', () => {
  it('reads every prefix of a document as the value written so far', () => {
    const input = {file_path: '/workspace/a.md', content: '# Title\n\nSome "quoted" text\\ and é\n', n: 12.5, ok: true, list: [1, 'two']};
    const text = JSON.stringify(input);
    for (let end = 0; end <= text.length; end++) {
      const value = parsePartialJson(text.slice(0, end)) as Record<string, unknown> | undefined;
      if (end === 0) {
        expect(value).toBeUndefined();
        continue;
      }
      expect(typeof value).toBe('object');
      const content = value?.content;
      if (typeof content === 'string') expect(input.content.startsWith(content)).toBe(true);
      if (value?.n !== undefined) expect(value.n).toBe(12.5);
    }
    expect(parsePartialJson(text)).toEqual(input);
  });

  it('keeps an unterminated string and drops a cut-off escape', () => {
    expect(parsePartialJson('{"content": "line one\\nline')).toEqual({content: 'line one\nline'});
    expect(parsePartialJson('{"content": "a\\')).toEqual({content: 'a'});
    expect(parsePartialJson('{"content": "a\\u00')).toEqual({content: 'a'});
    expect(parsePartialJson('{"content": "a\\u00e9')).toEqual({content: 'aé'});
  });

  it('leaves out a key or a scalar that is cut off', () => {
    expect(parsePartialJson('{"file_path": "/a.md", "cont')).toEqual({file_path: '/a.md'});
    expect(parsePartialJson('{"file_path": "/a.md", "content"')).toEqual({file_path: '/a.md'});
    expect(parsePartialJson('{"limit": 12')).toEqual({});
    expect(parsePartialJson('{"limit": 1.')).toEqual({});
    expect(parsePartialJson('{"replace_all": tr')).toEqual({});
  });

  it('closes open arrays and nested objects', () => {
    expect(parsePartialJson('{"edits": [{"old_string": "a", "new_string": "b"}, {"old_string": "c')).toEqual({
      edits: [{old_string: 'a', new_string: 'b'}, {old_string: 'c'}],
    });
  });

  it('refuses text that is not JSON', () => {
    expect(parsePartialJson('not json')).toBeUndefined();
    expect(parsePartialJson('{"a": 1 "b": 2}')).toBeUndefined();
  });
});
