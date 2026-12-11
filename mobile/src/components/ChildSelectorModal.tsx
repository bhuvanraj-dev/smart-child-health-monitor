import React from "react";
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { CheckIcon, CloseIcon } from "./AppIcons";
import { StatusBadge } from "./StatusBadge";
import { cardShadowStyle, useTheme } from "../theme/ThemeProvider";
import { ChildSummary } from "../types/health";

interface Props {
  visible: boolean;
  childrenList: ChildSummary[];
  selectedChildId: string | null;
  onSelect: (childId: string) => void;
  onClose: () => void;
}

export const ChildSelectorModal: React.FC<Props> = ({
  visible,
  childrenList,
  selectedChildId,
  onSelect,
  onClose,
}) => {
  const { palette } = useTheme();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[
            styles.sheet,
            cardShadowStyle(palette),
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
          onPress={() => {}}
        >
          <View style={[styles.header, { borderBottomColor: palette.border }]}>
            <View>
              <Text style={[styles.eyebrow, { color: palette.primary }]}>COHORT SWITCHER</Text>
              <Text style={[styles.title, { color: palette.heading }]}>
                Select Child ({childrenList.length})
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}
              accessibilityLabel="Close child selector"
            >
              <CloseIcon color={palette.text} size={18} />
            </TouchableOpacity>
          </View>

          <FlatList
            data={childrenList}
            keyExtractor={(item) => item.child_id}
            style={{ maxHeight: 420 }}
            contentContainerStyle={{ padding: 12, gap: 8 }}
            ListEmptyComponent={
              <Text style={{ color: palette.muted, padding: 16, textAlign: "center" }}>
                No linked children found yet.
              </Text>
            }
            renderItem={({ item }) => {
              const selected = item.child_id === selectedChildId;
              const lv = item.last_valid_reading;
              return (
                <TouchableOpacity
                  onPress={() => {
                    onSelect(item.child_id);
                    onClose();
                  }}
                  style={[
                    styles.itemRow,
                    {
                      borderColor: selected ? palette.primary : palette.border,
                      backgroundColor: selected ? palette.sky : palette.surfaceSubtle,
                    },
                  ]}
                >
                  <View style={[styles.avatar, { backgroundColor: item.avatar_color || palette.primary }]}>
                    <Text style={styles.avatarText}>
                      {item.display_name.slice(0, 2).toUpperCase()}
                    </Text>
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.itemName, { color: palette.heading }]}>
                      {item.display_name}
                    </Text>
                    <Text style={{ color: palette.muted, fontSize: 12 }}>
                      {item.child_id} · {lv ? `${lv.temperature_c.toFixed(1)} °C` : "No reading"} ({item.trend})
                    </Text>
                  </View>
                  <StatusBadge status={item.health_status} />
                  {selected && <CheckIcon color={palette.primary} size={18} />}
                </TouchableOpacity>
              );
            }}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(8, 22, 33, 0.56)",
    justifyContent: "center",
    padding: 18,
  },
  sheet: {
    borderWidth: 1,
    borderRadius: 16,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  eyebrow: { fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  title: { fontSize: 18, fontWeight: "800", marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderWidth: 1,
    borderRadius: 12,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  itemName: { fontSize: 15, fontWeight: "700" },
});
