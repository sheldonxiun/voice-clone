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
  training: "准备中",
  trained: "可用",
  failed: "克隆失败",
};

const STATE_BADGE_CLASS: Record<VoiceState, string> = {
  created: "border-transparent bg-[#fff7e6] text-[#ad6800]",
  training: "border-transparent bg-[#fff7e6] text-[#ad6800]",
  trained: "border-transparent bg-[#f0fbf5] text-[#1f8f5f]",
  failed: "border-transparent bg-[#fff1f0] text-[#cf1322]",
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
  const rounded = Math.round(duration);
  return rounded < MIN_AUDIO_DURATION_SECONDS || rounded > MAX_AUDIO_DURATION_SECONDS;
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

function StatusText({ message }: { message: StatusMessage | null }) {
  if (!message) return null;
  return (
    <p
      aria-live="polite"
      className={cn("text-[13px]", message.error ? "text-[#d4380d]" : "text-[#8c8c8c]")}
    >
      {message.text}
    </p>
  );
}

function StepHeader({ title, description }: { title: string; description: string }) {
  return (
    <div>
      <h2 className="text-base font-semibold leading-6 text-[#1f1f1f]">{title}</h2>
      <p className="mt-1 text-[13px] leading-5 text-[#8c8c8c]">{description}</p>
    </div>
  );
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
    <div className="flex h-full flex-col rounded-lg border border-[#e8e8e8] bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#f3f0ff] text-[#6d5dfc]">
            <AudioLines className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-[#1f1f1f]">{voice.name}</p>
            <p className="mt-1 text-xs text-[#9a9a9a]">
              {createdAt ? `创建于 ${createdAt}` : "创建时间未知"}
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label={`删除模型 ${voice.name}`}
          onClick={onDelete}
          className="rounded p-1 text-[#b0b0b0] transition-colors hover:bg-[#fff1f0] hover:text-[#d4380d]"
        >
          <Trash2 className="size-4" />
        </button>
      </div>
      <div className="mt-auto flex items-center justify-between gap-3 pt-4">
        <Badge
          variant="outline"
          className={cn("border-0 px-2 py-0.5", STATE_BADGE_CLASS[voice.state])}
        >
          {STATE_LABELS[voice.state]}
        </Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={voice.state !== "trained"}
          onClick={onUse}
          className="h-8 rounded-md border-[#d9d9d9] bg-white px-3 text-xs shadow-none hover:bg-[#fafafa]"
        >
          使用此模型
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
          setVoiceStatus({ text: `${warning} 请稍后点击“刷新声音”。`, error: true });
        } else if (pending && pollAttemptsRef.current >= POLL_LIMIT) {
          setVoiceStatus({ text: "声音仍在准备中，已暂停自动刷新，请稍后点击“刷新声音”。" });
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
              text: `${toErrorMessage(error)} 可点击“刷新声音”重试。`,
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
    <main className="min-h-screen bg-[#f5f5f5] px-3 py-6 sm:px-4 sm:py-8">
      <div className="mx-auto w-full max-w-[1200px]">
        <header className="text-center">
          <h1 className="bg-gradient-to-r from-[#6d4aff] via-[#7c5cff] to-[#9b6cff] bg-clip-text text-[30px] font-bold tracking-tight text-transparent">
            AI 语音工作室
          </h1>
          <p className="mt-2 text-sm text-[#8c8c8c]">
            使用 Fish Audio 技术，轻松创建您的专属声音模型
          </p>
        </header>

        <div className="mt-6 flex justify-center">
          <div className="flex w-full max-w-[520px] rounded-lg bg-[#f2f2f4] p-1">
            <button
              type="button"
              onClick={() => setWorkspace("clone")}
              className={cn(
                "h-9 flex-1 rounded-md text-sm font-medium transition-colors",
                workspace === "clone"
                  ? "bg-white text-[#1f1f1f] shadow-sm"
                  : "text-[#6b6b6b] hover:text-[#1f1f1f]",
              )}
            >
              声音克隆
            </button>
            <button
              type="button"
              onClick={() => setWorkspace("tts")}
              className={cn(
                "h-9 flex-1 rounded-md text-sm font-medium transition-colors",
                workspace === "tts"
                  ? "bg-white text-[#1f1f1f] shadow-sm"
                  : "text-[#6b6b6b] hover:text-[#1f1f1f]",
              )}
            >
              文本转语音
            </button>
          </div>
        </div>

        {workspace === "clone" ? (
          <div className="mt-5">
            <div className="mt-3">
              <StatusText message={voiceStatus} />
            </div>

            <h2 className="mt-4 text-base font-semibold text-[#1f1f1f]">创建新模型</h2>
            <div
              ref={formRef}
              className="mt-3 scroll-mt-4 overflow-hidden rounded-lg border border-[#e8e8e8] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
            >
              <section className="p-6">
                <StepHeader
                  title="步骤 1：上传音频文件"
                  description="上传一个清晰的音频样本，时长需在 30-90 秒之间"
                />

                <div className="mt-7">
                  <input
                    id="audio-file"
                    ref={fileInputRef}
                    type="file"
                    accept=".mp3,.wav"
                    aria-label="参考音频"
                    className="sr-only"
                    onChange={handleFileChange}
                    disabled={cloning || file !== null}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={cloning || file !== null}
                    className={cn(
                      "flex h-[208px] w-full flex-col items-center justify-center rounded-lg border border-dashed transition-colors",
                      file
                        ? "cursor-default border-[#e5e5e5] bg-[#fafafa]"
                        : "cursor-pointer border-[#d9d9d9] bg-white hover:border-[#bfbfbf] hover:bg-[#fafafa]",
                    )}
                  >
                    <Upload className="mb-4 size-10 text-[#c4c4c4]" strokeWidth={1.4} />
                    <span className="text-[15px] text-[#8c8c8c]">
                      {file ? "已有上传的文件，请先删除后再上传新文件" : "点击上传音频文件"}
                    </span>
                    <span className="mt-2 text-xs text-[#ababab]">
                      仅支持 MP3、WAV 格式 · 时长 30-90 秒 · 最大 50 MB
                    </span>
                  </button>

                  {file ? (
                    <div className="mt-4">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-[#1f8f5f]">
                        <CheckCircle2 className="size-4" strokeWidth={2} />
                        已上传的文件
                      </div>
                      <div className="mt-2 flex items-center gap-3 rounded-md border border-[#c9efdc] bg-[#f2fbf6] px-4 py-3">
                        <FileAudio className="size-6 shrink-0 text-[#1f8f5f]" strokeWidth={1.6} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[#1f1f1f]">
                            {file.name}
                          </p>
                          <p className="mt-0.5 text-xs text-[#7d7d7d]">
                            {formatFileSize(file.size)}
                            {fileDuration !== null ? " · " + Math.round(fileDuration) + " 秒" : ""}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label="移除音频文件"
                          onClick={resetFile}
                          disabled={cloning}
                          className="rounded p-1 text-[#e5484d] transition-colors hover:bg-[#ffe8e8] disabled:opacity-50"
                        >
                          <X className="size-4" />
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-2">
                    <StatusText message={fileStatus} />
                  </div>
                </div>
              </section>

              <section className="border-t border-[#ececec] p-6">
                <StepHeader title="步骤 2：模型信息" description="为您的声音模型提供基本信息" />

                <form className="mt-5 space-y-5" onSubmit={handleClone} aria-busy={cloning}>
                  <div>
                    <div className="flex items-center gap-1">
                      <Label htmlFor="voice-name" className="text-sm font-medium text-[#262626]">
                        模型名称
                      </Label>
                      <span aria-hidden="true" className="text-[13px] text-[#e5484d]">
                        *
                      </span>
                    </div>
                    <Input
                      id="voice-name"
                      value={name}
                      onChange={(event) => {
                        setName(event.target.value);
                        setCloneStatus(null);
                      }}
                      placeholder="给你的声音模型起个名字"
                      disabled={cloning}
                      autoComplete="off"
                      maxLength={VOICE_NAME_MAX_LENGTH}
                      aria-invalid={Boolean(nameHint)}
                      aria-describedby="voice-name-help"
                      className="mt-2 h-10 rounded-md border-[#e5e5e5] bg-white px-3 text-sm shadow-none placeholder:text-[#b3b3b3] focus-visible:border-[#bfbfbf] focus-visible:ring-2 focus-visible:ring-[#ededed] aria-invalid:border-[#e5484d] aria-invalid:ring-[#fde3e3]"
                    />
                    <p
                      id="voice-name-help"
                      className={cn(
                        "mt-2 text-xs",
                        nameHint ? "text-[#d4380d]" : "text-[#9a9a9a]",
                      )}
                    >
                      {nameHint ??
                        "1–100 个字符，用于区分不同的声音模型；名称不能与已有模型重复"}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 pt-1">
                    <Button
                      type="submit"
                      disabled={cloning}
                      className="h-10 rounded-md bg-[#1f1f1f] px-5 text-sm text-white shadow-none hover:bg-[#333333]"
                    >
                      {cloning ? (
                        <>
                          <Loader2 className="animate-spin" />
                          正在创建…
                        </>
                      ) : (
                        "创建模型"
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleReset}
                      disabled={cloning}
                      className="h-10 rounded-md border-[#d9d9d9] bg-white px-5 text-sm text-[#262626] shadow-none hover:bg-[#fafafa]"
                    >
                      重置
                    </Button>
                  </div>
                  {showCreationProgress ? null : <StatusText message={cloneStatus} />}
                </form>
              </section>
            </div>

            <section className="mt-4 rounded-lg border border-[#e8e8e8] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#1f1f1f]">我的模型</h2>
                  <p className="mt-1 text-[13px] text-[#8c8c8c]">
                    管理已创建的模型，可直接用于文本转语音
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadVoices({ restart: true })}
                  disabled={cloning || listing || deleting}
                  className="h-8 rounded-md border-[#e5e5e5] bg-white px-3 text-xs text-[#595959] shadow-none hover:bg-[#fafafa]"
                >
                  <RefreshCw className={cn(listing && "animate-spin")} />
                  刷新
                </Button>
              </div>

              {showCreationProgress ? (
                <div ref={progressRef} className="mt-5 scroll-mt-4">
                  <h3 className="text-sm font-medium text-[#1f1f1f]">模型创建进度</h3>
                  <div className="mt-3">
                  {cloning ? (
                    <div className="rounded-lg border border-[#dbeafe] bg-[#eff6ff] p-5">
                      <div className="flex items-center gap-2 text-sm font-medium text-[#1d4ed8]">
                        <Loader2 className="size-4 animate-spin" />
                        正在创建模型…
                      </div>
                      <p className="mt-2 text-sm text-[#4b5563]">
                        正在上传音频并创建模型，请稍候。
                      </p>
                      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[#dbeafe]">
                        <div className="h-full w-1/2 animate-pulse rounded-full bg-[#3b82f6]" />
                      </div>
                    </div>
                  ) : createdVoice ? (
                    <div className="rounded-lg border border-[#b7ebc9] bg-[#f0fbf4] p-5">
                        <div className="flex items-center gap-2 text-sm font-medium text-[#1f8f5f]">
                          <CheckCircle2 className="size-4" strokeWidth={2} />
                          创建成功
                        </div>
                        <p className="mt-2 text-sm text-[#4b5563]">
                          {createdVoice.state === "trained"
                            ? "模型训练完成！"
                            : "模型已创建，正在训练，状态会自动更新。"}
                        </p>
                      </div>
                  ) : (
                    <>
                      <div className="rounded-lg border border-[#f5c2c7] bg-[#fff1f2] p-5">
                        <div className="flex items-center gap-2 text-sm font-medium text-[#cf1322]">
                          <CircleAlert className="size-4" />
                          创建失败
                        </div>
                        <p className="mt-2 text-sm text-[#4b5563]">{creationError}</p>
                      </div>
                      <div className="mt-4 flex flex-wrap justify-center gap-3">
                        <Button
                          type="button"
                          onClick={() => void submitClone()}
                          disabled={cloning || !file || !name.trim()}
                          className="h-9 rounded-md bg-[#1f1f1f] px-4 text-sm text-white shadow-none hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          重试创建
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={backToEdit}
                          className="h-9 rounded-md border-[#d9d9d9] bg-white px-4 text-sm text-[#262626] shadow-none hover:bg-[#fafafa]"
                        >
                          返回修改
                        </Button>
                      </div>
                    </>
                  )}
                  </div>
                </div>
              ) : null}

              {voices.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <AudioLines className="size-10 text-[#d9d9d9]" />
                  <p className="mt-3 text-sm text-[#8c8c8c]">还没有模型</p>
                  <Button
                    type="button"
                    onClick={startNewModel}
                    disabled={cloning}
                    className="mt-4 h-9 rounded-md bg-[#1f1f1f] px-4 text-sm text-white shadow-none hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    创建第一个模型
                  </Button>
                </div>
              ) : (
                <>
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    {pageVoices.map((voice) => (
                      <ModelCard
                        key={voice.id}
                        voice={voice}
                        onUse={() => useModel(voice.id)}
                        onDelete={() => openDeleteDialog(voice.id)}
                      />
                    ))}
                  </div>
                  <div className="mt-6 flex flex-col items-center gap-3">
                    <p className="text-xs text-[#8c8c8c]">
                      共 {voices.length} 个模型，当前显示第 {pageStart + 1} -{" "}
                      {Math.min(pageStart + MODELS_PER_PAGE, voices.length)} 个
                    </p>
                    {pageCount > 1 ? (
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={safePage === 0}
                          onClick={() => setModelPage(Math.max(0, safePage - 1))}
                          className="h-8 rounded-md border-[#e5e5e5] bg-white px-3 text-xs text-[#595959] shadow-none hover:bg-[#fafafa]"
                        >
                          <ChevronLeft />
                          上一页
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={safePage >= pageCount - 1}
                          onClick={() => setModelPage(Math.min(pageCount - 1, safePage + 1))}
                          className="h-8 rounded-md border-[#e5e5e5] bg-white px-3 text-xs text-[#595959] shadow-none hover:bg-[#fafafa]"
                        >
                          下一页
                          <ChevronRight />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </>
              )}
            </section>
          </div>
        ) : (
          <section className="mt-6 rounded-lg border border-[#e8e8e8] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#1f1f1f]">文本转语音</h2>
                <p className="mt-1 text-[13px] text-[#8c8c8c]">
                  选择已就绪的模型声音，输入文字后生成 MP3
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadVoices({ restart: true })}
                disabled={cloning || listing || deleting}
                className="h-8 rounded-md border-[#e5e5e5] bg-white px-3 text-xs text-[#595959] shadow-none hover:bg-[#fafafa]"
              >
                <RefreshCw className={cn(listing && "animate-spin")} />
                刷新
              </Button>
            </div>

            <div className="mt-5">
              <Label htmlFor="voice-select" className="text-sm font-medium text-[#262626]">
                声音列表
              </Label>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <Select
                  value={selectedId}
                  onValueChange={(value) => {
                    preferredVoiceRef.current = null;
                    setSelectedId(value);
                  }}
                  disabled={voices.length === 0 || deleting}
                >
                  <SelectTrigger
                    id="voice-select"
                    className="h-10 w-full rounded-md border-[#e5e5e5] bg-white text-sm shadow-none sm:flex-1"
                  >
                    <SelectValue placeholder="暂无声音，请先创建模型" />
                  </SelectTrigger>
                  <SelectContent>
                    {voices.map((voice) => (
                      <SelectItem key={voice.id} value={voice.id}>
                        {voice.name}（{STATE_LABELS[voice.state]}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {selectedVoice ? (
                <div className="mt-3 flex items-center gap-2 text-[13px] text-[#595959]">
                  <span>当前声音状态：</span>
                  <Badge
                    variant="outline"
                    className={cn("border-0 px-2 py-0.5", STATE_BADGE_CLASS[selectedVoice.state])}
                  >
                    {STATE_LABELS[selectedVoice.state]}
                  </Badge>
                </div>
              ) : null}

              <div className="mt-2">
                <StatusText message={voiceStatus} />
              </div>
            </div>

            <div className="mt-5 border-t border-[#f0f0f0] pt-5">
              <form className="space-y-4" onSubmit={handleSpeak} aria-busy={generating}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="speech-text" className="text-sm font-medium text-[#262626]">
                      朗读文本
                    </Label>
                    <span className="text-xs text-[#9a9a9a]">
                      {text.length}/{MAX_TEXT_LENGTH}
                    </span>
                  </div>
                  <Textarea
                    id="speech-text"
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    placeholder="请输入要朗读的文字…"
                    rows={6}
                    disabled={generating}
                    className="mt-2 resize-none rounded-md border-[#e5e5e5] bg-white px-3 py-2 text-sm shadow-none placeholder:text-[#b3b3b3] focus-visible:border-[#bfbfbf] focus-visible:ring-2 focus-visible:ring-[#ededed]"
                  />
                  <p className="mt-2 text-xs text-[#9a9a9a]">1–5,000 个字符。</p>
                </div>

                <Button
                  type="submit"
                  disabled={generating || selectedVoice?.state !== "trained"}
                  className="h-10 rounded-md bg-[#1f1f1f] px-5 text-sm text-white shadow-none hover:bg-[#333333]"
                >
                  {generating ? (
                    <>
                      <Loader2 className="animate-spin" />
                      正在生成…
                    </>
                  ) : (
                    <>
                      <AudioLines />
                      生成语音
                    </>
                  )}
                </Button>
                <StatusText message={speechStatus} />
              </form>

              {audioUrl ? (
                <div className="mt-4 space-y-3 rounded-md border border-[#e8e8e8] bg-[#fafafa] p-4">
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
                    variant="outline"
                    asChild
                    className="h-9 rounded-md border-[#d9d9d9] bg-white px-4 text-sm shadow-none hover:bg-[#fafafa]"
                  >
                    <a href={audioUrl} download="speech.mp3">
                      <Download />
                      下载 MP3
                    </a>
                  </Button>
                </div>
              ) : null}
            </div>
          </section>
        )}
      </div>

      <AlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          setDeleteOpen(open);
          if (!open) restoreScrollPosition();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除模型？</AlertDialogTitle>
            <AlertDialogDescription>
              将同时删除本地记录和 Fish Audio 上的私有声音，删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">取消</AlertDialogCancel>
            <AlertDialogAction
              type="button"
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => void handleDelete()}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
