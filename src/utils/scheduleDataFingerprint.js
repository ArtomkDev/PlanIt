const UNDEFINED_SENTINEL = "__planit_undefined__";
const CIRCULAR_SENTINEL = "__planit_circular__";
const DEPTH_LIMIT_SENTINEL = "__planit_max_depth__";
const MAX_FINGERPRINT_DEPTH = 64;

const normalizeScalar = (value) => {
  if (value === undefined) return UNDEFINED_SENTINEL;
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value !== "object") return String(value);
  return null;
};

const isCompositeValue = (value) => (
  value !== null
  && typeof value === "object"
  && !(value instanceof Date)
  && typeof value.toMillis !== "function"
);

const normalizeForFingerprint = (value, seen, depth = 0) => {
  if (!isCompositeValue(value)) return normalizeScalar(value);
  if (seen.has(value)) return CIRCULAR_SENTINEL;
  if (depth >= MAX_FINGERPRINT_DEPTH) return DEPTH_LIMIT_SENTINEL;

  seen.add(value);
  let normalized;
  if (Array.isArray(value)) {
    normalized = value.map((item) => normalizeForFingerprint(item, seen, depth + 1));
  } else {
    normalized = {};
    Object.keys(value).sort().forEach((key) => {
      normalized[key] = normalizeForFingerprint(value[key], seen, depth + 1);
    });
  }
  seen.delete(value);
  return normalized;
};

const sortSchedulesById = (schedules) => (
  [...schedules].sort((left, right) => (
    String(left?.id ?? "").localeCompare(String(right?.id ?? ""))
  ))
);

const normalizeScheduleData = (data) => {
  const normalized = normalizeForFingerprint(data, new WeakSet(), 0);
  if (!normalized || !Array.isArray(normalized.schedules)) return normalized;

  return {
    ...normalized,
    // Firestore does not guarantee collection order. Everything within an
    // individual schedule stays ordered because that order is user data.
    schedules: sortSchedulesById(normalized.schedules),
  };
};

const areValuesEquivalent = (left, right, leftSeen, rightSeen, depth, isRoot) => {
  if (left === right || (Number.isNaN(left) && Number.isNaN(right))) return true;

  const leftComposite = isCompositeValue(left);
  const rightComposite = isCompositeValue(right);
  if (!leftComposite && !rightComposite) {
    return normalizeScalar(left) === normalizeScalar(right);
  }
  if (!leftComposite || !rightComposite) {
    return getScheduleDataFingerprint(left) === getScheduleDataFingerprint(right);
  }
  if (
    depth >= MAX_FINGERPRINT_DEPTH
    || leftSeen.has(left)
    || rightSeen.has(right)
  ) {
    return getScheduleDataFingerprint(left) === getScheduleDataFingerprint(right);
  }

  const leftIsArray = Array.isArray(left);
  const rightIsArray = Array.isArray(right);
  if (leftIsArray !== rightIsArray) return false;

  leftSeen.add(left);
  rightSeen.add(right);
  try {
    if (leftIsArray) {
      if (left.length !== right.length) return false;
      for (let index = 0; index < left.length; index += 1) {
        if (!areValuesEquivalent(left[index], right[index], leftSeen, rightSeen, depth + 1, false)) {
          return false;
        }
      }
      return true;
    }

    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;

    for (let index = 0; index < leftKeys.length; index += 1) {
      const key = leftKeys[index];
      if (!Object.prototype.hasOwnProperty.call(right, key)) return false;

      const leftVal = left[key];
      const rightVal = right[key];
      if (isRoot && key === "schedules" && Array.isArray(leftVal) && Array.isArray(rightVal)) {
        if (leftVal === rightVal) continue;
        if (leftVal.length !== rightVal.length) return false;
        let sameIdOrder = true;
        for (let i = 0; i < leftVal.length; i += 1) {
          if (String(leftVal[i]?.id ?? "") !== String(rightVal[i]?.id ?? "")) {
            sameIdOrder = false;
            break;
          }
        }
        const leftSchedules = sameIdOrder ? leftVal : sortSchedulesById(leftVal);
        const rightSchedules = sameIdOrder ? rightVal : sortSchedulesById(rightVal);
        if (!areValuesEquivalent(leftSchedules, rightSchedules, leftSeen, rightSeen, depth + 1, false)) {
          return false;
        }
        continue;
      }

      if (!areValuesEquivalent(leftVal, rightVal, leftSeen, rightSeen, depth + 1, false)) {
        return false;
      }
    }
    return true;
  } finally {
    leftSeen.delete(left);
    rightSeen.delete(right);
  }
};

export const getScheduleDataFingerprint = (data) => {
  if (data === undefined) return UNDEFINED_SENTINEL;
  return JSON.stringify(normalizeScheduleData(data));
};

export const hasScheduleDataChanged = (previousData, nextData) => (
  !areValuesEquivalent(previousData, nextData, new WeakSet(), new WeakSet(), 0, true)
);
