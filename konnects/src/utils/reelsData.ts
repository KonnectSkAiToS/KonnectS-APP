/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { WorkerReel } from '../types/reels';

export const INITIAL_WORKER_REELS: any[] = [];

const STORAGE_KEY = 'konnects_worker_reels_v1';

export function getStoredLocalReels(): WorkerReel[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Failed to read local reels:', err);
  }
  return INITIAL_WORKER_REELS;
}

export function saveStoredLocalReels(reels: WorkerReel[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(reels));
  } catch (err) {
    console.warn('Failed to save local reels:', err);
  }
}

export function addLocalReel(newReel: WorkerReel): WorkerReel[] {
  const current = getStoredLocalReels();
  const updated = [newReel, ...current];
  saveStoredLocalReels(updated);
  return updated;
}
