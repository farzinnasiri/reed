import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ReedText } from '@/components/ui/reed-text';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import type { ReedUi, ReedUiNode } from '@/reed-engine/ui/types';
import { ReplyChip } from '../reply-chip';
import { WidgetCard } from './widget-card';

/**
 * Renders the small interface Reed attached to a message. The tree was written by the model in
 * OpenUI Lang and validated on the server (reed-engine/ui); every node maps to a native component
 * here. Answers (choices, a picked number) are sent as the person's next message; a control only
 * locks once its answer was accepted, so a tap while Reed is still replying can be made again.
 */
type Send = (text: string) => boolean;

export function GeneratedUi({ ui, onSend }: { ui: ReedUi; onSend?: Send }) {
  return (
    <WidgetCard>
      <View style={styles.stack}>
        <Node node={ui.root} onSend={onSend} />
      </View>
    </WidgetCard>
  );
}

function Node({ node, onSend }: { node: ReedUiNode; onSend?: Send }) {
  switch (node.type) {
    case 'Stack':
      return <>{node.children.map((child, index) => <Node key={index} node={child} onSend={onSend} />)}</>;
    case 'Choices':
      return <Choices node={node} onSend={onSend} />;
    case 'Scale':
      return <Scale node={node} onSend={onSend} />;
    case 'Stats':
      return <Stats node={node} />;
    case 'Bars':
      return <Bars node={node} />;
    case 'Steps':
      return <Steps node={node} />;
    case 'Callout':
      return <Callout node={node} />;
  }
}

function Choices({ node, onSend }: { node: Extract<ReedUiNode, { type: 'Choices' }>; onSend?: Send }) {
  const { theme } = useReedTheme();
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <View style={{ gap: theme.spacing.xs }}>
      {node.prompt ? <ReedText tone="secondary" variant="caption">{node.prompt}</ReedText> : null}
      <View style={styles.wrap}>
        {node.options.map(option => (
          <ReplyChip
            disabled={!onSend || (chosen !== null && chosen !== option)}
            key={option}
            label={option}
            onPress={() => {
              if (chosen || !onSend) return;
              if (onSend(option)) setChosen(option);
            }}
          />
        ))}
      </View>
    </View>
  );
}

function Scale({ node, onSend }: { node: Extract<ReedUiNode, { type: 'Scale' }>; onSend?: Send }) {
  const { theme } = useReedTheme();
  const [value, setValue] = useState(node.start ?? node.min + Math.round((node.max - node.min) / node.step / 2) * node.step);
  const [sent, setSent] = useState(false);
  const clamp = (next: number) => Math.min(node.max, Math.max(node.min, Math.round(next / node.step) * node.step));
  const label = `${formatNumber(value)}${node.unit ? ` ${node.unit}` : ''}`;
  const step = (direction: 1 | -1) => setValue(current => clamp(current + direction * node.step));
  return (
    <View style={{ gap: theme.spacing.xs }}>
      <ReedText tone="secondary" variant="caption">{node.label}</ReedText>
      <View style={styles.scaleRow}>
        <StepButton disabled={sent || value <= node.min} icon="remove" label={`Less ${node.label}`} onPress={() => step(-1)} />
        <ReedText style={styles.scaleValue} variant="stat">{label}</ReedText>
        <StepButton disabled={sent || value >= node.max} icon="add" label={`More ${node.label}`} onPress={() => step(1)} />
        <View style={styles.grow} />
        <ReplyChip
          disabled={sent || !onSend}
          label={sent ? 'Sent' : 'Send'}
          onPress={() => {
            if (sent || !onSend) return;
            if (onSend(`${node.label}: ${label}`)) setSent(true);
          }}
        />
      </View>
    </View>
  );
}

function StepButton({ disabled, icon, label, onPress }: { disabled: boolean; icon: 'add' | 'remove'; label: string; onPress: () => void }) {
  const { theme } = useReedTheme();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.stepButton, { backgroundColor: theme.colors.surfaceRaised, opacity: disabled ? 0.4 : 1 }, getTapScaleStyle(pressed)]}
    >
      <Ionicons color={String(theme.colors.ink)} name={icon} size={18} />
    </Pressable>
  );
}

function Stats({ node }: { node: Extract<ReedUiNode, { type: 'Stats' }> }) {
  const { theme } = useReedTheme();
  return (
    <View style={[styles.statsRow, { gap: theme.spacing.sm }]}>
      {node.items.map(item => (
        <View key={item.label} style={styles.stat}>
          <ReedText numberOfLines={1} variant="stat">{item.value}</ReedText>
          <ReedText numberOfLines={2} tone="muted" variant="micro">{item.label}</ReedText>
          {item.note ? <ReedText numberOfLines={2} tone="secondary" variant="micro">{item.note}</ReedText> : null}
        </View>
      ))}
    </View>
  );
}

function Bars({ node }: { node: Extract<ReedUiNode, { type: 'Bars' }> }) {
  const { theme } = useReedTheme();
  const max = Math.max(...node.items.map(item => item.value), 0) || 1;
  return (
    <View style={{ gap: theme.spacing.xs }}>
      {node.title ? <ReedText variant="bodyStrong">{node.title}</ReedText> : null}
      {node.items.map(item => (
        <View accessible accessibilityLabel={`${item.label}: ${formatNumber(item.value)}${node.unit ? ` ${node.unit}` : ''}`} key={item.label} style={styles.barRow}>
          <ReedText numberOfLines={1} style={styles.barLabel} tone="secondary" variant="caption">{item.label}</ReedText>
          <View style={[styles.barTrack, { backgroundColor: theme.colors.surfaceRaised }]}>
            <View style={[styles.barFill, { backgroundColor: theme.colors.accent, width: `${Math.max(2, (item.value / max) * 100)}%` }]} />
          </View>
          <ReedText style={styles.barValue} variant="caption">{formatNumber(item.value)}</ReedText>
        </View>
      ))}
      {node.unit ? <ReedText tone="muted" variant="micro">{node.unit}</ReedText> : null}
    </View>
  );
}

function Steps({ node }: { node: Extract<ReedUiNode, { type: 'Steps' }> }) {
  const { theme } = useReedTheme();
  return (
    <View style={{ gap: theme.spacing.xs }}>
      {node.title ? <ReedText variant="bodyStrong">{node.title}</ReedText> : null}
      {node.items.map((item, index) => (
        <View key={index} style={styles.stepRow}>
          <ReedText style={styles.stepIndex} tone="muted" variant="caption">{index + 1}</ReedText>
          <ReedText style={styles.grow} variant="body">{item}</ReedText>
        </View>
      ))}
    </View>
  );
}

function Callout({ node }: { node: Extract<ReedUiNode, { type: 'Callout' }> }) {
  const { theme } = useReedTheme();
  const caution = node.tone === 'caution';
  return (
    <View style={[styles.callout, { backgroundColor: caution ? theme.colors.dangerFill : theme.colors.accentSoft, borderRadius: theme.radii.md }]}>
      <Ionicons color={String(caution ? theme.colors.dangerInk : theme.colors.accentInk)} name={caution ? 'warning-outline' : 'information-circle-outline'} size={16} />
      <ReedText style={styles.grow} variant="body">{node.text}</ReedText>
    </View>
  );
}

function formatNumber(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

const styles = StyleSheet.create({
  stack: { gap: 16 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  scaleRow: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  scaleValue: { minWidth: 56, textAlign: 'center' },
  stepButton: { alignItems: 'center', borderRadius: 999, height: 36, justifyContent: 'center', width: 36 },
  grow: { flex: 1 },
  statsRow: { flexDirection: 'row' },
  stat: { flex: 1, gap: 2 },
  barRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  barLabel: { width: 64 },
  barTrack: { borderRadius: 999, flex: 1, height: 8, overflow: 'hidden' },
  barFill: { borderRadius: 999, height: 8 },
  barValue: { minWidth: 32, textAlign: 'right' },
  stepRow: { flexDirection: 'row', gap: 10 },
  stepIndex: { minWidth: 14, paddingTop: 2 },
  callout: { alignItems: 'flex-start', flexDirection: 'row', gap: 8, padding: 12 },
});
