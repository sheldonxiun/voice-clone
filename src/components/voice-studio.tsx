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

const STATE_STYLES: Record<VoiceState, { bg: string; text: string; border: string }> = {
  created: {
    bg: "bg-gradient-to-r from-amber-500/20 to-orange-500/20",
    text: "text-amber-200",
    border: "border-amber-500/30"
  },
  training: {
    bg: "bg-gradient-to-r from-blue-500/20 to-cyan-500/20",
    text: "text-blue-200",
    border: "border-blue-500/30"
  },
  trained: {
    bg: "bg-gradient-to-r from-emerald-500/20 to-teal-500/20",
    text: "text-emerald-200",
    border: "border-emerald-500/30"
  },
  failed: {
    bg: "bg-gradient-to-r from-red-500/20 to-pink-500/20",
    text: "text-red-200",
    border: "border-red-500/30"
  },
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
        message.error ? "text-red-300" : "text-purple-200"
      )}
    >
      {message.text}
    </p>
  );
}

function StepHeader({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-6">
      <h3 className="text-xl font-semibold text-white">{title}</h3>
      <p className="mt-2 text-sm text-purple-200/70">{description}</p>
    </div>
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
    <div className="group relative bg-white/5 backdrop-blur-sm rounded-2xl border border-white/10 p-6 hover:bg-white/10 hover:border-white/20 transition-all duration-300">
      <div className="flex items-start justify-between mb-4">
        <div className="flex-1 min-w-0">
          <h3 className="text-lg font-semibold text-white truncate mb-2">
            {voice.name}
          </h3>
          <Badge
            className={cn(
              "border",
              STATE_STYLES[voice.state].bg,
              STATE_STYLES[voice.state].text,
              STATE_STYLES[voice.state].border
            )}
          >
            {STATE_LABELS[voice.state]}
          </Badge>
        </div>
      </div>

      {createdAt && (
        <p className="text-xs text-purple-300/60 mb-4">
          创建于 {createdAt}
        </p>
      )}

      <div className="flex gap-2">
        {voice.state === "trained" && (
          <Button
            onClick={onUse}
            size="sm"
            className="flex-1 bg-gradient-to-r from-purple-500/20 to-pink-500/20 border border-purple-500/30 text-purple-200 hover:from-purple-500/30 hover:to-pink-500/30"
          >
            使用此模型
          </Button>
        )}
        <Button
          aria-label={`删除模型 ${voice.name}`}
          onClick={onDelete}
          size="sm"
          variant="ghost"
          className="text-red-300 hover:text-red-200 hover:bg-red-500/10"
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
    <main className="min-h-screen bg-gradient-to-br from-slate-900 via-purple-900 to-slate-900 relative overflow-hidden">
      {/* Animated background elements */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 -left-48 w-96 h-96 bg-purple-500/20 rounded-full blur-3xl animate-pulse" />
        <div className="absolute bottom-1/4 -right-48 w-96 h-96 bg-blue-500/20 rounded-full blur-3xl animate-pulse delay-700" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-pink-500/10 rounded-full blur-3xl animate-pulse delay-1000" />
      </div>

      <div className="relative z-10 container mx-auto px-4 py-12 max-w-7xl">
        {/* Hero Section */}
        <div className="text-center mb-16 space-y-6">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-purple-500/10 backdrop-blur-sm border border-purple-500/20 mb-4">
            <Sparkles className="w-4 h-4 text-purple-300" />
            <span className="text-sm text-purple-200 font-medium">AI 声音克隆工作室</span>
          </div>

          <h1 className="text-5xl md:text-6xl font-bold bg-gradient-to-r from-purple-200 via-pink-200 to-blue-200 bg-clip-text text-transparent leading-tight">
            创造属于你的
            <br />
            专属声音
          </h1>

          <p className="text-xl text-purple-200/80 max-w-2xl mx-auto">
            使用先进的 AI 技术，只需一段音频即可克隆任何声音
          </p>
        </div>

        {/* View Toggle */}
        <div className="flex justify-center mb-12">
          <div className="inline-flex p-1 rounded-2xl bg-white/5 backdrop-blur-md border border-white/10">
            <button
              onClick={() => setWorkspace("clone")}
              className={cn(
                "px-8 py-3 rounded-xl font-medium transition-all duration-300",
                workspace === "clone"
                  ? "bg-gradient-to-r from-purple-500 to-pink-500 text-white shadow-lg shadow-purple-500/50"
                  : "text-purple-200 hover:text-white"
              )}
            >
              <Upload className="w-4 h-4 inline-block mr-2" />
              声音克隆
            </button>
            <button
              onClick={() => setWorkspace("tts")}
              className={cn(
                "px-8 py-3 rounded-xl font-medium transition-all duration-300",
                workspace === "tts"
                  ? "bg-gradient-to-r from-purple-500 to-pink-500 text-white shadow-lg shadow-purple-500/50"
                  : "text-purple-200 hover:text-white"
              )}
            >
              <AudioLines className="w-4 h-4 inline-block mr-2" />
              文本转语音
            </button>
          </div>
        </div>

        {/* Main Content */}
        {workspace === "clone" ? (
          <div className="space-y-8">
            {voiceStatus && (
              <div className="bg-white/5 backdrop-blur-xl rounded-2xl border border-white/10 p-4">
                <StatusText message={voiceStatus} />
              </div>
            )}

            {/* Clone Form */}
            <div ref={formRef} className="bg-white/5 backdrop-blur-xl rounded-3xl border border-white/10 p-8 shadow-2xl scroll-mt-4">
              <div className="flex items-center gap-3 mb-6">
                <div className="p-3 rounded-xl bg-gradient-to-br from-purple-500/20 to-pink-500/20 border border-purple-500/30">
                  <Upload className="w-6 h-6 text-purple-300" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold text-white">克隆新声音</h2>
                  <p className="text-purple-200/60 text-sm">上传 30-90 秒的高质量音频样本</p>
                </div>
              </div>

              <form onSubmit={handleClone} className="space-y-6">
                <div>
                  <Label htmlFor="audio-file" className="text-purple-100 font-medium mb-2 block">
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
                      className="hidden"
                    />
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      className={cn(
                        "h-32 rounded-2xl border-2 border-dashed transition-all duration-300 cursor-pointer flex flex-col items-center justify-center gap-3",
                        file
                          ? "border-purple-500/50 bg-purple-500/10"
                          : "border-white/20 bg-white/5 hover:border-purple-500/50 hover:bg-white/10"
                      )}
                    >
                      {file ? (
                        <>
                          <FileAudio className="w-8 h-8 text-purple-300" />
                          <div className="text-center">
                            <p className="text-white font-medium">{file.name}</p>
                            <p className="text-purple-300/60 text-sm">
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
                            className="text-red-300 hover:text-red-200 hover:bg-red-500/10"
                          >
                            <X className="w-4 h-4 mr-1" />
                            移除
                          </Button>
                        </>
                      ) : (
                        <>
                          <Upload className="w-10 h-10 text-purple-300/60" />
                          <div className="text-center">
                            <p className="text-white font-medium">点击上传音频</p>
                            <p className="text-purple-300/60 text-sm">支持 MP3、WAV 格式，最大 50 MB</p>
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
                  <Label htmlFor="voice-name" className="text-purple-100 font-medium mb-2 block">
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
                    className="h-12 bg-white/5 border-white/10 text-white placeholder:text-purple-300/40 focus:border-purple-500/50 focus:ring-purple-500/20"
                  />
                  <p className={cn(
                    "text-xs mt-2",
                    nameHint ? "text-red-300" : "text-purple-300/60"
                  )}>
                    {nameHint ?? `${name.length}/${VOICE_NAME_MAX_LENGTH} 字符`}
                  </p>
                </div>

                <div className="flex gap-3">
                  <Button
                    type="submit"
                    disabled={cloning || !name.trim() || !file}
                    className="flex-1 h-14 text-lg font-semibold rounded-2xl bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 text-white shadow-lg shadow-purple-500/50 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed"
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
                    className="h-14 px-6 rounded-2xl bg-white/10 border-white/20 text-white hover:bg-white/20"
                  >
                    重置
                  </Button>
                </div>

                {!showCreationProgress && cloneStatus && (
                  <div
                    className={cn(
                      "p-4 rounded-xl border backdrop-blur-sm transition-all duration-300",
                      cloneStatus.error
                        ? "bg-red-500/10 border-red-500/30"
                        : "bg-purple-500/10 border-purple-500/30"
                    )}
                  >
                    <StatusText message={cloneStatus} />
                  </div>
                )}
              </form>
            </div>

            {/* Creation Progress */}
            {showCreationProgress && (
              <div ref={progressRef} className="bg-white/5 backdrop-blur-xl rounded-3xl border border-white/10 p-8 shadow-2xl scroll-mt-4">
                <h3 className="text-xl font-semibold text-white mb-4">模型创建进度</h3>
                {cloning ? (
                  <div className="rounded-2xl bg-blue-500/10 border border-blue-500/30 p-6">
                    <div className="flex items-center gap-3 mb-3">
                      <Loader2 className="w-5 h-5 text-blue-300 animate-spin" />
                      <span className="text-blue-200 font-medium">正在创建模型…</span>
                    </div>
                    <p className="text-purple-200/70 text-sm">正在上传音频并创建模型，请稍候。</p>
                    <div className="mt-4 h-2 bg-blue-900/30 rounded-full overflow-hidden">
                      <div className="h-full w-1/2 bg-gradient-to-r from-blue-400 to-cyan-400 rounded-full animate-pulse" />
                    </div>
                  </div>
                ) : createdVoice ? (
                  <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-6">
                    <div className="flex items-center gap-3 mb-3">
                      <CheckCircle2 className="w-5 h-5 text-emerald-300" />
                      <span className="text-emerald-200 font-medium">创建成功</span>
                    </div>
                    <p className="text-purple-200/70 text-sm">
                      {createdVoice.state === "trained"
                        ? "模型训练完成！"
                        : "模型已创建，正在训练，状态会自动更新。"}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="rounded-2xl bg-red-500/10 border border-red-500/30 p-6">
                      <div className="flex items-center gap-3 mb-3">
                        <CircleAlert className="w-5 h-5 text-red-300" />
                        <span className="text-red-200 font-medium">创建失败</span>
                      </div>
                      <p className="text-purple-200/70 text-sm">{creationError}</p>
                    </div>
                    <div className="mt-4 flex flex-wrap justify-center gap-3">
                      <Button
                        type="button"
                        onClick={() => void submitClone()}
                        disabled={cloning || !file || !name.trim()}
                        className="h-10 rounded-xl bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 text-white px-6"
                      >
                        重试创建
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={backToEdit}
                        className="h-10 rounded-xl bg-white/10 border-white/20 text-white hover:bg-white/20 px-6"
                      >
                        返回修改
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Models Grid */}
            <div className="bg-white/5 backdrop-blur-xl rounded-3xl border border-white/10 p-8 shadow-2xl">
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <div className="p-3 rounded-xl bg-gradient-to-br from-blue-500/20 to-cyan-500/20 border border-blue-500/30">
                    <FileAudio className="w-6 h-6 text-blue-300" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-bold text-white">我的声音模型</h2>
                    <p className="text-purple-200/60 text-sm">共 {voices.length} 个模型</p>
                  </div>
                </div>
                <Button
                  onClick={() => void loadVoices({ restart: true })}
                  disabled={listing || cloning || deleting}
                  variant="ghost"
                  className="text-purple-200 hover:text-white hover:bg-white/10"
                >
                  <RefreshCw className={cn("w-4 h-4 mr-2", listing && "animate-spin")} />
                  刷新
                </Button>
              </div>

              {voices.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <AudioLines className="w-16 h-16 text-purple-300/40 mb-4" />
                  <p className="text-purple-200/60 text-lg mb-6">还没有模型</p>
                  <Button
                    type="button"
                    onClick={startNewModel}
                    disabled={cloning}
                    className="h-12 rounded-xl bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 text-white px-8"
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
                        className="text-purple-200 hover:text-white hover:bg-white/10"
                      >
                        <ChevronLeft className="w-4 h-4 mr-1" />
                        上一页
                      </Button>
                      <span className="text-purple-200">
                        {safePage + 1} / {pageCount}
                      </span>
                      <Button
                        onClick={() => setModelPage(Math.min(pageCount - 1, safePage + 1))}
                        disabled={safePage >= pageCount - 1}
                        variant="ghost"
                        className="text-purple-200 hover:text-white hover:bg-white/10"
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
          <div className="bg-white/5 backdrop-blur-xl rounded-3xl border border-white/10 p-8 shadow-2xl max-w-4xl mx-auto">
            <div className="flex items-center gap-3 mb-6">
              <div className="p-3 rounded-xl bg-gradient-to-br from-blue-500/20 to-cyan-500/20 border border-blue-500/30">
                <AudioLines className="w-6 h-6 text-blue-300" />
              </div>
              <div>
                <h2 className="text-2xl font-bold text-white">文本转语音</h2>
                <p className="text-purple-200/60 text-sm">选择声音模型，输入文本生成语音</p>
              </div>
            </div>

            <div className="space-y-6">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label htmlFor="voice-select" className="text-purple-100 font-medium">
                    选择声音
                  </Label>
                  <Button
                    onClick={() => void loadVoices({ restart: true })}
                    disabled={listing}
                    variant="ghost"
                    size="sm"
                    className="text-purple-200 hover:text-white hover:bg-white/10"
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
                    className="h-12 bg-white/5 border-white/10 text-white focus:border-purple-500/50 focus:ring-purple-500/20"
                  >
                    <SelectValue placeholder="请选择一个声音模型" />
                  </SelectTrigger>
                  <SelectContent className="bg-slate-800 border-white/10">
                    {voices.map((voice) => (
                      <SelectItem
                        key={voice.id}
                        value={voice.id}
                        className="text-white hover:bg-white/10"
                      >
                        {voice.name} ({STATE_LABELS[voice.state]})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {selectedVoice && (
                  <div className="mt-3 flex items-center gap-2">
                    <span className="text-sm text-purple-200/60">状态:</span>
                    <Badge
                      className={cn(
                        "border",
                        STATE_STYLES[selectedVoice.state].bg,
                        STATE_STYLES[selectedVoice.state].text,
                        STATE_STYLES[selectedVoice.state].border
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
                    <Label htmlFor="speech-text" className="text-purple-100 font-medium">
                      输入文本
                    </Label>
                    <span className="text-xs text-purple-300/60">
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
                    className="resize-none bg-white/5 border-white/10 text-white placeholder:text-purple-300/40 focus:border-purple-500/50 focus:ring-purple-500/20"
                  />
                </div>

                <Button
                  type="submit"
                  disabled={generating || !selectedVoice || selectedVoice.state !== "trained" || !text.trim()}
                  className="w-full h-14 text-lg font-semibold rounded-2xl bg-gradient-to-r from-blue-500 to-cyan-500 hover:from-blue-600 hover:to-cyan-600 text-white shadow-lg shadow-blue-500/50 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed"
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
                      "p-4 rounded-xl border backdrop-blur-sm transition-all duration-300",
                      speechStatus.error
                        ? "bg-red-500/10 border-red-500/30"
                        : "bg-blue-500/10 border-blue-500/30"
                    )}
                  >
                    <StatusText message={speechStatus} />
                  </div>
                )}
              </form>

              {audioUrl && (
                <div className="p-6 rounded-2xl bg-gradient-to-br from-purple-500/10 to-pink-500/10 border border-purple-500/30 space-y-4">
                  <div className="flex items-center gap-3 mb-4">
                    <Volume2 className="w-5 h-5 text-purple-300" />
                    <span className="text-purple-100 font-medium">生成的语音</span>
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
                    className="w-full h-12 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20"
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
        <AlertDialogContent className="bg-slate-800 border-white/10">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">删除声音模型</AlertDialogTitle>
            <AlertDialogDescription className="text-purple-200/60">
              此操作将同时删除本地记录和 Fish Audio 上的私有声音，无法恢复。确定要继续吗？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-white/10 text-white hover:bg-white/20 border-white/10">
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleDelete()}
              className="bg-gradient-to-r from-red-500 to-pink-500 text-white hover:from-red-600 hover:to-pink-600"
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
