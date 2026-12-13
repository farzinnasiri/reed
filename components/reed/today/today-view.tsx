import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedScrollHandler, type SharedValue } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { ReedText } from '@/components/ui/reed-text';
import { reedHomeMascotMetrics, reedHomeUtilityMetrics } from '@/design/system';
import { getTapScaleStyle } from '@/design/motion';
import { useFiveMinuteNow } from '@/components/home/use-five-minute-now';
import { useReedTheme } from '@/design/provider';
import { usePulse } from '@/components/home/pulse/use-pulse';
import { mascotSizes, type MascotExpression } from '../mascot';
import { ReplyChip } from '../reply-chip';
import type { ReedMessage } from '../reed.types';
import { ReedWidgetView } from '../widgets/registry';
import { styles as columnStyles } from '../reed.styles';
import { splitCoachNote } from './today-content';
import { MarkdownText, previewBlocks } from '../markdown-text';
import { daypartTitle, type GreetingContext } from './greeting';
import { useGreeting } from './use-greeting';
import { TodayCardView } from './today-cards';
import { useTodayCards } from './use-today-cards';
import { selectHomeSuggestions } from './home-suggestions';

const MAX_CHIPS = 2;

type TodayViewProps = {
  layout: {
    /** Space the dock (and the keyboard) take at the bottom. */
    bottomInset: number;
    /** Written as the view scrolls, so the mascot overlay can follow its hero slot. */
    scrollY: SharedValue<number>;
    topInset: number;
    onHeroLayout: (centerY: number, size: number) => void;
  };
  displayName: string;
  /** The unseen coach note today opened with; null for the daily greeting. */
  note: ReedMessage | null;
  followUp?: ReedMessage | null;
  quietRecording?: boolean;
  onOpenSession: (sessionId: string) => void;
  onAsk: (label: string) => void;
  canSuggest?: boolean;
  onHistory?: () => void;
  activity: { activeSession: boolean; hasTrainingHistory: boolean; timeZone?: string };
  /** Called once with the face the greeting calls for, so Reed can wear it. Keep it stable. */
  onGreetingFace?: (expression: MascotExpression) => void;
};

// The opening is a preview of Reed's latest unanswered note or a local greeting.
// The slot reserves space for the same mascot that follows the conversation.
export function TodayView({
  layout,
  displayName,
  note,
  followUp,
  quietRecording,
  onOpenSession,
  onAsk,
  canSuggest = false,
  activity,
  onGreetingFace,
  onHistory,
}: TodayViewProps) {
  const { bottomInset, onHeroLayout, scrollY } = layout;
  const topInset = layout.topInset + (onHistory ? reedHomeUtilityMetrics.target : 0);
  const { theme } = useReedTheme();
  const now = useFiveMinuteNow();
  const [seed] = useState(() => Math.floor(Math.random() * 4294967296));
  const [expandedWidget, setExpandedWidget] = useState<string | null>(null);
  const viewport = useWindowDimensions();
  const pulse = usePulse();
  const clock = useMemo(() => {
    const options = { timeZone: activity.timeZone };
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { ...options, weekday: 'short' }).format(now));
    const hour = Number(new Intl.DateTimeFormat('en-GB', { ...options, hour: 'numeric', hourCycle: 'h23' }).format(now));
    return { weekday, hour };
  }, [activity.timeZone, now]);
  const hour = clock.hour;
  const onScroll = useAnimatedScrollHandler(event => {
    scrollY.value = event.contentOffset.y;
  });
  // Centering changes the offset without resizing the child. RN Web only observes
  // resizes, so derive that offset from the heights of both sides of the flex layout.
  const [heroLayout, setHeroLayout] = useState({ area: 0, content: 0, size: 0 });
  const measure = useCallback((part: keyof typeof heroLayout, height: number) => {
    setHeroLayout(current => current[part] === height ? current : { ...current, [part]: height });
  }, []);
  useLayoutEffect(() => {
    const { area, content, size } = heroLayout;
    if (!area || !content || !size) return;
    onHeroLayout(topInset + (area - content) / 2 + size / 2, size);
  }, [heroLayout, onHeroLayout, topInset]);

  const { cards, dismiss } = useTodayCards();
  const sessionId = note?.widget?.kind === 'session_summary'
    ? note.widget.sessionId : (note ?? followUp)?.relatedSession?.sessionId;
  // Resolve the live title so renaming or deleting a session also updates the opening.
  const timeline = useQuery(api.liveSessions.getEndedTimeline, sessionId ? { sessionId: sessionId as Id<'liveSessions'> } : 'skip');
  const sessionTitle = timeline?.presentation.title;
  const noteWidget = note?.widget?.kind === 'session_summary' ? null : note?.widget;
  const checkingIn = Boolean(followUp && timeline !== null);
  // An actual note gets the whole stage. The weight log remains available in Progress.
  const visibleCards = note || checkingIn ? [] : cards.slice(0, 1);
  const populatedSize = viewport.height < reedHomeMascotMetrics.compactHeight ? mascotSizes.heroSmall : mascotSizes.hero;
  const room = Math.max(0, Math.min(1, (viewport.width - reedHomeMascotMetrics.minWidth) / (reedHomeMascotMetrics.fullWidth - reedHomeMascotMetrics.minWidth)));
  const quietScale = viewport.height < reedHomeMascotMetrics.compactHeight ? 1 : 1 + (reedHomeMascotMetrics.quietScale - 1) * room;
  const heroSize = !note && !checkingIn && expandedWidget === null && !visibleCards.length
    ? Math.round(mascotSizes.hero * quietScale) : populatedSize;
  const firstName = displayName.trim().split(/\s+/)[0];
  const name = firstName && firstName !== 'there' ? firstName : null;
  const greetingContext = useMemo<GreetingContext>(
    () => ({ activeSession: activity.activeSession, firstName: name, hour, week: pulse?.week ?? null, weekday: clock.weekday }),
    [activity.activeSession, clock.weekday, hour, name, pulse?.week],
  );
  // Offset so the greeting's draws are independent of the starter chips' draws from the same seed.
  const greeting = useGreeting(greetingContext, seed ^ 0x5bd1e995, !note && !checkingIn);
  useEffect(() => {
    if (!note && !checkingIn && greeting && greeting.expression !== 'idle') onGreetingFace?.(greeting.expression);
  }, [checkingIn, greeting, note, onGreetingFace]);
  const content = useMemo(() => {
    if (note) {
      const { body, headline } = splitCoachNote(note.text);
      return { body, title: headline ?? daypartTitle(name, hour) };
    }
    if (checkingIn) return { title: '', body: 'Thinking back to yesterday, what would you change next time?' };
    return greeting ? { body: greeting.subheader, title: greeting.emoji ? `${greeting.header} ${greeting.emoji}` : greeting.header } : null;
  }, [checkingIn, greeting, hour, name, note]);
  // Offer starters only when the user has focused an empty composer.
  const suggestions = useMemo(() => selectHomeSuggestions({ hour, weekday: clock.weekday, activeSession: activity.activeSession, trainedToday: pulse?.week.days[(clock.weekday + 6) % 7] === 'done', activeDays: pulse?.week.count ?? 0, targetDays: pulse?.week.target ?? null, hasTrainingHistory: activity.hasTrainingHistory || (pulse?.week.count ?? 0) > 0, hasGoal: !!pulse?.nearestGoal }, seed), [activity.activeSession, activity.hasTrainingHistory, clock.weekday, hour, pulse, seed]);
  // Only offer answers Reed actually asked for under a note. Never send a hidden prompt.
  const chips = note
    ? (note.replies ?? []).slice(0, MAX_CHIPS).map(label => ({ id: label, label, icon: undefined }))
    : checkingIn ? [] : suggestions.slice(0, MAX_CHIPS);
  const disclosure = (key: string) => ({ expanded: expandedWidget === key, onChange: (open: boolean) => setExpandedWidget(open ? key : null) });

  return (
    <>
      {onHistory ? (
        <Pressable
          accessibilityRole="button"
          onPress={onHistory}
          style={({ pressed }) => [styles.link, { marginTop: layout.topInset, gap: theme.spacing.xs }, getTapScaleStyle(pressed)]}
        >
          <Ionicons name="chevron-up" size={reedHomeUtilityMetrics.icon} color={String(theme.colors.inkMuted)} />
          <ReedText variant="caption" tone="muted">Earlier messages</ReedText>
        </Pressable>
      ) : null}
      <Animated.ScrollView
        style={{ marginTop: onHistory ? 0 : layout.topInset }}
        contentContainerStyle={[
          columnStyles.column,
          styles.content,
          { paddingBottom: bottomInset, paddingHorizontal: theme.spacing.gutter },
        ]}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.stack}>
          <Animated.View onLayout={e => measure('area', e.nativeEvent.layout.height)} style={[styles.heroArea, { paddingVertical: theme.spacing.xl }]}>
            <View onLayout={e => measure('content', e.nativeEvent.layout.height)} style={styles.heroContent}>
              <View
                collapsable={false}
                onLayout={e => measure('size', e.nativeEvent.layout.height)}
                style={{ alignSelf: 'center', height: heroSize, width: heroSize }}
              />

              {checkingIn && sessionTitle && sessionId ? (
                <SessionLink title={sessionTitle} onPress={() => onOpenSession(sessionId)} headline />
              ) : null}
              {content ? <HeroText body={content.body} title={content.title} markdown={Boolean(note)} onReadMore={onHistory} /> : null}
              {note && sessionTitle && sessionId && !noteWidget ? (
                <SessionLink title={sessionTitle} onPress={() => onOpenSession(sessionId)} />
              ) : null}
            </View>
          </Animated.View>

          <Animated.View style={styles.actions}>
            {noteWidget ? (
              <View>
                <ReedWidgetView related={note?.relatedSession} widget={noteWidget} disclosure={disclosure('note')} />
              </View>
            ) : null}
            {visibleCards.map(card => (
              <View key={card.kind}>
                <TodayCardView card={card} onDismiss={() => dismiss(card.kind)} disclosure={disclosure(card.kind)} />
              </View>
            ))}

            {quietRecording ? <ReedText style={styles.centered} variant="caption" tone="secondary">No sound detected</ReedText> : null}
            {canSuggest && chips.length > 0 ? <View style={styles.chips}>
              {chips.map((chip) => (
                <View key={chip.id} style={styles.chipCell}><ReplyChip
                  preview
                  grid
                  icon={chip.icon}
                  label={chip.label}
                  onPress={() => onAsk(chip.label)}
                /></View>
              ))}
            </View> : null}
          </Animated.View>
        </View>
      </Animated.ScrollView>
    </>
  );
}

function SessionLink({ title, onPress, headline = false }: { title: string; onPress: () => void; headline?: boolean }) {
  const { theme } = useReedTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open session, ${title}`}
      onPress={onPress}
      style={({ pressed }) => [styles.link, { gap: theme.spacing.xs }, getTapScaleStyle(pressed)]}
    >
      <ReedText style={[styles.centered, { flexShrink: 1 }]} numberOfLines={2} variant={headline ? 'display' : 'bodyStrong'} tone={headline ? 'default' : 'secondary'}>{title}</ReedText>
      <Ionicons name="chevron-forward" size={reedHomeUtilityMetrics.icon} color={String(theme.colors.inkSecondary)} />
    </Pressable>
  );
}

// Home has room for a few lines; a longer note shows its start and links to the chat.
const NOTE_PREVIEW_CHARACTERS = 260;

function HeroText({ body, title, markdown, onReadMore }: { body: string | null; title: string; markdown: boolean; onReadMore?: () => void }) {
  const { theme } = useReedTheme();
  const preview = body && markdown ? previewBlocks(body, NOTE_PREVIEW_CHARACTERS) : null;
  return (
    <>
      {title ? <ReedText style={styles.centered} variant="display">{title.replace(/\*\*/g, '')}</ReedText> : null}
      {body ? <Animated.View style={[styles.body, { gap: theme.spacing.sm }]}>
        {preview ? <MarkdownText align="center" blocks={preview.blocks} /> : <ReedText style={styles.centered} tone="secondary" variant="voice">{body}</ReedText>}
        {preview?.cut && onReadMore ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Read the rest in the chat" hitSlop={8} onPress={onReadMore} style={({ pressed }) => [styles.readMore, getTapScaleStyle(pressed)]}>
            <ReedText tone="accent" variant="bodyStrong">Read the rest</ReedText>
          </Pressable>
        ) : null}
      </Animated.View> : null}
    </>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 10,
  },
  link: {
    alignSelf: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: reedHomeUtilityMetrics.target,
  },
  readMore: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  centered: {
    textAlign: 'center',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
  },
  chipCell: { width: '48.5%' },
  content: {
    flexGrow: 1,
  },
  stack: {
    flexGrow: 1,
    gap: 14,
  },
  heroArea: {
    flexGrow: 1,
    flexShrink: 0,
    justifyContent: 'center',
  },
  heroContent: {
    gap: 14,
  },
  actions: {
    flexShrink: 0,
    gap: 14,
  },
});
