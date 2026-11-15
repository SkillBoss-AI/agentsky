"use client";

// ResponseMarkdown: streaming-aware markdown renderer for agent Response turns
// in @agent/trace-ui-react.
//
// Uses the same react-markdown + remark-gfm/remark-math/rehype-highlight/
// rehype-katex stack that asteroids chat uses, so transcript responses and
// chat messages render identically. No second markdown engine is introduced.
//
// The `streaming` prop activates closeIncompleteFences so an in-progress turn
// does not collapse into one giant code block when the model has opened a
// fenced block but not yet closed it.
//
// Components: only inline styles and the `cn` util from this package. No
// Tailwind classes: trace-ui-react does not configure its own Tailwind build.
// Callers that host Tailwind can pass a `className`.

import { memo, useMemo } from "react";
import Markdown from "react-markdown";
import {
  preprocessResponseMarkdown,
  RESPONSE_REMARK_PLUGINS,
  RESPONSE_REHYPE_PLUGINS,
} from "./response-markdown-plugins";
import { closeIncompleteFences } from "./streaming-markdown-preprocessor";
import { cn } from "./cn";

export interface ResponseMarkdownProps {
  /** The raw markdown text from the model turn. */
  text: string;
  /** True while the model turn is still streaming. Enables incomplete-fence
   *  recovery. Default: false. */
  streaming?: boolean;
  className?: string;
}

function ResponseMarkdownImpl({ text, streaming = false, className }: ResponseMarkdownProps) {
  const source = useMemo(() => {
    const preprocessed = preprocessResponseMarkdown(text);
    return streaming ? closeIncompleteFences(preprocessed) : preprocessed;
  }, [text, streaming]);

  return (
    <div className={cn("response-markdown", className)}>
      <Markdown
        remarkPlugins={RESPONSE_REMARK_PLUGINS as never}
        rehypePlugins={RESPONSE_REHYPE_PLUGINS as never}
      >
        {source}
      </Markdown>
    </div>
  );
}

/**
 * Markdown renderer for agent Response turns in a session transcript.
 *
 * Memoised: re-parsing markdown is expensive and transcripts re-render
 * frequently (e.g. while a live duration counter is in the same tree).
 * The memo drops re-renders when neither `text`, `streaming`, nor `className`
 * changed.
 */
export const ResponseMarkdown = memo(
  ResponseMarkdownImpl,
  (prev, next) =>
    prev.text === next.text &&
    prev.streaming === next.streaming &&
    prev.className === next.className,
);
