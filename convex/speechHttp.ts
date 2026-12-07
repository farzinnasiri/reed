import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, type ActionCtx } from './_generated/server';
import { SpeechServiceError, transcribeSpeech, type SpeechActor } from './speech';
import { MAX_SPEECH_BYTES, speechExtension } from '../lib/speech/limits';
import { deadline, withAbort } from '../lib/speech/abort';

const ACTORS = new Set(['chat', 'session_notes', 'onboarding_notes']);
const LEASE_MS = 120_000;

/** Atomic, deployment-wide admission; no transcript, token or audio is stored here. */
export const admit = internalMutation({
  args: { lease: v.string() }, returns: v.boolean(),
  handler: async (ctx, { lease }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || lease.length > 100) return false;
    const owner = identity.tokenIdentifier;
    const now = Date.now();
    const previous = await ctx.db.query('speechAdmission').withIndex('by_owner', q => q.eq('owner', owner)).unique();
    const leases = (previous?.leases ?? []).filter(item => item.expiresAt > now);
    const sameWindow = previous && now - previous.windowStart < 10 * 60_000;
    const attempts = sameWindow ? previous.attempts : 0;
    if (leases.length >= 2 || attempts >= 12) return false;
    const data = { owner, windowStart: sameWindow ? previous.windowStart : now, attempts: attempts + 1,
      leases: [...leases, { id: lease, expiresAt: now + LEASE_MS }] };
    if (previous) await ctx.db.patch('speechAdmission', previous._id, data);
    else await ctx.db.insert('speechAdmission', data);
    return true;
  },
});
export const release = internalMutation({
  args: { lease: v.string() }, returns: v.null(),
  handler: async (ctx, { lease }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const previous = await ctx.db.query('speechAdmission').withIndex('by_owner', q => q.eq('owner', identity.tokenIdentifier)).unique();
    if (previous) await ctx.db.patch('speechAdmission', previous._id, { leases: previous.leases.filter(item => item.id !== lease && item.expiresAt > Date.now()) });
    return null;
  },
});

export async function transcribeSpeechHttp(ctx: ActionCtx, request: Request) {
  if (!await ctx.auth.getUserIdentity()) return jsonResponse({ error: 'Not authenticated.', code: 'unauthorized' }, 401);
  const lease = crypto.randomUUID();
  let admitted = false;
  try {
    admitted = await ctx.runMutation(internal.speechHttp.admit, { lease });
    if (!admitted) return jsonResponse({ error: 'Too many voice requests. Please wait before retrying.', code: 'rate_limited' }, 429);
    const input = await readSpeechInput(request);
    const result = await transcribeSpeech({ ...input, signal: request.signal });
    return jsonResponse(result, 200);
  } catch (error) {
    if (error instanceof SpeechRequestError) return jsonResponse({ error: error.message, code: error.code }, error.status);
    if (error instanceof SpeechServiceError) {
      const status = error.code === 'configuration' ? 503 : error.code === 'too_large' ? 413
        : error.code === 'retryable' || error.code === 'deadline' ? 503 : 422;
      return jsonResponse({ error: error.message, code: error.code }, status);
    }
    return jsonResponse({ error: 'Transcription failed. Your clip can be retried.', code: 'transcription_failed' }, 500);
  } finally {
    if (admitted) await ctx.runMutation(internal.speechHttp.release, { lease }).catch(() => undefined);
  }
}

async function readSpeechInput(request: Request) {
  const contentType = request.headers.get('content-type') ?? '';
  const multipart = contentType.toLowerCase().startsWith('multipart/form-data');
  if (!multipart && !speechExtension(contentType)) throw new SpeechRequestError('Unsupported audio format.', 'unsupported_media', 415);
  const maxBody = MAX_SPEECH_BYTES + (multipart ? 64 * 1024 : 0);
  const declared = request.headers.get('content-length');
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > maxBody)) throw new SpeechRequestError('Recording is too large.', 'too_large', 413);
  // Bound actual bytes before parsing multipart or constructing the outbound form.
  const reader = request.body?.getReader();
  if (!reader) throw new SpeechRequestError('Missing audio recording.');
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const timeout = deadline(request.signal, 20_000);
  try {
    while (true) {
      const { done, value } = await withAbort(reader.read(), timeout.signal);
      if (done) break;
      size += value.byteLength;
      if (size > maxBody) throw new SpeechRequestError('Recording is too large.', 'too_large', 413);
      chunks.push(new Uint8Array(value));
    }
  } catch (error) {
    if (error instanceof SpeechRequestError) throw error;
    throw new SpeechRequestError('Audio upload did not finish.', 'deadline', 408);
  } finally { timeout.dispose(); void reader.cancel().catch(() => {}); }
  if (!size) throw new SpeechRequestError('Missing audio recording.');
  const blob = new Blob(chunks, { type: contentType });
  let actor: unknown;
  let file: unknown;
  if (multipart) {
    try {
      const form = await new Response(blob, { headers: { 'content-type': contentType } }).formData() as unknown as { get(name: string): string | File | null };
      actor = form.get('actor'); file = form.get('audio');
    } catch { throw new SpeechRequestError('Invalid transcription request.'); }
  } else {
    actor = request.headers.get('x-reed-speech-actor');
    file = new File([blob], `speech.${speechExtension(contentType)}`, { type: contentType });
  }
  if (typeof actor !== 'string' || !ACTORS.has(actor)) throw new SpeechRequestError('Invalid transcription target.');
  if (!(file instanceof File) || !file.size) throw new SpeechRequestError('Missing audio recording.');
  if (file.size > MAX_SPEECH_BYTES) throw new SpeechRequestError('Recording is too large.', 'too_large', 413);
  if (!speechExtension(file.type)) throw new SpeechRequestError('Unsupported audio format.', 'unsupported_media', 415);
  // Ignore untrusted filenames. Preserve an extension and MIME for provider format identification.
  return { actor: actor as SpeechActor, file: new File([file], `speech.${speechExtension(file.type)}`, { type: file.type }) };
}
class SpeechRequestError extends Error {
  constructor(message: string, public code = 'bad_request', public status = 400) { super(message); }
}
function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { headers: { ...corsHeaders(), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, status });
}
export function speechCorsResponse() { return new Response(null, { headers: corsHeaders(), status: 204 }); }
function corsHeaders() {
  return { 'Access-Control-Allow-Headers': 'authorization, content-type, x-reed-speech-actor, x-reed-speech-filename, x-reed-speech-clip',
    'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Origin': '*' };
}
