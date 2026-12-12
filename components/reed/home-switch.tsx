import { requireOptionalNativeModule } from 'expo';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { appViewRoutes } from '@/components/home/app-routes';
import { useFiveMinuteNow } from '@/components/home/use-five-minute-now';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useReedTheme } from '@/design/provider';
import { reedHomeUtilityMetrics as metrics } from '@/design/system';
import { getTapScaleStyle } from '@/design/motion';

const options = [{ label: 'Today', value: 'today' }, { label: 'Chat', value: 'chat' }] as const;
type Mode = typeof options[number]['value'];
type Props = { value: Mode; onChange: (mode: Mode) => void };

// Older installed clients can receive this JS without the SwiftUI host.
const swiftUI = Platform.OS === 'ios' && requireOptionalNativeModule('ExpoUI')
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- keep native views out of older runtimes.
  ? require('@expo/ui/swift-ui') as typeof import('@expo/ui/swift-ui') : null;

function Switch({ value, onChange }: Props) {
  const { theme } = useReedTheme();
  if (swiftUI) {
    const { Host, Picker, Text } = swiftUI;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- same native boundary as the picker.
    const { pickerStyle, tag } = require('@expo/ui/swift-ui/modifiers') as typeof import('@expo/ui/swift-ui/modifiers');
    return (
      <Host colorScheme="dark" alignment="center" style={styles.control}>
        <Picker selection={value} onSelectionChange={onChange} modifiers={[pickerStyle('segmented')]}>
          {options.map(item => <Text key={item.value} modifiers={[tag(item.value)]}>{item.label}</Text>)}
        </Picker>
      </Host>
    );
  }
  return <SegmentedControl options={options} value={value} onChange={onChange} motion="quick" variant="pill"
    style={[styles.control, { backgroundColor: theme.colors.surface, padding: 0, borderWidth: 0 }]} />;
}

export function HomeSwitch({ top, ...props }: Props & { top: number }) {
  const { theme } = useReedTheme();
  const now = useFiveMinuteNow();
  const count = useQuery(api.journeys.getMap, { now })?.openProposals ?? 0;
  return (
    <View style={[styles.row, { top }]}>
      <Switch {...props} />
      <Pressable
        accessibilityLabel={count ? `Map, ${count} focus shift to review` : 'Map'}
        accessibilityRole="button"
        onPress={() => router.push(appViewRoutes.map)}
        style={({ pressed }) => [styles.map, { right: theme.spacing.chromeGutter }, getTapScaleStyle(pressed)]}
      >
        <Ionicons name="compass-outline" size={22} color={String(theme.colors.inkSecondary)} />
        {count > 0 ? <View style={[styles.dot, { backgroundColor: theme.colors.accent }]} /> : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignSelf: 'center', position: 'absolute', width: '100%', maxWidth: 720, alignItems: 'center', pointerEvents: 'box-none', zIndex: 14 },
  control: { height: metrics.target, width: 204, maxWidth: '60%' },
  map: { position: 'absolute', width: metrics.target, height: metrics.target, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', width: 6, height: 6, borderRadius: 3, top: 8, right: 7 },
});
