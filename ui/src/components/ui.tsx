import { ReactNode, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  PressableProps,
  ScrollView,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { heading } from '../utils/heading';
import { Ionicon } from './Ionicon';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';
import { text } from '../theme/text';

// --- Skeleton ----------------------------------------------------------------

/** Pulsing placeholder box for loading states (Facebook-style content skeleton). */
export function Skeleton({ radius = 6, style }: { radius?: number; style?: ViewStyle }) {
  const colors = useColors();
  const opacity = useSharedValue(0.5);
  useEffect(() => {
    opacity.value = withRepeat(withTiming(1, { duration: 700, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [opacity]);
  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  // Plain styles: Tailwind classes do not reach an Animated.View.
  return <Animated.View style={[{ backgroundColor: colors.surfaceAlt, borderRadius: radius }, style, animatedStyle]} />;
}

// --- Button ----------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends PressableProps {
  title: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: string;
  loading?: boolean;
}

// Fully-rounded pills, bold label, a subtle scale on press.
const variantClasses: Record<ButtonVariant, { bg: string; text: string }> = {
  primary: { bg: 'bg-primary web:hover:brightness-110 active:scale-95', text: 'text-primary-foreground' },
  secondary: { bg: 'border border-border bg-transparent web:hover:bg-surface-alt active:scale-95', text: 'text-foreground' },
  ghost: { bg: 'bg-transparent web:hover:brightness-hover active:opacity-60', text: 'text-muted' },
  danger: { bg: 'bg-danger web:hover:brightness-110 active:scale-95', text: 'text-white' },
};

const sizeClasses: Record<ButtonSize, { pad: string; text: string; icon: number }> = {
  sm: { pad: 'px-4 py-2', text: 'text-sm', icon: 16 },
  md: { pad: 'px-5 py-3', text: 'text-base', icon: 18 },
  lg: { pad: 'px-7 py-4', text: 'text-base', icon: 20 },
};

export function Button({
  title,
  variant = 'primary',
  size = 'md',
  icon,
  loading,
  disabled,
  ...rest
}: ButtonProps) {
  const colors = useColors();
  const v = variantClasses[variant];
  const s = sizeClasses[size];
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      className={`flex-row items-center justify-center gap-2 rounded-full ${s.pad} ${v.bg} ${
        disabled || loading ? 'opacity-50' : ''
      }`}
      {...rest}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? colors.primaryForeground : variant === 'danger' ? '#fff' : colors.foreground} size="small" />
      ) : (
        <>
          {icon ? <IconColor name={icon} variant={variant} size={s.icon} /> : null}
          <Text className={`font-bold tracking-tight ${s.text} ${v.text}`}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

function IconColor({ name, variant, size }: { name: string; variant: ButtonVariant; size: number }) {
  const colors = useColors();
  const color =
    variant === 'primary'
      ? colors.primaryForeground
      : variant === 'danger'
        ? '#fff'
        : variant === 'ghost'
          ? colors.muted
          : colors.foreground;
  return <Ionicon name={name} size={size} color={color} />;
}

// --- Icon button -----------------------------------------------------------

export function IconButton({
  name,
  size = 24,
  color,
  onPress,
  hitSlop = 12,
  accessibilityLabel,
  disabled,
}: {
  name: string;
  size?: number;
  color?: string;
  onPress?: (event?: unknown) => void;
  hitSlop?: number;
  accessibilityLabel?: string;
  disabled?: boolean;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={hitSlop}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      accessibilityLabel={accessibilityLabel}
      style={{ minWidth: 24, minHeight: 24, alignItems: 'center', justifyContent: 'center' }}
      className={disabled ? 'opacity-40' : 'web:hover:scale-110 web:hover:brightness-hover active:opacity-60'}
    >
      <Ionicon name={name} size={size} color={color ?? colors.foreground} />
    </Pressable>
  );
}

// --- Text field ------------------------------------------------------------

interface FieldProps extends TextInputProps {
  label?: string;
  icon?: string;
  /** Inline validation error; also flags the input as invalid for a11y. */
  error?: string;
  /** Optional helper text shown under the field when there's no error. */
  help?: string;
  /** Trailing accessory (e.g. a show/hide-password button). */
  trailing?: ReactNode;
}

export function Field({ label, icon, error, help, trailing, onFocus, onBlur, ...rest }: FieldProps) {
  const colors = useColors();
  const [focused, setFocused] = useState(false);
  const borderClass = error ? 'border-danger' : focused ? 'border-primary' : 'border-border';
  return (
    <View className="gap-1.5">
      {label ? <Text className="text-sm font-medium text-muted">{label}</Text> : null}
      <View className={`flex-row items-center gap-2 rounded-xl border bg-surface px-3 ${borderClass}`}>
        {icon ? <Ionicon name={icon} size={18} color={colors.muted} /> : null}
        <TextInput
          placeholderTextColor={colors.muted}
          className="flex-1 py-3 text-base text-foreground"
          aria-invalid={!!error}
          accessibilityLabel={label ?? rest.placeholder}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          {...rest}
        />
        {trailing}
      </View>
      {error ? (
        <Text className="text-xs text-danger" accessibilityLiveRegion="polite" role="alert">
          {error}
        </Text>
      ) : help ? (
        <Text className="text-xs text-muted">{help}</Text>
      ) : null}
    </View>
  );
}

// --- Containers & states ---------------------------------------------------

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  // Borderless, elevation-based separation.
  return <View className={`rounded-xl bg-surface p-4 ${className}`}>{children}</View>;
}

/** Pill filter/selection chip. */
export function Chip({
  label,
  active,
  onPress,
  icon,
  size = 'md',
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  icon?: string;
  size?: 'sm' | 'md';
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      aria-pressed={active}
      className={`flex-row items-center gap-1.5 self-start rounded-full ${size === 'sm' ? 'px-3 py-1.5' : 'px-4 py-2'} web:hover:brightness-hover active:opacity-80 ${
        active ? 'bg-primary' : 'bg-surface-alt'
      }`}
    >
      {icon ? (
        <Ionicon name={icon} size={15} color={active ? colors.primaryForeground : colors.foreground} />
      ) : null}
      <Text
        className={`font-semibold ${size === 'sm' ? 'text-[13px]' : 'text-sm'} ${active ? 'text-primary-foreground' : 'text-foreground'}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Loading({ label }: { label?: string }) {
  const colors = useColors();
  return (
    <View className="flex-1 items-center justify-center gap-3 p-8">
      <ActivityIndicator color={colors.primary} size="large" />
      {label ? <Text className="text-sm text-muted">{label}</Text> : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const t = useT();
  const colors = useColors();
  return (
    <View className="flex-1 items-center justify-center gap-3 p-8">
      <Ionicon name="cloud-offline-outline" size={42} color={colors.danger} />
      <Text className="text-center text-base text-foreground">{message}</Text>
      {onRetry ? <Button title={t('components.ui.retry')} variant="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

export function EmptyState({ icon = 'file-tray-outline', title, subtitle }: { icon?: string; title: string; subtitle?: string }) {
  const colors = useColors();
  return (
    <View className="flex-1 items-center justify-center gap-2 p-8">
      <Ionicon name={icon} size={42} color={colors.muted} />
      <Text className={`text-center ${text.card}`}>{title}</Text>
      {subtitle ? <Text className="text-center text-sm text-muted">{subtitle}</Text> : null}
    </View>
  );
}

export function Badge({ label, tone = 'default' }: { label: string; tone?: 'default' | 'success' | 'danger' | 'primary' }) {
  const bg =
    tone === 'success'
      ? 'bg-success/15'
      : tone === 'danger'
        ? 'bg-danger/15'
        : tone === 'primary'
          ? 'bg-primary/15'
          : 'bg-surface-alt';
  const text =
    tone === 'success'
      ? 'text-success'
      : tone === 'danger'
        ? 'text-danger'
        : tone === 'primary'
          ? 'text-primary'
          : 'text-muted';
  return (
    <View className={`self-start rounded-full px-2 py-0.5 ${bg}`}>
      <Text className={`text-xs font-medium ${text}`}>{label}</Text>
    </View>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View className="flex-row items-center justify-between px-4 pb-2 pt-6">
      <Text {...heading(2)} className={text.section}>{title}</Text>
      {action}
    </View>
  );
}

// --- Select ----------------------------------------------------------------

/** Dependency-free dropdown: a trigger that opens a modal list of options. */
export function Select<T extends string>({
  value,
  options,
  onChange,
  trigger,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  /** Draws the control that opens the list, in place of the default field. */
  trigger?: (label: string, open: () => void) => ReactNode;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <>
      {trigger ? (
        trigger(current?.label ?? value, () => setOpen(true))
      ) : (
        <Pressable
          onPress={() => setOpen(true)}
          className="flex-row items-center justify-between rounded-xl border border-border bg-surface-alt px-3 py-2.5 web:hover:brightness-hover active:opacity-70"
        >
          <Text className="text-base text-foreground">{current?.label ?? value}</Text>
          <Ionicon name="chevron-down" size={18} color={colors.muted} />
        </Pressable>
      )}
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable className="flex-1 justify-center bg-black/40 px-8" onPress={() => setOpen(false)}>
          {/* Own onPress (stopping propagation) keeps the backdrop's dismiss from
              swallowing taps/scrolls inside — same pattern as the bottom sheets. */}
          <Pressable className="max-h-[70%] overflow-hidden rounded-xl border border-border bg-surface" onPress={(e) => e.stopPropagation()}>
            <ScrollView bounces={false}>
              {options.map((o, i) => {
                const active = o.value === value;
                return (
                  <Pressable
                    key={o.value}
                    onPress={() => {
                      onChange(o.value);
                      setOpen(false);
                    }}
                    className={`flex-row items-center justify-between px-4 py-3 ${i > 0 ? 'border-t border-border' : ''} ${active ? 'bg-primary/10' : 'web:hover:bg-surface-alt active:bg-surface-alt'}`}
                  >
                    <Text className={`text-base ${active ? 'font-semibold text-primary' : 'text-foreground'}`}>{o.label}</Text>
                    {active ? <Ionicon name="checkmark" size={18} color={colors.primary} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}
