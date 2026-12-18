/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef } from "react";
import { Navigate, useLocation, useNavigate, type NavigateOptions } from "react-router";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { LanguageProvider } from "./contexts/LanguageContext";
import { Navigation } from "./components/Navigation";
import { SplashScreen } from "./components/SplashScreen";
import { HomeView } from "./components/HomeView";
import { MarketplaceView } from "./features/marketplace";
import { ServicesView } from "./features/services";
import { RidesView } from "./features/rides";
import { ErrandDetail, ShopDropView } from "./features/errands";
import { ProfileView } from "./components/ProfileView";
import { WorkspaceHub } from "./components/WorkspaceHub";
import { LoginView } from "./components/LoginView";
import { MobileNumberGate } from "./components/MobileNumberGate";
import { WorkerView } from "./components/WorkerView";
import { GeminiAssistant } from "./components/GeminiAssistant";
import { ChatView } from "./components/ChatView";
import { GlobalVoiceCommand } from "./components/GlobalVoiceCommand";
import { useVoiceAction } from "./voice/voiceActions";
import { QuickActionsFab } from "./components/QuickActionsFab";
import { DeveloperHUD } from "./components/DeveloperHUD";
import { ConflictResolutionModal } from "./components/ConflictResolutionModal";
import { motion, AnimatePresence } from "framer-motion";
import {
  startBookingNotificationListener,
  startJobPhotoNotificationListener,
  NotificationItem,
  startRideNotificationListener,
  snoozeNotifications,
} from "./services/notificationService";
import { Bell, AlertCircle, Check, Bug } from "lucide-react";
import { GuidedTour } from "./components/GuidedTour";
import { shouldAutoShowTour } from "./utils/tourState";
import { useProfileSelfHealing } from "./features/profile";
import { startRealtimeDbSync } from "./services/dbSyncService";
import { ReportIssueModal } from "./components/ReportIssueModal";
import { haptics } from "./utils/haptics";
import { initBackgroundSync } from "./services/backgroundSyncManager";
import { collection, doc, limit, onSnapshot, orderBy, query, updateDoc, where } from "firebase/firestore";
import { isUnreadFor, formatUnreadBadge, heartbeatPresence, unreadTotalExcludingMuted, PRESENCE_HEARTBEAT_MS } from "./services/chatService";
import { db } from "./lib/firebase";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ShowcaseView } from "./features/showcase";
import { OnboardingFlow } from "./features/auth/OnboardingFlow";
import {
  AccountBlockedScreen,
  AdminPanelHost,
  isBlockedStatus,
  useAdminStatus,
} from "./features/admin";
import { EmailVerificationGate } from "./features/auth/EmailVerificationGate";
import { useResumeIntent } from "./features/auth/useResumeIntent";
import { payloadString } from "./features/auth/pendingIntent";
import {
  chatPath,
  isKnownPath,
  parseRidesPath,
  marketplacePath,
  parseChatPath,
  pathForTab,
  servicesModeForPath,
  servicesPath,
  tabForPath,
  APP_TABS,
  type AppTab,
} from "./routes";

type Tab = AppTab;

function AppContent() {
  const { user, profile, loading, isGuest, requireAccount, pendingIntent, modePrompt, dismissModePrompt, toggleWorkerMode, signInPromptOpen, dismissSignInPrompt, authEntryMode, openAuth, closeAuth } = useAuth();

  // The address bar decides what is on screen (see routes.ts). `navigateRef` lets the
  // window helpers below (voice, tour, search) navigate without going stale.
  const navigate = useNavigate();
  const location = useLocation();
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  });
  const goTo = (path: string, options?: NavigateOptions) => {
    if (!options && window.location.pathname === path) return;
    navigateRef.current(path, options);
  };

  // Chat, the admin panel and the sign-in screen are overlays: the page behind keeps its tab.
  const routeTab = tabForPath(location.pathname);
  const [backgroundTab, setBackgroundTab] = useState<Tab>("home");
  if (routeTab && routeTab !== backgroundTab) setBackgroundTab(routeTab);
  const activeTab: Tab = routeTab ?? backgroundTab;

  // Chat lives at /chat (inbox) and /chat/<uid>. The name is only a display hint passed along
  // when the chat is opened from inside the app; a typed address shows the person's profile name.
  const chatRoute = parseChatPath(location.pathname);
  const chatNameHint = (location.state as { name?: string } | null)?.name;
  const chattingWith = chatRoute
    ? { id: chatRoute.recipientId, name: chatNameHint ?? (chatRoute.recipientId ? "Chat" : "Inbox") }
    : null;
  const closeChat = () => {
    // Opened from inside the app: step back to the page behind. Opened by typing the address: go to that page.
    if (location.key !== "default") navigate(-1);
    else navigate(pathForTab(activeTab), { replace: true });
  };

  // Guests browse freely; opening a chat is an action and needs an account.
  const openChat = (id: string, name: string) => {
    if (id && user?.uid && id === user.uid) return; // no self-chat
    if (requireAccount({ kind: "chat", tab: activeTab, payload: { recipientId: id, recipientName: name } })) {
      goTo(chatPath(id), { state: { name } });
    }
  };
  // Inbox + community must be reachable for every role (Driver, Cleaner,
  // Seller, Buyer): ChatView with no recipient opens the inbox list, from
  // which direct conversations, people directory and community rooms open.
  const openInbox = () => {
    if (requireAccount({ kind: "chat", tab: activeTab, payload: { recipientId: null, recipientName: "Inbox" } })) {
      goTo(chatPath(null), { state: { name: "Inbox" } });
    }
  };
  const [previewOnboarding, setPreviewOnboarding] = useState(
    () => new URLSearchParams(window.location.search).get("onboarding") === "1",
  );

  const [onboardingSession, setOnboardingSession] = useState<{
    uid: string;
    completed: boolean;
  } | null>(null);

  const currentProfileReady = !!user && !!profile && profile.uid === user.uid;

  const completedThisSession =
    onboardingSession?.uid === user?.uid &&
    onboardingSession?.completed === true;

  const pendingThisSession =
    onboardingSession?.uid === user?.uid &&
    onboardingSession?.completed === false;

  const needsOnboarding =
    !!user &&
    !user.isAnonymous &&
    !completedThisSession &&
    (pendingThisSession ||
      (currentProfileReady && profile?.hasCompletedOnboarding === false));

  const showOnboarding = previewOnboarding || needsOnboarding;

  if (
    user &&
    !user.isAnonymous &&
    currentProfileReady &&
    profile?.hasCompletedOnboarding === false &&
    onboardingSession?.uid !== user.uid
  ) {
    setOnboardingSession({
      uid: user.uid,
      completed: false,
    });
  }

  useProfileSelfHealing();
  const { isAdmin: isAdminUser } = useAdminStatus();
  // Opening the app at a bare "/" goes to the tab chosen in Settings > Appearance > Home tab.
  // Any other address (a link, a refresh) is respected as typed.
  useEffect(() => {
    if (location.pathname !== "/" || location.search || location.hash) return;
    try {
      const saved =
        localStorage.getItem("user_default_home_tab") ||
        localStorage.getItem("urbanNet_default_tab");
      if (saved && saved !== "home" && (APP_TABS as readonly string[]).includes(saved)) {
        navigateRef.current(pathForTab(saved as Tab), { replace: true });
      }
    } catch (e) {
      console.warn(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Workers can book pros like everyone else; their portfolio editor is
  // one tap away instead of replacing the Services directory.
  // /services shows the portfolio to workers, /services/browse the directory.
  const servicesMode = servicesModeForPath(location.pathname);
  const setServicesMode = (mode: "book" | "portfolio") => goTo(servicesPath(mode));
  // "KonnectS, offer my gardening services": open the worker's portfolio.
  useVoiceAction((action) => {
    if (action.type !== "portfolio") return false;
    goTo(servicesPath("portfolio"));
    return true;
  });

  const setActiveTab = (tab: Tab) => goTo(pathForTab(tab));

  // A guest who tapped "Chat" and then signed in lands in that conversation. Held back until
  // the email check and onboarding are finished so the chat opens on the real app screen.
  const emailGateActive =
    !!user &&
    !user.isAnonymous &&
    !user.emailVerified &&
    user.providerData.some((provider) => provider.providerId === "password");
  useResumeIntent(
    "chat",
    (p) => {
      // Wait until the sign-in screen has closed, or going "back" would undo the chat.
      if (showOnboarding || emailGateActive || authEntryMode) return false;
      const recipientId = payloadString(p, "recipientId") || null;
      if (recipientId && recipientId === user?.uid) return;
      goTo(chatPath(recipientId), { state: { name: payloadString(p, "recipientName") || "Inbox" } });
    },
    [showOnboarding, emailGateActive, authEntryMode],
  );
  const [toastNotification, setToastNotification] =
    useState<NotificationItem | null>(null);
  const [showGuidedTour, setShowGuidedTour] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [forceLoaded, setForceLoaded] = useState(false);
  // Phase 2: real unread chat total for the Inbox button badge, derived
  // from per-message readBy (latest 200 messages addressed to me).
  const [chatUnreadByRoom, setChatUnreadByRoom] = useState<Record<string, number>>({});
  const [chatMutedRooms, setChatMutedRooms] = useState<Set<string>>(new Set());
  // Muted threads do not emphasise the floating Inbox badge (per-user only).
  const chatUnreadTotal = unreadTotalExcludingMuted(chatUnreadByRoom, chatMutedRooms);
  useEffect(() => {
    if (!user?.uid || user.isAnonymous) { setChatUnreadByRoom({}); setChatMutedRooms(new Set()); return; }
    const q = query(
      collection(db, "chats"),
      where("recipientId", "==", user.uid),
      orderBy("timestamp", "desc"),
      limit(200),
    );
    const unsubUnread = onSnapshot(q, (snapshot) => {
      const counts: Record<string, number> = {};
      snapshot.docs.forEach((d) => {
        const m = d.data() as any;
        if (m.roomId && isUnreadFor(m, user.uid)) counts[m.roomId] = (counts[m.roomId] || 0) + 1;
      });
      setChatUnreadByRoom(counts);
    }, () => setChatUnreadByRoom({}));
    const unsubMutes = onSnapshot(
      query(collection(db, "chat_mutes"), where("uid", "==", user.uid), limit(200)),
      (snapshot) => setChatMutedRooms(new Set(
        snapshot.docs.filter((d) => d.data().muted).map((d) => d.data().roomId),
      )),
      () => {},
    );
    return () => { unsubUnread(); unsubMutes(); };
  }, [user?.uid, user?.isAnonymous]);
  // Phase 3 presence heartbeat: throttled, TTL-based. Online only while
  // this tab is visible and heartbeating; a stale doc reads as
  // offline/last-seen, so a crashed/closed tab cannot stay "online".
  useEffect(() => {
    if (!user?.uid || user.isAnonymous) return;
    const uid = user.uid;
    const beat = () => { void heartbeatPresence(uid, document.visibilityState === "visible"); };
    beat();
    const timer = setInterval(beat, PRESENCE_HEARTBEAT_MS);
    document.addEventListener("visibilitychange", beat);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
      void heartbeatPresence(uid, false);
    };
  }, [user?.uid, user?.isAnonymous]);
  const [showBypass, setShowBypass] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setShowBypass(true);
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    (window as any).__activeTab = activeTab;
    (window as any).__navigateTab = (tab: Tab) => {
      setActiveTab(tab);
    };
    (window as any).__setDefaultHomeTab = (tab: Tab) => {
      try {
        localStorage.setItem("user_default_home_tab", tab);
      } catch (e) {
        console.warn(e);
      }
      setActiveTab(tab);
    };
  }, [activeTab]);

  // Sync and apply layout parameters
  useEffect(() => {
    const applyAllThemes = () => {
      const selectedTheme = localStorage.getItem("appearance_theme") || "light";

      // Temporarily inject a CSS style block to force a smooth transition on body, backgrounds, and text
      let style = document.getElementById("theme-transition-style");
      if (!style) {
        style = document.createElement("style");
        style.id = "theme-transition-style";
        document.head.appendChild(style);
      }
      style.innerHTML = `
        *, *::before, *::after {
          transition: background-color 0.4s cubic-bezier(0.4, 0, 0.2, 1) !important,
                      border-color 0.4s cubic-bezier(0.4, 0, 0.2, 1) !important,
                      color 0.4s cubic-bezier(0.4, 0, 0.2, 1) !important,
                      box-shadow 0.4s cubic-bezier(0.4, 0, 0.2, 1) !important;
        }
      `;

      // Clean previous classes
      document.documentElement.classList.remove(
        "dark",
        "high-contrast",
        "eye-protection",
      );

      if (selectedTheme === "dark") {
        document.documentElement.classList.add("dark");
      } else if (selectedTheme === "high-contrast") {
        document.documentElement.classList.add("high-contrast");
      } else if (selectedTheme === "eye-protection") {
        document.documentElement.classList.add("eye-protection");
      } else if (selectedTheme === "system") {
        const prefdark = window.matchMedia(
          "(prefers-color-scheme: dark)",
        ).matches;
        if (prefdark) {
          document.documentElement.classList.add("dark");
        }
      }

      // Remove the transition style block after the animation completes to prevent layout transition lag on hover
      setTimeout(() => {
        const styleToRemove = document.getElementById("theme-transition-style");
        if (styleToRemove) {
          styleToRemove.remove();
        }
      }, 500);
    };

    applyAllThemes();

    // Listen to theme changes from SettingsEditor
    const handleThemeChange = () => {
      applyAllThemes();
    };

    window.addEventListener("appearance_theme_updated", handleThemeChange);
    return () =>
      window.removeEventListener("appearance_theme_updated", handleThemeChange);
  }, []);

  useEffect(() => {
    const scale =
      profile?.accessibilityFontScale ||
      localStorage.getItem("accessibilityFontScale") ||
      "normal";
    let size = "16px";
    if (scale === "large") size = "18.5px";
    else if (scale === "xlarge") size = "21px";
    document.documentElement.style.fontSize = size;
  }, [profile?.accessibilityFontScale]);

  // Global custom event listener to re-launch tour from Settings or Profile
  useEffect(() => {
    const handleLaunchTour = () => setShowGuidedTour(true);
    window.addEventListener("launch-guided-tour", handleLaunchTour);
    return () =>
      window.removeEventListener("launch-guided-tour", handleLaunchTour);
  }, []);

  // Open the guided tour by itself ONLY for people who have never completed or skipped it:
  // checks profile.hasCompletedTour (Firestore, follows the user across devices) and the local flags.
  // Waits for the profile to load, and for the "add your mobile number" prompt to be done first.
  const tourUid = user?.uid;
  const tourProfileReady =
    !loading && !!user && !!profile && profile.uid === user.uid;
  const tourCompletedOnProfile = profile?.hasCompletedTour === true;
  const tourNeedsMobile = !profile?.mobileNumber?.trim();
  useEffect(() => {
    if (!tourUid || !tourProfileReady || tourNeedsMobile || showOnboarding)
      return;
    const forceAlways =
      localStorage.getItem("konnects_auto_tour_on_start") === "true"; // explicit opt-in in Settings
    if (
      !forceAlways &&
      !shouldAutoShowTour(tourUid, { hasCompletedTour: tourCompletedOnProfile })
    )
      return;
    // Delay slightly for smooth modal entrance trigger
    const handle = setTimeout(() => setShowGuidedTour(true), 1200);
    return () => clearTimeout(handle);
  }, [
    tourUid,
    tourProfileReady,
    tourCompletedOnProfile,
    tourNeedsMobile,
    showOnboarding,
  ]);

  const [isLowBattery, setIsLowBattery] = useState(false);

  // Initialize offline background sync manager
  useEffect(() => {
    initBackgroundSync();
  }, []);

  // Monitor battery status and toggle battery saver (disabled)
  useEffect(() => {
    localStorage.setItem("is_low_battery", "false");
  }, []);

  // Hook up booking and ride status update listeners in the background
  useEffect(() => {
    if (!user?.uid || user.isAnonymous) return;

    // In battery saver mode, we disable non-critical background polling / real-time updates
    if (isLowBattery) {
      console.log("[Battery Saver] Background polling suspended.");
      return;
    }

    const unsubBookings = startBookingNotificationListener(user.uid);
    const unsubJobPhotos = startJobPhotoNotificationListener(user.uid);
    const unsubRides = startRideNotificationListener(user.uid);
    const unsubDbSync = startRealtimeDbSync();

    return () => {
      unsubBookings();
      unsubJobPhotos();
      unsubRides();
      unsubDbSync();
    };
  }, [user, isLowBattery]);

  // Setup toast notifier handler
  useEffect(() => {
    let timer: any;
    const handleNewNotification = (e: Event) => {
      const customEvent = e as CustomEvent<NotificationItem>;
      if (customEvent.detail) {
        setToastNotification(customEvent.detail);
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          setToastNotification(null);
        }, 5000);
      }
    };
    window.addEventListener("urbanNet_new_notification", handleNewNotification);
    return () => {
      window.removeEventListener(
        "urbanNet_new_notification",
        handleNewNotification,
      );
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Setup online/offline transition listeners
  useEffect(() => {
    const handleOnline = () => {
      setToastNotification({
        id: "online-toast-" + Date.now(),
        type: "info",
        title: "✓ Connection Restored",
        message: "Back online! Real-time synchronization is fully restored.",
        timestamp: new Date().toLocaleTimeString(),
        isRead: false,
      });
    };
    const handleOffline = () => {
      setToastNotification({
        id: "offline-toast-" + Date.now(),
        type: "info",
        title: "⚠ Network Offline",
        message:
          "You have transitioned to offline mode. Interactive offline capabilities are now active.",
        timestamp: new Date().toLocaleTimeString(),
        isRead: false,
      });
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    (window as any).__navigateTab = (tab: Tab) => {
      setActiveTab(tab);
    };
    (window as any).__setGlobalSearchTerm = (tab: Tab, term: string) => {
      // The marketplace keeps its search in the address bar.
      if (tab === "marketplace") {
        goTo(`${marketplacePath({ view: "browse" })}?q=${encodeURIComponent(term)}`);
        return;
      }
      (window as any).__globalSearchTerm = term;
      setActiveTab(tab);
      window.dispatchEvent(
        new CustomEvent("global-search", { detail: { tab, term } }),
      );
    };
    (window as any).__openSupportChat = () => {
      goTo(chatPath("support_moderator_1"), { state: { name: "Support Moderator" } });
    };
  }, []);

  // Typing /chat/<uid> as a guest (or your own id) cannot open a chat: ask them to sign in, and stay on the page behind.
  const chatRouteId = chatRoute ? chatRoute.recipientId ?? "" : null;
  useEffect(() => {
    if (chatRouteId === null || loading || !user) return;
    if (user.isAnonymous) {
      requireAccount({
        kind: "chat",
        tab: activeTab,
        payload: { recipientId: chatRouteId || null, recipientName: chatNameHint ?? (chatRouteId ? "Chat" : "Inbox") },
      });
      navigateRef.current(pathForTab(activeTab), { replace: true });
    } else if (chatRouteId && chatRouteId === user.uid) {
      navigateRef.current(chatPath(null), { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatRouteId, loading, user?.uid, user?.isAnonymous]);

  // Brand splash: show for at least ~1.2s on first load, then hand over.
  const [splashDone, setSplashDone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSplashDone(true), 1200);
    return () => clearTimeout(t);
  }, []);

  if ((loading || !splashDone) && !forceLoaded) {
    return <SplashScreen showBypass={showBypass} onEnter={() => setForceLoaded(true)} />;
  }

  // An address the app does not know goes Home.
  if (!isKnownPath(location.pathname)) {
    return <Navigate to="/" replace />;
  }

  // Visitors normally get a silent guest session (see AuthContext) and never reach this.
  // It is the fallback for when guest browsing cannot start (anonymous sign-in off, or offline).
  if (!user) {
    return <LoginView />;
  }
  if (isBlockedStatus(profile?.moderationStatus) && !isAdminUser) {
    return (
      <AccountBlockedScreen
        status={profile?.moderationStatus}
        reason={profile?.moderationNotes}
      />
    );
  }

  if (emailGateActive) {
    return <EmailVerificationGate user={user} />;
  }

  if (showOnboarding) {
    if (!profile || profile.uid !== user.uid) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900 dark:bg-slate-950 dark:text-white">
          <p role="status">
            Waiting for your profile. If this continues, check your connection
            and refresh.
          </p>
        </main>
      );
    }

    return (
      <OnboardingFlow
        key={user.uid}
        initialChoices={{
          neighborhoodName: profile.neighborhood?.name,
          radiusKm: profile.neighborhood?.radiusKm,
        }}
        onComplete={() => {
          setOnboardingSession({
            uid: user.uid,
            completed: true,
          });

          const url = new URL(window.location.href);
          url.searchParams.delete("onboarding");
          window.history.replaceState(window.history.state, "", url);

          // Back to what they were doing before signing up; new accounts otherwise start on Profile.
          setActiveTab(pendingIntent?.tab ?? "profile");
          setPreviewOnboarding(false);
        }}
      />
    );
  }

  const guestAccountCta = (
    <div className="flex min-h-[60vh] flex-col items-center justify-center space-y-4 p-6 text-center">
      <h2 className="text-xl font-black tracking-tight">You're browsing as a guest</h2>
      <p className="max-w-sm text-sm text-slate-500">
        Create a free account to save items, chat with sellers and workers,
        book services and manage your profile.
      </p>
      <div className="flex gap-3">
        <button
          onClick={() => openAuth("signup")}
          className="rounded-xl bg-brand px-5 py-3 text-xs font-extrabold uppercase tracking-widest text-white shadow-md transition-all active:scale-95 border-none cursor-pointer"
        >
          Create account
        </button>
        <button
          onClick={() => openAuth("login")}
          className="rounded-xl bg-slate-100 px-5 py-3 text-xs font-extrabold uppercase tracking-widest text-slate-700 shadow-sm transition-all active:scale-95 border-none cursor-pointer"
        >
          Log in
        </button>
      </div>
    </div>
  );

  const renderView = () => {
    if (profile?.isWorkerMode && activeTab === "home") {
      return (
        <WorkerView
          onChat={openChat}
          activeTab={activeTab}
        />
      );
    }

    switch (activeTab) {
      case "home":
        return <HomeView onNavigateReferral={() => setActiveTab("profile")} />;
      case "showcase":
        return (
          <ShowcaseView onChat={openChat} />
        );
      case "marketplace":
        return <MarketplaceView onChat={openChat} />;
      case "services":
        if (profile?.isWorkerMode) {
          return (
            <div>
              <div className="max-w-md md:max-w-2xl lg:max-w-5xl xl:max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
                <div className="flex bg-slate-100 p-1 rounded-xl max-w-sm" role="tablist" aria-label="Services">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={servicesMode === "book"}
                    onClick={() => setServicesMode("book")}
                    className={`flex-1 py-2 text-sm font-medium rounded-lg transition-colors border-none cursor-pointer ${servicesMode === "book" ? "bg-white text-slate-900 shadow-sm" : "bg-transparent text-slate-500 hover:text-slate-700"}`}
                  >
                    Browse pros
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={servicesMode === "portfolio"}
                    onClick={() => setServicesMode("portfolio")}
                    className={`flex-1 py-2 text-sm font-medium rounded-lg transition-colors border-none cursor-pointer ${servicesMode === "portfolio" ? "bg-white text-slate-900 shadow-sm" : "bg-transparent text-slate-500 hover:text-slate-700"}`}
                  >
                    My portfolio
                  </button>
                </div>
              </div>
              {servicesMode === "portfolio" ? (
                <WorkerView onChat={openChat} activeTab="services" />
              ) : (
                <ServicesView onChat={openChat} />
              )}
            </div>
          );
        }
        return (
          <ServicesView onChat={openChat} />
        );
      case "rides": {
        const ridesRoute = parseRidesPath(location.pathname);
        if (ridesRoute?.view === "shop") return <ShopDropView />;
        if (ridesRoute?.view === "errand") {
          return (
            <div className="mx-auto min-h-screen w-full max-w-md px-4 pb-28 pt-6 text-left sm:px-6 md:max-w-2xl lg:max-w-5xl lg:px-8 lg:pb-12 xl:max-w-6xl">
              <ErrandDetail id={ridesRoute.id} onChat={openChat} />
            </div>
          );
        }
        return <RidesView onChat={openChat} />;
      }
      case "profile":
        if (isGuest) return guestAccountCta;
        return <ProfileView />;
      case "workspace":
        if (isGuest) return guestAccountCta;
        // WorkspaceHub is a simulated Google Workspace demo; never show
        // its invented contacts/tasks as real data in production.
        if (!import.meta.env.DEV) {
          return (
            <div className="pb-24 lg:pb-28 pt-6 lg:pt-8 px-4 sm:px-6 lg:px-8 max-w-md md:max-w-2xl lg:max-w-5xl xl:max-w-6xl mx-auto min-h-screen text-left">
              <h1 className="text-2xl font-black tracking-tight mb-2 text-slate-900">Workspace</h1>
              <div className="p-5 bg-white rounded-3xl border border-slate-100 shadow-sm space-y-1.5">
                <p className="text-xs font-black text-slate-800">Coming soon</p>
                <p className="text-[11px] text-slate-500 font-semibold leading-relaxed">Google Workspace tools (Sheets, Tasks, Meet) will connect here after launch. Nothing is synced yet.</p>
              </div>
            </div>
          );
        }
        return <WorkspaceHub />;
      default:
        return <HomeView />;
    }
  };

  return (
    <div className="min-h-screen bg-bg selection:bg-brand/10 pt-16">
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab + (profile?.isWorkerMode ? "-worker" : "-customer")}
          layoutId="active-view-container"
          initial={{ opacity: 0, x: 10 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -10 }}
          transition={{ duration: 0.2 }}
        >
          {renderView()}
          {/* Below lg the Inbox and quick-action buttons float above the
              bottom nav (their tops sit about 132px up, 184px on Home, which
              stacks a second button over Inbox) and would cover the end of
              each page. This lets every page scroll its last lines clear. */}
          {/* The customer Home screen scrolls inside its own fixed-height box
              and pads its own end, so a spacer here would only add an empty
              second scroll below it. */}
          {!(activeTab === "home" && !profile?.isWorkerMode) && (
            <div aria-hidden="true" className={`${activeTab === "home" ? "h-48" : "h-36"} lg:hidden`} />
          )}
        </motion.div>
      </AnimatePresence>

      <Navigation activeTab={activeTab} setActiveTab={setActiveTab} />
      {user && !isGuest && !chattingWith && (
        <button
          type="button"
          onClick={openInbox}
          className="fixed bottom-[76px] right-4 lg:bottom-6 lg:right-6 z-40 px-4 py-3 bg-slate-900 text-white rounded-full text-[11px] font-black uppercase tracking-widest shadow-xl active:scale-95 transition-all border-none cursor-pointer flex items-center gap-2"
          aria-label={chatUnreadTotal > 0 ? `Inbox, ${chatUnreadTotal} unread messages` : "Inbox"}
        >
          Inbox
          {chatUnreadTotal > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[22px] h-[22px] px-1.5 inline-flex items-center justify-center bg-[#25D366] text-white text-[11px] font-black rounded-full normal-case tracking-normal border-2 border-white" aria-label={`${chatUnreadTotal} unread messages`}>
              {formatUnreadBadge(chatUnreadTotal)}
            </span>
          )}
        </button>
      )}
      <GeminiAssistant />
      <GlobalVoiceCommand />
      {import.meta.env.DEV && <DeveloperHUD />}
      <ConflictResolutionModal />
      <MobileNumberGate />
      <AdminPanelHost />

      {/* Guest action gate: browsing is free, actions need an account */}
      {signInPromptOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Sign in to continue">
          <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 text-center shadow-2xl">
            <h2 className="text-lg font-black tracking-tight text-slate-900">Create a free account to continue</h2>
            <p className="text-sm text-slate-500">
              You're browsing as a guest. Sign in to buy, sell, book services,
              chat and save your favourites.
            </p>
            <div className="space-y-2">
              <button
                onClick={() => openAuth("signup")}
                className="w-full rounded-xl bg-brand px-5 py-3 text-xs font-extrabold uppercase tracking-widest text-white shadow-md transition-all active:scale-95 border-none cursor-pointer"
              >
                Create account
              </button>
              <button
                onClick={() => openAuth("login")}
                className="w-full rounded-xl bg-slate-100 px-5 py-3 text-xs font-extrabold uppercase tracking-widest text-slate-700 shadow-sm transition-all active:scale-95 border-none cursor-pointer"
              >
                Log in
              </button>
              <button
                onClick={dismissSignInPrompt}
                className="w-full rounded-xl px-5 py-2 text-xs font-bold text-slate-400 transition-all active:scale-95 border-none bg-transparent cursor-pointer"
              >
                Keep browsing
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mode gate: normal users view, buy and book; workers sell, post and offer services */}
      {modePrompt && !signInPromptOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={modePrompt.to === "worker" ? "Switch to worker mode" : "Switch to user mode"}>
          <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 text-center shadow-2xl">
            <h2 className="text-lg font-black tracking-tight text-slate-900">
              {modePrompt.to === "worker" && modePrompt.action === "sell" && "Switch to worker mode to sell"}
              {modePrompt.to === "worker" && modePrompt.action === "post" && "Switch to worker mode to post"}
              {modePrompt.to === "worker" && modePrompt.action === "service" && "Switch to worker mode to offer services"}
              {modePrompt.to === "worker" && modePrompt.action === "ride" && "Switch to worker mode to offer rides"}
              {modePrompt.to === "user" && modePrompt.action === "buy" && "Switch to user mode to buy"}
              {modePrompt.to === "user" && modePrompt.action === "book" && "Switch to user mode to book"}
            </h2>
            <p className="text-sm text-slate-500">
              {modePrompt.to === "worker"
                ? "As a normal user you can browse, buy and book services and rides. Selling, posting and offering services or rides need worker mode. You can switch back any time."
                : "In worker mode you sell and offer services and rides. Buying and booking happen in user mode. You can switch back any time."}
            </p>
            <div className="space-y-2">
              <button
                onClick={async () => {
                  dismissModePrompt();
                  try {
                    await toggleWorkerMode();
                  } catch (err) {
                    console.warn("Mode switch error:", err);
                  }
                }}
                className="w-full rounded-xl bg-brand px-5 py-3 text-xs font-extrabold uppercase tracking-widest text-white shadow-md transition-all active:scale-95 border-none cursor-pointer"
              >
                {modePrompt.to === "worker" ? "Switch to worker mode" : "Switch to user mode"}
              </button>
              <button
                onClick={dismissModePrompt}
                className="w-full rounded-xl px-5 py-2 text-xs font-bold text-slate-400 transition-all active:scale-95 border-none bg-transparent cursor-pointer"
              >
                Not now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full sign-in / sign-up overlay for guests completing an account */}
      {authEntryMode && (
        <div className="fixed inset-0 z-[80] overflow-y-auto bg-bg">
          <LoginView initialMode={authEntryMode} onClose={closeAuth} />
        </div>
      )}

      {/* Single floating action button: voice, AI, help, report */}
      <QuickActionsFab
        activeTab={activeTab}
        onReport={() => {
          haptics.light();
          setShowReportModal(true);
        }}
      />

      <ReportIssueModal
        isOpen={showReportModal}
        onClose={() => setShowReportModal(false)}
        activeTab={activeTab}
      />

      {/* Real-time Global Toast Alert Overlay */}
      <AnimatePresence>
        {toastNotification && (
          <motion.div
            id="global-toast-overlay"
            initial={{ opacity: 0, y: -50, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            transition={{ type: "spring", stiffness: 350, damping: 25 }}
            className="fixed top-4 left-4 right-4 z-[9999] max-w-md mx-auto p-4 bg-slate-900 border border-indigo-500/30 text-white rounded-3xl shadow-2xl flex flex-col space-y-3 cursor-pointer select-none"
            onClick={() => setToastNotification(null)}
          >
            <div className="flex items-start space-x-3 w-full">
              <div className="p-2 bg-indigo-500/20 text-indigo-400 rounded-2xl shrink-0 mt-0.5">
                {toastNotification.type === "booking" ? (
                  <Check size={18} />
                ) : (
                  <Bell size={18} />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="text-xs font-black uppercase tracking-wider text-indigo-300">
                  {toastNotification.title}
                </h4>
                <p className="text-[11px] text-slate-350 leading-relaxed font-bold mt-0.5">
                  {toastNotification.message}
                </p>
              </div>
            </div>

            {/* Snooze action shortcuts */}
            <div
              className="flex items-center justify-between border-t border-slate-800/80 pt-2 w-full flex-row"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="text-[9px] font-black uppercase tracking-wider text-slate-400">
                Snooze alerts:
              </span>
              <div className="flex items-center space-x-1.5 flex-row">
                {[15, 30, 60].map((mins) => (
                  <button
                    key={mins}
                    id={`snooze-btn-${mins}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      snoozeNotifications(mins);
                      setToastNotification(null);
                      // Trigger tactile vibration
                      if (navigator.vibrate) {
                        navigator.vibrate([35]);
                      }
                    }}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 border-none rounded-lg text-[9px] font-extrabold uppercase cursor-pointer transition-colors"
                  >
                    {mins}m
                  </button>
                ))}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {chattingWith && (
          <ChatView
            key={chattingWith.id ?? "inbox"}
            recipientId={chattingWith.id}
            recipientName={chattingWith.name}
            onBack={closeChat}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showGuidedTour && (
          <GuidedTour
            userId={user?.uid || "guest_user"}
            onClose={() => setShowGuidedTour(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <LanguageProvider>
          <AppContent />
        </LanguageProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
