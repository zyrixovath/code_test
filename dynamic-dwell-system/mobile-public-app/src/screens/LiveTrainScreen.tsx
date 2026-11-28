import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";

import CoachPositionBar from "../components/CoachPositionBar";
import { DEMO_TRAIN_NO, MOCK_PUBLIC_TRAIN_STATUS } from "../data/mockData";
import type { PublicStatusSnapshot } from "../types";
import {
  API_BASE_URL,
  startPublicStatusPolling,
  type PublicStatusPollingHandle,
} from "../services/publicApi";
import {
  startAnonymousTelemetry,
  type TelemetrySession,
  type TelemetryState,
} from "../services/telemetrySender";

interface LiveTrainScreenProps {
  trainNo?: string;
}

const CROWD_COPY = {
  NORMAL: {
    title: "Standard Boarding — Be on Platform 5 Mins Early",
    background: "#E7F7EF",
    border: "#B8E8CF",
    color: "#176B45",
    symbol: "✓",
  },
  MODERATE: {
    title: "Moderate Crowd — Move to Coach Zone Now",
    background: "#FFF4DE",
    border: "#F3D59B",
    color: "#8B5A08",
    symbol: "!",
  },
  HIGH_CROWD_REACH_EARLY: {
    title: "High Boarding Crowd — Reach Coach Position Early for Safe Boarding",
    background: "#FFF0E8",
    border: "#F1BEA9",
    color: "#A44224",
    symbol: "!",
  },
} as const;

function formatClock(value: string): string {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "Not available";
  return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatCountdown(seconds: number): string {
  const safeSeconds = Math.max(0, seconds);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainingSeconds = safeSeconds % 60;
  return [hours, minutes, remainingSeconds]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function formatSyncedAt(value: string | null): string {
  if (!value) return "Demo data";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "Saved on device";
  return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

const initialSnapshot: PublicStatusSnapshot = {
  status: MOCK_PUBLIC_TRAIN_STATUS,
  source: "MOCK",
  syncedAt: null,
};

export default function LiveTrainScreen({
  trainNo = DEMO_TRAIN_NO,
}: LiveTrainScreenProps): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<PublicStatusSnapshot>(initialSnapshot);
  const [now, setNow] = useState(Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [connectionError, setConnectionError] = useState("");
  const [telemetryEnabled, setTelemetryEnabled] = useState(false);
  const [telemetryState, setTelemetryState] = useState<TelemetryState | "idle">("idle");
  const [telemetryMessage, setTelemetryMessage] = useState("Location sharing is off.");
  const [autoStopAtNextStop, setAutoStopAtNextStop] = useState(false);
  const pollingRef = useRef<PublicStatusPollingHandle | null>(null);
  const telemetryRef = useRef<TelemetrySession | null>(null);
  const telemetryStartingRef = useRef(false);

  useEffect(() => {
    const poller = startPublicStatusPolling(trainNo, {
      onUpdate: setSnapshot,
      onError: setConnectionError,
      useMockOnEmpty: true,
    });
    pollingRef.current = poller;
    return () => {
      poller.stop();
      pollingRef.current = null;
    };
  }, [trainNo]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => () => {
    telemetryRef.current?.stop();
    telemetryRef.current = null;
  }, []);

  const status = snapshot.status;
  const countdownSeconds = Math.ceil((Date.parse(status.public_doors_closing_at) - now) / 1000);
  const crowdCopy = CROWD_COPY[status.crowd_level];
  const doorsClosingReached = countdownSeconds <= 0;

  const nextArrivalTime = useMemo(
    () => formatClock(status.predicted_arrival),
    [status.predicted_arrival],
  );

  const handleRefresh = async (): Promise<void> => {
    setRefreshing(true);
    try {
      await pollingRef.current?.refresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleTelemetryToggle = async (enabled: boolean): Promise<void> => {
    if (!enabled) {
      telemetryRef.current?.stop();
      telemetryRef.current = null;
      setTelemetryEnabled(false);
      setTelemetryState("stopped-by-passenger");
      setTelemetryMessage("You turned off anonymous live tracking.");
      return;
    }

    if (telemetryStartingRef.current || telemetryRef.current?.isActive()) return;
    telemetryStartingRef.current = true;
    try {
      const session = await startAnonymousTelemetry({
        trainNo,
        apiBaseUrl: API_BASE_URL,
        stopAfterPredictedArrivalAt: autoStopAtNextStop ? status.predicted_arrival : undefined,
        onState: (state, detail) => {
          setTelemetryState(state);
          if (detail) setTelemetryMessage(detail);
          if (
            state === "paused-app-backgrounded" ||
            state === "stopped-at-predicted-arrival" ||
            state === "stopped-by-passenger"
          ) {
            setTelemetryEnabled(false);
            telemetryRef.current = null;
          }
        },
      });
      telemetryRef.current = session;
      setTelemetryEnabled(session.isActive());
      setTelemetryState("sharing");
    } catch (error) {
      setTelemetryEnabled(false);
      setTelemetryState("idle");
      setTelemetryMessage(error instanceof Error ? error.message : "Could not start location sharing.");
    } finally {
      telemetryStartingRef.current = false;
    }
  };

  const isLive = snapshot.source === "LIVE";
  const syncText = snapshot.source === "LIVE"
    ? `LIVE · Synced ${formatSyncedAt(snapshot.syncedAt)}`
    : snapshot.source === "CACHED"
      ? `OFFLINE · Cached ${formatSyncedAt(snapshot.syncedAt)}`
      : "DEMO PREVIEW DATA";

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor="#1769C2" />
        }
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.eyebrow}>PASSENGER LIVE STATUS</Text>
            <Text style={styles.headerTitle}>Train {trainNo}</Text>
          </View>
          <View style={[styles.connectionPill, isLive ? styles.livePill : styles.cachedPill]}>
            <View style={[styles.connectionDot, isLive ? styles.liveDot : styles.cachedDot]} />
            <Text style={[styles.connectionText, isLive ? styles.liveText : styles.cachedText]}>
              {isLive ? "LIVE" : snapshot.source === "CACHED" ? "CACHED" : "PREVIEW"}
            </Text>
          </View>
        </View>
        <Text style={styles.syncSubline}>{syncText}</Text>

        {!!snapshot.message && (
          <View style={styles.infoBanner}>
            <Text style={styles.infoBannerText}>{snapshot.message}</Text>
          </View>
        )}
        {!!connectionError && snapshot.source !== "LIVE" && (
          <View style={styles.offlineBanner}>
            <Text style={styles.offlineBannerTitle}>Live connection unavailable</Text>
            <Text style={styles.offlineBannerText}>
              The last saved status stays on screen. Pull down to retry when reception returns.
            </Text>
          </View>
        )}

        <View style={styles.metricsRow}>
          <View style={[styles.metricCard, styles.platformMetric]}>
            <Text style={styles.metricLabel}>PLATFORM NO.</Text>
            <Text style={styles.platformNumber}>{status.platform_no}</Text>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>PREDICTED ARRIVAL</Text>
            <Text style={styles.metricValue}>{nextArrivalTime}</Text>
          </View>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>CURRENT DELAY</Text>
            <Text style={styles.metricUnavailable}>Not shared</Text>
          </View>
        </View>
        <Text style={styles.delayHint}>
          The passenger Redis snapshot intentionally excludes operational delay figures. Check station announcements for delay updates.
        </Text>

        <View style={styles.countdownCard}>
          <View style={styles.countdownTopRow}>
            <View style={styles.countdownLiveDot} />
            <Text style={styles.countdownEyebrow}>DOORS CLOSING IN</Text>
            <Text style={styles.bufferTag}>CONSERVATIVE NOTICE</Text>
          </View>
          <Text style={styles.countdownValue}>{formatCountdown(countdownSeconds)}</Text>
          <Text style={styles.countdownCaption}>
            {doorsClosingReached
              ? "The published boarding notice time has passed. Follow station staff and display announcements."
              : `Passenger notice target · ${formatClock(status.public_doors_closing_at)}`}
          </Text>
          <Text style={styles.countdownFootnote}>
            This is a passenger-facing notice time, not a train-control or door-control signal.
          </Text>
        </View>

        <View
          style={[
            styles.crowdBanner,
            { backgroundColor: crowdCopy.background, borderColor: crowdCopy.border },
            status.crowd_level === "HIGH_CROWD_REACH_EARLY" && styles.highCrowdBanner,
          ]}
        >
          <View style={[styles.crowdSymbol, { backgroundColor: crowdCopy.color }]}>
            <Text style={styles.crowdSymbolText}>{crowdCopy.symbol}</Text>
          </View>
          <Text style={[styles.crowdText, { color: crowdCopy.color }]}>{crowdCopy.title}</Text>
        </View>

        <CoachPositionBar coachComposition={status.coach_composition} initialCoach="B3" />

        <View style={styles.telemetryCard}>
          <View style={styles.telemetryHeader}>
            <View style={styles.telemetryCopy}>
              <Text style={styles.telemetryTitle}>Help improve live train tracking</Text>
              <Text style={styles.telemetrySubtitle}>
                Optional anonymous GPS ping · every 10 seconds while this app is open
              </Text>
            </View>
            <Switch
              accessibilityLabel="I am onboard this train and want to share anonymous location pings"
              onValueChange={(value) => void handleTelemetryToggle(value)}
              trackColor={{ false: "#CBD5E1", true: "#91D8BE" }}
              thumbColor={telemetryEnabled ? "#07865F" : "#F8FAFC"}
              value={telemetryEnabled}
            />
          </View>
          <Text style={styles.telemetryToggleText}>
            I am Onboard This Train (Help Improve Live Tracking)
          </Text>
          <View style={styles.telemetryRule} />
          <View style={styles.autoStopRow}>
            <View style={styles.autoStopCopy}>
              <Text style={styles.autoStopTitle}>My destination is the next predicted stop</Text>
              <Text style={styles.autoStopHint}>
                Auto-stop is estimated for 90 seconds after the predicted arrival time. The public feed does not provide an actual-arrival event.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Auto-stop after next predicted arrival"
              disabled={telemetryEnabled}
              onValueChange={setAutoStopAtNextStop}
              trackColor={{ false: "#CBD5E1", true: "#91D8BE" }}
              thumbColor={autoStopAtNextStop ? "#07865F" : "#F8FAFC"}
              value={autoStopAtNextStop}
            />
          </View>
          <View style={styles.telemetryStatusRow}>
            {telemetryEnabled && <ActivityIndicator color="#087A59" size="small" />}
            <Text style={styles.telemetryStatusText}>{telemetryMessage}</Text>
          </View>
          {telemetryEnabled && (
            <Text
              accessibilityRole="button"
              onPress={() => void handleTelemetryToggle(false)}
              style={styles.stopTelemetryButton}
            >
              Stop sharing location
            </Text>
          )}
          <Text style={styles.privacyNote}>
            No name, account ID, phone number, advertising ID or device ID is included in the ping. Hosting/network logs may still process connection metadata. Pings are temporary; sharing pauses when this app leaves the foreground.
          </Text>
          {telemetryState === "paused-app-backgrounded" && (
            <Text style={styles.pausedNotice}>Location sharing is paused. Re-enable it manually when the app is open.</Text>
          )}
        </View>

        <View style={styles.footerNote}>
          <Text style={styles.footerNoteText}>
            Always follow platform signs, announcements and railway staff instructions. Do not run, cross tracks or move beyond safety markings to reach a coach.
          </Text>
        </View>
        <Text style={styles.buildLabel}>DYNAMIC DWELL · PASSENGER PREVIEW</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { backgroundColor: "#F3F6FA", flex: 1 },
  scrollContent: { paddingBottom: 28, paddingHorizontal: 17, paddingTop: 16 },
  headerRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
  eyebrow: { color: "#73839A", fontSize: 10, fontWeight: "900", letterSpacing: 1.3 },
  headerTitle: { color: "#132742", fontSize: 25, fontWeight: "900", marginTop: 4 },
  connectionPill: {
    alignItems: "center",
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  livePill: { backgroundColor: "#E7F7EF", borderColor: "#BCE8D0" },
  cachedPill: { backgroundColor: "#FFF4DE", borderColor: "#EED6A4" },
  connectionDot: { borderRadius: 4, height: 7, marginRight: 6, width: 7 },
  liveDot: { backgroundColor: "#189C61" },
  cachedDot: { backgroundColor: "#C58A26" },
  connectionText: { fontSize: 10, fontWeight: "900", letterSpacing: 0.7 },
  liveText: { color: "#18734A" },
  cachedText: { color: "#8B5C12" },
  syncSubline: { color: "#8694A7", fontSize: 10, marginTop: 7 },
  infoBanner: {
    backgroundColor: "#EAF2FC",
    borderRadius: 10,
    marginTop: 12,
    padding: 10,
  },
  infoBannerText: { color: "#3B5D82", fontSize: 11, lineHeight: 16 },
  offlineBanner: {
    backgroundColor: "#FFF4E9",
    borderColor: "#F0D2AC",
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 10,
    padding: 12,
  },
  offlineBannerTitle: { color: "#8A541B", fontSize: 12, fontWeight: "900" },
  offlineBannerText: { color: "#946C3C", fontSize: 11, lineHeight: 16, marginTop: 4 },
  metricsRow: { flexDirection: "row", gap: 8, marginTop: 16 },
  metricCard: {
    backgroundColor: "#FFFFFF",
    borderColor: "#E2E9F2",
    borderRadius: 15,
    borderWidth: 1,
    flex: 1,
    justifyContent: "center",
    minHeight: 82,
    paddingHorizontal: 10,
    paddingVertical: 11,
  },
  platformMetric: { backgroundColor: "#EAF3FF", borderColor: "#CFE1F9", flex: 0.75 },
  metricLabel: { color: "#71839A", fontSize: 9, fontWeight: "900", letterSpacing: 0.5 },
  platformNumber: { color: "#145FB7", fontSize: 29, fontWeight: "900", marginTop: 5 },
  metricValue: { color: "#132742", fontSize: 17, fontWeight: "900", marginTop: 7 },
  metricUnavailable: { color: "#8B98A9", fontSize: 12, fontWeight: "800", marginTop: 8 },
  delayHint: { color: "#8694A7", fontSize: 9, lineHeight: 13, marginHorizontal: 3, marginTop: 6 },
  countdownCard: {
    backgroundColor: "#102A4B",
    borderRadius: 23,
    marginTop: 17,
    overflow: "hidden",
    paddingHorizontal: 19,
    paddingVertical: 19,
  },
  countdownTopRow: { alignItems: "center", flexDirection: "row" },
  countdownLiveDot: { backgroundColor: "#55D6A4", borderRadius: 4, height: 8, marginRight: 8, width: 8 },
  countdownEyebrow: { color: "#C5D6E9", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  bufferTag: {
    borderColor: "#416184",
    borderRadius: 12,
    borderWidth: 1,
    color: "#BDD0E4",
    fontSize: 8,
    fontWeight: "800",
    marginLeft: "auto",
    overflow: "hidden",
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  countdownValue: {
    color: "#FFFFFF",
    fontSize: 48,
    fontVariant: ["tabular-nums"],
    fontWeight: "900",
    letterSpacing: 1,
    marginTop: 13,
  },
  countdownCaption: { color: "#DAE6F3", fontSize: 12, fontWeight: "700", marginTop: 4 },
  countdownFootnote: { color: "#8FA9C6", fontSize: 10, lineHeight: 14, marginTop: 12 },
  crowdBanner: {
    alignItems: "center",
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: "row",
    marginTop: 13,
    padding: 13,
  },
  highCrowdBanner: { borderWidth: 1.5 },
  crowdSymbol: {
    alignItems: "center",
    borderRadius: 12,
    height: 26,
    justifyContent: "center",
    marginRight: 10,
    width: 26,
  },
  crowdSymbolText: { color: "#FFFFFF", fontSize: 15, fontWeight: "900" },
  crowdText: { flex: 1, fontSize: 12, fontWeight: "800", lineHeight: 17 },
  telemetryCard: {
    backgroundColor: "#FFFFFF",
    borderColor: "#E2E9F2",
    borderRadius: 20,
    borderWidth: 1,
    marginTop: 18,
    padding: 15,
  },
  telemetryHeader: { alignItems: "center", flexDirection: "row" },
  telemetryCopy: { flex: 1, paddingRight: 8 },
  telemetryTitle: { color: "#162A44", fontSize: 15, fontWeight: "900" },
  telemetrySubtitle: { color: "#7D8CA0", fontSize: 10, lineHeight: 14, marginTop: 4 },
  telemetryToggleText: { color: "#364A63", fontSize: 11, fontWeight: "800", marginTop: 12 },
  telemetryRule: { backgroundColor: "#EEF2F6", height: 1, marginVertical: 13 },
  autoStopRow: { alignItems: "center", flexDirection: "row" },
  autoStopCopy: { flex: 1, paddingRight: 8 },
  autoStopTitle: { color: "#263A54", fontSize: 11, fontWeight: "800" },
  autoStopHint: { color: "#8190A4", fontSize: 9, lineHeight: 13, marginTop: 4 },
  telemetryStatusRow: { alignItems: "center", flexDirection: "row", marginTop: 13 },
  telemetryStatusText: { color: "#66788F", flex: 1, fontSize: 10, lineHeight: 14, marginLeft: 6 },
  stopTelemetryButton: {
    alignSelf: "flex-start",
    color: "#B13F36",
    fontSize: 11,
    fontWeight: "900",
    marginTop: 10,
    paddingVertical: 5,
  },
  privacyNote: { color: "#91A0B2", fontSize: 9, lineHeight: 13, marginTop: 12 },
  pausedNotice: { color: "#9A641C", fontSize: 10, fontWeight: "700", marginTop: 7 },
  footerNote: {
    backgroundColor: "#EEF3F8",
    borderRadius: 12,
    marginTop: 18,
    padding: 12,
  },
  footerNoteText: { color: "#65758A", fontSize: 10, lineHeight: 15 },
  buildLabel: { color: "#A5B0BF", fontSize: 9, fontWeight: "800", letterSpacing: 1, marginTop: 16, textAlign: "center" },
});
