import type {MessagePart} from '../message';

type ToolCallPart = Extract<MessagePart, {type: 'tool_call'}>;
type ToolResultPart = Extract<MessagePart, {type: 'tool_result'}>;
type ReasoningPart = Extract<MessagePart, {type: 'reasoning'}>;
type StatusPart = Extract<MessagePart, {type: 'status'}>;

/** What a harness's native record says, in the session event words. A subset of the live session events: no ids, no status. */
export type NativeEvent =
  | {type: 'user.message'; parts: MessagePart[]; channel?: string}
  | {type: 'agent.message'; parts: MessagePart[]; channel?: string}
  | {type: 'agent.reasoning'; part: ReasoningPart; channel?: string}
  | {type: 'agent.tool_use'; part: ToolCallPart; channel?: string}
  | {type: 'agent.tool_result'; part: ToolResultPart; channel?: string}
  | {type: 'agent.status'; part: StatusPart; channel?: string};
