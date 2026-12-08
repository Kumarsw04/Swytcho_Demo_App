
export type TestUserId =
  | 'user1'
  | 'user2'
  | 'user3'
  | 'user4'
  | 'user5'
  | 'user6';

const STORAGE_BASE =
  'https://xbzwguhajnisyjpdefmi.supabase.co/storage/v1/object/public/swytcho-models';

const MODEL_PACKS: Record<TestUserId, string> = {
  user1: 'house_001.modelpack',
  user2: 'house_002.modelpack',
  user3: 'house_003.modelpack',
  user4: 'house_004.modelpack',
  user5: 'house_005.modelpack',
  user6: 'house_006.modelpack',
};

export function getModelPackUrl(userId: TestUserId): string {
  if (userId === 'user2') {
    return 'asset:modelpacks/house_002_visible_wires.modelpack';
  }
  return `${STORAGE_BASE}/${MODEL_PACKS[userId]}`;
}
