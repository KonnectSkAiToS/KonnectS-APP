/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { WorkerPost, WorkPhotoItem } from '../types/reels';

export const INITIAL_WORKER_POSTS: any[] = [];

export const INITIAL_WORK_PHOTOS: any[] = [];

const POSTS_STORAGE_KEY = 'konnects_worker_posts_v1';
const PHOTOS_STORAGE_KEY = 'konnects_work_photos_v1';

export function getStoredLocalPosts(): WorkerPost[] {
  try {
    const raw = localStorage.getItem(POSTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Failed to read local posts:', err);
  }
  return INITIAL_WORKER_POSTS;
}

export function saveStoredLocalPosts(posts: WorkerPost[]) {
  try {
    localStorage.setItem(POSTS_STORAGE_KEY, JSON.stringify(posts));
  } catch (err) {
    console.warn('Failed to save local posts:', err);
  }
}

export function addLocalPost(newPost: WorkerPost): WorkerPost[] {
  const current = getStoredLocalPosts();
  const updated = [newPost, ...current];
  saveStoredLocalPosts(updated);
  return updated;
}

export function getStoredLocalPhotos(): WorkPhotoItem[] {
  try {
    const raw = localStorage.getItem(PHOTOS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Failed to read local photos:', err);
  }
  return INITIAL_WORK_PHOTOS;
}

export function saveStoredLocalPhotos(photos: WorkPhotoItem[]) {
  try {
    localStorage.setItem(PHOTOS_STORAGE_KEY, JSON.stringify(photos));
  } catch (err) {
    console.warn('Failed to save local photos:', err);
  }
}

export function addLocalPhoto(newPhoto: WorkPhotoItem): WorkPhotoItem[] {
  const current = getStoredLocalPhotos();
  const updated = [newPhoto, ...current];
  saveStoredLocalPhotos(updated);
  return updated;
}
