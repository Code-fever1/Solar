import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const DISMISS_KEY = "voltix-web-install-dismissed";

function isInstalledWebApp(): boolean {
  if (typeof window === "undefined") return false;
  const standaloneMedia = window.matchMedia?.("(display-mode: standalone)").matches;
  const navigatorWithStandalone = navigator as Navigator & { standalone?: boolean };
  return Boolean(standaloneMedia || navigatorWithStandalone.standalone);
}

export function WebInstallHint() {
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    if (isInstalledWebApp()) return;
    if (!/iPhone|iPad|iPod/i.test(navigator.userAgent)) return;
    try {
      if (window.localStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {
      // Private mode can block storage. Still show the hint.
    }
    setVisible(true);
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Ignore storage failures.
    }
    setVisible(false);
  };

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: Math.max(insets.top, 8) }]}>
      <View style={styles.card}>
        <Text style={styles.text}>
          To install, tap Share in Chrome, then Add to Home Screen.
        </Text>
        <Pressable accessibilityRole="button" onPress={dismiss} style={styles.button}>
          <Text style={styles.buttonText}>OK</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 80,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: "rgba(8,12,20,0.92)",
  },
  text: {
    flex: 1,
    color: "#F4F7FB",
    fontSize: 13,
    lineHeight: 18,
  },
  button: {
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  buttonText: {
    color: "#F5C16C",
    fontSize: 13,
    fontWeight: "700",
  },
});
