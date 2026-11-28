import React, { useMemo, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

interface CoachPositionBarProps {
  coachComposition: string[];
  initialCoach?: string;
}

const TOTAL_BAYS = 24;

function normalizeCoach(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Converts coach order into a proportional 1..24 demo schematic. This is not
 * a station-certified stopping-position map; station marker boards and staff
 * directions always take precedence.
 */
function mapCoachToBay(index: number, totalCoaches: number): number {
  if (totalCoaches <= 1) return 12;
  return Math.min(
    TOTAL_BAYS,
    Math.max(1, Math.round((index / (totalCoaches - 1)) * (TOTAL_BAYS - 1)) + 1),
  );
}

export default function CoachPositionBar({
  coachComposition,
  initialCoach = "B3",
}: CoachPositionBarProps): React.JSX.Element {
  const [selectedCoach, setSelectedCoach] = useState(normalizeCoach(initialCoach));

  const { bays, selectedBay, matchingCoach } = useMemo(() => {
    const bayMap = new Map<number, string[]>();
    let foundBay: number | null = null;
    let foundCoach: string | null = null;

    coachComposition.forEach((coach, index) => {
      const bayNo = mapCoachToBay(index, coachComposition.length);
      const existing = bayMap.get(bayNo) ?? [];
      existing.push(coach);
      bayMap.set(bayNo, existing);
      if (normalizeCoach(coach) === selectedCoach) {
        foundBay = bayNo;
        foundCoach = coach;
      }
    });

    return {
      bays: Array.from({ length: TOTAL_BAYS }, (_, index) => ({
        bayNo: index + 1,
        coaches: bayMap.get(index + 1) ?? [],
      })),
      selectedBay: foundBay,
      matchingCoach: foundCoach,
    };
  }, [coachComposition, selectedCoach]);

  const coachSuggestions = coachComposition.filter((coach) => coach !== "ENG");

  return (
    <View style={styles.card}>
      <View style={styles.headingRow}>
        <View style={styles.headingIcon}>
          <Text style={styles.headingIconText}>⇄</Text>
        </View>
        <View style={styles.headingCopy}>
          <Text style={styles.title}>Coach-to-platform guide</Text>
          <Text style={styles.subtitle}>Train composition order: engine to rear</Text>
        </View>
      </View>

      <Text style={styles.inputLabel}>Enter your booked coach</Text>
      <TextInput
        accessibilityLabel="Booked coach number"
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={8}
        onChangeText={(value) => setSelectedCoach(normalizeCoach(value))}
        placeholder="Example: B3 or S2"
        placeholderTextColor="#8392A8"
        style={styles.coachInput}
        value={selectedCoach}
      />

      <ScrollView
        contentContainerStyle={styles.suggestionContent}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
      >
        {coachSuggestions.map((coach) => {
          const selected = normalizeCoach(coach) === selectedCoach;
          return (
            <Text
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={coach}
              onPress={() => setSelectedCoach(normalizeCoach(coach))}
              style={[styles.coachSuggestion, selected && styles.coachSuggestionSelected]}
            >
              {coach}
            </Text>
          );
        })}
      </ScrollView>

      <View style={styles.mapHeaderRow}>
        <Text style={styles.mapTitle}>PLATFORM BAY SCHEMATIC</Text>
        <Text style={styles.mapMeta}>Bay 1–24</Text>
      </View>
      <ScrollView
        contentContainerStyle={styles.bayRowContent}
        horizontal
        showsHorizontalScrollIndicator
      >
        {bays.map(({ bayNo, coaches }) => {
          const isSelected = selectedBay === bayNo;
          return (
            <View
              key={bayNo}
              style={[styles.bayCell, isSelected && styles.bayCellSelected]}
            >
              <Text style={[styles.bayLabel, isSelected && styles.bayLabelSelected]}>
                BAY {bayNo}
              </Text>
              {coaches.length > 0 ? (
                coaches.map((coach) => (
                  <Text
                    key={`${bayNo}-${coach}`}
                    numberOfLines={1}
                    style={[styles.bayCoach, isSelected && styles.bayCoachSelected]}
                  >
                    {coach}
                  </Text>
                ))
              ) : (
                <Text style={styles.emptyBay}>—</Text>
              )}
            </View>
          );
        })}
      </ScrollView>

      {matchingCoach && selectedBay !== null ? (
        <View style={styles.guidanceBanner}>
          <Text style={styles.guidanceEyebrow}>YOUR COACH</Text>
          <Text style={styles.guidanceText}>
            {`Coach ${matchingCoach} is mapped near Platform Bay ${selectedBay} on this schematic.`}
          </Text>
          <Text style={styles.guidanceFootnote}>
            Confirm the actual coach-stop marker with station signs or staff. Walk calmly on the marked route; never cross tracks or approach the platform edge.
          </Text>
        </View>
      ) : (
        <View style={styles.notFoundBanner}>
          <Text style={styles.notFoundText}>
            {selectedCoach ? `Coach ${selectedCoach} is not in this train composition.` : "Enter your booked coach to locate it in the train order."}
          </Text>
        </View>
      )}

      <Text style={styles.disclaimer}>
        Illustrative coach-order mapping only. Real coach stopping positions vary by station, platform orientation and train formation.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#FFFFFF",
    borderColor: "#E3EAF3",
    borderRadius: 22,
    borderWidth: 1,
    marginTop: 18,
    padding: 16,
  },
  headingRow: { alignItems: "center", flexDirection: "row", marginBottom: 16 },
  headingIcon: {
    alignItems: "center",
    backgroundColor: "#EAF3FF",
    borderRadius: 12,
    height: 40,
    justifyContent: "center",
    marginRight: 11,
    width: 40,
  },
  headingIconText: { color: "#1262C4", fontSize: 22, fontWeight: "800" },
  headingCopy: { flex: 1 },
  title: { color: "#10233F", fontSize: 17, fontWeight: "800" },
  subtitle: { color: "#687991", fontSize: 12, marginTop: 3 },
  inputLabel: { color: "#53657D", fontSize: 12, fontWeight: "700", marginBottom: 7 },
  coachInput: {
    backgroundColor: "#F6F9FD",
    borderColor: "#D9E3F0",
    borderRadius: 12,
    borderWidth: 1,
    color: "#12233D",
    fontSize: 16,
    fontWeight: "700",
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  suggestionContent: { gap: 8, paddingVertical: 11 },
  coachSuggestion: {
    backgroundColor: "#F1F5FA",
    borderColor: "#E1E8F1",
    borderRadius: 20,
    borderWidth: 1,
    color: "#475A72",
    overflow: "hidden",
    paddingHorizontal: 12,
    paddingVertical: 7,
    fontSize: 12,
    fontWeight: "700",
  },
  coachSuggestionSelected: {
    backgroundColor: "#E6F1FF",
    borderColor: "#2674D9",
    color: "#135CB3",
  },
  mapHeaderRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
    marginTop: 4,
  },
  mapTitle: { color: "#74839A", fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  mapMeta: { color: "#8795A9", fontSize: 11, fontWeight: "600" },
  bayRowContent: { gap: 7, paddingBottom: 9, paddingTop: 2 },
  bayCell: {
    alignItems: "center",
    backgroundColor: "#F5F8FC",
    borderColor: "#E0E8F1",
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 73,
    paddingHorizontal: 7,
    width: 66,
  },
  bayCellSelected: {
    backgroundColor: "#E7F8F2",
    borderColor: "#14A77A",
    borderWidth: 2,
  },
  bayLabel: { color: "#8795A8", fontSize: 9, fontWeight: "800", marginBottom: 7 },
  bayLabelSelected: { color: "#087B5B" },
  bayCoach: { color: "#3D5068", fontSize: 12, fontWeight: "800", marginVertical: 1 },
  bayCoachSelected: { color: "#056C50", fontSize: 14 },
  emptyBay: { color: "#B0BAC8", fontSize: 17 },
  guidanceBanner: {
    backgroundColor: "#EAF8F3",
    borderColor: "#BCE8D8",
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 10,
    padding: 13,
  },
  guidanceEyebrow: { color: "#087A5C", fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  guidanceText: { color: "#075D48", fontSize: 15, fontWeight: "800", lineHeight: 21, marginTop: 4 },
  guidanceFootnote: { color: "#34705F", fontSize: 11, lineHeight: 16, marginTop: 7 },
  notFoundBanner: {
    backgroundColor: "#FFF7E8",
    borderColor: "#F1D9A9",
    borderRadius: 12,
    marginTop: 10,
    padding: 12,
  },
  notFoundText: { color: "#805719", fontSize: 12, fontWeight: "700" },
  disclaimer: { color: "#8996A8", fontSize: 10, lineHeight: 14, marginTop: 11 },
});
