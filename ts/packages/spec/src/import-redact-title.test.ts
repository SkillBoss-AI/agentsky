import { describe, expect, it } from 'vitest';
import { isHeadingTitle, promptBody, promptTitleLine } from './import-redact';

const carried = 'Conversation so far:\n\nOwner (Xiaoyin): Remember this\nAssistant: stored\n\nNext message:\nWrite the announcement.\nKeep it short.';

describe('promptTitleLine', () => {
  it('names a chat from the message, not the app context in front of it', () => {
    expect(promptTitleLine('<app_context>\nApply the meeting-notes Skill below.\n</app_context>\n\nFollow up with Yutong')).toBe('Follow up with Yutong');
    expect(promptTitleLine('<app_context>\nApply the meeting-notes Skill below.\n</app_context>')).toBeNull();
  });

  it('names a run that carries its conversation by the message it sends', () => {
    expect(promptTitleLine(carried)).toBe('Write the announcement.');
    expect(promptBody(carried)).toBe('Write the announcement.\nKeep it short.');
  });

  it('skips a heading and keeps an ordinary first line', () => {
    expect(promptTitleLine('Task:\n\nFix the rail')).toBe('Fix the rail');
    expect(promptTitleLine('Fix the rail\nthen ship')).toBe('Fix the rail');
    expect(promptTitleLine('Conversation so far:')).toBe('Conversation so far:');
    expect(promptTitleLine('  \n ')).toBeNull();
  });

  it('counts only a bare heading as no name', () => {
    expect(isHeadingTitle('Conversation so far:')).toBe(true);
    expect(isHeadingTitle('Fix: the rail')).toBe(false);
    expect(isHeadingTitle('Fix the rail')).toBe(false);
  });
});
