import {
    Outfit_400Regular,
    Outfit_500Medium,
    Outfit_700Bold,
} from "@expo-google-fonts/outfit";
import { ShareTechMono_400Regular } from "@expo-google-fonts/share-tech-mono";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFonts } from "expo-font";
import { DarkTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { EnergyProvider } from "@/context/EnergyContext";
import { IdleProvider, useIdle } from "@/context/IdleContext";
import { SceneThemeProvider, useSceneTheme } from "@/context/SceneThemeContext";
import { DevOverlayPreview } from "@/components/DevOverlayPreview";
import { WebInstallHint } from "@/components/WebInstallHint";
import { prefersReducedMotion, startMotionPreferences, subscribeReduceMotion } from "@/lib/motion";
import { SOLAR_LIVE_URL } from "@/config/api";
import { hasOverlayPermission, startOverlay, stopOverlay } from "@/native/FloatingOverlay";

const OVERLAY_API_URL = SOLAR_LIVE_URL;
const OVERLAY_ENABLED_KEY = "overlayEnabled";

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Outfit_400Regular,
    Outfit_500Medium,
    Outfit_700Bold,
    ShareTechMono_400Regular,
  });
  const overlayStartedRef = useRef(false);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
    // Safety fallback: never get stuck on splash screen for more than 3 seconds
    const timer = setTimeout(() => {
      SplashScreen.hideAsync();
    }, 3000);
    return () => clearTimeout(timer);
  }, [fontsLoaded, fontError]);

  useEffect(() => startMotionPreferences(), []);

  // ── Floating overlay: starts when app goes to background, stops on foreground ──
  // The overlay is a native Android foreground service that draws a mini widget
  // (solar / home / grid kW) over other apps. It polls /api/solar/live every 5s
  // independently — no 30s dashboard sync needed while the overlay is active.
  // On iOS this is a no-op (the native module doesn't exist).
  // The overlay only starts if the user has enabled it in Settings (stored in
  // AsyncStorage under "overlayEnabled"). Default is OFF so the overlay doesn't
  // appear unless the user explicitly turns it on.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    if (__DEV__) return;

    const subscription = AppState.addEventListener("change", (nextAppState) => {
      if (nextAppState === "background" || nextAppState === "inactive") {
        // App minimized — start overlay only when user enabled it and permission is already granted.
        // Permission is requested from Settings toggle, not on every app open.
        if (!overlayStartedRef.current) {
          void AsyncStorage.getItem(OVERLAY_ENABLED_KEY).then(async (v) => {
            if (v !== "true" || overlayStartedRef.current) return;
            const granted = await hasOverlayPermission();
            if (!granted) return;
            void startOverlay(OVERLAY_API_URL).then(() => {
              overlayStartedRef.current = true;
            }).catch(() => {});
          }).catch(() => {});
        }
      } else if (nextAppState === "active") {
        // App back to foreground — stop the floating overlay
        if (overlayStartedRef.current) {
          void stopOverlay().then(() => {
            overlayStartedRef.current = false;
          }).catch(() => {
            overlayStartedRef.current = false;
          });
        }
      }
    });

    return () => {
      subscription.remove();
      if (overlayStartedRef.current) {
        void stopOverlay().catch(() => {});
        overlayStartedRef.current = false;
      }
    };
  }, []);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <ThemeProvider value={DarkTheme}>
        <IdleProvider>
          <EnergyProvider>
          <SceneThemeProvider>
            <IdleTouchGate>
            <View style={{ flex: 1 }}>
            <AppStack />
            <WebInstallHint />
            {__DEV__ ? <DevOverlayPreview /> : null}
            </View>
            </IdleTouchGate>
          </SceneThemeProvider>
          </EnergyProvider>
        </IdleProvider>
      </ThemeProvider>
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function AppStack() {
  const { screenBg } = useSceneTheme();
  const [reduceMotion, setReduceMotion] = useState(prefersReducedMotion());
  useEffect(() => subscribeReduceMotion(setReduceMotion), []);
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: screenBg },
        animation: reduceMotion ? "none" : "default",
        gestureEnabled: true,
        fullScreenGestureEnabled: true,
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="overlay-editor" options={{ animation: reduceMotion ? "none" : "slide_from_right" }} />
      <Stack.Screen name="+not-found" />
    </Stack>
  );
}

function IdleTouchGate({ children }: { children: React.ReactNode }) {
  const { resetIdleTimer } = useIdle();
  return (
    <View
      style={{ flex: 1 }}
      onTouchStart={resetIdleTimer}
      onTouchMove={resetIdleTimer}
    >
      {children}
    </View>
  );
}
