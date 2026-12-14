"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Mic, Layers, Volume2, ChevronDown, ChevronRight } from "lucide-react";
import dynamic from "next/dynamic";
import { ClonePanel, type CreationIssue } from "./clone-panel";
import { LibraryPanel } from "./library-panel";

import {
  audioFormatFromFilename,
  MAX_AUDIO_DURATION_SECONDS,
  MIN_AUDIO_DURATION_SECONDS,
  readAudioFileDuration,
  type AudioFormat,
} from "@voice-clone/shared/audio-duration";
import { AppError } from "@voice-clone/shared/errors";
import { normalizeState, type Voice, type VoiceState } from "@voice-clone/shared/types";
import { LOCAL_UPLOAD_POLICY, type UploadPolicy } from "@voice-clone/shared/upload-policy";
import {
  DUPLICATE_NAME_MESSAGE,
  hasDuplicateVoiceName,
  normalizeVoiceName,
  validateVoiceName,
} from "@voice-clone/shared/voice-name";

// 默认工作区是克隆页，文本转语音面板按需加载，避免进入首屏 bundle。
const TtsPanel = dynamic(() => import("./tts-panel").then((module) => module.TtsPanel));


const MAX_TEXT_LENGTH = 5000;

const POLL_INTERVAL_MS = 3000;
const POLL_LIMIT = 20;
const REQUEST_TIMEOUT_MS = 200_000;
const LIST_TIMEOUT_MS = 30_000;

const navigation = {
  clone: { label: "克隆声音", caption: "上传参考音频", title: "克隆私有声音", description: "上传一段 30–90 秒的参考音频，在 Fish Audio 创建只属于你的私有声音模型。", icon: Mic },
  tts: { label: "文本转语音", caption: "合成朗读音频", title: "文本转语音", description: "选择一个已就绪的声音，将文字合成为可试听和下载的 MP3。", icon: Volume2 },
} as const;
type Workspace = keyof typeof navigation | "library";

interface StatusMessage {
  text: string;
  error?: boolean;
}

interface LoadOptions {
  restart?: boolean;
  preferredId?: string;
  /** 后台刷新不展示加载态，保持列表按钮可点。 */
  silent?: boolean;
}

function isPending(state: VoiceState): boolean {
  return state === "created" || state === "training";
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function creationIssueFor(status: number | undefined, detail: string): CreationIssue {
  // 409 可能是云端保留的创建占位，408 不能证明上游尚未创建。
  if (status && status >= 400 && status < 500 && status !== 408 && status !== 409) {
    return { kind: "rejected", text: detail };
  }
  const guidance = "请先到 Fish Audio 核对模型，避免重复克隆。";
  return { kind: "uncertain", text: detail.includes("避免重复克隆") ? detail : `${detail} ${guidance}` };
}

function toErrorMessage(error: unknown, cloud = false): string {
  if (error instanceof Error) {
    if (error instanceof TypeError) {
      return cloud ? "无法连接云端服务，请检查网络或访问权限后重试。" : "无法连接本地服务，请确认后端已启动后重试。";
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

async function readErrorMessage(response: Response, fallback = "操作失败，请稍后重试。"): Promise<string> {
  try {
    const payload: unknown = await response.json();
    if (payload && typeof payload === "object" && "detail" in payload) {
      const detail = (payload as { detail?: unknown }).detail;
      if (typeof detail === "string" && detail.trim()) return detail;
    }
  } catch {
    // 无法解析的响应体不回显，使用通用提示。
  }
  return fallback;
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
  const trained = voices.filter((voice) => voice.state === "trained");
  return trained.find((voice) => voice.id === preferredId)?.id
    ?? trained.find((voice) => voice.id === currentId)?.id ?? trained[0]?.id ?? "";
}

export function VoiceStudio({ initialVoices = [], uploadPolicy = LOCAL_UPLOAD_POLICY }: { initialVoices?: Voice[]; uploadPolicy?: UploadPolicy }) {
  const { maxAudioBytes, sizeLabel, cloud } = uploadPolicy;
  const [voices, setVoices] = useState<Voice[]>(initialVoices);
  const [workspace, setWorkspace] = useState<Workspace>("clone");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState(() => chooseVoiceId(initialVoices, "", null));
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileDuration, setFileDuration] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [cloneStatus, setCloneStatus] = useState<StatusMessage | null>(null);
  const [creationIssue, setCreationIssue] = useState<CreationIssue | null>(null);
  const awaitingReview = creationIssue?.kind === "uncertain";
  const [fileStatus, setFileStatus] = useState<StatusMessage | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<StatusMessage | null>(null);
  const [speechStatus, setSpeechStatus] = useState<StatusMessage | null>(null);
  const [cloning, setCloning] = useState(false);
  const [listing, setListing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [deleting, setDeleting] = useState(false);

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
  const fileProbeRef = useRef(0);
  const durationProbeRef = useRef<{ file: File; result: Promise<number | null> } | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const libraryRef = useRef<HTMLDivElement>(null);
  const previousWorkspaceRef = useRef(workspace);
  const cloneInterruptedRef = useRef(false);
  const speechInterruptedRef = useRef(false);
  const deleteInterruptedRef = useRef(false);

  useEffect(() => {
    if (previousWorkspaceRef.current === workspace) return;
    previousWorkspaceRef.current = workspace;
    const target = workspace === "library" ? libraryRef.current : mainRef.current;
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [workspace]);

  const orderedVoices = useMemo(() => voices
    .map((voice, index) => {
      const timestamp = voice.createdAt ? Date.parse(voice.createdAt) : NaN;
      return { voice, index, timestamp: Number.isFinite(timestamp) ? timestamp : 0 };
    })
    .sort((left, right) => right.timestamp - left.timestamp || right.index - left.index)
    .map(({ voice }) => voice), [voices]);
  const createdVoice = createdId ? voices.find((voice) => voice.id === createdId) ?? null : null;
  const pendingCount = voices.filter((voice) => isPending(voice.state)).length;
  const nameRuleError = name.trim() ? validateVoiceName(name) : null;
  const nameHint = nameRuleError ?? (hasDuplicateVoiceName(name, voices) ? DUPLICATE_NAME_MESSAGE : null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadVoices = useCallback(
    async ({ restart = false, preferredId, silent = false }: LoadOptions = {}) => {
      if (!mountedRef.current || cloningRef.current || deletingRef.current) return;
      stopPolling();
      if (restart) pollAttemptsRef.current = 0;
      if (preferredId !== undefined) preferredVoiceRef.current = preferredId;

      listControllerRef.current?.abort();
      const controller = new AbortController();
      listControllerRef.current = controller;
      const requestId = ++listRequestRef.current;
      if (!silent) setListing(true);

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
            text: nextVoices.length ? "暂无可用声音，请重新创建模型。" : "请先创建声音模型。",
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
              text: `${toErrorMessage(error, cloud)} 可点击「刷新声音」重试。`,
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
              void loadVoices({ silent: true });
            }, POLL_INTERVAL_MS);
          }
        }
      }
    },
    [cloud, stopPolling],
  );

  const resumePolling = useCallback((remaining: Voice[]) => {
    if (!mountedRef.current || !remaining.some((voice) => isPending(voice.state))) return;
    stopPolling();
    pollTimerRef.current = setTimeout(() => {
      pollTimerRef.current = null;
      pollAttemptsRef.current += 1;
      void loadVoices({ silent: true });
    }, POLL_INTERVAL_MS);
  }, [loadVoices, stopPolling]);

  const cancelRequests = useCallback(() => {
    stopPolling();
    listRequestRef.current += 1;
    // 中止后仍可能收到已排队的响应。先使旧请求失效，避免其覆盖恢复后的操作。
    for (const ref of [listControllerRef, cloneControllerRef, speechControllerRef, deleteControllerRef]) {
      const controller = ref.current;
      ref.current = null;
      controller?.abort();
    }
  }, [stopPolling]);

  useEffect(() => {
    mountedRef.current = true;
    // 首屏已由服务端带出声音时，后台静默刷新，不阻塞列表与按钮。
    void loadVoices({ restart: true, silent: initialVoices.length > 0 });
    return () => {
      mountedRef.current = false;
      cancelRequests();
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, [cancelRequests, loadVoices]);

  useEffect(() => {
    const handlePageHide = () => {
      cloneInterruptedRef.current = cloningRef.current;
      speechInterruptedRef.current = speechRef.current;
      deleteInterruptedRef.current = deletingRef.current;
      cancelRequests();
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
        setAudioUrl(null);
      }
    };
    // 旧请求的 finally 不能修改恢复后的状态，由 pageshow 清除忙状态。
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      cloningRef.current = false;
      speechRef.current = false;
      deletingRef.current = false;
      setCloning(false);
      setGenerating(false);
      setDeleting(false);
      setListing(false);
      if (cloneInterruptedRef.current) {
        cloneInterruptedRef.current = false;
        setCreationIssue(creationIssueFor(undefined, "页面恢复前创建请求已中断。"));
      }
      if (speechInterruptedRef.current) {
        speechInterruptedRef.current = false;
        setSpeechStatus({ text: "页面恢复前生成请求已中断，可重新生成。", error: true });
      }
      if (deleteInterruptedRef.current) {
        deleteInterruptedRef.current = false;
        setVoiceStatus({ text: "页面恢复前删除请求已中断，请刷新声音列表确认结果。", error: true });
      }
      void loadVoices({ restart: true });
    };
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [cancelRequests, loadVoices]);

  const resetFile = useCallback(() => {
    fileProbeRef.current += 1;
    durationProbeRef.current = null;
    setFile(null);
    setFileDuration(null);
    setFileStatus(null);
  }, []);

  const probeDuration = useCallback((audio: File, format: AudioFormat): Promise<number | null> => {
    if (durationProbeRef.current?.file === audio) return durationProbeRef.current.result;
    // 选择与提交共享同一次读取；只缓存解析结果，不保留原始音频字节。
    const result = Promise.resolve()
      .then(() => readAudioFileDuration(audio, format))
      .catch(() => null);
    durationProbeRef.current = { file: audio, result };
    return result;
  }, []);

  const handleFiles = useCallback(async (files: File[]) => {
    if (cloneControllerRef.current) return;
    if (files.length > 1) {
      resetFile();
      setFileStatus({ text: "每次只能选择一个音频文件。", error: true });
      return;
    }
    const next = files[0];
    const probeId = ++fileProbeRef.current;
    setCloneStatus(null);
    setFileStatus(null);
    setFileDuration(null);

    if (!next) {
      resetFile();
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
    if (next.size > maxAudioBytes) {
      resetFile();
      setFileStatus({ text: `音频文件不能超过 ${sizeLabel}。`, error: true });
      return;
    }

    setFile(next);
    const duration = await probeDuration(next, format);
    if (!mountedRef.current || probeId !== fileProbeRef.current) return;
    setFileDuration(duration);
    if (duration !== null && isDurationOutOfRange(duration)) {
      setFileStatus({ text: durationMessage(duration), error: true });
    }
  }, [maxAudioBytes, probeDuration, resetFile, sizeLabel]);

  const handleReset = useCallback(() => {
    if (cloneControllerRef.current) return;
    setName("");
    if (!awaitingReview) setCreationIssue(null);
    setCreatedId(null);
    setCloneStatus(null);
    resetFile();
  }, [awaitingReview, resetFile]);

  const submitClone = useCallback(async () => {
    if (awaitingReview || cloneControllerRef.current || deletingRef.current || speechRef.current) return;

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
    if (file.size > maxAudioBytes) {
      setCloneStatus({ text: `音频文件不能超过 ${sizeLabel}。`, error: true });
      return;
    }

    // 提交后立即锁定草稿。解析尚未结束时离开页面，也必须取消本次提交。
    const controller = new AbortController();
    cloneControllerRef.current = controller;
    setCreatedId(null);
    setCreationIssue(null);
    setCloneStatus(null);
    setCloning(true);
    const duration = await probeDuration(file, format);
    if (cloneControllerRef.current !== controller) return;
    if (duration !== null && isDurationOutOfRange(duration)) {
      cloneControllerRef.current = null;
      setCloning(false);
      setCloneStatus({ text: durationMessage(duration), error: true });
      return;
    }

    cloningRef.current = true;
    stopPolling();
    pollAttemptsRef.current = 0;
    listRequestRef.current += 1;
    listControllerRef.current?.abort();
    listControllerRef.current = null;
    setListing(false);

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
      if (!response.ok) {
        const detail = await readErrorMessage(response, `服务返回 HTTP ${response.status}。`);
        throw new AppError(response.status, detail);
      }
      const created = parseVoice(await response.json());
      if (!created) throw new Error("无法确认模型创建结果。");
      if (cloneControllerRef.current !== controller) return;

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
      if (cloneControllerRef.current !== controller) return;
      if (!timedOut && error instanceof AppError) {
        setCreationIssue(creationIssueFor(error.status, error.message));
      } else {
        const reason = timedOut ? "请求超时，创建结果可能未确认。"
          : error instanceof TypeError ? "与服务的连接中断。" : "无法确认模型创建结果。";
        setCreationIssue(creationIssueFor(undefined, reason));
      }
    } finally {
      clearTimeout(timer);
      if (cloneControllerRef.current === controller) {
        cloneControllerRef.current = null;
        cloningRef.current = false;
        setCloning(false);
      }
    }

    if (newVoiceId && mountedRef.current) {
      await loadVoices({ restart: true, preferredId: newVoiceId });
    } else {
      resumePolling(voices);
    }
  }, [awaitingReview, file, loadVoices, maxAudioBytes, name, probeDuration, resetFile, resumePolling, sizeLabel, stopPolling, voices]);

  async function handleSpeak() {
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
      if (speechControllerRef.current !== controller) return;

      const nextUrl = URL.createObjectURL(blob);
      const previousUrl = audioUrlRef.current;
      audioUrlRef.current = nextUrl;
      setAudioUrl(nextUrl);
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      setSpeechStatus({ text: "生成完成，可以试听或下载 MP3。" });
    } catch (error) {
      if (speechControllerRef.current !== controller) return;
      if (timedOut) {
        setSpeechStatus({ text: "请求超时，请检查服务是否正常运行。", error: true });
      } else if (!isAbortError(error)) {
        setSpeechStatus({ text: toErrorMessage(error, cloud), error: true });
      }
    } finally {
      clearTimeout(timer);
      if (speechControllerRef.current === controller) {
        speechControllerRef.current = null;
        speechRef.current = false;
        setGenerating(false);
      }
    }
  }

  const handleDelete = useCallback(async function handleDelete(id: string) {
    const voice = voices.find((item) => item.id === id);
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
    let remaining = voices;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`/api/voices/${encodeURIComponent(voiceId)}`, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await readErrorMessage(response));
      // 204 无响应体，不解析 JSON。
      if (deleteControllerRef.current !== controller) return;
      remaining = voices.filter((item) => item.id !== voiceId);
      setVoices(remaining);
      if (createdId === voiceId) setCreatedId(null);
      setSelectedId((previous) =>
        previous === voiceId ? chooseVoiceId(remaining, "", null) : previous,
      );
      if (preferredVoiceRef.current === voiceId) preferredVoiceRef.current = null;
      setVoiceStatus({ text: cloud ? "模型已删除（共享声音库与 Fish Audio）。" : "模型已删除（本地与 Fish Audio）。" });
    } catch (error) {
      if (deleteControllerRef.current === controller) {
        if (timedOut) {
          setVoiceStatus({ text: "删除请求超时，结果尚未确认。请先到 Fish Audio 核对模型状态，再刷新声音列表。", error: true });
        } else if (!isAbortError(error)) {
          setVoiceStatus({ text: toErrorMessage(error, cloud), error: true });
        }
      }
    } finally {
      clearTimeout(timer);
      if (deleteControllerRef.current === controller) {
        deleteControllerRef.current = null;
        deletingRef.current = false;
        setDeleting(false);
        resumePolling(remaining);
      }
    }
  }, [cloud, createdId, resumePolling, stopPolling, voices]);


  const busy = cloning || deleting || generating;
  const section = navigation[workspace === "library" ? "clone" : workspace];

  const navigate = useCallback((next: Workspace) => {
    if (next === workspace) {
      const target = next === "library" ? libraryRef.current : mainRef.current;
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    setWorkspace(next);
  }, [workspace]);

  const selectVoice = useCallback((id: string) => {
    preferredVoiceRef.current = id;
    setSelectedId(id);
  }, []);

  const useModel = useCallback((id: string) => {
    selectVoice(id);
    navigate("tts");
  }, [navigate, selectVoice]);

  const refreshVoices = useCallback(() => {
    void loadVoices({ restart: true });
  }, [loadVoices]);

  const acknowledgeUncertainCreation = useCallback(() => {
    setCreationIssue(null);
    setCloneStatus({ text: "已解除提交保护。请确认声音库和 Fish Audio 中不存在该模型，再手动提交。" });
  }, []);

  const goToClone = useCallback(() => navigate("clone"), [navigate]);

  return (
    <div className="studio">
      <aside className="studio-sidebar">
        <div className="brand"><span className="brand-icon"><Mic /></span><div><strong>声刻</strong><small>VOICE CRAFT</small></div></div>
        <nav aria-label="工作区">
          {(Object.keys(navigation) as (keyof typeof navigation)[]).map((key) => {
            const item = navigation[key];
            return <button key={key} aria-label={item.label} aria-current={(workspace === "library" ? "clone" : workspace) === key ? "page" : undefined} onClick={() => navigate(key)}>
              <item.icon size={18}/><span>{item.label}<small>{item.caption}</small></span>
            </button>;
          })}
        </nav>
        <details className="fish-help"><summary><i/>Fish Audio 配置<ChevronRight size={15}/></summary><p>{cloud ? "Fish Audio 密钥由管理员在服务端配置。本站访客共用声音库与账户额度。" : "在项目的 .env 文件中填写 FISH_API_KEY，保存后重启本机服务。"}</p></details>
      </aside>
      <main className="studio-main" ref={mainRef}>
        <header className="studio-header"><div><h1>{section.title}</h1><p>{cloud && workspace !== "tts" ? "上传 30–90 秒参考音频。所有能打开本站的人都能使用和删除共享声音，公开模式下无需登录。" : section.description}</p></div>
          {workspace !== "tts" && <button className="secondary-button" onClick={() => navigate("library")} title="滚动到克隆页下方的声音库">
            <Layers size={15} aria-hidden="true" />查看声音库
            <span className="library-count" data-pending={pendingCount > 0 ? "true" : undefined} aria-hidden="true">{voices.length}</span>
            <ChevronDown size={14} className="library-jump" aria-hidden="true" />
          </button>}
        </header>
        <div className="workspace-body">
          {workspace !== "tts" && <ClonePanel uploadPolicy={uploadPolicy} name={name} onName={setName} nameHint={nameHint} file={file} fileDuration={fileDuration}
            onFiles={handleFiles} onReset={handleReset} onClearFile={resetFile} onSubmit={submitClone} cloning={cloning} busy={busy} fileStatus={fileStatus}
            cloneStatus={cloneStatus} creationIssue={creationIssue}
            onAcknowledgeUncertain={acknowledgeUncertainCreation} createdVoice={createdVoice} onUse={useModel}/>}
          {workspace !== "tts" && <div className="library-section" ref={libraryRef}>
            <LibraryPanel cloud={cloud} voices={orderedVoices} listing={listing} busy={busy} voiceStatus={voiceStatus} selectedId={selectedId}
              onRefresh={refreshVoices} onUse={useModel} onDelete={handleDelete} onClone={goToClone}/>
          </div>}
          {workspace === "tts" && <TtsPanel voices={orderedVoices} selectedId={selectedId} onSelect={selectVoice} text={text} onText={setText}
            audioUrl={audioUrl} speechStatus={speechStatus} voiceStatus={voiceStatus} generating={generating} busy={busy} listing={listing}
            onSubmit={handleSpeak} onLibrary={() => navigate("library")} onClone={goToClone}/>}
        </div>
        <footer className="studio-footer">声刻 Voice Craft · 私有声音克隆与语音合成工作台</footer>
      </main>
    </div>
  );
}
