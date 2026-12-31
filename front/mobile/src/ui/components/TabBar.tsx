/** Les trois onglets. La pastille compte les rues à filmer. */
import { Pressable, StyleSheet, View } from "react-native";

import type { Tab } from "../../logic/navigation.ts";
import { useUi } from "../context.ts";
import { palettes, radius, size, space } from "../theme.ts";
import { useFocusRing } from "./focus.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Txt } from "./Txt.tsx";

const TABS: [Tab, IconName][] = [
  ["map", "map"],
  ["missions", "route"],
  ["account", "user"],
];

export interface TabBarProps {
  tab: Tab;
  badge: number;
  onSelect: (tab: Tab) => void;
}

export function TabBar({ tab, badge, onSelect }: TabBarProps) {
  const { colors, insets } = useUi();
  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.bar,
        { backgroundColor: colors.surfaceFloat, borderColor: colors.border, paddingBottom: insets.bottom },
      ]}
    >
      {TABS.map(([name, icon]) => (
        <Item
          key={name}
          name={name}
          icon={icon}
          isSelected={name === tab}
          count={name === "missions" ? badge : 0}
          onPress={() => onSelect(name)}
        />
      ))}
    </View>
  );
}

interface ItemProps {
  name: Tab;
  icon: IconName;
  isSelected: boolean;
  count: number;
  onPress: () => void;
}

function Item({ name, icon, isSelected, count, onPress }: ItemProps) {
  const { t, colors } = useUi();
  const { ring, ...focus } = useFocusRing();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={count ? `${t.tabs[name]}, ${t.toFilm(count)}` : t.tabs[name]}
      onPress={onPress}
      {...focus}
      style={[styles.tab, ring]}
    >
      <View style={[styles.pill, isSelected && { backgroundColor: colors.surface }]}>
        <Icon name={icon} color={isSelected ? colors.text : colors.textDim} />
        {count > 0 && (
          <View style={[styles.badge, { backgroundColor: colors.accent }]}>
            <Txt variant="tab" style={{ color: palettes.light.accentText }}>
              {count}
            </Txt>
          </View>
        )}
      </View>
      <Txt variant="tab" tone={isSelected ? "text" : "textDim"} isStrong={isSelected}>
        {t.tabs[name]}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", borderTopWidth: 1 },
  tab: { flex: 1, minHeight: size.touch, alignItems: "center", paddingVertical: space[2], gap: space[1] },
  pill: { width: 60, height: 32, borderRadius: radius.card, alignItems: "center", justifyContent: "center" },
  badge: {
    position: "absolute",
    top: 0,
    right: space[2],
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: space[1],
    alignItems: "center",
    justifyContent: "center",
  },
});
