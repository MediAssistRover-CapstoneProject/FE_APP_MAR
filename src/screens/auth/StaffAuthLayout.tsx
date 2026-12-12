import React, { useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
  type TextInputInstance, type TextInputProps,
} from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Eye, EyeOff, type LucideIcon } from 'lucide-react-native';
import { Colors } from '../../constants/theme';

interface AuthLayoutProps {
  title: string;
  description: string;
  onBack: () => void;
  children: React.ReactNode;
}

export function StaffAuthLayout({ title, description, onBack, children }: AuthLayoutProps) {
  const { bottom } = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View pointerEvents="none" style={styles.tint}>
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="authBackground" x1="0" y1="0" x2="20%" y2="100%">
              <Stop offset="0" stopColor="#E7F5F4" />
              <Stop offset="1" stopColor={Colors.background} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#authBackground)" />
        </Svg>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(24, bottom + 12) }]}>
        <View style={styles.brand}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Quay lại"
            style={styles.brandMark} onPress={onBack}>
            <ArrowLeft size={20} color={Colors.primary} />
          </TouchableOpacity>
          <Text style={styles.wordmark}>MediAssist Staff</Text>
        </View>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        <Text style={styles.intro}>{description}</Text>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

interface AuthFieldProps extends Pick<TextInputProps,
  'value' | 'onChangeText' | 'placeholder' | 'autoComplete' | 'returnKeyType' | 'onSubmitEditing' | 'submitBehavior' | 'editable'> {
  ref?: React.Ref<TextInputInstance>;
  label: string;
  password?: boolean;
  error?: string;
  icon?: LucideIcon;
  large?: boolean;
}

export function AuthField({ label, password, error, icon: Icon, large, ...inputProps }: AuthFieldProps) {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  const iconColor = error ? Colors.danger : focused ? Colors.primary : Colors.textMuted;
  return (
    <View style={[styles.field, large && styles.largeField]}>
      <Text style={[styles.label, large && styles.largeLabel]}>{label}</Text>
      <View style={[styles.inputBox, large && styles.largeBox, focused && !error && styles.inputFocused, !!error && styles.inputInvalid]}>
        {Icon && <Icon size={large ? 20 : 18} color={iconColor} />}
        <TextInput {...inputProps} accessibilityLabel={label} style={[styles.input, large && styles.largeInput]}
          selectionColor={Colors.primary} underlineColorAndroid="transparent"
          placeholderTextColor={Colors.textMuted} autoCapitalize="none" autoCorrect={false}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} secureTextEntry={password && hidden} />
        {password && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={hidden ? 'Hiện mật khẩu' : 'Ẩn mật khẩu'}
            disabled={inputProps.editable === false} style={styles.eye} onPress={() => setHidden((wasHidden) => !wasHidden)}>
            {hidden ? <Eye size={20} color={Colors.textSecondary} /> : <EyeOff size={20} color={Colors.textSecondary} />}
          </TouchableOpacity>
        )}
      </View>
      {!!error && <Text accessibilityLiveRegion="polite" style={styles.fieldError}>{error}</Text>}
    </View>
  );
}

interface AuthActionProps {
  label: string;
  onPress: () => void;
  icon: LucideIcon;
  secondary?: boolean;
  trailingIcon?: boolean;
  busy?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}

export function AuthAction({ label, icon: Icon, onPress, secondary, trailingIcon, disabled, busy, accessibilityLabel }: AuthActionProps) {
  const inactive = disabled || busy;
  const color = inactive ? Colors.textSecondary : secondary ? Colors.primary : Colors.textInverse;
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={accessibilityLabel || label}
      accessibilityState={{ disabled: !!inactive, busy: !!busy }} disabled={inactive} onPress={onPress}
      style={[styles.action, secondary && styles.actionSecondary, inactive && styles.actionDisabled]}>
      {busy ? <ActivityIndicator color={color} /> : !trailingIcon && <Icon size={17} color={color} />}
      <Text style={[styles.actionText, { color }]}>{label}</Text>
      {!busy && trailingIcon && <Icon size={17} color={color} />}
    </TouchableOpacity>
  );
}

export const authStyles = StyleSheet.create({
  panel: { gap: 12, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface },
  error: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, padding: 10, backgroundColor: Colors.dangerSurface },
  errorText: { flex: 1, fontSize: 13, lineHeight: 18, color: Colors.danger },
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.background },
  tint: { position: 'absolute', top: 0, right: 0, left: 0, height: 320 },
  content: { width: '100%', maxWidth: 500, alignSelf: 'center', paddingHorizontal: 22, paddingTop: 32, gap: 12 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  brandMark: { width: 44, height: 44, borderRadius: 12, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, alignItems: 'center', justifyContent: 'center' },
  wordmark: { fontSize: 15, fontWeight: '700', color: Colors.primary },
  title: { fontSize: 29, lineHeight: 36, letterSpacing: -0.7, fontWeight: '700', color: Colors.textPrimary },
  intro: { fontSize: 14, lineHeight: 21, marginTop: -6, marginBottom: 6, color: Colors.textSecondary },
  field: { gap: 5 },
  largeField: { gap: 8 },
  label: { color: Colors.textPrimary, fontWeight: '600', fontSize: 13 },
  largeLabel: { fontSize: 14, lineHeight: 20 },
  inputBox: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: Colors.inputBorder, backgroundColor: Colors.surface, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  largeBox: { borderRadius: 14, paddingHorizontal: 14, gap: 10, backgroundColor: Colors.surfaceSubtle },
  inputFocused: { borderColor: Colors.primary, backgroundColor: Colors.surface, boxShadow: '0 0 0 3px #DFF2F2' },
  inputInvalid: { borderColor: Colors.danger, backgroundColor: Colors.surface },
  input: {
    flex: 1, minWidth: 0, height: 44, fontSize: 16, color: Colors.textPrimary,
    // Chromium paints its "auto" outline even at zero width. The wrapper shows focus.
    outlineStyle: 'solid', outlineWidth: 0,
  },
  largeInput: { minHeight: 52, height: 'auto', paddingVertical: 12 },
  eye: { width: 44, height: 44, marginRight: -8, alignItems: 'center', justifyContent: 'center' },
  fieldError: { color: Colors.danger, fontSize: 12, lineHeight: 17 },
  action: { minHeight: 46, borderRadius: 10, padding: 10, backgroundColor: Colors.actionSurface, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  actionSecondary: { backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  actionDisabled: { backgroundColor: Colors.surfaceMuted, borderWidth: 1, borderColor: Colors.border },
  actionText: { fontSize: 14, fontWeight: '700' },
});
