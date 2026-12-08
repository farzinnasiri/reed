import { messageReactionValidator } from './reedReactionValues';
import { reedMessageContextValidator } from './reedSessionContext';
import { sessionWhisperValidator } from './reedSessionWhispers';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { sessionActionFields } from './reedSessionActionValues';
import { plannedExerciseValidator, plannedStatusValidator, targetSetValidator } from './plannedSessionValues';
import { reedWidgetValidator } from './reedWidgets';
import { activeContextValidator } from './reedEngineValues';
import { evalFlagSnapshotValidator, evalMetaValidator } from './reedEvalFlagValues';
import { speakingBudgetsTable, speakingCandidatesTable } from './speakingGateValues';
import { commitmentsTable } from './commitmentValues';
import {
  beliefConfidence,
  beliefScope,
  beliefSource,
  beliefStatus,
  evidenceConfidence,
  evidenceKind,
  evidenceSource,
  evidenceStatus,
  journeyStatus,
  perceivedLoad,
  probeKind,
  probeTestSpec,
} from './memoryModelValues';
import { noteKind } from './reedEngineValues';
import {
  activeProcessValidator,
  exerciseModifierCapabilitiesValidator,
  exerciseSetupModifiersValidator,
  recipeKeyOrNullValidator,
  recipeKeyValidator,
  setMetricsValidator,
  setOutcomeDetailsValidator,
} from './workoutValidators';
import { ONBOARDING_SCHEMA_VERSION } from '../domains/profile/onboarding';
import {
  bodyMetricKeyValidator,
  bodyMetricUnitValidator,
  cardioAnchorKeyValidator,
  cardioModalityValidator,
  strengthAnchorKeyValidator,
  strengthAssessmentKindValidator,
  trainingProfileValidator,
} from './profileValidators';
import {
  targetCompletionSourceValidator,
  targetProgressSummaryValidator,
  targetRuleValidator,
  targetStatusValidator,
  targetVerifiedSnapshotValidator,
} from './targetValidators';

export default defineSchema({
  profiles: defineTable({
    authUserId: v.string(),
    avatarUrl: v.optional(v.string()),
    displayName: v.optional(v.string()),
    email: v.string(),
    onboardingCompletedAt: v.optional(v.number()),
    onboardingVersion: v.optional(v.literal(ONBOARDING_SCHEMA_VERSION)),
    timeZone: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index('by_auth_user_id', ['authUserId'])
    .index('by_email', ['email']),
  trainingProfiles: defineTable(trainingProfileValidator)
    .index('by_profile_id', ['profileId'])
    .index('by_profile_id_and_updated_at', ['profileId', 'updatedAt']),
  bodyMeasurements: defineTable({
    metricKey: bodyMetricKeyValidator,
    observedAt: v.number(),
    profileId: v.id('profiles'),
    source: v.union(v.literal('onboarding'), v.literal('manual'), v.literal('reed')),
    unit: bodyMetricUnitValidator,
    value: v.number(),
  })
    .index('by_profile_id_and_metric_key_and_observed_at', ['profileId', 'metricKey', 'observedAt'])
    .index('by_profile_id_and_observed_at', ['profileId', 'observedAt']),
  strengthAssessments: defineTable({
    anchorKey: strengthAnchorKeyValidator,
    estimatedOneRepMaxKg: v.union(v.number(), v.null()),
    kind: strengthAssessmentKindValidator,
    loadKg: v.union(v.number(), v.null()),
    observedAt: v.number(),
    profileId: v.id('profiles'),
    reps: v.number(),
    source: v.union(v.literal('onboarding'), v.literal('manual')),
  })
    .index('by_profile_id_and_anchor_key_and_observed_at', ['profileId', 'anchorKey', 'observedAt'])
    .index('by_profile_id_and_observed_at', ['profileId', 'observedAt']),
  cardioAssessments: defineTable({
    anchorKey: cardioAnchorKeyValidator,
    distanceMeters: v.union(v.number(), v.null()),
    durationSeconds: v.union(v.number(), v.null()),
    floors: v.union(v.number(), v.null()),
    modality: cardioModalityValidator,
    observedAt: v.number(),
    profileId: v.id('profiles'),
    source: v.union(v.literal('onboarding'), v.literal('manual')),
  })
    .index('by_profile_id_and_anchor_key_and_observed_at', ['profileId', 'anchorKey', 'observedAt'])
    .index('by_profile_id_and_observed_at', ['profileId', 'observedAt']),
  exerciseCatalog: defineTable({
    exerciseId: v.string(),
    name: v.string(),
    aliases: v.array(v.string()),
    canonicalFamily: v.string(),
    bodyweightLoadFactor: v.optional(v.number()),
    exerciseClass: v.string(),
    modifierCapabilities: v.optional(exerciseModifierCapabilitiesValidator),
    rawMetricRecipe: v.string(),
    recipeKey: recipeKeyOrNullValidator,
    isSupportedInLiveSession: v.boolean(),
    primaryModality: v.optional(v.string()),
    equipment: v.array(v.string()),
    bodyPosition: v.optional(v.string()),
    movementPatterns: v.array(v.string()),
    forceType: v.optional(v.string()),
    laterality: v.optional(v.string()),
    usesBodyweight: v.boolean(),
    loadType: v.optional(v.string()),
    mainMuscleGroups: v.array(v.string()),
    secondaryMuscleGroups: v.array(v.string()),
    primaryFocusAreas: v.optional(v.array(v.string())),
    secondaryFocusAreas: v.optional(v.array(v.string())),
    primaryTargetAreas: v.optional(v.array(v.string())),
    secondaryTargetAreas: v.optional(v.array(v.string())),
    jointsEmphasized: v.array(v.string()),
    skillTags: v.array(v.string()),
    contextTags: v.array(v.string()),
    discoveryTags: v.optional(v.array(v.string())),
    imageStorageId: v.optional(v.id('_storage')),
    // Left on dev catalog rows by an abandoned cutout experiment; accepted so deploys don't fail.
    imageCutoutStorageId: v.optional(v.id('_storage')),
    isHold: v.boolean(),
    isCardio: v.boolean(),
    supportsLiveTracking: v.boolean(),
    defaultSummaryFormat: v.optional(v.string()),
    searchText: v.string(),
    notes: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index('by_exercise_id', ['exerciseId'])
    .index('by_supported_in_live_session', ['isSupportedInLiveSession'])
    .index('by_supported_in_live_session_and_name', ['isSupportedInLiveSession', 'name'])
    .index('by_canonical_family', ['canonicalFamily'])
    .searchIndex('search_text', {
      filterFields: ['isSupportedInLiveSession'],
      searchField: 'searchText',
    }),
  exerciseFavorites: defineTable({
    profileId: v.id('profiles'),
    exerciseCatalogId: v.id('exerciseCatalog'),
  })
    .index('by_profile_id', ['profileId'])
    .index('by_profile_id_and_exercise_catalog_id', ['profileId', 'exerciseCatalogId']),
  quickLogPresets: defineTable({
    exerciseCatalogId: v.id('exerciseCatalog'),
    group: v.union(v.literal('strength'), v.literal('cardio'), v.literal('recovery')),
    inputKind: v.union(v.literal('reps'), v.literal('duration'), v.literal('duration_or_distance')),
    isEnabled: v.boolean(),
    key: v.string(),
    label: v.string(),
    recipeKey: recipeKeyValidator,
    sortOrder: v.number(),
  })
    .index('by_enabled_and_sort_order', ['isEnabled', 'sortOrder'])
    .index('by_key', ['key']),
  reedSessionActions: defineTable(sessionActionFields).index('by_profile_status_created', ['profileId', 'status', 'createdAt']).index('by_source_message', ['sourceMessageId']),
  plannedSessions: defineTable({
    profileId: v.id('profiles'), title: v.string(), scheduledForAt: v.optional(v.number()),
    status: plannedStatusValidator, revision: v.number(), exercises: v.array(plannedExerciseValidator),
    liveSessionId: v.optional(v.id('liveSessions')), creator: v.literal('reed'),
    sourceMessageId: v.id('reedMessages'), createdAt: v.number(), updatedAt: v.number(),
  }).index('by_profile_status_time', ['profileId', 'status', 'scheduledForAt']),
  sessionPhotos: defineTable({
    sessionId: v.id('liveSessions'),
    profileId: v.id('profiles'),
    storageId: v.id('_storage'),
  }).index('by_session_id', ['sessionId']).index('by_storage_id', ['storageId']),
  liveSessions: defineTable({
    recordedStartedAt: v.optional(v.number()),
    manualDurationSeconds: v.optional(v.number()),
    structureRevision: v.optional(v.number()),
    sourcePlannedSessionId: v.optional(v.id('plannedSessions')),
    sourcePlannedSessionRevision: v.optional(v.number()),
    profileId: v.id('profiles'),
    status: v.union(v.literal('active'), v.literal('ended')),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
    activeSessionExerciseId: v.optional(v.id('liveSessionExercises')),
    activeProcess: activeProcessValidator,
    userNotes: v.optional(v.string()),
    userNotesUpdatedAt: v.optional(v.number()),
  })
    .index('by_profile_id_and_status', ['profileId', 'status'])
    .index('by_profile_id_and_status_and_started_at', ['profileId', 'status', 'startedAt'])
    .index('by_profile_id_and_started_at', ['profileId', 'startedAt'])
    .index('by_profile_id_and_ended_at', ['profileId', 'endedAt'])
    .index('by_status_and_started_at', ['status', 'startedAt']),
  liveSessionExercises: defineTable({
    sessionId: v.id('liveSessions'),
    profileId: v.id('profiles'),
    exerciseCatalogId: v.id('exerciseCatalog'),
    position: v.number(),
    addedAt: v.number(),
    exerciseName: v.string(),
    recipeKey: recipeKeyOrNullValidator,
    defaultSummaryFormat: v.optional(v.string()),
    exerciseClass: v.string(),
    modifierCapabilities: v.optional(exerciseModifierCapabilitiesValidator),
    setupModifiers: v.optional(exerciseSetupModifiersValidator),
    targetDefaults: v.optional(v.array(targetSetValidator)),
  })
    .index('by_session_id_and_position', ['sessionId', 'position'])
    .index('by_profile_id_and_added_at', ['profileId', 'addedAt']),
  activityLogs: defineTable({
    reedWhisper: v.optional(sessionWhisperValidator),
    derivedBodyweightKg: v.optional(v.number()),
    derivedEffectiveLoadKg: v.optional(v.number()),
    exerciseCatalogId: v.id('exerciseCatalog'),
    loggedAt: v.number(),
    metrics: setMetricsValidator,
    profileId: v.id('profiles'),
    recipeKey: recipeKeyValidator,
    restSeconds: v.optional(v.number()),
    setOutcomeDetails: v.optional(setOutcomeDetailsValidator),
    sessionExerciseId: v.optional(v.id('liveSessionExercises')),
    sessionId: v.optional(v.id('liveSessions')),
    setNumber: v.number(),
    source: v.union(v.literal('live_session'), v.literal('quick_log')),
    warmup: v.boolean(),
  })
    .index('by_session_id_and_set_number', ['sessionId', 'setNumber'])
    .index('by_session_exercise_id_and_set_number', ['sessionExerciseId', 'setNumber'])
    .index('by_profile_id_and_logged_at', ['profileId', 'loggedAt'])
    .index('by_profile_id_and_exercise_catalog_id_and_logged_at', ['profileId', 'exerciseCatalogId', 'loggedAt'])
    .index('by_profile_id_and_source_and_logged_at', ['profileId', 'source', 'loggedAt']),
  trainingTargets: defineTable({
    archivedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    completionNote: v.optional(v.string()),
    completionSource: v.optional(targetCompletionSourceValidator),
    createdAt: v.number(),
    endsAt: v.number(),
    lastEvaluatedAt: v.optional(v.number()),
    missedAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    previewText: v.string(),
    profileId: v.id('profiles'),
    progressSummary: targetProgressSummaryValidator,
    rule: targetRuleValidator,
    startsAt: v.number(),
    status: targetStatusValidator,
    timeZone: v.optional(v.string()),
    title: v.string(),
    updatedAt: v.number(),
    verifiedSnapshot: v.optional(targetVerifiedSnapshotValidator),
  })
    .index('by_profile_id_and_status', ['profileId', 'status'])
    .index('by_profile_id_and_status_and_updated_at', ['profileId', 'status', 'updatedAt'])
    .index('by_profile_id_and_ends_at', ['profileId', 'endsAt']),
  reedThreads: defineTable({
    profileId: v.id('profiles'),
    status: v.union(v.literal('active'), v.literal('archived')),
    createdAt: v.number(),
    updatedAt: v.number(),
    lastMessageAt: v.optional(v.number()),
    currentChapterId: v.optional(v.id('reedChapters')),
    activeSummaryId: v.optional(v.id('reedMemorySummaries')),
    compactedThroughMessageId: v.optional(v.id('reedMessages')),
    // What the conversation is in the middle of: topic, mounted skills, settled points, open
    // questions. Written with each reply; the engine lets it decay and resets it after 48h.
    activeContext: v.optional(activeContextValidator),
  })
    .index('by_profile_id_and_status', ['profileId', 'status'])
    .index('by_profile_id_and_updated_at', ['profileId', 'updatedAt']),
  reedChapters: defineTable({
    threadId: v.id('reedThreads'),
    profileId: v.id('profiles'),
    startedAt: v.number(),
    closedAt: v.optional(v.number()),
    sessionId: v.optional(v.id('liveSessions')),
    boundary: v.optional(v.union(v.literal('session_started'), v.literal('session_ended'))),
    previousChapterId: v.optional(v.id('reedChapters')),
    closedBySessionId: v.optional(v.id('liveSessions')),
    closedByBoundary: v.optional(v.union(v.literal('session_started'), v.literal('session_ended'))),
  }).index('by_thread_id_and_started_at', ['threadId', 'startedAt']),
  reedMessages: defineTable({
    reaction: v.optional(messageReactionValidator),
    reactionUpdatedAt: v.optional(v.number()),
    context: v.optional(reedMessageContextValidator),
    threadId: v.id('reedThreads'),
    profileId: v.id('profiles'),
    chapterId: v.optional(v.id('reedChapters')),
    role: v.union(v.literal('user'), v.literal('assistant')),
    content: v.string(),
    source: v.union(
      v.literal('background_coach'),
      v.literal('quick-action'),
      v.literal('system'),
      v.literal('typed'),
      v.literal('voice'),
      // Something handed to Reed to take in (pasted notes from another assistant, photos), not a chat line.
      v.literal('shared'),
    ),
    status: v.union(v.literal('pending'), v.literal('sent'), v.literal('failed')),
    // Which run of the engine owns a pending reply. A retry starts a new attempt; results from
    // an older attempt are discarded.
    attempt: v.optional(v.number()),
    createdAt: v.number(),
    replyRecovery: v.optional(v.union(v.literal('retrying'), v.literal('backup'))),
    completedAt: v.optional(v.number()),
    error: v.optional(v.string()),
    clientNonce: v.optional(v.string()),
    relatedSessionId: v.optional(v.id('liveSessions')),
    widget: v.optional(reedWidgetValidator),
    // Generated UI from the engine, already validated by reed-engine/ui (ReedUi tree).
    ui: v.optional(v.any()),
    replies: v.optional(v.array(v.string())),
    // What produced a finished reply (the thinker's brief and tool names), frozen into an eval case
    // when the owner flags the reply as off. Never sent to the client.
    evalMeta: v.optional(evalMetaValidator),
  })
    .index('by_thread_id_and_created_at', ['threadId', 'createdAt'])
    .index('by_thread_id_and_reaction_updated_at', ['threadId', 'reactionUpdatedAt'])
    .index('by_chapter_id_and_created_at', ['chapterId', 'createdAt'])
    .index('by_profile_id_and_created_at', ['profileId', 'createdAt'])
    .index('by_created_at', ['createdAt'])
    .index('by_profile_id_and_client_nonce', ['profileId', 'clientNonce']),
  // A Reed reply the owner marked as off, with their correction and the turn as it stood when
  // flagged. Pulled into evals/cases/flagged by `pnpm evals:pull`.
  reedEvalFlags: defineTable({
    profileId: v.id('profiles'),
    threadId: v.id('reedThreads'),
    assistantMessageId: v.id('reedMessages'),
    userMessageId: v.optional(v.id('reedMessages')),
    note: v.optional(v.string()),
    flaggedAt: v.number(),
    updatedAt: v.number(),
    snapshot: evalFlagSnapshotValidator,
  })
    .index('by_profile_id_and_flagged_at', ['profileId', 'flaggedAt'])
    .index('by_assistant_message_id', ['assistantMessageId'])
    .index('by_thread_id_and_flagged_at', ['threadId', 'flaggedAt']),
  reedMessageAttachments: defineTable({
    messageId: v.id('reedMessages'),
    threadId: v.id('reedThreads'),
    profileId: v.id('profiles'),
    storageId: v.id('_storage'),
    mediaType: v.literal('image/jpeg'),
    kind: v.literal('image'),
    status: v.union(v.literal('pending'), v.literal('analyzed'), v.literal('failed')),
    sortOrder: v.number(),
    size: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_message_id_and_sort_order', ['messageId', 'sortOrder'])
    .index('by_profile_id_and_created_at', ['profileId', 'createdAt'])
    .index('by_storage_id', ['storageId']),
  reedImageAnalyses: defineTable({
    attachmentId: v.id('reedMessageAttachments'),
    messageId: v.id('reedMessages'),
    profileId: v.id('profiles'),
    status: v.union(v.literal('analyzed'), v.literal('failed')),
    narrative: v.string(),
    // What the photo is, exact text and numbers it shows, and whether it is of their body or an
    // injury (kept out of memory beyond "sent a progress photo").
    imageKind: v.optional(v.string()),
    extracted: v.optional(v.string()),
    sensitive: v.optional(v.boolean()),
    modelProvider: v.string(),
    modelName: v.string(),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_attachment_id', ['attachmentId'])
    .index('by_message_id', ['messageId'])
    .index('by_profile_id_and_created_at', ['profileId', 'createdAt']),
  reedMemorySummaries: defineTable({
    threadId: v.id('reedThreads'),
    profileId: v.id('profiles'),
    content: v.string(),
    sourceFromMessageId: v.optional(v.id('reedMessages')),
    sourceThroughMessageId: v.id('reedMessages'),
    modelProvider: v.string(),
    modelName: v.string(),
    promptHash: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_thread_id_and_created_at', ['threadId', 'createdAt'])
    .index('by_profile_id_and_created_at', ['profileId', 'createdAt']),
  reedCoachStates: defineTable({
    profileId: v.id('profiles'),
    threadId: v.id('reedThreads'),
    content: v.string(),
    sourceFromMessageId: v.optional(v.id('reedMessages')),
    updatedThroughMessageId: v.id('reedMessages'),
    modelProvider: v.string(),
    modelName: v.string(),
    promptHash: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_thread_id_and_created_at', ['threadId', 'createdAt'])
    .index('by_profile_id_and_updated_at', ['profileId', 'updatedAt']),
  reedCoachMentalModels: defineTable({
    profileId: v.id('profiles'),
    content: v.string(),
    sourceFingerprint: v.string(),
    modelProvider: v.string(),
    modelName: v.string(),
    promptHash: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_profile_id', ['profileId'])
    .index('by_profile_id_and_updated_at', ['profileId', 'updatedAt']),
  reedCoachingJourneys: defineTable({
    profileId: v.id('profiles'),
    title: v.string(),
    slug: v.string(),
    status: v.union(v.literal('active'), v.literal('background'), v.literal('dormant'), v.literal('archived')),
    strength: v.number(),
    confidence: v.number(),
    summary: v.string(),
    lastEvidenceAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_profile_id_and_status', ['profileId', 'status'])
    .index('by_profile_id_and_slug', ['profileId', 'slug'])
    .index('by_profile_id_and_updated_at', ['profileId', 'updatedAt']),
  // What Reed knows about a person, one note per key. Written by the engine's remember/forget
  // tools and by background reflection. Retired notes stay for history.
  reedMemoryNotes: defineTable({
    profileId: v.id('profiles'),
    key: v.string(),
    kind: v.union(v.literal('fact'), v.literal('preference'), v.literal('coaching_style'), v.literal('observation'), v.literal('commitment'), v.literal('health')),
    text: v.string(),
    evidence: v.optional(v.string()),
    confidence: v.number(),
    source: v.union(v.literal('user'), v.literal('inferred'), v.literal('onboarding')),
    // Commitments: the local calendar day it is due.
    dueOn: v.optional(v.string()),
    // The person wrote or corrected this note in the app. Reed's inferences never overwrite it.
    editedByPerson: v.optional(v.boolean()),
    // Short-lived states end on their own after this local day.
    until: v.optional(v.string()),
    // The local day it was last stated or confirmed.
    asOf: v.optional(v.string()),
    // active: true now, loaded every turn. past: was true and is part of their history, found with
    // recall. retired: removed (wrong, or the person took it out).
    status: v.union(v.literal('active'), v.literal('past'), v.literal('retired')),
    retiredReason: v.optional(v.string()),
    // A note the person removed stays removed until they bring it up again.
    retiredBy: v.optional(v.union(v.literal('person'), v.literal('reed'))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_profile_id_and_status', ['profileId', 'status'])
    .index('by_profile_id_and_key', ['profileId', 'key'])
    .searchIndex('search_text', { searchField: 'text', filterFields: ['profileId', 'status'] }),
  // The consolidated memory model (docs/plan.md). The legacy tables above and below stay until
  // every profile is migrated (memoryConsolidation.ts); a profile with a personModels row reads
  // and writes these, one without it still reads the legacy tables.
  //
  // Evidence: anything that happened or was observed, outside the structured workout logger
  // (a wakeboarding afternoon told in chat). Correctable: corrections keep the row.
  evidence: defineTable({
    profileId: v.id('profiles'),
    kind: evidenceKind,
    title: v.string(),
    summary: v.string(),
    activityType: v.optional(v.string()),
    observedAt: v.number(),
    durationMinutes: v.optional(v.number()),
    // Activities always carry it; a probe answer has no load.
    perceivedLoad: v.optional(perceivedLoad),
    bodyRegions: v.array(v.string()),
    source: evidenceSource,
    confidence: evidenceConfidence,
    sourceMessageId: v.optional(v.id('reedMessages')),
    sessionId: v.optional(v.id('liveSessions')),
    // corrected: the person changed what Reed recorded (it still counts). removed: it didn't happen.
    status: evidenceStatus,
    correctedNote: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_profile_id_and_observed_at', ['profileId', 'observedAt'])
    .index('by_profile_id_and_status_and_observed_at', ['profileId', 'status', 'observedAt'])
    .index('by_source_message_id', ['sourceMessageId']),
  // Probes: evidence Reed asked for when logs couldn't settle something (a photo to mark up, a
  // quick test, a choice). Created with the reply that asks; answered or dismissed once
  // (docs/state-machines.md). An answer lands as `probe` evidence.
  reedProbes: defineTable({
    profileId: v.id('profiles'),
    sourceMessageId: v.optional(v.id('reedMessages')),
    kind: probeKind,
    prompt: v.string(),
    why: v.optional(v.string()),
    options: v.optional(v.array(v.string())),
    testSpec: v.optional(probeTestSpec),
    status: v.union(v.literal('open'), v.literal('answered'), v.literal('dismissed')),
    responseSummary: v.optional(v.string()),
    evidenceId: v.optional(v.id('evidence')),
    createdAt: v.number(),
    updatedAt: v.number(),
    resolvedAt: v.optional(v.number()),
  })
    .index('by_profile_id_and_created_at', ['profileId', 'createdAt'])
    .index('by_source_message_id', ['sourceMessageId']),
  // Beliefs: what Reed thinks about the person, with confidence. One row per key. Replaces
  // reedMemoryNotes; the person's edits and removals always win over Reed's inferences.
  beliefs: defineTable({
    profileId: v.id('profiles'),
    key: v.string(),
    scope: beliefScope,
    journeySlug: v.optional(v.string()),
    // The note kind it was written as. Keeps the prompt's grouping identical until the prompt
    // rework (M1.4) groups by scope instead.
    kind: v.optional(noteKind),
    statement: v.string(),
    confidence: beliefConfidence,
    evidenceSummary: v.optional(v.string()),
    whatWouldChangeIt: v.optional(v.string()),
    source: beliefSource,
    editedByPerson: v.optional(v.boolean()),
    // Commitment notes: the local day it is due, until commitments get their own table (M3).
    dueOn: v.optional(v.string()),
    until: v.optional(v.string()),
    asOf: v.optional(v.string()),
    status: beliefStatus,
    retiredBy: v.optional(v.union(v.literal('person'), v.literal('reed'))),
    retiredReason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_profile_id_and_status', ['profileId', 'status'])
    .index('by_profile_id_and_key', ['profileId', 'key'])
    .index('by_profile_id_and_scope_and_status', ['profileId', 'scope', 'status'])
    .searchIndex('search_text', { searchField: 'statement', filterFields: ['profileId', 'status'] }),
  // Journeys: the long-running threads of a person's movement life, shown as the Map.
  journeys: defineTable({
    profileId: v.id('profiles'),
    slug: v.string(),
    title: v.string(),
    status: journeyStatus,
    // A focus shift Reed noticed but the person hasn't confirmed: one tap confirms or dismisses.
    proposedStatus: v.optional(journeyStatus),
    proposalReason: v.optional(v.string()),
    beliefLine: v.string(),
    confidence: beliefConfidence,
    limiter: v.optional(v.string()),
    trackingMetric: v.optional(v.string()),
    evidenceSummary: v.optional(v.string()),
    lastEvidenceAt: v.number(),
    editedByPerson: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_profile_id_and_slug', ['profileId', 'slug'])
    .index('by_profile_id_and_status', ['profileId', 'status'])
    .index('by_profile_id_and_updated_at', ['profileId', 'updatedAt']),
  // The person in plain words, always loaded. One row per profile; its existence marks the
  // profile as migrated to the consolidated memory model.
  personModels: defineTable({
    profileId: v.id('profiles'),
    // Reed's picture of them (was the latest reedCoachMentalModels revision).
    summary: v.string(),
    values: v.optional(v.string()),
    howToTalk: v.optional(v.string()),
    constraints: v.optional(v.string()),
    levers: v.optional(v.string()),
    editedByPerson: v.optional(v.boolean()),
    // How many revisions of the picture there have been, legacy ones included.
    sourceRevision: v.number(),
    updatedAt: v.number(),
  }).index('by_profile_id', ['profileId']),
  // Reed's journal: one entry per local day they talked, in his words. Replaces the rolling
  // conversation summary; recent days are in context, older ones are found with recall.
  reedJournalEntries: defineTable({
    profileId: v.id('profiles'),
    day: v.string(),
    text: v.string(),
    sourceThroughAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_profile_id_and_day', ['profileId', 'day'])
    .searchIndex('search_text', { searchField: 'text', filterFields: ['profileId'] }),
  // How the person asked to be coached (Settings → How Reed coaches you). One row per person.
  coachingAgreements: defineTable({
    profileId: v.id('profiles'),
    push: v.number(),
    language: v.union(v.literal('clean'), v.literal('casual'), v.literal('swearing')),
    depth: v.number(),
    warmth: v.number(),
    checkIns: v.number(),
    ownWords: v.optional(v.string()),
    // Consent to strong language and to the hardest push, with the wording version they agreed to.
    swearingConsent: v.optional(v.object({ acceptedAt: v.number(), version: v.string() })),
    relentlessConsent: v.optional(v.object({ acceptedAt: v.number(), version: v.string() })),
    updatedAt: v.number(),
  }).index('by_profile_id', ['profileId']),
  // Every change to the agreement, kept as a record (what changed, when, under which consent).
  coachingAgreementChanges: defineTable({
    profileId: v.id('profiles'),
    at: v.number(),
    before: v.any(),
    after: v.any(),
    consentVersion: v.optional(v.string()),
  }).index('by_profile_id_and_at', ['profileId', 'at']),
  // Work Reed promised to do later (a deep analysis, research). The result is posted to the chat.
  reedEngineJobs: defineTable({
    profileId: v.id('profiles'),
    threadId: v.id('reedThreads'),
    kind: v.union(v.literal('analysis'), v.literal('research')),
    title: v.string(),
    brief: v.string(),
    status: v.union(v.literal('queued'), v.literal('running'), v.literal('done'), v.literal('failed')),
    // While running: when the run is presumed dead and the job is failed by `expireJob`.
    leaseUntil: v.optional(v.number()),
    resultMessageId: v.optional(v.id('reedMessages')),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_profile_id_and_created_at', ['profileId', 'createdAt'])
    .index('by_profile_id_and_status', ['profileId', 'status']),
  reedCoachingMemoryStates: defineTable({
    profileId: v.id('profiles'),
    lastSourceFingerprint: v.string(),
    lastSourceThroughAt: v.number(),
    lastReconciledAt: v.number(),
    lastStatus: v.union(v.literal('completed'), v.literal('failed')),
    error: v.optional(v.string()),
  })
    .index('by_profile_id', ['profileId'])
    .index('by_last_reconciled_at', ['lastReconciledAt']),
  profileInsights: defineTable({
    profileId: v.id('profiles'),
    content: v.string(),
    status: v.union(v.literal('active'), v.literal('stale'), v.literal('failed')),
    staleReason: v.optional(v.string()),
    sourceFingerprint: v.string(),
    sourceChangedAt: v.number(),
    generatedAt: v.number(),
    // Bumped every time the insight is marked stale. A save applies only for the generation that scheduled it.
    generation: v.optional(v.number()),
    modelName: v.string(),
    error: v.optional(v.string()),
  })
    .index('by_profile_id', ['profileId'])
    .index('by_profile_id_and_status', ['profileId', 'status']),
  reedPromptVersions: defineTable({
    key: v.string(),
    content: v.string(),
    status: v.union(v.literal('active'), v.literal('archived')),
    version: v.number(),
    contentHash: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_key_and_status', ['key', 'status'])
    .index('by_key_and_version', ['key', 'version']),
  reedJourneySnapshots: defineTable({
    profileId: v.id('profiles'),
    trigger: v.union(
      v.literal('session_ended'),
      v.literal('session_notes_updated'),
      v.literal('onboarding_updated'),
      v.literal('assessment_updated'),
      v.literal('body_metrics_updated'),
    ),
    version: v.number(),
    createdAt: v.number(),
    fingerprint: v.string(),
    baseline: v.object({
      summary: v.string(),
      topGoals: v.array(v.string()),
      constraints: v.array(v.string()),
      recovery: v.string(),
      trainingAge: v.string(),
      weeklyTarget: v.string(),
      equipment: v.array(v.string()),
      anchorSummary: v.array(v.string()),
    }),
    trajectory: v.object({
      summary: v.string(),
      windowDays: v.number(),
      completedSessions: v.number(),
      activeDays: v.number(),
      topExercises: v.array(v.string()),
      recordHighlights: v.array(v.string()),
      bodyweightDeltaKg: v.union(v.number(), v.null()),
    }),
    currentState: v.object({
      summary: v.string(),
      windowDays: v.number(),
      recentSessions: v.number(),
      recentSetCount: v.number(),
      recentWorkFocus: v.array(v.string()),
      latestSessionAt: v.union(v.number(), v.null()),
      latestSessionSummary: v.union(v.string(), v.null()),
    }),
    profileContext: v.object({
      onboardingContext: v.string(),
      identity: v.object({ displayName: v.union(v.string(), v.null()), genderIdentity: v.union(v.string(), v.null()) }),
      body: v.object({ bodyFatPercent: v.union(v.number(), v.null()), bodyType: v.union(v.string(), v.null()), heightCm: v.number(), restingHeartRate: v.union(v.number(), v.null()), skeletalMuscleMassKg: v.union(v.number(), v.null()), weightKg: v.union(v.number(), v.null()) }),
    }),
    watchouts: v.array(v.string()),
    // Older snapshots stored unmeasured scores. New snapshots omit them; the coach reads renderedContext.
    signals: v.optional(v.object({
      consistency: v.object({
        value: v.number(),
        trend: v.union(v.literal('up'), v.literal('flat'), v.literal('down')),
        confidence: v.union(v.literal('low'), v.literal('medium'), v.literal('high')),
        windowDays: v.number(),
        evidenceCount: v.number(),
        lastMaterialChangeAt: v.union(v.number(), v.null()),
      }),
      progression: v.object({
        value: v.number(),
        trend: v.union(v.literal('up'), v.literal('flat'), v.literal('down')),
        confidence: v.union(v.literal('low'), v.literal('medium'), v.literal('high')),
        windowDays: v.number(),
        evidenceCount: v.number(),
        lastMaterialChangeAt: v.union(v.number(), v.null()),
      }),
      workload: v.object({
        value: v.number(),
        trend: v.union(v.literal('up'), v.literal('flat'), v.literal('down')),
        confidence: v.union(v.literal('low'), v.literal('medium'), v.literal('high')),
        windowDays: v.number(),
        evidenceCount: v.number(),
        lastMaterialChangeAt: v.union(v.number(), v.null()),
      }),
      goalAlignment: v.object({
        value: v.number(),
        trend: v.union(v.literal('up'), v.literal('flat'), v.literal('down')),
        confidence: v.union(v.literal('low'), v.literal('medium'), v.literal('high')),
        windowDays: v.number(),
        evidenceCount: v.number(),
        lastMaterialChangeAt: v.union(v.number(), v.null()),
      }),
      recoveryRisk: v.object({
        value: v.number(),
        trend: v.union(v.literal('up'), v.literal('flat'), v.literal('down')),
        confidence: v.union(v.literal('low'), v.literal('medium'), v.literal('high')),
        windowDays: v.number(),
        evidenceCount: v.number(),
        lastMaterialChangeAt: v.union(v.number(), v.null()),
      }),
    })),
    renderedContext: v.string(),
  })
    .index('by_profile_id_and_created_at', ['profileId', 'createdAt']),
  notificationDevices: defineTable({
    appVersion: v.optional(v.string()),
    authUserId: v.string(),
    clientInstallId: v.string(),
    disabledAt: v.optional(v.number()),
    disableReason: v.optional(v.union(
      v.literal('device_not_registered'),
      v.literal('logout'),
      v.literal('permission_denied'),
      v.literal('replaced'),
      v.literal('user_disabled'),
    )),
    enabled: v.boolean(),
    expoPushToken: v.string(),
    lastRegisteredAt: v.number(),
    lastSeenAt: v.number(),
    platform: v.union(v.literal('android'), v.literal('ios')),
    profileId: v.id('profiles'),
  })
    .index('by_expo_push_token', ['expoPushToken'])
    .index('by_profile_id', ['profileId'])
    .index('by_profile_id_and_enabled', ['profileId', 'enabled'])
    .index('by_profile_id_and_client_install_id', ['profileId', 'clientInstallId']),
  notificationPreferences: defineTable({
    coachCatchups: v.boolean(),
    digests: v.boolean(),
    enabled: v.boolean(),
    maxPerDay: v.number(),
    minGapMinutes: v.number(),
    profileId: v.id('profiles'),
    quietHoursEnd: v.optional(v.string()),
    quietHoursStart: v.optional(v.string()),
    reminders: v.boolean(),
    rewards: v.boolean(),
    timeZone: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index('by_profile_id', ['profileId']),
  notificationIntents: defineTable({
    attemptCount: v.number(),
    body: v.string(),
    createdAt: v.number(),
    createdBy: v.string(),
    data: v.record(v.string(), v.string()),
    dedupeKey: v.string(),
    expiresAt: v.optional(v.number()),
    failureReason: v.optional(v.string()),
    kind: v.union(
      v.literal('coach_catchup'),
      v.literal('digest'),
      v.literal('reminder'),
      v.literal('reward'),
      v.literal('system'),
    ),
    lastAttemptAt: v.optional(v.number()),
    priority: v.union(v.literal('high'), v.literal('low'), v.literal('normal')),
    profileId: v.id('profiles'),
    scheduledFor: v.number(),
    skipReason: v.optional(v.string()),
    status: v.union(
      v.literal('cancelled'),
      v.literal('failed'),
      v.literal('pending'),
      v.literal('sending'),
      v.literal('sent'),
      v.literal('skipped'),
    ),
    title: v.string(),
    updatedAt: v.number(),
  })
    .index('by_profile_id_and_created_at', ['profileId', 'createdAt'])
    .index('by_profile_id_and_dedupe_key', ['profileId', 'dedupeKey'])
    .index('by_status_and_scheduled_for', ['status', 'scheduledFor']),
  notificationDeliveries: defineTable({
    deviceId: v.id('notificationDevices'),
    error: v.optional(v.string()),
    expoPushToken: v.string(),
    expoTicketId: v.optional(v.string()),
    intentId: v.id('notificationIntents'),
    profileId: v.id('profiles'),
    receiptCheckedAt: v.optional(v.number()),
    sentAt: v.number(),
    status: v.union(
      v.literal('receipt_error'),
      v.literal('receipt_ok'),
      v.literal('ticket_error'),
      v.literal('ticket_ok'),
    ),
  })
    .index('by_expo_ticket_id', ['expoTicketId'])
    .index('by_intent_id', ['intentId'])
    .index('by_profile_id_and_status_and_sent_at', ['profileId', 'status', 'sentAt'])
    .index('by_status_and_sent_at', ['status', 'sentAt']),
  outboundMessages: defineTable({
    body: v.optional(v.string()),
    cancelledAt: v.optional(v.number()),
    channels: v.object({
      push: v.boolean(),
      reedChat: v.boolean(),
    }),
    chatMessageText: v.optional(v.string()),
    claimedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    data: v.record(v.string(), v.string()),
    dedupeKey: v.string(),
    expiresAt: v.optional(v.number()),
    failureReason: v.optional(v.string()),
    kind: v.string(),
    notificationKind: v.optional(v.union(
      v.literal('coach_catchup'),
      v.literal('digest'),
      v.literal('reminder'),
      v.literal('reward'),
      v.literal('system'),
    )),
    notificationIntentId: v.optional(v.id('notificationIntents')),
    priority: v.union(v.literal('high'), v.literal('low'), v.literal('normal')),
    profileId: v.id('profiles'),
    reedMessageId: v.optional(v.id('reedMessages')),
    scheduledFor: v.number(),
    source: v.string(),
    status: v.union(
      v.literal('cancelled'),
      v.literal('failed'),
      v.literal('pending'),
      v.literal('sending'),
      v.literal('sent'),
      v.literal('skipped'),
    ),
    title: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index('by_profile_id_and_created_at', ['profileId', 'createdAt'])
    .index('by_profile_id_and_dedupe_key', ['profileId', 'dedupeKey'])
    .index('by_status_and_scheduled_for', ['status', 'scheduledFor']),
  // Retired: the 3/7/10-day check-in poll, replaced by speakingBudgets. Kept until dev rows are cleared.
  outreachStates: defineTable({
    claimedAt: v.optional(v.number()),
    error: v.optional(v.string()),
    lastOutreachAt: v.optional(v.number()),
    lastReviewedAt: v.optional(v.number()),
    nextReviewAt: v.number(),
    profileId: v.id('profiles'),
    status: v.union(v.literal('active'), v.literal('processing'), v.literal('paused')),
    updatedAt: v.number(),
  })
    .index('by_next_review_at', ['status', 'nextReviewAt'])
    .index('by_profile_id', ['profileId']),
  speakingBudgets: speakingBudgetsTable,
  speakingCandidates: speakingCandidatesTable,
  // Bounded commitments and challenges (docs/state-machines.md §18).
  commitments: commitmentsTable,
});
