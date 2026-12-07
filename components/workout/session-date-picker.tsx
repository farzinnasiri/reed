import DateTimePicker from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { ReedButton } from '@/components/ui/reed-button';
import { useReedTheme } from '@/design/provider';

export function SessionDatePicker({ value, maximum, onChange }: { value: number; maximum: number; onChange: (timestamp: number) => void }) {
  const { theme } = useReedTheme();
  const [mode, setMode] = useState<'date' | 'time' | null>(null);
  return (
    <View style={{ gap: theme.spacing.xs }}>
      <ReedButton label={new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(value)} variant="soft" onPress={() => setMode('date')} accessibilityLabel="Change workout date" />
      <ReedButton label={new Intl.DateTimeFormat('en', { timeStyle: 'short' }).format(value)} variant="soft" onPress={() => setMode('time')} accessibilityLabel="Change workout start time" />
      {mode ? <DateTimePicker
        value={new Date(value)}
        mode={mode}
        display={Platform.OS === 'ios' ? 'spinner' : 'default'}
        maximumDate={new Date(maximum)}
        themeVariant="dark"
        textColor={String(theme.colors.ink)}
        accentColor={String(theme.colors.accent)}
        onChange={(event, date) => {
          if (Platform.OS === 'android' || event.type === 'dismissed') setMode(null);
          if (date && event.type !== 'dismissed') onChange(date.getTime());
        }}
      /> : null}
    </View>
  );
}
