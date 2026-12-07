import { useMutation, useQuery } from 'convex/react';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { api } from '@/convex/_generated/api';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import { ReedText } from '@/components/ui/reed-text';
import { SegmentedControl } from '@/components/ui/segmented-control';
import * as haptics from '@/design/haptics';
import { useReedTheme } from '@/design/provider';
import { CHECK_IN_STEPS, DEPTH_STEPS, LANGUAGE_STEPS, PUSH_STEPS, WARMTH_STEPS } from '@/reed-engine/prompts/agreement';

// How Reed coaches you. Each control has named steps; Reed reads them as written instructions,
// and some also change what the app does (how long replies are, how often Reed checks in).
// Strong language and the hardest push ask for consent first, and the consent is recorded.

type Setting = 'push' | 'language' | 'depth' | 'warmth' | 'checkIns';
type Change = { push?: number; language?: 'clean' | 'casual' | 'swearing'; depth?: number; warmth?: number; checkIns?: number };
export type CoachingHighlight = { setting: Setting; value: string | number } | null;

const CONSENT_TEXT = [
  'Reed can swear and be blunt with you, and at Relentless he will call out excuses hard and push you to follow through.',
  'He still never mocks your body, never pushes you through pain, illness or real exhaustion, and you can change this at any time.',
  'You\'re choosing this for yourself. We keep a record of when you turned it on.',
];

export function CoachingControls({ highlight, onWorking }: { highlight?: CoachingHighlight; onWorking?: (working: boolean) => void }) {
  const { theme } = useReedTheme();
  const agreement = useQuery(api.coaching.getMyAgreement, {});
  const update = useMutation(api.coaching.updateMyAgreement);
  const [pending, setPending] = useState<Change | null>(null);
  const [ownWords, setOwnWords] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A suggestion from Reed that needs consent opens straight on the consent step.
  // Checked whenever the agreement or highlight changes, during render rather than in an effect.
  const [checked, setChecked] = useState<{ agreement: typeof agreement; highlight: typeof highlight } | null>(null);
  if (checked?.agreement !== agreement || checked?.highlight !== highlight) {
    setChecked({ agreement, highlight });
    if (agreement && highlight) {
      if (highlight.setting === 'language' && highlight.value === 'swearing' && !agreement.consent.swearing) setPending({ language: 'swearing' });
      if (highlight.setting === 'push' && highlight.value === 3 && !agreement.consent.relentless) setPending({ push: 3 });
    }
  }

  if (agreement === undefined) return <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}><ActivityIndicator color={String(theme.colors.accent)} /><ReedText tone="secondary">Loading.</ReedText></View>;

  async function save(change: Parameters<typeof update>[0]) {
    setError(null);
    onWorking?.(true);
    try { await update(change); haptics.saved(); }
    catch (failure) { haptics.warning(); setError(failure instanceof Error ? failure.message.replace(/^.*ConvexError:\s*/, '') : 'That didn\'t save.'); }
    finally { onWorking?.(false); }
  }

  function choose(change: Change) {
    const needsConsent = (change.language === 'swearing' && !agreement!.consent.swearing) || (change.push === 3 && !agreement!.consent.relentless);
    if (needsConsent) { setPending(change); return; }
    void save(change);
  }

  const highlighted = (setting: Setting) => highlight?.setting === setting ? { borderColor: theme.colors.accent, borderWidth: 1 } : null;
  const steps = (labels: readonly string[]) => labels.map((label, index) => ({ label, value: String(index) }));

  if (pending) {
    return <View style={{ gap: theme.spacing.md }}>
      <ReedText variant="headline">Before you turn this on</ReedText>
      {CONSENT_TEXT.map(line => <ReedText key={line} tone="secondary">{line}</ReedText>)}
      <ReedButton label="I agree, turn it on" onPress={() => { const change = pending; setPending(null); void save({ ...change, consentVersion: agreement.consent.version }); }} />
      <ReedButton label="Not now" variant="secondary" onPress={() => setPending(null)} />
    </View>;
  }

  const row = (setting: Setting, title: string, detail: string, control: React.ReactNode) => (
    <View key={setting} style={[{ gap: theme.spacing.xs, padding: theme.spacing.sm, borderRadius: theme.radii.md }, highlighted(setting)]}>
      <ReedText variant="bodyStrong">{title}</ReedText>
      <ReedText tone="secondary" variant="caption">{detail}</ReedText>
      {control}
    </View>
  );

  return <View style={{ gap: theme.spacing.md }}>
    <ReedText tone="secondary">Reed starts from these and still adapts to how you respond. If he notices you want something different, he&apos;ll suggest a change; he never changes them himself.</ReedText>
    {row('push', 'Push', 'How hard Reed holds you to what you said you\'d do.',
      <SegmentedControl compact value={String(agreement.push)} onChange={value => choose({ push: Number(value) })} options={steps(PUSH_STEPS)} variant="card" />)}
    {row('language', 'Language', 'Swearing needs your consent.',
      <SegmentedControl compact value={agreement.language} onChange={value => choose({ language: value })} options={(Object.keys(LANGUAGE_STEPS) as Array<keyof typeof LANGUAGE_STEPS>).map(value => ({ label: LANGUAGE_STEPS[value], value }))} variant="card" />)}
    {row('depth', 'Depth', 'From "just tell me" to the full reasoning. Longer answers when you want the why.',
      <SegmentedControl compact value={String(agreement.depth)} onChange={value => choose({ depth: Number(value) })} options={steps(DEPTH_STEPS)} variant="card" />)}
    {row('warmth', 'Warmth', 'Businesslike or warm.',
      <SegmentedControl compact value={String(agreement.warmth)} onChange={value => choose({ warmth: Number(value) })} options={steps(WARMTH_STEPS)} variant="card" />)}
    {row('checkIns', 'Check-ins', 'How often Reed reaches out first.',
      <SegmentedControl compact value={String(agreement.checkIns)} onChange={value => choose({ checkIns: Number(value) })} options={steps(CHECK_IN_STEPS)} variant="card" />)}
    <View style={{ gap: theme.spacing.xs, padding: theme.spacing.sm }}>
      <ReedText variant="bodyStrong">In your own words</ReedText>
      <View style={{ backgroundColor: theme.colors.surfaceRaised, borderRadius: theme.radii.md, padding: theme.spacing.md }}>
        <ReedSheetTextInput
          accessibilityLabel="How you want to be coached, in your own words"
          multiline
          onChangeText={setOwnWords}
          placeholder="Anything else, e.g. &quot;Don't check in on Sundays&quot;"
          placeholderTextColor={String(theme.colors.inkMuted)}
          selectionColor={String(theme.colors.accent)}
          style={{ color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily, fontSize: theme.typography.body.fontSize, minHeight: 64, textAlignVertical: 'top' }}
          value={ownWords ?? agreement.ownWords ?? ''}
        />
      </View>
      {ownWords !== null && ownWords !== (agreement.ownWords ?? '') ? <ReedButton label="Save" onPress={() => { void save({ ownWords }); setOwnWords(null); }} /> : null}
    </View>
    {error ? <ReedText accessibilityLiveRegion="polite" tone="danger" variant="caption">{error}</ReedText> : null}
  </View>;
}
