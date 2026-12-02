import type { ReactNode } from 'react';
import { Pressable, Text, View, type TextProps } from 'react-native';
import { useTheme } from './display';

type Size = 'body' | 'large' | 'title' | 'display' | 'time';

export function Words({ size = 'body', bold, style, ...props }: TextProps & { size?: Size; bold?: boolean }) {
  const { colors, text, fonts } = useTheme();
  return (
    <Text
      {...props}
      style={[{ color: colors.text, fontSize: text[size], fontFamily: bold ? fonts.bold : fonts.regular }, style]}
    />
  );
}

export const Heading = ({ children, size = 'title' }: { children: ReactNode; size?: Size }) => (
  <Words accessibilityRole="header" size={size} bold>{children}</Words>
);

export function Button({ label, spokenLabel, onPress, primary, disabled }: {
  label: string; spokenLabel?: string; onPress: () => void; primary?: boolean; disabled?: boolean;
}) {
  const { colors, radius, space, touch } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spokenLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: primary ? touch.main : touch.action,
        justifyContent: 'center',
        alignItems: 'center',
        padding: space[3],
        borderRadius: radius,
        borderWidth: 1,
        borderStyle: disabled ? 'dashed' : 'solid',
        borderColor: primary ? colors.accent : colors.border,
        backgroundColor: primary ? colors.accent : 'transparent',
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Words bold style={{ textAlign: 'center', ...(primary && { color: colors.onAccent }) }}>{label}</Words>
    </Pressable>
  );
}

// One-of-many setting. The selected one has a thick outline, underline and "selected" for TalkBack.
export function Choices<T extends string | number | boolean>({ title, options, value, onChange }: {
  title: string; options: [T, string][]; value: T; onChange: (next: T) => void;
}) {
  const { colors, radius, space, touch } = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={title}
      style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: space[4], gap: space[3] }}
    >
      <Heading size="large">{title}</Heading>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
        {options.map(([option, label]) => {
          const selected = option === value;
          return (
            <Pressable
              key={String(option)}
              accessibilityRole="radio"
              accessibilityLabel={`${title}: ${label}`}
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(option)}
              style={{
                minHeight: touch.min,
                minWidth: touch.min,
                justifyContent: 'center',
                paddingHorizontal: space[4],
                paddingVertical: space[2],
                borderRadius: radius,
                borderWidth: selected ? 3 : 1,
                borderColor: selected ? colors.accent : colors.border,
                backgroundColor: selected ? colors.tint : 'transparent',
              }}
            >
              <Words bold={selected} style={selected && { textDecorationLine: 'underline' }}>{label}</Words>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
