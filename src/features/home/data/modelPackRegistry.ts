
export type TestUserId =
  | 'user1'
  | 'user2'
  | 'user3'
  | 'user4'
  | 'user5'
  | 'user6'
  | 'user7'
  | 'user8'
  | 'user9'
  | 'user10';

const STORAGE_BASE =
  'https://xbzwguhajnisyjpdefmi.supabase.co/storage/v1/object/public/swytcho-models';

/**
 * Increase this version whenever ModelPacks
 * are replaced in Supabase using the same filenames.
 *
 * This prevents Android from loading previously
 * cached ModelPack archives.
 */
const MODEL_PACK_VERSION = 'electrical-v2';

/**
 * The original six electrical models and the geometry-only flat are hosted in Supabase.
 */
const MODEL_PACKS: Record<TestUserId, string> = {
  user1: 'house_001.modelpack',
  user2: 'house_002.modelpack',
  user3: 'house_003.modelpack',
  user4: 'house_004.modelpack',
  user5: 'house_005.modelpack',
  user6: 'house_006.modelpack',
  user7: 'house_007_v3.modelpack',
  user8: 'house_007_placement_v21.modelpack',
  user9: 'house_007_v3.modelpack',
  user10: 'house_007_universal_v23.modelpack',
};

/**
 * Returns the selected user's ModelPack URL.
 *
 * All buildings use the same universal engine.
 * The fixed cacheNonce creates a new cache key
 * without forcing downloads on every render.
 */
export function getModelPackUrl(
  userId: TestUserId,
): string {
  const fileName = MODEL_PACKS[userId];
  // Do not invalidate the six previously cached electrical ModelPacks.
  const cacheVersion = userId === 'user10' ? 'universal-v23' : userId === 'user8'
    ? 'flat-placement-v21'
    : (userId === 'user7' || userId === 'user9') ? 'flat-v19c2' : MODEL_PACK_VERSION;

  return (
    `${STORAGE_BASE}/${fileName}` +
    `?cacheNonce=${cacheVersion}`
  );
}
