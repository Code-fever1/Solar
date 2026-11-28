import AsyncStorage from "@react-native-async-storage/async-storage";

export type DeviceCategory =
  | "ac"
  | "motor"
  | "fridge"
  | "geyser"
  | "fan"
  | "washer"
  | "lights"
  | "tv"
  | "custom";

export type DeviceControlType = "smart" | "smart_switch";

export type AutomationRule =
  | "manual"
  | "auto_eco"
  | "solar_only"
  | "shed_on_import"
  | "essential";

export type SmartControlState =
  | {
      kind: "ac";
      tempC: number;
      minC: number;
      maxC: number;
      mode: "turbo" | "cool" | "eco";
    }
  | {
      kind: "fan";
      speed: number;
      maxSpeed: number;
      eco: boolean;
    }
  | {
      kind: "thermostat";
      tempC: number;
      minC: number;
      maxC: number;
      eco: boolean;
    };

export type SmartDevice = {
  id: string;
  name: string;
  room: string;
  category: DeviceCategory;
  controlType: DeviceControlType;
  isOn: boolean;
  isEssential: boolean;
  ratedWatts: number;
  standbyWatts: number;
  reportedWatts?: number | null;
  smartControl?: SmartControlState;
  switchMeta?: {
    switchLabel: string;
    protocol: "Tuya WiFi" | "Smart Relay" | "Smart Plug";
    online: boolean;
  };
  autoRule: AutomationRule;
  todayKwh: number;
};

export type LiveEnergyContext = {
  solarW: number;
  homeLoadW: number;
  gridDirection: "import" | "export" | "idle";
  gridExchangeW: number;
  isUps: boolean;
  isGridOffline: boolean;
};

export type DeviceOptimizationAction = {
  deviceId: string;
  deviceName: string;
  actionType: "adjust" | "switch_off" | "switch_on";
  summary: string;
  reason: string;
  savingsW: number;
  patch: Partial<SmartDevice>;
};

export type OptimizationPlan = {
  mode: "ups" | "deficit" | "surplus" | "balanced";
  headline: string;
  totalSavingsW: number;
  actions: DeviceOptimizationAction[];
};

export type DevicePreset = {
  id: string;
  label: string;
  defaultName: string;
  defaultRoom: string;
  category: DeviceCategory;
  controlType: DeviceControlType;
  ratedWatts: number;
  isEssential: boolean;
  autoRule: AutomationRule;
  smartControl?: SmartControlState;
  switchMeta?: SmartDevice["switchMeta"];
};

const SMART_DEVICES_STORAGE_KEY = "voltix.smartDevices.v1";
const AUTO_OPT_STORAGE_KEY = "voltix.smartDevices.autoOpt.v1";

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function computeDeviceWatts(device: SmartDevice): number {
  if (device.reportedWatts != null) {
    return device.isOn ? Math.max(0, Math.round(device.reportedWatts)) : device.standbyWatts;
  }
  if (!device.isOn) return device.standbyWatts;

  if (device.controlType === "smart" && device.smartControl) {
    const sc = device.smartControl;
    if (sc.kind === "ac") {
      const base = sc.mode === "turbo" ? 1.15 : sc.mode === "cool" ? 0.88 : 0.56;
      const mult = clamp(base + (24 - sc.tempC) * 0.055, 0.32, 1.25);
      return Math.max(0, Math.round((device.ratedWatts * mult) / 5) * 5);
    }
    if (sc.kind === "fan") {
      const speedRatio = sc.maxSpeed > 0 ? clamp(sc.speed / sc.maxSpeed, 0.1, 1) : 1;
      const mult = (0.3 + 0.7 * speedRatio) * (sc.eco ? 0.72 : 1.0);
      return Math.max(0, Math.round(device.ratedWatts * mult));
    }
    if (sc.kind === "thermostat") {
      const ecoFactor = sc.eco ? 0.65 : 1.0;
      const tempFactor = clamp(0.65 + ((sc.tempC - 40) / 30) * 0.45, 0.55, 1.15);
      return Math.max(0, Math.round((device.ratedWatts * ecoFactor * tempFactor) / 5) * 5);
    }
  }

  return Math.max(0, Math.round(device.ratedWatts));
}

export function formatWatts(w: number): string {
  if (Math.abs(w) < 1000) return `${Math.round(w)}W`;
  return `${(w / 1000).toFixed(2)}kW`;
}

export function formatDeviceSublabel(device: SmartDevice): string {
  if (device.controlType === "smart" && device.smartControl) {
    const sc = device.smartControl;
    if (sc.kind === "ac") {
      const modeLabel = sc.mode === "turbo" ? "Turbo" : sc.mode === "eco" ? "Eco" : "Cool";
      return `${sc.tempC}°C · ${modeLabel}`;
    }
    if (sc.kind === "fan") {
      return `Speed ${sc.speed}${sc.eco ? " · Eco" : ""}`;
    }
    if (sc.kind === "thermostat") {
      return `${sc.tempC}°C${sc.eco ? " · Eco" : ""}`;
    }
  }
  return device.switchMeta?.switchLabel ?? "Smart Switch";
}

export function buildOptimizationPlan(
  devices: SmartDevice[],
  live: LiveEnergyContext,
): OptimizationPlan {
  const activeW = devices.reduce((sum, d) => sum + (d.isOn ? computeDeviceWatts(d) : 0), 0);

  // Priority 1: UPS / Grid Offline
  if (live.isUps || live.isGridOffline) {
    const actions: DeviceOptimizationAction[] = [];
    for (const d of devices) {
      if (!d.isOn || d.isEssential) continue;
      const w = computeDeviceWatts(d);
      if (w < 120) continue;
      actions.push({
        deviceId: d.id,
        deviceName: d.name,
        actionType: "switch_off",
        summary: d.controlType === "smart" ? "Turn Off" : "Switch Off",
        reason: "Backup power active",
        savingsW: w,
        patch: { isOn: false },
      });
    }
    const totalSavingsW = actions.reduce((sum, a) => sum + a.savingsW, 0);
    return {
      mode: "ups",
      headline:
        actions.length > 0
          ? `Backup active · Shed ${actions.length} non-essential load${actions.length > 1 ? "s" : ""} (-${formatWatts(totalSavingsW)})`
          : "Backup active · Essential loads only",
      totalSavingsW,
      actions,
    };
  }

  // Priority 2: Grid Import / Solar Deficit
  if (live.gridDirection === "import" || activeW > live.solarW + 100) {
    const actions: DeviceOptimizationAction[] = [];

    // Prefer adjusting smart devices cleanly before shutting off switches
    for (const d of devices) {
      if (!d.isOn || d.controlType !== "smart" || !d.smartControl) continue;
      const currentW = computeDeviceWatts(d);
      const sc = d.smartControl;

      if (sc.kind === "ac" && (sc.mode !== "eco" || sc.tempC < 26)) {
        const target: SmartControlState = {
          ...sc,
          mode: "eco",
          tempC: clamp(Math.max(26, sc.tempC), sc.minC, sc.maxC),
        };
        const targetW = computeDeviceWatts({ ...d, smartControl: target });
        const savingsW = currentW - targetW;
        if (savingsW >= 30) {
          actions.push({
            deviceId: d.id,
            deviceName: d.name,
            actionType: "adjust",
            summary: `${target.tempC}°C Eco`,
            reason: "Lower AC draw while staying cool",
            savingsW,
            patch: { smartControl: target },
          });
        }
      } else if (sc.kind === "fan" && (sc.speed > 3 || !sc.eco)) {
        const target: SmartControlState = {
          ...sc,
          speed: Math.min(3, sc.speed),
          eco: true,
        };
        const targetW = computeDeviceWatts({ ...d, smartControl: target });
        const savingsW = currentW - targetW;
        if (savingsW >= 5) {
          actions.push({
            deviceId: d.id,
            deviceName: d.name,
            actionType: "adjust",
            summary: `Spd ${target.speed} Eco`,
            reason: "Trim fan draw",
            savingsW,
            patch: { smartControl: target },
          });
        }
      } else if (sc.kind === "thermostat" && (!sc.eco || sc.tempC > 50)) {
        const target: SmartControlState = {
          ...sc,
          tempC: clamp(Math.min(50, sc.tempC), sc.minC, sc.maxC),
          eco: true,
        };
        const targetW = computeDeviceWatts({ ...d, smartControl: target });
        const savingsW = currentW - targetW;
        if (savingsW >= 40) {
          actions.push({
            deviceId: d.id,
            deviceName: d.name,
            actionType: "adjust",
            summary: `${target.tempC}°C Eco`,
            reason: "Reduce heating draw",
            savingsW,
            patch: { smartControl: target },
          });
        }
      }
    }

    // Check heavy or sheddable non-essential smart switches
    for (const d of devices) {
      if (!d.isOn || d.controlType !== "smart_switch" || d.isEssential) continue;
      const currentW = computeDeviceWatts(d);
      if (
        currentW >= 250 ||
        d.autoRule === "shed_on_import" ||
        d.autoRule === "solar_only"
      ) {
        actions.push({
          deviceId: d.id,
          deviceName: d.name,
          actionType: "switch_off",
          summary: "Switch Off",
          reason: "Grid import · save via smart switch",
          savingsW: currentW,
          patch: { isOn: false },
        });
      }
    }

    if (actions.length > 0) {
      const totalSavingsW = actions.reduce((sum, a) => sum + a.savingsW, 0);
      const adjustCount = actions.filter((a) => a.actionType === "adjust").length;
      const offActions = actions.filter((a) => a.actionType === "switch_off");
      const prefix = live.gridDirection === "import" ? "Grid importing" : "Loads exceed solar";

      const parts: string[] = [];
      if (adjustCount > 0) {
        parts.push(`Adjust ${adjustCount} smart device${adjustCount > 1 ? "s" : ""}`);
      }
      if (offActions.length === 1) {
        parts.push(`shed ${offActions[0].deviceName.split(" (")[0]}`);
      } else if (offActions.length > 1) {
        parts.push(`shed ${offActions.length} switches`);
      }

      return {
        mode: "deficit",
        headline: `${prefix} · ${parts.join(" & ")} to save ${formatWatts(totalSavingsW)}`,
        totalSavingsW,
        actions,
      };
    }
  }

  // Priority 3: Solar Surplus
  if (live.gridDirection === "export" || live.solarW > activeW + 400) {
    const surplusW = Math.max(0, live.solarW - activeW);
    const actions: DeviceOptimizationAction[] = [];
    for (const d of devices) {
      if (d.isOn || d.isEssential || d.autoRule !== "solar_only") continue;
      if (d.ratedWatts <= surplusW + 250) {
        actions.push({
          deviceId: d.id,
          deviceName: d.name,
          actionType: "switch_on",
          summary: "Run on Solar",
          reason: "Free solar surplus available",
          savingsW: 0,
          patch: { isOn: true },
        });
      }
    }
    if (actions.length > 0) {
      return {
        mode: "surplus",
        headline: `Solar surplus · ${actions.length} flexible load${actions.length > 1 ? "s" : ""} ready to run`,
        totalSavingsW: 0,
        actions,
      };
    }
  }

  // Default: Balanced / Already Optimized
  return {
    mode: "balanced",
    headline: "Running loads match current solar",
    totalSavingsW: 0,
    actions: [],
  };
}

export function applyOptimizationActions(
  devices: SmartDevice[],
  actions: DeviceOptimizationAction[],
  includeSwitchOn = false,
): SmartDevice[] {
  const byId = new Map<string, DeviceOptimizationAction>();
  for (const action of actions) {
    if (!includeSwitchOn && action.actionType === "switch_on") continue;
    byId.set(action.deviceId, action);
  }
  if (byId.size === 0) return devices;

  return devices.map((d) => {
    const action = byId.get(d.id);
    if (!action) return d;
    return { ...d, ...action.patch };
  });
}

export const DEFAULT_SMART_DEVICES: SmartDevice[] = [
  {
    id: "ac-lounge",
    name: "Lounge Inverter AC",
    room: "Lounge",
    category: "ac",
    controlType: "smart",
    isOn: true,
    isEssential: false,
    ratedWatts: 1450,
    standbyWatts: 0,
    smartControl: { kind: "ac", tempC: 23, minC: 16, maxC: 30, mode: "cool" },
    autoRule: "auto_eco",
    todayKwh: 3.4,
  },
  {
    id: "motor-water",
    name: "Water Motor (1 HP)",
    room: "Utility",
    category: "motor",
    controlType: "smart_switch",
    isOn: true,
    isEssential: false,
    ratedWatts: 780,
    standbyWatts: 0,
    switchMeta: {
      switchLabel: "Tuya 16A Switch",
      protocol: "Tuya WiFi",
      online: true,
    },
    autoRule: "shed_on_import",
    todayKwh: 0.65,
  },
  {
    id: "fridge-kitchen",
    name: "Kitchen Fridge",
    room: "Kitchen",
    category: "fridge",
    controlType: "smart_switch",
    isOn: true,
    isEssential: true,
    ratedWatts: 145,
    standbyWatts: 0,
    switchMeta: {
      switchLabel: "Smart Plug",
      protocol: "Smart Plug",
      online: true,
    },
    autoRule: "essential",
    todayKwh: 1.8,
  },
  {
    id: "fan-master",
    name: "Master Ceiling Fan",
    room: "Master Bed",
    category: "fan",
    controlType: "smart",
    isOn: true,
    isEssential: false,
    ratedWatts: 55,
    standbyWatts: 0,
    smartControl: { kind: "fan", speed: 4, maxSpeed: 5, eco: false },
    autoRule: "auto_eco",
    todayKwh: 0.42,
  },
  {
    id: "lights-living",
    name: "Living Room Lights",
    room: "Lounge",
    category: "lights",
    controlType: "smart_switch",
    isOn: true,
    isEssential: false,
    ratedWatts: 48,
    standbyWatts: 0,
    switchMeta: {
      switchLabel: "4-Gang Switch",
      protocol: "Tuya WiFi",
      online: true,
    },
    autoRule: "manual",
    todayKwh: 0.28,
  },
  {
    id: "geyser-bath",
    name: "Electric Geyser",
    room: "Bath",
    category: "geyser",
    controlType: "smart",
    isOn: false,
    isEssential: false,
    ratedWatts: 1500,
    standbyWatts: 0,
    smartControl: { kind: "thermostat", tempC: 58, minC: 40, maxC: 70, eco: false },
    autoRule: "solar_only",
    todayKwh: 0.0,
  },
  {
    id: "washer-laundry",
    name: "Washing Machine",
    room: "Laundry",
    category: "washer",
    controlType: "smart_switch",
    isOn: false,
    isEssential: false,
    ratedWatts: 520,
    standbyWatts: 0,
    switchMeta: {
      switchLabel: "Smart Plug",
      protocol: "Smart Plug",
      online: true,
    },
    autoRule: "solar_only",
    todayKwh: 0.0,
  },
];

export const DEVICE_PRESETS: DevicePreset[] = [
  {
    id: "preset-ac",
    label: "Inverter AC",
    defaultName: "Bedroom Inverter AC",
    defaultRoom: "Bedroom",
    category: "ac",
    controlType: "smart",
    ratedWatts: 1400,
    isEssential: false,
    autoRule: "auto_eco",
    smartControl: { kind: "ac", tempC: 24, minC: 16, maxC: 30, mode: "cool" },
  },
  {
    id: "preset-motor",
    label: "Water Motor",
    defaultName: "Water Pump Motor",
    defaultRoom: "Utility",
    category: "motor",
    controlType: "smart_switch",
    ratedWatts: 750,
    isEssential: false,
    autoRule: "shed_on_import",
    switchMeta: { switchLabel: "Tuya 16A Switch", protocol: "Tuya WiFi", online: true },
  },
  {
    id: "preset-fridge",
    label: "Fridge / Freezer",
    defaultName: "Deep Freezer",
    defaultRoom: "Kitchen",
    category: "fridge",
    controlType: "smart_switch",
    ratedWatts: 160,
    isEssential: true,
    autoRule: "essential",
    switchMeta: { switchLabel: "Smart Plug", protocol: "Smart Plug", online: true },
  },
  {
    id: "preset-geyser",
    label: "Electric Geyser",
    defaultName: "Electric Geyser",
    defaultRoom: "Bath",
    category: "geyser",
    controlType: "smart",
    ratedWatts: 1500,
    isEssential: false,
    autoRule: "solar_only",
    smartControl: { kind: "thermostat", tempC: 55, minC: 40, maxC: 70, eco: false },
  },
  {
    id: "preset-fan",
    label: "Smart Fan",
    defaultName: "Room Ceiling Fan",
    defaultRoom: "Bedroom",
    category: "fan",
    controlType: "smart",
    ratedWatts: 55,
    isEssential: false,
    autoRule: "auto_eco",
    smartControl: { kind: "fan", speed: 4, maxSpeed: 5, eco: false },
  },
  {
    id: "preset-washer",
    label: "Washing Machine",
    defaultName: "Washing Machine",
    defaultRoom: "Laundry",
    category: "washer",
    controlType: "smart_switch",
    ratedWatts: 500,
    isEssential: false,
    autoRule: "solar_only",
    switchMeta: { switchLabel: "Smart Plug", protocol: "Smart Plug", online: true },
  },
  {
    id: "preset-tv",
    label: "TV / Media",
    defaultName: "Lounge Smart TV",
    defaultRoom: "Lounge",
    category: "tv",
    controlType: "smart_switch",
    ratedWatts: 120,
    isEssential: false,
    autoRule: "manual",
    switchMeta: { switchLabel: "Smart Plug", protocol: "Smart Plug", online: true },
  },
  {
    id: "preset-lights",
    label: "Lights",
    defaultName: "Porch & Hall Lights",
    defaultRoom: "Exterior",
    category: "lights",
    controlType: "smart_switch",
    ratedWatts: 60,
    isEssential: false,
    autoRule: "manual",
    switchMeta: { switchLabel: "2-Gang Switch", protocol: "Tuya WiFi", online: true },
  },
  {
    id: "preset-custom",
    label: "Custom",
    defaultName: "New Appliance",
    defaultRoom: "Home",
    category: "custom",
    controlType: "smart_switch",
    ratedWatts: 300,
    isEssential: false,
    autoRule: "manual",
    switchMeta: { switchLabel: "Smart Switch", protocol: "Smart Relay", online: true },
  },
];

export function buildSmartControlForCategory(
  category: DeviceCategory,
  controlType: DeviceControlType,
): SmartControlState | undefined {
  if (controlType !== "smart") return undefined;
  if (category === "ac") {
    return { kind: "ac", tempC: 24, minC: 16, maxC: 30, mode: "cool" };
  }
  if (category === "fan") {
    return { kind: "fan", speed: 4, maxSpeed: 5, eco: false };
  }
  return { kind: "thermostat", tempC: 55, minC: 40, maxC: 70, eco: false };
}

export async function loadSmartDevices(): Promise<SmartDevice[]> {
  try {
    const raw = await AsyncStorage.getItem(SMART_DEVICES_STORAGE_KEY);
    if (!raw) return DEFAULT_SMART_DEVICES;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_SMART_DEVICES;
    return parsed as SmartDevice[];
  } catch {
    return DEFAULT_SMART_DEVICES;
  }
}

export async function saveSmartDevices(devices: SmartDevice[]): Promise<void> {
  try {
    await AsyncStorage.setItem(SMART_DEVICES_STORAGE_KEY, JSON.stringify(devices));
  } catch {
    // ignore storage errors
  }
}

export async function loadAutoOptimize(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(AUTO_OPT_STORAGE_KEY);
    return raw === "true";
  } catch {
    return false;
  }
}

export async function saveAutoOptimize(enabled: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(AUTO_OPT_STORAGE_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
}
