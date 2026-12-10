import type { RecipeKey } from './recipes';

/** A sport or class: how long and how hard, with distance where people measure it. */
export type Sport = { aliases: string[]; distance?: true; family: string; mobility?: true; name: string; outdoor?: true };

const racket = (name: string, ...aliases: string[]): Sport => ({ aliases, family: 'racket-sport', name });
const team = (name: string, ...aliases: string[]): Sport => ({ aliases, family: 'team-sport', name });
const climbing = (name: string, ...aliases: string[]): Sport => ({ aliases, family: 'climbing', name });
const dance = (name: string, ...aliases: string[]): Sport => ({ aliases: ['dancing', ...aliases], family: 'dance', name });
const combat = (name: string, ...aliases: string[]): Sport => ({ aliases: ['martial arts', ...aliases], family: 'combat-sport', name });
const outdoor = (name: string, ...aliases: string[]): Sport => ({ aliases, family: 'outdoor-sport', name, outdoor: true });
const trip = (name: string, ...aliases: string[]): Sport => ({ ...outdoor(name, ...aliases), distance: true });
const fitnessClass = (name: string, ...aliases: string[]): Sport => ({ aliases: ['class', ...aliases], family: 'class', name });
const mindBody = (name: string, ...aliases: string[]): Sport => ({ aliases: ['class', ...aliases], family: 'mind-body', mobility: true, name });

export const SPORTS: Sport[] = [
  racket('Tennis'), racket('Padel', 'paddle tennis'), racket('Badminton'), racket('Squash'), racket('Table Tennis', 'ping pong'), racket('Pickleball'),
  team('Football', 'soccer', 'calcio', 'futsal', 'calcetto', 'five a side'), team('Basketball'), team('Volleyball', 'beach volleyball'), team('Rugby'),
  team('American Football', 'flag football'), team('Hockey', 'ice hockey', 'field hockey'), team('Handball'), team('Baseball', 'softball'), team('Cricket'),
  team('Water Polo'), team('Ultimate Frisbee', 'ultimate'), team('Golf'),
  climbing('Bouldering'), climbing('Rock Climbing', 'climbing', 'sport climbing', 'top rope', 'lead climbing'), climbing('Via Ferrata'),
  dance('Dance', 'dance class'), dance('Salsa', 'latin'), dance('Bachata', 'latin'), dance('Hip-Hop', 'hip hop', 'street dance'), dance('Ballet'),
  dance('Zumba'), dance('Pole Dance', 'pole fitness'), dance('Tango'), dance('Swing Dance', 'lindy hop'),
  combat('Boxing'), combat('Kickboxing', 'k1'), combat('Muay Thai', 'thai boxing'), combat('Brazilian Jiu-Jitsu', 'bjj', 'jiu jitsu', 'grappling'),
  combat('Judo'), combat('Karate'), combat('Taekwondo'), combat('Wrestling'), combat('MMA', 'mixed martial arts'), combat('Martial Arts'), combat('Fencing'), combat('Capoeira'),
  outdoor('Skiing', 'alpine skiing', 'downhill skiing'), outdoor('Snowboarding', 'snowboard'), trip('Cross-Country Skiing', 'nordic skiing'), trip('Ski Touring', 'backcountry skiing'),
  trip('Snowshoeing'), outdoor('Surfing', 'surf'), outdoor('Windsurfing'), outdoor('Kitesurfing', 'kiteboarding'), outdoor('Wakeboarding', 'waterskiing', 'water ski'),
  outdoor('Sailing'), trip('Kayaking', 'kayak', 'canoe', 'canoeing'), trip('Rowing', 'rowing on water', 'crew'), trip('Paddleboarding', 'sup', 'stand up paddle'), trip('Open Water Swim', 'open water swimming'),
  outdoor('Scuba Diving', 'diving', 'snorkeling', 'freediving'), outdoor('Skateboarding', 'skate'), outdoor('Ice Skating'), outdoor('Inline Skating', 'rollerblading', 'roller skating'),
  trip('Mountain Biking', 'mtb', 'mountain bike'), trip('Trail Running', 'trail run'), outdoor('Horse Riding', 'horseback riding', 'equestrian'), outdoor('Parkour', 'freerunning'),
  mindBody('Yoga', 'vinyasa', 'hatha', 'ashtanga', 'yin'), mindBody('Hot Yoga', 'bikram'), mindBody('Pilates', 'reformer', 'reformer pilates'), mindBody('Tai Chi', 'qigong'),
  fitnessClass('HIIT', 'interval training'), fitnessClass('Circuit Training', 'bootcamp'), fitnessClass('CrossFit', 'wod'), fitnessClass('Hyrox'),
  fitnessClass('Spinning', 'indoor cycling', 'spin'), fitnessClass('Aerobics', 'step aerobics'), fitnessClass('Aqua Aerobics', 'aquagym', 'water aerobics'), fitnessClass('Gymnastics'), fitnessClass('Trampolining', 'trampoline'),
];

export function sportCatalogRow(sport: Sport) {
  const recipeKey: RecipeKey = sport.distance ? 'cardio_manual_distance_time_rpe' : 'cardio_manual_duration_rpe';
  const exerciseId = `sport-${sport.name.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  return {
    aliases: sport.aliases,
    canonicalFamily: sport.family,
    contextTags: [sport.outdoor ? 'outdoor' : 'sport'],
    discoveryTags: ['sport'],
    equipment: ['none'],
    exerciseClass: 'cardio-manual',
    exerciseId,
    isCardio: true,
    isHold: false,
    isSupportedInLiveSession: true,
    jointsEmphasized: [],
    laterality: 'bilateral',
    loadType: 'none',
    mainMuscleGroups: ['cardiorespiratory system'],
    movementPatterns: [],
    name: sport.name,
    primaryModality: 'cardio',
    rawMetricRecipe: sport.distance ? 'distance+time+rpe' : 'duration+rpe',
    recipeKey,
    searchText: [sport.name, sport.name.replace(/-/g, ' '), ...sport.aliases, sport.family.replace(/-/g, ' '), 'sport'].join(' ').toLowerCase(),
    secondaryMuscleGroups: [],
    skillTags: [],
    supportsLiveTracking: false,
    usesBodyweight: false,
    ...(sport.mobility ? { primaryFocusAreas: ['mobility'] } : {}),
  };
}
