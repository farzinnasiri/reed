import { View } from 'react-native';
import { useReedTheme } from '@/design/provider';

function localValue(value: number) {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function SessionDatePicker({ value, maximum, onChange }: { value: number; maximum: number; onChange: (timestamp: number) => void }) {
  const { theme } = useReedTheme();
  return <View><input aria-label="Workout date and start time" type="datetime-local" value={localValue(value)} max={localValue(maximum)} onChange={event => {
    const next = new Date(event.target.value).getTime();
    if (Number.isFinite(next)) onChange(next);
  }} style={{ color: String(theme.colors.ink), backgroundColor: String(theme.colors.surfaceRaised), colorScheme: 'dark', fontFamily: theme.typography.body.fontFamily, fontSize: theme.typography.body.fontSize, padding: theme.spacing.sm, border: 0, borderRadius: theme.radii.md, width: '100%', minWidth: 0, boxSizing: 'border-box' }} /></View>;
}
