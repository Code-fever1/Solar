import { GlassCard } from "@/components/GlassCard";
import type { CardTheme } from "@/components/NewDashboardCards";
import { SpringPressable } from "@/components/SpringPressable";
import { flowLayout, useCoucouEnter } from "@/lib/motion";
import {
  applyOptimizationActions,
  buildOptimizationPlan,
  buildSmartControlForCategory,
  computeDeviceWatts,
  DEFAULT_SMART_DEVICES,
  DEVICE_PRESETS,
  formatDeviceSublabel,
  formatWatts,
  loadAutoOptimize,
  loadSmartDevices,
  saveAutoOptimize,
  saveSmartDevices,
  type AutomationRule,
  type DeviceCategory,
  type DeviceControlType,
  type DeviceOptimizationAction,
  type DevicePreset,
  type SmartControlState,
  type SmartDevice,
} from "@/utils/smart-devices";
import {
  AirVent,
  Check,
  ChevronDown,
  Droplets,
  Fan,
  Flame,
  Leaf,
  Lightbulb,
  Minus,
  Plug,
  PlugZap,
  Plus,
  Power,
  Refrigerator,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Tv,
  WashingMachine,
  X,
  Zap,
} from "lucide-react-native";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type FilterMode = "all" | "running" | "smart" | "switch";

type Props = {
  solarW: number;
  homeLoadW: number;
  gridDirection: "import" | "export" | "idle";
  gridExchangeW: number;
  isUps: boolean;
  isGridOffline: boolean;
  isLight?: boolean;
  cardTheme: CardTheme;
};

type Accents = {
  green: string;
  amber: string;
  blue: string;
  red: string;
};

function getAccents(isLight: boolean): Accents {
  return isLight
    ? { green: "#15803D", amber: "#B45309", blue: "#1D4ED8", red: "#DC2626" }
    : { green: "#32E56B", amber: "#F5C42E", blue: "#60A5FA", red: "#F87171" };
}

function renderCategoryIcon(category: DeviceCategory, size: number, color: string) {
  switch (category) {
    case "ac":
      return <AirVent size={size} color={color} />;
    case "motor":
      return <Droplets size={size} color={color} />;
    case "fridge":
      return <Refrigerator size={size} color={color} />;
    case "geyser":
      return <Flame size={size} color={color} />;
    case "fan":
      return <Fan size={size} color={color} />;
    case "washer":
      return <WashingMachine size={size} color={color} />;
    case "lights":
      return <Lightbulb size={size} color={color} />;
    case "tv":
      return <Tv size={size} color={color} />;
    default:
      return <Plug size={size} color={color} />;
  }
}

function stepSmartControl(sc: SmartControlState, delta: number): SmartControlState {
  if (sc.kind === "ac" || sc.kind === "thermostat") {
    const nextTemp = Math.min(sc.maxC, Math.max(sc.minC, sc.tempC + delta));
    return { ...sc, tempC: nextTemp };
  }
  const nextSpeed = Math.min(sc.maxSpeed, Math.max(1, sc.speed + delta));
  return { ...sc, speed: nextSpeed };
}

function cycleSmartMode(sc: SmartControlState): SmartControlState {
  if (sc.kind === "ac") {
    const nextMode = sc.mode === "cool" ? "eco" : sc.mode === "eco" ? "turbo" : "cool";
    const nextTemp =
      nextMode === "eco" ? Math.max(26, sc.tempC) : nextMode === "turbo" ? Math.min(20, sc.tempC) : sc.tempC;
    return { ...sc, mode: nextMode, tempC: Math.min(sc.maxC, Math.max(sc.minC, nextTemp)) };
  }
  return { ...sc, eco: !sc.eco };
}

function smartValueText(sc: SmartControlState): string {
  if (sc.kind === "ac" || sc.kind === "thermostat") return `${sc.tempC}°C`;
  return `Spd ${sc.speed}`;
}

function smartModeLabel(sc: SmartControlState): string {
  if (sc.kind === "ac") {
    return sc.mode === "turbo" ? "Turbo" : sc.mode === "eco" ? "Eco" : "Cool";
  }
  return sc.eco ? "Eco On" : "Normal";
}

function runLayout() {
  if (Platform.OS !== "web") {
    flowLayout();
  }
}

export const SmartDevicesCard = memo(function SmartDevicesCard({
  solarW,
  homeLoadW,
  gridDirection,
  gridExchangeW,
  isUps,
  isGridOffline,
  isLight = false,
  cardTheme,
}: Props) {
  const { width } = useWindowDimensions();
  const isWide = width >= 640;
  const accents = useMemo(() => getAccents(isLight), [isLight]);

  const [devices, setDevices] = useState<SmartDevice[]>(DEFAULT_SMART_DEVICES);
  const [autoOptimize, setAutoOptimize] = useState(false);
  const [undoSnapshot, setUndoSnapshot] = useState<SmartDevice[] | null>(null);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const hydratedRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    void Promise.all([loadSmartDevices(), loadAutoOptimize()]).then(([savedDevs, savedAuto]) => {
      if (!mounted) return;
      setDevices(savedDevs);
      setAutoOptimize(savedAuto);
      hydratedRef.current = true;
    });
    return () => {
      mounted = false;
    };
  }, []);

  const commitDevices = (next: SmartDevice[], preserveUndo = false) => {
    setDevices(next);
    if (!preserveUndo) {
      setUndoSnapshot(null);
    }
    void saveSmartDevices(next);
  };

  const updateDevice = (id: string, updater: (d: SmartDevice) => SmartDevice) => {
    runLayout();
    const next = devices.map((d) => (d.id === id ? updater(d) : d));
    commitDevices(next);
  };

  const togglePower = (id: string) => {
    updateDevice(id, (d) => ({ ...d, isOn: !d.isOn }));
  };

  const stepControl = (id: string, delta: number) => {
    updateDevice(id, (d) => {
      if (!d.smartControl) return d;
      return { ...d, smartControl: stepSmartControl(d.smartControl, delta) };
    });
  };

  const cycleMode = (id: string) => {
    updateDevice(id, (d) => {
      if (!d.smartControl) return d;
      return { ...d, smartControl: cycleSmartMode(d.smartControl) };
    });
  };

  const plan = useMemo(
    () =>
      buildOptimizationPlan(devices, {
        solarW,
        homeLoadW,
        gridDirection,
        gridExchangeW,
        isUps,
        isGridOffline,
      }),
    [devices, solarW, homeLoadW, gridDirection, gridExchangeW, isUps, isGridOffline],
  );

  const actionByDevice = useMemo(() => {
    const map = new Map<string, DeviceOptimizationAction>();
    for (const a of plan.actions) {
      map.set(a.deviceId, a);
    }
    return map;
  }, [plan.actions]);

  const handleOptimizeAll = () => {
    const savingActions = plan.actions.filter((a) => a.actionType !== "switch_on");
    if (savingActions.length === 0) return;
    runLayout();
    setUndoSnapshot(devices);
    const next = applyOptimizationActions(devices, savingActions, false);
    commitDevices(next, true);
  };

  const handleUndoOptimize = () => {
    if (!undoSnapshot) return;
    runLayout();
    const prev = undoSnapshot;
    setUndoSnapshot(null);
    commitDevices(prev, true);
  };

  const handleSingleAction = (action: DeviceOptimizationAction) => {
    runLayout();
    const next = applyOptimizationActions(devices, [action], true);
    commitDevices(next);
  };

  const handleToggleAutoOptimize = () => {
    const nextAuto = !autoOptimize;
    setAutoOptimize(nextAuto);
    void saveAutoOptimize(nextAuto);
    if (nextAuto) {
      const savingActions = plan.actions.filter((a) => a.actionType !== "switch_on");
      if (savingActions.length > 0) {
        runLayout();
        setUndoSnapshot(devices);
        const nextDevs = applyOptimizationActions(devices, savingActions, false);
        commitDevices(nextDevs, true);
      }
    }
  };

  const handleDeleteDevice = (id: string) => {
    runLayout();
    setDetailId(null);
    commitDevices(devices.filter((d) => d.id !== id));
  };

  const handleAddDevice = (device: SmartDevice) => {
    runLayout();
    commitDevices([device, ...devices]);
    setAddOpen(false);
  };

  const stats = useMemo(() => {
    let runningCount = 0;
    let totalW = 0;
    let smartCount = 0;
    let switchCount = 0;
    const wattsById = new Map<string, number>();

    for (const d of devices) {
      const w = computeDeviceWatts(d);
      wattsById.set(d.id, w);
      if (d.isOn) {
        runningCount += 1;
        totalW += w;
      }
      if (d.controlType === "smart") smartCount += 1;
      else switchCount += 1;
    }

    return { runningCount, totalW, smartCount, switchCount, wattsById };
  }, [devices]);

  const filteredDevices = useMemo(() => {
    const base = devices.filter((d) => {
      if (filter === "running") return d.isOn;
      if (filter === "smart") return d.controlType === "smart";
      if (filter === "switch") return d.controlType === "smart_switch";
      return true;
    });
    return [...base].sort((a, b) => {
      if (a.isOn !== b.isOn) return a.isOn ? -1 : 1;
      return (stats.wattsById.get(b.id) ?? 0) - (stats.wattsById.get(a.id) ?? 0);
    });
  }, [devices, filter, stats.wattsById]);

  const visibleDevices = showAll ? filteredDevices : filteredDevices.slice(0, 6);
  const hiddenCount = Math.max(0, filteredDevices.length - visibleDevices.length);

  // Proportional bar: solar coverage vs grid dependency of active devices
  const denomW = Math.max(stats.totalW, 1);
  const solarCoveredPct = stats.totalW > 0 ? Math.min(100, Math.round((solarW / denomW) * 100)) : 100;
  const gridDrawnPct = Math.max(0, 100 - solarCoveredPct);

  const detailDevice = useMemo(
    () => (detailId ? devices.find((d) => d.id === detailId) ?? null : null),
    [devices, detailId],
  );

  const hasSavings = plan.totalSavingsW > 0;
  const optimizeAccent = plan.mode === "ups" ? accents.red : accents.amber;

  return (
    <GlassCard style={s.card}>
      {/* ── Header ── */}
      <SpringPressable
        onPress={() => {
          runLayout();
          setExpanded((open) => !open);
        }}
        accessibilityRole="button"
        accessibilityLabel="Smart Devices, beta"
        accessibilityState={{ expanded }}
        testID="smart-devices-toggle"
        style={s.header}
      >
        <View style={s.headerLeft}>
          <PlugZap size={13} color={accents.amber} />
          <Text style={[s.title, { color: cardTheme.textPrimary }]}>Smart Devices</Text>
          <View
            style={[
              s.previewBadge,
              { backgroundColor: `${accents.amber}18`, borderColor: `${accents.amber}55` },
            ]}
          >
            <Text style={[s.previewText, { color: accents.amber }]}>Beta</Text>
          </View>
          <Text style={[s.runningSummary, { color: accents.green }]}>
            {stats.runningCount} ON · {formatWatts(stats.totalW)}
          </Text>
        </View>
        <ChevronDown
          size={16}
          color={cardTheme.textSecondary}
          style={expanded ? { transform: [{ rotate: "180deg" }] } : undefined}
        />
      </SpringPressable>

      {expanded ? (
      <>
      <View style={s.headerActions}>
          {hasSavings ? (
            <SpringPressable
              onPress={handleOptimizeAll}
              accessibilityRole="button"
              accessibilityLabel={`Optimize active devices to save ${formatWatts(plan.totalSavingsW)}`}
              testID="smart-devices-optimize-btn"
              style={[
                s.actionPill,
                {
                  backgroundColor: `${optimizeAccent}1F`,
                  borderColor: `${optimizeAccent}55`,
                },
              ]}
            >
              <Sparkles size={11} color={optimizeAccent} />
              <Text style={[s.actionPillText, { color: optimizeAccent }]}>
                Optimize · -{formatWatts(plan.totalSavingsW)}
              </Text>
            </SpringPressable>
          ) : (
            <View style={s.optimalWrap}>
              {undoSnapshot ? (
                <SpringPressable
                  onPress={handleUndoOptimize}
                  accessibilityRole="button"
                  accessibilityLabel="Undo optimization"
                  testID="smart-devices-undo-btn"
                  style={[
                    s.undoPill,
                    { backgroundColor: cardTheme.overlayBg, borderColor: cardTheme.overlayBorder },
                  ]}
                >
                  <Text style={[s.undoText, { color: cardTheme.textSecondary }]}>Undo</Text>
                </SpringPressable>
              ) : null}
              <View
                style={[
                  s.actionPill,
                  {
                    backgroundColor: `${accents.green}1A`,
                    borderColor: `${accents.green}45`,
                  },
                ]}
              >
                <Check size={11} color={accents.green} />
                <Text style={[s.actionPillText, { color: accents.green }]}>Optimal</Text>
              </View>
            </View>
          )}

          <SpringPressable
            onPress={() => setAddOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Add smart device"
            testID="smart-devices-add-btn"
            style={[
              s.addPill,
              { backgroundColor: cardTheme.overlayBg, borderColor: cardTheme.overlayBorder },
            ]}
          >
            <Plus size={11} color={cardTheme.textPrimary} />
            <Text style={[s.addPillText, { color: cardTheme.textPrimary }]}>Add</Text>
          </SpringPressable>
      </View>

      {/* ── Live Solar vs Active Devices Power Bar ── */}
      <View
        style={[
          s.powerSummaryBox,
          { backgroundColor: cardTheme.overlayBg, borderColor: cardTheme.overlayBorder },
        ]}
      >
        <View style={s.powerMetaRow}>
          <View style={s.powerMetrics}>
            <Text style={[s.powerMetricText, { color: cardTheme.textSecondary }]}>
              Solar <Text style={[s.powerMetricVal, { color: accents.amber }]}>{formatWatts(solarW)}</Text>
            </Text>
            <Text style={[s.powerDot, { color: cardTheme.textMuted }]}>·</Text>
            <Text style={[s.powerMetricText, { color: cardTheme.textSecondary }]}>
              Devices <Text style={[s.powerMetricVal, { color: cardTheme.textPrimary }]}>{formatWatts(stats.totalW)}</Text>
            </Text>
            <Text style={[s.powerDot, { color: cardTheme.textMuted }]}>·</Text>
            <Text style={[s.powerMetricText, { color: cardTheme.textSecondary }]}>
              House <Text style={[s.powerMetricVal, { color: accents.green }]}>{formatWatts(homeLoadW)}</Text>
            </Text>
          </View>

          <SpringPressable
            onPress={handleToggleAutoOptimize}
            accessibilityRole="button"
            accessibilityLabel="Toggle Auto Optimization"
            testID="smart-devices-auto-opt-btn"
            style={[
              s.autoOptPill,
              {
                backgroundColor: autoOptimize ? `${accents.green}22` : cardTheme.trackBg,
                borderColor: autoOptimize ? `${accents.green}66` : cardTheme.overlayBorder,
              },
            ]}
          >
            <Zap size={11} color={autoOptimize ? accents.green : cardTheme.textSecondary} />
            <Text
              style={[
                s.autoOptText,
                { color: autoOptimize ? accents.green : cardTheme.textSecondary },
              ]}
            >
              Auto-Opt {autoOptimize ? "ON" : "OFF"}
            </Text>
          </SpringPressable>
        </View>

        <View style={[s.balanceTrack, { backgroundColor: cardTheme.trackBg }]}>
          <View style={[s.balanceFillSolar, { width: `${solarCoveredPct}%`, backgroundColor: accents.amber }]} />
          {gridDrawnPct > 0 ? (
            <View style={[s.balanceFillGrid, { width: `${gridDrawnPct}%`, backgroundColor: accents.blue }]} />
          ) : null}
        </View>

        <Text style={[s.advisoryLine, { color: cardTheme.textSecondary }]} numberOfLines={2}>
          {plan.headline}
        </Text>
      </View>

      {/* ── Filter Strip ── */}
      <View style={s.filterRow}>
        {(
          [
            { id: "all", label: `All (${devices.length})` },
            { id: "running", label: `Running (${stats.runningCount})` },
            { id: "smart", label: `Smart (${stats.smartCount})` },
            { id: "switch", label: `Switches (${stats.switchCount})` },
          ] as Array<{ id: FilterMode; label: string }>
        ).map((tab) => {
          const active = filter === tab.id;
          return (
            <SpringPressable
              key={tab.id}
              onPress={() => {
                runLayout();
                setFilter(tab.id);
              }}
              accessibilityRole="button"
              style={[
                s.filterTab,
                {
                  backgroundColor: active ? `${accents.blue}20` : cardTheme.overlayBg,
                  borderColor: active ? `${accents.blue}55` : cardTheme.overlayBorder,
                },
              ]}
            >
              <Text
                style={[
                  s.filterTabText,
                  { color: active ? accents.blue : cardTheme.textSecondary },
                ]}
              >
                {tab.label}
              </Text>
            </SpringPressable>
          );
        })}
      </View>

      {/* ── Responsive Device Grid ── */}
      {visibleDevices.length === 0 ? (
        <View
          style={[
            s.emptyBox,
            { backgroundColor: cardTheme.overlayBg, borderColor: cardTheme.overlayBorder },
          ]}
        >
          <Text style={[s.emptyText, { color: cardTheme.textMuted }]}>
            No devices match this filter.
          </Text>
        </View>
      ) : (
        <View style={s.grid}>
          {visibleDevices.map((device) => {
            const watts = stats.wattsById.get(device.id) ?? 0;
            const sharePct =
              device.isOn && stats.totalW > 0
                ? Math.max(4, Math.min(100, Math.round((watts / stats.totalW) * 100)))
                : 0;
            const deviceAction = actionByDevice.get(device.id);
            const isSmart = device.controlType === "smart";
            const sc = device.smartControl;

            const iconTint = !device.isOn
              ? cardTheme.textSecondary
              : device.category === "ac" || device.category === "geyser"
              ? accents.amber
              : device.category === "motor" || device.category === "washer"
              ? accents.blue
              : accents.green;

            const tileAccent = !device.isOn
              ? cardTheme.overlayBorder
              : device.isEssential
              ? `${accents.green}60`
              : `${iconTint}55`;

            const tileSurface = device.isOn
              ? isLight
                ? "rgba(15,23,42,0.05)"
                : "rgba(255,255,255,0.065)"
              : isLight
              ? "rgba(15,23,42,0.02)"
              : "rgba(255,255,255,0.03)";

            const optChipColor =
              deviceAction?.actionType === "switch_on"
                ? accents.green
                : deviceAction?.actionType === "switch_off"
                ? accents.blue
                : accents.amber;

            return (
              <View
                key={device.id}
                testID={`device-tile-${device.id}`}
                style={[
                  s.tile,
                  isWide && s.tileWide,
                  {
                    backgroundColor: tileSurface,
                    borderColor: tileAccent,
                  },
                ]}
              >
                {/* Top row: sibling touch targets (info trigger vs power switch) */}
                <View style={s.tileTop}>
                  <SpringPressable
                    onPress={() => setDetailId(device.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Open settings for ${device.name}`}
                    style={s.tileInfoPress}
                  >
                    <View
                      style={[
                        s.iconBadge,
                        {
                          backgroundColor: device.isOn ? `${iconTint}1C` : cardTheme.trackBg,
                          borderColor: device.isOn ? `${iconTint}45` : cardTheme.overlayBorder,
                        },
                      ]}
                    >
                      {renderCategoryIcon(device.category, 15, iconTint)}
                    </View>
                    <View style={s.tileTextCol}>
                      <View style={s.tileTitleRow}>
                        <Text
                          style={[
                            s.tileName,
                            { color: device.isOn ? cardTheme.textPrimary : cardTheme.textSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          {device.name}
                        </Text>
                        {device.isEssential ? (
                          <Shield size={10} color={accents.green} />
                        ) : null}
                      </View>
                      <View style={s.tileMetaRow}>
                        <Text style={[s.tileRoom, { color: cardTheme.textMuted }]} numberOfLines={1}>
                          {device.room}
                        </Text>
                        <View
                          style={[
                            s.typeTag,
                            {
                              backgroundColor: isSmart ? `${accents.amber}16` : `${accents.blue}16`,
                              borderColor: isSmart ? `${accents.amber}38` : `${accents.blue}38`,
                            },
                          ]}
                        >
                          {isSmart ? (
                            <SlidersHorizontal size={8} color={accents.amber} />
                          ) : (
                            <Plug size={8} color={accents.blue} />
                          )}
                          <Text
                            style={[
                              s.typeTagText,
                              { color: isSmart ? accents.amber : accents.blue },
                            ]}
                          >
                            {isSmart ? "Smart" : "Switch"}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </SpringPressable>

                  <View style={s.tileRight}>
                    <View style={s.wattsCol}>
                      <Text
                        testID={`device-watts-${device.id}`}
                        style={[
                          s.wattsText,
                          { color: device.isOn ? cardTheme.textPrimary : cardTheme.textMuted },
                        ]}
                      >
                        {formatWatts(watts)}
                      </Text>
                      <Text
                        style={[
                          s.stateLabel,
                          { color: device.isOn ? accents.green : cardTheme.textMuted },
                        ]}
                      >
                        {device.isOn ? "ON" : "OFF"}
                      </Text>
                    </View>

                    <SpringPressable
                      onPress={() => togglePower(device.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`Toggle ${device.name} power`}
                      testID={`device-power-${device.id}`}
                      style={[
                        s.powerBtn,
                        device.isOn
                          ? {
                              backgroundColor: `${accents.green}22`,
                              borderColor: `${accents.green}66`,
                            }
                          : {
                              backgroundColor: cardTheme.trackBg,
                              borderColor: cardTheme.overlayBorder,
                            },
                      ]}
                    >
                      <Power size={13} color={device.isOn ? accents.green : cardTheme.textMuted} />
                    </SpringPressable>
                  </View>
                </View>

                {/* Proportional watt share bar */}
                <View style={[s.shareTrack, { backgroundColor: cardTheme.trackBg }]}>
                  {sharePct > 0 ? (
                    <View
                      style={[
                        s.shareFill,
                        { width: `${sharePct}%`, backgroundColor: iconTint },
                      ]}
                    />
                  ) : null}
                </View>

                {/* Bottom inline controls + per-device optimization */}
                <View style={s.tileBottom}>
                  {isSmart && device.isOn && sc ? (
                    <View style={s.inlineSmartControls}>
                      <View
                        style={[
                          s.stepperPill,
                          {
                            backgroundColor: cardTheme.trackBg,
                            borderColor: cardTheme.overlayBorder,
                          },
                        ]}
                      >
                        <SpringPressable
                          onPress={() => stepControl(device.id, -1)}
                          accessibilityRole="button"
                          accessibilityLabel={`Decrease ${device.name}`}
                          testID={`step-down-${device.id}`}
                          style={s.stepBtn}
                        >
                          <Minus size={11} color={cardTheme.textPrimary} />
                        </SpringPressable>
                        <Text
                          testID={`step-val-${device.id}`}
                          style={[s.stepVal, { color: cardTheme.textPrimary }]}
                        >
                          {smartValueText(sc)}
                        </Text>
                        <SpringPressable
                          onPress={() => stepControl(device.id, 1)}
                          accessibilityRole="button"
                          accessibilityLabel={`Increase ${device.name}`}
                          testID={`step-up-${device.id}`}
                          style={s.stepBtn}
                        >
                          <Plus size={11} color={cardTheme.textPrimary} />
                        </SpringPressable>
                      </View>

                      <SpringPressable
                        onPress={() => cycleMode(device.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`Cycle mode for ${device.name}`}
                        testID={`mode-${device.id}`}
                        style={[
                          s.modePill,
                          {
                            backgroundColor:
                              (sc.kind === "ac" ? sc.mode === "eco" : sc.eco)
                                ? `${accents.green}1E`
                                : cardTheme.trackBg,
                            borderColor:
                              (sc.kind === "ac" ? sc.mode === "eco" : sc.eco)
                                ? `${accents.green}55`
                                : cardTheme.overlayBorder,
                          },
                        ]}
                      >
                        <Leaf
                          size={10}
                          color={
                            (sc.kind === "ac" ? sc.mode === "eco" : sc.eco)
                              ? accents.green
                              : cardTheme.textSecondary
                          }
                        />
                        <Text
                          style={[
                            s.modePillText,
                            {
                              color:
                                (sc.kind === "ac" ? sc.mode === "eco" : sc.eco)
                                  ? accents.green
                                  : cardTheme.textSecondary,
                            },
                          ]}
                        >
                          {smartModeLabel(sc)}
                        </Text>
                      </SpringPressable>
                    </View>
                  ) : (
                    <SpringPressable
                      onPress={() => setDetailId(device.id)}
                      accessibilityRole="button"
                      style={s.switchStatusPress}
                    >
                      <Text
                        style={[
                          s.switchStatusText,
                          { color: device.isOn ? cardTheme.textSecondary : cardTheme.textMuted },
                        ]}
                        numberOfLines={1}
                      >
                        {device.controlType === "smart_switch"
                          ? `${device.switchMeta?.switchLabel ?? "Smart Switch"} · ${
                              device.isOn ? "Relay ON" : `Off · ${formatWatts(device.ratedWatts)}`
                            }`
                          : `Standby · ${formatWatts(device.ratedWatts)} rated`}
                      </Text>
                      {device.isEssential ? (
                        <Text style={[s.protectedTag, { color: accents.green }]}>Protected</Text>
                      ) : null}
                    </SpringPressable>
                  )}

                  {deviceAction ? (
                    <SpringPressable
                      onPress={() => handleSingleAction(deviceAction)}
                      accessibilityRole="button"
                      accessibilityLabel={`${deviceAction.summary} ${device.name}`}
                      testID={`opt-chip-${device.id}`}
                      style={[
                        s.optChip,
                        {
                          backgroundColor: `${optChipColor}1D`,
                          borderColor: `${optChipColor}55`,
                        },
                      ]}
                    >
                      <Sparkles size={9} color={optChipColor} />
                      <Text style={[s.optChipText, { color: optChipColor }]}>
                        {deviceAction.summary}
                        {deviceAction.savingsW > 0 ? ` (-${formatWatts(deviceAction.savingsW)})` : ""}
                      </Text>
                    </SpringPressable>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* ── Expand / Collapse toggle if more than 6 ── */}
      {filteredDevices.length > 6 ? (
        <SpringPressable
          onPress={() => {
            runLayout();
            setShowAll((v) => !v);
          }}
          accessibilityRole="button"
          style={[
            s.expandBtn,
            { backgroundColor: cardTheme.overlayBg, borderColor: cardTheme.overlayBorder },
          ]}
        >
          <Text style={[s.expandText, { color: cardTheme.textSecondary }]}>
            {showAll ? "Show fewer" : `Show all (${filteredDevices.length})`}
          </Text>
          <ChevronDown
            size={13}
            color={cardTheme.textSecondary}
            style={showAll ? { transform: [{ rotate: "180deg" }] } : undefined}
          />
        </SpringPressable>
      ) : null}
      </>
      ) : null}

      {/* ── Modals ── */}
      <DeviceDetailSheet
        device={detailDevice}
        action={detailDevice ? actionByDevice.get(detailDevice.id) : undefined}
        onClose={() => setDetailId(null)}
        onUpdate={(updater) => {
          if (detailDevice) updateDevice(detailDevice.id, updater);
        }}
        onApplyAction={(action) => handleSingleAction(action)}
        onRemove={() => {
          if (detailDevice) handleDeleteDevice(detailDevice.id);
        }}
      />

      <AddDeviceSheet
        visible={addOpen}
        onClose={() => setAddOpen(false)}
        onAdd={handleAddDevice}
      />
    </GlassCard>
  );
});

/* ═══════════════════════════════════════════════════════════════════════════
 *  Device Detail Control Modal
 * ═══════════════════════════════════════════════════════════════════════════ */

function DeviceDetailSheet({
  device,
  action,
  onClose,
  onUpdate,
  onApplyAction,
  onRemove,
}: {
  device: SmartDevice | null;
  action?: DeviceOptimizationAction;
  onClose: () => void;
  onUpdate: (updater: (d: SmartDevice) => SmartDevice) => void;
  onApplyAction: (action: DeviceOptimizationAction) => void;
  onRemove: () => void;
}) {
  const insets = useSafeAreaInsets();
  const enter = useCoucouEnter(device != null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    setConfirmRemove(false);
  }, [device?.id]);

  if (!device) return null;

  const liveW = computeDeviceWatts(device);
  const sc = device.smartControl;
  const isSmart = device.controlType === "smart";

  const rules: Array<{ id: AutomationRule; label: string }> = [
    { id: "manual", label: "Manual" },
    { id: "auto_eco", label: "Auto Eco" },
    { id: "solar_only", label: "Solar Only" },
    { id: "shed_on_import", label: "Shed on Import" },
    { id: "essential", label: "Essential" },
  ];

  return (
    <Modal visible={device != null} animationType="none" transparent onRequestClose={onClose}>
      <View style={ms.modalRoot}>
        <SpringPressable feedback="none" style={ms.backdrop} onPress={onClose} />
        <Animated.View
          style={[
            ms.sheet,
            {
              paddingBottom: Math.max(insets.bottom, 16) + 8,
              opacity: enter.opacity,
              transform: [{ scale: enter.scale }],
            },
          ]}
        >
          <View style={ms.sheetGrab} />
          <View style={ms.sheetTop}>
            <View style={ms.sheetTitleWrap}>
              <View style={ms.sheetIconCircle}>
                {renderCategoryIcon(device.category, 18, device.isOn ? "#32E56B" : "#8A9BAE")}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={ms.sheetTitle}>{device.name}</Text>
                <Text style={ms.sheetSub}>
                  {device.room} · {isSmart ? "Smart Appliance" : device.switchMeta?.switchLabel ?? "Smart Switch"}
                </Text>
              </View>
            </View>
            <SpringPressable onPress={onClose} hitSlop={12} style={ms.closeBtn} accessibilityRole="button">
              <X size={16} color="#94A3B8" />
            </SpringPressable>
          </View>

          <ScrollView style={ms.scroll} showsVerticalScrollIndicator={false}>
            {/* Telemetry Summary Tiles */}
            <View style={ms.kpiRow}>
              <View style={ms.kpiBox}>
                <Text style={ms.kpiLabel}>Live Draw</Text>
                <Text style={[ms.kpiValue, { color: device.isOn ? "#32E56B" : "#94A3B8" }]}>
                  {formatWatts(liveW)}
                </Text>
              </View>
              <View style={ms.kpiBox}>
                <Text style={ms.kpiLabel}>Rated Load</Text>
                <View style={ms.ratedStepRow}>
                  <SpringPressable
                    onPress={() =>
                      onUpdate((d) => ({ ...d, ratedWatts: Math.max(10, d.ratedWatts - 50) }))
                    }
                    style={ms.miniStepBtn}
                  >
                    <Minus size={11} color="#CBD5E1" />
                  </SpringPressable>
                  <Text style={ms.kpiValue}>{formatWatts(device.ratedWatts)}</Text>
                  <SpringPressable
                    onPress={() =>
                      onUpdate((d) => ({ ...d, ratedWatts: Math.min(5000, d.ratedWatts + 50) }))
                    }
                    style={ms.miniStepBtn}
                  >
                    <Plus size={11} color="#CBD5E1" />
                  </SpringPressable>
                </View>
              </View>
              <View style={ms.kpiBox}>
                <Text style={ms.kpiLabel}>Today Est.</Text>
                <Text style={ms.kpiValue}>{device.todayKwh.toFixed(2)} u</Text>
              </View>
            </View>

            {/* Master Power Toggle */}
            <SpringPressable
              onPress={() => onUpdate((d) => ({ ...d, isOn: !d.isOn }))}
              accessibilityRole="button"
              style={[
                ms.masterPowerBtn,
                device.isOn
                  ? { backgroundColor: "rgba(50,229,107,0.16)", borderColor: "rgba(50,229,107,0.5)" }
                  : { backgroundColor: "rgba(255,255,255,0.06)", borderColor: "rgba(255,255,255,0.14)" },
              ]}
            >
              <Power size={16} color={device.isOn ? "#32E56B" : "#CBD5E1"} />
              <Text style={[ms.masterPowerText, { color: device.isOn ? "#32E56B" : "#F8FAFC" }]}>
                {device.isOn
                  ? isSmart
                    ? "Running · Tap to Turn Off"
                    : "Smart Switch ON · Tap to Cut Power"
                  : isSmart
                  ? "Off · Tap to Turn On"
                  : "Smart Switch OFF · Tap to Power On"}
              </Text>
            </SpringPressable>

            {/* Suggested Optimization inside modal */}
            {action ? (
              <SpringPressable
                onPress={() => onApplyAction(action)}
                accessibilityRole="button"
                style={ms.optBanner}
              >
                <Sparkles size={14} color="#F5C42E" />
                <View style={{ flex: 1 }}>
                  <Text style={ms.optBannerTitle}>
                    Recommended: {action.summary}
                    {action.savingsW > 0 ? ` (Save ${formatWatts(action.savingsW)})` : ""}
                  </Text>
                  <Text style={ms.optBannerSub}>{action.reason}</Text>
                </View>
                <Text style={ms.optBannerCta}>Apply</Text>
              </SpringPressable>
            ) : null}

            {/* Smart Appliance Controls OR Smart Switch Relay Status */}
            {isSmart && sc ? (
              <View style={ms.sectionBox}>
                <Text style={ms.sectionTitle}>Smart Adjustment ({formatDeviceSublabel(device)})</Text>
                <View style={ms.smartDetailRow}>
                  <SpringPressable
                    onPress={() =>
                      onUpdate((d) =>
                        d.smartControl ? { ...d, smartControl: stepSmartControl(d.smartControl, -1) } : d,
                      )
                    }
                    style={ms.largeStepBtn}
                  >
                    <Minus size={16} color="#F8FAFC" />
                  </SpringPressable>
                  <View style={ms.smartValueCenter}>
                    <Text style={ms.smartBigVal}>{smartValueText(sc)}</Text>
                    <Text style={ms.smartBigHint}>
                      {sc.kind === "fan" ? "Fan speed" : "Target temperature"}
                    </Text>
                  </View>
                  <SpringPressable
                    onPress={() =>
                      onUpdate((d) =>
                        d.smartControl ? { ...d, smartControl: stepSmartControl(d.smartControl, 1) } : d,
                      )
                    }
                    style={ms.largeStepBtn}
                  >
                    <Plus size={16} color="#F8FAFC" />
                  </SpringPressable>
                </View>

                {sc.kind === "ac" ? (
                  <View style={ms.chipRow}>
                    {(["turbo", "cool", "eco"] as const).map((m) => {
                      const active = sc.mode === m;
                      return (
                        <SpringPressable
                          key={m}
                          onPress={() =>
                            onUpdate((d) =>
                              d.smartControl?.kind === "ac"
                                ? { ...d, smartControl: { ...d.smartControl, mode: m } }
                                : d,
                            )
                          }
                          style={[
                            ms.choiceChip,
                            active && {
                              backgroundColor: m === "eco" ? "rgba(50,229,107,0.18)" : "rgba(84,142,255,0.22)",
                              borderColor: m === "eco" ? "#32E56B" : "#548EFF",
                            },
                          ]}
                        >
                          <Text
                            style={[
                              ms.choiceChipText,
                              active && { color: m === "eco" ? "#32E56B" : "#93C5FD" },
                            ]}
                          >
                            {m.toUpperCase()}
                          </Text>
                        </SpringPressable>
                      );
                    })}
                  </View>
                ) : (
                  <SpringPressable
                    onPress={() =>
                      onUpdate((d) =>
                        d.smartControl ? { ...d, smartControl: cycleSmartMode(d.smartControl) } : d,
                      )
                    }
                    style={[
                      ms.choiceChip,
                      sc.eco && { backgroundColor: "rgba(50,229,107,0.18)", borderColor: "#32E56B" },
                    ]}
                  >
                    <Text style={[ms.choiceChipText, sc.eco && { color: "#32E56B" }]}>
                      {sc.eco ? "Eco Mode Enabled" : "Enable Eco Mode"}
                    </Text>
                  </SpringPressable>
                )}
              </View>
            ) : (
              <View style={ms.sectionBox}>
                <Text style={ms.sectionTitle}>Smart Switch Relay</Text>
                <View style={ms.relayRow}>
                  <Plug size={14} color="#548EFF" />
                  <Text style={ms.relayText}>
                    {device.switchMeta?.protocol ?? "Tuya WiFi"} ·{" "}
                    {device.switchMeta?.switchLabel ?? "Smart Switch"} · Connected (Preview)
                  </Text>
                </View>
              </View>
            )}

            {/* Essential Protection + Automation Rule */}
            <View style={ms.sectionBox}>
              <SpringPressable
                onPress={() =>
                  onUpdate((d) => ({
                    ...d,
                    isEssential: !d.isEssential,
                    autoRule: !d.isEssential ? "essential" : d.autoRule === "essential" ? "manual" : d.autoRule,
                  }))
                }
                style={ms.essentialRow}
              >
                <Shield size={15} color={device.isEssential ? "#32E56B" : "#64748B"} />
                <View style={{ flex: 1 }}>
                  <Text style={ms.essentialTitle}>Essential Appliance Protection</Text>
                  <Text style={ms.essentialSub}>
                    Keep powered during auto-optimize & grid import shedding
                  </Text>
                </View>
                <View
                  style={[
                    ms.toggleBox,
                    device.isEssential && { backgroundColor: "#32E56B", borderColor: "#32E56B" },
                  ]}
                >
                  {device.isEssential ? <Check size={12} color="#08131D" /> : null}
                </View>
              </SpringPressable>

              <Text style={[ms.sectionTitle, { marginTop: 10 }]}>Solar Automation Rule</Text>
              <View style={ms.chipWrap}>
                {rules.map((r) => {
                  const active = device.autoRule === r.id;
                  return (
                    <SpringPressable
                      key={r.id}
                      onPress={() =>
                        onUpdate((d) => ({
                          ...d,
                          autoRule: r.id,
                          isEssential: r.id === "essential" ? true : d.isEssential,
                        }))
                      }
                      style={[
                        ms.ruleChip,
                        active && {
                          backgroundColor: "rgba(84,142,255,0.22)",
                          borderColor: "#548EFF",
                        },
                      ]}
                    >
                      <Text style={[ms.ruleChipText, active && { color: "#93C5FD" }]}>
                        {r.label}
                      </Text>
                    </SpringPressable>
                  );
                })}
              </View>
            </View>

            {/* Remove Device (2-step inline confirm) */}
            <SpringPressable
              onPress={() => {
                if (!confirmRemove) {
                  setConfirmRemove(true);
                  return;
                }
                onRemove();
              }}
              accessibilityRole="button"
              style={[
                ms.removeBtn,
                confirmRemove && { backgroundColor: "rgba(239,76,76,0.22)", borderColor: "#EF4C4C" },
              ]}
            >
              <Text style={[ms.removeBtnText, confirmRemove && { color: "#FCA5A5" }]}>
                {confirmRemove ? "Tap again to confirm removal" : "Remove Device"}
              </Text>
            </SpringPressable>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  Add Device Modal
 * ═══════════════════════════════════════════════════════════════════════════ */

function AddDeviceSheet({
  visible,
  onClose,
  onAdd,
}: {
  visible: boolean;
  onClose: () => void;
  onAdd: (device: SmartDevice) => void;
}) {
  const insets = useSafeAreaInsets();
  const enter = useCoucouEnter(visible);

  const [selectedPreset, setSelectedPreset] = useState<DevicePreset>(DEVICE_PRESETS[0]);
  const [name, setName] = useState(DEVICE_PRESETS[0].defaultName);
  const [room, setRoom] = useState(DEVICE_PRESETS[0].defaultRoom);
  const [wattsInput, setWattsInput] = useState(String(DEVICE_PRESETS[0].ratedWatts));
  const [controlType, setControlType] = useState<DeviceControlType>(DEVICE_PRESETS[0].controlType);
  const [isEssential, setIsEssential] = useState(DEVICE_PRESETS[0].isEssential);

  useEffect(() => {
    if (!visible) return;
    const p = DEVICE_PRESETS[0];
    setSelectedPreset(p);
    setName(p.defaultName);
    setRoom(p.defaultRoom);
    setWattsInput(String(p.ratedWatts));
    setControlType(p.controlType);
    setIsEssential(p.isEssential);
  }, [visible]);

  const pickPreset = (p: DevicePreset) => {
    setSelectedPreset(p);
    setName(p.defaultName);
    setRoom(p.defaultRoom);
    setWattsInput(String(p.ratedWatts));
    setControlType(p.controlType);
    setIsEssential(p.isEssential);
  };

  const handleSubmit = () => {
    const cleanName = name.trim() || selectedPreset.defaultName;
    const cleanRoom = room.trim() || "Home";
    const parsedWatts = Math.max(5, Math.min(10000, Math.round(Number(wattsInput) || selectedPreset.ratedWatts)));

    const device: SmartDevice = {
      id: `${selectedPreset.category}-${Date.now()}`,
      name: cleanName,
      room: cleanRoom,
      category: selectedPreset.category,
      controlType,
      isOn: true,
      isEssential,
      ratedWatts: parsedWatts,
      standbyWatts: 0,
      smartControl:
        controlType === "smart"
          ? selectedPreset.smartControl ?? buildSmartControlForCategory(selectedPreset.category, "smart")
          : undefined,
      switchMeta:
        controlType === "smart_switch"
          ? selectedPreset.switchMeta ?? { switchLabel: "Smart Switch", protocol: "Tuya WiFi", online: true }
          : undefined,
      autoRule: isEssential ? "essential" : selectedPreset.autoRule,
      todayKwh: 0,
    };

    onAdd(device);
  };

  return (
    <Modal visible={visible} animationType="none" transparent onRequestClose={onClose}>
      <View style={ms.modalRoot}>
        <SpringPressable feedback="none" style={ms.backdrop} onPress={onClose} />
        <Animated.View
          style={[
            ms.sheet,
            {
              paddingBottom: Math.max(insets.bottom, 16) + 8,
              opacity: enter.opacity,
              transform: [{ scale: enter.scale }],
            },
          ]}
        >
          <View style={ms.sheetGrab} />
          <View style={ms.sheetTop}>
            <View style={{ flex: 1 }}>
              <Text style={ms.sheetTitle}>Add Smart Device or Switch</Text>
              <Text style={ms.sheetSub}>
                Add native smart appliances or non-smart loads on a smart switch
              </Text>
            </View>
            <SpringPressable onPress={onClose} hitSlop={12} style={ms.closeBtn} accessibilityRole="button">
              <X size={16} color="#94A3B8" />
            </SpringPressable>
          </View>

          <ScrollView style={ms.scroll} showsVerticalScrollIndicator={false}>
            {/* Appliance Presets */}
            <Text style={ms.sectionTitle}>Appliance Type</Text>
            <View style={ms.chipWrap}>
              {DEVICE_PRESETS.map((p) => {
                const active = selectedPreset.id === p.id;
                return (
                  <SpringPressable
                    key={p.id}
                    onPress={() => pickPreset(p)}
                    style={[
                      ms.presetChip,
                      active && {
                        backgroundColor: "rgba(245,196,46,0.16)",
                        borderColor: "#F5C42E",
                      },
                    ]}
                  >
                    {renderCategoryIcon(p.category, 13, active ? "#F5C42E" : "#94A3B8")}
                    <Text style={[ms.presetChipText, active && { color: "#F5C42E" }]}>{p.label}</Text>
                  </SpringPressable>
                );
              })}
            </View>

            {/* Control Type Selector */}
            <Text style={[ms.sectionTitle, { marginTop: 14 }]}>Control Method</Text>
            <View style={ms.controlTypeRow}>
              <SpringPressable
                onPress={() => setControlType("smart")}
                style={[
                  ms.controlTypeCard,
                  controlType === "smart" && {
                    backgroundColor: "rgba(245,196,46,0.14)",
                    borderColor: "#F5C42E",
                  },
                ]}
              >
                <SlidersHorizontal size={15} color={controlType === "smart" ? "#F5C42E" : "#94A3B8"} />
                <Text
                  style={[
                    ms.controlTypeTitle,
                    controlType === "smart" && { color: "#F5C42E" },
                  ]}
                >
                  Smart Device
                </Text>
                <Text style={ms.controlTypeHint}>Adjust temp / speed / eco</Text>
              </SpringPressable>

              <SpringPressable
                onPress={() => setControlType("smart_switch")}
                style={[
                  ms.controlTypeCard,
                  controlType === "smart_switch" && {
                    backgroundColor: "rgba(84,142,255,0.16)",
                    borderColor: "#548EFF",
                  },
                ]}
              >
                <Plug size={15} color={controlType === "smart_switch" ? "#548EFF" : "#94A3B8"} />
                <Text
                  style={[
                    ms.controlTypeTitle,
                    controlType === "smart_switch" && { color: "#93C5FD" },
                  ]}
                >
                  Smart Switch
                </Text>
                <Text style={ms.controlTypeHint}>Turn non-smart device on/off</Text>
              </SpringPressable>
            </View>

            {/* Form Inputs */}
            <View style={ms.inputGrid}>
              <View style={{ flex: 1 }}>
                <Text style={ms.inputLabel}>Device Name</Text>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder="e.g. Lounge Inverter AC"
                  placeholderTextColor="#64748B"
                  style={ms.input}
                />
              </View>
            </View>

            <View style={ms.inputRowTwo}>
              <View style={{ flex: 1 }}>
                <Text style={ms.inputLabel}>Room</Text>
                <TextInput
                  value={room}
                  onChangeText={setRoom}
                  placeholder="e.g. Lounge"
                  placeholderTextColor="#64748B"
                  style={ms.input}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={ms.inputLabel}>Rated Watts (W)</Text>
                <TextInput
                  value={wattsInput}
                  onChangeText={setWattsInput}
                  keyboardType="numeric"
                  placeholder="750"
                  placeholderTextColor="#64748B"
                  style={ms.input}
                />
              </View>
            </View>

            <SpringPressable
              onPress={() => setIsEssential((v) => !v)}
              style={[ms.essentialRow, { marginTop: 12 }]}
            >
              <Shield size={15} color={isEssential ? "#32E56B" : "#64748B"} />
              <View style={{ flex: 1 }}>
                <Text style={ms.essentialTitle}>Essential Appliance</Text>
                <Text style={ms.essentialSub}>Protect from auto turn-off optimization</Text>
              </View>
              <View
                style={[
                  ms.toggleBox,
                  isEssential && { backgroundColor: "#32E56B", borderColor: "#32E56B" },
                ]}
              >
                {isEssential ? <Check size={12} color="#08131D" /> : null}
              </View>
            </SpringPressable>

            <SpringPressable
              onPress={handleSubmit}
              accessibilityRole="button"
              testID="add-device-submit-btn"
              style={ms.submitBtn}
            >
              <Text style={ms.submitBtnText}>Add Device</Text>
            </SpringPressable>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  Styles
 * ═══════════════════════════════════════════════════════════════════════════ */

const s = StyleSheet.create({
  card: {
    width: "100%",
    borderRadius: 16,
    padding: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  headerLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  title: {
    fontFamily: "Outfit",
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  previewBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  previewText: {
    fontFamily: "Outfit",
    fontSize: 9,
    fontWeight: "600",
    letterSpacing: 0.3,
  },
  runningSummary: {
    fontFamily: "Outfit",
    fontSize: 11,
    fontWeight: "700",
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 10,
  },
  optimalWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  actionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  actionPillText: {
    fontFamily: "Outfit",
    fontSize: 10,
    fontWeight: "700",
  },
  undoPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  undoText: {
    fontFamily: "Outfit",
    fontSize: 9.5,
    fontWeight: "600",
  },
  addPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  addPillText: {
    fontFamily: "Outfit",
    fontSize: 10,
    fontWeight: "700",
  },
  powerSummaryBox: {
    marginTop: 9,
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  powerMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 6,
  },
  powerMetrics: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  powerMetricText: {
    fontFamily: "Outfit",
    fontSize: 10,
    fontWeight: "500",
  },
  powerMetricVal: {
    fontFamily: "Outfit",
    fontSize: 10.5,
    fontWeight: "700",
  },
  powerDot: {
    fontFamily: "Outfit",
    fontSize: 10,
  },
  autoOptPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  autoOptText: {
    fontFamily: "Outfit",
    fontSize: 9,
    fontWeight: "700",
  },
  balanceTrack: {
    height: 4,
    borderRadius: 2,
    flexDirection: "row",
    overflow: "hidden",
  },
  balanceFillSolar: {
    height: "100%",
  },
  balanceFillGrid: {
    height: "100%",
  },
  advisoryLine: {
    fontFamily: "Outfit",
    fontSize: 10,
    fontWeight: "500",
    lineHeight: 14,
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 9,
  },
  filterTab: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 9,
    borderWidth: 1,
  },
  filterTabText: {
    fontFamily: "Outfit",
    fontSize: 9.5,
    fontWeight: "700",
  },
  grid: {
    marginTop: 10,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 8,
    width: "100%",
  },
  tile: {
    width: "100%",
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 10,
    gap: 8,
  },
  tileWide: {
    width: "49.4%",
  },
  tileTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  tileInfoPress: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    minWidth: 0,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  tileTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  tileTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  tileName: {
    fontFamily: "Outfit",
    fontSize: 12.5,
    fontWeight: "700",
    flexShrink: 1,
  },
  tileMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  tileRoom: {
    fontFamily: "Outfit",
    fontSize: 10,
    fontWeight: "500",
  },
  typeTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    borderWidth: 1,
  },
  typeTagText: {
    fontFamily: "Outfit",
    fontSize: 8.5,
    fontWeight: "700",
  },
  tileRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  wattsCol: {
    alignItems: "flex-end",
  },
  wattsText: {
    fontFamily: "Outfit",
    fontSize: 14,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  stateLabel: {
    fontFamily: "Outfit",
    fontSize: 8.5,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  powerBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  shareTrack: {
    height: 2.5,
    borderRadius: 1.5,
    overflow: "hidden",
  },
  shareFill: {
    height: "100%",
    borderRadius: 1.5,
  },
  tileBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 6,
  },
  inlineSmartControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  stepperPill: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 3,
    paddingVertical: 2,
    gap: 4,
  },
  stepBtn: {
    width: 22,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
  },
  stepVal: {
    fontFamily: "Outfit",
    fontSize: 10.5,
    fontWeight: "700",
    minWidth: 36,
    textAlign: "center",
  },
  modePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  modePillText: {
    fontFamily: "Outfit",
    fontSize: 10,
    fontWeight: "700",
  },
  switchStatusPress: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  switchStatusText: {
    fontFamily: "Outfit",
    fontSize: 10.5,
    fontWeight: "500",
    flexShrink: 1,
  },
  protectedTag: {
    fontFamily: "Outfit",
    fontSize: 9.5,
    fontWeight: "700",
  },
  optChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3.5,
    borderRadius: 8,
    borderWidth: 1,
  },
  optChipText: {
    fontFamily: "Outfit",
    fontSize: 9,
    fontWeight: "700",
  },
  emptyBox: {
    marginTop: 9,
    borderRadius: 11,
    borderWidth: 1,
    paddingVertical: 20,
    alignItems: "center",
  },
  emptyText: {
    fontFamily: "Outfit",
    fontSize: 11,
  },
  expandBtn: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  expandText: {
    fontFamily: "Outfit",
    fontSize: 10.5,
    fontWeight: "700",
  },
});

const ms = StyleSheet.create({
  modalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.62)",
  },
  sheet: {
    marginTop: "auto",
    width: "100%",
    maxWidth: 500,
    alignSelf: "center",
    backgroundColor: "#0E1520",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 16,
    paddingTop: 8,
    maxHeight: "88%",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.09)",
  },
  sheetGrab: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#2A3748",
    marginBottom: 10,
  },
  sheetTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
    gap: 10,
  },
  sheetTitleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  sheetIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  sheetTitle: {
    fontFamily: "Outfit",
    fontSize: 16,
    fontWeight: "700",
    color: "#F4F8FC",
  },
  sheetSub: {
    fontFamily: "Outfit",
    fontSize: 11,
    color: "#94A3B8",
    marginTop: 1,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(148,163,184,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    maxHeight: 520,
  },
  kpiRow: {
    flexDirection: "row",
    gap: 8,
  },
  kpiBox: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    padding: 10,
    gap: 4,
  },
  kpiLabel: {
    fontFamily: "Outfit",
    fontSize: 9.5,
    fontWeight: "600",
    color: "#94A3B8",
  },
  kpiValue: {
    fontFamily: "Outfit",
    fontSize: 15,
    fontWeight: "700",
    color: "#F4F8FC",
  },
  ratedStepRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  miniStepBtn: {
    width: 20,
    height: 20,
    borderRadius: 6,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  masterPowerBtn: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  masterPowerText: {
    fontFamily: "Outfit",
    fontSize: 13,
    fontWeight: "700",
  },
  optBanner: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 11,
    borderRadius: 12,
    backgroundColor: "rgba(245,196,46,0.12)",
    borderWidth: 1,
    borderColor: "rgba(245,196,46,0.35)",
  },
  optBannerTitle: {
    fontFamily: "Outfit",
    fontSize: 12,
    fontWeight: "700",
    color: "#F5C42E",
  },
  optBannerSub: {
    fontFamily: "Outfit",
    fontSize: 10,
    color: "#CBD5E1",
    marginTop: 1,
  },
  optBannerCta: {
    fontFamily: "Outfit",
    fontSize: 11,
    fontWeight: "700",
    color: "#F5C42E",
  },
  sectionBox: {
    marginTop: 12,
    backgroundColor: "rgba(255,255,255,0.04)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  sectionTitle: {
    fontFamily: "Outfit",
    fontSize: 11,
    fontWeight: "700",
    color: "#CBD5E1",
    letterSpacing: 0.2,
  },
  smartDetailRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  largeStepBtn: {
    width: 44,
    height: 40,
    borderRadius: 11,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  smartValueCenter: {
    alignItems: "center",
  },
  smartBigVal: {
    fontFamily: "Outfit",
    fontSize: 24,
    fontWeight: "700",
    color: "#F4F8FC",
  },
  smartBigHint: {
    fontFamily: "Outfit",
    fontSize: 10,
    color: "#94A3B8",
  },
  chipRow: {
    flexDirection: "row",
    gap: 8,
  },
  choiceChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.04)",
    alignItems: "center",
  },
  choiceChipText: {
    fontFamily: "Outfit",
    fontSize: 11,
    fontWeight: "700",
    color: "#CBD5E1",
  },
  relayRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  relayText: {
    fontFamily: "Outfit",
    fontSize: 11.5,
    color: "#CBD5E1",
  },
  essentialRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  essentialTitle: {
    fontFamily: "Outfit",
    fontSize: 12,
    fontWeight: "700",
    color: "#F4F8FC",
  },
  essentialSub: {
    fontFamily: "Outfit",
    fontSize: 10,
    color: "#94A3B8",
    marginTop: 1,
  },
  toggleBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
    alignItems: "center",
    justifyContent: "center",
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  ruleChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.04)",
  },
  ruleChipText: {
    fontFamily: "Outfit",
    fontSize: 10.5,
    fontWeight: "600",
    color: "#CBD5E1",
  },
  removeBtn: {
    marginTop: 12,
    marginBottom: 8,
    paddingVertical: 11,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: "rgba(239,76,76,0.35)",
    backgroundColor: "rgba(239,76,76,0.08)",
    alignItems: "center",
  },
  removeBtnText: {
    fontFamily: "Outfit",
    fontSize: 12,
    fontWeight: "700",
    color: "#F87171",
  },
  presetChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    backgroundColor: "rgba(255,255,255,0.04)",
  },
  presetChipText: {
    fontFamily: "Outfit",
    fontSize: 11,
    fontWeight: "600",
    color: "#CBD5E1",
  },
  controlTypeRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 6,
  },
  controlTypeCard: {
    flex: 1,
    padding: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    backgroundColor: "rgba(255,255,255,0.04)",
    gap: 3,
  },
  controlTypeTitle: {
    fontFamily: "Outfit",
    fontSize: 12,
    fontWeight: "700",
    color: "#F4F8FC",
    marginTop: 2,
  },
  controlTypeHint: {
    fontFamily: "Outfit",
    fontSize: 10,
    color: "#94A3B8",
  },
  inputGrid: {
    marginTop: 12,
  },
  inputRowTwo: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
  },
  inputLabel: {
    fontFamily: "Outfit",
    fontSize: 10,
    fontWeight: "600",
    color: "#94A3B8",
    marginBottom: 4,
  },
  input: {
    fontFamily: "Outfit",
    fontSize: 13,
    color: "#F4F8FC",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  submitBtn: {
    marginTop: 16,
    marginBottom: 8,
    backgroundColor: "#32E56B",
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  submitBtnText: {
    fontFamily: "Outfit",
    fontSize: 14,
    fontWeight: "700",
    color: "#08131D",
  },
});
