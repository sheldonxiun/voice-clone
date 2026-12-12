"use client";

import { memo, useRef, useState, type KeyboardEvent } from "react";
import { AudioLines, ChevronDown, Download, Headphones, LoaderCircle, Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import type { Voice } from "@voice-clone/shared/types";
import styles from "./tts-panel.module.css";

interface PanelMessage {
  text: string;
  error?: boolean;
}

interface TtsPanelProps {
  voices: Voice[];
  selectedId: string;
  onSelect: (id: string) => void;
  text: string;
  onText: (text: string) => void;
  audioUrl: string | null;
  speechStatus: PanelMessage | null;
  voiceStatus: PanelMessage | null;
  generating: boolean;
  busy: boolean;
  listing: boolean;
  onSubmit: () => void;
  onLibrary: () => void;
  onClone: () => void;
}

function Feedback({ message }: { message: PanelMessage | null }) {
  if (!message) return null;
  return <p role={message.error ? "alert" : "status"} className={message.error ? styles.error : styles.note}>{message.text}</p>;
}

function formatTime(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const AudioResult = memo(function AudioResult({ url }: { url: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playbackError, setPlaybackError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const progress = duration > 0 ? Math.min(100, currentTime / duration * 100) : 0;

  async function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    setPlaybackError(false);
    try {
      if (audio.error) audio.load();
      if (audio.ended) audio.currentTime = 0;
      await audio.play();
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setPlaybackError(true);
      setWaiting(false);
    }
  }

  return (
    <div className={styles.result}>
      <audio ref={audioRef} preload="metadata" src={url} aria-label="试听生成的语音"
        onDurationChange={event => {
          const value = event.currentTarget.duration;
          setDuration(Number.isFinite(value) && value > 0 ? value : 0);
        }}
        onTimeUpdate={event => setCurrentTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPlaying={() => setWaiting(false)}
        onPause={() => { setPlaying(false); setWaiting(false); }}
        onEnded={() => { setPlaying(false); setWaiting(false); }}
        onWaiting={() => setWaiting(true)}
        onVolumeChange={event => {
          setMuted(event.currentTarget.muted);
          setVolume(event.currentTarget.volume);
        }}
        onError={() => { setPlaybackError(true); setPlaying(false); setWaiting(false); }}
        onCanPlay={() => { setPlaybackError(false); setWaiting(false); }} />
      <div className={styles.player} role="group" aria-label="音频播放器">
        <div className={styles.transport}>
          <button type="button" className={styles.playButton} onClick={togglePlayback}
            aria-label={playing ? "暂停语音" : "播放语音"}>
            {waiting && playing ? <LoaderCircle size={20} className={styles.spinner} aria-hidden="true" />
              : playing ? <Pause size={20} fill="currentColor" aria-hidden="true" />
                : <Play size={20} fill="currentColor" aria-hidden="true" />}
          </button>
          <div className={styles.timeline}>
            <input type="range" className={styles.slider} min={0} max={duration || 1} step={0.01}
              value={Math.min(currentTime, duration)} disabled={!duration || playbackError}
              aria-label="播放进度" aria-valuetext={`${formatTime(currentTime)} / ${formatTime(duration)}`}
              style={{ backgroundImage: `linear-gradient(90deg, var(--primary) ${progress}%, #40362c ${progress}%)` }}
              onChange={event => {
                const audio = audioRef.current;
                if (!audio) return;
                audio.currentTime = Number(event.currentTarget.value);
                setCurrentTime(audio.currentTime);
              }} />
            <div className={styles.time}><span>{formatTime(currentTime)}</span><span>{formatTime(duration)}</span></div>
          </div>
        </div>
        <div className={styles.playerActions}>
          <div className={styles.volume}>
            <button type="button" className={styles.muteButton} aria-label={muted || volume === 0 ? "取消静音" : "静音"}
              onClick={() => {
                const audio = audioRef.current;
                if (!audio) return;
                if (audio.volume === 0) audio.volume = 1;
                audio.muted = !(muted || volume === 0);
              }}>
              {muted || volume === 0 ? <VolumeX size={17} aria-hidden="true" /> : <Volume2 size={17} aria-hidden="true" />}
            </button>
            <input type="range" className={styles.slider} min={0} max={1} step={0.01}
              value={muted ? 0 : volume} aria-label="音量" aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
              onChange={event => {
                const audio = audioRef.current;
                if (!audio) return;
                audio.volume = Number(event.currentTarget.value);
                audio.muted = false;
              }} />
          </div>
          <a className={`secondary-button ${styles.download}`} href={url} download="speech.mp3">
            <Download size={15} aria-hidden="true" /> 下载 MP3
          </a>
        </div>
      </div>
      {playbackError && <p role="alert" className={styles.error}>音频无法播放，请重试播放或重新生成。</p>}
    </div>
  );
});

const TEXT_LIMIT = 5000;

export function TtsPanel({
  voices, selectedId, onSelect, text, onText, audioUrl, speechStatus, voiceStatus,
  generating, busy, listing, onSubmit, onLibrary, onClone,
}: TtsPanelProps) {
  const ready = voices.filter((voice) => voice.state === "trained");
  const hasSelection = ready.some((voice) => voice.id === selectedId);
  const canSubmit = hasSelection && !!text.trim() && text.length <= TEXT_LIMIT && !generating && !busy;
  const counterWarning = text.length > TEXT_LIMIT * 0.9;

  function handleTextKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) onSubmit();
  }

  return (
    <div className={styles.layout}>
      <form className={`panel ${styles.editor}`} onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) onSubmit();
      }}>
        <div className={styles.field}>
          <label htmlFor="voice-select">选择声音</label>
          <div className={styles.selectWrap}>
            <select id="voice-select" value={hasSelection ? selectedId : ""}
              disabled={!ready.length || generating || busy} onChange={(event) => onSelect(event.target.value)}>
              <option value="" disabled>{listing && !ready.length ? "正在读取声音…" : "请选择已就绪的声音"}</option>
              {ready.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </div>
          <Feedback message={voiceStatus?.error || ready.length === 0 ? voiceStatus : null} />
          {!listing && ready.length === 0 && (
            <div className={styles.noVoices}>
              <p>{voiceStatus?.error ? "可前往声音库重新加载。" : voices.length ? "暂无已就绪的声音，可在声音库查看模型状态。" : "先克隆一个声音，训练完成后即可合成。"}</p>
              <button type="button" className="secondary-button" onClick={voices.length || voiceStatus?.error ? onLibrary : onClone}>
                {voices.length || voiceStatus?.error ? "前往声音库" : "前往克隆声音"}
              </button>
            </div>
          )}
        </div>
        <div className={styles.field}>
          <div className={styles.fieldHeader}>
            <label htmlFor="speech-text">输入文本</label>
            <div className={styles.textMeta}>
              <span id="speech-length" className={counterWarning ? `${styles.counter} ${styles.counterWarning}` : styles.counter}>{text.length}/{TEXT_LIMIT}</span>
              <button type="button" className={styles.clearText} disabled={!text || generating} onClick={() => onText("")}>
                <X size={12} aria-hidden="true" /> 清空文本
              </button>
            </div>
          </div>
          <textarea id="speech-text" value={text} onChange={(event) => onText(event.target.value)}
            onKeyDown={handleTextKeyDown} maxLength={TEXT_LIMIT} rows={8} disabled={generating}
            aria-describedby="speech-length" aria-keyshortcuts="Control+Enter Meta+Enter"
            placeholder="输入想让这个声音朗读的文字…" />
          <p className={styles.shortcut}>按 <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Enter</kbd> 快速生成</p>
        </div>
        <button type="submit" className={`primary-button ${styles.generate}`} disabled={!canSubmit}>
          {generating ? <LoaderCircle size={17} className={styles.spinner} aria-hidden="true" /> : <AudioLines size={17} aria-hidden="true" />}
          {generating ? "正在生成…" : "生成语音"}
        </button>
        <Feedback message={speechStatus} />
      </form>

      <section className={`panel ${styles.output}`} aria-labelledby="speech-result">
        <h2 id="speech-result"><span className={styles.icon}><Headphones size={17} aria-hidden="true" /></span>生成的语音</h2>
        {audioUrl ? <AudioResult key={audioUrl} url={audioUrl} /> : generating ? (
          <div className={styles.generating}>
            <div className={styles.wave} aria-hidden="true">
              <span /><span /><span /><span /><span /><span /><span />
            </div>
            <p role="status">正在合成朗读音频…</p>
          </div>
        ) : (
          <div className={styles.empty}>
            <Volume2 size={26} aria-hidden="true" />
            <p>生成后可在这里试听并下载 MP3。</p>
          </div>
        )}
      </section>
    </div>
  );
}
