import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { ReedImageEditor } from '@/components/reed/reed-image-editor';
import { compressToJpeg, getReadableJpeg, uploadJpeg } from '@/components/reed/use-reed-attachments';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedText } from '@/components/ui/reed-text';
import { ensureCameraPermissionAsync } from '@/lib/app-permissions';
import { useReedTheme } from '@/design/provider';
import { startClientWideEvent } from '@/lib/client-observability';
import * as haptics from '@/design/haptics';

type Photo = { uri: string; width?: number; height?: number };

/** One optional workout photo. The system picker grants access only to the selected image. */
export function WorkoutPhoto({ sessionId, disabled = false, onBusyChange }: { sessionId: Id<'liveSessions'>; disabled?: boolean; onBusyChange?: (busy: boolean) => void }) {
  const { theme } = useReedTheme();
  const saved = useQuery(api.sessionPhotos.get, { sessionId });
  const generateUrl = useMutation(api.sessionPhotos.generateUploadUrl);
  const save = useMutation(api.sessionPhotos.save);
  const remove = useMutation(api.sessionPhotos.remove);
  const [editing, setEditing] = useState<Photo | null>(null);
  const [draft, setDraft] = useState<Photo | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const pendingUpload = useRef<{ uri: string; storageId: Id<'_storage'> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const locked = busy || disabled;
  useEffect(() => { onBusyChange?.(busy || !!draft || !!editing); }, [busy, draft, editing, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  async function pick(camera: boolean) {
    if (lock.current || disabled) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      if (camera && Platform.OS !== 'web' && !await ensureCameraPermissionAsync()) return;
      const result = camera
        ? await ImagePicker.launchCameraAsync({ allowsEditing: false, mediaTypes: ['images'], quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({ allowsEditing: false, mediaTypes: ['images'], quality: 1, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible });
      if (!result.canceled && result.assets[0]) setEditing(result.assets[0]);
    } catch { setError('Could not open that photo source. Try again.'); }
    finally { lock.current = false; setBusy(false); }
  }
  async function upload(photo: Photo) {
    if (lock.current) return;
    lock.current = true;
    const event = startClientWideEvent('workout.photo.save');
    setEditing(null);
    setDraft(photo);
    setBusy(true);
    setError(null);
    try {
      if (pendingUpload.current?.uri !== photo.uri) {
        const jpeg = await compressToJpeg(photo);
        const file = await getReadableJpeg(jpeg.uri);
        const url = await generateUrl({ sessionId });
        const uploaded = await uploadJpeg(url, file);
        pendingUpload.current = { uri: photo.uri, storageId: uploaded.storageId };
      }
      await save({ sessionId, storageId: pendingUpload.current.storageId });
      pendingUpload.current = null;
      setDraft(null);
      haptics.saved();
      event.end();
    } catch (error) {
      haptics.warning();
      event.fail(error, 'workout_photo_save_failed');
      setError('Could not save your workout photo. Your edited photo is here to retry.');
    }
    finally { lock.current = false; setBusy(false); }
  }
  async function deletePhoto() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try { await remove({ sessionId }); haptics.saved(); }
    catch { haptics.warning(); setError('Could not remove the photo. Try again.'); }
    finally { lock.current = false; setBusy(false); }
  }
  const uri = draft?.uri ?? saved?.url;
  return (
    <View style={{ gap: theme.spacing.sm }}>
      <ReedText variant="bodyStrong">Workout photo <ReedText variant="caption" tone="muted">Optional</ReedText></ReedText>
      {uri ? <Image accessibilityLabel="Your workout photo" source={{ uri }} resizeMode="contain" style={{ width: '100%', height: 220, borderRadius: theme.radii.md, backgroundColor: theme.colors.surfaceRaised }} /> : null}
      {busy ? <ActivityIndicator accessibilityLabel="Saving workout photo" color={String(theme.colors.accent)} /> : null}
      {error ? <ReedText tone="danger" variant="caption">{error}</ReedText> : null}
      {draft ? <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
        <ReedButton label="Retry photo" disabled={locked} onPress={() => void upload(draft)} variant="soft" />
        <ReedButton label="Discard photo" disabled={locked} onPress={() => { pendingUpload.current = null; setDraft(null); setError(null); }} variant="quiet" />
      </View> : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
        <ReedButton label={saved ? 'Retake photo' : 'Take photo'} disabled={locked} variant="soft" leading={<Ionicons name="camera-outline" size={18} color={String(theme.colors.accentInk)} />} onPress={() => void pick(true)} />
        <ReedButton label="Choose photo" disabled={locked} variant="quiet" onPress={() => void pick(false)} />
        {saved ? <ReedButton label="Remove photo" disabled={locked} variant="quiet" onPress={() => void deletePhoto()} /> : null}
      </View>}
      <ReedImageEditor visible={editing !== null} image={editing} onCancel={() => setEditing(null)} onUseImage={photo => void upload(photo)} />
    </View>
  );
}
