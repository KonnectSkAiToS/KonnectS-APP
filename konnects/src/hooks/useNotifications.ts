import { useEffect, useState } from 'react';
import { getNotifications, NotificationItem } from '../services/notificationService';

/** Notifications stored on this device, kept in sync across components. */
export function useNotifications() {
  const [notifications, setNotifications] = useState<NotificationItem[]>(() => getNotifications());

  useEffect(() => {
    const handleUpdate = (e: Event) => {
      const detail = (e as CustomEvent<NotificationItem[]>).detail;
      if (detail) setNotifications(detail);
    };
    window.addEventListener('urbanNet_notifications_updated', handleUpdate);
    return () => window.removeEventListener('urbanNet_notifications_updated', handleUpdate);
  }, []);

  return { notifications, unreadCount: notifications.filter((n) => !n.isRead).length };
}
