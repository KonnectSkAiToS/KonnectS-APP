/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { db } from '../lib/firebase';
import { collection, query, where, onSnapshot } from 'firebase/firestore';

export interface NotificationItem {
  id: string;
  type: 'order' | 'like' | 'discount' | 'launch' | 'search' | 'info' | 'booking' | 'ride';
  title: string;
  message: string;
  timestamp: string;
  isRead: boolean;
}

const STORAGE_KEY = 'urbanNet_notifications';

export const getNotifications = (): NotificationItem[] => {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    return data ? JSON.parse(data) : [];
  } catch (e) {
    console.error('Error reading notifications', e);
    return [];
  }
};

export const saveNotifications = (notifs: NotificationItem[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notifs));
    // Trigger custom event so other components receive realtime notifications
    window.dispatchEvent(new CustomEvent('urbanNet_notifications_updated', { detail: notifs }));
  } catch (e) {
    console.error('Error saving notifications', e);
  }
};

export const getSnoozeUntil = (): number => {
  try {
    const val = localStorage.getItem('urbanNet_notifications_snoozed_until');
    return val ? parseInt(val, 10) : 0;
  } catch (e) {
    return 0;
  }
};

export const snoozeNotifications = (minutes: number) => {
  try {
    const until = Date.now() + minutes * 60 * 1000;
    localStorage.setItem('urbanNet_notifications_snoozed_until', until.toString());
    window.dispatchEvent(new CustomEvent('urbanNet_notifications_snoozed', { detail: { until, minutes } }));
  } catch (e) {
    console.error('Error snoozing notifications', e);
  }
};

export const isSnoozed = (): boolean => {
  return Date.now() < getSnoozeUntil();
};

export const addNotification = (
  type: NotificationItem['type'],
  title: string,
  message: string
) => {
  if (isSnoozed()) {
    console.log('[NotificationService] Blocked notification due to active alert snooze');
    return null;
  }

  // Smart Filters active check: block categories during active Do Not Disturb (DND)
  const dndEnabled = localStorage.getItem('dnd_enabled') === 'true';
  if (dndEnabled) {
    const mutedRaw = localStorage.getItem('dnd_muted_categories') || '';
    const mutedCats = mutedRaw.split(',').map(s => s.trim());
    
    const isRide = type === 'ride' || type === 'booking';
    const isMarketplace = type === 'order' || type === 'like' || type === 'discount' || type === 'launch' || type === 'search';

    if (isRide && mutedCats.includes('Rides')) {
      console.log(`[NotificationService] Muted '${type}' notification due to active DND muted rides setting.`);
      return null;
    }
    if (isMarketplace && mutedCats.includes('Marketplace')) {
      console.log(`[NotificationService] Muted '${type}' notification due to active DND muted marketplace setting.`);
      return null;
    }
  }

  const current = getNotifications();
  const newItem: NotificationItem = {
    id: 'notif-' + Date.now() + '-' + Math.random().toString(36).substring(4),
    type,
    title,
    message,
    timestamp: 'Just now',
    isRead: false
  };
  saveNotifications([newItem, ...current]);
  
  // Also dispatch a browser native notification pop-up alert or simulated toast
  const isPushEnabled = localStorage.getItem('konnects_push_notifications_enabled') !== 'false';
  const isRideOrChat = type === 'ride' || type === 'booking';
  if (isPushEnabled || !isRideOrChat) {
    window.dispatchEvent(new CustomEvent('urbanNet_new_notification', { detail: newItem }));
  }
  return newItem;
};

// Listen to booking status changes in Firestore for a given user UID
export const startBookingNotificationListener = (userId: string) => {
  const q = query(collection(db, 'bookings'), where('customerId', '==', userId));
  
  // Track known booking statuses to detect changes
  const statusCache: Record<string, string> = {};
  let isFirstLoad = true;

  const unsubscribe = onSnapshot(q, (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      const data = change.doc.data();
      const bookingId = change.doc.id;
      const serviceType = data.serviceType || 'Service';
      const status = data.status || 'pending';

      if (change.type === 'added') {
        statusCache[bookingId] = status;
        if (!isFirstLoad) {
          addNotification(
            'booking',
            'Booking Requested',
            `Your request for ${serviceType} has been successfully submitted to London providers.`
          );
        }
      } else if (change.type === 'modified') {
        const oldStatus = statusCache[bookingId];
        if (oldStatus !== status) {
          statusCache[bookingId] = status;
          
          let title = 'Booking Update';
          let message = `Your booking for ${serviceType} status changed to ${status}.`;

          if (status === 'accepted') {
            title = 'Service Verified & Confirmed';
            message = `An expert provider has accepted your ${serviceType} request. We are preparing logistics!`;
          } else if (status === 'work_done') {
            title = 'Is the job done?';
            message = `Your worker says the ${serviceType} job is finished. Confirm it on Home, then you can leave a review.`;
          } else if (status === 'completed') {
            title = 'Job confirmed';
            message = `Thanks for confirming the ${serviceType} job. You can leave a review from Home.`;
          } else if (status === 'cancelled') {
            title = 'Booking Cancelled';
            message = `Your request for ${serviceType} was cancelled. Try matching with another professional.`;
          }

          addNotification('booking', title, message);
        }
      }
    });
    isFirstLoad = false;
  }, (err) => {
    console.warn('Silent ignore firestore notification subscribe error', err);
  });

  return unsubscribe;
};

// Tell the customer when a worker asks to show photos of one of their jobs (docs/SHOWCASE_SPEC.md, phase 3).
export const startJobPhotoNotificationListener = (userId: string) => {
  const q = query(collection(db, 'portfolio_items'), where('customerId', '==', userId), where('status', '==', 'pending_consent'));
  const known = new Set<string>();
  let isFirstLoad = true;
  const unsubscribe = onSnapshot(q, (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      if (change.type !== 'added' || known.has(change.doc.id)) return;
      known.add(change.doc.id);
      if (!isFirstLoad) {
        addNotification('booking', 'Photos of your job', 'A worker would like to show photos of a job they did for you. Nothing is published unless you approve it on Home.');
      }
    });
    isFirstLoad = false;
  }, (err) => {
    console.warn('Job photo notification listener failed', err);
  });
  return unsubscribe;
};

export interface ScheduledRide {
  id: string;
  destination: string;
  pickup: string;
  scheduledTime: number; // timestamp in MS
  notified: boolean;
}

// Reminder for rides the user saved on this device. Rides are not live
// yet, so this only reminds them of the time they saved — it does not
// book a driver or estimate traffic.
export const checkScheduledRides = () => {
  try {
    const raw = localStorage.getItem('konnects_scheduled_rides');
    if (!raw) return;
    const rides: ScheduledRide[] = JSON.parse(raw);
    const now = Date.now();
    let updated = false;

    const modifiedRides = rides.map((ride) => {
      if (ride.notified) return ride;
      const diffMins = (ride.scheduledTime - now) / 60000;
      if (diffMins > 0 && diffMins <= 30) {
        addNotification('ride', 'Saved ride reminder',
          `You saved a ride to "${ride.destination}" for ${new Date(ride.scheduledTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Rides aren't live on KonnectS yet, so no driver is booked — please arrange your journey another way for now.`);
        updated = true;
        return { ...ride, notified: true };
      }
      return ride;
    });

    if (updated) {
      localStorage.setItem('konnects_scheduled_rides', JSON.stringify(modifiedRides));
    }
  } catch (err) {
    console.warn('Error verifying scheduled ride timers', err);
  }
};

export const startScheduledRideNotificationChecker = () => {
  const isEnergySaver = localStorage.getItem('energy_saver_enabled') === 'true';
  let timer = setInterval(checkScheduledRides, isEnergySaver ? 30000 : 6000);

  const handleEnergySaverTimerChange = (e: any) => {
    clearInterval(timer);
    const enabled = e.detail?.enabled;
    timer = setInterval(checkScheduledRides, enabled ? 30000 : 6000);
  };

  window.addEventListener('energy_saver_changed', handleEnergySaverTimerChange);

  return () => {
    clearInterval(timer);
    window.removeEventListener('energy_saver_changed', handleEnergySaverTimerChange);
  };
};

