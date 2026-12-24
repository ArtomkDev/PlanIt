import React, { useEffect, useRef, useState } from "react";
import { View, Text, StyleSheet } from "react-native";
import { Monitor, DeviceMobile, SignOut, X } from "phosphor-react-native";
import { collection, onSnapshot } from "firebase/firestore";
import { removeDevice, revokeAllDeviceSessions, getDeviceId } from "../../../../utils/deviceService";
import { useScheduleActions, useScheduleData } from "../../../../context/ScheduleProvider";
import { useAppDialog } from "../../../../context/AppDialogContext";
import SettingsScreenLayout from "../../../../layouts/SettingsScreenLayout";
import { useSettingsPresentation } from "../../../../layouts/SettingsPresentationContext";
import { db } from "../../../../config/firebase";
import useAppTheme from "../../../../hooks/useAppTheme";
import { t } from "../../../../utils/i18n";
import AppButton from "../../../../components/ui/AppButton";
import IconButton from "../../../../components/ui/IconButton";
import MorphingLoader from "../../../../components/ui/MorphingLoader";
import SectionLabel from "../../../../components/ui/SectionLabel";
import { formatDeviceActivity, getDeviceActivity, getDevicePresentation } from "../../../../utils/devicePresentation";

const SERVER_WAIT_MS = 3000;

export default function DeviceManager() {
  const { user, lang } = useScheduleData();
  const { setData } = useScheduleActions();
  const dialog = useAppDialog();
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [currentDeviceId, setCurrentDeviceId] = useState(null);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(null);
  const busy = useRef(false);
  const [now, setNow] = useState(Date.now);
  const { colors } = useAppTheme();
  const label = (key, params) => t(`settings.device_screen.${key}`, lang, params);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe;
    let offline;
    setLoading(true);
    setError(null);
    setDevices([]);
    setCurrentDeviceId(null);
    if (!user?.uid) {
      setLoading(false);
      return;
    }
    const fail = () => {
      if (!active) return;
      setError("load_error");
      setLoading(false);
    };
    getDeviceId().then((id) => {
      if (!active) return;
      setCurrentDeviceId(id);
      unsubscribe = onSnapshot(collection(db, "users", user.uid, "devices"), { includeMetadataChanges: true }, (snap) => {
        if (!active) return;
        setDevices(snap.docs.map((doc) => ({ ...doc.data(), id: doc.id }))
          .filter((device) => (device.status || "active") === "active"));
        // The cache knows only this device. Wait for the others, or their list would push the sign-out button down.
        if (snap.metadata.fromCache) offline ??= setTimeout(() => setLoading(false), SERVER_WAIT_MS);
        else {
          clearTimeout(offline);
          setLoading(false);
        }
        setError((previous) => previous === "load_error" ? null : previous);
      }, fail);
    }).catch(fail);
    return () => {
      active = false;
      clearTimeout(offline);
      unsubscribe?.();
    };
  }, [user?.uid, retry]);

  async function signOutDevice(device) {
    if (busy.current || !user?.uid) return;
    busy.current = true;
    setPending(device?.id || "all");
    setError(null);
    try {
      if (device) {
        await removeDevice(user.uid, device.id);
      } else {
        try {
          await setData((data) => data, { persistLocally: true });
        } catch {
          setError("logout_save_error");
          return;
        }
        await revokeAllDeviceSessions(user.uid);
      }
    } catch (error) {
      if (error?.code === "device/service-unavailable") setError("logout_unavailable");
      else if (error?.code === "device/sign-in-required") setError("logout_sign_in_required");
      else setError("logout_error");
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  async function confirmSignOut(device) {
    const confirmed = await dialog.confirm({
      title: label("logout"),
      message: device
        ? label("logout_confirm", { device: device.title })
        : label("logout_all_confirm"),
      confirmLabel: label("logout"),
      destructive: true,
    });
    if (confirmed) signOutDevice(device);
  }

  const titles = new Map();
  const sessions = devices.map((device) => {
    const presentation = getDevicePresentation(device, lang);
    if (!titles.has(presentation.title)) titles.set(presentation.title, []);
    titles.get(presentation.title).push(device.id);
    return { ...device, ...presentation };
  });
  for (const session of sessions) {
    const ids = titles.get(session.title);
    if (ids.length === 1) continue;
    const code = session.id.slice(-6);
    const matches = ids.filter((id) => id.endsWith(code));
    const suffix = matches.length === 1 ? ` #${code}` : ` #${code}-${matches.sort().indexOf(session.id) + 1}`;
    session.title += suffix;
    session.client += suffix;
  }
  const current = sessions.find((device) => device.id === currentDeviceId);
  const { split } = useSettingsPresentation();
  const others = sessions.filter((device) => device.id !== currentDeviceId)
    .sort((a, b) => getDeviceActivity(b) - getDeviceActivity(a));

  function renderDevice(device, index) {
    const { title, mobile, platform, client } = device;
    const Icon = mobile ? DeviceMobile : Monitor;
    const isCurrent = device.id === currentDeviceId;
    const ip = device.lastIpAddress;
    const removeButton = !isCurrent && (
      <IconButton
        icon={X}
        iconSize={22}
        iconColor={colors.textColor2}
        themeColors={colors}
        accessibilityLabel={label("logout_device", { device: title })}
        disabled={!!pending}
        loading={pending === device.id}
        onPress={() => confirmSignOut(device)}
      />
    );
    const activity = isCurrent ? label("this_device") : label("last_active", { time: formatDeviceActivity(device, lang, now) });
    if (split) {
      return (
        <View key={device.id} accessibilityRole="row" style={[styles.tableRow, { borderTopColor: colors.borderColor }]}>
          <View accessibilityRole="cell" style={styles.deviceCell}>
            <Icon size={22} color={colors.textColor2} />
            <View style={styles.details}>
              <Text style={[styles.deviceTitle, { color: colors.textColor }]}>{client}</Text>
              {!!ip && ip !== "Unknown IP" && <Text selectable style={[styles.metadata, { color: colors.textColor2 }]}>{`IP: ${ip}`}</Text>}
            </View>
          </View>
          <Text accessibilityRole="cell" style={[styles.tableCell, { color: colors.textColor2 }]}>{platform}</Text>
          <Text accessibilityRole="cell" style={[styles.tableCell, { color: isCurrent ? colors.accentTextColor : colors.textColor2 }]}>{activity}</Text>
          <View accessibilityRole="cell" style={styles.actionCell}>{removeButton}</View>
        </View>
      );
    }
    return (
      <View key={device.id}>
        {index > 0 && <View style={[styles.separator, { backgroundColor: colors.borderColor }]} />}
        <View style={styles.deviceRow}>
          <View style={styles.deviceIcon} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon size={30} color={colors.textColor} weight="regular" />
          </View>
          <View style={styles.details}>
            <Text style={[styles.deviceTitle, { color: colors.textColor }]}>{title}</Text>
            <Text selectable style={[styles.metadata, { color: colors.textColor2 }]}>
              {ip && ip !== "Unknown IP" ? `IP: ${ip}` : label("location_unavailable")}
            </Text>
            <Text style={[styles.activity, { color: isCurrent ? colors.accentColor : colors.textColor2 }]}>
              {activity}
            </Text>
          </View>
          {removeButton}
        </View>
      </View>
    );
  }

  function renderSection(title, items) {
    return (
      <View style={styles.section}>
        <SectionLabel themeColors={colors} style={styles.sectionTitle}>{title}</SectionLabel>
        <View accessibilityRole={split ? "table" : undefined} style={[styles.card, { backgroundColor: colors.backgroundColor2 }]}>
          {split && (
            <View accessibilityRole="row" style={styles.tableRow}>
              {["device", "platform", "activity", "action"].map((key, index) => (
                <Text key={key} accessibilityRole="columnheader" style={[
                  index === 0 ? styles.deviceCell : index === 3 ? styles.actionCell : styles.tableCell,
                  { color: colors.textColor2, fontWeight: "700" },
                ]}>{t(`settings.layer.${key}`, lang)}</Text>
              ))}
            </View>
          )}
          {items.map(renderDevice)}
        </View>
      </View>
    );
  }

  return (
    <SettingsScreenLayout>
      <View style={styles.container}>
        <Text style={[styles.intro, { color: colors.textColor2 }]}>{label("description")}</Text>
        {loading ? (
          <View style={styles.loadingContainer}>
            <MorphingLoader size={36} color={colors.textColor2} />
            <Text style={[styles.metadata, { color: colors.textColor2 }]}>{label("loading")}</Text>
          </View>
        ) : (
          <>
            {error && (
              <View style={styles.section}>
                <Text accessibilityRole="alert" style={[styles.metadata, { color: colors.dangerColor }]}>{label(error)}</Text>
                {error === "load_error" && <AppButton variant="ghost" themeColors={colors} label={label("retry")} accessibilityLabel={label('retry')}
                  onPress={() => setRetry((value) => value + 1)} />}
              </View>
            )}
            {current && renderSection(label("current_device"), [current])}
            {others.length > 0 && renderSection(label("other_devices"), others)}
            {!devices.length && !error && <Text style={[styles.metadata, { color: colors.textColor2 }]}>{label("empty")}</Text>}
            {user && (
              <AppButton
                variant="dangerSoft"
                size="lg"
                fullWidth
                icon={SignOut}
                themeColors={colors}
                label={label("logout_all")}
                accessibilityLabel={label('logout_all')}
                disabled={!!pending}
                loading={pending === "all"}
                onPress={() => confirmSignOut(null)}
              />
            )}
            {devices.length > 0 && <Text style={[styles.securityNote, { color: colors.textColor2 }]}>{label("security_note")}</Text>}
          </>
        )}
      </View>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  tableRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, minHeight: 50, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "transparent" },
  deviceCell: { flex: 1.6, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  tableCell: { flex: 1, minWidth: 0 },
  actionCell: { width: 44, alignItems: "center" },
  container: { paddingHorizontal: 16, width: "100%" },
  intro: { fontSize: 15, lineHeight: 23, marginBottom: 28 },
  section: { marginBottom: 24 },
  sectionTitle: { marginBottom: 10, paddingHorizontal: 4 },
  card: { borderRadius: 18, overflow: "hidden" },
  deviceRow: { flexDirection: "row", alignItems: "center", paddingVertical: 18, paddingLeft: 16, paddingRight: 8, gap: 12 },
  deviceIcon: { width: 32, alignItems: "center", justifyContent: "center" },
  details: { flex: 1, minWidth: 0, gap: 4 },
  deviceTitle: { fontSize: 16, lineHeight: 22, fontWeight: "600" },
  metadata: { fontSize: 14, lineHeight: 20 },
  activity: { fontSize: 13, lineHeight: 19 },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 60 },
  securityNote: { fontSize: 13, lineHeight: 20, marginTop: 16, paddingHorizontal: 4 },
  loadingContainer: { padding: 32, alignItems: "center", gap: 16 },
});
