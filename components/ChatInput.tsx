"use client";

import type { MessageKey } from "@/lib/i18n/types";
import React, {
  memo,
  useRef,
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  forwardRef,
  KeyboardEvent,
} from "react";
import type { BuiltinSlashCommandResult, CompactResultInfo, QueuedMessages, SlashCommandInfo } from "@/hooks/useAgentSession";
import type { SkillsResponse } from "@/lib/api-types";
import type { SessionInfo, UserMessage } from "@/lib/types";
import {
  clearDraft,
  getDraft,
  holdStoredDraft,
  mergeRestoredSubmissionDraft,
  mergeRestoredSubmissionText,
  rekeyDraft as rekeyStoredDraft,
  setDraft,
  type ChatDraftImage,
} from "@/lib/draft-store";
import { MAX_ATTACHED_IMAGE_BYTES, MAX_ATTACHED_IMAGES } from "@/lib/image-attachments";
import {
  AT_RESULT_LIMIT,
  buildEntriesFromFiles,
  buildAtInsertText,
  nextAtQuery,
  filterFileEntries,
  narrowPathListing,
  type AtQueryMatch,
  type FileIndexEntry,
  type PathListingResponse,
} from "@/lib/file-fuzzy";
import { isOutsideCwdPathQuery, lastPathSeparator } from "@/lib/at-path";
import { copyText } from "@/lib/clipboard";
import { useDebouncedQuery } from "@/hooks/useDebouncedQuery";
import { extractHashQuery, filterSessionEntries, HASH_RESULT_LIMIT, type HashQueryMatch } from "@/lib/session-fuzzy";
import { canAddSessionReference, referenceTitle, withSessionReferences, type SessionReferenceTarget } from "@/lib/session-reference-target";
import { formatShortRelativeTime } from "@/lib/i18n/format";
import { getMarkdownListContinuation, getMarkdownListIndentEdit } from "@/lib/markdown-list-continuation";
import { quoteSeparator } from "@/lib/quoted-selection";
import { formatCompactCount } from "@/lib/session-stats-format";
import { FolderIcon, getFileIcon } from "./FileIcons";
import { ImagePreview } from "./ImagePreview";
import { DismissButton } from "./DismissButton";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useScreenWakeLock } from "@/hooks/useScreenWakeLock";
import { insertSpeechTranscript } from "@/lib/speech-draft";
import { useEnterSendMode } from "@/hooks/useEnterSendMode";
import { useI18n } from "@/hooks/useI18n";
import { useChatAppearance } from "@/hooks/useChatAppearance";
import { useFontPreferences } from "@/hooks/useFontPreferences";
import type { ToolPreset } from "@/lib/tool-presets";
import {
  startPcmRecorder,
  type PcmRecorder,
} from "@/lib/speech-recorder";
import { SelectorRow } from "./SelectorRow";
import { ModelSelector, type ModelSelectorOption } from "./ModelSelector";
import { showCompletionMenu, subscribeUpwardMenuMaxHeight } from "@/lib/composer-menus";
import { composerKeyAction } from "@/lib/composer-keys";
import { pasteIntoComposer } from "@/lib/composer-paste";
import { builtinCommandFocusEffect, queueDraft, runLockedBuiltinCommand, sendDraft } from "@/lib/composer-send";
import { useTokenMenu } from "@/hooks/useTokenMenu";
import {
  argumentCompletionSnapshotKey,
  argumentCompletionSnapshotIsCurrent,
  argumentCompletionIsSuppressed,
  ownsArgumentCompletionRequest,
  argumentCompletionOwnsEscape,
  getArgumentCompletionTarget,
  replaceArgumentCompletion,
} from "@/lib/composer-argument-completion";
import { replaceTextareaRange, autoGrowTextarea, scrollTextareaCaretIntoView, COMPOSER_MAX_HEIGHT } from "@/lib/composer-textarea";
import {
  SlashCommandPaletteItem,
  BUILTIN_SLASH_COMMANDS,
  SLASH_SOURCE_GROUP_LABEL_KEYS,
  getSlashDescription,
  filterSlashCommands,
  isDormantSkillCommand,
  buildSlashCommandLayout,
} from "@/lib/composer-slash-commands";
import {
  attachPickedFiles,
  readImageFile,
  imageToDraftImage,
  draftImagesToAttachedImages,
  canRestoreUserMessage,
  getUserMessageText,
  getUserMessageDraftImages,
  revokeImagePreview,
} from "@/lib/composer-images";
import type { AttachedImage } from "@/lib/composer-images";
export type { AttachedImage };
export { filterModelOptions } from "./ModelSelector";

interface Props {
  onSend: (message: string, images?: AttachedImage[]) => void;
  onAbort: () => void;
  onSteer?: (message: string, images?: AttachedImage[]) => void;
  /** Sends the draft to a new side chat instead of the running agent. */
  onSideChat?: (message: string) => void;
  onFollowUp?: (message: string, images?: AttachedImage[]) => void;
  onPromptWithStreamingBehavior?: (message: string, behavior: "steer" | "followUp", images?: AttachedImage[]) => void;
  isStreaming: boolean;
  /** Text-only composer without the session controls or outer spacing. */
  compact?: boolean;
  carMode?: boolean;
  speaking?: boolean;
  onStopSpeaking?: () => void;
  model?: { provider: string; modelId: string } | null;
  isAutoModelSelection?: boolean;
  modelNames?: Record<string, string>;
  modelList?: { id: string; name: string; provider: string; providerName?: string; input?: string[] }[];
  modelError?: string | null;
  /** The session's folder, when it no longer exists (moved or renamed): said instead of a model error (#1422). */
  missingCwd?: string | null;
  /** Fork the session into another folder: offered while `missingCwd` is shown and the session can be forked. */
  onForkMissingCwd?: () => void;
  /** Diagnostics from resolving `enabledModels`, e.g. a pattern that matched nothing. */
  modelScopeWarnings?: string[];
  /** Every available model, once loaded for the selector's "all" scope. */
  allModelList?: { id: string; name: string; provider: string; providerName?: string }[] | null;
  /** Set only while `enabledModels` narrows the list: loads `allModelList`. */
  onLoadAllModels?: () => void;
  onModelChange?: (provider: string, modelId: string) => void;
  modelSwitching?: boolean;
  onRefreshModels?: () => Promise<void>;
  modelsRefreshing?: boolean;
  copilotCatalog?: { checkedAt?: number; warning?: string };
  /** The model new sessions start with, starred in the model selector. */
  defaultModel?: { provider: string; modelId: string } | null;
  /** Saves a model as the default for new sessions and selects it here. */
  onSetDefaultModel?: (provider: string, modelId: string) => void;
  onCompact?: () => void;
  onAbortCompaction?: () => void;
  isCompacting?: boolean;
  compactError?: string | null;
  onDismissCompactError?: () => void;
  sessionError?: string | null;
  onRetrySessionError?: () => void;
  onDismissSessionError?: () => void;
  compactResult?: CompactResultInfo | null;
  toolPreset?: ToolPreset;
  onToolPresetChange?: (preset: ToolPreset) => void;
  thinkingLevel?: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  /** New session has not committed a thinking level; the button still shows the resolved default. */
  isAutoThinkingSelection?: boolean;
  onThinkingLevelChange?: (level: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max") => void;
  availableThinkingLevels?: string[] | null;
  thinkingLevelMap?: Record<string, string | null> | null;
  /** `defaultThinkingLevel` saved in settings, starred in the reasoning menu. */
  savedDefaultThinkingLevel?: string | null;
  /** Saves a reasoning level as the default for new sessions and selects it here. */
  onSetDefaultThinkingLevel?: (level: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max") => void;
  retryInfo?: { attempt: number; maxAttempts: number; errorMessage?: string } | null;
  queuedMessages?: QueuedMessages | null;
  inputHistory?: string[];
  onRecallQueue?: () => void;
  slashCommands?: SlashCommandInfo[];
  slashCommandsLoading?: boolean;
  /**
   * An extension's dialog or panel is open over the chat. Its layer sits under the composer's
   * menus, so the history, `/` and `@` menus hide meanwhile and come back once it closes: typing
   * `/` in a fresh composer is what shows a dialog session_start asks (#1678).
   */
  extensionUiOpen?: boolean;
  /**
   * An extension's dialog, panel or claimed web card waits on the person. Esc does not stop the
   * run meanwhile: as in pi's TUI, where the extension's UI holds the keys, Esc is that UI's. A
   * waiting card sits in the transcript, so unlike `extensionUiOpen` it leaves the menus alone.
   */
  extensionUiWaiting?: boolean;
  /**
   * An extension asked something the person has not answered: a dialog, or what a run waits for.
   * No message is steered or queued beside it. A panel a command opened (`/context`) asks nothing.
   */
  awaitsAnswer?: boolean;
  onLoadSlashCommands?: () => Promise<SlashCommandInfo[]> | SlashCommandInfo[];
  onGetArgumentCompletions?: (name: string, prefix: string, signal: AbortSignal) => Promise<Array<{ value: string; label: string; description?: string }> | null>;
  onBuiltinCommand?: (message: string) => Promise<BuiltinSlashCommandResult>;
  soundEnabled?: boolean;
  onSoundToggle?: () => void;
  onAudioUnlock?: () => void;
  draftKey?: string;
  /** Session working directory — enables the @ file autocomplete menu */
  cwd?: string | null;
  /** Files picked with the attach button, handled like files dropped onto the chat. Without it the button takes images only. */
  onAttachFiles?: (files: File[]) => void;
}

export interface ChatInputHandle {
  insertText: (text: string) => void;
  /** Add a quoted session's chip: the sidebar's "Insert into chat", a dragged row, or the picker. */
  addSessionReference: (reference: SessionReferenceTarget) => void;
  /** An extension's `setEditorText()`: the draft becomes `text`, as pi's editor `setText()` does (undoable). */
  setText: (text: string) => void;
  /** An extension's `pasteToEditor()`: `text` at the caret as typed, like a paste. */
  pasteText: (text: string) => void;
  /** Insert at the caret as a paragraph of its own: a blockquote must start a line. */
  insertQuote: (text: string) => void;
  insertIfEmpty: (text: string) => void;
  replaceMessage: (message: UserMessage) => void;
  prependText: (text: string) => void;
  addAttachments: (files: File[]) => void;
  rekeyDraft: (previousKey: string, nextKey: string) => void;
  restoreSubmission: (text: string, images?: ChatDraftImage[], targetDraftKey?: string) => void;
  startSpeechRecording: () => void;
  pauseSpeechRecording: () => Promise<void>;
  focus: () => void;
}

// "configured" sends no override, so the session follows settings.json defaultTools.
const TOOL_PRESETS = ["configured", "chat-only", "read-only", "default", "full"] as const;
type ToolPresetLabel = typeof TOOL_PRESETS[number];
const TOOL_PRESET_MAP: Record<ToolPresetLabel, ToolPreset> = {
  configured: "configured",
  "chat-only": "none",
  "read-only": "read-only",
  default: "default",
  full: "full",
};
export function appendTemporaryAttachmentPaths(text: string, paths: string[]): string {
  if (paths.length === 0) return text;
  const references = paths.map((filePath) => `Attached file: ${JSON.stringify(filePath)}`).join("\n");
  if (!text) return references;
  return `${text}${/\s$/.test(text) ? "" : "\n"}${references}`;
}
const THINKING_LEVELS = ["auto", "off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const THINKING_LEVEL_DESC_KEYS: Record<typeof THINKING_LEVELS[number], MessageKey> = {
  auto: "chat.thinkingUseDefault", off: "chat.thinkingOff", minimal: "chat.thinkingMinimal", low: "chat.thinkingLow",
  medium: "chat.thinkingMedium", high: "chat.thinkingHigh", xhigh: "chat.thinkingXhigh", max: "chat.thinkingMax",
};

function formatSpeechElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}
export const RUN_END_CLICK_GUARD_MS = 600;

/**
 * When a run ends, Compact (and the tools button) take the place Stop held in
 * the controls row, so the second click of a double click on Stop, or a click
 * aimed at Stop just as the run ends, lands on them. Such a pointer click is
 * ignored; a keyboard one (Enter/Space, `detail` 0) never is.
 */
export function isRunEndStrayClick(detail: number, msSinceRunEnd: number): boolean {
  return detail > 0 && msSinceRunEnd < RUN_END_CLICK_GUARD_MS;
}

/**
 * Whether the composer box stacks its draft above its buttons instead of sitting
 * them side by side. A phone has no room for the steer and follow-up buttons next
 * to the draft: in one row the two of them take more than half the width and the
 * placeholder is cut to "立即引导 / 排队后...". So while a run streams they move to
 * their own right-aligned row below the draft. Quote mode (`compact`) stacks for
 * its own reason: it is a short excerpt, not a full composer.
 */
export function stacksComposerLayout(compact: boolean, isMobile: boolean, isStreaming: boolean): boolean {
  return compact || (isMobile && isStreaming);
}

function QueuedMessageRow({ kind, text }: { kind: "steer" | "follow-up"; text: string }) {
  return (
    <div
      title={text}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "3px 10px",
        fontSize: 12,
        color: "var(--text-muted)",
        minWidth: 0,
      }}
    >
      <span
        style={{
          flexShrink: 0,
          fontSize: 10,
          fontFamily: "var(--font-mono)",
          padding: "1px 7px",
          borderRadius: 999,
          border: `1px solid ${kind === "steer" ? "color-mix(in srgb, var(--accent) 45%, transparent)" : "var(--border)"}`,
          color: kind === "steer" ? "var(--accent)" : "var(--text-dim)",
        }}
      >
        {kind}
      </span>
      <span dir="auto" style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{text}</span>
    </div>
  );
}

function ModelNoticeBanner({ tone, title, body, onClose, children }: { tone: "error" | "warning"; title: string; body: string; onClose?: () => void; children?: React.ReactNode }) {
  const { t } = useI18n();
  const color = tone === "error" ? "239,68,68" : "234,179,8";
  const textColor = tone === "error" ? "var(--danger)" : "var(--warning)";
  return (
    <div
      role="alert"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 8,
        maxHeight: 120,
        marginBottom: 8,
        padding: "7px 10px",
        overflowY: "auto",
        border: `1px solid rgba(${color},0.3)`,
        borderRadius: 6,
        background: `rgba(${color},0.07)`,
        color: textColor,
        fontSize: 11,
        lineHeight: 1.45,
      }}
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ flexShrink: 0, marginTop: 1 }}
        aria-hidden="true"
      >
        <path d="M10.3 2.9 1.8 17a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 2.9a2 2 0 0 0-3.4 0Z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: 600 }}>{title}</div>
        <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{body}</div>
        {children}
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={t("sidebar.dismiss")}
          style={{
            flexShrink: 0,
            background: "none",
            border: "none",
            padding: "0 2px",
            cursor: "pointer",
            color: "inherit",
            opacity: 0.7,
            fontSize: 13,
            lineHeight: 1,
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}

/**
 * The session's folder no longer exists: nothing was sent, and no model was asked (#1422).
 * `onFork` offers pi's Fork (pi 1.5.2): the session copied into a folder that exists.
 */
export function MissingCwdBanner({ cwd, onFork }: { cwd?: string | null; onFork?: () => void }) {
  const { t } = useI18n();
  if (!cwd) return null;
  return (
    <ModelNoticeBanner tone="error" title={t("chat.cwdMissingTitle")} body={t("chat.cwdMissingBody", { cwd })}>
      {onFork && (
        <button
          type="button"
          onClick={onFork}
          style={{
            display: "block",
            marginTop: 6,
            padding: "2px 8px",
            border: "1px solid currentColor",
            borderRadius: 5,
            background: "transparent",
            color: "inherit",
            cursor: "pointer",
            font: "inherit",
          }}
        >
          {t("chat.cwdMissingFork")}
        </button>
      )}
    </ModelNoticeBanner>
  );
}

export function ModelErrorBanner({ error }: { error?: string | null }) {
  const { t } = useI18n();
  if (!error) return null;
  return <ModelNoticeBanner tone="error" title={t("chat.modelError")} body={error} />;
}

/** True when the selected model is known to accept image input (#584). Unknown modality info never blocks the user. */
export function modelSupportsImageInput(
  model: { provider: string; modelId: string } | null | undefined,
  modelList: { id: string; name: string; provider: string; providerName?: string; input?: string[] }[] | undefined
): boolean {
  if (!model) return true;
  const entry = modelList?.find((m) => m.provider === model.provider && m.id === model.modelId);
  if (!entry || !entry.input) return true;
  return entry.input.includes("image");
}

/** Surfaces `enabledModels` patterns that matched nothing, so a typo is visible (#307). */
export function ModelScopeWarningBanner({ warnings }: { warnings?: string[] }) {
  const { t } = useI18n();
  if (!warnings || warnings.length === 0) return null;
  return (
    <ModelNoticeBanner
      tone="warning"
      title={warnings.length > 1 ? t("chat.modelScopeWarnings") : t("chat.modelScopeWarning")}
      body={warnings.join("\n")}
    />
  );
}

// Keep the slash and argument-completion palettes visually consistent.
function paletteShellStyle(maxHeight: string): React.CSSProperties {
  return {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "calc(100% + 8px)",
    zIndex: 120,
    background: "var(--bg)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
    overflow: "hidden",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    maxHeight,
  };
}

function paletteHeaderStyle(): React.CSSProperties {
  return {
    padding: "8px 10px",
    borderBottom: "1px solid var(--border)",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 11,
    color: "var(--text-dim)",
    flexShrink: 0,
  };
}

function paletteCardStyle(active: boolean): React.CSSProperties {
  return {
    width: "100%",
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 4,
    justifyContent: "center",
    padding: "8px 10px",
    border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
    borderRadius: 7,
    background: active ? "var(--bg-selected)" : "var(--bg-panel)",
    color: "var(--text)",
    cursor: "pointer",
    textAlign: "left",
    boxShadow: active ? "0 0 0 1px color-mix(in srgb, var(--accent) 28%, transparent)" : "none",
  };
}

// Memoized: its props hold still while a reply streams or a tool runs, and the
// chat around it re-renders through both.
export const ChatInput = memo(forwardRef<ChatInputHandle, Props>(function ChatInput({
  onSend, onAbort, onSteer, onSideChat, onFollowUp, isStreaming, model, isAutoModelSelection, modelNames, modelList, modelError, missingCwd, onForkMissingCwd, modelScopeWarnings, allModelList, onLoadAllModels, onModelChange, modelSwitching,
  defaultModel, onSetDefaultModel,
  onCompact, onAbortCompaction, isCompacting, compactError, onDismissCompactError, sessionError, onRetrySessionError, onDismissSessionError, compactResult, toolPreset, onToolPresetChange,
  thinkingLevel, isAutoThinkingSelection = false, onThinkingLevelChange, availableThinkingLevels, thinkingLevelMap,
  savedDefaultThinkingLevel, onSetDefaultThinkingLevel,
  retryInfo, queuedMessages, inputHistory = [], onRecallQueue,
  slashCommands, slashCommandsLoading, onLoadSlashCommands, onGetArgumentCompletions,
  extensionUiOpen = false, extensionUiWaiting = false, awaitsAnswer = false,
  onBuiltinCommand,
  soundEnabled, onSoundToggle, onAudioUnlock,
  onPromptWithStreamingBehavior,
  onRefreshModels, modelsRefreshing, copilotCatalog,
  draftKey,
  cwd,
  onAttachFiles,
  compact = false,
  carMode = false, speaking = false, onStopSpeaking,
}: Props, ref) {
  const { t, locale } = useI18n();
  const { fontSize } = useChatAppearance();
  const { ui: uiFontFamily, uiWeight } = useFontPreferences();
  const isMobile = useIsMobile();
  // The controls row under the composer: a finger's 44px on a phone.
  const controlSize = isMobile ? 44 : 32;
  const enterSendMode = useEnterSendMode();
  const [value, setValue] = useState(() => (draftKey ? getDraft(draftKey)?.value ?? "" : ""));
  const [speechStatus, setSpeechStatus] = useState<"idle" | "starting" | "recording" | "transcribing">("idle");
  useScreenWakeLock(speechStatus !== "idle");
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [attachmentUploadCount, setAttachmentUploadCount] = useState(0);
  const [speechCommitted, setSpeechCommitted] = useState("");
  const [speechPreview, setSpeechPreview] = useState("");
  const [speechLevel, setSpeechLevel] = useState(0);
  const [speechElapsedSeconds, setSpeechElapsedSeconds] = useState(0);
  const [speechPreviewClipped, setSpeechPreviewClipped] = useState(false);
  const [toolDropdownOpen, setToolDropdownOpen] = useState(false);
  const [thinkingDropdownOpen, setThinkingDropdownOpen] = useState(false);
  const [controlsMenuOpen, setControlsMenuOpen] = useState(false);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const copiedDraftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copiedDraftTimerRef.current) clearTimeout(copiedDraftTimerRef.current);
  }, []);
  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>(() => (
    draftKey ? draftImagesToAttachedImages(getDraft(draftKey)?.images) : []
  ));
  // Quoted sessions show as chips beside the images; their `[title](#session:id)`
  // tokens are written into the message only when it is sent (#1716).
  const [attachedReferences, setAttachedReferences] = useState<SessionReferenceTarget[]>(() => (
    draftKey ? getDraft(draftKey)?.references ?? [] : []
  ));
  const trimmedValue = value.trimStart();
  const bashMode = attachedImages.length === 0 && attachedReferences.length === 0 && trimmedValue.startsWith("!");
  const bashExcluded = bashMode && trimmedValue.startsWith("!!");
  const [argumentCompletions, setArgumentCompletions] = useState<Array<{ value: string; label: string; description?: string }>>([]);
  const argumentCompletionsRef = useRef(argumentCompletions);
  argumentCompletionsRef.current = argumentCompletions;
  const [argumentCompletionIndex, setArgumentCompletionIndex] = useState(0);
  const [argumentCompletionMaxHeight, setArgumentCompletionMaxHeight] = useState<number | null>(null);
  const [argumentCaretRevision, setArgumentCaretRevision] = useState(0);
  const [slashMenuMaxHeight, setSlashMenuMaxHeight] = useState<number | null>(null);
  const [atQuery, setAtQuery] = useState<AtQueryMatch | null>(null);
  /** The file the @ menu just inserted, until the next edit: a backspace into it reopens the menu, as in the TUI. */
  const pickedFileRef = useRef<AtQueryMatch["folder"]>(undefined);
  const [atMenuMaxHeight, setAtMenuMaxHeight] = useState<number | null>(null);
  // # session autocomplete: like @ for files, but the completion inserts a
  // reference token whose transcript the server quotes at send time
  // (lib/session-reference.ts).
  const [hashQuery, setHashQuery] = useState<HashQueryMatch | null>(null);
  const [hashMenuMaxHeight, setHashMenuMaxHeight] = useState<number | null>(null);
  const [hashSessions, setHashSessions] = useState<SessionInfo[] | null>(null);
  const [hashLoading, setHashLoading] = useState(false);
  const [imageWarningDismissed, setImageWarningDismissed] = useState(false);
  const [historyMenuOpen, setHistoryMenuOpen] = useState(false);
  const [historyActiveIndex, setHistoryActiveIndex] = useState(0);
  const [builtinCommandPending, setBuiltinCommandPending] = useState(false);
  const builtinCommandPendingRef = useRef(false);
  const builtinCommandFocusRef = useRef<HTMLTextAreaElement | null>(null);
  const [fileIndex, setFileIndex] = useState<{ cwd: string; entries: FileIndexEntry[]; truncated: boolean } | null>(null);
  const [fileIndexLoading, setFileIndexLoading] = useState(false);
  const [skillDormancyState, setSkillDormancyState] = useState<{
    cwd: string;
    values: Record<string, boolean>;
  } | null>(null);
  const skillDormancy = cwd && skillDormancyState?.cwd === cwd
    ? skillDormancyState.values
    : {};

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const toolDropdownRef = useRef<HTMLDivElement>(null);
  const thinkingDropdownRef = useRef<HTMLDivElement>(null);
  const controlsMenuRef = useRef<HTMLDivElement>(null);
  const historyMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);
  const pendingPasteRef = useRef<object | null>(null);
  const slashCommandsRequestedRef = useRef(false);
  const argumentCompletionRequestRef = useRef(0);
  const argumentCompletionAbortRef = useRef<AbortController | null>(null);
  const argumentCompletionSnapshotRef = useRef<string | null>(null);
  const argumentCompletionRequestSnapshotRef = useRef<string | null>(null);
  const argumentCompletionSuppressedRef = useRef<string | null>(null);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const argumentCompletionItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const argumentCompletionMenuRef = useRef<HTMLDivElement>(null);
  const atMenuRef = useRef<HTMLDivElement>(null);
  const atItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hashMenuRef = useRef<HTMLDivElement>(null);
  const hashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hashFetchingRef = useRef(false);
  const historyItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const fileIndexMetaRef = useRef<{ cwd: string; fetchedAt: number } | null>(null);
  const fileIndexFetchingRef = useRef<string | null>(null);
  const draftKeyRef = useRef(draftKey);
  const valueRef = useRef(value);
  const attachedImagesRef = useRef(attachedImages);
  const attachedReferencesRef = useRef(attachedReferences);
  const pendingImageCountRef = useRef(0);
  const speechRecorderRef = useRef<PcmRecorder | null>(null);
  const speechSessionIdRef = useRef<string | null>(null);
  const speechEventsRef = useRef<EventSource | null>(null);
  const speechUploadRef = useRef<Promise<void>>(Promise.resolve());
  const speechFlushTimerRef = useRef<number | null>(null);
  const speechElapsedTimerRef = useRef<number | null>(null);
  const speechGenerationRef = useRef(0);
  const speechPressStartedAtRef = useRef(0);
  const speechWasActiveOnPressRef = useRef(false);
  const speechStopRequestedRef = useRef(false);
  const speechSendRequestedRef = useRef(false);
  const startSpeechRecordingRef = useRef<() => Promise<void>>(async () => {});
  const pauseSpeechRecordingRef = useRef<() => Promise<void>>(async () => {});
  const speechIdleWaitersRef = useRef<Array<() => void>>([]);
  const resolveSpeechIdle = useCallback(() => {
    for (const resolve of speechIdleWaitersRef.current.splice(0)) resolve();
  }, []);
  const speechRangeRef = useRef<{ start: number; end: number } | null>(null);
  const speechPreviewRef = useRef<HTMLSpanElement>(null);
  const carTranscriptRef = useRef<HTMLParagraphElement>(null);
  valueRef.current = value;
  attachedImagesRef.current = attachedImages;
  attachedReferencesRef.current = attachedReferences;
  const argumentCompletionVisible = !extensionUiOpen && !isComposingRef.current && argumentCompletions.length > 0
    && argumentCompletionSnapshotIsCurrent(argumentCompletionSnapshotRef.current, argumentCompletionSnapshotKey(
      textareaRef.current?.value ?? value,
      textareaRef.current?.selectionStart ?? 0,
      textareaRef.current?.selectionEnd ?? 0,
      draftKey,
    ));

  // A referenced session joins the composer as a chip: its text never enters the
  // textarea, so the draft stays the user's own words and the token is built
  // when the message is sent (lib/session-reference-target.ts).
  const addSessionReference = useCallback((reference: SessionReferenceTarget) => {
    const current = attachedReferencesRef.current;
    const next = canAddSessionReference(current, reference.id) ? [...current, reference] : current;
    if (next !== current) {
      attachedReferencesRef.current = next;
      setAttachedReferences(next);
    }
    setHashQuery(null);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      autoGrowTextarea(ta);
    });
  }, []);

  useImperativeHandle(ref, () => ({
    addSessionReference,
    setText(text: string) {
      const ta = textareaRef.current;
      if (!ta) {
        valueRef.current = text;
        setValue(text);
        return;
      }
      // Selected whole, the draft goes in one undoable insert; a collapsed caret
      // would delete it character by character.
      ta.setSelectionRange(0, ta.value.length);
      replaceTextareaRange(ta, 0, ta.value.length, text);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => autoGrowTextarea(ta));
    },
    pasteText(text: string) {
      // An empty paste inserts nothing, as in the TUI; over a selection it would delete it.
      if (!text) return;
      const ta = textareaRef.current;
      if (!ta) {
        setValue((v) => v + text);
        return;
      }
      replaceTextareaRange(ta, ta.selectionStart ?? ta.value.length, ta.selectionEnd ?? ta.value.length, text);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => autoGrowTextarea(ta));
    },
    insertIfEmpty(text: string) {
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      if (current.trim()) return;
      valueRef.current = text;
      setValue(text);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        autoGrowTextarea(ta);
        scrollTextareaCaretIntoView(ta);
      });
    },
    replaceMessage(message: UserMessage) {
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      if (!canRestoreUserMessage(current, attachedImagesRef.current.length, pendingImageCountRef.current)) return;

      const restoredText = getUserMessageText(message);
      const restoredImages = draftImagesToAttachedImages(getUserMessageDraftImages(message));
      valueRef.current = restoredText;
      attachedImagesRef.current = restoredImages;
      setValue(restoredText);
      setAtQuery(null);
      setHashQuery(null);
      setHistoryMenuOpen(false);
      setAttachedImages((prev) => {
        prev.forEach(revokeImagePreview);
        return restoredImages;
      });
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        autoGrowTextarea(ta);
        scrollTextareaCaretIntoView(ta);
      });
    },
    prependText(text: string) {
      if (!text.trim()) return;
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      // Mirrors the TUI's queue restore: queued text first, then whatever
      // the user already typed, separated by a blank line.
      const combined = [text, current].filter((t) => t.trim()).join("\n\n");
      valueRef.current = combined;
      setValue(combined);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(combined.length, combined.length);
        autoGrowTextarea(ta);
        scrollTextareaCaretIntoView(ta);
      });
    },
    rekeyDraft(previousKey: string, nextKey: string) {
      if (previousKey === nextKey) return;
      if (draftKeyRef.current !== previousKey) {
        rekeyStoredDraft(previousKey, nextKey);
        return;
      }

      const currentDraft = {
        value: valueRef.current,
        images: attachedImagesRef.current.map(imageToDraftImage),
      };
      const moved = rekeyStoredDraft(previousKey, nextKey, currentDraft) ?? { value: "", images: [] };
      const unchanged = moved.value === currentDraft.value
        && moved.images.length === currentDraft.images.length
        && moved.images.every((image, index) => (
          image.data === currentDraft.images[index]?.data
          && image.mimeType === currentDraft.images[index]?.mimeType
        ));
      draftKeyRef.current = nextKey;
      if (unchanged) return;

      const movedImages = draftImagesToAttachedImages(moved.images);
      valueRef.current = moved.value;
      attachedImagesRef.current = movedImages;
      setValue(moved.value);
      setAttachedImages((current) => {
        current.forEach(revokeImagePreview);
        return movedImages;
      });
      setAtQuery(null);
      setHashQuery(null);
      setHistoryMenuOpen(false);
    },
    restoreSubmission(text: string, images?: ChatDraftImage[], targetDraftKey?: string) {
      if (!text.trim() && !images?.length) return;

      // clearInput is queued before the submission handler runs. Compose with
      // that queued state so a fast rejection cannot observe stale DOM text and
      // then get overwritten by the clear.
      const currentDraftKey = draftKeyRef.current;
      const destinationDraftKey = targetDraftKey ?? currentDraftKey;
      const targetsCurrentComposer = destinationDraftKey === currentDraftKey;
      const storedDraft = !targetsCurrentComposer && destinationDraftKey
        ? getDraft(destinationDraftKey)
        : null;
      const restoredDraft = mergeRestoredSubmissionDraft(
        text,
        images,
        targetsCurrentComposer ? valueRef.current : (storedDraft?.value ?? ""),
        targetsCurrentComposer
          ? attachedImagesRef.current.map(imageToDraftImage)
          : (storedDraft?.images ?? []),
      );
      // The first optimistic message switches ChatWindow out of its empty-state
      // layout and remounts this component. Persist synchronously so recovery is
      // not lost if this instance is the one being unmounted.
      if (destinationDraftKey) setDraft(destinationDraftKey, restoredDraft);
      if (!targetsCurrentComposer) return;
      const restoredImages = images?.length
        ? [
            ...draftImagesToAttachedImages(images).slice(
              0,
              Math.max(0, MAX_ATTACHED_IMAGES - attachedImagesRef.current.length),
            ),
            ...attachedImagesRef.current,
          ].slice(0, MAX_ATTACHED_IMAGES)
        : attachedImagesRef.current;
      // Session promotion can rekey this composer before React flushes the
      // functional updates below, so update the imperative snapshot first.
      valueRef.current = restoredDraft.value;
      attachedImagesRef.current = restoredImages;
      setValue((current) => {
        const restored = mergeRestoredSubmissionText(text, current);
        valueRef.current = restored;
        return restored;
      });
      setAtQuery(null);
      setHashQuery(null);
      setHistoryMenuOpen(false);
      if (images?.length) {
        setAttachedImages((current) => {
          const available = Math.max(0, MAX_ATTACHED_IMAGES - current.length);
          const restored = draftImagesToAttachedImages(images)
            .slice(0, available);
          const next = restored.length > 0 ? [...restored, ...current] : current;
          attachedImagesRef.current = next;
          return next;
        });
      }
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
        autoGrowTextarea(ta);
        scrollTextareaCaretIntoView(ta);
      });
    },
    // The caret goes after a draft that came back, so typing continues it.
    focus() {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    },
    insertText(text: string) {
      const ta = textareaRef.current;
      if (!ta) {
        setValue((v) => v + (v ? " " : "") + text);
        return;
      }
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const before = ta.value.slice(0, start);
      const sep = before.length > 0 && !before.endsWith(" ") ? " " : "";
      replaceTextareaRange(ta, start, end, sep + text);
      setAtQuery(null);
      setHashQuery(null);
    },
    addAttachments(files: File[]) {
      void processAttachmentFiles(files);
    },
    startSpeechRecording() {
      void startSpeechRecordingRef.current();
    },
    pauseSpeechRecording() {
      return pauseSpeechRecordingRef.current();
    },
    insertQuote(text: string) {
      const ta = textareaRef.current;
      if (!ta) {
        setValue((v) => v + quoteSeparator(v) + text);
        return;
      }
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      replaceTextareaRange(ta, start, end, quoteSeparator(ta.value.slice(0, start)) + text);
      setAtQuery(null);
      setHashQuery(null);
    },
  }));

  const processImageFiles = useCallback(async (files: File[]) => {
    if (compact) return;
    const remaining = Math.max(
      0,
      MAX_ATTACHED_IMAGES - attachedImagesRef.current.length - pendingImageCountRef.current,
    );
    const imageFiles = files
      .filter((f) => f.type.startsWith("image/") && f.size <= MAX_ATTACHED_IMAGE_BYTES)
      .slice(0, remaining);
    if (!imageFiles.length) return;
    pendingImageCountRef.current += imageFiles.length;
    try {
      const newImages = await Promise.all(
        imageFiles.map(async (file) => ({
          ...await readImageFile(file, file.type),
          previewUrl: URL.createObjectURL(file),
        }))
      );
      setAttachedImages((prev) => {
        const accepted = newImages.slice(0, Math.max(0, MAX_ATTACHED_IMAGES - prev.length));
        newImages.slice(accepted.length).forEach(revokeImagePreview);
        const next = [...prev, ...accepted];
        attachedImagesRef.current = next;
        return next;
      });
    } finally {
      pendingImageCountRef.current -= imageFiles.length;
    }
  }, [compact]);

  const processAttachmentFiles = useCallback(async (files: File[]) => {
    if (compact || files.length === 0) return;
    setAttachmentError(null);

    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    const otherFiles = files.filter((file) => !file.type.startsWith("image/"));
    if (imageFiles.length > 0) void processImageFiles(imageFiles);
    if (otherFiles.length === 0) return;

    setAttachmentUploadCount((count) => count + 1);
    try {
      const formData = new FormData();
      for (const file of otherFiles) formData.append("files", file);
      const response = await fetch("/api/attachments", { method: "POST", body: formData });
      const result = await response.json().catch(() => null) as {
        attachments?: Array<{ path: string }>;
        error?: string;
      } | null;
      if (!response.ok || !result?.attachments) {
        throw new Error(result?.error || `Upload failed (${response.status})`);
      }

      const nextValue = appendTemporaryAttachmentPaths(
        valueRef.current,
        result.attachments.map((attachment) => attachment.path),
      );
      valueRef.current = nextValue;
      setValue(nextValue);
      setHistoryMenuOpen(false);
      setAtQuery(null);
      requestAnimationFrame(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;
        textarea.focus();
        textarea.setSelectionRange(nextValue.length, nextValue.length);
        textarea.style.height = "auto";
        textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
      });
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : t("chat.attachmentUploadFailed"));
    } finally {
      setAttachmentUploadCount((count) => Math.max(0, count - 1));
    }
  }, [compact, processImageFiles, t]);

  const handleFilePick = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    attachPickedFiles(e.target, onAttachFiles, processAttachmentFiles);
  }, [onAttachFiles, processAttachmentFiles]);

  const removeImage = useCallback((index: number) => {
    setAttachedImages((prev) => {
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      if (removed) revokeImagePreview(removed);
      attachedImagesRef.current = next;
      return next;
    });
  }, []);

  const removeSessionReference = useCallback((id: string) => {
    setAttachedReferences((prev) => {
      const next = prev.filter((reference) => reference.id !== id);
      attachedReferencesRef.current = next;
      return next;
    });
  }, []);

  // A chip's tooltip: the project folder and when the session last changed,
  // the two facts a title alone does not tell.
  const referenceTooltip = useCallback((reference: SessionReferenceTarget) => {
    const project = reference.cwd ? reference.cwd.split(/[\\/]/).pop() ?? "" : "";
    const updated = reference.modified
      ? formatShortRelativeTime(reference.modified, locale, new Date())
      : "";
    return [project, updated].filter(Boolean).join(" · ") || referenceTitle(reference);
  }, [locale]);

  const clearImages = useCallback(() => {
    attachedImagesRef.current = [];
    setAttachedImages((prev) => {
      prev.forEach(revokeImagePreview);
      return [];
    });
  }, []);

  const clearInput = useCallback(() => {
    argumentCompletionRequestRef.current += 1;
    argumentCompletionAbortRef.current?.abort();
    argumentCompletionAbortRef.current = null;
    argumentCompletionRequestSnapshotRef.current = null;
    argumentCompletionSnapshotRef.current = null;
    argumentCompletionSuppressedRef.current = null;
    setArgumentCompletions([]);
    valueRef.current = "";
    setValue("");
    setAtQuery(null);
    setHashQuery(null);
    setHistoryMenuOpen(false);
    if (draftKey) clearDraft(draftKey);
    if (draftKeyRef.current && draftKeyRef.current !== draftKey) clearDraft(draftKeyRef.current);
    clearImages();
    attachedReferencesRef.current = [];
    setAttachedReferences([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }, [clearImages, draftKey]);

  useEffect(() => {
    if (!draftKey || draftKeyRef.current !== draftKey) return;
    setDraft(draftKey, {
      value,
      images: attachedImages.map(imageToDraftImage),
      references: attachedReferences,
    });
  }, [attachedImages, attachedReferences, draftKey, value]);

  useEffect(() => {
    const previousDraftKey = draftKeyRef.current;
    if (previousDraftKey === draftKey) return;

    if (previousDraftKey) {
      setDraft(previousDraftKey, {
        value: valueRef.current,
        images: attachedImagesRef.current.map(imageToDraftImage),
      });
    }

    const draft = draftKey ? getDraft(draftKey) : null;
    draftKeyRef.current = draftKey;
    argumentCompletionRequestRef.current += 1;
    argumentCompletionAbortRef.current?.abort();
    argumentCompletionAbortRef.current = null;
    argumentCompletionRequestSnapshotRef.current = null;
    argumentCompletionSnapshotRef.current = null;
    argumentCompletionSuppressedRef.current = null;
    setArgumentCompletions([]);
    const nextValue = draft?.value ?? "";
    const nextImages = draftImagesToAttachedImages(draft?.images);
    const nextReferences = draft?.references ?? [];
    valueRef.current = nextValue;
    attachedImagesRef.current = nextImages;
    attachedReferencesRef.current = nextReferences;
    setValue(nextValue);
    setAttachedReferences(nextReferences);
    setAtQuery(null);
    setHashQuery(null);
    setHistoryMenuOpen(false);
    setAttachedImages((prev) => {
      prev.forEach(revokeImagePreview);
      return nextImages;
    });
  }, [draftKey]);

  const resizeTextarea = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (ta.value) autoGrowTextarea(ta);
    else {
      ta.style.height = "auto";
      ta.style.overflowY = "hidden";
    }
  }, []);

  useLayoutEffect(resizeTextarea, [value, fontSize, uiFontFamily, uiWeight, resizeTextarea]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    let previousWidth = -1;
    const observer = new ResizeObserver(([entry]) => {
      // Height updates also notify the observer; remeasure on width changes,
      // and when a lower cap (a shorter viewport, a phone keyboard) clipped
      // text the last fit had shown without a scrollbar.
      const clipped = Boolean(ta.value) && ta.style.overflowY === "hidden" && ta.scrollHeight > ta.clientHeight;
      if (entry.contentRect.width === previousWidth && !clipped) return;
      previousWidth = entry.contentRect.width;
      resizeTextarea();
    });
    observer.observe(ta);
    // The cap follows the viewport's height, so a taller window lets a capped
    // draft grow again.
    window.addEventListener("resize", resizeTextarea);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resizeTextarea);
    };
  }, [resizeTextarea]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    // Shift+Enter on desktop, Enter on mobile keyboards: every newline the
    // textarea inserts arrives here, while IME confirmations and sends do not.
    // The new item and the numbers it shifts further down are one undoable edit.
    const continueList = (event: InputEvent) => {
      if (event.inputType !== "insertLineBreak" || !event.cancelable || event.defaultPrevented) return;
      if (event.isComposing || isComposingRef.current) return;
      const { selectionStart, selectionEnd } = ta;
      const edit = getMarkdownListContinuation(ta.value, selectionStart, selectionEnd);
      if (!edit) return;
      ta.setSelectionRange(edit.start, edit.end);
      if (!document.execCommand(edit.text ? "insertText" : "delete", false, edit.text)) {
        ta.setSelectionRange(selectionStart, selectionEnd);
        return; // The browser can still perform the original edit.
      }
      event.preventDefault();
      ta.setSelectionRange(edit.caret, edit.caret);
    };
    ta.addEventListener("beforeinput", continueList);
    return () => ta.removeEventListener("beforeinput", continueList);
  }, []);

  useEffect(() => {
    return () => {
      attachedImagesRef.current.forEach(revokeImagePreview);
    };
  }, []);

  useLayoutEffect(() => builtinCommandFocusEffect(builtinCommandPending, builtinCommandFocusRef), [builtinCommandPending]);

  const runBuiltinCommand = useCallback((msg: string): Promise<boolean> => runLockedBuiltinCommand(msg, {
    attachedImageCount: attachedImages.length,
    onBuiltinCommand,
    builtinCommandPendingRef,
    setBuiltinCommandPending,
    builtinCommandFocusRef,
    textareaRef,
    draftKeyRef,
    valueRef,
    attachedImagesRef,
    clearInput,
    holdStoredDraft,
  }), [attachedImages.length, clearInput, onBuiltinCommand]);

  const handleSend = useCallback(async (messageOverride?: string) => {
    if (attachmentUploadCount > 0) return;
    await sendDraft({
      value: messageOverride ?? value,
      attachedImages,
      attachedReferencesRef,
      onAudioUnlock,
      isStreaming,
      runBuiltinCommand,
      clearInput,
      onSend,
    });
  }, [attachmentUploadCount, value, attachedImages, isStreaming, runBuiltinCommand, onSend, clearInput, onAudioUnlock]);

  // `/Users/` from the @ menu starts the draft with a slash while that menu goes on inside it.
  const slashQuery = !compact && !atQuery?.folder && value.startsWith("/") && !/\s/.test(value.slice(1))
    ? value.slice(1).toLowerCase()
    : null;

  const filteredSlashCommands = (() => {
    if (slashQuery === null) return [];
    const builtinCommands = isStreaming
      ? BUILTIN_SLASH_COMMANDS.filter((command) => command.availableWhileStreaming)
      : BUILTIN_SLASH_COMMANDS;
    const commands = [...builtinCommands, ...(slashCommands ?? [])];
    return filterSlashCommands(commands, slashQuery, t);
  })();

  const {
    commands: displayedSlashCommands,
    groups: groupedSlashCommands,
  } = buildSlashCommandLayout(filteredSlashCommands, skillDormancy, slashQuery ?? "");
  const {
    open: slashTokenOpen, index: slashActiveIndex, select: setSlashActiveIndex, close: closeSlashMenu,
  } = useTokenMenu(slashQuery, displayedSlashCommands.length);
  const slashMenuOpen = slashTokenOpen && showCompletionMenu(slashQuery, displayedSlashCommands.length, slashCommandsLoading);

  const slashCommandCountLabel = filteredSlashCommands.length === 1
    ? t(slashQuery ? "chat.match" : "chat.command")
    : t(slashQuery ? "chat.matches" : "chat.commands", { count: filteredSlashCommands.length });
  const hasInputText = Boolean(value.trim());
  const holdsMessages = isStreaming && awaitsAnswer;
  const canQueueStreamingMessage = !holdsMessages && attachmentUploadCount === 0 && (hasInputText || attachedImages.length > 0 || attachedReferences.length > 0);
  const stackedComposer = stacksComposerLayout(compact, isMobile, isStreaming);
  // A phone has no Esc, and its controls strip is folded (and gone with the
  // keyboard up), so its Stop sits in the run's row instead.
  const stopInRunRow = stackedComposer && !compact;
  // Beside Stop the run's labels may not fit the line (Russian at 360px, most
  // languages at 320px): a button then gives way, and its label wraps out of the
  // one line it shows, leaving the icon.
  const runButtonFit: React.CSSProperties = stopInRunRow
    ? { flexWrap: "wrap", justifyContent: "center", height: 36, minWidth: 38, padding: "0 12px", overflow: "hidden", whiteSpace: "nowrap" }
    : { padding: "7px 12px" };
  const runIconHeight = stopInRunRow ? 34 : 12;
  // Warn when images are attached but the selected model is known not to accept
  // image input (#584), including a resolved default. Unknown models stay silent.
  const showImageUnsupportedWarning = (
    attachedImages.length > 0
    && !modelSupportsImageInput(model, modelList)
    && !imageWarningDismissed
  );
  useEffect(() => {
    if (attachedImages.length === 0) setImageWarningDismissed(false);
  }, [attachedImages.length]);

  // ── @ file autocomplete ──────────────────────────────────────────────────
  // Recomputed from the text before the caret on every change/caret move.
  // Disabled entirely when there is no cwd (new session without a directory).
  const updateAtQuery = useCallback((text: string, cursor: number | null) => {
    if (!cwd) {
      setAtQuery(null);
      return;
    }
    const pos = cursor ?? text.length;
    const picked = pickedFileRef.current;
    if (picked && text.slice(0, pos) === `${picked.before}${picked.inserted} `) {
      setAtQuery(null);
      return;
    }
    pickedFileRef.current = undefined;
    setAtQuery((previous) => nextAtQuery(
      picked ? { start: picked.before.length, query: "", quoted: false, folder: picked } : previous, text, pos,
    ));
  }, [cwd]);

  const applySpeechTranscript = useCallback((transcript: string): string | null => {
    const range = speechRangeRef.current;
    const inserted = insertSpeechTranscript(valueRef.current, range, transcript);
    if (!inserted || !range) return null;
    const next = inserted.value;
    const cursor = inserted.cursor;
    range.end = inserted.end;
    valueRef.current = next;
    setValue(next);
    if (speechIdleWaitersRef.current.length && draftKeyRef.current) {
      setDraft(draftKeyRef.current, { value: next, images: attachedImagesRef.current.map(imageToDraftImage) });
    }
    setHistoryMenuOpen(false);
    updateAtQuery(next, cursor);
    requestAnimationFrame(() => {
      const input = textareaRef.current;
      if (!input) return;
      input.setSelectionRange(cursor, cursor);
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
    });
    return next;
  }, [updateAtQuery]);

  const queueSpeechAudio = useCallback((sessionId: string, pcm: Uint8Array) => {
    if (pcm.byteLength === 0) return;
    speechUploadRef.current = speechUploadRef.current.then(async () => {
      const response = await fetch(`/api/speech/session/${encodeURIComponent(sessionId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: pcm as BodyInit,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error || `Audio streaming failed (${response.status})`);
      }
    });
  }, []);

  const clearSpeechTimers = useCallback(() => {
    if (speechFlushTimerRef.current !== null) window.clearInterval(speechFlushTimerRef.current);
    if (speechElapsedTimerRef.current !== null) window.clearInterval(speechElapsedTimerRef.current);
    speechFlushTimerRef.current = null;
    speechElapsedTimerRef.current = null;
  }, []);

  const finishSpeechRecording = useCallback(async (sendAfterTranscription = false) => {
    const recorder = speechRecorderRef.current;
    const sessionId = speechSessionIdRef.current;
    if (!recorder || !sessionId) return;
    speechRecorderRef.current = null;
    clearSpeechTimers();
    const generation = speechGenerationRef.current;
    setSpeechStatus("transcribing");
    setSpeechError(null);
    try {
      const recording = await recorder.stop();
      queueSpeechAudio(sessionId, recording.pcm);
      await speechUploadRef.current;
      const response = await fetch(`/api/speech/session/${encodeURIComponent(sessionId)}`, { method: "PUT" });
      const result = await response.json() as { text?: string; error?: string };
      if (!response.ok) throw new Error(result.error || `Transcription failed (${response.status})`);
      if (generation !== speechGenerationRef.current) return;
      const completedMessage = result.text ? applySpeechTranscript(result.text) : null;
      if (!completedMessage) {
        setSpeechError(t("chat.speechNotRecognized"));
      } else if (sendAfterTranscription) {
        await handleSend(completedMessage);
      }
    } catch (error) {
      if (generation === speechGenerationRef.current) {
        setSpeechError(error instanceof Error ? error.message : t("chat.speechFailed"));
      }
      void fetch(`/api/speech/session/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
    } finally {
      if (generation === speechGenerationRef.current) {
        speechEventsRef.current?.close();
        speechEventsRef.current = null;
        speechSessionIdRef.current = null;
        speechRangeRef.current = null;
        speechStopRequestedRef.current = false;
        speechSendRequestedRef.current = false;
        resolveSpeechIdle();
        setSpeechStatus("idle");
        setSpeechCommitted("");
        setSpeechPreview("");
        setSpeechLevel(0);
        setSpeechElapsedSeconds(0);
      }
    }
  }, [applySpeechTranscript, clearSpeechTimers, handleSend, queueSpeechAudio, resolveSpeechIdle, t]);

  const startSpeechRecording = useCallback(async () => {
    if (speechStatus !== "idle") return;
    const generation = ++speechGenerationRef.current;
    setSpeechStatus("starting");
    setSpeechError(null);
    setSpeechCommitted("");
    setSpeechPreview("");
    setSpeechLevel(0);
    setSpeechElapsedSeconds(0);
    speechStopRequestedRef.current = false;
    speechSendRequestedRef.current = false;
    speechUploadRef.current = Promise.resolve();
    const input = textareaRef.current;
    const start = carMode ? valueRef.current.length : input?.selectionStart ?? valueRef.current.length;
    speechRangeRef.current = { start, end: carMode ? start : input?.selectionEnd ?? start };
    try {
      // Begin microphone capture first so speech is retained while Foundry loads
      // the model and opens its streaming session on the first use.
      const recorder = await startPcmRecorder(setSpeechLevel);
      if (generation !== speechGenerationRef.current) { await recorder.cancel(); return; }
      speechRecorderRef.current = recorder;
      const response = await fetch("/api/speech/session", { method: "POST" });
      const result = await response.json() as { sessionId?: string; error?: string };
      if (!response.ok || !result.sessionId) {
        throw new Error(result.error || "Unable to start live transcription.");
      }
      if (generation !== speechGenerationRef.current) {
        await recorder.cancel();
        void fetch(`/api/speech/session/${encodeURIComponent(result.sessionId)}`, { method: "DELETE" });
        return;
      }

      const sessionId = result.sessionId;
      speechSessionIdRef.current = sessionId;
      const events = new EventSource(`/api/speech/session/${encodeURIComponent(sessionId)}`);
      events.addEventListener("partial", (event) => {
        if (generation !== speechGenerationRef.current) return;
        const data = JSON.parse((event as MessageEvent<string>).data) as {
          text?: string;
          committed?: string;
          partial?: string;
        };
        setSpeechCommitted(data.committed ?? "");
        setSpeechPreview(data.partial ?? data.text ?? "");
      });
      events.addEventListener("error", (event) => {
        if (!(event instanceof MessageEvent) || generation !== speechGenerationRef.current) return;
        const data = JSON.parse(event.data) as { error?: string };
        if (data.error) setSpeechError(data.error);
      });
      speechEventsRef.current = events;

      speechFlushTimerRef.current = window.setInterval(() => {
        const activeRecorder = speechRecorderRef.current;
        const activeSessionId = speechSessionIdRef.current;
        if (activeRecorder && activeSessionId) queueSpeechAudio(activeSessionId, activeRecorder.takePcm().pcm);
      }, 250);
      speechElapsedTimerRef.current = window.setInterval(() => {
        setSpeechElapsedSeconds((seconds) => seconds + 1);
      }, 1000);
      setSpeechStatus("recording");
      if (speechStopRequestedRef.current) void finishSpeechRecording(speechSendRequestedRef.current);
    } catch (error) {
      if (generation !== speechGenerationRef.current) return;
      clearSpeechTimers();
      await speechRecorderRef.current?.cancel();
      speechRecorderRef.current = null;
      speechRangeRef.current = null;
      speechStopRequestedRef.current = false;
      speechSendRequestedRef.current = false;
      if (generation === speechGenerationRef.current) {
        setSpeechStatus("idle");
        setSpeechCommitted("");
        setSpeechPreview("");
        setSpeechLevel(0);
        setSpeechElapsedSeconds(0);
        setSpeechError(error instanceof Error ? error.message : t("chat.speechFailed"));
        resolveSpeechIdle();
      }
    }
  }, [carMode, clearSpeechTimers, finishSpeechRecording, queueSpeechAudio, resolveSpeechIdle, speechStatus, t]);
  startSpeechRecordingRef.current = startSpeechRecording;
  pauseSpeechRecordingRef.current = () => {
    if (speechStatus === "idle") return Promise.resolve();
    const idle = new Promise<void>((resolve) => speechIdleWaitersRef.current.push(resolve));
    speechStopRequestedRef.current = true;
    speechSendRequestedRef.current = false;
    if (speechStatus === "recording") void finishSpeechRecording();
    return idle;
  };

  const handleSpeechAwareSend = useCallback(() => {
    if (speechStatus === "recording") {
      void finishSpeechRecording(true);
      return;
    }
    if (speechStatus === "starting") {
      speechSendRequestedRef.current = true;
      speechStopRequestedRef.current = true;
      return;
    }
    if (speechStatus === "idle") void handleSend();
  }, [finishSpeechRecording, handleSend, speechStatus]);

  const cancelSpeechRecording = useCallback(() => {
    speechGenerationRef.current += 1;
    clearSpeechTimers();
    speechEventsRef.current?.close();
    speechEventsRef.current = null;
    if (speechSessionIdRef.current) {
      void fetch(`/api/speech/session/${encodeURIComponent(speechSessionIdRef.current)}`, { method: "DELETE" });
    }
    speechSessionIdRef.current = null;
    void speechRecorderRef.current?.cancel();
    speechRecorderRef.current = null;
    speechRangeRef.current = null;
    speechStopRequestedRef.current = false;
    speechSendRequestedRef.current = false;
    setSpeechStatus("idle");
    setSpeechCommitted("");
    setSpeechPreview("");
    setSpeechLevel(0);
    setSpeechElapsedSeconds(0);
    resolveSpeechIdle();
  }, [clearSpeechTimers, resolveSpeechIdle]);

  useEffect(() => () => cancelSpeechRecording(), [cancelSpeechRecording]);
  const wasCarModeRef = useRef(carMode);
  useEffect(() => {
    if (wasCarModeRef.current && !carMode) cancelSpeechRecording();
    wasCarModeRef.current = carMode;
  }, [carMode, cancelSpeechRecording]);

  // Warm only the main composer, not the compact quoted-selection composer.
  useEffect(() => {
    if (compact) return;
    const timer = window.setTimeout(() => {
      void fetch("/api/speech/warm", { method: "POST" }).catch(() => undefined);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [compact]);

  // Desktop push-to-talk. Holding Ctrl/Cmd+Shift+Space records; releasing it
  // finalizes. Escape always discards the active dictation.
  useEffect(() => {
    if (compact) return;
    const keyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && speechStatus !== "idle") {
        event.preventDefault();
        cancelSpeechRecording();
        return;
      }
      if (event.code !== "Space" || !event.shiftKey || (!event.ctrlKey && !event.metaKey) || event.repeat) return;
      event.preventDefault();
      if (speechStatus === "idle") void startSpeechRecording();
    };
    const keyUp = (event: globalThis.KeyboardEvent) => {
      if (event.code !== "Space" || !event.shiftKey || (!event.ctrlKey && !event.metaKey)) return;
      event.preventDefault();
      if (speechStatus === "recording") void finishSpeechRecording();
      else if (speechStatus === "starting") speechStopRequestedRef.current = true;
    };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
    };
  }, [compact, cancelSpeechRecording, finishSpeechRecording, speechStatus, startSpeechRecording]);

  useLayoutEffect(() => {
    const transcript = carTranscriptRef.current;
    if (!carMode || !transcript) return;
    const revealLatest = () => { transcript.scrollTop = transcript.scrollHeight; };
    revealLatest();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(revealLatest);
    observer?.observe(transcript);
    return () => observer?.disconnect();
  }, [carMode, speechCommitted, speechPreview, speechStatus, value]);

  // Keep the newest recognized words visible. A normal text-overflow ellipsis
  // preserves the beginning; live dictation needs the opposite behavior.
  useLayoutEffect(() => {
    if (speechStatus === "idle") {
      setSpeechPreviewClipped(false);
      return;
    }
    const preview = speechPreviewRef.current;
    if (!preview) return;
    let frame: number | null = null;
    const revealLatest = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = null;
        preview.scrollLeft = preview.scrollWidth;
        setSpeechPreviewClipped(preview.scrollWidth > preview.clientWidth + 1);
      });
    };
    revealLatest();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(revealLatest);
    observer?.observe(preview);
    return () => {
      observer?.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [speechCommitted, speechPreview, speechStatus]);

  const updateHashQuery = useCallback((text: string, cursor: number | null) => {
    const pos = cursor ?? text.length;
    setHashQuery(extractHashQuery(text.slice(0, pos)));
  }, []);
  const atQueryText = atQuery?.query ?? null;
  // A token naming a directory as the filesystem has it (`../`, `./`, `~/`,
  // absolute) lists that directory on demand (app/api/file-index/browse)
  // instead of filtering the project index.
  const atPathQuery = atQueryText !== null && isOutsideCwdPathQuery(atQueryText) ? atQueryText : null;
  const atLocalMatches: FileIndexEntry[] = React.useMemo(() => (
    atQueryText !== null && atPathQuery === null && fileIndex && fileIndex.cwd === cwd
      ? filterFileEntries(fileIndex.entries, atQueryText)
      : []
  ), [atQueryText, atPathQuery, fileIndex, cwd]);

  // When the client index is truncated (repo larger than the index cap),
  // local filtering cannot see deep files, so queries are also ranked
  // server-side against the full listing. Local matches render immediately
  // and are replaced when the (debounced) server result for the current
  // query arrives; stale responses are ignored via the query/cwd tag.
  const needsServerSearch = Boolean(atPathQuery === null && atQueryText && fileIndex?.truncated && fileIndex.cwd === cwd);
  // A failed search leaves the local matches up; the next keystroke retries.
  const indexSearch = useDebouncedQuery<{ matches?: FileIndexEntry[] }>(
    needsServerSearch && cwd && atQueryText
      ? `/api/file-index?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(atQueryText)}`
      : null,
  );
  const serverResultInUse = indexSearch.data !== null;

  // Debounced like the index search: one request per paused prefix, under the
  // prefix as typed. While the next one is in flight, the previous listing
  // narrows by the segment begun when it listed the same directory, so typing
  // on inside a directory never blanks the menu.
  const pathListing = useDebouncedQuery<PathListingResponse>(
    atPathQuery !== null && cwd
      ? `/api/file-index/browse?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(atPathQuery)}`
      : null,
  );
  const pathListingData = pathListing.data;
  const lastPathListing = useRef<{ cwd: string; query: string; data: PathListingResponse } | null>(null);
  useEffect(() => {
    if (pathListingData && atPathQuery !== null && cwd) lastPathListing.current = { cwd, query: atPathQuery, data: pathListingData };
  }, [pathListingData, atPathQuery, cwd]);

  // The menu shows AT_RESULT_LIMIT rows like the index does; a listing with
  // more keeps its count for the label.
  const atMatches: FileIndexEntry[] = React.useMemo(() => {
    if (atPathQuery !== null) {
      // Another session's `../` is another folder: only this cwd's listing narrows.
      const last = lastPathListing.current?.cwd === cwd ? lastPathListing.current : null;
      const entries = pathListingData?.entries ?? narrowPathListing(atPathQuery, last);
      return entries.slice(0, AT_RESULT_LIMIT);
    }
    return serverResultInUse && indexSearch.data ? indexSearch.data.matches ?? [] : atLocalMatches;
  }, [atPathQuery, pathListingData, serverResultInUse, indexSearch.data, atLocalMatches, cwd]);
  const atMatchCount = atPathQuery !== null && pathListingData ? pathListingData.entries?.length ?? 0 : atMatches.length;
  // A listing's own answer counts every match, not just the rows the menu
  // shows; only the server's cap makes that count a lower bound.
  const atMatchCountCapped = atPathQuery !== null && Boolean(pathListingData?.truncated);

  // Open/reset the menu whenever the @token appears or changes (as the slash
  // menu does: Escape closes it, the next keystroke re-opens it).
  const atTokenKey = atQuery === null ? null : `${atQuery.start}:${atQuery.quoted ? 1 : 0}:${atQuery.query}`;
  const {
    open: atMenuOpen, index: atActiveIndex, select: setAtActiveIndex, close: closeAtMenu,
  } = useTokenMenu(atTokenKey, atMatches.length);

  // Fetch the file index when the menu opens. The server caches per cwd for
  // ~10s, so re-opening refreshes cheaply; while typing nothing refetches.
  // A path query never reads it: the index holds only the cwd's files.
  const atIndexTokenActive = atQuery !== null && atPathQuery === null;
  useEffect(() => {
    if (!atIndexTokenActive || !cwd) return;
    const meta = fileIndexMetaRef.current;
    if (meta && meta.cwd === cwd && Date.now() - meta.fetchedAt < 10_000) return;
    if (fileIndexFetchingRef.current === cwd) return;
    fileIndexFetchingRef.current = cwd;
    const fetchCwd = cwd;
    setFileIndexLoading(true);
    fetch(`/api/file-index?cwd=${encodeURIComponent(fetchCwd)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`file index failed: ${res.status}`);
        return res.json() as Promise<{ files?: string[]; truncated?: boolean }>;
      })
      .then((data) => {
        setFileIndex({ cwd: fetchCwd, entries: buildEntriesFromFiles(data.files ?? []), truncated: !!data.truncated });
        fileIndexMetaRef.current = { cwd: fetchCwd, fetchedAt: Date.now() };
      })
      .catch(() => {
        // Leave any previous index in place; next open retries.
        fileIndexMetaRef.current = null;
      })
      .finally(() => {
        fileIndexFetchingRef.current = null;
        setFileIndexLoading(false);
      });
  }, [atIndexTokenActive, cwd]);

  // ── # session autocomplete ──────────────────────────────────────────────
  // The composer's project root (from the catalogue) ranks that project's
  // sessions first, as OpenCode ranks its @ session search.
  const currentProjectRoot = React.useMemo(() => {
    if (!cwd || !hashSessions) return undefined;
    return hashSessions.find((s) => s.cwd === cwd)?.projectRoot ?? undefined;
  }, [cwd, hashSessions]);

  const hashMatches: SessionInfo[] = React.useMemo(() => (
    hashQuery !== null && hashSessions
      ? filterSessionEntries(hashSessions, hashQuery.query, HASH_RESULT_LIMIT, currentProjectRoot)
      : []
  ), [hashQuery, hashSessions, currentProjectRoot]);

  const hashTokenKey = hashQuery === null ? null : `${hashQuery.start}:${hashQuery.query}`;
  const {
    open: hashTokenOpen, index: hashActiveIndex, select: setHashActiveIndex, close: closeHashMenu,
  } = useTokenMenu(hashTokenKey, hashMatches.length);
  const hashMenuOpen = hashTokenOpen && showCompletionMenu(hashQuery?.query ?? null, hashMatches.length, hashLoading);

  // Load from the token, not the visible rows: a pasted #query needs the
  // catalogue before it can have a match. Esc still dismisses that token.
  useEffect(() => {
    if (!hashTokenOpen || hashSessions !== null || hashFetchingRef.current) return;
    hashFetchingRef.current = true;
    setHashLoading(true);
    fetch("/api/sessions")
      .then((res) => {
        if (!res.ok) throw new Error(`sessions fetch failed: ${res.status}`);
        return res.json() as Promise<{ sessions?: SessionInfo[] }>;
      })
      .then((data) => setHashSessions(data.sessions ?? []))
      .catch(() => {
        // Leave the menu empty; the next open retries.
      })
      .finally(() => {
        hashFetchingRef.current = false;
        setHashLoading(false);
      });
  }, [hashTokenOpen, hashSessions]);

  const applyHashCompletion = useCallback((session: SessionInfo) => {
    if (!hashQuery) return;
    const ta = textareaRef.current;
    const caret = ta?.selectionStart ?? value.length;
    // The query leaves the draft by state, not by typing it out: the chip takes
    // its place, and a native edit here raced the controlled value (the text
    // came back on the next render).
    const next = `${value.slice(0, hashQuery.start)}${value.slice(caret)}`;
    valueRef.current = next;
    setValue(next);
    if (ta) {
      ta.value = next;
      ta.setSelectionRange(hashQuery.start, hashQuery.start);
    }
    closeHashMenu();
    addSessionReference({
      id: session.id,
      title: session.name || session.firstMessage || session.id,
      cwd: session.cwd,
      modified: session.modified,
    });
  }, [hashQuery, addSessionReference, value, closeHashMenu]);

  useEffect(() => {
    hashItemRefs.current.length = hashMatches.length;
  }, [hashMatches.length]);

  useEffect(() => {
    if (!hashMenuOpen || extensionUiOpen) return;
    hashItemRefs.current[hashActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [hashActiveIndex, hashMenuOpen, extensionUiOpen]);

  useLayoutEffect(() => {
    if (!hashMenuOpen || hashQuery === null || extensionUiOpen) {
      setHashMenuMaxHeight(null);
      return;
    }
    const menu = hashMenuRef.current;
    if (!menu) return;
    return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
      setHashMenuMaxHeight((current) => current === nextHeight ? current : nextHeight);
    });
  }, [hashMenuOpen, hashQuery, extensionUiOpen]);

  const applyAtCompletion = useCallback((entry: FileIndexEntry) => {
    if (!atQuery) return;
    const ta = textareaRef.current;
    if (!ta) return;
    const cursor = ta.selectionStart ?? ta.value.length;
    // Completing inside a quoted token ("my dir/… with the caret before the
    // closing quote): replace that old quote too, since the insertion has one.
    const replaceEnd = cursor + (atQuery.quoted && ta.value[cursor] === '"' ? 1 : 0);
    const insert = buildAtInsertText(entry.path, entry.isDir, atQuery.quoted);
    const newPos = atQuery.start + insert.cursorOffset;
    replaceTextareaRange(ta, atQuery.start, replaceEnd, insert.text, insert.cursorOffset);
    // The native input event updates the controlled value. Re-derive using the
    // adjusted caret because quoted directories place it before the last quote.
    const before = ta.value.slice(0, atQuery.start);
    pickedFileRef.current = entry.isDir ? undefined : { before, inserted: insert.text.trimEnd() };
    const folder = entry.isDir ? { before, inserted: insert.text.slice(0, insert.cursorOffset) } : undefined;
    setAtQuery(nextAtQuery(folder ? { ...atQuery, folder } : null, ta.value, newPos));
  }, [atQuery]);

  useEffect(() => {
    atItemRefs.current.length = atMatches.length;
  }, [atMatches.length]);

  useLayoutEffect(() => {
    if (!argumentCompletionVisible || extensionUiOpen) {
      setArgumentCompletionMaxHeight(null);
      return;
    }
    const menu = argumentCompletionMenuRef.current;
    if (!menu) return;
    return subscribeUpwardMenuMaxHeight(menu, (height) => setArgumentCompletionMaxHeight((current) => current === height ? current : height));
  }, [argumentCompletionVisible, extensionUiOpen]);

  useEffect(() => {
    if (argumentCompletionVisible) argumentCompletionItemRefs.current[argumentCompletionIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [argumentCompletionIndex, argumentCompletionVisible]);

  useEffect(() => {
    if (!atMenuOpen) return;
    atItemRefs.current[atActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [atActiveIndex, atMenuOpen]);

  useEffect(() => {
    if (historyActiveIndex >= inputHistory.length) {
      setHistoryActiveIndex(Math.max(0, inputHistory.length - 1));
    }
  }, [inputHistory.length, historyActiveIndex]);

  useEffect(() => {
    historyItemRefs.current.length = inputHistory.length;
  }, [inputHistory.length]);

  useEffect(() => {
    if (!historyMenuOpen || extensionUiOpen) return;
    historyItemRefs.current[historyActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [historyActiveIndex, historyMenuOpen, extensionUiOpen]);

  const invalidateArgumentCompletion = useCallback(() => {
    argumentCompletionRequestRef.current += 1;
    argumentCompletionAbortRef.current?.abort();
    argumentCompletionAbortRef.current = null;
    argumentCompletionRequestSnapshotRef.current = null;
    argumentCompletionSnapshotRef.current = null;
    setArgumentCompletions([]);
    setArgumentCaretRevision((revision) => revision + 1);
  }, []);

  useEffect(() => {
    const textarea = textareaRef.current;
    // Runs after every keystroke. Set state only when there is something to
    // clear: a new [] each time queues a normal-priority render that fast key
    // events never let finish, and after 50 keystroke commits with it waiting
    // React throws "Maximum update depth exceeded" from the next onChange,
    // which loses that keystroke's character.
    if (argumentCompletionsRef.current.length > 0) setArgumentCompletions([]);
    argumentCompletionSnapshotRef.current = null;
    argumentCompletionAbortRef.current?.abort();
    argumentCompletionAbortRef.current = null;
    argumentCompletionRequestSnapshotRef.current = null;
    if (!onGetArgumentCompletions || !draftKey || extensionUiOpen || isComposingRef.current || !textarea) return;
    const snapshot = argumentCompletionSnapshotKey(value, textarea.selectionStart, textarea.selectionEnd, draftKey);
    if (argumentCompletionIsSuppressed(snapshot, argumentCompletionSuppressedRef.current) || textarea.selectionStart !== textarea.selectionEnd) return;
    const target = getArgumentCompletionTarget(value, textarea.selectionStart);
    if (!target || !slashCommands?.some((command) => command.name === target.commandName && command.source === "extension")) return;
    const requestId = ++argumentCompletionRequestRef.current;
    const controller = new AbortController();
    argumentCompletionAbortRef.current = controller;
    argumentCompletionRequestSnapshotRef.current = snapshot;
    const timer = window.setTimeout(() => {
      onGetArgumentCompletions(target.commandName, target.prefix, controller.signal).then((items) => {
        const current = textareaRef.current;
        const currentSnapshot = current && argumentCompletionSnapshotKey(current.value, current.selectionStart, current.selectionEnd, draftKeyRef.current);
        const isCurrentRequest = ownsArgumentCompletionRequest(
          requestId,
          argumentCompletionRequestRef.current,
          controller,
          argumentCompletionAbortRef.current,
        );
        if (isCurrentRequest) {
          argumentCompletionRequestSnapshotRef.current = null;
          argumentCompletionAbortRef.current = null;
        }
        if (!isCurrentRequest || controller.signal.aborted || isComposingRef.current || currentSnapshot !== snapshot) return;
        argumentCompletionSnapshotRef.current = snapshot;
        setArgumentCompletions(items ?? []);
        setArgumentCompletionIndex(0);
      }).catch(() => {
        const isCurrentRequest = ownsArgumentCompletionRequest(
          requestId,
          argumentCompletionRequestRef.current,
          controller,
          argumentCompletionAbortRef.current,
        );
        if (isCurrentRequest) {
          argumentCompletionRequestSnapshotRef.current = null;
          argumentCompletionAbortRef.current = null;
        }
        if (isCurrentRequest && !controller.signal.aborted) setArgumentCompletions([]);
      });
    }, 100);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (argumentCompletionAbortRef.current === controller) {
        argumentCompletionAbortRef.current = null;
        argumentCompletionRequestSnapshotRef.current = null;
      }
    };
  }, [value, draftKey, slashCommands, onGetArgumentCompletions, extensionUiOpen, argumentCaretRevision]);

  const applyArgumentCompletion = useCallback((item: { value: string; label: string; description?: string }) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const caret = textarea.selectionStart;
    const snapshot = argumentCompletionSnapshotKey(textarea.value, caret, textarea.selectionEnd, draftKeyRef.current);
    if (argumentCompletionSnapshotRef.current !== snapshot || caret !== textarea.selectionEnd) return;
    const target = getArgumentCompletionTarget(textarea.value, caret);
    if (!target) return;
    replaceArgumentCompletion(textarea, target, item.value, draftKeyRef.current, (snapshot) => {
      argumentCompletionSuppressedRef.current = snapshot;
    });
    setValue(textarea.value);
    setArgumentCompletions([]);
    requestAnimationFrame(() => {
      textarea.focus();
      autoGrowTextarea(textarea);
    });
  }, []);

  const applyHistoryInput = useCallback((text: string) => {
    setValue(text);
    setHistoryMenuOpen(false);
    setHistoryActiveIndex(0);
    setAtQuery(null);
    setHashQuery(null);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(text.length, text.length);
      autoGrowTextarea(ta);
      scrollTextareaCaretIntoView(ta);
    });
  }, []);

  const applySlashCommand = useCallback((command: SlashCommandPaletteItem) => {
    const nextValue = `/${command.name} `;
    setValue(nextValue);
    closeSlashMenu();
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(nextValue.length, nextValue.length);
      autoGrowTextarea(ta);
    });
  }, [closeSlashMenu]);

  const sendToSideChat = useCallback(() => {
    const text = value.trim();
    if (!text || attachedImages.length || !onSideChat) return;
    clearInput();
    onSideChat(withSessionReferences(text, attachedReferencesRef.current));
  }, [value, attachedImages, onSideChat, clearInput]);

  const sendQueued = useCallback((mode: "steer" | "followup") => queueDraft(mode, {
    value,
    attachedImages,
    attachedReferencesRef,
    onAudioUnlock,
    runBuiltinCommand,
    clearInput,
    handleSend,
    onBuiltinCommand,
    onPromptWithStreamingBehavior,
    onSteer,
    onFollowUp,
    awaitsAnswer: holdsMessages,
  }), [value, attachedImages, onBuiltinCommand, onPromptWithStreamingBehavior, onSteer, onFollowUp, holdsMessages, clearInput, onAudioUnlock, runBuiltinCommand, handleSend]);

  const getNextSlashIndex = useCallback((direction: "up" | "down" | "left" | "right") => {
    const lastIndex = displayedSlashCommands.length - 1;
    if (lastIndex < 0) return 0;

    if (direction === "left") return Math.max(0, slashActiveIndex - 1);
    if (direction === "right") return Math.min(lastIndex, slashActiveIndex + 1);

    const currentNode = slashItemRefs.current[slashActiveIndex];
    if (!currentNode) {
      return direction === "down"
        ? Math.min(lastIndex, slashActiveIndex + 1)
        : Math.max(0, slashActiveIndex - 1);
    }

    const currentRect = currentNode.getBoundingClientRect();
    const currentX = currentRect.left + currentRect.width / 2;
    const currentY = currentRect.top + currentRect.height / 2;
    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let index = 0; index <= lastIndex; index += 1) {
      if (index === slashActiveIndex) continue;
      const node = slashItemRefs.current[index];
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      const candidateY = rect.top + rect.height / 2;
      const verticalDelta = candidateY - currentY;
      if (direction === "down" ? verticalDelta <= 4 : verticalDelta >= -4) continue;

      const candidateX = rect.left + rect.width / 2;
      const score = Math.abs(verticalDelta) * 1000 + Math.abs(candidateX - currentX);
      if (score < bestScore) {
        bestIndex = index;
        bestScore = score;
      }
    }

    if (bestIndex >= 0) return bestIndex;
    return direction === "down"
      ? Math.min(lastIndex, slashActiveIndex + 1)
      : Math.max(0, slashActiveIndex - 1);
  }, [displayedSlashCommands.length, slashActiveIndex]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      const nativeEvent = e.nativeEvent;
      const textarea = textareaRef.current;
      // The argument completion's snapshot of the draft and caret: whether the results shown
      // are for where the caret is now, and what Esc suppresses.
      const argumentSnapshot = () => textarea
        && argumentCompletionSnapshotKey(textarea.value, textarea.selectionStart, textarea.selectionEnd, draftKeyRef.current);
      const currentArgumentSnapshot = argumentSnapshot();
      const action = composerKeyAction({
        key: e.key,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        isComposing: isComposingRef.current || nativeEvent.isComposing || nativeEvent.keyCode === 229,
      }, {
        now: Date.now(),
        lastCompositionEndAt: lastCompositionEndAtRef.current,
        isMobile,
        enterSendMode,
        isStreaming,
        extensionUiOpen,
        extensionUiWaiting,
        canSteer: Boolean(onSteer),
        canFollowUp: Boolean(onFollowUp),
        canAbort: Boolean(onAbort),
        argumentCompletionOwnsEscape: () => {
          const target = textarea && getArgumentCompletionTarget(textarea.value, textarea.selectionStart);
          const commandHasCompleter = target && onGetArgumentCompletions
            && slashCommands?.some((command) => command.name === target.commandName && command.source === "extension");
          const snapshot = currentArgumentSnapshot;
          return argumentCompletionOwnsEscape({
            visibleResults: Boolean(snapshot && argumentCompletionSnapshotRef.current === snapshot && argumentCompletions.length > 0),
            pendingRequest: Boolean(commandHasCompleter && argumentCompletionRequestSnapshotRef.current === snapshot && argumentCompletionAbortRef.current),
            snapshot,
            suppressedSnapshot: argumentCompletionSuppressedRef.current,
          });
        },
        argumentCompletions: {
          open: true,
          index: argumentCompletionIndex,
          items: currentArgumentSnapshot && argumentCompletionSnapshotRef.current === currentArgumentSnapshot ? argumentCompletions : [],
        },
        history: { open: historyMenuOpen, index: historyActiveIndex, items: inputHistory },
        slash: { open: slashMenuOpen && slashQuery !== null, selected: displayedSlashCommands[slashActiveIndex] },
        at: { open: atMenuOpen && atQuery !== null, index: atActiveIndex, items: atMatches },
        hash: { open: hashMenuOpen && hashQuery !== null, index: hashActiveIndex, items: hashMatches },
        value,
      });
      if (action.type === "native") {
        // Tab nests the Markdown list items the selection touches; anywhere
        // else the key keeps its native focus move. Shift+Tab moves them back
        // out one level. The menus above have already taken their keys.
        const composingNow = isComposingRef.current || nativeEvent.isComposing || nativeEvent.keyCode === 229;
        if (e.key === "Tab" && !composingNow && !extensionUiOpen && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const ta = e.currentTarget;
          const indentEdit = getMarkdownListIndentEdit(
            ta.value,
            ta.selectionStart,
            ta.selectionEnd,
            e.shiftKey ? "outdent" : "indent",
          );
          if (indentEdit) {
            e.preventDefault();
            replaceTextareaRange(ta, indentEdit.start, indentEdit.end, indentEdit.text);
            ta.setSelectionRange(indentEdit.selectionStart, indentEdit.selectionEnd);
            scrollTextareaCaretIntoView(ta);
          }
        }
        return;
      }
      e.preventDefault();
      switch (action.type) {
        case "prevent":
          return;
        case "dismissArgumentCompletion":
          if (currentArgumentSnapshot) argumentCompletionSuppressedRef.current = currentArgumentSnapshot;
          invalidateArgumentCompletion();
          return;
        case "selectArgumentCompletion":
          setArgumentCompletionIndex(action.index);
          return;
        case "applyArgumentCompletion":
          applyArgumentCompletion(argumentCompletions[action.index]);
          return;
        case "selectHistory":
          setHistoryActiveIndex(action.index);
          return;
        case "closeHistory":
          setHistoryMenuOpen(false);
          return;
        case "applyHistory":
          applyHistoryInput(inputHistory[action.index]);
          return;
        case "openHistory":
          closeSlashMenu();
          closeAtMenu();
          closeHashMenu();
          setHistoryActiveIndex(inputHistory.length - 1);
          setHistoryMenuOpen(true);
          return;
        case "moveSlash":
          setSlashActiveIndex(getNextSlashIndex(action.direction));
          return;
        case "closeSlash":
          closeSlashMenu();
          return;
        case "applySlash":
          applySlashCommand(displayedSlashCommands[slashActiveIndex]);
          return;
        case "sendSlash":
          closeSlashMenu();
          void handleSend();
          return;
        case "selectAt":
          setAtActiveIndex(action.index);
          return;
        case "closeAt":
          closeAtMenu();
          return;
        case "applyAt":
          applyAtCompletion(atMatches[action.index]);
          return;
        case "selectHash":
          setHashActiveIndex(action.index);
          return;
        case "closeHash":
          closeHashMenu();
          return;
        case "applyHash":
          void applyHashCompletion(hashMatches[action.index]);
          return;
        case "abort":
          onAbort?.();
          return;
        case "queue":
          sendQueued(action.mode);
          return;
        case "send":
          void handleSend();
          return;
      }
    },
    [isMobile, enterSendMode, isStreaming, onSteer, onFollowUp, onAbort, extensionUiOpen, extensionUiWaiting, argumentCompletions, argumentCompletionIndex, applyArgumentCompletion, onGetArgumentCompletions, slashCommands, invalidateArgumentCompletion, slashMenuOpen, slashQuery, displayedSlashCommands, slashActiveIndex, applySlashCommand, sendQueued, handleSend, getNextSlashIndex, atMenuOpen, atQuery, atMatches, atActiveIndex, applyAtCompletion, hashMenuOpen, hashQuery, hashMatches, hashActiveIndex, applyHashCompletion, historyMenuOpen, inputHistory, historyActiveIndex, applyHistoryInput, value, closeSlashMenu, closeAtMenu, closeHashMenu, setSlashActiveIndex, setAtActiveIndex, setHashActiveIndex]
  );

  const handleInput = useCallback(() => {
    pendingPasteRef.current = null;
    const ta = textareaRef.current;
    if (!ta) return;
    autoGrowTextarea(ta);
  }, []);

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const fileItems = items.filter((item) => item.kind === "file");
    if (!compact && fileItems.length) {
      e.preventDefault();
      const files = fileItems.map((item) => item.getAsFile()).filter((file): file is File => file !== null);
      void processAttachmentFiles(files);
      return;
    }
    pasteIntoComposer(e, {
      compact,
      processImageFiles: processAttachmentFiles,
      pendingPasteRef,
      valueRef,
      setValue,
      setHistoryMenuOpen,
      updateAtQuery,
      updateHashQuery,
    });
  }, [compact, processAttachmentFiles, updateAtQuery, updateHashQuery]);

  useEffect(() => {
    if (slashQuery === null) {
      slashCommandsRequestedRef.current = false;
      return;
    }
    if (!slashCommandsRequestedRef.current && onLoadSlashCommands) {
      slashCommandsRequestedRef.current = true;
      Promise.resolve(onLoadSlashCommands()).catch(() => {
        slashCommandsRequestedRef.current = false;
      });
    }
  }, [slashQuery, onLoadSlashCommands]);

  // Lazy-load skill dormancy (disable-model-invocation) each time the slash
  // palette opens, so toggles made in the skills panel are reflected on the
  // next open. Failures degrade silently to the unannotated palette.
  useEffect(() => {
    if (!slashTokenOpen || !cwd) return;
    const requestCwd = cwd;
    let cancelled = false;
    setSkillDormancyState({ cwd: requestCwd, values: {} });
    fetch(`/api/skills?cwd=${encodeURIComponent(requestCwd)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`skills fetch failed: ${res.status}`);
        return res.json() as Promise<Partial<SkillsResponse>>;
      })
      .then((data) => {
        if (cancelled) return;
        const dormancy: Record<string, boolean> = {};
        for (const skill of data.skills ?? []) dormancy[skill.name] = skill.disableModelInvocation;
        setSkillDormancyState({ cwd: requestCwd, values: dormancy });
      })
      .catch(() => {
        if (!cancelled) setSkillDormancyState({ cwd: requestCwd, values: {} });
      });
    return () => {
      cancelled = true;
    };
  }, [slashTokenOpen, cwd]);

  useEffect(() => {
    slashItemRefs.current.length = displayedSlashCommands.length;
  }, [displayedSlashCommands.length]);

  useEffect(() => {
    if (!slashMenuOpen || extensionUiOpen) return;
    slashItemRefs.current[slashActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [slashActiveIndex, slashMenuOpen, extensionUiOpen]);

  // extensionUiOpen too: the menu mounts again once an extension's dialog closes.
  useLayoutEffect(() => {
    if (!slashMenuOpen || slashQuery === null || extensionUiOpen) {
      setSlashMenuMaxHeight(null);
      return;
    }
    const menu = slashMenuRef.current;
    if (!menu) return;
    return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
      setSlashMenuMaxHeight((current) => current === nextHeight ? current : nextHeight);
    });
  }, [slashMenuOpen, slashQuery, extensionUiOpen]);

  useLayoutEffect(() => {
    if (!atMenuOpen || atQuery === null || extensionUiOpen) {
      setAtMenuMaxHeight(null);
      return;
    }
    const menu = atMenuRef.current;
    if (!menu) return;
    return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
      setAtMenuMaxHeight((current) => current === nextHeight ? current : nextHeight);
    });
  }, [atMenuOpen, atQuery, extensionUiOpen]);

  // Build model options: prefer modelList (has provider info), fallback to modelNames
  const modelOptions: ModelSelectorOption[] = (() => {
    if (modelList && modelList.length > 0) {
      return modelList.map((m) => ({ provider: m.provider, providerName: m.providerName, modelId: m.id, name: m.name }));
    }
    return Object.entries(modelNames ?? {}).map(([modelId, name]) => ({
      provider: model?.provider ?? "unknown",
      modelId,
      name,
    }));
  })();

  const compactSavedTokens = compactResult
    ? Math.max(0, compactResult.tokensBefore - compactResult.estimatedTokensAfter)
    : 0;
  const compactResultText = compactResult
    ? `${compactResult.reason && compactResult.reason !== "manual" ? `${compactResult.reason[0].toUpperCase()}${compactResult.reason.slice(1)} ` : t("chat.compacted")} ${formatCompactCount(compactResult.tokensBefore)} -> ${formatCompactCount(compactResult.estimatedTokensAfter)} tokens (${t("chat.tokensSaved", { saved: formatCompactCount(compactSavedTokens) })})`
    : null;
  const resolvedThinkingLevel = thinkingLevel && thinkingLevel !== "auto" ? thinkingLevel : null;
  const thinkingDisplayLabel = (() => {
    const lvl = resolvedThinkingLevel ?? "auto";
    if (lvl === "auto" || !thinkingLevelMap) return lvl;
    return thinkingLevelMap[lvl] ?? lvl;
  })();
  const rawToolPresetLabel = Object.entries(TOOL_PRESET_MAP).find(([, v]) => v === (toolPreset ?? "configured"))?.[0] ?? "configured";
  const toolPresetLabel = rawToolPresetLabel === "chat-only" ? t("chat.chatOnly") : rawToolPresetLabel;

  // Close dropdowns on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (toolDropdownRef.current && !toolDropdownRef.current.contains(e.target as Node)) {
        setToolDropdownOpen(false);
      }
      if (thinkingDropdownRef.current && !thinkingDropdownRef.current.contains(e.target as Node)) {
        setThinkingDropdownOpen(false);
      }
      if (controlsMenuRef.current && !controlsMenuRef.current.contains(e.target as Node)) {
        setControlsMenuOpen(false);
      }
      if (historyMenuRef.current && !historyMenuRef.current.contains(e.target as Node) && !textareaRef.current?.contains(e.target as Node)) {
        setHistoryMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (!isStreaming) return;
    setToolDropdownOpen(false);
  }, [isStreaming]);

  // Set in the commit that swaps Stop for Compact, before any click can reach it.
  const runEndedAtRef = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => {
    if (!isStreaming) return;
    return () => { runEndedAtRef.current = performance.now(); };
  }, [isStreaming]);
  const isStrayClick = (e: React.MouseEvent) => isRunEndStrayClick(e.detail, performance.now() - runEndedAtRef.current);

  useEffect(() => {
    if (!isMobile) setControlsMenuOpen(false);
  }, [isMobile]);




  if (carMode) {
    const busy = speechStatus === "starting" || speechStatus === "transcribing";
    const recording = speechStatus === "recording";
    const liveText = [speechCommitted, speechPreview].filter(Boolean).join(" ");
    const transcript = insertSpeechTranscript(value, speechRangeRef.current, liveText)?.value ?? value;
    return (
      <fieldset className="car-voice-controls" disabled={builtinCommandPending}>
        <p ref={carTranscriptRef} className="car-transcript" role="status" aria-live="polite">
          {transcript || (busy ? t(speechStatus === "starting" ? "chat.speechStarting" : "chat.speechTranscribing")
            : recording ? t("chat.speechListening") : speaking ? "Reading response aloud…" : isStreaming ? "Waiting for response…" : "Tap the microphone to speak")}
        </p>
        {busy && transcript && <p role="status">{t(speechStatus === "starting" ? "chat.speechStarting" : "chat.speechTranscribing")}</p>}
        {speechError && <p role="alert" className="car-voice-error">{speechError}</p>}
        <div className="car-voice-actions">
          <button type="button" className="car-voice-primary" disabled={busy || isStreaming}
            aria-label={recording ? "Pause recording" : t("chat.speechStart")}
            aria-pressed={recording}
            onClick={() => {
              if (recording) void finishSpeechRecording();
              else { onStopSpeaking?.(); void startSpeechRecording(); }
            }}>
            <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
              {recording ? <><path d="M8 5v14M16 5v14" /></> : <><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" /></>}
            </svg>
            <span>{recording ? "Pause" : value.trim() ? "Continue speaking" : "Speak"}</span>
          </button>
          {(recording || value.trim()) && <button type="button" className="car-voice-send"
            disabled={busy || isStreaming || attachmentUploadCount > 0} onClick={handleSpeechAwareSend}>
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20V4m-7 7 7-7 7 7" /></svg>
            <span>{t("chat.send")}</span>
          </button>}
        </div>
        <div className="car-voice-secondary">
          {speechStatus !== "idle" && <button type="button" onClick={cancelSpeechRecording}>{t("chat.speechCancel")}</button>}
          {speaking && <button type="button" onClick={onStopSpeaking}>Stop reading</button>}
          {isStreaming && <button type="button" onClick={onAbort}>Stop response</button>}
        </div>
      </fieldset>
    );
  }

  return (
    <fieldset
      disabled={builtinCommandPending}
      aria-busy={builtinCommandPending}
      className={compact ? undefined : "chat-input-shell"}
      style={{
        // Never taller than the chat: a short window shrinks the queue first (#1428).
        ...(compact ? { flexShrink: 0 } : { display: "flex", flexDirection: "column", minHeight: 0 }),
        minWidth: 0,
        margin: 0,
        border: 0,
        background: "transparent",
        padding: compact ? 0 : "0 16px 8px",
        // The transcript's right side: its 16px padding, the ChatMinimap's 36px
        // on a desktop, and its scrollbar's gutter, measured by ChatWindow (#1991).
        paddingRight: compact ? 0 : `calc(${isMobile ? 16 : 52}px + var(--chat-scrollbar, 0px))`,
        opacity: builtinCommandPending ? 0.5 : 1,
        transition: "opacity 0.15s",
      }}
    >
      {/* Hidden file input. No `capture`: phones still offer the photo library and camera. */}
      {!compact && <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        onChange={handleFilePick}
      />}
      <div style={{ ...(compact ? undefined : { display: "flex", flexDirection: "column", minHeight: 0, width: "100%" }), maxWidth: "var(--chat-content-max-width, 820px)", margin: "0 auto" }}>
        <MissingCwdBanner cwd={missingCwd} onFork={onForkMissingCwd} />
        <ModelErrorBanner error={modelError} />
        <ModelScopeWarningBanner warnings={modelScopeWarnings} />
        {showImageUnsupportedWarning && (() => {
          const entry = modelList?.find((m) => m.provider === model?.provider && m.id === model?.modelId);
          return (
            <ModelNoticeBanner
              tone="warning"
              title={t("chat.imageNotSupportedTitle")}
              body={t("chat.imageNotSupportedBody", { model: entry?.name || model?.modelId || "" })}
              onClose={() => setImageWarningDismissed(true)}
            />
          );
        })()}
        {/* Queued steering / follow-up messages (delivered by pi on upcoming turns) */}
        {((queuedMessages?.steering.length ?? 0) + (queuedMessages?.followUp.length ?? 0)) > 0 && (
          <div style={{
            display: "flex",
            flexDirection: "column",
            minHeight: 72, // the header and one whole row
            marginBottom: 8,
            border: "1px solid var(--border)",
            borderRadius: 6,
            background: "var(--bg-panel)",
            padding: "5px 0",
          }}>
            <div style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "2px 8px 4px 10px",
            }}>
              <span style={{
                fontSize: 10,
                fontFamily: "var(--font-mono)",
                color: "var(--text-dim)",
                textTransform: "uppercase",
                letterSpacing: 0.4,
              }}>
                {t("chat.queued", { count: (queuedMessages?.steering.length ?? 0) + (queuedMessages?.followUp.length ?? 0) })}
              </span>
              {onRecallQueue && (
                <button
                  onClick={onRecallQueue}
                   title={t("chat.recallTitle")}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "4px 12px",
                    fontSize: 12,
                    color: "var(--text)",
                    background: "transparent",
                    border: "1px solid var(--border)",
                    borderRadius: 7,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "var(--bg-hover)";
                    e.currentTarget.style.borderColor = "color-mix(in srgb, var(--accent) 45%, var(--border))";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                    e.currentTarget.style.borderColor = "var(--border)";
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="9 14 4 9 9 4" />
                    <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                  </svg>
                   {t("chat.recall")}
                </button>
              )}
            </div>
            {/* Only the rows scroll: a long queue must not push the input and its buttons off screen (#1428). */}
            <div style={{
              maxHeight: "min(180px, calc(var(--app-viewport-height, 100dvh) * 0.25))",
              overflowY: "auto",
              overscrollBehavior: "contain",
            }}>
              {queuedMessages?.steering.map((text, i) => (
                <QueuedMessageRow key={`steer-${i}`} kind="steer" text={text} />
              ))}
              {queuedMessages?.followUp.map((text, i) => (
                <QueuedMessageRow key={`followup-${i}`} kind="follow-up" text={text} />
              ))}
            </div>
          </div>
        )}
        {/* Retry banner */}
        {retryInfo && (
          <div style={{
            marginBottom: 8, padding: "5px 10px",
            background: "rgba(234,179,8,0.08)", border: "1px solid rgba(234,179,8,0.25)",
            borderRadius: 6, fontSize: 12, color: "rgba(180,130,0,0.9)",
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
             {t("chat.retrying", { attempt: retryInfo.attempt, max: retryInfo.maxAttempts })}{retryInfo.errorMessage && <span style={{ opacity: 0.7, marginLeft: 4 }}>— {retryInfo.errorMessage}</span>}
          </div>
        )}
        {compactResultText && (
          <div style={{
            marginBottom: 8, padding: "5px 10px",
            background: "rgba(16,185,129,0.08)", border: "1px solid rgba(16,185,129,0.24)",
            borderRadius: 6, fontSize: 12, color: "rgba(5,150,105,0.95)",
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <polyline points="20 6 9 17 4 12" />
            </svg>
            {compactResultText}
          </div>
        )}
        {compactError && (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 6,
              marginBottom: 8,
              padding: onDismissCompactError ? "3px 3px 3px 10px" : "7px 10px",
              background: "rgba(239,68,68,0.07)",
              border: "1px solid rgba(239,68,68,0.3)",
              borderRadius: 6,
              color: "var(--danger)",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            <span style={{ minWidth: 0, flex: 1, padding: onDismissCompactError ? "4px 0" : 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{compactError}</span>
            {onDismissCompactError && <DismissButton onClick={onDismissCompactError} title={t("chat.dismissCompactError")} />}
          </div>
        )}
        {sessionError && (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 6,
              marginBottom: 8,
              padding: onDismissSessionError ? "3px 3px 3px 10px" : "7px 10px",
              background: "rgba(239,68,68,0.07)",
              border: "1px solid rgba(239,68,68,0.3)",
              borderRadius: 6,
              color: "var(--danger)",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            <span style={{ minWidth: 0, flex: 1, padding: onDismissSessionError ? "4px 0" : 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{sessionError}</span>
            {onRetrySessionError && (
              <button
                type="button"
                onClick={onRetrySessionError}
                style={{
                  alignSelf: "center",
                  padding: "2px 8px",
                  borderRadius: 4,
                  border: "1px solid rgba(239,68,68,0.35)",
                  background: "transparent",
                  color: "var(--danger)",
                  fontFamily: "inherit",
                  fontSize: 11,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
              >
                {t("common.retry")}
              </button>
            )}
            {onDismissSessionError && <DismissButton onClick={onDismissSessionError} title={t("chat.dismissSessionError")} />}
          </div>
        )}
        {/* Quoted sessions: chips beside the attachments, removed with the × */}
        {attachedReferences.length > 0 && (
          <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
            {attachedReferences.map((reference) => (
              <span
                key={reference.id}
                title={referenceTooltip(reference)}
                style={{
                  display: "flex", alignItems: "center", gap: 4,
                  maxWidth: 260, padding: "3px 4px 3px 7px",
                  border: "1px solid rgba(59,130,246,0.28)", borderRadius: 6,
                  background: "color-mix(in srgb, var(--accent) 8%, var(--bg-panel))",
                  color: "var(--text)", fontSize: 12,
                }}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, color: "var(--accent)" }} aria-hidden="true">
                  <path d="M8 8h8M8 12h8M8 16h5" /><rect x="4" y="4" width="16" height="16" rx="2" />
                </svg>
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {referenceTitle(reference)}
                </span>
                <button
                  type="button"
                  onClick={() => removeSessionReference(reference.id)}
                  aria-label={t("chat.removeReference")}
                  title={t("chat.removeReference")}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center",
                    width: 16, height: 16, flexShrink: 0, padding: 0,
                    border: "none", borderRadius: 4, background: "none",
                    color: "var(--text-dim)", cursor: "pointer",
                  }}
                >
                  <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <line x1="1" y1="1" x2="7" y2="7" /><line x1="7" y1="1" x2="1" y2="7" />
                  </svg>
                </button>
              </span>
            ))}
          </div>
        )}
        {/* Image previews */}
        {attachedImages.length > 0 && (
          <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
            {attachedImages.map((img, i) => (
              <div key={i} style={{ position: "relative", flexShrink: 0 }}>
                <ImagePreview key={img.previewUrl} src={img.previewUrl}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.previewUrl}
                    alt=""
                    style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 6, border: "1px solid var(--border)", display: "block" }}
                  />
                </ImagePreview>
                <button
                  type="button"
                  onClick={() => removeImage(i)}
                  style={{
                    position: "absolute", top: -4, right: -4,
                    width: 16, height: 16, borderRadius: "50%",
                    background: "var(--bg-panel)", border: "1px solid var(--border)",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    cursor: "pointer", padding: 0, color: "var(--text-muted)",
                  }}
                >
                  <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <line x1="1" y1="1" x2="7" y2="7" /><line x1="7" y1="1" x2="1" y2="7" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Compact composer: text and controls share one surface. */}
        <div className="chat-composer-shell" data-speech-status={speechStatus}>
        <div style={{ position: "relative", minWidth: 0 }}>
          {historyMenuOpen && !extensionUiOpen && inputHistory.length > 0 && (
            <div
              ref={historyMenuRef}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: "calc(100% + 8px)",
                zIndex: 120,
                background: "var(--bg)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
                overflow: "hidden",
                maxHeight: "min(44vh, 360px)",
              }}
            >
              <div
                title={t("chat.inputHistory")}
                style={{
                  height: 30,
                  padding: "0 10px",
                  borderBottom: "1px solid var(--border)",
                  display: "flex",
                  alignItems: "center",
                  color: "var(--text-dim)",
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 12a9 9 0 1 0 3-6.7" />
                  <path d="M3 4v5h5" />
                  <path d="M12 7v5l3 2" />
                </svg>
              </div>
              <div style={{ maxHeight: "calc(min(44vh, 360px) - 31px)", overflowY: "auto", padding: 4 }}>
                {inputHistory.map((item, index) => {
                  const active = index === historyActiveIndex;
                  return (
                    <button
                      key={`${index}:${item}`}
                      ref={(node) => {
                        historyItemRefs.current[index] = node;
                      }}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applyHistoryInput(item);
                      }}
                      onMouseEnter={() => setHistoryActiveIndex(index)}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 8,
                        padding: "7px 8px",
                        border: "none",
                        borderRadius: 6,
                        background: active ? "var(--bg-selected)" : "none",
                        color: "var(--text)",
                        cursor: "pointer",
                        textAlign: "left",
                        fontSize: 12.5,
                        lineHeight: 1.45,
                      }}
                    >
                      <span style={{ flexShrink: 0, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-dim)", paddingTop: 1 }}>
                        {index + 1}
                      </span>
                      <span style={{ minWidth: 0, display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden", overflowWrap: "anywhere", unicodeBidi: "plaintext", textAlign: "start" }}>
                        {item}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {argumentCompletionVisible && !extensionUiOpen && (
            <div ref={argumentCompletionMenuRef} role="listbox" aria-label={t("chat.slashCommands", { label: slashCommandCountLabel })} style={{ ...paletteShellStyle(argumentCompletionMaxHeight === null ? "min(48vh, 360px)" : `min(48vh, 360px, ${argumentCompletionMaxHeight}px)`), zIndex: 121 }}>
              <div style={paletteHeaderStyle()}>
                <span>{t("chat.slashCommands", { label: argumentCompletions.length === 1 ? t("chat.match") : t("chat.matches", { count: argumentCompletions.length }) })}</span>
                <span style={{ fontFamily: "var(--font-mono)" }}>{t("chat.tabEnter")}</span>
              </div>
              <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                {argumentCompletions.map((item, index) => (
                  <button key={`${item.value}:${index}`} ref={(node) => { argumentCompletionItemRefs.current[index] = node; }} type="button" role="option" aria-selected={index === argumentCompletionIndex}
                    onMouseDown={(event) => { event.preventDefault(); applyArgumentCompletion(item); }}
                    onMouseEnter={() => setArgumentCompletionIndex(index)}
                    style={paletteCardStyle(index === argumentCompletionIndex)}>
                    <span style={{ fontSize: 13, overflowWrap: "anywhere", wordBreak: "break-word" }}>{item.label}</span>
                    {item.description && <span style={{ color: "var(--text-dim)", fontSize: 11, lineHeight: 1.35 }}>{item.description}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          {slashMenuOpen && slashQuery !== null && !extensionUiOpen && (
            <div
              ref={slashMenuRef}
              style={paletteShellStyle(slashMenuMaxHeight === null
                ? "min(72.8vh, 598px)"
                : `min(72.8vh, 598px, ${slashMenuMaxHeight}px)`)}
            >
              <div style={paletteHeaderStyle()}>
                 <span>{slashCommandsLoading ? t("chat.loadingCommands") : t("chat.slashCommands", { label: slashCommandCountLabel })}</span>
                 <span style={{ fontFamily: "var(--font-mono)" }}>{t("chat.tabEnter")}</span>
              </div>
              <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: 10 }}>
                {!slashCommandsLoading && filteredSlashCommands.length === 0 ? (
                  <div style={{ padding: "2px 2px 4px", fontSize: 12, color: "var(--text-dim)" }}>
                     {t("chat.noCommands")}
                  </div>
                ) : (
                  groupedSlashCommands.map((group) => (
                    <section key={group.source} style={{ marginBottom: 12 }}>
                      <div
                        style={{
                          position: "sticky",
                          top: -10,
                          zIndex: 1,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "4px 0 6px",
                          background: "var(--bg)",
                          color: "var(--text-dim)",
                          fontSize: 10,
                          fontWeight: 600,
                          textTransform: "uppercase",
                        }}
                      >
                           <span>{t(SLASH_SOURCE_GROUP_LABEL_KEYS[group.source])}</span>
                        <span style={{ fontFamily: "var(--font-mono)", fontWeight: 500 }}>{group.items.length}</span>
                      </div>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                          gap: 8,
                        }}
                      >
                        {group.items.map(({ command, index }) => {
                          const active = index === slashActiveIndex;
                          const dormant = isDormantSkillCommand(command, skillDormancy);
                          return (
                            <button
                              key={`${command.source}:${command.name}`}
                              ref={(node) => {
                                slashItemRefs.current[index] = node;
                              }}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applySlashCommand(command);
                              }}
                              onMouseEnter={() => setSlashActiveIndex(index)}
                              style={{
                                width: "100%",
                                minWidth: 0,
                                minHeight: 58,
                                ...paletteCardStyle(active),
                              }}
                            >
                              <span style={{
                                fontSize: 13,
                                fontFamily: "var(--font-mono)",
                                overflowWrap: "anywhere",
                                wordBreak: "break-word",
                                color: dormant ? "var(--text-dim)" : undefined,
                              }}>
                                /{command.name}
                                {dormant && (
                                  <span style={{
                                    marginLeft: 6,
                                    padding: "0 4px",
                                    border: "1px solid var(--border)",
                                    borderRadius: 3,
                                    fontSize: 9,
                                    color: "var(--text-dim)",
                                    whiteSpace: "nowrap",
                                  }}>
                                    {t("chat.dormant")}
                                  </span>
                                )}
                              </span>
                               {command.description && (
                                <span style={{
                                  display: "-webkit-box",
                                  WebkitBoxOrient: "vertical",
                                  WebkitLineClamp: 2,
                                  overflow: "hidden",
                                  fontSize: 11,
                                  lineHeight: 1.35,
                                  color: "var(--text-dim)",
                                }}>
                                   {getSlashDescription(command, t)}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))
                )}
              </div>
            </div>
          )}
          {atMenuOpen && atQuery !== null && !extensionUiOpen && (() => {
            // Provisional rows stand in while a listing loads; only a prefix
            // that names a new directory, or nothing at all, waits.
            const indexLoading = atPathQuery !== null
              ? pathListing.loading && !pathListing.failed && atMatches.length === 0
              : fileIndexLoading && (!fileIndex || fileIndex.cwd !== cwd);
             const matchCountLabel = atMatchCountCapped
               ? t("chat.manyMatches", { count: atMatchCount })
               : atMatchCount === 1 ? t("chat.match") : t("chat.matches", { count: atMatchCount });
            // With a truncated index, local results are provisional — the
            // debounced server search over the full listing replaces them.
            const truncatedHint = atPathQuery === null && fileIndex?.truncated && !serverResultInUse
               ? (atQuery.query ? t("chat.searchingAll") : t("chat.indexTruncated"))
              : "";
            return (
              <div
                ref={atMenuRef}
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: "calc(100% + 8px)",
                  zIndex: 120,
                  background: "var(--bg)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
                  overflow: "hidden",
                  boxSizing: "border-box",
                  display: "flex",
                  flexDirection: "column",
                  maxHeight: atMenuMaxHeight === null
                    ? "min(48vh, 400px)"
                    : `min(48vh, 400px, ${atMenuMaxHeight}px)`,
                }}
              >
                <div
                  style={{
                    padding: "8px 10px",
                    borderBottom: "1px solid var(--border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: 11,
                    color: "var(--text-dim)",
                    flexShrink: 0,
                  }}
                >
                  <span>
                    {indexLoading
                       ? t("chat.loadingFiles")
                       : t("chat.files", { label: matchCountLabel, hint: truncatedHint })}
                  </span>
                   <span style={{ fontFamily: "var(--font-mono)" }}>{t("chat.tabEnter")}</span>
                </div>
                <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: 4 }}>
                  {!indexLoading && atMatches.length === 0 ? (
                    <div style={{ padding: "6px 8px", fontSize: 12, color: "var(--text-dim)" }}>
                       {needsServerSearch && !serverResultInUse ? t("chat.searching") : t("chat.noMatchingFiles")}
                    </div>
                  ) : (
                    atMatches.map((entry, index) => {
                      const active = index === atActiveIndex;
                      const name = entry.path.slice(lastPathSeparator(entry.path) + 1) || entry.path;
                      const dirPrefix = entry.path.slice(0, entry.path.length - name.length);
                      return (
                        <button
                          key={`${entry.isDir ? "d" : "f"}:${entry.path}`}
                          ref={(node) => {
                            atItemRefs.current[index] = node;
                          }}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applyAtCompletion(entry);
                          }}
                          onMouseEnter={() => setAtActiveIndex(index)}
                          style={{
                            width: "100%",
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            padding: "6px 8px",
                            border: "none",
                            borderRadius: 6,
                            background: active ? "var(--bg-selected)" : "none",
                            color: "var(--text)",
                            cursor: "pointer",
                            textAlign: "left",
                            fontSize: 12.5,
                            fontFamily: "var(--font-mono)",
                          }}
                        >
                          <span style={{ flexShrink: 0, display: "flex", alignItems: "center" }}>
                            {entry.isDir ? <FolderIcon size={14} /> : getFileIcon(name, 14)}
                          </span>
                          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {dirPrefix && <span style={{ color: "var(--text-dim)" }}>{dirPrefix}</span>}
                            {name}
                            {entry.isDir && <span style={{ color: "var(--text-dim)" }}>/</span>}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })()}
          {hashMenuOpen && hashQuery !== null && !extensionUiOpen && (() => {
            const loading = hashLoading && hashSessions === null;
            const matchCountLabel = hashMatches.length === 1 ? t("chat.match") : t("chat.matches", { count: hashMatches.length });
            return (
              <div
                ref={hashMenuRef}
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: "calc(100% + 8px)",
                  zIndex: 120,
                  background: "var(--bg)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
                  overflow: "hidden",
                  boxSizing: "border-box",
                  display: "flex",
                  flexDirection: "column",
                  maxHeight: hashMenuMaxHeight === null
                    ? "min(48vh, 400px)"
                    : `min(48vh, 400px, ${hashMenuMaxHeight}px)`,
                }}
              >
                <div
                  style={{
                    padding: "8px 10px",
                    borderBottom: "1px solid var(--border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: 11,
                    color: "var(--text-dim)",
                    flexShrink: 0,
                  }}
                >
                  <span>
                    {loading
                      ? t("chat.loadingSessions")
                      : t("chat.sessions", { label: matchCountLabel })}
                  </span>
                  <span style={{ fontFamily: "var(--font-mono)" }}>{t("chat.tabEnter")}</span>
                </div>
                <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: 4 }}>
                  {!loading && hashMatches.length === 0 ? (
                    <div style={{ padding: "6px 8px", fontSize: 12, color: "var(--text-dim)" }}>
                      {t("chat.noMatchingSessions")}
                    </div>
                  ) : (
                    hashMatches.map((session, index) => {
                      const active = index === hashActiveIndex;
                      const title = session.name || session.firstMessage || session.id;
                      const cwdBase = session.cwd.split(/[\\/]/).pop() || session.cwd;
                      return (
                        <button
                          key={session.id}
                          ref={(node) => {
                            hashItemRefs.current[index] = node;
                          }}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            void applyHashCompletion(session);
                          }}
                          onMouseEnter={() => setHashActiveIndex(index)}
                          style={{
                            width: "100%",
                            display: "flex",
                            flexDirection: "column",
                            gap: 2,
                            padding: "6px 8px",
                            border: "none",
                            borderRadius: 6,
                            background: active ? "var(--bg-selected)" : "none",
                            color: "var(--text)",
                            cursor: "pointer",
                            textAlign: "left",
                            fontSize: 12.5,
                          }}
                        >
                          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {title}
                          </span>
                          <span style={{
                            minWidth: 0,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            fontSize: 11,
                            color: "var(--text-dim)",
                            fontFamily: "var(--font-mono)",
                          }}>
                            {cwdBase} · {formatShortRelativeTime(session.modified, locale)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })()}
          <div className="chat-composer-input">
          <textarea
            ref={textareaRef}
            className="chat-input-textarea"
            dir="auto"
            aria-label={compact ? t("chat.askInSideChat") : undefined}
            value={value}
            onChange={(e) => {
              valueRef.current = e.target.value;
              argumentCompletionSuppressedRef.current = null;
              invalidateArgumentCompletion();
              setValue(e.target.value);
              setHistoryMenuOpen(false);
              updateAtQuery(e.target.value, e.target.selectionStart);
              updateHashQuery(e.target.value, e.target.selectionStart);
            }}
            onSelect={(e) => {
              const el = e.currentTarget;
              invalidateArgumentCompletion();
              updateAtQuery(el.value, el.selectionStart);
              updateHashQuery(el.value, el.selectionStart);
            }}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => {
              isComposingRef.current = true;
              invalidateArgumentCompletion();
            }}
            onCompositionEnd={(e) => {
              isComposingRef.current = false;
              argumentCompletionSuppressedRef.current = null;
              lastCompositionEndAtRef.current = Date.now();
              const el = e.currentTarget;
              setValue(el.value);
              invalidateArgumentCompletion();
              updateAtQuery(el.value, el.selectionStart);
              updateHashQuery(el.value, el.selectionStart);
            }}
            onInput={handleInput}
            onPaste={handlePaste}
            placeholder={
              isCompacting
                ? t("chat.compactingPlaceholder")
                : holdsMessages ? t("chat.waitingForAnswer")
                : isStreaming && (onSteer || onFollowUp)
                ? t("chat.steerPlaceholder")
                : isStreaming ? t("chat.agentPlaceholder")
                : t("chat.messagePlaceholder")
            }
            rows={1}
            readOnly={speechStatus !== "idle"}
            style={{
              display: "block",
              minWidth: 0,
              width: "100%",
              boxSizing: "border-box",
              padding: isMobile ? "9px 11px 5px" : "11px 13px 6px",
              background: "none",
              border: "none",
              outline: "none",
              resize: "none",
              color: "var(--text)",
              fontSize: "var(--chat-content-font-size, 14px)",
              lineHeight: 1.6,
              fontFamily: "inherit",
              minHeight: compact ? 96 : isMobile ? 42 : 44,
              maxHeight: isMobile ? "min(40dvh, 320px)" : COMPOSER_MAX_HEIGHT,
              overflow: "auto",
            }}
          />

          {!compact && <>
          <button
            type="button"
            onClick={() => {
              if (speechStatus === "recording") void finishSpeechRecording();
              else if (speechStatus === "idle") void startSpeechRecording();
            }}
            disabled={speechStatus === "starting" || speechStatus === "transcribing"}
            title={speechStatus === "recording"
              ? t("chat.speechStop")
              : speechStatus === "starting"
                ? t("chat.speechStarting")
                : speechStatus === "transcribing"
                  ? t("chat.speechTranscribing")
                  : t("chat.speechStart")}
            aria-label={speechStatus === "recording" ? t("chat.speechStop") : t("chat.speechStart")}
            aria-pressed={speechStatus === "recording"}
            style={{
              display: "none",
              width: 34,
              height: 34,
              flexShrink: 0,
              alignSelf: "flex-end",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              border: "none",
              borderRadius: 9,
              background: speechStatus === "recording" ? "rgba(239,68,68,0.14)" : "transparent",
              color: speechStatus === "recording" ? "var(--danger)" : "var(--text-muted)",
              cursor: speechStatus === "starting" || speechStatus === "transcribing" ? "wait" : "pointer",
              opacity: speechStatus === "starting" || speechStatus === "transcribing" ? 0.65 : 1,
              transition: "background 0.12s, color 0.12s",
            }}
          >
            {speechStatus === "starting" || speechStatus === "transcribing" ? (
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M12 3a9 9 0 1 1-9 9" />
              </svg>
            ) : (
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" />
              </svg>
            )}
          </button>

          {isStreaming && !bashMode ? (
            <div style={{ display: "none", alignItems: "center", gap: 6, flexShrink: 0, alignSelf: "flex-end" }}>
              {onSteer && (
                <button
                  onClick={() => sendQueued("steer")}
                  disabled={!canQueueStreamingMessage}
                  title={holdsMessages ? t("chat.waitingForAnswer") : t("chat.steerHint")}
                  aria-label={t("chat.steer")}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    ...runButtonFit,
                    background: canQueueStreamingMessage ? "rgba(234,179,8,0.12)" : "none",
                    border: "1px solid rgba(234,179,8,0.35)",
                    borderRadius: 8,
                    color: canQueueStreamingMessage ? "rgba(180,130,0,1)" : "var(--text-dim)",
                    cursor: canQueueStreamingMessage ? "pointer" : "not-allowed",
                    fontSize: 13, fontWeight: 600, letterSpacing: "-0.01em",
                  }}
                >
                  <svg width="12" height={runIconHeight} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 1 L9 5 L5 9" /><line x1="1" y1="5" x2="9" y2="5" />
                  </svg>
                  <span className="chat-composer-run-label">{t("chat.steer")}</span>
                </button>
              )}
              {onFollowUp && (
                <button
                  onClick={() => sendQueued("followup")}
                  disabled={!canQueueStreamingMessage}
                  title={holdsMessages
                    ? t("chat.waitingForAnswer")
                    : `${t("chat.followUpHint")} (${enterSendMode === "ctrlEnter" ? "Ctrl/Cmd+" : ""}Alt/Option+Enter)`}
                  aria-label={t("chat.followUp")}
                  aria-keyshortcuts={enterSendMode === "ctrlEnter" ? "Control+Alt+Enter Meta+Alt+Enter" : "Alt+Enter"}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    ...runButtonFit,
                    background: canQueueStreamingMessage ? "rgba(129,140,248,0.12)" : "none",
                    border: "1px solid rgba(129,140,248,0.35)",
                    borderRadius: 8,
                    color: canQueueStreamingMessage ? "rgba(99,102,241,1)" : "var(--text-dim)",
                    cursor: canQueueStreamingMessage ? "pointer" : "not-allowed",
                    fontSize: 13, fontWeight: 600, letterSpacing: "-0.01em",
                  }}
                >
                  <svg width="12" height={runIconHeight} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="5" y1="1" x2="5" y2="6" /><polyline points="2.5 3.5 5 1 7.5 3.5" />
                    <line x1="2" y1="9" x2="8" y2="9" />
                  </svg>
                  <span className="chat-composer-run-label">{t("chat.followUp")}</span>
                </button>
              )}
            </div>
          ) : (
            <button
              onClick={handleSpeechAwareSend}
              disabled={attachmentUploadCount > 0 || speechStatus === "transcribing" || (speechStatus === "idle" && !value.trim() && !attachedImages.length)}
              title={t("chat.send")}
              aria-label={t("chat.send")}
              style={{
                display: "none",
                flexShrink: 0,
                alignSelf: "flex-end",
                alignItems: "center", gap: 6,
                padding: "7px 14px",
                background: (value.trim() || attachedImages.length) ? "var(--accent)" : "var(--bg-panel)",
                border: "none",
                borderRadius: 8,
                color: (value.trim() || attachedImages.length) ? "var(--accent-contrast)" : "var(--text-dim)",
                cursor: (value.trim() || attachedImages.length) ? "pointer" : "not-allowed",
                fontSize: 13,
                fontWeight: 600,
                letterSpacing: "-0.01em",
                boxShadow: (value.trim() || attachedImages.length) ? "0 1px 3px color-mix(in srgb, var(--accent) 25%, transparent)" : "none",
                transition: "background 0.15s, box-shadow 0.15s",
              }}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="2" y1="7" x2="11" y2="7" />
                <polyline points="7.5 3 12 7 7.5 11" />
              </svg>
              {!isMobile && t("chat.send")}
            </button>
          )}
          </>}
          </div>
        </div>

        {speechStatus !== "idle" && (
          <div className="chat-composer-speech" role="status" aria-live="polite">
            <button
              type="button"
              onClick={cancelSpeechRecording}
              className="chat-composer-speech-cancel"
              title={t("chat.speechCancel")}
              aria-label={t("chat.speechCancel")}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
            <span className="chat-composer-speech-dot" />
            <span className="chat-composer-speech-label">
              {speechPreviewClipped && <span className="chat-composer-speech-leading-ellipsis" aria-hidden="true">…</span>}
              <span ref={speechPreviewRef} className="chat-composer-speech-scroll">
                {speechStatus === "starting" ? t("chat.speechStarting")
                  : speechStatus === "transcribing" ? t("chat.speechTranscribing")
                    : speechCommitted || speechPreview ? (
                      <><span className="chat-composer-speech-committed">{speechCommitted}</span>{speechCommitted && speechPreview ? " " : ""}<span className="chat-composer-speech-partial">{speechPreview}</span></>
                    ) : t("chat.speechListening")}
              </span>
            </span>
            <span className="chat-composer-speech-meter" aria-hidden="true">
              {[0.45, 0.7, 1, 0.65, 0.4].map((weight, index) => (
                <span key={index} style={{ transform: `scaleY(${Math.max(0.18, speechLevel * weight)})` }} />
              ))}
            </span>
            <span className="chat-composer-speech-time">{formatSpeechElapsed(speechElapsedSeconds)}</span>
          </div>
        )}

        {speechError && (
          <div role="alert" className="text-xs px-2 py-1" style={{ color: "var(--danger)", marginTop: 2 }}>
            {speechError}
          </div>
        )}
        {attachmentError && (
          <div role="alert" className="text-xs px-2 py-1" style={{ color: "var(--danger)", marginTop: 2 }}>
            {attachmentError}
          </div>
        )}

        {/* Bash mode status label */}
        {bashMode && (
          <div className="text-xs px-2 py-1" style={{ color: bashExcluded ? "var(--text-muted)" : "var(--accent)", marginTop: 4 }}>
             {t("chat.shell")} · {bashExcluded ? t("chat.outputLocal") : t("chat.outputModel")}
          </div>
        )}

        {/* One compact toolbar: primary actions stay visible; secondary controls collapse on mobile. */}
        <div className="chat-composer-toolbar" style={{
          position: "relative",
          marginTop: 0,
          display: "flex",
          alignItems: "center",
          gap: isMobile ? 2 : 4,
          padding: isMobile ? "3px 4px 4px" : "4px 6px 5px",
          minWidth: 0,
        }}>

          {/* LEFT: speech + attach + model selector */}
          {!compact && <div style={{ flex: isMobile ? "1 1 0" : "0 0 auto", minWidth: 0, overflow: "hidden", display: "flex", alignItems: "center", gap: 2 }}>
            <button
              type="button"
              className="chat-composer-mic"
              data-active={speechStatus === "recording" || undefined}
              disabled={speechStatus === "transcribing"}
              aria-busy={speechStatus === "starting" || speechStatus === "transcribing"}
              title={speechStatus === "recording"
                ? t("chat.speechStop")
                : speechStatus === "starting"
                  ? t("chat.speechStarting")
                  : speechStatus === "transcribing"
                    ? t("chat.speechTranscribing")
                    : `${t("chat.speechStart")} · Ctrl+Shift+Space`}
              aria-label={speechStatus === "recording" ? t("chat.speechStop") : t("chat.speechStart")}
              aria-pressed={speechStatus === "recording"}
              onPointerDown={(event) => {
                speechPressStartedAtRef.current = performance.now();
                speechWasActiveOnPressRef.current = speechStatus !== "idle";
                event.currentTarget.setPointerCapture(event.pointerId);
                if (speechStatus === "idle") void startSpeechRecording();
              }}
              onPointerUp={() => {
                const held = performance.now() - speechPressStartedAtRef.current >= 350;
                if (speechWasActiveOnPressRef.current || held) {
                  if (speechStatus === "recording") void finishSpeechRecording();
                  else speechStopRequestedRef.current = true;
                }
              }}
              onClick={(event) => {
                // Keyboard activation has detail 0; pointer activation is handled
                // above so a short tap starts toggle-mode recording.
                if (event.detail !== 0) return;
                if (speechStatus === "recording") void finishSpeechRecording();
                else if (speechStatus === "idle") void startSpeechRecording();
              }}
            >
              {speechStatus === "starting" || speechStatus === "transcribing" ? (
                <svg className="chat-composer-spinner" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                </svg>
              ) : speechStatus === "recording" ? (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
                  <rect x="3" y="3" width="8" height="8" rx="1.5" />
                </svg>
              ) : (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" />
                </svg>
              )}
            </button>
            <button
              className="chat-composer-attachment"
              onClick={() => fileInputRef.current?.click()}
              disabled={speechStatus !== "idle" || attachmentUploadCount > 0}
              title={attachmentUploadCount > 0 ? t("chat.attachmentUploading") : t("chat.attachFiles")}
              aria-label={attachmentUploadCount > 0 ? t("chat.attachmentUploading") : t("chat.attachFiles")}
              style={{
                flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                width: controlSize, height: controlSize, padding: 0,
                background: "none", border: "none",
                borderRadius: 9,
                color: attachedImages.length || attachmentUploadCount > 0 ? "var(--accent)" : "var(--text-muted)",
                cursor: "pointer",
                opacity: 1,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "var(--bg-hover)";
                e.currentTarget.style.color = attachedImages.length || attachmentUploadCount > 0 ? "var(--accent)" : "var(--text)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "none";
                e.currentTarget.style.color = attachedImages.length || attachmentUploadCount > 0 ? "var(--accent)" : "var(--text-muted)";
              }}
            >
              {attachmentUploadCount > 0 ? (
                <svg className="chat-composer-spinner" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                </svg>
              ) : (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                </svg>
              )}

            </button>
            {/* Model selector - visible always, busy while a switch is pending; a switch during a run applies from its next request */}
            {(modelOptions.length > 0 || model || modelError) && onModelChange && (
              <div className="chat-input-controls" style={{ display: "contents" }}>
              <ModelSelector
                options={modelOptions}
                value={model}
                onChange={onModelChange}
                onReselect={onModelChange}
                disabled={speechStatus !== "idle"}
                busy={modelSwitching}
                isAutoSelection={isAutoModelSelection}
                onRefresh={onRefreshModels}
                refreshing={modelsRefreshing}
                catalog={copilotCatalog}
                defaultValue={defaultModel}
                onSetDefault={onSetDefaultModel}
                allOptions={allModelList?.map((m) => ({ provider: m.provider, providerName: m.providerName, modelId: m.id, name: m.name }))}
                onShowAll={onLoadAllModels}
              />
              </div>
            )}
          </div>}

          {/* spacer */}
          {!isMobile && <div style={{ flex: 1 }} />}

          {/* RIGHT: thinking + tools preset + compact + sound (idle) | Stop + sound (streaming) */}
          {!compact && <div ref={controlsMenuRef} style={{
            flex: "0 0 auto",
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            // The streaming actions move this trigger left. Anchor the phone's
            // popup to the full toolbar instead of its narrow button wrapper.
            position: isMobile ? "static" : "relative",
            marginLeft: isMobile ? 0 : "auto",
          }}>
            {isMobile && (
              <button
                type="button"
                disabled={speechStatus !== "idle"}
                 title={controlsMenuOpen ? undefined : t("chat.moreControls")}
                 aria-label={t("chat.moreControls")}
                aria-expanded={controlsMenuOpen}
                aria-hidden={controlsMenuOpen || undefined}
                tabIndex={controlsMenuOpen ? -1 : undefined}
                onClick={() => {
                  setControlsMenuOpen(true);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: controlSize,
                  height: controlSize,
                  padding: 0,
                  background: "none",
                  border: "none",
                  borderRadius: 9,
                  color: "var(--text-muted)",
                  cursor: controlsMenuOpen ? "default" : "pointer",
                  fontSize: 12,
                  fontWeight: 500,
                  visibility: controlsMenuOpen ? "hidden" : "visible",
                  pointerEvents: controlsMenuOpen ? "none" : "auto",
                }}
                onMouseEnter={(e) => {
                  if (controlsMenuOpen) return;
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color = "var(--text)";
                }}
                onMouseLeave={(e) => {
                  if (controlsMenuOpen) return;
                  e.currentTarget.style.background = "none";
                  e.currentTarget.style.color = "var(--text-muted)";
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" />
                </svg>
              </button>
            )}
            <div className="chat-composer-secondary-menu" style={{
              display: isMobile ? (controlsMenuOpen ? "flex" : "none") : "flex",
              alignItems: "center",
              gap: isMobile ? 1 : 2,
              ...(isMobile ? {
                position: "absolute",
                right: 0,
                bottom: "calc(100% + 8px)",
                zIndex: 60,
                padding: 6,
                width: "min(260px, calc(100% - 8px))",
                maxWidth: "calc(100% - 8px)",
                flexDirection: "column",
                alignItems: "stretch",
                flexWrap: "nowrap",
                justifyContent: "flex-end",
                border: "1px solid color-mix(in srgb, var(--border) 72%, transparent)",
                borderRadius: 10,
                background: "color-mix(in srgb, var(--bg-panel) 92%, var(--bg))",
                boxShadow: "0 8px 24px rgba(0,0,0,0.14)",
                backdropFilter: "blur(10px)",
              } : null),
            }}>
            {onThinkingLevelChange && (
              <div ref={thinkingDropdownRef} style={{ position: "relative" }}>
                <button
                  onClick={() => setThinkingDropdownOpen((v) => !v)}
                  title={isStreaming
                    ? t("chat.currentReasoning", { level: thinkingDisplayLabel })
                    : t("chat.changeReasoning", { level: thinkingDisplayLabel })}
                  aria-label={t("chat.changeReasoningLabel")}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                    padding: isMobile ? "0 10px" : "8px 12px",
                    width: isMobile ? "auto" : undefined,
                    height: controlSize,
                    background: thinkingDropdownOpen ? "var(--bg-hover)" : "none",
                    border: "none",
                    borderRadius: 9,
                    color: "var(--text-muted)",
                    cursor: "pointer",
                    fontSize: 12,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "var(--bg-hover)";
                    e.currentTarget.style.color = "var(--text)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = thinkingDropdownOpen ? "var(--bg-hover)" : "none";
                    e.currentTarget.style.color = "var(--text-muted)";
                  }}
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9.5 2A5.5 5.5 0 0 0 4 7.5c0 1.7.78 3.21 2 4.21V14a1 1 0 0 0 1 1h5a1 1 0 0 0 1-1v-2.29c1.22-1 2-2.51 2-4.21A5.5 5.5 0 0 0 9.5 2z" />
                    <line x1="7" y1="18" x2="12" y2="18" />
                    <line x1="8" y1="21" x2="11" y2="21" />
                  </svg>
                  {(!isMobile || controlsMenuOpen) && <span style={{ whiteSpace: "nowrap" }}>{thinkingDisplayLabel}</span>}
                </button>
                {thinkingDropdownOpen && (
                  <div className="motion-open-up" style={{
                    position: "absolute", bottom: "calc(100% + 6px)",
                    ...(isMobile ? { left: 0 } : { right: 0 }),
                    zIndex: 100, background: "var(--bg)", border: "1px solid var(--border)",
                    borderRadius: 8, boxShadow: "0 -4px 16px rgba(0,0,0,0.10)",
                    overflow: "hidden", minWidth: 180,
                  }}>
                    {THINKING_LEVELS.filter((lvl) => {
                      if (!availableThinkingLevels) return true;
                      if (lvl === "auto") return true;
                      return availableThinkingLevels.includes(lvl);
                    }).map((lvl) => {
                      const isActive = lvl === "auto"
                        ? isAutoThinkingSelection
                        : !isAutoThinkingSelection && resolvedThinkingLevel === lvl;
                      const desc = t(THINKING_LEVEL_DESC_KEYS[lvl]);
                      const mappedVal = (lvl !== "auto" && thinkingLevelMap) ? thinkingLevelMap[lvl] : undefined;
                      const displayLabel = (mappedVal != null && mappedVal !== lvl) ? mappedVal : lvl;
                      const showOriginal = mappedVal != null && mappedVal !== lvl;
                      return (
                        <SelectorRow
                          key={lvl}
                          active={isActive}
                          onSelect={() => {
                            setThinkingDropdownOpen(false);
                            if (lvl === "auto") {
                              if (!isAutoThinkingSelection) onThinkingLevelChange("auto");
                              return;
                            }
                            if (!isActive || isAutoThinkingSelection) onThinkingLevelChange(lvl);
                          }}
                          gutter={Boolean(onSetDefaultThinkingLevel)}
                          star={onSetDefaultThinkingLevel && lvl !== "auto"
                            ? {
                                isDefault: savedDefaultThinkingLevel === lvl,
                                saveLabel: t("chat.saveDefaultThinking"),
                                defaultLabel: t("chat.defaultThinking"),
                                onSave: () => {
                                  setThinkingDropdownOpen(false);
                                  onSetDefaultThinkingLevel(lvl);
                                },
                              }
                            : undefined}
                        >
                          <span style={{ flex: 1 }}>
                            {displayLabel}
                            {showOriginal && <span style={{ fontSize: 10, color: "var(--text-dim)", fontFamily: "var(--font-mono)", marginLeft: 5 }}>({lvl})</span>}
                          </span>
                          <span style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 8 }}>{desc}</span>
                        </SelectorRow>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {!isStreaming && onToolPresetChange && (
              <div ref={toolDropdownRef} style={{
                // On a phone the menu opens from the strip's right edge, not
                // the button's: its preset descriptions are wider than the room
                // right of the button, so it ran off the screen.
                position: isMobile ? "static" : "relative",
              }}>
                <button
                  onClick={(e) => { if (!isStreaming && !isStrayClick(e)) setToolDropdownOpen((v) => !v); }}
                  disabled={isStreaming}
                  title={t("chat.changeToolPreset") + `: ${toolPresetLabel}`}
                  aria-label={t("chat.changeToolPreset")}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                    padding: isMobile ? "0 10px" : "8px 12px",
                    width: isMobile ? "auto" : undefined,
                    height: controlSize,
                    background: toolDropdownOpen ? "var(--bg-hover)" : "none",
                    border: "none",
                    borderRadius: 9,
                    color: "var(--text-muted)",
                    cursor: isStreaming ? "not-allowed" : "pointer",
                    fontSize: 12,
                    opacity: isStreaming ? 0.5 : 1,
                  }}
                  onMouseEnter={(e) => {
                    if (isStreaming) return;
                    e.currentTarget.style.background = "var(--bg-hover)";
                    e.currentTarget.style.color = "var(--text)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = toolDropdownOpen ? "var(--bg-hover)" : "none";
                    e.currentTarget.style.color = "var(--text-muted)";
                  }}
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
                  </svg>
                  {(!isMobile || controlsMenuOpen) && <span style={{ whiteSpace: "nowrap" }}>{toolPresetLabel}</span>}
                </button>
                {toolDropdownOpen && (
                  <div className="motion-open-up" style={{
                    position: "absolute",
                    bottom: "calc(100% + 6px)",
                    right: 0,
                    maxWidth: isMobile ? "calc(100vw - 16px)" : undefined,
                    zIndex: 100, background: "var(--bg)", border: "1px solid var(--border)",
                    borderRadius: 8, boxShadow: "0 -4px 16px rgba(0,0,0,0.10)",
                    overflow: "hidden", minWidth: 120,
                  }}>
                    {TOOL_PRESETS.map((lvl) => {
                      const preset = TOOL_PRESET_MAP[lvl];
                      const isActive = (toolPreset ?? "configured") === preset;
                      let desc: string;
                      if (lvl === "configured") desc = t("chat.configuredTools");
                      else if (lvl === "chat-only") desc = t("chat.chatOnly");
                      else if (lvl === "read-only") desc = t("chat.readOnlyTools", { count: 4 });
                      else if (lvl === "default") desc = t("chat.builtInTools", { count: 4 });
                      else desc = t("chat.allBuiltInTools");
                      return (
                        <button
                          key={lvl}
                          onClick={() => { setToolDropdownOpen(false); if (!isActive) onToolPresetChange(preset); }}
                          style={{
                            display: "flex", alignItems: "center", gap: 8,
                            width: "100%", padding: "7px 12px",
                            background: isActive ? "var(--bg-selected)" : "none",
                            border: "none",
                            color: isActive ? "var(--text)" : "var(--text-muted)",
                            cursor: "pointer", fontSize: 12, textAlign: "left",
                            fontWeight: isActive ? 600 : 400,
                            whiteSpace: "nowrap",
                          }}
                          onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = "var(--bg-hover)"; }}
                          onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = "none"; }}
                        >
                          {isActive
                            ? <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><polyline points="1.5 5 4 7.5 8.5 2.5" /></svg>
                            : <span style={{ width: 10, flexShrink: 0 }} />}
                          <span style={{ flex: 1 }}>{lvl}</span>
                          <span style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 8 }}>{desc}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {(!isStreaming || isCompacting) && onCompact && (
              <div>
                <button
                  onClick={isCompacting ? onAbortCompaction : (e) => { if (!isStrayClick(e)) onCompact(); }}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                    padding: isMobile ? "0 10px" : "8px 12px",
                    width: isMobile ? "auto" : undefined,
                    height: controlSize,
                    background: isCompacting ? "rgba(239,68,68,0.08)" : "none",
                    border: "none",
                    borderRadius: 9,
                    color: isCompacting ? "var(--danger)" : "var(--text-muted)",
                    cursor: "pointer",
                    fontSize: 12,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = isCompacting ? "rgba(239,68,68,0.16)" : "var(--bg-hover)";
                    e.currentTarget.style.color = isCompacting ? "var(--danger)" : "var(--text)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = isCompacting ? "rgba(239,68,68,0.08)" : "none";
                    e.currentTarget.style.color = isCompacting ? "var(--danger)" : "var(--text-muted)";
                  }}
                   title={isCompacting ? t("chat.stopCompaction") : t("chat.compactContext")}
                   aria-label={isCompacting ? t("chat.stopCompaction") : t("chat.compactContext")}
                >
                  {isCompacting ? (
                    <><svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="2" y="2" width="6" height="6" rx="1" fill="currentColor" /></svg>{(!isMobile || controlsMenuOpen) && <span style={{ whiteSpace: "nowrap" }}>{t("chat.compacting")}</span>}</>
                  ) : (
                    <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="4 14 10 14 10 20" /><polyline points="20 10 14 10 14 4" />
                      <line x1="10" y1="14" x2="3" y2="21" /><line x1="21" y1="3" x2="14" y2="10" />
                    </svg>{(!isMobile || controlsMenuOpen) && <span style={{ whiteSpace: "nowrap" }}>{t("chat.compact")}</span>}</>
                  )}
                </button>
              </div>
            )}

            {isStreaming && !stopInRunRow && (
              <button
                onClick={onAbort}
                 title={t("chat.stopAgent")}
                style={{
                  display: "flex", alignItems: "center", gap: 6,
                  padding: "8px 14px",
                  height: controlSize,
                  background: "rgba(239,68,68,0.08)",
                  border: "1px solid rgba(239,68,68,0.3)",
                  borderRadius: 9,
                  color: "var(--danger)",
                  cursor: "pointer",
                  fontSize: 12, fontWeight: 600,
                  whiteSpace: "nowrap", letterSpacing: "-0.01em",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(239,68,68,0.16)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(239,68,68,0.08)"; }}
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <rect x="1.5" y="1.5" width="7" height="7" rx="1.5" fill="currentColor" />
                </svg>
                 {t("chat.stop")}
              </button>
            )}

            {onSoundToggle !== undefined && (
              <button
                onClick={onSoundToggle}
                 title={soundEnabled ? t("chat.disableSound") : t("chat.enableSound")}
                 aria-label={soundEnabled ? t("chat.disableSound") : t("chat.enableSound")}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                  width: controlSize,
                  height: controlSize,
                  padding: 0,
                  background: "none",
                  border: "none",
                  borderRadius: 9,
                  color: soundEnabled ? "var(--text-muted)" : "var(--text-dim)",
                  cursor: "pointer",
                  opacity: soundEnabled ? 1 : 0.55,
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color = "var(--text)";
                  e.currentTarget.style.opacity = "1";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "none";
                  e.currentTarget.style.color = soundEnabled ? "var(--text-muted)" : "var(--text-dim)";
                  e.currentTarget.style.opacity = soundEnabled ? "1" : "0.55";
                }}
              >
                {soundEnabled ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <line x1="23" y1="9" x2="17" y2="15" />
                    <line x1="17" y1="9" x2="23" y2="15" />
                  </svg>
                )}
              </button>
            )}
            {isMobile && controlsMenuOpen && (
              <button
                type="button"
                disabled={!value}
                title={t("i18n.copy")}
                aria-label={t("i18n.copy")}
                onClick={() => {
                  const current = textareaRef.current?.value ?? value;
                  if (!current) return;
                  copyText(current).then(() => {
                    setCopiedDraft(true);
                    if (copiedDraftTimerRef.current) clearTimeout(copiedDraftTimerRef.current);
                    copiedDraftTimerRef.current = setTimeout(() => {
                      copiedDraftTimerRef.current = null;
                      setCopiedDraft(false);
                    }, 1500);
                  }, () => {});
                }}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                  padding: "0 10px",
                  width: "auto",
                  height: controlSize,
                  background: "none",
                  border: "none",
                  borderRadius: 9,
                  color: copiedDraft ? "var(--accent)" : "var(--text-muted)",
                  cursor: value ? "pointer" : "not-allowed",
                  fontSize: 12,
                  opacity: value ? 1 : 0.5,
                }}
                onMouseEnter={(e) => {
                  if (!value) return;
                  e.currentTarget.style.background = "var(--bg-hover)";
                  if (!copiedDraft) e.currentTarget.style.color = "var(--text)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "none";
                  e.currentTarget.style.color = copiedDraft ? "var(--accent)" : "var(--text-muted)";
                }}
              >
                {copiedDraft ? (
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : (
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                )}
                <span style={{ whiteSpace: "nowrap" }}>{copiedDraft ? t("i18n.copied") : t("i18n.copy")}</span>
              </button>
            )}
            {isMobile && controlsMenuOpen && (
              <button
                type="button"
                 title={t("chat.collapseControls")}
                 aria-label={t("chat.collapseControls")}
                aria-expanded={true}
                onClick={() => {
                  setToolDropdownOpen(false);
                  setThinkingDropdownOpen(false);
                  setControlsMenuOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: isMobile ? controlSize : 36,
                  height: controlSize,
                  padding: 0,
                  marginLeft: 0,
                  background: "var(--bg-hover)",
                  border: "none",
                  borderLeft: "1px solid color-mix(in srgb, var(--border) 72%, transparent)",
                  borderRadius: "0 9px 9px 0",
                  color: "var(--text)",
                  cursor: "pointer",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-selected)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "var(--bg-hover)";
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
            </div>
          </div>}

          <div className="chat-composer-primary-actions">
            {isStreaming && !bashMode && onSideChat && (
              <button type="button" className="chat-composer-queue-action chat-composer-side"
                onClick={sendToSideChat}
                disabled={!value.trim() || attachedImages.length > 0 || attachmentUploadCount > 0 || speechStatus !== "idle"}
                title={t("chat.sideChatHint")} aria-label={t("chat.sideChat")}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 12a8 8 0 0 1-8 8H5.5a2 2 0 0 1-1.4-3.4A8 8 0 1 1 21 12z" /><path d="M13 8.5v7M9.5 12h7" />
                </svg>
              </button>
            )}
            {isStreaming && !bashMode ? (
              <>
                {onSteer && (
                  <button
                    type="button"
                    className="chat-composer-queue-action chat-composer-steer"
                    onClick={() => sendQueued("steer")}
                    disabled={!canQueueStreamingMessage}
                    title={t("chat.steerHint")}
                    aria-label={t("chat.steer")}
                  >
                    <svg width="15" height="15" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M6 2 10 6 6 10" /><path d="M2 6h8" />
                    </svg>
                    {!isMobile && <span>{t("chat.steer")}</span>}
                  </button>
                )}
                {onFollowUp && (
                  <button
                    type="button"
                    className="chat-composer-queue-action chat-composer-followup"
                    onClick={() => sendQueued("followup")}
                    disabled={!canQueueStreamingMessage}
                    title={`${t("chat.followUpHint")} (${isMobile ? "Ctrl/Cmd+" : ""}Alt/Option+Enter)`}
                    aria-keyshortcuts={isMobile ? "Control+Alt+Enter Meta+Alt+Enter" : "Alt+Enter"}
                    aria-label={t("chat.followUp")}
                  >
                    <svg width="15" height="15" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M6 2v7M3 5l3-3 3 3" /><path d="M3 10h6" />
                    </svg>
                    {!isMobile && <span>{t("chat.followUp")}</span>}
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className={compact ? undefined : "chat-composer-send"}
                style={compact ? { padding: "7px 14px", background: "var(--accent)", color: "#fff", border: "none", borderRadius: 8, cursor: "pointer" } : undefined}
                onClick={handleSpeechAwareSend}
                disabled={attachmentUploadCount > 0 || speechStatus === "transcribing" || (speechStatus === "idle" && !value.trim() && !attachedImages.length)}
                title={t("chat.send")}
                aria-label={t("chat.send")}
              >
                {compact ? t("chat.send") : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5" /><path d="m6 11 6-6 6 6" />
                </svg>}
              </button>
            )}
          </div>
        </div>
        </div>

      </div>
    </fieldset>
  );
}));
