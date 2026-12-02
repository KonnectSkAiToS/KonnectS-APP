/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AppShell } from '../components/layout/AppShell';
import { Tab } from '../components/layout/Sidebar';

export interface AppLayoutProps {
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
  unreadCount?: number;
  onOpenNotifications?: () => void;
  onOpenReportModal?: () => void;
  children: React.ReactNode;
}

export function AppLayout(props: AppLayoutProps) {
  return <AppShell {...props} />;
}
