import { serverTimestamp } from 'firebase/firestore';

// A portfolio item the rules accept: SW11 district, one photo in the owner's
// own Storage folder. Tests spread overrides on top of it.
export const photo = (workerId: string, itemId: string, n = 0) => ({
  path: `portfolio/${workerId}/${itemId}/${n}.jpg`,
  url: `https://firebasestorage.googleapis.com/v0/b/demo/o/portfolio%2F${workerId}%2F${itemId}%2F${n}.jpg?alt=media&token=t`,
});

export const validItem = (workerId: string, itemId: string, extra: Record<string, unknown> = {}) => ({
  workerId,
  trade: 'plumbing',
  title: 'New bathroom suite',
  caption: 'Full refit in two days.',
  photos: [photo(workerId, itemId)],
  area: 'SW11, Wandsworth',
  outcode: 'SW11',
  geohash5: 'gcpuu',
  geo4: 'gcpu',
  geo3: 'gcp',
  status: 'live',
  createdAt: serverTimestamp(),
  ...extra,
});
