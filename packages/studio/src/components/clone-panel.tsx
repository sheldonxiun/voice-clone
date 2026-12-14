"use client";

import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  CloudUpload,
  FileAudio,
  HardDrive,
  LoaderCircle,
  Plus,
  RotateCcw,
  ShieldCheck,
  Timer,
  UserRound,
  X,
} from "lucide-react";
import type { Voice, VoiceState } from "@voice-clone/shared/types";
import { VOICE_NAME_MAX_LENGTH } from "@voice-clone/shared/voice-name";
import { LOCAL_UPLOAD_POLICY, type UploadPolicy } from "@voice-clone/shared/upload-policy";
import styles from "./clone-panel.module.css";

type Message = { text: string; error?: boolean } | null;

export type CreationIssue = { kind: "uncertain" | "rejected"; text: string };

interface ClonePanelProps {
  uploadPolicy?: UploadPolicy;
  name: string;
  onName: (name: string) => void;
  nameHint: string | null;
  file: File | null;
  fileDuration: number | null;
  onFiles: (files: File[]) => void;
  onReset: () => void;
  onClearFile: () => void;
  onSubmit: () => void;
  cloning: boolean;
  busy: boolean;
  fileStatus: Message;
  cloneStatus: Message;
  creationIssue: CreationIssue | null;
  onAcknowledgeUncertain: () => void;
  createdVoice: Voice | null;
  onUse: (id: string) => void;
}

const stateNames: Record<VoiceState, string> = {
  created: "准备中", training: "训练中", trained: "已就绪", failed: "失败",
};

const requirements = [
  { icon: Timer, title: "时长 30–90 秒", detail: "选择一段连续、清晰的说话录音" },
  { icon: FileAudio, title: "MP3 或 WAV", detail: "单声道、无背景音乐的录音效果更好" },
  { icon: UserRound, title: "单人、安静环境", detail: "避免混入他人声音与明显噪声" },
];

function Feedback({ message }: { message: Message }) {
  if (!message) return null;
  return <p role={message.error ? "alert" : "status"} className={message.error ? styles.error : styles.note}>{message.text}</p>;
}

export function ClonePanel(props: ClonePanelProps) {
  const { file, fileDuration, cloning, busy, createdVoice, creationIssue } = props;
  const awaitingReview = creationIssue?.kind === "uncertain";
  const { sizeLabel, cloud } = props.uploadPolicy ?? LOCAL_UPLOAD_POLICY;
  const audioRequirements = [requirements[0],
    { icon: HardDrive, title: `文件不超过 ${sizeLabel}`, detail: "超过限制请先压缩为 MP3" },
    ...requirements.slice(1)];
  const [dragging, setDragging] = useState(false);
  const progress = useRef<HTMLDivElement>(null);
  const submitted = useRef(false);
  const showProgress = cloning || Boolean(createdVoice || creationIssue);
  const failed = Boolean(creationIssue) || createdVoice?.state === "failed";
  const succeeded = createdVoice?.state === "trained";
  const tone = failed ? "error" : succeeded ? "success" : "active";
  useEffect(() => {
    if (submitted.current && showProgress) {
      progress.current?.scrollIntoView?.({ block: "nearest" });
      submitted.current = false;
    }
  }, [showProgress, cloning]);

  const disabled = busy || cloning;
  const submit = () => {
    submitted.current = true;
    props.onSubmit();
  };

  return (
    <div className={styles.layout}>
      <form className={`panel ${styles.form}`} onSubmit={event => { event.preventDefault(); submit(); }}>
        <section className={styles.step}>
          <span aria-hidden="true" className={styles.number}>1</span>
          <div className={styles.content}>
            <h2>准备参考音频</h2>
            <p className={styles.description}>每次选择一个 MP3 或 WAV 文件，时长 30–90 秒，大小不超过 {sizeLabel}。</p>
            <label className={styles.dropzone} data-dragging={dragging} data-has-file={file ? "true" : undefined}
              onDragOver={event => { event.preventDefault(); if (!disabled) setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={event => {
                event.preventDefault();
                setDragging(false);
                if (!disabled && event.dataTransfer.files.length) props.onFiles(Array.from(event.dataTransfer.files));
              }}>
              <input aria-label="音频文件" type="file" accept=".mp3,.wav" disabled={disabled}
                onChange={event => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = "";
                  if (files.length) props.onFiles(files);
                }} />
              <span className={styles.uploadIcon} data-filled={file ? "true" : undefined}>
                {file ? <FileAudio size={20} aria-hidden="true" /> : <CloudUpload size={20} aria-hidden="true" />}
              </span>
              {file && <span className={styles.fileReady}><CheckCircle2 size={13} aria-hidden="true" /> 已选择</span>}
              <strong>{file ? file.name : "拖拽音频到这里，或点击选择文件"}</strong>
              <small>{file ? [
                cloud ? `${(file.size / 1_000_000).toFixed(2)} MB` : `${(file.size / (1024 * 1024)).toFixed(2)} MiB`,
                fileDuration !== null ? `${Math.round(fileDuration)} 秒` : null,
                "点击更换",
              ].filter(Boolean).join(" · ") : "仅支持 MP3 / WAV · 每次一个文件"}</small>
            </label>
            {file && <div className={styles.fileActions}>
              <span>文件已就绪，确认无误后即可提交创建。</span>
              <button type="button" className={styles.removeFile} disabled={disabled} onClick={props.onClearFile}>
                <X size={14} aria-hidden="true" /> 移除文件
              </button>
            </div>}
            <Feedback message={props.fileStatus} />
          </div>
        </section>
        <section className={styles.step}>
          <span aria-hidden="true" className={styles.number}>2</span>
          <div className={styles.content}>
            <div className={styles.stepHead}>
              <h2>命名并创建模型</h2>
              <button type="button" className={styles.textButton} disabled={disabled} onClick={props.onReset}>
                <RotateCcw size={13} aria-hidden="true" /> 重置本次输入
              </button>
            </div>
            <p className={styles.description}>名称用于在声音库中识别，会整理多余空白并检查是否重名。</p>
            <label htmlFor="clone-name" className={styles.fieldLabel}>声音名称</label>
            <input id="clone-name" className={styles.nameInput} placeholder="例如：林知夏 · 温和女声" maxLength={VOICE_NAME_MAX_LENGTH}
              value={props.name} onChange={event => props.onName(event.target.value)} disabled={disabled}
              aria-invalid={Boolean(props.nameHint)} aria-describedby="clone-name-hint" />
            <div className={styles.hintRow}><span id="clone-name-hint" className={props.nameHint ? styles.error : undefined}>{props.nameHint ?? "1–100 个字符，建议带上音色特征方便区分。"}</span><span>{props.name.length}/{VOICE_NAME_MAX_LENGTH}</span></div>
          </div>
        </section>
        <section className={styles.step}>
          <span aria-hidden="true" className={styles.number}>3</span>
          <div className={styles.content}>
            <h2>提交并跟进创建结果</h2>
            <p className={styles.description}>提交后需要等待 Fish Audio 分析并训练，可在声音库查看进度。</p>
            <button type="submit" className={`primary-button ${styles.submitButton}`} disabled={disabled || Boolean(props.nameHint) || awaitingReview}><Plus size={16} aria-hidden="true" />{cloning ? "正在提交…" : "提交并在 Fish Audio 创建"}</button>
            {showProgress && <div ref={progress} className={styles.progress} data-tone={tone} role="status">
              <div className={styles.progressHead}>
                <span className={styles.progressIcon} aria-hidden="true">
                  {failed ? <CircleAlert size={17} /> : succeeded ? <CheckCircle2 size={17} /> : <LoaderCircle size={17} className={styles.spinner} />}
                </span>
                <div>
                  <strong>模型创建进度</strong>
                  <p>{cloning ? "正在创建模型…" : awaitingReview ? "结果待核对" : creationIssue ? "创建失败" : createdVoice?.state === "failed" ? "训练失败" : "创建成功"}</p>
                </div>
              </div>
              {creationIssue && <p className={styles.error}>{creationIssue.text}</p>}
              {createdVoice && <p className={styles.progressDetail}>{createdVoice.state === "trained" ? "模型训练完成！" : `训练状态：${stateNames[createdVoice.state]}`}</p>}
              <div className={styles.progressActions}>
                {creationIssue?.kind === "rejected" && <button type="button" className="secondary-button" onClick={submit} disabled={disabled || Boolean(props.nameHint)}>重试创建</button>}
                {awaitingReview && <button type="button" className="secondary-button" onClick={props.onAcknowledgeUncertain}>已核对 Fish Audio，解除提交保护</button>}
                {createdVoice?.state === "trained" && <button type="button" className="secondary-button" onClick={() => props.onUse(createdVoice.id)}>使用此模型</button>}
              </div>
            </div>}
            {(!showProgress || props.cloneStatus?.error) && <Feedback message={props.cloneStatus} />}
          </div>
        </section>
      </form>
      <aside className={styles.aside} aria-label="克隆参考信息">
        <section className={`panel ${styles.card}`}>
          <h2><span className={styles.cardIcon}><ShieldCheck size={16} /></span>参考音频要求</h2>
          <ul className={styles.requirements}>{audioRequirements.map(({ icon: Icon, title, detail }) => (
            <li key={title}><span className={styles.detailIcon}><Icon size={15} /></span><div><strong>{title}</strong><small>{detail}</small></div></li>
          ))}</ul>
        </section>
      </aside>
    </div>
  );
}
