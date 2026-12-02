"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { AudioLines, Download, Loader2, RefreshCw, Trash2, Upload } from "lucide-react";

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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { normalizeState, type Voice, type VoiceState } from "@/lib/types";
import { cn } from "@/lib/utils";

const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
const MAX_NAME_LENGTH = 100;
const MAX_TEXT_LENGTH = 5000;
const ALLOWED_AUDIO_EXTENSION = /\.(wav|mp3|m4a|opus)$/i;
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

const STATE_BADGE_VARIANT: Record<
  VoiceState,
  "default" | "secondary" | "destructive" | "outline"
> = {
  created: "secondary",
  training: "secondary",
  trained: "default",
  failed: "destructive",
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
  const candidate = payload as { id?: unknown; name?: unknown; state?: unknown };
  if (typeof candidate.id !== "string" || !candidate.id) return null;
  if (typeof candidate.name !== "string") return null;
  return {
    id: candidate.id,
    name: candidate.name,
    state: normalizeState(candidate.state),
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
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function StatusText({ message }: { message: StatusMessage | null }) {
  if (!message) return null;
  return (
    <p
      aria-live="polite"
      className={cn(
        "text-sm",
        message.error ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {message.text}
    </p>
  );
}

export function VoiceStudio() {
  const [voices, setVoices] = useState<Voice[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [cloneStatus, setCloneStatus] = useState<StatusMessage | null>(null);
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

  const selectedVoice = voices.find((voice) => voice.id === selectedId) ?? null;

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
            text: nextVoices.length ? "暂无可用声音，请重新克隆声音。" : "请先在上方克隆一个声音。",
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

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null);
  }

  async function handleClone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (cloningRef.current) return;

    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > MAX_NAME_LENGTH) {
      setCloneStatus({ text: "请输入 1–100 字符的声音名称。", error: true });
      return;
    }
    if (!file) {
      setCloneStatus({ text: "请选择 WAV、MP3、M4A 或 Opus 音频文件。", error: true });
      return;
    }
    if (!ALLOWED_AUDIO_EXTENSION.test(file.name)) {
      setCloneStatus({ text: "请选择 WAV、MP3、M4A 或 Opus 音频文件。", error: true });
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

    cloningRef.current = true;
    setCloning(true);
    stopPolling();
    pollAttemptsRef.current = 0;
    listRequestRef.current += 1;
    listControllerRef.current?.abort();
    listControllerRef.current = null;
    setListing(false);
    setCloneStatus({ text: "正在上传并克隆声音，请稍候…" });

    const controller = new AbortController();
    cloneControllerRef.current = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    let createdId: string | null = null;
    try {
      const body = new FormData();
      body.append("name", trimmedName);
      body.append("audio", file);
      const response = await fetch("/api/voices", {
        method: "POST",
        body,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await readErrorMessage(response));
      const created = parseVoice(await response.json());
      if (!created) {
        throw new Error("无法确认声音创建结果，请先到 Fish Audio 检查，避免重复克隆。");
      }
      if (!mountedRef.current) return;

      createdId = created.id;
      setVoices((previous) => [...previous.filter((voice) => voice.id !== created.id), created]);
      preferredVoiceRef.current = created.id;
      setSelectedId(created.id);
      if (created.state !== "failed") {
        setName("");
        setFile(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
      setCloneStatus(
        created.state === "trained"
          ? { text: "克隆完成，已选中新声音。" }
          : created.state === "failed"
            ? { text: "声音克隆失败，请检查参考音频。", error: true }
            : { text: "声音已保存，正在准备使用。" },
      );
    } catch (error) {
      if (!mountedRef.current) return;
      if (timedOut) {
        setCloneStatus({
          text: "请求超时，创建结果可能未确认，请先到 Fish Audio 检查，避免重复克隆。",
          error: true,
        });
      } else if (!isAbortError(error)) {
        setCloneStatus({ text: toErrorMessage(error), error: true });
      }
    } finally {
      clearTimeout(timer);
      if (cloneControllerRef.current === controller) cloneControllerRef.current = null;
      cloningRef.current = false;
      if (mountedRef.current) setCloning(false);
    }

    if (createdId && mountedRef.current) {
      await loadVoices({ restart: true, preferredId: createdId });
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
      setSelectedId((previous) =>
        previous === voiceId ? chooseVoiceId(remaining, "", null) : previous,
      );
      if (preferredVoiceRef.current === voiceId) preferredVoiceRef.current = null;
      setVoiceStatus({ text: "本地记录已删除；Fish Audio 上的私有声音未删除。" });
    } catch (error) {
      if (mountedRef.current && !isAbortError(error)) {
        setVoiceStatus({ text: toErrorMessage(error), error: true });
      }
    } finally {
      if (deleteControllerRef.current === controller) deleteControllerRef.current = null;
      deletingRef.current = false;
      if (mountedRef.current) setDeleting(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10">
      <header className="mb-8 space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">声音克隆与文本转语音</h1>
        <p className="text-muted-foreground">
          上传一段参考音频创建私有声音，再输入文字生成 MP3。所有数据只保存在本机。
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-xl">声音克隆</CardTitle>
            <CardDescription>
              名称与参考音频仅发送到本机服务，用于在 Fish Audio 创建私有声音。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <form className="space-y-4" onSubmit={handleClone} aria-busy={cloning}>
              <div className="space-y-2">
                <Label htmlFor="voice-name">声音名称</Label>
                <Input
                  id="voice-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="例如：我的声音"
                  disabled={cloning}
                  autoComplete="off"
                />
                <p className="text-xs text-muted-foreground">1–100 个字符。</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="audio-file">参考音频</Label>
                <Input
                  id="audio-file"
                  ref={fileInputRef}
                  type="file"
                  accept=".wav,.mp3,.m4a,.opus"
                  onChange={handleFileChange}
                  disabled={cloning}
                />
                <p className="text-xs text-muted-foreground">
                  支持 WAV、MP3、M4A、Opus，最大 50 MiB。
                </p>
                {file ? (
                  <p className="text-xs text-muted-foreground">
                    已选择：{file.name}（{formatFileSize(file.size)}）
                  </p>
                ) : null}
              </div>

              <Button type="submit" disabled={cloning}>
                {cloning ? (
                  <>
                    <Loader2 className="animate-spin" />
                    正在克隆…
                  </>
                ) : (
                  <>
                    <Upload />
                    克隆声音
                  </>
                )}
              </Button>
              <StatusText message={cloneStatus} />
            </form>

            <Separator />

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="voice-select">声音列表</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadVoices({ restart: true })}
                  disabled={cloning || listing || deleting}
                >
                  <RefreshCw className={cn(listing && "animate-spin")} />
                  刷新声音
                </Button>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <Select
                  value={selectedId}
                  onValueChange={(value) => {
                    preferredVoiceRef.current = null;
                    setSelectedId(value);
                  }}
                  disabled={voices.length === 0 || deleting}
                >
                  <SelectTrigger id="voice-select" className="w-full sm:flex-1">
                    <SelectValue placeholder="暂无声音，请先克隆" />
                  </SelectTrigger>
                  <SelectContent>
                    {voices.map((voice) => (
                      <SelectItem key={voice.id} value={voice.id}>
                        {voice.name}（{STATE_LABELS[voice.state]}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDeleteOpen(true)}
                  disabled={!selectedVoice || cloning || listing || generating || deleting}
                >
                  <Trash2 />
                  删除本地记录
                </Button>
              </div>

              {selectedVoice ? (
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-muted-foreground">当前声音状态：</span>
                  <Badge variant={STATE_BADGE_VARIANT[selectedVoice.state]}>
                    {STATE_LABELS[selectedVoice.state]}
                  </Badge>
                </div>
              ) : null}

              <StatusText message={voiceStatus} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">文本转语音</CardTitle>
            <CardDescription>选择可用声音，输入文字后生成 MP3。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <form className="space-y-4" onSubmit={handleSpeak} aria-busy={generating}>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="speech-text">朗读文本</Label>
                  <span className="text-xs text-muted-foreground">
                    {text.length}/{MAX_TEXT_LENGTH}
                  </span>
                </div>
                <Textarea
                  id="speech-text"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="请输入要朗读的文字…"
                  rows={8}
                  disabled={generating}
                />
                <p className="text-xs text-muted-foreground">1–5,000 个字符。</p>
              </div>

              <Button
                type="submit"
                disabled={generating || selectedVoice?.state !== "trained"}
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
              <div className="space-y-3 rounded-lg border bg-muted/40 p-4">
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
                <Button variant="outline" asChild>
                  <a href={audioUrl} download="speech.mp3">
                    <Download />
                    下载 MP3
                  </a>
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除本地记录？</AlertDialogTitle>
            <AlertDialogDescription>
              只会删除本地的声音记录，Fish Audio 上的私有声音仍然保留。删除后如需再次使用，需要重新克隆。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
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