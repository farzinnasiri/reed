import * as haptics from '@/design/haptics';
import { useHapticPreference } from '@/design/haptic-feedback';
import { useSoundPreference } from '@/design/sound-feedback';
import { useStartCountdownPreference } from '@/design/timer-preference';
import { previewSound, saved } from '@/design/sounds';
import { useClerk, useUser } from '@clerk/expo';
import Ionicons from '@expo/vector-icons/Ionicons';
import { BottomSheetScrollView, type BottomSheetModal } from '@gorhom/bottom-sheet';
import { router } from 'expo-router';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { draftFromOnboarding } from '@/components/onboarding/persistence';
import type { Draft } from '@/components/onboarding/draft';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedIconButton } from '@/components/ui/reed-icon-button';
import { ReedSheet } from '@/components/ui/reed-sheet';
import { ReedSheetCloseButton, useSheetFooterInset } from '@/components/ui/reed-sheet-header';
import { ReedText } from '@/components/ui/reed-text';
import { ReedToggle } from '@/components/ui/reed-toggle';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { getTapScaleStyle, reedMotion } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import { reedAccentPalettes, reedProfileMetrics as metrics } from '@/design/system';
import type { ProfileChange } from '@/domains/profile/edits';
import { analytics } from '@/lib/analytics';
import { usePushDevice } from '@/lib/push-device-provider';
import { appViewRoutes } from './app-routes';
import { useAppShell } from './app-shell-context';
import { AccentPreferences } from './accent-preferences';
import { useFiveMinuteNow } from './use-five-minute-now';
import { ProfileFacts } from './profile-facts';
import { ProfileDetails } from './profile/profile-details';
import { ProfileEditor, profileEditorTitle } from './profile/profile-editor';
import { ProfileRow } from './profile/profile-row';
import { ReedMemory } from './profile/reed-memory';
import { CoachingControls, type CoachingHighlight } from './profile/coaching-controls';
import type { ProfileEditorId, ProfileSection } from './profile/profile-contract';

type YouSheetProps = {
  onClose: () => void;
  visible: boolean;
  /** Open straight on a section (e.g. from Reed's suggestion card), with a setting highlighted. */
  initialSection?: ProfileSection;
  highlight?: CoachingHighlight;
};
const titles: Record<ProfileSection, string> = { body: 'Body', practices: 'Practices & priorities', training: 'Coaching & week', coaching: 'How Reed coaches you', memory: 'What Reed knows', preferences: 'Preferences', account: 'Account' };

/** One sheet, with a compact menu, section views and focused answer editors. */
export function YouSheet({ onClose, visible, initialSection, highlight }: YouSheetProps) {
  const { theme, accentChoice, automaticAccent, setAutomaticAccent } = useReedTheme();
  const hapticPreference = useHapticPreference();
  const soundPreference = useSoundPreference();
  const startCountdown = useStartCountdownPreference();
  const { displayName } = useAppShell();
  const { signOut } = useClerk();
  const { user } = useUser();
  const footerInset = useSheetFooterInset();
  const sheetRef = useRef<BottomSheetModal>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const data = useQuery(api.profiles.viewerTrainingProfile, {});
  const now = useFiveMinuteNow();
  const proposals = useQuery(api.journeys.getMap, visible ? { now } : 'skip')?.openProposals ?? 0;
  const notificationPreferences = useQuery(api.notificationPreferences.viewerPreferences, {});
  const notificationDeviceStatus = useQuery(api.notificationDevices.viewerStatus, {});
  const pushDevice = usePushDevice();
  const updateNotifications = useMutation(api.notificationPreferences.updatePreferences);
  const updateField = useMutation(api.onboarding.updateField);
  const deleteViewerData = useMutation(api.profiles.deleteViewerData);
  const [section, setSection] = useState<ProfileSection | 'overview'>('overview');
  const [previousRequest, setPreviousRequest] = useState<ProfileSection | undefined>(undefined);
  if (visible && initialSection !== previousRequest) { setPreviousRequest(initialSection); if (initialSection) setSection(initialSection); }
  if (!visible && previousRequest !== undefined) setPreviousRequest(undefined);
  const [practiceTab, setPracticeTab] = useState<'practices' | 'priorities'>('practices');
  const [editor, setEditor] = useState<{ id: ProfileEditorId; draft: Draft } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [bodyHeight, setBodyHeight] = useState(0);
  const isOverview = section === 'overview' && !editor;
  const editDraft = useMemo(() => {
    if (!data?.trainingProfile.onboarding) return null;
    const draft = draftFromOnboarding(data.trainingProfile.onboarding, displayName);
    const weight = data.latestBodyMetrics.find(metric => metric.metricKey === 'body_weight');
    return { ...draft, weightKg: weight?.value ?? draft.weightKg };
  }, [data, displayName]);

  const goBack = useCallback(() => {
    if (isWorking) return;
    if (editor) { if (editor.id === 'sex') setAutomaticAccent(editor.draft.sex); setEditor(null); }
    else if (confirmDelete) setConfirmDelete(false);
    else if (section !== 'overview') { setSection('overview'); setError(null); }
    else sheetRef.current?.dismiss();
  }, [confirmDelete, editor, isWorking, section, setAutomaticAccent]);

  function handleDismiss() {
    if (editor?.id === 'sex') setAutomaticAccent(editor.draft.sex);
    setEditor(null);
    setSection('overview');
    setPracticeTab('practices');
    setConfirmDelete(false);
    setError(null);
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    onClose();
    action?.();
  }
  function open(section: ProfileSection) { setError(null); setSection(section); }
  function edit(id: ProfileEditorId) { if (editDraft) { setError(null); setEditor({ id, draft: editDraft }); } }
  function openGoals() { pendingActionRef.current = () => router.push(appViewRoutes.map); sheetRef.current?.dismiss(); }
  async function save(change: ProfileChange) {
    setIsWorking(true);
    try { await updateField({ change }); haptics.saved(); saved(); setEditor(null); }
    finally { setIsWorking(false); }
  }
  async function runAction(action: () => Promise<void>) {
    if (isWorking) return;
    setIsWorking(true);
    setError(null);
    try { await action(); }
    catch (failure) { haptics.warning(); setError(getErrorMessage(failure)); }
    finally { setIsWorking(false); }
  }
  function handleSignOut() {
    void runAction(async () => { await pushDevice.disable('logout'); await signOut(); analytics.accountSignedOut(); analytics.reset(); });
  }
  function handleDeleteAccount() {
    void runAction(async () => {
      if (!user) throw new Error('Your account is still loading.');
      await deleteViewerData({});
      await user.delete();
      analytics.reset();
    });
  }
  function handleNotificationToggle(enabled: boolean) {
    void runAction(async () => {
      if (!enabled) { await updateNotifications({ enabled }); await pushDevice.disable('user_disabled'); return; }
      const status = await pushDevice.enable();
      if (status === 'permission_denied') return;
      if (status !== 'registered') throw new Error(notificationRegistrationMessage(status ?? 'failed'));
      await updateNotifications({ enabled });
    });
  }

  function pane(content: ReactNode, footer?: ReactNode) {
    // New content fades in over a sheet that stays the same height: moving between the overview,
    // a section and an editor changes what is shown, never the sheet's size.
    return <Animated.View key={`pane-${editor ? `editor-${editor.id}` : section}`} entering={FadeIn.duration(reedMotion.durations.standard)} style={{ flex: 1, minHeight: 0 }}>
      <BottomSheetScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" onLayout={event => setBodyHeight(Math.max(0, event.nativeEvent.layout.height - theme.spacing.md * 2))} contentContainerStyle={{ paddingHorizontal: theme.spacing.gutter, paddingTop: theme.spacing.md, paddingBottom: theme.spacing.md }}>
        {content}
      </BottomSheetScrollView>
      {footer ? <View style={{ paddingTop: theme.spacing.sm, paddingHorizontal: theme.spacing.gutter, paddingBottom: footerInset }}>{footer}</View> : null}
    </Animated.View>;
  }
  const overview = <View style={{ gap: theme.spacing.sm }}>
    {data === undefined ? <View style={{ flexDirection: 'row', gap: theme.spacing.sm, paddingVertical: theme.spacing.lg }}><ActivityIndicator color={String(theme.colors.accent)} /><ReedText tone="secondary">Loading profile.</ReedText></View>
      : data?.trainingProfile.onboarding ? <ProfileFacts profileData={data} onOpen={open} /> : <ReedText tone="secondary">Your training profile is unavailable. Close this sheet and try again.</ReedText>}
    <View style={{ marginTop: theme.spacing.sm }}>
      <ProfileRow title="Map" icon="compass-outline" detail={proposals ? `${proposals} focus ${proposals === 1 ? 'shift' : 'shifts'} to review` : 'Your goals and training priorities'} onPress={openGoals} />
      <ProfileRow title="How Reed coaches you" icon="megaphone-outline" detail="Push, language, depth, warmth, check-ins" onPress={() => open('coaching')} />
      <ProfileRow title="What Reed knows" icon="bookmark-outline" detail="His picture of you, his notes, and what used to be true" onPress={() => open('memory')} />
      <ProfileRow title="Preferences" icon="options-outline" detail={`${reedAccentPalettes[accentChoice === 'automatic' ? automaticAccent : accentChoice].label} · Coach updates`} onPress={() => open('preferences')} />
      <ProfileRow title="Account" icon="person-outline" detail="Name, sign out and account controls" onPress={() => open('account')} />
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.spacing.xs, marginTop: theme.spacing.lg }}>
      <ReedText variant="micro" tone="muted">Made by</ReedText>
      <Image source={require('../../assets/brand/ooof-labs/ooof-labs-white-512.png')} accessibilityLabel="ooof labs" resizeMode="contain" style={{ width: 144, height: 144 * 173 / 573 }} />
    </View>
  </View>;
  const preferences = <View style={{ gap: theme.spacing.xl }}>
    <View style={{ flexDirection: 'row', gap: theme.spacing.md, alignItems: 'center', minHeight: metrics.metricHeight }}>
      <View style={{ flex: 1, gap: theme.spacing.xxs }}><ReedText variant="bodyStrong">Coach updates</ReedText><ReedText tone="secondary" variant="caption">{Platform.OS === 'web' ? 'Available in the mobile app.' : notificationStatusText(notificationPreferences, notificationDeviceStatus)}</ReedText></View>
      <ReedToggle accessibilityLabel="Coach updates" disabled={Platform.OS === 'web' || isWorking || notificationPreferences === undefined || notificationDeviceStatus === undefined} onValueChange={handleNotificationToggle} value={Boolean(notificationPreferences?.enabled && notificationDeviceStatus?.hasEnabledDevice)} />
    </View>
    <View style={{ flexDirection: 'row', gap: theme.spacing.md, alignItems: 'center', minHeight: metrics.metricHeight }}>
      <View style={{ flex: 1, gap: theme.spacing.xxs }}><ReedText variant="bodyStrong">Haptic feedback</ReedText><ReedText tone="secondary" variant="caption">Gentle feedback, where supported.</ReedText></View>
      <ReedToggle accessibilityLabel="Haptic feedback" disabled={!hapticPreference.ready} onValueChange={hapticPreference.setEnabled} value={hapticPreference.enabled} />
    </View>
    <View style={{ gap: theme.spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: theme.spacing.md, alignItems: 'center', minHeight: metrics.metricHeight }}>
        <View style={{ flex: 1, gap: theme.spacing.xxs }}><ReedText variant="bodyStrong">Sound effects</ReedText><ReedText tone="secondary" variant="caption">Gentle cues for Reed. More energy during workouts.</ReedText></View>
        <ReedToggle accessibilityLabel="Sound effects" disabled={!soundPreference.ready} onValueChange={soundPreference.setEnabled} value={soundPreference.enabled} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
        <ReedButton label="Hear Reed" variant="secondary" disabled={!soundPreference.ready || !soundPreference.enabled} onPress={() => previewSound('saved')} />
        <ReedButton label="Hear workout" variant="secondary" disabled={!soundPreference.ready || !soundPreference.enabled} onPress={() => previewSound('workoutComplete')} />
        <ReedButton label="Hear rest" variant="secondary" disabled={!soundPreference.ready || !soundPreference.enabled} onPress={() => previewSound('restComplete')} />
      </View>
    </View>
    <View style={{ gap: theme.spacing.sm }}>
      <ReedText variant="bodyStrong">Start countdown</ReedText>
      <ReedText tone="secondary" variant="caption">Get ready before a timed activity starts.</ReedText>
      <SegmentedControl haptic value={String(startCountdown.seconds)} options={[
        { value: '0', label: 'Off', accessibilityLabel: 'Start countdown off' },
        { value: '3', label: '3 seconds', accessibilityLabel: 'Start countdown 3 seconds' },
        { value: '5', label: '5 seconds', accessibilityLabel: 'Start countdown 5 seconds' },
      ]} onChange={value => startCountdown.setSeconds(value === '0' ? 0 : value === '5' ? 5 : 3)} />
    </View>
    <AccentPreferences />
  </View>;
  const account = confirmDelete ? <View style={{ gap: theme.spacing.lg }}>
    <ReedText variant="headline">Delete your account?</ReedText><ReedText tone="secondary">This permanently removes your account and training data. Clerk may ask you to verify again first.</ReedText>
    <ReedButton label="Keep my account" variant="secondary" onPress={() => setConfirmDelete(false)} disabled={isWorking} />
    <Pressable accessibilityRole="button" accessibilityLabel="Confirm delete account" disabled={isWorking} onPress={handleDeleteAccount} style={({ pressed }) => [{ minHeight: metrics.hit, alignItems: 'center', justifyContent: 'center' }, getTapScaleStyle(pressed, isWorking)]}><ReedText tone="danger" variant="bodyStrong">{isWorking ? 'Deleting…' : 'Delete account permanently'}</ReedText></Pressable>
  </View> : <View style={{ gap: theme.spacing.lg }}>
    <ProfileRow title="Your name" value={displayName} onPress={() => edit('name')} />
    <View style={{ gap: theme.spacing.xxs }}><ReedText tone="muted" variant="caption">Email</ReedText><ReedText variant="body">{user?.primaryEmailAddress?.emailAddress ?? 'Signed in'}</ReedText></View>
    <ReedButton label={isWorking ? 'Signing out…' : 'Sign out'} variant="secondary" disabled={isWorking} onPress={handleSignOut} />
    <Pressable accessibilityRole="button" disabled={isWorking} onPress={() => setConfirmDelete(true)} style={({ pressed }) => [{ minHeight: metrics.hit, justifyContent: 'center' }, getTapScaleStyle(pressed, isWorking)]}><ReedText tone="danger">Delete account</ReedText></Pressable>
  </View>;

  return <ReedSheet open={visible} ref={sheetRef} onDismiss={handleDismiss} onBack={goBack} heightFraction={metrics.detailFraction}>
    <View style={{ flex: 1, minHeight: 0, width: '100%', maxWidth: metrics.maxWidth, alignSelf: 'center' }}>
      <Animated.View key={`header-${editor ? `editor-${editor.id}` : section}`} entering={FadeIn.duration(reedMotion.durations.standard)} style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm, paddingHorizontal: theme.spacing.gutter, paddingVertical: theme.spacing.sm }}>
        {isOverview ? <>
          {user?.hasImage ? (
            <Image accessibilityIgnoresInvertColors source={{ uri: user.imageUrl }} style={{ width: metrics.avatar, height: metrics.avatar, borderRadius: theme.radii.pill }} />
          ) : (
            <View style={{ width: metrics.avatar, height: metrics.avatar, borderRadius: theme.radii.pill, backgroundColor: theme.colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' }}><ReedText variant="title">{Array.from(displayName.trim())[0]?.toUpperCase() ?? 'Y'}</ReedText></View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}><ReedText numberOfLines={1} variant="title">{displayName}</ReedText><ReedText numberOfLines={1} tone="secondary" variant="caption">{user?.primaryEmailAddress?.emailAddress ?? 'Signed in'}</ReedText></View>
        </> : <>
          {editor ? <Pressable accessibilityRole="button" accessibilityLabel="Cancel editing" disabled={isWorking} onPress={goBack} style={({ pressed }) => [{ minHeight: metrics.hit, justifyContent: 'center', paddingRight: theme.spacing.xs }, getTapScaleStyle(pressed)]}><ReedText tone="secondary" variant="body">Cancel</ReedText></Pressable> : <ReedIconButton accessibilityLabel="Back to profile" variant="ghost" disabled={isWorking} onPress={goBack}><Ionicons name="chevron-back" color={String(theme.colors.inkSecondary)} size={22} /></ReedIconButton>}
          <ReedText numberOfLines={1} variant="headline" style={{ flex: 1 }}>{editor ? profileEditorTitle(editor.id) : titles[section as ProfileSection]}</ReedText>
        </>}
        <ReedSheetCloseButton accessibilityLabel="Close profile" disabled={isWorking} onPress={() => sheetRef.current?.dismiss()} />
      </Animated.View>
      {editor ? <ProfileEditor key={editor.id} editor={editor.id} initialDraft={editor.draft} bodyHeight={bodyHeight} onSave={save} render={pane} />
        : pane(<>
          {isOverview ? overview : section === 'coaching' ? <CoachingControls highlight={highlight} onWorking={setIsWorking} /> : section === 'memory' ? <ReedMemory onWorking={setIsWorking} /> : section === 'preferences' ? preferences : section === 'account' ? account : data ? <ProfileDetails section={section as ProfileSection} data={data} onEdit={edit} onGoals={openGoals} practiceTab={practiceTab} onPracticeTab={setPracticeTab} /> : null}
          {error ? <ReedText accessibilityLiveRegion="polite" tone="danger" style={{ marginTop: theme.spacing.md }}>{error}</ReedText> : null}
        </>)}
    </View>
  </ReedSheet>;
}

function getErrorMessage(error: unknown) {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { code?: string; message?: string; statusText?: string };
    if (candidate.code === 'SESSION_EXPIRED') return 'This action needs a fresh login. Sign in again, then retry.';
    return candidate.message ?? candidate.statusText ?? 'Could not update your account. Try again.';
  }
  return 'Could not update your account. Try again.';
}
function notificationStatusText(preferences: { enabled: boolean } | null | undefined, deviceStatus: { hasEnabledDevice: boolean; latestDevice: { disableReason?: string } | null } | undefined) {
  if (preferences === undefined || deviceStatus === undefined) return 'Checking this phone.';
  if (!preferences?.enabled) return 'Off for this account.';
  if (deviceStatus.hasEnabledDevice) return 'On for this phone.';
  if (deviceStatus.latestDevice?.disableReason === 'permission_denied') return 'Permission is off on this phone.';
  if (deviceStatus.latestDevice?.disableReason === 'user_disabled') return 'Off on this phone.';
  return 'Not set up on this phone.';
}
function notificationRegistrationMessage(status: string) {
  if (status === 'permission_denied') return 'Coach updates are off on this phone. You can still read updates in Reed.';
  if (status === 'missing_project_id') return 'This build is missing its Expo project id.';
  if (status === 'unavailable_platform' || status === 'unavailable_web') return 'Push notifications are not available on this platform.';
  return 'Reed could not register this phone for push notifications.';
}
