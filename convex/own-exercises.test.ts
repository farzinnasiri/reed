/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { ownExerciseKinds, ownExerciseMuscles, type OwnExercise } from '../domains/workout/own-exercises';
import { resolveWeeklyMuscleGroups } from '../domains/workout/weekly-muscle-stats';
import { findExercise } from './reedTrainingContext';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const shrug: OwnExercise = { exerciseId: 'own-1', kind: 'weight', muscle: 'traps', name: '  Zercher   Shrug ' };

async function people() {
  const t = convexTest(schema, modules);
  const person = async (name: string) => {
    const email = `${name}@example.test`;
    const profileId = await t.run(ctx => ctx.db.insert('profiles', { authUserId: `test|${name}`, email, timeZone: 'UTC', updatedAt: 1 }));
    return { profileId, viewer: t.withIdentity({ email, tokenIdentifier: `test|${name}` }) };
  };
  return { me: await person('me'), other: await person('other'), t };
}

test('an exercise someone made can be logged by the id the phone gave it, and stays theirs', async () => {
  const { me, other, t } = await people();
  const id = (await me.viewer.mutation(api.liveSessions.saveOwnExercise, shrug)) as Id<'exerciseCatalog'>;
  expect(await me.viewer.query(api.exerciseCatalog.getPickerState, {})).toMatchObject({ own: [{ _id: id, isOwn: true, name: 'Zercher Shrug', recipeKey: 'standard_load' }] });
  await me.viewer.mutation(api.liveSessions.addExercises, { clientIds: ['e'], exerciseCatalogIds: ['own-1'] });
  await me.viewer.mutation(api.liveSessions.logSet, { metrics: { load: 80, reps: 10, rpe: 8 }, sessionExerciseId: 'e', warmup: false });
  expect((await me.viewer.query(api.liveSessions.getCurrent, {})).workout).toMatchObject({ exercises: [{ exerciseCatalogId: id, exerciseName: 'Zercher Shrug' }], sets: [{}] });

  expect(await other.viewer.query(api.exerciseCatalog.getPickerState, {})).toMatchObject({ own: [] });
  expect(await me.viewer.query(api.exerciseCatalog.listForPicker, {})).toEqual([]);
  await expect(other.viewer.mutation(api.liveSessions.addExercises, { exerciseCatalogIds: [id] })).rejects.toThrow();
  await expect(other.viewer.mutation(api.liveSessions.addExercises, { exerciseCatalogIds: ['own-1'] })).rejects.toThrow();
  await expect(other.viewer.mutation(api.liveSessions.saveOwnExercise, { ...shrug, name: 'Mine now' })).rejects.toThrow();
  expect(await t.run(async ctx => [await findExercise(ctx, 'zercher shrug', me.profileId), await findExercise(ctx, 'zercher shrug', other.profileId)].map(row => row?.name ?? null))).toEqual(['Zercher Shrug', null]);
});

test('renaming one renames it in workouts too; deleting it keeps them', async () => {
  const { me } = await people();
  await me.viewer.mutation(api.liveSessions.saveOwnExercise, shrug);
  await me.viewer.mutation(api.liveSessions.addExercises, { clientIds: ['e'], exerciseCatalogIds: ['own-1'] });
  await me.viewer.mutation(api.liveSessions.saveOwnExercise, { ...shrug, muscle: 'upper back', name: 'Barbell Shrug' });
  await expect(me.viewer.mutation(api.liveSessions.saveOwnExercise, { ...shrug, kind: 'reps' })).rejects.toThrow('cannot change');
  await expect(me.viewer.mutation(api.liveSessions.saveOwnExercise, { ...shrug, name: ' ' })).rejects.toThrow('name');
  await me.viewer.mutation(api.liveSessions.deleteOwnExercise, { exerciseId: 'own-1' });
  expect((await me.viewer.query(api.exerciseCatalog.getPickerState, {})).own).toEqual([]);
  expect((await me.viewer.query(api.liveSessions.getCurrent, {})).workout).toMatchObject({ exercises: [{ exerciseName: 'Barbell Shrug' }] });
});

test('every kind can be logged and every muscle counts as one the week shows', async () => {
  const { me } = await people();
  for (const { counts, value } of ownExerciseKinds) {
    await me.viewer.mutation(api.liveSessions.saveOwnExercise, { exerciseId: `own-${value}`, kind: value, muscle: null, name: value, ...(counts ? { unit: 'laps' } : {}) });
  }
  expect((await me.viewer.query(api.exerciseCatalog.getPickerState, {})).own.map(exercise => exercise.recipeKey).sort()).toEqual([
    'bodyweight_reps', 'cardio_manual_distance_time_rpe', 'cardio_manual_duration_rpe', 'count', 'count_time', 'hold',
    'mobility_duration_intensity', 'standard_load', 'unilateral_duration_rpe_pair', 'unilateral_reps_pair', 'weighted_hold',
  ]);
  for (const { value } of ownExerciseMuscles) {
    expect(resolveWeeklyMuscleGroups({ isCardio: false, mainMuscleGroups: [value] }), value).not.toContain('other');
  }
  for (const { label, value } of ownExerciseMuscles) {
    await me.viewer.mutation(api.liveSessions.saveOwnExercise, { exerciseId: `muscle-${value}`, kind: 'weight', muscle: value, name: label });
  }
  const unplaced = (await me.viewer.query(api.exerciseCatalog.getPickerState, {})).own.filter(exercise => exercise.exerciseId.startsWith('muscle-') && exercise.primaryFocusAreas.includes('full-body'));
  expect(unplaced.map(exercise => exercise.name)).toEqual([]);
});
