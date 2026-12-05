"use client";

import { memo, useMemo, useState } from "react";
import {
  AudioLines,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Layers,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { memo, useState } from "react";
import dynamic from "next/dynamic";
import { AudioLines, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Clock3, Layers, Plus, RefreshCw, Trash2 } from "lucide-react";
import type { Voice, VoiceState } from "@/lib/types";
import styles from "./library-panel.module.css";

// 确认弹窗依赖 Radix，只在实际删除时加载，避免进入首屏 bundle。
const DeleteVoiceDialog = dynamic(() => import("./delete-voice-dialog").then((module) => module.DeleteVoiceDialog));

interface LibraryPanelProps {
  voices: Voice[];
  listing: boolean;
  busy: boolean;
  voiceStatus: { text: string; error?: boolean } | null;
  selectedId: string;
  onRefresh: () => void;
  onUse: (id: string) => void;
  onDelete: (id: string) => void;
  onClone: () => void;
}

const pageSize = 6;
const stateLabels: Record<VoiceState, string> = {
  created: "准备中", training: "训练中", trained: "已就绪", failed: "失败",
};
const filters = [
  { key: "all", label: "全部" },
  { key: "ready", label: "可用" },
  { key: "pending", label: "进行中" },
  { key: "failed", label: "失败" },
] as const;
type FilterKey = typeof filters[number]["key"];
const dateFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

function matchesFilter(voice: Voice, filter: FilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "ready") return voice.state === "trained";
  if (filter === "failed") return voice.state === "failed";
  return voice.state === "created" || voice.state === "training";
}

export const LibraryPanel = memo(function LibraryPanel({ voices, listing, busy, voiceStatus, selectedId, onRefresh, onUse, onDelete, onClone }: LibraryPanelProps) {
  const [page, setPage] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const pages = Math.ceil(voices.length / pageSize);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return voices.filter((voice) =>
      matchesFilter(voice, filter) && (!normalizedQuery || voice.name.toLowerCase().includes(normalizedQuery)));
  }, [voices, query, filter]);
  const pages = Math.ceil(filtered.length / pageSize);
  const currentPage = Math.max(0, Math.min(page, pages - 1));
  const start = currentPage * pageSize;
  const hasVoices = voices.length > 0;
  const showSkeleton = listing && !hasVoices;
  const resetFilters = () => {
    setQuery("");
    setFilter("all");
    setPage(0);
  };
  return (
    <section className={`panel ${styles.library}`} aria-labelledby="library-title">
      <header className={styles.header}>
        <h2 id="library-title"><Layers size={19} aria-hidden="true" /> 我的模型 <span>{voices.length}</span></h2>
        <div className={styles.headerActions}>
          {hasVoices && <span className={styles.summary}>显示 {filtered.length} / {voices.length} 个</span>}
          <button type="button" className="secondary-button" disabled={listing || busy} onClick={onRefresh}>
            <RefreshCw size={15} aria-hidden="true" /> 刷新声音
          </button>
        </div>
      </header>
      {voiceStatus && <p role={voiceStatus.error ? "alert" : "status"} className={voiceStatus.error ? styles.error : styles.note}>{voiceStatus.text}</p>}
      {hasVoices && <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <Search size={15} aria-hidden="true" />
          <input type="text" aria-label="搜索模型" placeholder="按名称搜索模型" value={query}
            onChange={(event) => { setQuery(event.target.value); setPage(0); }} />
          {query && <button type="button" className={styles.clearSearch} aria-label="清除搜索"
            onClick={() => { setQuery(""); setPage(0); }}><X size={13} aria-hidden="true" /></button>}
        </div>
        <div className={styles.filters} role="group" aria-label="按状态筛选">
          {filters.map((item) => <button key={item.key} type="button" aria-pressed={filter === item.key}
            data-active={filter === item.key ? "true" : undefined}
            onClick={() => { setFilter(item.key); setPage(0); }}>{item.label}</button>)}
        </div>
      </div>}
      {showSkeleton ? <>
        <p className={styles.srOnly} role="status">正在加载声音…</p>
        <div className={styles.skeletonGrid} aria-hidden="true">
          {Array.from({ length: pageSize }).map((_, index) => <div key={index} className={styles.skeletonCard}>
            <span /><span /><span />
          </div>)}
        </div>
      </> : !hasVoices ? (
        <div className={styles.empty}>
          <Layers aria-hidden="true" size={30} />
          {listing ? <p role="status">正在加载声音…</p> : voiceStatus?.error ? <p>可点击「刷新声音」重新加载。</p> : <>
            <p>声音库中还没有模型。</p>
            <button type="button" className="primary-button" onClick={onClone}><Plus size={16} aria-hidden="true" /> 创建第一个模型</button>
          </>}
        </div>
      ) : filtered.length === 0 ? (
        <div className={styles.empty}>
          <Search aria-hidden="true" size={28} />
          <p>没有找到匹配的模型。</p>
          <button type="button" className="secondary-button" onClick={resetFilters}>清除筛选</button>
        </div>
      ) : (
        <ul className={styles.cards}>
          {filtered.slice(start, start + pageSize).map((voice) => {
            const timestamp = voice.createdAt ? Date.parse(voice.createdAt) : NaN;
            const StateIcon = voice.state === "trained" ? CheckCircle2 : voice.state === "failed" ? CircleAlert : Clock3;
            const pending = voice.state === "created" || voice.state === "training";
            return (
              <li key={voice.id} className={styles.card} data-selected={voice.id === selectedId ? "true" : undefined}>
                <div className={styles.cardHead}>
                  <AudioLines aria-hidden="true" size={22} />
                  <span className={styles.badge} data-state={voice.state}>
                    {pending ? <LoaderCircle size={13} className={styles.spinner} aria-hidden="true" /> : <StateIcon size={13} aria-hidden="true" />}
                    {stateLabels[voice.state]}
                  </span>
                </div>
                <h3>{voice.name}</h3>
                {Number.isFinite(timestamp) && <time dateTime={voice.createdAt}><CalendarDays size={13} aria-hidden="true" />创建于 {dateFormat.format(timestamp)}</time>}
                <div className={styles.actions}>
                  {voice.state === "trained" && <button type="button" className="secondary-button" disabled={busy} onClick={() => onUse(voice.id)}>用于文本转语音</button>}
                  <button type="button" className={styles.delete} disabled={busy} aria-label={`删除模型 ${voice.name}`}
                    onClick={() => setPendingDelete({ id: voice.id, name: voice.name })}><Trash2 size={16} aria-hidden="true" /></button>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <button type="button" className={styles.delete} disabled={busy} aria-label={`删除模型 ${voice.name}`} title={`删除模型 ${voice.name}`}><Trash2 size={16} aria-hidden="true" /></button>
                    </AlertDialogTrigger>
                    <AlertDialogContent className={styles.dialog}>
                      <AlertDialogHeader>
                        <AlertDialogTitle>删除声音模型</AlertDialogTitle>
                        <AlertDialogDescription>确定删除「{voice.name}」吗？此操作将同时删除本地记录和 Fish Audio 上的私有声音，无法恢复。</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>取消</AlertDialogCancel>
                        <AlertDialogAction className={styles.confirm} disabled={busy} onClick={() => onDelete(voice.id)}>确认删除</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {pages > 1 && <nav aria-label="声音库分页" className={styles.pager}>
        <button type="button" className="secondary-button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} aria-label="上一页"><ChevronLeft size={16} /></button>
        <span aria-live="polite">第 {currentPage + 1} / {pages} 页</span>
        <button type="button" className="secondary-button" disabled={currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)} aria-label="下一页"><ChevronRight size={16} /></button>
      </nav>}
      {pendingDelete && <DeleteVoiceDialog open voiceName={pendingDelete.name} busy={busy}
        onOpenChange={(open) => { if (!open) setPendingDelete(null); }}
        onConfirm={() => { const target = pendingDelete; setPendingDelete(null); onDelete(target.id); }} />}
    </section>
  );
});
