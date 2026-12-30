import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { DownloadSimple, Flag, Paperclip } from "phosphor-react-native";
import { scheduleFileSharing, projectedFileKeys, validSharedFileKey } from "../../../shared/sharedFileRefs.cjs";
import { useAppDialog } from "../../context/AppDialogContext";
import { useScheduleData } from "../../context/ScheduleProvider";
import {
  downloadSharedAttachment, formatFileSize, getAttachmentTypeLabel, requestSharedAttachments,
} from "../../services/attachmentService";
import { t } from "../../utils/i18n";
import AppButton from "../ui/AppButton";
import IconButton from "../ui/IconButton";

const PAGE_SIZE = 10;
const fileLists = new Set();

export default function SharedScheduleFiles({ code, schedule, fileKeys, themeColors, lang }) {
  const { user } = useScheduleData();
  if (!scheduleFileSharing.enabled || !user?.emailVerified || !code) return null;
  const keys = schedule ? [...projectedFileKeys(schedule)] : Array.isArray(fileKeys) && fileKeys.filter(validSharedFileKey);
  if (!keys?.length) return null;
  return <FileList key={[user.uid, code, ...keys].join(":")} uid={user.uid} code={code}
    keys={keys} themeColors={themeColors} lang={lang} />;
}

function FileList({ uid, code, keys, themeColors, lang }) {
  const dialog = useAppDialog();
  const [files, setFiles] = useState(null);
  const [offset, setOffset] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const controller = useRef(null);

  const close = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setFiles(null);
    setOffset(0);
    setMessage("");
    setBusy("");
  }, []);
  useEffect(() => {
    const invalidate = change => {
      if (change.uid !== uid || change.request === controller.current) return;
      if (change.action === "report") {
        if (change.code === code && keys.includes(change.key)) close();
        return;
      }
      // Different codes can have the same anonymous author. Recheck other lists on demand.
      if (change.action === "block" || change.code === code) close();
      if (change.code === code) setBlocked(change.action === "block");
    };
    fileLists.add(invalidate);
    return () => { fileLists.delete(invalidate); };
  }, [close, uid, code, keys]);

  useEffect(() => () => controller.current?.abort(), []);

  const run = async (action, file) => {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    const { signal } = request;
    setBusy(action + (file?.key || ""));
    setMessage("");
    try {
      if (action === "block" || action === "report") {
        const confirmed = await dialog.confirm({
          title: t("share.files." + action + "_title", lang),
          message: t("share.files." + action + "_hint", lang),
          confirmLabel: t("share.files." + action, lang),
          destructive: true,
        });
        if (!confirmed || signal.aborted) return;
      }
      if (action === "download") {
        await downloadSharedAttachment(uid, code, file, signal);
        return;
      }
      const result = await requestSharedAttachments(uid, code, {
        action, key: file?.key,
        ...(action === "list" && { keys: keys.slice(offset, offset + PAGE_SIZE) }),
      }, signal);
      if (signal.aborted) return;
      if (action !== "list") {
        for (const invalidate of fileLists) invalidate({ uid, code, action, key: file?.key, request });
      }
      if (action === "report") {
        setFiles(current => current.filter(item => item.key !== file.key));
        setMessage("reported");
      } else if (action === "list" && !result.blocked) {
        setFiles(current => [...(current || []), ...result.files]);
        setOffset(offset + PAGE_SIZE);
      } else {
        close();
        setBlocked(result.blocked);
      }
    } catch (error) {
      if (!signal.aborted) {
        const unavailable = error?.status === 403 || error?.status === 404;
        if (unavailable) close();
        setMessage(unavailable ? "unavailable" : error?.status === 429 ? "try_later" : "failed");
      }
    } finally {
      if (controller.current === request) {
        controller.current = null;
        setBusy("");
      }
    }
  };

  const label = key => t("share.files." + key, lang);
  const note = [styles.note, { color: themeColors.textColor2 }];
  return <View style={[styles.container, { backgroundColor: themeColors.backgroundColor2 }]}>
    {blocked ? <>
      <Text style={note}>{label("blocked")}</Text>
      <AppButton variant="secondary" label={label("unblock")} themeColors={themeColors}
        loading={busy === "unblock"} onPress={() => run("unblock")} />
    </> : <>
      <AppButton icon={Paperclip} variant="secondary" themeColors={themeColors}
        label={label(files ? "hide" : "show")} aria-expanded={!!files}
        loading={!files && busy === "list"} onPress={files ? close : () => run("list")} />
      {files && <>
        {!!files.length && <Text style={note}>{label("warning")}</Text>}
        {!files.length && !message && offset >= keys.length && <Text style={note}>{label("unavailable")}</Text>}
        {files.map(file => <View key={file.key} style={[styles.row, { borderColor: themeColors.borderColor }]}>
          <View style={styles.name}>
            <Text numberOfLines={3} style={[styles.title, { color: themeColors.textColor }]}>{file.name}</Text>
            <Text style={note}>{[getAttachmentTypeLabel(file), formatFileSize(file.size, lang)].filter(Boolean).join(" · ")}</Text>
          </View>
          <IconButton icon={DownloadSimple} themeColors={themeColors} disabled={!!busy}
            accessibilityLabel={t("share.files.download", lang, { name: file.name })}
            loading={busy === "download" + file.key} onPress={() => run("download", file)} />
          <IconButton icon={Flag} themeColors={themeColors} disabled={!!busy}
            accessibilityLabel={t("share.files.report_file", lang, { name: file.name })}
            loading={busy === "report" + file.key} onPress={() => run("report", file)} />
        </View>)}
        {offset < keys.length && <AppButton variant="ghost" themeColors={themeColors}
          label={t("settings.files.show_more", lang)} loading={busy === "list"} disabled={!!busy}
          onPress={() => run("list")} />}
        <AppButton variant="dangerSoft" themeColors={themeColors} label={label("block")}
          disabled={!!busy} onPress={() => run("block")} />
      </>}
    </>}
    {!!message && <Text accessibilityLiveRegion="polite" style={note}>{label(message)}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  container: { padding: 10, gap: 8, borderRadius: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 4, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  name: { minWidth: 0, flex: 1, gap: 2 },
  title: { fontSize: 15, fontWeight: "600" },
  note: { fontSize: 13, lineHeight: 18 },
});
