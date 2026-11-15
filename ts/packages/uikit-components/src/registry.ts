/**
 * Primitive registry — single source of truth for which components/ui runtime
 * exports are tracked by the design-system gallery (scripts/design-system-gallery).
 *
 * Parity contract: the gallery must render every name listed here, and
 * this list must enumerate every non-type, non-interface PascalCase export
 * from this package's component files.
 *
 * scripts/design-system-gallery/parity.test.mjs derives the file-system set
 * at test time and fails when the two sets diverge in either direction.
 *
 * COMPOSITE_INTERNAL_NAMES lists primitives that are always rendered *inside*
 * a parent composite — the gallery satisfies parity for them through the parent's
 * explicit JSX tag, not a standalone specimen. These still appear in PRIMITIVE_NAMES
 * (so the filesystem parity check passes), but are excluded from the gallery
 * JSX-tag requirement.
 */

/** Primitives auto-rendered by a parent composite — no standalone gallery specimen
 *  required; their presence in the DOM is guaranteed by the parent's JSX tag. */
export const COMPOSITE_INTERNAL_NAMES: ReadonlyArray<string> = [
  "ProgressTrack",          // auto-rendered inside <Progress>
  "ProgressIndicator",      // auto-rendered inside <Progress>
  "SelectScrollUpButton",   // auto-rendered inside <SelectContent>
  "SelectScrollDownButton", // auto-rendered inside <SelectContent>
  "Menu",
  "Popover",
  "Dialog",                 // namespace object — used via Dialog.Root/Backdrop/Popup/Close, never as <Dialog>
  "ThemePicker",            // rendered inside <AppearancePicker>
  "AccentPicker",           // rendered inside <AppearancePicker>
  // rail-row.tsx — class-string constants for the rail call sites whose
  // content is richer than lead+label+trailing; not JSX components.
  "RAIL_ROW_SHELL",
  "RAIL_ROW_GEOMETRY",
  "RAIL_ROW_TEXT_GEOMETRY",
  "RAIL_ROW_WRAP_GEOMETRY",
  "RAIL_ROW_ACTIVE",
  "RAIL_ACTION_BAND",
  // resizable.tsx — always used together as a group; ResizablePanel and
  // ResizableHandle only make sense inside ResizablePanelGroup.
  "ResizablePanelGroup",
  "ResizablePanel",
  "ResizableHandle",
  // right-side-surface.tsx — drag handle always rendered inside a frame;
  // no standalone gallery specimen required.
  "PanelResizeHandle",
] as const;

export const PRIMITIVE_NAMES = [
  // composer-notice.tsx — every blocking note above or under the composer, drawn from data
  "ComposerNotice",
  "ExecutionBlockedNotice",
  "SubscriptionRecoveryNotice",
  "SubscriptionSwitchNotice",
  "Table", "TableHeader", "TableBody", "TableRow", "TableHead", "TableCell",
  "Menu",
  "Popover",
  // ask-card.tsx — the one card an agent asks the person with, inside the conversation
  "AskCard",
  "AskCardWriteRow",
  // settings-group.tsx — a Settings page's card of rows, name left and control right
  "SettingsGroup",
  "SettingsRow",
  // app-choice-panel.tsx
  "AppChoicePanel",
  // row.tsx — one item in a list: lead · name · one line · trailing meta or action; a file in
  // columns (layout="file"); a row that opens (layout="disclosure" | "trace")
  "Row",
  // rail-row.tsx — the sidebar's one row: fixed geometry, one selected state
  "RailRow",
  "SectionRail",
  "RailList",
  "RailSectionLabel",
  "RAIL_ROW_SHELL",
  "RAIL_ROW_GEOMETRY",
  "RAIL_ROW_TEXT_GEOMETRY",
  "RAIL_ROW_WRAP_GEOMETRY",
  "RAIL_ROW_ACTIVE",
  "RAIL_ACTION_BAND",
  // long-text-collapse.tsx — progressive disclosure for long model output
  "LongTextCollapse",
  // accordion.tsx
  "Accordion",
  "AccordionItem",
  "AccordionTrigger",
  "AccordionContent",
  // app-design.tsx
  "PageShell",
  "AppSettingRow",
  "AppSettingsCard",
  "AppRowActions",
  "AppPromo",
  "TypeMeta",
  // number-badge.tsx
  "NumberBadge",
  // diff-count.tsx — lines added and removed
  "DiffCount",
  // app-design.tsx — the column header over a stack of file Rows
  "AppFileListHeader",
  // integration-card.tsx
  "IntegrationCard",
  // app-select.tsx
  "AppSelect",
  // badge.tsx
  "Badge",
  // button.tsx
  "Button",
  // dialog.tsx
  "Dialog",
  "ConfirmDialog",
  // copy-button.tsx
  "CopyButton",
  // person-avatar.tsx
  "PersonAvatar",
  // chat-link.tsx
  "ChatLink",
  "ChatMark",
  // card.tsx
  "Card",
  "CardHeader",
  "CardFooter",
  "CardTitle",
  "CardAction",
  "CardDescription",
  "CardContent",
  // checkbox.tsx
  "Checkbox",
  // input.tsx
  "Input",
  // form-error-summary.tsx — the summary above a long form after a failed submit
  "FormErrorSummary",
  // label.tsx
  "Label",
  // progress.tsx
  "Progress",
  "ProgressTrack",
  "ProgressIndicator",
  "ProgressLabel",
  "ProgressValue",
  // select.tsx
  "Select",
  "SelectContent",
  "SelectGroup",
  "SelectItem",
  "SelectLabel",
  "SelectScrollDownButton",
  "SelectScrollUpButton",
  "SelectSeparator",
  "SelectTrigger",
  "SelectValue",
  // selection-chip.tsx
  "SelectionChip",
  // separator.tsx
  "CodeBlock",
  "MiddleTruncate",
  "Spinner",
  "Separator",
  // state-panel.tsx
  "StatePanel",
  // shimmer.tsx
  "Shimmer",
  "SkeletonBar",
  "SkeletonRows",
  // sonner.tsx
  "Toaster",
  // switch.tsx
  "Switch",
  // tabs.tsx — Tabs, and Tabs.Route for section navigation
  "Tabs",
  "TabsList",
  "TabsTrigger",
  "TabsContent",
  // textarea.tsx
  "Textarea",
  "AppearancePicker", "ThemePicker", "AccentPicker",
  // tooltip.tsx
  "Tooltip",
  "TooltipTrigger",
  "TooltipContent",
  // hover-card.tsx
  "HoverCard",
  "HoverCardRow",
  // resizable.tsx
  "ResizablePanelGroup",
  "ResizablePanel",
  "ResizableHandle",
  // right-side-surface.tsx — resizable panel frames for the right-side preview surface;
  // PanelResizeHandle is always rendered inside the frames (COMPOSITE_INTERNAL_NAMES).
  "PanelResizeHandle",
  "RightSideSurfaceFrame",
  "RightSideFloatingSurfaceFrame",
  // app-skeleton.tsx
  "AppSkeleton",
  // collapsible-search.tsx
  "CollapsibleSearch",
  "SearchField",
  // filter-controls.tsx
  "FilterToolbar",
  "FilterSegmented",
  "FilterChipGroup",
  "FilterResetButton",
  // drop-zone.tsx
  "DropZone",
  // liquid-orb.tsx
  "LiquidOrb",
  // type.tsx
  "Type",
  // bubble.tsx
  "Bubble",
] as const satisfies readonly string[];

export type PrimitiveName = (typeof PRIMITIVE_NAMES)[number];
