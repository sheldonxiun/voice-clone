"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@voice-clone/studio/components/ui/alert-dialog";
import styles from "./library-panel.module.css";

interface DeleteVoiceDialogProps {
  cloud?: boolean;
  open: boolean;
  voiceName: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

export function DeleteVoiceDialog({ cloud = false, open, voiceName, busy, onOpenChange, onConfirm }: DeleteVoiceDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className={styles.dialog}>
        <AlertDialogHeader>
          <AlertDialogTitle>删除声音模型</AlertDialogTitle>
          <AlertDialogDescription>
            确定删除「{voiceName}」吗？{cloud ? "此操作将同时删除所有获准访问成员共用的云端声音记录和 Fish Audio 上的私有声音，所有成员都将无法再使用，无法恢复。" : "此操作将同时删除本地记录和 Fish Audio 上的私有声音，无法恢复。"}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction className={styles.confirm} disabled={busy} onClick={onConfirm}>
            确认删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
