import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';

export type OnboardingRole =
  | 'service_provider'
  | 'community_member';

export interface OnboardingChoices {
  neighborhoodName: string;
  radiusKm: number;
}

export async function saveOnboarding(
  choices: OnboardingChoices,
): Promise<void> {
  const user = auth.currentUser;

  if (!user || user.isAnonymous) {
    throw new Error('Please sign in to save your onboarding choices.');
  }

  const name = choices.neighborhoodName.trim();

  if (!name || name.length > 100) {
    throw new Error('Enter a neighborhood name between 1 and 100 characters.');
  }

  if (
    !Number.isFinite(choices.radiusKm) ||
    choices.radiusKm < 1 ||
    choices.radiusKm > 50
  ) {
    throw new Error('Choose a radius between 1 and 50 kilometres.');
  }

  await user.getIdToken(true);
  await updateDoc(doc(db, 'users', user.uid), {
    neighborhood: {
      name,
      radiusKm: choices.radiusKm,
    },
    onboardingRole: 'community_member',
    hasCompletedOnboarding: true,
    updatedAt: serverTimestamp(),
  });
}