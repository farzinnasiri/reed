import type { ComponentType, ReactElement, ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';
import MaskedViewBase from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';

// masked-view 0.3.2 types its class with NativeMethods, which React Native 0.88 removed.
const MaskedView = MaskedViewBase as unknown as ComponentType<ViewProps & { maskElement: ReactElement; androidRenderingMode?: 'software' | 'hardware' }>;

export function ThreadMask({ children, top, fade }: { children: ReactNode; top: number; fade: number }) {
  return <MaskedView style={{ flex: 1 }} androidRenderingMode="hardware" maskElement={<View style={{ flex: 1 }}><View style={{ height: top }} /><LinearGradient colors={['transparent', 'black']} style={{ height: fade }} /><View style={{ flex: 1, backgroundColor: 'black' }} /></View>}>{children}</MaskedView>;
}
