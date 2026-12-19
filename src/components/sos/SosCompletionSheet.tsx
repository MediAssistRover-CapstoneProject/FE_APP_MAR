import React from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CheckCircle2 } from 'lucide-react-native';
import { SwipeableOverlaySheet } from '../common/SwipeableOverlaySheet';
import { Colors } from '../../constants/theme';

export interface SosCompletionSheetProps {
  visible: boolean;
  title: string;
  subtitle: string;
  placeholder: string;
  submitLabel: string;
  quickNotes: string[];
  note: string;
  error: string | null;
  isSubmitting: boolean;
  onChangeNote: (text: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export const SosCompletionSheet: React.FC<SosCompletionSheetProps> = ({
  visible,
  title,
  subtitle,
  placeholder,
  submitLabel,
  quickNotes,
  note,
  error,
  isSubmitting,
  onChangeNote,
  onClose,
  onSubmit,
}) => {
  const canSubmit = Boolean(note.trim()) && !isSubmitting;

  return (
    <SwipeableOverlaySheet
      visible={visible}
      onClose={() => {
        if (!isSubmitting) onClose();
      }}
      dismissEnabled={!isSubmitting}
      variant="bottom"
      backdropColor="rgba(15, 23, 42, 0.55)"
      showHandle
      handleColor="#CBD5E1"
      keyboardAvoiding
      sheetStyle={styles.sheet}
    >
      {({ requestDismiss, onScroll }) => (
        <>
          <ScrollView
            onScroll={onScroll}
            scrollEventThrottle={16}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.fields}
          >
            <Text style={styles.title} accessibilityRole="header">{title}</Text>
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}

            {quickNotes.length > 0 ? (
              <View style={styles.quickNotesWrap}>
                <Text style={styles.quickNotesLabel}>Ghi chú gợi ý</Text>
                <View style={styles.quickNotesList}>
                  {quickNotes.map((preset) => {
                    const selected = note.trim() === preset;
                    return (
                      <TouchableOpacity
                        key={preset}
                        style={[
                          styles.quickNoteChip,
                          selected && styles.quickNoteChipSelected,
                        ]}
                        onPress={() => onChangeNote(preset)}
                        disabled={isSubmitting}
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        accessibilityState={{ selected, disabled: isSubmitting }}
                      >
                        <Text
                          style={[
                            styles.quickNoteChipText,
                            selected && styles.quickNoteChipTextSelected,
                          ]}
                        >
                          {preset}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <TextInput
              style={styles.input}
              accessibilityLabel="Ghi chú xử lý"
              placeholder={placeholder}
              placeholderTextColor="#94A3B8"
              maxLength={4000}
              value={note}
              onChangeText={onChangeNote}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              editable={!isSubmitting}
            />

            <Text style={styles.counter}>{note.length}/4000</Text>
            {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
          </ScrollView>

          <View style={styles.btnRow}>
            <TouchableOpacity
              style={[styles.cancelBtn, isSubmitting && styles.disabledBtn]}
              onPress={requestDismiss}
              disabled={isSubmitting}
              activeOpacity={0.8}
              accessibilityRole="button"
            >
              <Text style={styles.cancelBtnText}>Hủy</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.submitBtn, !canSubmit && styles.disabledBtn]}
              onPress={onSubmit}
              disabled={!canSubmit}
              accessibilityLabel={submitLabel}
              accessibilityState={{ disabled: !canSubmit, busy: isSubmitting }}
              activeOpacity={0.85}
              accessibilityRole="button"
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <CheckCircle2 size={16} color="#FFFFFF" />
                  <Text style={styles.submitBtnText}>{submitLabel}</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </>
      )}
    </SwipeableOverlaySheet>
  );
};

const styles = StyleSheet.create({
  sheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '95%',
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 20,
    gap: 12,
  },
  fields: {
    gap: 10,
    paddingBottom: 4,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.textSecondary,
  },
  quickNotesWrap: {
    gap: 6,
  },
  quickNotesLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  quickNotesList: {
    gap: 6,
  },
  quickNoteChip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  quickNoteChipSelected: {
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
  },
  quickNoteChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  quickNoteChipTextSelected: {
    color: '#047857',
  },
  input: {
    minHeight: 88,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: Colors.textPrimary,
    backgroundColor: '#FFFFFF',
  },
  counter: { textAlign: 'right', fontSize: 12, color: Colors.textSecondary },
  errorText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#DC2626',
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 4,
  },
  cancelBtn: {
    flex: 0.9,
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  submitBtn: {
    flex: 1.5,
    minHeight: 46,
    borderRadius: 10,
    backgroundColor: '#059669',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
  },
  submitBtnText: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  disabledBtn: {
    opacity: 0.55,
  },
});
