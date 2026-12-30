type NetworkInformation = {
  saveData?: boolean;
  effectiveType?: string;
};

export type DeviceHints = {
  connection?: NetworkInformation;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  reducedMotion?: boolean;
};

const SLOW_CONNECTIONS = new Set(["slow-2g", "2g", "3g"]);
const LOW_MEMORY_GB = 2;
const LOW_CORE_COUNT = 2;

export function isSlowConnection(connection?: NetworkInformation): boolean {
  return Boolean(connection?.saveData) || SLOW_CONNECTIONS.has(String(connection?.effectiveType || ""));
}

/**
 * Whether megabytes of decorative sprites would cost this visitor more than they
 * give. Browsers without these hints (Safari, Firefox) report nothing, and an
 * unknown value must never read as "weak".
 */
export function prefersStillScene(hints: DeviceHints): boolean {
  if (hints.reducedMotion || isSlowConnection(hints.connection)) return true;
  if (hints.deviceMemory && hints.deviceMemory <= LOW_MEMORY_GB) return true;
  return Boolean(hints.hardwareConcurrency && hints.hardwareConcurrency <= LOW_CORE_COUNT);
}

export function readDeviceHints(): DeviceHints {
  if (typeof navigator === "undefined") return {};
  const source = navigator as Navigator & { connection?: NetworkInformation; deviceMemory?: number };
  return {
    connection: source.connection,
    deviceMemory: source.deviceMemory,
    hardwareConcurrency: source.hardwareConcurrency,
    reducedMotion: typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
}
