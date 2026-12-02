/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Sidebar, Tab } from './Sidebar';
import { DesktopHeader } from './DesktopHeader';
import { Navigation } from '../Navigation';

export interface AppShellProps {
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
  unreadCount?: number;
  onOpenNotifications?: () => void;
  onOpenReportModal?: () => void;
  children: React.ReactNode;
}

export function AppShell({
  activeTab,
  setActiveTab,
  unreadCount = 0,
  onOpenNotifications,
  onOpenReportModal,
  children,
}: AppShellProps) {
  return (
    <div className="min-h-screen bg-bg dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col antialiased selection:bg-indigo-500/10">
      {/* Desktop Sidebar Navigation (Visible >= md) */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenReportModal={onOpenReportModal}
      />

      {/* Main Content Area (Offset by sidebar width on desktop) */}
      <div className="flex-1 flex flex-col md:pl-64 lg:pl-72 min-h-screen transition-all">
        {/* Desktop Sticky Top Header (Visible >= md) */}
        <DesktopHeader
          unreadCount={unreadCount}
          onOpenNotifications={onOpenNotifications}
        />

        {/* Dynamic Route View Content */}
        <main
          role="main"
          id="main-content"
          className="flex-1 w-full max-w-md md:max-w-4xl lg:max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-3 sm:py-6 pb-24 md:pb-12"
        >
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (Visible < md) */}
      <Navigation activeTab={activeTab} setActiveTab={setActiveTab} />
    </div>
  );
}
