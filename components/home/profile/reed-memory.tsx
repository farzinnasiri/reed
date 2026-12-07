import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useMutation, useQuery } from 'convex/react';
import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { api } from '@/convex/_generated/api';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import { ReedText } from '@/components/ui/reed-text';
import * as haptics from '@/design/haptics';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import { MEMORY_IMPORT_PROMPT } from '@/reed-engine/prompts/import';

// What Reed knows about the person, as they see it. They can correct or remove any note.
// Anything new (including notes from another assistant) goes to Reed like everything else does:
// as a message he reads and takes in himself.

type Note = { key: string; kind: string; text: string; origin: 'you' | 'told' | 'reed'; dueOn: string | null; until?: string | null; asOf?: string | null };

const KIND_LABEL: Record<string, string> = {
  coaching_style: 'How you want to be coached',
  health: 'Health and injuries',
  commitment: 'What you committed to',
  preference: 'Preferences',
  fact: 'About you',
  observation: 'Patterns Reed noticed',
};
const ORIGIN_LABEL: Record<Note['origin'], string> = { you: 'You wrote this', told: 'You told Reed', reed: 'Reed noticed' };

export function ReedMemory({ onWorking }: { onWorking?: (working: boolean) => void }) {
  const { theme } = useReedTheme();
  const known = useQuery(api.reedEngineWrites.whatReedKnows, {});
  const [showPast, setShowPast] = useState(false);
  const groups = known ? Object.keys(KIND_LABEL).map(kind => ({ kind, notes: known.current.filter(note => note.kind === kind) })).filter(group => group.notes.length) : [];
  if (known === undefined) return <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}><ActivityIndicator color={String(theme.colors.accent)} /><ReedText tone="secondary">Loading.</ReedText></View>;
  return <View style={{ gap: theme.spacing.lg }}>
    <View style={{ gap: theme.spacing.xs }}>
      <ReedText variant="bodyStrong">His picture of you</ReedText>
      {known.picture
        ? <ReedText tone="secondary">{known.picture.text}</ReedText>
        : <ReedText tone="muted">Reed hasn&apos;t formed a picture of you yet. It builds up as you talk and train.</ReedText>}
      {known.picture ? <Correction onWorking={onWorking} /> : null}
    </View>
    <View style={{ gap: theme.spacing.md }}>
      <ReedText variant="bodyStrong">What he keeps in mind</ReedText>
      <ReedText tone="secondary" variant="caption">Correct anything that&apos;s wrong, or remove it. Removing a note also takes it out of his picture of you.</ReedText>
      {known.current.length === 0 ? <ReedText tone="muted">Nothing yet. Reed writes things down as you talk and train.</ReedText>
        : groups.map(group => <View key={group.kind} style={{ gap: theme.spacing.xs }}>
          <ReedText tone="muted" variant="caption">{KIND_LABEL[group.kind]}</ReedText>
          {group.notes.map(note => <NoteRow key={note.key} note={note} onWorking={onWorking} />)}
        </View>)}
    </View>
    {known.past.length ? <View style={{ gap: theme.spacing.xs }}>
      <Pressable accessibilityRole="button" onPress={() => setShowPast(value => !value)} style={({ pressed }) => [{ minHeight: 44, justifyContent: 'center' }, getTapScaleStyle(pressed)]}>
        <ReedText variant="bodyStrong">What used to be true ({known.past.length}) {showPast ? '−' : '+'}</ReedText>
      </Pressable>
      {showPast ? <>
        <ReedText tone="secondary" variant="caption">History Reed can look back on when it matters, like an old injury. He doesn&apos;t carry it into every conversation.</ReedText>
        {known.past.map(note => <NoteRow key={note.key} note={note} onWorking={onWorking} past />)}
      </> : null}
    </View> : null}
    <BringFromElsewhere onWorking={onWorking} />
  </View>;
}

/** A correction to Reed's picture goes to him as something to take in, like any other input. */
function Correction({ onWorking }: { onWorking?: (working: boolean) => void }) {
  const { theme } = useReedTheme();
  const share = useMutation(api.reed.shareWithReed);
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  async function send() {
    const content = text.trim();
    if (!content) return;
    setState('sending');
    onWorking?.(true);
    try {
      await share({ content: `A correction to your picture of me: ${content}`, clientNonce: `correction:${Date.now()}`, clientNow: Date.now(), clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setText('');
      setState('sent');
    } catch { setState('failed'); }
    finally { onWorking?.(false); }
  }
  return <View style={{ gap: theme.spacing.xs, paddingTop: theme.spacing.xs }}>
    <View style={{ backgroundColor: theme.colors.surfaceRaised, borderRadius: theme.radii.md, padding: theme.spacing.md }}>
      <ReedSheetTextInput
        accessibilityLabel="Tell Reed what's wrong in his picture of you"
        multiline
        onChangeText={value => { setText(value); if (state !== 'sending') setState('idle'); }}
        placeholder="Something wrong? Tell Reed"
        placeholderTextColor={String(theme.colors.inkMuted)}
        selectionColor={String(theme.colors.accent)}
        style={{ color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily, fontSize: theme.typography.body.fontSize, minHeight: 44, textAlignVertical: 'top' }}
        value={text}
      />
    </View>
    {text.trim() ? <ReedButton label={state === 'sending' ? 'Sending…' : 'Send to Reed'} disabled={state === 'sending'} onPress={() => void send()} /> : null}
    {state === 'sent' ? <ReedText tone="secondary" variant="caption">Sent. His reply is in your chat.</ReedText> : null}
    {state === 'failed' ? <ReedText tone="danger" variant="caption">That didn&apos;t reach Reed. Try again.</ReedText> : null}
  </View>;
}

function NoteRow({ note, onWorking, past = false }: { note: Note; onWorking?: (working: boolean) => void; past?: boolean }) {
  const { theme } = useReedTheme();
  const edit = useMutation(api.reedEngineWrites.editMyNote);
  const remove = useMutation(api.reedEngineWrites.removeMyNote);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    onWorking?.(true);
    try { await action(); haptics.saved(); setDraft(null); }
    catch { haptics.warning(); setError('That didn\'t save. Try again.'); }
    finally { setBusy(false); onWorking?.(false); }
  }

  const surface = { backgroundColor: theme.colors.surfaceRaised, borderRadius: theme.radii.md, padding: theme.spacing.md, gap: theme.spacing.xs };
  if (draft !== null) {
    return <View style={surface}>
      <ReedSheetTextInput
        accessibilityLabel="Edit note"
        autoFocus
        multiline
        onChangeText={setDraft}
        selectionColor={String(theme.colors.accent)}
        style={{ color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily, fontSize: theme.typography.body.fontSize, minHeight: 64, textAlignVertical: 'top' }}
        value={draft}
      />
      <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
        <ReedButton label={busy ? 'Saving…' : 'Save'} disabled={busy || draft.trim().length < 2} onPress={() => void run(() => edit({ key: note.key, text: draft }))} />
        <ReedButton label="Cancel" variant="secondary" disabled={busy} onPress={() => setDraft(null)} />
      </View>
      {error ? <ReedText tone="danger" variant="caption">{error}</ReedText> : null}
    </View>;
  }
  return <View style={[surface, { flexDirection: 'row', alignItems: 'flex-start' }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Edit: ${note.text}`} disabled={busy || past} onPress={() => setDraft(note.text)} style={({ pressed }) => [{ flex: 1, gap: theme.spacing.xxs }, getTapScaleStyle(pressed, busy)]}>
      <ReedText variant="body">{note.text}</ReedText>
      <ReedText tone="muted" variant="micro">{ORIGIN_LABEL[note.origin]}{note.dueOn ? ` · due ${note.dueOn}` : ''}{note.until ? ` · until ${note.until}` : ''}{note.asOf ? ` · as of ${note.asOf}` : ''}</ReedText>
      {error ? <ReedText tone="danger" variant="caption">{error}</ReedText> : null}
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={`Remove: ${note.text}`} disabled={busy} hitSlop={10} onPress={() => void run(() => remove({ key: note.key }))} style={({ pressed }) => [{ paddingLeft: theme.spacing.sm, paddingTop: 2 }, getTapScaleStyle(pressed, busy)]}>
      <Ionicons color={String(theme.colors.inkMuted)} name="close" size={18} />
    </Pressable>
  </View>;
}

/**
 * Another assistant may know a lot about the person already. They copy a prompt there, paste the
 * answer here, and it goes to Reed as a message; he reads it and keeps what matters.
 */
function BringFromElsewhere({ onWorking }: { onWorking?: (working: boolean) => void }) {
  const { theme } = useReedTheme();
  const share = useMutation(api.reed.shareWithReed);
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');

  async function copy() {
    try { await Clipboard.setStringAsync(MEMORY_IMPORT_PROMPT); setCopied(true); haptics.saved(); }
    catch { haptics.warning(); }
  }
  async function send() {
    const content = text.trim();
    if (!content || state === 'sending') return;
    setState('sending');
    onWorking?.(true);
    try {
      await share({ content, clientNonce: `shared:${Date.now()}`, clientNow: Date.now(), clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setText('');
      setState('sent');
      haptics.saved();
    } catch {
      setState('failed');
      haptics.warning();
    } finally {
      onWorking?.(false);
    }
  }

  return <View style={{ gap: theme.spacing.sm, paddingTop: theme.spacing.sm }}>
    <ReedText variant="bodyStrong">Bring what another assistant knows</ReedText>
    <ReedText tone="secondary" variant="caption">If ChatGPT, Claude or another assistant already knows you, copy this prompt into it, then paste its answer below. Reed reads it and keeps what matters for coaching. You can send him photos the same way in the chat: a scale, a training log, a screenshot.</ReedText>
    <ReedButton label={copied ? 'Prompt copied' : 'Copy prompt'} variant="secondary" onPress={() => void copy()} />
    <View style={{ backgroundColor: theme.colors.surfaceRaised, borderRadius: theme.radii.md, padding: theme.spacing.md }}>
      <ReedSheetTextInput
        accessibilityLabel="Paste what the other assistant wrote"
        multiline
        onChangeText={value => { setText(value); if (state !== 'sending') setState('idle'); }}
        placeholder="Paste its answer here"
        placeholderTextColor={String(theme.colors.inkMuted)}
        selectionColor={String(theme.colors.accent)}
        style={{ color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily, fontSize: theme.typography.body.fontSize, minHeight: 120, maxHeight: 260, textAlignVertical: 'top' }}
        value={text}
      />
    </View>
    <ReedButton label={state === 'sending' ? 'Sending…' : 'Give it to Reed'} disabled={!text.trim() || state === 'sending'} onPress={() => void send()} />
    {state === 'sent' ? <ReedText accessibilityLiveRegion="polite" tone="secondary" variant="caption">Reed is reading it. His reply will be in your chat, and what he keeps shows up here.</ReedText> : null}
    {state === 'failed' ? <ReedText accessibilityLiveRegion="polite" tone="danger" variant="caption">That didn&apos;t reach Reed. Try again.</ReedText> : null}
  </View>;
}
