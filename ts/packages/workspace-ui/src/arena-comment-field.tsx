import { useId, type ComponentType } from "react";

/** What a host's text box receives. */
export type ArenaCommentInputProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  disabled: boolean;
  autoFocus: boolean;
  "aria-label": string;
  "aria-describedby": string;
  "aria-invalid": true | undefined;
};

/** The box a voter writes a public comment in: the text, the credit it will be published under, and how much room is left. Past the limit the box is marked invalid; the caller holds back the submission. */
export function ArenaCommentField({ value, onChange, length, max, attribution, placeholder, disabled = false, autoFocus = false, Input, classes }: {
  value: string;
  onChange: (value: string) => void;
  /** The comment's length as the host's limit counts it. */
  length: number;
  max: number;
  /** The public credit, exactly as the comment will carry it. */
  attribution: string;
  placeholder: string;
  disabled?: boolean;
  autoFocus?: boolean;
  Input: ComponentType<ArenaCommentInputProps>;
  classes: { root: string; note: string; count?: string; over: string };
}) {
  const noteId = useId();
  const over = length > max;
  return (
    <div data-arena-comment-field className={classes.root}>
      <Input aria-label="Comment" aria-describedby={noteId} aria-invalid={over || undefined} autoFocus={autoFocus} disabled={disabled} placeholder={placeholder} value={value} onChange={onChange} />
      <p id={noteId} className={classes.note}>
        <span>Public as “{attribution}”</span>
        <span className={[classes.count, over ? classes.over : null].filter(Boolean).join(" ") || undefined} data-arena-comment-count>{length}/{max}</span>
      </p>
    </div>
  );
}
