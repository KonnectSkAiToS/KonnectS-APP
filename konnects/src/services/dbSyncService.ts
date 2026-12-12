import { saveOfflineSyncItem, removeOfflineSyncItem, clearOfflineSyncQueue, getOfflineSyncQueue } from '../utils/indexedDB';

export interface SyncLog {
  id: string; timestamp: string; collection: string; docId: string;
  action: 'ADDED' | 'MODIFIED' | 'DELETED' | 'MIGRATED';
  payloadSummary: string; firebaseStatus: 'success' | 'failed' | 'idle'; errorMessage?: string;
}
export const syncLogsQueue: SyncLog[] = [];
const MAX_LOGS = 120;
const subscribers = new Set<() => void>();
export function subscribeToSyncLogs(callback: () => void) { subscribers.add(callback); return () => subscribers.delete(callback); }
function notify() { subscribers.forEach(cb => cb()); if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('sync-updated')); }
export function logSyncEvent(collection: string, docId: string, action: SyncLog['action'], payloadSummary: string, status: SyncLog['firebaseStatus'], legacyStatusOrError?: string, error?: string) {
 const log: SyncLog = { id: 'sync-' + Date.now() + '-' + Math.random().toString(36).slice(2), timestamp: new Date().toLocaleTimeString(), collection, docId, action, payloadSummary, firebaseStatus: status, errorMessage: error || (legacyStatusOrError && !['success','failed','simulated'].includes(legacyStatusOrError) ? legacyStatusOrError : undefined) };
 syncLogsQueue.unshift(log); if (syncLogsQueue.length > MAX_LOGS) syncLogsQueue.pop(); notify();
}
export function startRealtimeDbSync() { return () => {}; }
export async function runFullBatchMigration() { throw new Error('Data is stored in Firebase Firestore; no external database migration is required.'); }
export interface OfflineSyncItem { id: string; table: string; action: 'UPSERT' | 'DELETE'; payload: any; timestamp: number; }
export const offlineSyncQueue: OfflineSyncItem[] = [];
if (typeof window !== 'undefined') getOfflineSyncQueue().then(items => { for (const item of items || []) if (!offlineSyncQueue.some(existing => existing.id === item.id)) offlineSyncQueue.push(item); window.dispatchEvent(new Event('offline-queue-updated')); }).catch(err => console.error('[dbSyncService] Queue initialization failed:', err));
export function queueOfflineSync(id: string, table: string, action: 'UPSERT' | 'DELETE', payload: any) { const item = { id, table, action, payload, timestamp: Date.now() }; offlineSyncQueue.push(item); saveOfflineSyncItem(item); logSyncEvent(table, id, action === 'UPSERT' ? 'ADDED' : 'DELETED', 'Queued offline', 'idle'); window.dispatchEvent(new Event('offline-queue-updated')); return item; }
export function clearOfflineQueue() { offlineSyncQueue.length = 0; clearOfflineSyncQueue(); window.dispatchEvent(new Event('offline-queue-updated')); }
export function resolveConflict(localRecord: any, remoteRecord: any): { resolved: any; source: 'local' | 'remote' } { const time = (v: any) => typeof v === 'string' ? new Date(v).getTime() : Number(v || 0); return time(localRecord?.updated_at || localRecord?.created_at) >= time(remoteRecord?.updated_at || remoteRecord?.created_at) ? { resolved: localRecord, source: 'local' } : { resolved: remoteRecord, source: 'remote' }; }
