import { t } from "./i18n.js";
import { timestampToMs } from "./scheduleTime.js";

export const getDeviceActivity = (device) => Math.max(
  timestampToMs(device.lastSeenAt) || 0,
  timestampToMs(device.lastSyncTime) || 0,
  timestampToMs(device.lastLogin) || 0,
);

const modelText = (value) => {
  const text = typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069·]/g, " ").replace(/\s+/g, " ").trim()
    : "";
  return /^(unknown( device)?|n\/a|null|undefined|browser)$/i.test(text) ? "" : text;
};

export function getDevicePresentation(device, lang) {
  const web = device.platform?.toLowerCase() === "web";
  const source = web ? device.name || "" : device.platform || "";
  let platform = t("settings.device_screen.unknown_os", lang);
  if (/Android/i.test(source)) platform = "Android";
  else if (/iPhone|iPad|iPod|iOS/i.test(source)) platform = "iOS";
  else if (/Windows/i.test(source)) platform = "Windows";
  else if (/Mac/i.test(source)) platform = "macOS";
  else if (/CrOS/i.test(source)) platform = "ChromeOS";
  else if (/Linux/i.test(source)) platform = "Linux";
  else if (!web && source && source !== "Unknown") platform = source;

  let client = "PlanIt";
  if (web) {
    client = t("settings.device_screen.web_browser", lang);
    if (/Edg/i.test(source)) client = "Edge";
    else if (/OPR\/|Opera|OPiOS/i.test(source)) client = "Opera";
    else if (/SamsungBrowser/i.test(source)) client = "Samsung Internet";
    else if (/Chrome|CriOS/i.test(source)) client = "Chrome";
    else if (/Firefox|FxiOS/i.test(source)) client = "Firefox";
    else if (/Safari/i.test(source)) client = "Safari";
    const appleDevice = source.match(/\b(iPhone|iPad|iPod)\b/i)?.[0];
    if (appleDevice) client = `${appleDevice} (${client})`;
  } else {
    const model = modelText(device.model);
    const brand = modelText(device.brand);
    if (model && model.toLowerCase() !== platform.toLowerCase()) {
      const includeBrand = platform === "Android" && brand && !model.toLowerCase().startsWith(brand.toLowerCase());
      client = includeBrand ? `${brand} ${model}` : model;
    }
  }

  const mobile = platform === "Android" || platform === "iOS"
    || /Mobile|Tablet/i.test(source)
    || (!web && !/Windows|macOS|Linux|ChromeOS/.test(platform));
  return { title: `${platform} · ${client}`, platform, client, mobile };
}

// Windows 10 and 11 share the same legacy user agent. Client Hints report the Windows API contract.
export async function getWindowsVersion(userAgentData = globalThis.navigator?.userAgentData) {
  if (userAgentData?.platform !== "Windows" || !userAgentData.getHighEntropyValues) return null;
  try {
    const { platformVersion } = await userAgentData.getHighEntropyValues(["platformVersion"]);
    const major = Number(platformVersion?.split(".")[0]);
    if (Number.isInteger(major) && major >= 13) return "11";
    if (Number.isInteger(major) && major >= 1 && major <= 10) return "10";
  } catch {
    // Browsers can withhold high-entropy hints.
  }
  return null;
}

export function formatDeviceActivity(device, lang, now = Date.now()) {
  const timestamp = getDeviceActivity(device);
  if (!timestamp) return t("settings.device_screen.unknown_date", lang);
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 60) return t("settings.device_screen.just_now", lang);
  const units = [[31536000, "year"], [2592000, "month"], [86400, "day"], [3600, "hour"], [60, "minute"]];
  const [size, unit] = units.find(([size]) => seconds >= size);
  return t(`settings.device_screen.relative_time.${unit}`, lang, { count: Math.floor(seconds / size) });
}
