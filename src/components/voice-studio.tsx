"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  AudioLines,
  CheckCircle2,
  ChevronLeft,
  CircleAlert,
  ChevronRight,
  Download,
  FileAudio,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
  Sparkles,
  Volume2,
} from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  audioFormatFromFilename,
  MAX_AUDIO_DURATION_SECONDS,
  MIN_AUDIO_DURATION_SECONDS,
  readAudioDuration,
} from "@/lib/audio-duration";
import { normalizeState, type Voice, type VoiceState } from "@/lib/types";
import {
  DUPLICATE_NAME_MESSAGE,
  hasDuplicateVoiceName,
  normalizeVoiceName,
  validateVoiceName,
  VOICE_NAME_MAX_LENGTH,
} from "@/lib/voice-name";
import { cn } from "@/lib/utils";

const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
const MAX_TEXT_LENGTH = 5000;
const MODELS_PER_PAGE = 6;
const POLL_INTERVAL_MS = 3000;
const POLL_LIMIT = 20;
const REQUEST_TIMEOUT_MS = 200_000;
const LIST_TIMEOUT_MS = 30_000;

const STATE_LABELS: Record<VoiceState, string> = {
  created: "准备中",
  training: "训练中",
  trained: "已就绪",
  failed: "失败",
};

const STATE_STYLES: Record<VoiceState, string> = {
  created: "bg-muted text-foreground border-border",
  training: "bg-primary/10 text-foreground border-primary/30",
  trained: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-800 dark:text-emerald-300 border-emerald-500/30",
  failed: "bg-destructive/10 text-destructive border-destructive/30",
};

interface StatusMessage {
  text: string;
  error?: boolean;
}

interface LoadOptions {
  restart?: boolean;
  preferredId?: string;
}

function isPending(state: VoiceState): boolean {
  return state === "created" || state === "training";
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error instanceof TypeError) {
      return "无法连接本地服务，请确认后端已启动后重试。";
    }
    const message = error.message.trim();
    if (message) return message;
  }
  return "操作失败，请稍后重试。";
}

function isDurationOutOfRange(duration: number): boolean {
  return duration < MIN_AUDIO_DURATION_SECONDS || duration > MAX_AUDIO_DURATION_SECONDS;
}

function durationMessage(duration: number): string {
  return `参考音频时长需在 30–90 秒之间（当前约 ${Math.round(duration)} 秒）。`;
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const payload: unknown = await response.json();
    if (payload && typeof payload === "object" && "detail" in payload) {
      const detail = (payload as { detail?: unknown }).detail;
      if (typeof detail === "string" && detail.trim()) return detail;
    }
  } catch {
    // 无法解析的响应体不回显，使用通用提示。
  }
  return "操作失败，请稍后重试。";
}

function parseVoice(payload: unknown): Voice | null {
  if (!payload || typeof payload !== "object") return null;
  const candidate = payload as {
    id?: unknown;
    name?: unknown;
    state?: unknown;
    createdAt?: unknown;
  };
  if (typeof candidate.id !== "string" || !candidate.id) return null;
  if (typeof candidate.name !== "string") return null;
  const createdAt =
    typeof candidate.createdAt === "string" && candidate.createdAt ? candidate.createdAt : undefined;
  return {
    id: candidate.id,
    name: candidate.name,
    state: normalizeState(candidate.state),
    ...(createdAt ? { createdAt } : {}),
  };
}

function parseVoicesPayload(payload: unknown): { voices: Voice[]; warning: string | null } | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as { voices?: unknown; warning?: unknown };
  if (!Array.isArray(record.voices)) return null;
  const voices: Voice[] = [];
  const seen = new Set<string>();
  for (const item of record.voices) {
    const voice = parseVoice(item);
    if (!voice) return null;
    if (seen.has(voice.id)) continue;
    seen.add(voice.id);
    voices.push(voice);
  }
  const warning =
    typeof record.warning === "string" && record.warning.trim() ? record.warning : null;
  return { voices, warning };
}

function chooseVoiceId(voices: Voice[], currentId: string, preferredId: string | null): string {
  const preferred = preferredId ? voices.find((voice) => voice.id === preferredId) : undefined;
  const existing = voices.find((voice) => voice.id === currentId);
  const trained = voices.find((voice) => voice.state === "trained");
  return preferred?.id ?? existing?.id ?? trained?.id ?? voices[0]?.id ?? "";
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatCreatedAt(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function StatusText({ message }: { message: StatusMessage | null }) {
  if (!message) return null;
  return (
    <p
      aria-live="polite"
      className={cn(
        "text-sm font-medium transition-all duration-300",
        message.error ? "text-destructive" : "text-foreground"
      )}
    >
      {message.text}
    </p>
  );
}

function ModelCard({
  voice,
  onUse,
  onDelete,
}: {
  voice: Voice;
  onUse: () => void;
  onDelete: () => void;
}) {
  const createdAt = formatCreatedAt(voice.createdAt);
  return (
    <div className="flex min-w-0 flex-col rounded-lg border bg-background p-4">
      <div className="flex items-start justify-between mb-4">
        <div className="flex-1 min-w-0">
          <h3 className="wrap-anywhere text-base font-semibold text-card-foreground mb-2">
            {voice.name}
          </h3>
          <Badge
            className={cn(
              "border",
              STATE_STYLES[voice.state]
            )}
          >
            {STATE_LABELS[voice.state]}
          </Badge>
        </div>
      </div>

      {createdAt && (
        <p className="text-xs text-muted-foreground mb-4">
          创建于 {createdAt}
        </p>
      )}

      <div className="mt-auto flex flex-wrap gap-2">
        {voice.state === "trained" && (
          <Button
            onClick={onUse}
            size="sm"
            className="flex-1 bg-secondary text-secondary-foreground hover:bg-accent"
          >
            使用此模型
          </Button>
        )}
        <Button
          aria-label={`删除模型 ${voice.name}`}
          onClick={onDelete}
          size="sm"
          variant="ghost"
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

export function VoiceStudio() {
  const [voices, setVoices] = useState<Voice[]>([]);
  const [workspace, setWorkspace] = useState<"clone" | "tts">("clone");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [modelPage, setModelPage] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileDuration, setFileDuration] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [cloneStatus, setCloneStatus] = useState<StatusMessage | null>(null);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [fileStatus, setFileStatus] = useState<StatusMessage | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<StatusMessage | null>(null);
  const [speechStatus, setSpeechStatus] = useState<StatusMessage | null>(null);
  const [cloning, setCloning] = useState(false);
  const [listing, setListing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const mountedRef = useRef(true);
  const cloningRef = useRef(false);
  const deletingRef = useRef(false);
  const speechRef = useRef(false);
  const preferredVoiceRef = useRef<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollAttemptsRef = useRef(0);
  const listControllerRef = useRef<AbortController | null>(null);
  const listRequestRef = useRef(0);
  const cloneControllerRef = useRef<AbortController | null>(null);
  const speechControllerRef = useRef<AbortController | null>(null);
  const deleteControllerRef = useRef<AbortController | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileProbeRef = useRef(0);
  const deleteScrollRef = useRef(0);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLDivElement | null>(null);

  const selectedVoice = voices.find((voice) => voice.id === selectedId) ?? null;
  const orderedVoices = [...voices].reverse();
  const pageCount = Math.max(1, Math.ceil(orderedVoices.length / MODELS_PER_PAGE));
  const safePage = Math.min(modelPage, pageCount - 1);
  const pageStart = safePage * MODELS_PER_PAGE;
  const pageVoices = orderedVoices.slice(pageStart, pageStart + MODELS_PER_PAGE);
  const createdVoice = createdId ? voices.find((voice) => voice.id === createdId) ?? null : null;
  const showCreationProgress = cloning || createdVoice !== null || creationError !== null;

  useEffect(() => {
    if (voices.length > 0 && !voices.some((voice) => voice.id === selectedId)) {
      setSelectedId(chooseVoiceId(voices, "", null));
    }
  }, [voices, selectedId]);

  const nameRuleError = name.trim() ? validateVoiceName(name) : null;
  const nameHint = nameRuleError ?? (hasDuplicateVoiceName(name, voices) ? DUPLICATE_NAME_MESSAGE : null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadVoices = useCallback(
    async ({ restart = false, preferredId }: LoadOptions = {}) => {
      if (!mountedRef.current || cloningRef.current || deletingRef.current) return;
      stopPolling();
      if (restart) pollAttemptsRef.current = 0;
      if (preferredId !== undefined) preferredVoiceRef.current = preferredId;

      listControllerRef.current?.abort();
      const controller = new AbortController();
      listControllerRef.current = controller;
      const requestId = ++listRequestRef.current;
      setListing(true);

      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, LIST_TIMEOUT_MS);

      let shouldPoll = false;
      try {
        const response = await fetch("/api/voices", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(await readErrorMessage(response));
        const payload = parseVoicesPayload(await response.json());
        if (!payload) throw new Error("声音列表格式异常，请检查后端运行状态。");
        if (!mountedRef.current || requestId !== listRequestRef.current) return;

        const { voices: nextVoices, warning } = payload;
        setVoices(nextVoices);
        setSelectedId((current) => chooseVoiceId(nextVoices, current, preferredVoiceRef.current));

        const pending = nextVoices.some((voice) => isPending(voice.state));
        if (warning) {
          setVoiceStatus({ text: `${warning} 请稍后点击「刷新声音」。`, error: true });
        } else if (pending && pollAttemptsRef.current >= POLL_LIMIT) {
          setVoiceStatus({ text: "声音仍在准备中，已暂停自动刷新，请稍后点击「刷新声音」。" });
        } else if (pending) {
          setVoiceStatus({ text: "有声音正在准备，将自动更新状态。" });
          shouldPoll = true;
        } else if (!nextVoices.some((voice) => voice.state === "trained")) {
          setVoiceStatus({
            text: nextVoices.length ? "暂无可用声音，请重新创建模型。" : "请先在上方创建模型。",
          });
        } else {
          setVoiceStatus(null);
        }
      } catch (error) {
        if (mountedRef.current && requestId === listRequestRef.current) {
          if (timedOut) {
            setVoiceStatus({ text: "刷新声音超时，请检查服务是否正常运行。", error: true });
          } else if (!isAbortError(error)) {
            setVoiceStatus({
              text: `${toErrorMessage(error)} 可点击「刷新声音」重试。`,
              error: true,
            });
          }
        }
      } finally {
        clearTimeout(timer);
        if (requestId === listRequestRef.current) {
          listControllerRef.current = null;
          if (mountedRef.current) setListing(false);
          if (shouldPoll && mountedRef.current) {
            pollTimerRef.current = setTimeout(() => {
              pollTimerRef.current = null;
              pollAttemptsRef.current += 1;
              void loadVoices();
            }, POLL_INTERVAL_MS);
          }
        }
      }
    },
    [stopPolling],
  );

  useEffect(() => {
    mountedRef.current = true;
    void loadVoices({ restart: true });
    return () => {
      mountedRef.current = false;
      stopPolling();
      listControllerRef.current?.abort();
      cloneControllerRef.current?.abort();
      speechControllerRef.current?.abort();
      deleteControllerRef.current?.abort();
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, [loadVoices, stopPolling]);

  useEffect(() => {
    if (workspace === "clone" && (cloning || creationError)) {
      progressRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [cloning, creationError, workspace]);

  useEffect(() => {
    const handlePageHide = () => {
      stopPolling();
      listControllerRef.current?.abort();
      cloneControllerRef.current?.abort();
      speechControllerRef.current?.abort();
      deleteControllerRef.current?.abort();
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
        setAudioUrl(null);
      }
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => window.removeEventListener("pagehide", handlePageHide);
  }, [stopPolling]);

  function resetFile() {
    fileProbeRef.current += 1;
    setFile(null);
    setFileDuration(null);
    setFileStatus(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0] ?? null;
    const probeId = ++fileProbeRef.current;
    setCloneStatus(null);
    setFileStatus(null);
    setFileDuration(null);

    if (!next) {
      setFile(null);
      return;
    }

    const format = audioFormatFromFilename(next.name);
    if (!format) {
      resetFile();
      setFileStatus({ text: "仅支持 MP3 和 WAV 格式，请重新选择。", error: true });
      return;
    }
    if (next.size === 0) {
      resetFile();
      setFileStatus({ text: "音频文件不能为空。", error: true });
      return;
    }
    if (next.size > MAX_AUDIO_BYTES) {
      resetFile();
      setFileStatus({ text: "音频文件不能超过 50 MiB。", error: true });
      return;
    }

    setFile(next);
    try {
      const duration = readAudioDuration(new Uint8Array(await next.arrayBuffer()), format);
      if (probeId !== fileProbeRef.current) return;
      setFileDuration(duration);
      if (duration !== null && isDurationOutOfRange(duration)) {
        setFileStatus({ text: durationMessage(duration), error: true });
      }
    } catch {
      // 无法解析时交给服务端校验，避免误拦截有效文件。
    }
  }

  function handleReset() {
    if (cloningRef.current) return;
    setName("");
    setCloneStatus(null);
    resetFile();
  }

  async function handleClone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitClone();
  }

  async function submitClone() {
    if (cloningRef.current) return;

    const normalizedName = normalizeVoiceName(name);
    const nameError = validateVoiceName(name);
    if (nameError) {
      setCloneStatus({ text: nameError, error: true });
      return;
    }
    if (hasDuplicateVoiceName(name, voices)) {
      setCloneStatus({ text: DUPLICATE_NAME_MESSAGE, error: true });
      return;
    }
    if (!file) {
      setCloneStatus({ text: "请选择 1 个 MP3 或 WAV 音频文件。", error: true });
      return;
    }
    const format = audioFormatFromFilename(file.name);
    if (!format) {
      setCloneStatus({ text: "仅支持 MP3 和 WAV 格式，请重新选择。", error: true });
      return;
    }
    if (file.size === 0) {
      setCloneStatus({ text: "音频文件不能为空。", error: true });
      return;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      setCloneStatus({ text: "音频文件不能超过 50 MiB。", error: true });
      return;
    }

    let duration: number | null = null;
    cloningRef.current = true;
    try {
      duration = readAudioDuration(new Uint8Array(await file.arrayBuffer()), format);
    } catch {
      // 浏览器无法读取时交给服务端校验，避免误拦截有效文件。
    }
    if (duration !== null && isDurationOutOfRange(duration)) {
      cloningRef.current = false;
      setCloneStatus({ text: durationMessage(duration), error: true });
      return;
    }

    setCreatedId(null);
    setCreationError(null);
    setCloning(true);
    setModelPage(0);
    setCloneStatus(null);
    stopPolling();
    pollAttemptsRef.current = 0;
    listRequestRef.current += 1;
    listControllerRef.current?.abort();
    listControllerRef.current = null;
    setListing(false);
    setCloneStatus({ text: "正在创建模型，请稍候…" });

    const controller = new AbortController();
    cloneControllerRef.current = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    let newVoiceId: string | null = null;
    try {
      const body = new FormData();
      body.append("name", normalizedName);
      body.append("audio", file);
      const response = await fetch("/api/voices", {
        method: "POST",
        body,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await readErrorMessage(response));
      const created = parseVoice(await response.json());
      if (!created) {
        throw new Error("无法确认模型创建结果，请先到 Fish Audio 检查，避免重复克隆。");
      }
      if (!mountedRef.current) return;

      newVoiceId = created.id;
      setVoices((previous) => [...previous.filter((voice) => voice.id !== created.id), created]);
      preferredVoiceRef.current = created.id;
      setSelectedId(created.id);
      if (created.state !== "failed") {
        setCreatedId(created.id);
        setName("");
        resetFile();
      }
      setCloneStatus(
        created.state === "trained"
          ? { text: "模型已创建，并已选中。" }
          : created.state === "failed"
            ? { text: "声音克隆失败，请检查参考音频。", error: true }
            : { text: "模型已创建，正在准备使用。" },
      );
    } catch (error) {
      if (!mountedRef.current) return;
      if (timedOut) {
        const message = "请求超时，创建结果可能未确认，请先到 Fish Audio 检查，避免重复克隆。";
        setCloneStatus({ text: message, error: true });
        setCreationError(message);
      } else if (!isAbortError(error)) {
        const message = toErrorMessage(error);
        setCloneStatus({ text: message, error: true });
        setCreationError(message);
      }
    } finally {
      clearTimeout(timer);
      if (cloneControllerRef.current === controller) cloneControllerRef.current = null;
      cloningRef.current = false;
      if (mountedRef.current) setCloning(false);
    }

    if (newVoiceId && mountedRef.current) {
      await loadVoices({ restart: true, preferredId: newVoiceId });
    }
  }

  async function handleSpeak(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (speechRef.current) return;

    const voice = voices.find((item) => item.id === selectedId);
    const trimmedText = text.trim();
    if (!voice || voice.state !== "trained") {
      setSpeechStatus({ text: "请先选择一个可用声音。", error: true });
      return;
    }
    if (!trimmedText || trimmedText.length > MAX_TEXT_LENGTH) {
      setSpeechStatus({ text: "请输入 1–5,000 字符的朗读文本。", error: true });
      return;
    }

    speechRef.current = true;
    setGenerating(true);
    setSpeechStatus({ text: "正在生成语音，请稍候…" });

    const controller = new AbortController();
    speechControllerRef.current = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice_id: voice.id, text: trimmedText }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await readErrorMessage(response));
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().startsWith("audio/")) {
        throw new Error("服务没有返回音频，请检查后端运行状态。");
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error("服务返回的音频为空，请稍后重试。");
      if (!mountedRef.current) return;

      const nextUrl = URL.createObjectURL(blob);
      const previousUrl = audioUrlRef.current;
      audioUrlRef.current = nextUrl;
      setAudioUrl(nextUrl);
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      setSpeechStatus({ text: "生成完成，可以试听或下载 MP3。" });
    } catch (error) {
      if (!mountedRef.current) return;
      if (timedOut) {
        setSpeechStatus({ text: "请求超时，请检查服务是否正常运行。", error: true });
      } else if (!isAbortError(error)) {
        setSpeechStatus({ text: toErrorMessage(error), error: true });
      }
    } finally {
      clearTimeout(timer);
      if (speechControllerRef.current === controller) speechControllerRef.current = null;
      speechRef.current = false;
      if (mountedRef.current) setGenerating(false);
    }
  }

  function openDeleteDialog(voiceId: string) {
    if (!voiceId) return;
    deleteScrollRef.current = typeof window === "undefined" ? 0 : window.scrollY;
    setSelectedId(voiceId);
    setDeleteOpen(true);
  }

  function restoreScrollPosition() {
    if (typeof window === "undefined") return;
    const top = deleteScrollRef.current;
    const apply = () => {
      const root = document.scrollingElement;
      if (root && Math.abs(root.scrollTop - top) > 1) root.scrollTop = top;
    };
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(apply);
    } else {
      window.setTimeout(apply, 0);
    }
  }

  async function handleDelete() {
    const voice = voices.find((item) => item.id === selectedId);
    if (!voice || deletingRef.current) return;

    deletingRef.current = true;
    setDeleting(true);
    stopPolling();
    pollAttemptsRef.current = 0;
    listRequestRef.current += 1;
    listControllerRef.current?.abort();
    listControllerRef.current = null;
    setListing(false);
    setVoiceStatus({ text: "正在删除声音…" });

    const controller = new AbortController();
    deleteControllerRef.current = controller;
    const voiceId = voice.id;
    try {
      const response = await fetch(`/api/voices/${encodeURIComponent(voiceId)}`, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await readErrorMessage(response));
      // 204 无响应体，不解析 JSON；删除成功后停止轮询。
      if (!mountedRef.current) return;
      const remaining = voices.filter((item) => item.id !== voiceId);
      setVoices(remaining);
      if (createdId === voiceId) setCreatedId(null);
      setSelectedId((previous) =>
        previous === voiceId ? chooseVoiceId(remaining, "", null) : previous,
      );
      if (preferredVoiceRef.current === voiceId) preferredVoiceRef.current = null;
      setVoiceStatus({ text: "模型已删除（本地与 Fish Audio）。" });
    } catch (error) {
      if (mountedRef.current && !isAbortError(error)) {
        setVoiceStatus({ text: toErrorMessage(error), error: true });
      }
    } finally {
      if (deleteControllerRef.current === controller) deleteControllerRef.current = null;
      deletingRef.current = false;
      if (mountedRef.current) setDeleting(false);
      restoreScrollPosition();
    }
  }

  function scrollToForm() {
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function startNewModel() {
    if (cloningRef.current) return;
    setCreatedId(null);
    setCreationError(null);
    setName("");
    setCloneStatus(null);
    resetFile();
    window.requestAnimationFrame(scrollToForm);
  }

  function backToEdit() {
    setCreatedId(null);
    setCreationError(null);
    window.requestAnimationFrame(scrollToForm);
  }

  function useModel(id: string) {
    setSelectedId(id);
    setWorkspace("tts");
  }

  return (
    <main className="min-h-screen">
      <header className="border-b">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:px-6 lg:px-8">
          <AudioLines aria-hidden="true" className="size-6 text-primary" />
          <span className="font-semibold text-card-foreground">AI 声音克隆工作室</span>
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-4 pb-12 sm:px-6 lg:px-8">
        <h1 className="pt-6 text-2xl font-semibold tracking-tight text-card-foreground sm:text-3xl">
          创造属于你的专属声音
        </h1>
        <nav aria-label="工作区" className="my-5 flex flex-wrap gap-1 border-b pb-3">
          <button onClick={() => setWorkspace("clone")} aria-pressed={workspace === "clone"} className="workspace-tab">
            <Upload className="size-4" />
            声音克隆
          </button>
          <button onClick={() => setWorkspace("tts")} aria-pressed={workspace === "tts"} className="workspace-tab">
            <AudioLines className="size-4" />
            文本转语音
          </button>
        </nav>

        {workspace === "clone" ? (
          <div className="space-y-5">
            {voiceStatus && (
              <div className="rounded-lg border bg-muted/50 p-4">
                <StatusText message={voiceStatus} />
              </div>
            )}

            {/* Clone Form */}
            <div ref={formRef} className="studio-panel scroll-mt-4">
              <div className="flex items-center gap-3 mb-6">
                <div className="rounded-lg bg-muted p-2">
                  <Upload className="w-6 h-6 text-primary" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold text-card-foreground">克隆新声音</h2>
                  <p className="text-muted-foreground text-sm">上传 30-90 秒的高质量音频样本</p>
                </div>
              </div>

              <form onSubmit={handleClone} className="grid gap-5 md:grid-cols-2 md:gap-x-8">
                <div className="min-w-0 md:row-span-2">
                  <Label htmlFor="audio-file" className="text-foreground font-medium mb-2 block">
                    音频文件
                  </Label>
                  <div className="relative">
                    <input
                      ref={fileInputRef}
                      id="audio-file"
                      type="file"
                      accept=".mp3,.wav,audio/mpeg,audio/wav"
                      onChange={handleFileChange}
                      disabled={cloning}
                      className="peer sr-only"
                    />
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      className={cn(
                        "flex min-h-40 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-center peer-focus-visible:outline-2 peer-focus-visible:outline-ring",
                        file
                          ? "border-primary bg-primary/5"
                          : "border-input bg-muted/40 hover:border-primary hover:bg-muted"
                      )}
                    >
                      {file ? (
                        <>
                          <FileAudio className="w-8 h-8 text-primary" />
                          <div className="text-center">
                            <p className="wrap-anywhere text-card-foreground font-medium">{file.name}</p>
                            <p className="text-muted-foreground text-sm">
                              {formatFileSize(file.size)}
                              {fileDuration !== null ? ` · ${Math.round(fileDuration)} 秒` : ""}
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              resetFile();
                            }}
                            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          >
                            <X className="w-4 h-4 mr-1" />
                            移除
                          </Button>
                        </>
                      ) : (
                        <>
                          <Upload className="w-10 h-10 text-muted-foreground" />
                          <div className="text-center">
                            <p className="text-card-foreground font-medium">点击上传音频</p>
                            <p className="text-muted-foreground text-sm">支持 MP3、WAV 格式，最大 50 MB</p>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                  {fileStatus && (
                    <div className="mt-3">
                      <StatusText message={fileStatus} />
                    </div>
                  )}
                </div>

                <div>
                  <Label htmlFor="voice-name" className="text-foreground font-medium mb-2 block">
                    声音名称
                  </Label>
                  <Input
                    id="voice-name"
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setCloneStatus(null);
                    }}
                    placeholder="例如：张三的声音"
                    maxLength={VOICE_NAME_MAX_LENGTH}
                    disabled={cloning}
                    className="h-11 bg-background"
                  />
                  <p className={cn(
                    "text-xs mt-2",
                    nameHint ? "text-destructive" : "text-muted-foreground"
                  )}>
                    {nameHint ?? `${name.length}/${VOICE_NAME_MAX_LENGTH} 字符`}
                  </p>
                </div>

                <div className="flex gap-3">
                  <Button
                    type="submit"
                    disabled={cloning || !name.trim() || !file}
                    className="flex-1 h-11 font-semibold"
                  >
                    {cloning ? (
                      <>
                        <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                        正在克隆中...
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-5 h-5 mr-2" />
                        开始克隆
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleReset}
                    disabled={cloning}
                    className="h-11 px-5"
                  >
                    重置
                  </Button>
                </div>

                {!showCreationProgress && cloneStatus && (
                  <div
                    className={cn(
                      "rounded-lg border p-4 md:col-span-2",
                      cloneStatus.error
                        ? "bg-destructive/5 border-destructive/30"
                        : "bg-muted/50 border-border"
                    )}
                  >
                    <StatusText message={cloneStatus} />
                  </div>
                )}
              </form>
            </div>

            {/* Creation Progress */}
            {showCreationProgress && (
              <div ref={progressRef} className="studio-panel scroll-mt-4">
                <h3 className="text-xl font-semibold text-card-foreground mb-4">模型创建进度</h3>
                {cloning ? (
                  <div className="rounded-lg bg-muted/50 border border-border p-6">
                    <div className="flex items-center gap-3 mb-3">
                      <Loader2 className="w-5 h-5 text-primary animate-spin" />
                      <span className="text-foreground font-medium">正在创建模型…</span>
                    </div>
                    <p className="text-muted-foreground text-sm">正在上传音频并创建模型，请稍候。</p>
                    <div className="mt-4 h-2 bg-muted rounded-full overflow-hidden">
                      <div className="h-full w-1/2 bg-primary rounded-full animate-pulse" />
                    </div>
                  </div>
                ) : createdVoice ? (
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-6">
                    <div className="flex items-center gap-3 mb-3">
                      <CheckCircle2 className="w-5 h-5 text-emerald-800 dark:text-emerald-300" />
                      <span className="text-emerald-800 dark:text-emerald-300 font-medium">创建成功</span>
                    </div>
                    <p className="text-muted-foreground text-sm">
                      {createdVoice.state === "trained"
                        ? "模型训练完成！"
                        : "模型已创建，正在训练，状态会自动更新。"}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="rounded-lg bg-destructive/5 border border-destructive/30 p-6">
                      <div className="flex items-center gap-3 mb-3">
                        <CircleAlert className="w-5 h-5 text-destructive" />
                        <span className="text-destructive font-medium">创建失败</span>
                      </div>
                      <p className="text-muted-foreground text-sm">{creationError}</p>
                    </div>
                    <div className="mt-4 flex flex-wrap justify-center gap-3">
                      <Button
                        type="button"
                        onClick={() => void submitClone()}
                        disabled={cloning || !file || !name.trim()}
                        className="h-10 px-5"
                      >
                        重试创建
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={backToEdit}
                        className="h-10 px-5"
                      >
                        返回修改
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Models Grid */}
            <div className="studio-panel">
              <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="rounded-lg bg-muted p-2">
                    <FileAudio className="w-6 h-6 text-primary" />
                  </div>
                  <div>
                    <h2 className="text-xl font-semibold text-card-foreground">我的声音模型</h2>
                    <p className="text-muted-foreground text-sm">共 {voices.length} 个模型</p>
                  </div>
                </div>
                <Button
                  onClick={() => void loadVoices({ restart: true })}
                  disabled={listing || cloning || deleting}
                  variant="ghost"
                  className="text-foreground hover:bg-accent"
                >
                  <RefreshCw className={cn("w-4 h-4 mr-2", listing && "animate-spin")} />
                  刷新
                </Button>
              </div>

              {voices.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed bg-muted/30 px-4 py-8 text-center">
                  <AudioLines className="size-8 text-muted-foreground mb-4" />
                  <p className="text-muted-foreground text-lg mb-6">还没有模型</p>
                  <Button
                    type="button"
                    onClick={startNewModel}
                    disabled={cloning}
                    className="h-10 bg-secondary px-5 text-secondary-foreground hover:bg-accent"
                  >
                    创建第一个模型
                  </Button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {pageVoices.map((voice) => (
                      <ModelCard
                        key={voice.id}
                        voice={voice}
                        onUse={() => useModel(voice.id)}
                        onDelete={() => openDeleteDialog(voice.id)}
                      />
                    ))}
                  </div>

                  {pageCount > 1 && (
                    <div className="flex items-center justify-center gap-4 mt-8">
                      <Button
                        onClick={() => setModelPage(Math.max(0, safePage - 1))}
                        disabled={safePage === 0}
                        variant="ghost"
                        className="text-foreground hover:bg-accent"
                      >
                        <ChevronLeft className="w-4 h-4 mr-1" />
                        上一页
                      </Button>
                      <span className="text-foreground">
                        {safePage + 1} / {pageCount}
                      </span>
                      <Button
                        onClick={() => setModelPage(Math.min(pageCount - 1, safePage + 1))}
                        disabled={safePage >= pageCount - 1}
                        variant="ghost"
                        className="text-foreground hover:bg-accent"
                      >
                        下一页
                        <ChevronRight className="w-4 h-4 ml-1" />
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          /* TTS Section */
          <div className="studio-panel max-w-3xl">
            <div className="flex items-center gap-3 mb-6">
              <div className="rounded-lg bg-muted p-2">
                <AudioLines className="w-6 h-6 text-primary" />
              </div>
              <div>
                <h2 className="text-xl font-semibold text-card-foreground">文本转语音</h2>
                <p className="text-muted-foreground text-sm">选择声音模型，输入文本生成语音</p>
              </div>
            </div>

            <div className="space-y-6">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label htmlFor="voice-select" className="text-foreground font-medium">
                    选择声音
                  </Label>
                  <Button
                    onClick={() => void loadVoices({ restart: true })}
                    disabled={listing}
                    variant="ghost"
                    size="sm"
                    className="text-foreground hover:bg-accent"
                  >
                    <RefreshCw className={cn("w-3 h-3 mr-1", listing && "animate-spin")} />
                    刷新
                  </Button>
                </div>
                <Select
                  value={selectedId}
                  onValueChange={(value) => {
                    preferredVoiceRef.current = null;
                    setSelectedId(value);
                  }}
                  disabled={voices.length === 0}
                >
                  <SelectTrigger
                    id="voice-select"
                    className="h-11 min-w-0 bg-background [&_[data-slot=select-value]]:truncate"
                  >
                    <SelectValue placeholder="请选择一个声音模型" />
                  </SelectTrigger>
                  <SelectContent className="max-w-[var(--radix-select-trigger-width)] border-border bg-popover text-popover-foreground">
                    {voices.map((voice) => (
                      <SelectItem
                        key={voice.id}
                        value={voice.id}
                        className="wrap-anywhere text-popover-foreground focus:bg-accent"
                      >
                        {voice.name} ({STATE_LABELS[voice.state]})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {selectedVoice && (
                  <div className="mt-3 flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">状态:</span>
                    <Badge
                      className={cn(
                        "border",
                        STATE_STYLES[selectedVoice.state]
                      )}
                    >
                      {STATE_LABELS[selectedVoice.state]}
                    </Badge>
                  </div>
                )}

                {voiceStatus && (
                  <div className="mt-3">
                    <StatusText message={voiceStatus} />
                  </div>
                )}
              </div>

              <form onSubmit={handleSpeak} className="space-y-6">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <Label htmlFor="speech-text" className="text-foreground font-medium">
                      输入文本
                    </Label>
                    <span className="text-xs text-muted-foreground">
                      {text.length}/{MAX_TEXT_LENGTH}
                    </span>
                  </div>
                  <Textarea
                    id="speech-text"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="在这里输入要转换的文本..."
                    rows={8}
                    disabled={generating}
                    maxLength={MAX_TEXT_LENGTH}
                    className="min-h-44 resize-y bg-background"
                  />
                </div>

                <Button
                  type="submit"
                  disabled={generating || !selectedVoice || selectedVoice.state !== "trained" || !text.trim()}
                  className="w-full h-11 font-semibold"
                >
                  {generating ? (
                    <>
                      <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                      生成中...
                    </>
                  ) : (
                    <>
                      <AudioLines className="w-5 h-5 mr-2" />
                      生成语音
                    </>
                  )}
                </Button>

                {speechStatus && (
                  <div
                    className={cn(
                      "p-4 rounded-xl border",
                      speechStatus.error
                        ? "bg-destructive/5 border-destructive/30"
                        : "bg-muted/50 border-border"
                    )}
                  >
                    <StatusText message={speechStatus} />
                  </div>
                )}
              </form>

              {audioUrl && (
                <div className="space-y-4 rounded-lg border bg-muted/40 p-4">
                  <div className="flex items-center gap-3 mb-4">
                    <Volume2 className="w-5 h-5 text-primary" />
                    <span className="text-foreground font-medium">生成的语音</span>
                  </div>
                  <audio
                    controls
                    src={audioUrl}
                    className="w-full"
                    onError={() =>
                      setSpeechStatus({
                        text: "音频无法播放，请重新生成。",
                        error: true,
                      })
                    }
                  />
                  <Button
                    asChild
                    className="h-10 bg-secondary text-secondary-foreground hover:bg-accent"
                  >
                    <a href={audioUrl} download="speech.mp3">
                      <Download className="w-4 h-4 mr-2" />
                      下载 MP3
                    </a>
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          setDeleteOpen(open);
          if (!open) restoreScrollPosition();
        }}
      >
        <AlertDialogContent className="border-border bg-popover text-popover-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-card-foreground">删除声音模型</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere text-muted-foreground">
              {selectedVoice && <strong className="block text-foreground">{selectedVoice.name}</strong>}
              此操作将同时删除本地记录和 Fish Audio 上的私有声音，无法恢复。确定要继续吗？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-input bg-background hover:bg-accent">
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleDelete()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
