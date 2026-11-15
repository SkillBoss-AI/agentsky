/**
 * ds.ts — the single public import surface for the design-system primitives.
 *
 * Consumers outside this package MUST import from here, never from the
 * individual component files. The barrel-bypass ratchet test enforces this.
 *
 * To add a new primitive:
 *   1. Create/update the source file in packages/uikit-components/src/.
 *   2. Add its exports to this barrel and to registry.ts / PRIMITIVE_NAMES.
 *   3. Add a specimen in scripts/design-system-gallery/web/gallery.tsx and rebuild docs/prds/design-system.html.
 */

// accent-picker.tsx
export { AccentPicker } from "./accent-picker";

// accordion.tsx
export { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "./accordion";

// app-design.tsx
export {
  PageShell,
  AppRowActions,
  TypeMeta,
  AppSettingRow,
  AppSettingsCard,
  settingRowClass,
  AppPromo,
  AppFileListHeader,
} from "./app-design";

// app-select.tsx
export { AppSelect, appSelectOptionClassName, appSelectSearchClassName, appSelectTriggerBaseClassName, appSelectTriggerClasses } from "./app-select";
export type { AppSelectOption } from "./app-select";

// app-skeleton.tsx
export { AppSkeleton } from "./app-skeleton";

// appearance-picker.tsx
export { AppearancePicker, ThemePicker } from "./appearance-picker";

// badge.tsx
export { Badge, badgeVariants } from "./badge";
export type { StatusVariant } from "./badge";

// bubble.tsx
export { Bubble } from "./bubble";

// button.tsx
export { Button, buttonSizeClasses, buttonVariantClasses, buttonVariants, iconButtonClassName } from "./button";

// card.tsx
export { Card, CardHeader, CardFooter, CardTitle, CardAction, CardDescription, CardContent, panelFrameClassName } from "./card";
export type { CardProps } from "./card";

// chat-link.tsx
export { ChatLink, ChatMark } from "./chat-link";
export type { ChatLinkProps, ChatLinkTranslate } from "./chat-link";

// checkbox.tsx
export { Checkbox } from "./checkbox";

// collapsible-search.tsx
export { CollapsibleSearch } from "./collapsible-search";
export { SearchField } from "./search-field";
export { controlHeightClassName, controlSurfaceClassName, disabledControlClassName } from "./control";
export type { ControlSize, ControlSurface } from "./control";

// dialog.tsx
export { ConfirmDialog, Dialog } from "./dialog";

// copy-button.tsx
export { CopyButton, copyText, useCopy } from "./copy-button";

// drop-zone.tsx
export { DropZone, commonUploadAccept, fileMatchesAccept } from "./drop-zone";
export type { DropZoneHandle, DropZoneProps } from "./drop-zone";

// filter-controls.tsx
export { FilterToolbar, FilterSegmented, FilterChipGroup, FilterResetButton, filterControlButtonClassName } from "./filter-controls";
export type { FilterOption } from "./filter-controls";

// form-error-summary.tsx
export { FormErrorSummary } from "./form-error-summary";
export type { FormErrorSummaryProps, FormErrorSummaryTranslate, FormFieldError } from "./form-error-summary";

// input.tsx
export { Input, inputClassName } from "./input";

// integration-card.tsx
export { IntegrationCard } from "./integration-card";

// label.tsx
export { Label } from "./label";

// liquid-orb.tsx
export { LiquidOrb, orbPalettes, paletteForAgent } from "./liquid-orb";
export type { OrbColors, OrbPalette } from "./liquid-orb";

// long-text-collapse.tsx
export { LongTextCollapse } from "./long-text-collapse";

// diff-count.tsx
export { DiffCount } from "./diff-count";

// number-badge.tsx
export { NumberBadge } from "./number-badge";

// person-avatar.tsx
export { PersonAvatar, personInitial } from "./person-avatar";

// progress.tsx
export { Progress, ProgressTrack, ProgressIndicator, ProgressLabel, ProgressValue } from "./progress";
export type { ProgressTone } from "./progress";

// rail-row.tsx
export {
  RailList,
  RailRow,
  RailSectionLabel,
  RAIL_ROW_GEOMETRY,
  RAIL_ROW_TEXT_GEOMETRY,
  RAIL_ROW_WRAP_GEOMETRY,
  RAIL_ROW_SHELL,
  RAIL_ROW_ACTIVE,
  RAIL_ACTION_BAND,
} from "./rail-row";
export type { RailRowDepth } from "./rail-row";

// row.tsx
export { Row } from "./row";
export type { RowProps, ListRowProps, FileRowProps, DisclosureRowProps } from "./row";

// section-rail.tsx
export { SectionRail, sectionRailCollapseContext } from "./section-rail";
export type { SectionRailItem, SectionRailGroup } from "./section-rail";

// resizable.tsx
export { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "./resizable";

// right-side-surface.tsx
export {
  computeKeyboardStep,
  computeDragWidth,
  escapeBelongsToNestedLayer,
  useMobileFullscreenSurface,
  useDragResizeWidth,
  PanelResizeHandle,
  RightSideSurfaceFrame,
  RightSideFloatingSurfaceFrame,
} from "./right-side-surface";

// code-block.tsx
export { CodeBlock } from "./code-block";

// middle-truncate.tsx
export { MiddleTruncate } from "./middle-truncate";

// state-panel.tsx
export { displayValue, StatePanel } from "./state-panel";
export type { StatePanelProps, StateKind } from "./state-panel";

// spinner.tsx
export { Spinner, spinnerSizes } from "./spinner";
export type { SpinnerSize } from "./spinner";

// select.tsx
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  selectTriggerBaseClassName,
  selectTriggerSizeClasses,
  selectVariantTriggerClasses,
  selectControlBaseClassName,
  selectOptionClassName,
  selectPopupClassName,
} from "./select";

// selection-chip.tsx
export { SelectionChip, type SelectionChipProps } from "./selection-chip";

// separator.tsx
export { Separator } from "./separator";

// shimmer.tsx
export { Shimmer, SkeletonBar, SkeletonRows } from "./shimmer";

// sonner.tsx
export { Toaster } from "./sonner";

// switch.tsx
export { Switch } from "./switch";

// tabs.tsx
export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariantClasses, tabsListVariants, tabsTriggerClassName } from "./tabs";
export type { TabsRouteOption, TabsRouteNavigationOption } from "./tabs";

// textarea.tsx
export { Textarea } from "./textarea";

// tooltip.tsx
export { Tooltip, TooltipTrigger, TooltipContent } from "./tooltip";

// hover-card.tsx
export { HoverCard, HoverCardRow } from "./hover-card";

// type.tsx
export { Type } from "./type";
export type { TypeVariant } from "./type";

// ask-card.tsx
export { AskCard, AskCardWriteRow } from "./ask-card";
export { SettingsGroup, SettingsRow } from "./settings-group";
export type { AskCardProps, AskCardForm, AskCardOptionsForm, AskCardFillForm, AskCardFileForm, AskCardConfirmForm, AskCardNoForm, AskCardOption, AskCardAction, AskCardSummaryRow } from "./ask-card";

// app-choice-panel.tsx
export { AppChoicePanel } from "./app-choice-panel";
export type { AppChoiceOption } from "./app-choice-panel";

export { Menu } from "./menu";
export type { MenuAction } from "./menu";
export { Popover } from "./popover";

export { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "./table";

// composer-notice.tsx
export { ComposerNotice } from "./composer-notice";
export type { ComposerNoticeAction, ComposerNoticeData, ComposerNoticeProps } from "./composer-notice";

// execution-blocked-notice.tsx
export { ExecutionBlockedNotice, SubscriptionRecoveryNotice, SubscriptionSwitchNotice, executionBlockedNotice, resumeTime } from "./execution-blocked-notice";
export type { ExecutionBlockedNoticeProps, NoticeTranslate, SubscriptionRecoverySnapshot } from "./execution-blocked-notice";
