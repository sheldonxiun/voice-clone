"use client";

import { memo, useState } from "react";
import { AudioLines, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Clock3, Layers, Plus, RefreshCw, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import type { Voice, VoiceState } from "@/lib/types";
import styles from "./library-panel.module.css";

interface LibraryPanelProps {
  voices: Voice[];
  listing: boolean;
  busy: boolean;
  voiceStatus: { text: string; error?: boolean } | null;
  onRefresh: () => void;
  onUse: (id: string) => void;
  onDelete: (id: string) => void;
  onClone: () => void;
}

const pageSize = 6;
const stateLabels: Record<VoiceState, string> = {
  created: "准备中", training: "训练中", trained: "已就绪", failed: "失败",
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export const LibraryPanel = memo(function LibraryPanel({ voices, listing, busy, voiceStatus, onRefresh, onUse, onDelete, onClone }: LibraryPanelProps) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(voices.length / pageSize);
  const currentPage = Math.max(0, Math.min(page, pages - 1));
  const start = currentPage * pageSize;
  return (
    <section className={`panel ${styles.library}`} aria-labelledby="library-title">
      <header className={styles.header}>
        <h2 id="library-title"><Layers size={19} aria-hidden="true" /> 我的模型 <span>{voices.length}</span></h2>
        <button type="button" className="secondary-button" disabled={listing || busy} onClick={onRefresh}>
          <RefreshCw size={15} aria-hidden="true" /> 刷新声音
        </button>
      </header>
      {voiceStatus && <p role={voiceStatus.error ? "alert" : "status"} className={voiceStatus.error ? styles.error : styles.note}>{voiceStatus.text}</p>}
      {voices.length === 0 ? (
        <div className={styles.empty}>
          <Layers aria-hidden="true" size={30} />
          {listing ? <p role="status">正在加载声音…</p> : voiceStatus?.error ? <p>可点击「刷新声音」重新加载。</p> : <>
            <p>声音库中还没有模型。</p>
            <button type="button" className="primary-button" onClick={onClone}><Plus size={16} aria-hidden="true" /> 创建第一个模型</button>
          </>}
        </div>
      ) : (
        <ul className={styles.cards}>
          {voices.slice(start, start + pageSize).map((voice) => {
            const timestamp = voice.createdAt ? Date.parse(voice.createdAt) : NaN;
            const StateIcon = voice.state === "trained" ? CheckCircle2 : voice.state === "failed" ? CircleAlert : Clock3;
            return (
              <li key={voice.id} className={styles.card}>
                <div className={styles.cardHead}>
                  <AudioLines aria-hidden="true" size={22} />
                  <span className={styles.badge} data-state={voice.state}><StateIcon size={13} aria-hidden="true" />{stateLabels[voice.state]}</span>
                </div>
                <h3>{voice.name}</h3>
                {Number.isFinite(timestamp) && <time dateTime={voice.createdAt}>创建于 {dateFormat.format(timestamp)}</time>}
                <div className={styles.actions}>
                  {voice.state === "trained" && <button type="button" className="secondary-button" disabled={busy} onClick={() => onUse(voice.id)}>用于文本转语音</button>}
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <button type="button" className={styles.delete} disabled={busy} aria-label={`删除模型 ${voice.name}`}><Trash2 size={16} aria-hidden="true" /></button>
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
    </section>
  );
});
