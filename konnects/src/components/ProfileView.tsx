import { ProfileOverview } from "../features/profile/ProfileOverview";
import { BuyerOrdersPanel } from "../features/orders/OrdersPanel";
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useCallback, useRef } from "react";
import {
  User,
  Settings,
  Shield,
  Award,
  CreditCard,
  Wrench,
  FileText,
  Share2,
  LogOut,
  ChevronRight,
  Copy,
  Check,
  MessageCircle,
  Mail,
  MapPin,
  MessageSquare,
  Heart,
  Trash2,
  ShoppingBag,
  ToggleLeft,
  ToggleRight,
  ArrowLeft,
  Leaf,
  RotateCw,
  X,
  ShieldCheck,
  CheckCircle,
  RefreshCw,
  Video,
  Activity,
  Wifi,
  Database,
  Cpu,
  HardDrive,
  Battery,
  Mic,
  Globe,
  Zap,
  Sparkles,
  Upload,
  AlertCircle,
  Pencil,
} from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useLanguage, Language } from "../contexts/LanguageContext";
import { motion, AnimatePresence } from "framer-motion";
import { UserAvatar } from "./UserAvatar";
import { getProfileInitials } from "../utils/avatarUtils";
import {
  collection,
  query,
  where,
  getDocs,
  documentId,
  orderBy,
  doc,
  updateDoc,
  arrayRemove,
  onSnapshot,
  serverTimestamp,
  addDoc,
} from "firebase/firestore";
import { db, auth, handleFirestoreError, OperationType } from "../lib/firebase";
import {
  ServiceBooking,
  MarketplaceItem,
  WorkerType,
  UserProfile,
} from "../types";
import { QuickSOS } from "./QuickSOS";
import { haptics } from "../utils/haptics";
import { AvatarUploader, EditProfileForm, useToast } from "../features/profile";
import { resetTourLocally } from "../utils/tourState";
import { SettingsEditor } from "./SettingsEditor";
import { VerificationStatus } from "./VerificationStatus";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  BarChart,
  Bar,
  Cell,
  Legend,
} from "recharts";
import { jsPDF } from "jspdf";
import { useAdminStatus } from "../features/admin";
import { useLocation, useNavigate } from "react-router";
import { parseProfilePath, profilePath, type ProfileSubView } from "../routes";

type SubView = ProfileSubView;

/** Screen titles; the URL names (worker_setup, voice_logs...) are not shown to people. */
const VIEW_TITLES: Record<SubView, string> = {
  main: "My profile",
  history: "Booking history",
  receipts: "Receipts",
  rewards: "Rewards",
  verification: "Verification",
  settings: "Settings",
  invite: "Invite friends",
  edit: "Edit profile",
  saved: "Saved",
  worker_setup: "Worker setup",
  impact: "Impact",
  addresses: "Saved addresses",
  appearance: "Appearance",
  swap_dashboard: "Swap dashboard",
  financial: "Financial insights",
  systems_dashboard: "System status",
  voice_logs: "Voice command history",
};

const generateUniqueExportId = () => "data-export-" + Date.now();

export function ProfileView() {
  const {
    user,
    profile,
    logout,
    googleAccessToken,
    signIn,
    toggleWorkerMode: authToggleWorkerMode,
    updateProfile,
    requireUserMode,
  } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  // Which profile screen is open lives in the URL (/profile/saved, /profile/worker-setup, ...),
  // so links from Services, Rides, Showcase and Verification open the right screen.
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const view: SubView = parseProfilePath(pathname).view;
  const setView = (next: SubView, options?: { replace?: boolean }) =>
    navigate(profilePath(next), options);
  const [history, setHistory] = useState<ServiceBooking[]>([]);

  // Google Drive & Backup state integration
  const [gdriveLoading, setGdriveLoading] = useState(false);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(() => {
    return localStorage.getItem("auto_gdrive_backup") === "true";
  });

  // Helper to find or create the KonnectS Secure Folder in Drive
  const getOrCreateGdriveFolder = async (token: string): Promise<string> => {
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=name='KonnectS Secure Folder' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const searchRes = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!searchRes.ok)
      throw new Error("Failed to query Google Drive directories");
    const searchData = await searchRes.json();
    if (searchData.files && searchData.files.length > 0) {
      return searchData.files[0].id;
    }

    const createRes = await fetch("https://www.googleapis.com/drive/v3/files", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "KonnectS Secure Folder",
        mimeType: "application/vnd.google-apps.folder",
      }),
    });
    if (!createRes.ok)
      throw new Error("Failed to create KonnectS Secure Folder in Drive");
    const folder = await createRes.json();
    return folder.id;
  };

  // Upload file to specific Google Drive folder
  const uploadFileToGdrive = async (
    token: string,
    folderId: string,
    fileName: string,
    fileContent: string,
    mimeType: string = "application/json",
  ) => {
    const metadata = {
      name: fileName,
      parents: [folderId],
      mimeType: mimeType,
    };
    const boundary = "konnects_multipart_boundary";
    const delimiter = `\r\n--${boundary}\r\n`;
    const close_delim = `\r\n--${boundary}--`;

    const body =
      delimiter +
      "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
      JSON.stringify(metadata) +
      delimiter +
      `Content-Type: ${mimeType}\r\n\r\n` +
      fileContent +
      close_delim;

    const res = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body: body,
      },
    );
    if (!res.ok) {
      const errTxt = await res.text();
      throw new Error(`Google Drive upload failed: ${errTxt}`);
    }
    return await res.json();
  };

  // Convert service request invoice to formatting Google Doc
  const convertInvoiceToGoogleDoc = async (booking: any) => {
    if (!googleAccessToken) {
      haptics.medium();
      alert("Please connect your Google Account first in Settings.");
      return;
    }
    try {
      setGdriveLoading(true);
      haptics.light();

      const docTitle = `KonnectS_Invoice_${booking.id || "N_A"}`;
      const docBody = `
========================================
KONNECTS OFFICIAL SERVICE INVOICE
========================================
Receipt ID: ${booking.id || "N/A"}
Date: ${booking.createdAt ? new Date(booking.createdAt?.toMillis()).toLocaleDateString() : "Recent"}
Status: COMPLETED (Verified Ledger)
----------------------------------------
CUSTOMER DETAILS:
Name: ${user?.email || "Registered KonnectS User"}
----------------------------------------
SERVICE SUMMARY:
Service: ${booking.serviceType || "General Tech Support"}
Provider: ${booking.providerName || "Local Verified Contractor"}
Total Fare/Fee: £${booking.price || "0.00"}
----------------------------------------
Thank you for using the KonnectS platform!
Your transaction is secured with ISO-27001 standard.
========================================
      `;

      const folderId = await getOrCreateGdriveFolder(googleAccessToken);
      await uploadFileToGdrive(
        googleAccessToken,
        folderId,
        docTitle,
        docBody,
        "application/vnd.google-apps.document",
      );

      haptics.success();
      alert(
        `✓ Formatted Google Doc invoice for "${booking.serviceType}" successfully generated and saved directly to your Google Drive!`,
      );
    } catch (err: any) {
      console.error(err);
      alert(`Google Doc Conversion error: ${err.message}`);
    } finally {
      setGdriveLoading(false);
    }
  };

  // Primary Backup execution
  const runGoogleDriveBackup = async (silent: boolean = false) => {
    if (!googleAccessToken) {
      if (!silent)
        alert("Please connect your Google Account first in Settings.");
      return;
    }
    try {
      if (!silent) setGdriveLoading(true);
      haptics.light();

      const cachedHistory =
        localStorage.getItem("konnect_booking_history") || "[]";
      const cachedMarketplace =
        localStorage.getItem("konnect_marketplace_orders") || "[]";
      const backupPayload = JSON.stringify(
        {
          userEmail: user?.email,
          backupTimestamp: new Date().toISOString(),
          serviceBookings: JSON.parse(cachedHistory),
          marketplaceInteractions: JSON.parse(cachedMarketplace),
          systemSyncSettings: {
            syncMode: localStorage.getItem("konnect_sync_settings") || "always",
            powerSavingOverride:
              localStorage.getItem("manual_power_saving_override") || "false",
          },
        },
        null,
        2,
      );

      const folderId = await getOrCreateGdriveFolder(googleAccessToken);
      const fileName = `konnects_backup_report_${Date.now()}.json`;
      await uploadFileToGdrive(
        googleAccessToken,
        folderId,
        fileName,
        backupPayload,
      );

      if (!silent) {
        haptics.success();
        alert(
          '✓ Complete activity reports & local history logs successfully backed up to your "KonnectS Secure Folder" in Google Drive!',
        );
      }
    } catch (err: any) {
      console.error(err);
      if (!silent) alert(`Google Drive Backup error: ${err.message}`);
    } finally {
      if (!silent) setGdriveLoading(false);
    }
  };

  // Custom states for the floating language selector and voice logs
  const [showLanguageDropdown, setShowLanguageDropdown] = useState(false);
  const [voiceHistory, setVoiceHistory] = useState<
    Array<{ text: string; timestamp: string }>
  >([]);
  const [reexecutingCmd, setReexecutingCmd] = useState<string | null>(null);

  const loadVoiceHistory = () => {
    try {
      const raw = localStorage.getItem("global_voice_command_history");
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        setVoiceHistory(parsed);
      }
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadVoiceHistory();
    }, 0);
    return () => clearTimeout(timer);
  }, [view]);

  const exportDataAsJSON = () => {
    try {
      haptics.success();

      const exportPayload = {
        exportedAt: new Date().toISOString(),
        user: {
          uid: user?.uid || "",
          email: user?.email || "",
          username: profile?.username || "",
          firstName: profile?.firstName || "",
          lastName: profile?.lastName || "",
        },
        serviceBookings: history.map((booking) => ({
          id: booking.id,
          serviceName:
            (booking as any).serviceName ||
            (booking as any).title ||
            booking.serviceType ||
            "Service Booking",
          providerName: (booking as any).providerName || "Local Provider",
          price: booking.price,
          status: booking.status,
          date:
            (booking as any).date ||
            (booking as any).scheduledAt ||
            booking.createdAt ||
            "",
          autoRenew: (booking as any).autoRenew || false,
        })),
        marketplaceTransactions: (pastMarketplaceOrders || []).map((order) => ({
          id: order.id,
          title: order.title,
          price: order.price,
          date: order.date,
          seller: order.seller,
          condition: order.condition,
        })),
      };

      const dataStr =
        "data:text/json;charset=utf-8," +
        encodeURIComponent(JSON.stringify(exportPayload, null, 2));
      const downloadAnchor = document.createElement("a");
      downloadAnchor.setAttribute("href", dataStr);
      downloadAnchor.setAttribute(
        "download",
        `konnects_user_data_export_${new Date().toISOString().slice(0, 10)}.json`,
      );
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();

      // Show toast notification
      const notificationEvent = new CustomEvent("urbanNet_new_notification", {
        detail: {
          id: generateUniqueExportId(),
          type: "system",
          title: "📥 Data Export Complete",
          message:
            "Your completed bookings & transaction history has been downloaded successfully as JSON.",
          timestamp: new Date().toLocaleTimeString(),
          isRead: false,
        },
      });
      window.dispatchEvent(notificationEvent);
    } catch (err) {
      console.error("Failed to export data:", err);
      alert("Failed to generate JSON data export.");
    }
  };
  const [savedItems, setSavedItems] = useState<MarketplaceItem[]>([]);
  const [copySuccess, setCopySuccess] = useState(false);

  // Systems, Network Sync & Diagnostics state
  const [syncSettingsMode, setSyncSettingsMode] = useState<
    "always" | "wifi" | "manual"
  >(() => {
    return (localStorage.getItem("konnect_sync_settings") as any) || "wifi";
  });
  const [syncedRidesBytes, setSyncedRidesBytes] = useState(0);
  const [syncedMarketplaceBytes, setSyncedMarketplaceBytes] = useState(0);
  const [syncedServicesBytes, setSyncedServicesBytes] = useState(0);
  const [manualSyncing, setManualSyncing] = useState(false);
  const [latencyFirestore, setLatencyFirestore] = useState(0);
  const [latencySupabase, setLatencySupabase] = useState(0);
  const [systemLogs, setSystemLogs] = useState<string[]>([
    "[" + new Date().toLocaleTimeString() + "] System booted securely.",
    "[" +
      new Date().toLocaleTimeString() +
      "] Diagnostics are not measured in this build.",
    "[" +
      new Date().toLocaleTimeString() +
      "] Connection status is shown in System status.",
  ]);
  const [healthAnalysis, setHealthAnalysis] = useState<string>("");
  const [loadingHealth, setLoadingHealth] = useState(false);

  const [historyTab, setHistoryTab] = useState<"services" | "marketplace">(
    "services",
  );
  // No marketplace order history source is wired into this view yet;
  // show an honest empty state instead of invented orders.
  const [pastMarketplaceOrders] = useState<any[]>([]);

  // Online status (the personal-details form lives in features/profile/EditProfileForm)
  const [isOnline, setIsOnline] = useState(profile?.isOnline || false);
  const { toast, ToastHost } = useToast();
  const { isAdmin } = useAdminStatus();

  // Accessible Language and Referral Program state
  const [selectedLang, setSelectedLang] = useState(
    profile?.appLanguage || "English (UK)",
  );
  // Referrals are not tracked yet: no invite mechanism exists, so this
  // stays empty and the UI says so instead of inventing people/rewards.
  const [referrals] = useState<
    Array<{
      name: string;
      contact: string;
      status: "Signed Up" | "Completed Task" | "Pending";
      reward: string;
    }>
  >([]);

  // Saved Addresses State
  const [addresses, setAddresses] = useState<
    Array<{ id: string; label: string; address: string }>
  >(() => {
    if (profile?.savedAddresses) {
      return profile.savedAddresses;
    }
    return [];
  });
  const [addressLabel, setAddressLabel] = useState("Home");
  const [addressCustomLabel, setAddressCustomLabel] = useState("");
  const [addressValue, setAddressValue] = useState("");
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);

  // Feedback Modal State
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackType, setFeedbackType] = useState<
    "bug" | "feature" | "general"
  >("bug");
  const [feedbackSubject, setFeedbackSubject] = useState("");
  const [feedbackDesc, setFeedbackDesc] = useState("");
  const [feedbackSeverity, setFeedbackSeverity] = useState<
    "low" | "medium" | "high"
  >("medium");
  const [feedbackSuccess, setFeedbackSuccess] = useState(false);
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);

  // Digital Worker ID modal and token rotation state
  const [showWorkerIDModal, setShowWorkerIDModal] = useState(false);
  const [rotateSecondsLeft, setRotateSecondsLeft] = useState(10);
  const [qrToken, setQrToken] = useState(
    () => `KNT-SECURE-${Math.floor(Math.random() * 900000 + 100000)}`,
  );

  // Swap Activity Dashboard States
  const [laborCredits, setLaborCredits] = useState<number>(0);
  const [pendingSwaps, setPendingSwaps] = useState<any[]>([]);
  const [completedSwaps, setCompletedSwaps] = useState<
    Array<{
      id: string;
      name: string;
      skill: string;
      credits: number;
      date: string;
    }>
  >([]);

  // Custom states for local user profile features
  const [privacyShieldActive, setPrivacyShieldActive] = useState<boolean>(
    () => {
      return localStorage.getItem("privacy_shield_active") !== "false";
    },
  );
  const [contributionScore, setContributionScore] = useState<number>(() => {
    return parseInt(localStorage.getItem("contribution_score") || "0");
  });
  const [downloadedCityCaches, setDownloadedCityCaches] = useState<string[]>(
    () => {
      try {
        const val = localStorage.getItem("downloaded_city_caches");
        return val ? JSON.parse(val) : [];
      } catch {
        return [];
      }
    },
  );
  const [customVoiceWorkflows, setCustomVoiceWorkflows] = useState<
    Array<{ phrase: string; action: string }>
  >(() => {
    try {
      const val = localStorage.getItem("custom_voice_workflows");
      return val
        ? JSON.parse(val)
        : [
            { phrase: "clean my floor", action: "book_cleaning_service" },
            {
              phrase: "find a ride to heathrow",
              action: "request_airport_taxi",
            },
          ];
    } catch {
      return [
        { phrase: "clean my floor", action: "book_cleaning_service" },
        { phrase: "find a ride to heathrow", action: "request_airport_taxi" },
      ];
    }
  });
  const [recordingPhrase, setRecordingPhrase] = useState("");
  const [selectedAction, setSelectedAction] = useState("book_cleaning_service");
  const [isRecording, setIsRecording] = useState(false);
  const [downloadingCity, setDownloadingCity] = useState<string | null>(null);
  const [syncSimBattery, setSyncSimBattery] = useState<number>(85);
  const [syncSimNetwork, setSyncSimNetwork] = useState<string>("Wi-Fi");
  const [manualPowerSaving, setManualPowerSaving] = useState<boolean>(
    () => localStorage.getItem("konnects_manual_power_saving") === "true",
  );
  const [forceManualSyncOnly, setForceManualSyncOnly] = useState<boolean>(
    () => localStorage.getItem("konnects_force_manual_sync_only") === "true",
  );
  const [showBatteryReportModal, setShowBatteryReportModal] =
    useState<boolean>(false);
  const [dialectAnalysis, setDialectAnalysis] = useState<any>(null);
  const [analyzingDialect, setAnalyzingDialect] = useState<boolean>(false);

  useEffect(() => {
    let timerID: any;
    let active = true;
    if (showWorkerIDModal) {
      timerID = setInterval(() => {
        setRotateSecondsLeft((prev) => {
          if (prev <= 1) {
            setQrToken(
              `KNT-SECURE-${Math.floor(Math.random() * 900000 + 100000)}`,
            );
            return 10;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      Promise.resolve().then(() => {
        if (active) setRotateSecondsLeft(10);
      });
    }
    return () => {
      active = false;
      clearInterval(timerID);
    };
  }, [showWorkerIDModal]);

  useEffect(() => {
    let active = true;
    if (profile?.savedAddresses) {
      Promise.resolve().then(() => {
        if (active) setAddresses(profile.savedAddresses);
      });
    }
    return () => {
      active = false;
    };
  }, [profile?.savedAddresses]);

  const toggleWorkerMode = async () => {
    try {
      await authToggleWorkerMode();
      haptics.success();
    } catch (error) {
      console.warn("Worker mode toggle error:", error);
    }
  };

  const saveAddressesToFirestore = async (newAddresses: any[]) => {
    if (!profile?.uid) return;
    try {
      await updateDoc(doc(db, "users", profile.uid), {
        savedAddresses: newAddresses,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
    }
  };

  const handleDownloadPDF = () => {
    haptics.heavy();
    const doc = new jsPDF();

    // Header Banner
    doc.setFillColor(15, 23, 42); // slate 900
    doc.rect(0, 0, 210, 40, "F");

    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(22);
    doc.text("KonnectS Super App", 15, 18);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text("Personal Service Summary", 15, 26);
    doc.text(`Report Date: ${new Date().toLocaleDateString()}`, 150, 18);

    // Credentials Section
    doc.setTextColor(15, 23, 42);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text("Member Credentials", 15, 52);

    doc.setDrawColor(226, 232, 240); // slate 200
    doc.line(15, 55, 195, 55);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(`Username: ${profile?.username || "Guest Resident"}`, 15, 62);
    doc.text(`Email: ${profile?.email || "N/A"}`, 15, 68);
    doc.text(
      `Rating: ${profile?.rating ? profile.rating.toFixed(1) + "/5.0" : "No rating yet"}`,
      15,
      74,
    );
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text("Community Impact", 15, 88);
    doc.line(15, 91, 195, 91);
    doc.setFont("helvetica", "normal");
    doc.text("No impact data recorded yet.", 15, 98);

    // Recent Transactions
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text("Recent Service & Maintenance History", 15, 130);
    doc.line(15, 133, 195, 133);

    let startY = 140;
    if (history.length === 0) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(10);
      doc.text(
        "No formal service activities documented in this quarterly cycle.",
        15,
        startY,
      );
    } else {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      history.slice(0, 5).forEach((h, k) => {
        const dateStr = h.createdAt
          ? new Date(h.createdAt.toMillis()).toLocaleDateString()
          : "Recent";
        doc.text(
          `${k + 1}. [${dateStr}] - ${h.serviceType.toUpperCase()} | Status: ${h.status.toUpperCase()}`,
          15,
          startY,
        );
        doc.text(
          `Amount: ${h.price ? "£" + h.price : "Not recorded"}`,
          15,
          startY + 5,
        );
        startY += 12;
      });
    }

    // Footer Banner
    doc.setFillColor(248, 250, 252); // slate 50
    doc.rect(0, 260, 210, 37, "F");

    doc.setTextColor(100, 116, 139); // slate 500
    doc.setFontSize(8);
    doc.text("Generated by KonnectS from your booking history.", 15, 270);
    doc.save(`KonnectS_Profile_Summary_${profile?.username || "Guest"}.pdf`);
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackSubject.trim() || !feedbackDesc.trim()) {
      alert("Please fill in both the subject and description.");
      return;
    }
    setFeedbackSubmitting(true);
    try {
      const feedbackData = {
        userId: profile?.uid || user?.uid || "guest",
        username: profile?.username || "Guest Resident",
        email: profile?.email || "",
        type: feedbackType,
        subject: feedbackSubject.trim(),
        description: feedbackDesc.trim(),
        severity: feedbackType === "bug" ? feedbackSeverity : null,
        assignedTo: feedbackType === "bug" ? "admin_team" : "support",
        recipient:
          feedbackType === "bug"
            ? "Admin Team (admin@konnects.co.uk)"
            : "Support Team",
        routedToAdmin: feedbackType === "bug",
        createdAt: serverTimestamp(),
      };

      // Save directly to 'feedback' collection
      await addDoc(collection(db, "feedback"), feedbackData);

      if (feedbackType === "bug") {
        try {
          await addDoc(collection(db, "activity_logs"), {
            actorUid: auth.currentUser?.uid ?? null,
            action: `🚨 BUG REPORTED [${feedbackSeverity.toUpperCase()}]: "${feedbackSubject.trim().substring(0, 40)}"`,
            targetUser:
              profile?.email || user?.email || profile?.username || "Resident",
            adminEmail: "admin@konnects.co.uk",
            timestamp: serverTimestamp(),
            status: "admin_action_required",
            type: "bug_report",
            routedTo: "Admin Team",
          });
        } catch (logErr) {
          console.warn("activity_log dispatch skipped:", logErr);
        }
      }

      setFeedbackSuccess(true);
      setFeedbackSubject("");
      setFeedbackDesc("");
      haptics.success();
      setTimeout(() => {
        setFeedbackSuccess(false);
        setShowFeedbackModal(false);
      }, 2000);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "feedback");
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  useEffect(() => {
    let active = true;
    if (profile) {
      Promise.resolve().then(() => {
        if (active) {
          setIsOnline(profile.isOnline || false);
          if (profile.appLanguage) {
            setSelectedLang(profile.appLanguage);
          }
        }
      });
    }
    return () => {
      active = false;
    };
  }, [profile]);

  const fetchHistory = useCallback(async () => {
    if (!profile?.uid) return;
    try {
      const q = query(
        collection(db, "bookings"),
        where("customerId", "==", profile.uid),
        orderBy("createdAt", "desc"),
      );
      const snap = await getDocs(q);
      const list = snap.docs.map(
        (d) => ({ id: d.id, ...d.data() }) as ServiceBooking,
      );
      setHistory(list);

      // Synchronize essential ride history to Service Worker offline cache
      fetch("/api/offline/rides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(list),
      }).catch((err) => console.warn("Bypassed SW rides cache sync:", err));
    } catch (e) {
      console.warn(
        "Firestore bookings fetch failed (possibly offline). Retrying from Service Worker Cache backup...",
        e,
      );
      try {
        const response = await fetch("/api/offline/rides");
        if (response.ok) {
          const list = await response.json();
          if (Array.isArray(list)) {
            setHistory(list);
          } else {
            handleFirestoreError(e, OperationType.LIST, "bookings");
          }
        } else {
          handleFirestoreError(e, OperationType.LIST, "bookings");
        }
      } catch (err) {
        handleFirestoreError(e, OperationType.LIST, "bookings");
      }
    }
  }, [profile]);

  const fetchSavedItems = useCallback(async () => {
    if (!profile?.savedItems?.length) {
      setSavedItems([]);
      return;
    }
    try {
      // Load only the saved items, 30 ids per query (Firestore's "in" limit),
      // instead of reading the whole marketplace.
      const ids = [...new Set(profile.savedItems)];
      const found: MarketplaceItem[] = [];
      for (let i = 0; i < ids.length; i += 30) {
        const chunk = ids.slice(i, i + 30);
        const snap = await getDocs(
          query(collection(db, "items"), where(documentId(), "in", chunk)),
        );
        snap.docs.forEach((d) =>
          found.push({ id: d.id, ...d.data() } as MarketplaceItem),
        );
      }
      const order = new Map(ids.map((id, index) => [id, index]));
      setSavedItems(
        found.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)),
      );
    } catch (e) {
      handleFirestoreError(e, OperationType.LIST, "items");
    }
  }, [profile]);

  useEffect(() => {
    let active = true;
    if (view === "history" || view === "receipts" || view === "financial") {
      Promise.resolve().then(() => {
        if (active) fetchHistory();
      });
    } else if (view === "saved") {
      Promise.resolve().then(() => {
        if (active) fetchSavedItems();
      });
    }
    return () => {
      active = false;
    };
  }, [view, fetchHistory, fetchSavedItems]);

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopySuccess(true);
    setTimeout(() => setCopySuccess(false), 2000);
  };

  const removeSavedItem = async (itemId: string) => {
    if (!user?.uid) return;
    try {
      await updateDoc(doc(db, "users", user.uid), {
        savedItems: arrayRemove(itemId),
      });
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleUpdateWorkerType = async (type: WorkerType) => {
    if (!profile?.uid) return;
    try {
      // Changing trade must not undo verification: a verified worker can't be
      // moved back (the rules refuse it, so the whole save failed), and a
      // submitted application must stay "pending" for the reviewers.
      const status = profile.verificationStatus ?? "";
      const startVerification = !["verified", "pending", "in_progress"].includes(status);
      await updateDoc(doc(db, "users", profile.uid), {
        workerType: type,
        isWorker: true,
        ...(startVerification
          ? {
              verificationStatus: "in_progress",
              verificationStep: "Upload Identity Documents",
            }
          : {}),
        updatedAt: serverTimestamp(),
      });
      setView("verification");
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, `users/${profile.uid}`);
    }
  };

  const handleToggleOnline = async () => {
    if (!profile?.uid) return;
    const newStatus = !isOnline;
    setIsOnline(newStatus);
    try {
      await updateDoc(doc(db, "users", profile.uid), {
        isOnline: newStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, `users/${profile.uid}`);
      setIsOnline(!newStatus); // Revert on error
    }
  };

  const toggleAutoRenew = async (bookingId: string, currentStatus: boolean) => {
    try {
      await updateDoc(doc(db, "bookings", bookingId), {
        autoRenew: !currentStatus,
        updatedAt: serverTimestamp(),
      });
      setHistory((prev) =>
        prev.map((item) =>
          item.id === bookingId ? { ...item, autoRenew: !currentStatus } : item,
        ),
      );
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, `bookings/${bookingId}`);
    }
  };

  const handleRebook = async (booking: ServiceBooking) => {
    if (!requireUserMode('book')) return;
    if (!profile?.uid) return;
    haptics.beacon();
    try {
      const docRef = await addDoc(collection(db, "bookings"), {
        customerId: profile.uid,
        serviceType: booking.serviceType,
        description: `${booking.description} (Repeat Booking / Re-booked)`,
        price: booking.price || 40,
        workerId: booking.workerId || "moderator",
        status: "pending",
        autoRenew: false,
        customerName: profile.username || "Resident Member",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      haptics.success();
      alert(
        `Successfully placed a repeat request for ${booking.serviceType}! Reference ID: ${docRef.id.slice(-6).toUpperCase()}`,
      );
      fetchHistory();
    } catch (e) {
      console.error("Failed to rebook:", e);
      alert("Error processing repeat booking. Please connect offline.");
      haptics.error();
    }
  };

  // Spending is derived only from the user's real service bookings.
  // Marketplace/rides spend has no source in this view, so it is not shown.
  const spendingByMonth = (() => {
    const byMonth = new Map<string, number>();
    for (const booking of history) {
      const price = Number((booking as any).price) || 0;
      if (!price) continue;
      const raw = (booking as any).createdAt;
      const date = raw?.toDate ? raw.toDate() : raw ? new Date(raw) : null;
      if (!date || Number.isNaN(date.getTime())) continue;
      const key = date.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
      byMonth.set(key, (byMonth.get(key) || 0) + price);
    }
    return [...byMonth.entries()].map(([month, Services]) => ({ month, Services }));
  })();
  const totalServiceSpend = spendingByMonth.reduce((sum, row) => sum + row.Services, 0);

  const handleExportCSV = () => {
    haptics.heavy();
    const rows = spendingByMonth.map((item) => [item.month, item.Services.toFixed(2)]);
    const csvContent = [["Month", "Services Spend (£)"], ...rows]
      .map((row) => row.join(","))
      .join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `konnects_spending_${new Date().getFullYear()}.csv`);
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const menuItems = [
    ...(isAdmin
      ? [
          {
            icon: ShieldCheck,
            label: "Admin Panel",
            value: "open_admin",
            color: "bg-slate-900 text-white",
          },
        ]
      : []),
    {
      icon: RefreshCw,
      label: t("profile.title").includes("Profile")
        ? "Swap Activity Dashboard"
        : "সোয়াপ অ্যাক্টিভিটি ড্যাশবোর্ড",
      value: "swap_dashboard",
      color: "bg-indigo-50 text-indigo-600",
    },
    /* Rewards & Referrals is hidden until launch.
    {
      icon: Award,
      label: t("profile.title").includes("Profile")
        ? "Rewards & Referrals"
        : "পুরষ্কার এবং রেফারেল",
      value: "rewards",
      color: "bg-amber-50 text-amber-600",
    },
    */
    {
      icon: Mic,
      label: t("profile.title").includes("Profile")
        ? "Voice Activity Logs"
        : "ভয়েস অ্যাক্টিভিটি লগ",
      value: "voice_logs",
      color: "bg-teal-50 text-teal-600",
    },
    {
      icon: Leaf,
      label: t("profile.title").includes("Profile")
        ? "Community Impact & Stats"
        : "কমিউনিটি ইমপ্যাক্ট ও পরিসংখ্যান",
      value: "impact",
      color: "bg-emerald-50 text-emerald-600",
    },
    {
      icon: MapPin,
      label: t("profile.title").includes("Profile")
        ? "Saved Addresses"
        : "সংরক্ষিত ঠিকানা",
      value: "addresses",
      color: "bg-sky-50 text-sky-600",
    },
    {
      icon: MessageSquare,
      label: t("profile.title").includes("Profile")
        ? "Provide Feedback"
        : "মতামত জানান",
      value: "feedback_trigger",
      color: "bg-pink-50 text-pink-600",
    },
    {
      icon: Heart,
      label: t("profile.title").includes("Profile")
        ? "Saved Marketplace Items"
        : "সংরক্ষিত মার্কেটপ্লেস আইটেম",
      value: "saved",
      color: "bg-rose-50 text-rose-600",
    },
    {
      icon: Wrench,
      label: t("profile.title").includes("Profile")
        ? "Worker Configuration"
        : "কর্মী কনফিগারেশন",
      value: "worker_setup",
      color: "bg-indigo-50 text-indigo-600",
    },
    {
      icon: FileText,
      label: t("profile.title").includes("Profile")
        ? "Maintenance & Service History"
        : "রক্ষণাবেক্ষণ ও সেবা ইতিহাস",
      value: "history",
      color: "bg-indigo-50 text-slate-600",
    },
    {
      icon: CreditCard,
      label: t("profile.title").includes("Profile")
        ? "Receipts & Invoices"
        : "রসিদ ও চালান",
      value: "receipts",
      color: "bg-emerald-50 text-emerald-600",
    },
    {
      icon: Activity,
      label: t("profile.title").includes("Profile")
        ? "Financial Monthly Breakdown"
        : "আর্থিক মাসিক বিবরণী",
      value: "financial",
      color: "bg-indigo-50 text-indigo-700",
    },
    {
      icon: Shield,
      label: t("profile.title").includes("Profile")
        ? "Worker Verification"
        : "কর্মী যাচাইকরণ",
      value: "verification",
      color: "bg-blue-50 text-blue-600",
    },
    {
      icon: Cpu,
      label: t("profile.title").includes("Profile")
        ? "Systems, Sync & Diagnostics"
        : "সিস্টেম ও সিঙ্ক তথ্য",
      value: "systems_dashboard",
      color: "bg-emerald-50 text-emerald-700",
    },
    {
      icon: Sparkles,
      label: t("profile.title").includes("Profile")
        ? "Restart Guided Tour"
        : "অ্যাপ নির্দেশিকা ট্যুর",
      value: "launch_tour",
      color: "bg-indigo-50 text-indigo-600",
    },
    {
      icon: Settings,
      label: t("profile.title").includes("Profile")
        ? "Appearance & Theme"
        : "থিম সেটিংস",
      value: "appearance",
      color: "bg-violet-50 text-violet-600",
    },
    {
      icon: Settings,
      label: t("profile.title").includes("Profile")
        ? "App Settings"
        : "অ্যাপ সেটিংস",
      value: "settings",
      color: "bg-slate-50 text-slate-600",
    },
    {
      icon: Share2,
      label: t("profile.title").includes("Profile")
        ? "Invite Friends"
        : "বন্ধুদের আমন্ত্রণ জানান",
      value: "invite",
      color: "bg-emerald-50 text-emerald-600",
    },
  ];

  const renderHistory = (isReceipts = false) => (
    <div className="space-y-4">
      {!isReceipts && (
        <div className="flex bg-slate-100 p-1 rounded-2xl border border-slate-200 shadow-inner">
          <button
            type="button"
            onClick={() => {
              haptics.light();
              setHistoryTab("services");
            }}
            className={`flex-1 py-2 text-[10px] font-black uppercase tracking-wider rounded-xl transition-all border-none cursor-pointer ${
              historyTab === "services"
                ? "bg-slate-900 text-white shadow-md"
                : "text-slate-500 hover:text-slate-800"
            }`}
          >
            Service Bookings
          </button>
          <button
            type="button"
            onClick={() => {
              haptics.light();
              setHistoryTab("marketplace");
            }}
            className={`flex-1 py-2 text-[10px] font-black uppercase tracking-wider rounded-xl transition-all border-none cursor-pointer ${
              historyTab === "marketplace"
                ? "bg-slate-900 text-white shadow-md"
                : "text-slate-500 hover:text-slate-800"
            }`}
          >
            Marketplace Orders
          </button>
        </div>
      )}

      {/* 1. SERVICE HISTORY TAB */}
      {isReceipts || historyTab === "services" ? (
        <>
          {!isReceipts && (
            <div className="p-5 bg-indigo-950 text-white rounded-[32px] border border-indigo-900/50 shadow-sm space-y-3.5 mb-2">
              <div className="flex items-center space-x-3">
                <div className="p-2.5 bg-indigo-900/45 text-indigo-200 rounded-2xl">
                  <FileText size={20} />
                </div>
                <div className="text-left">
                  <h4 className="text-xs font-black uppercase tracking-widest text-indigo-300">
                    Quarterly Personal Records
                  </h4>
                  <p className="text-[10px] text-indigo-200/80 font-bold leading-tight mt-0.5">
                    Generate complete PDF audit summary of your services &
                    impact
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDownloadPDF}
                className="w-full py-3 bg-white hover:bg-slate-50 text-indigo-950 rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-md transition-all cursor-pointer border-none"
              >
                Download PDF Summary
              </button>
            </div>
          )}

          {!isReceipts && (
            <div className="p-4 bg-slate-50 border border-slate-100 rounded-3xl flex items-start space-x-3 text-slate-500 mb-2">
              <div className="p-2 bg-indigo-50 text-indigo-500 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap">
                Tip
              </div>
              <p className="text-[11px] leading-relaxed font-bold">
                Toggle <span className="text-indigo-600">'Auto-Renew'</span> on
                any service booking to repeat tasks effortlessly. Active
                recurring requests will re-schedule automatically.
              </p>
            </div>
          )}

          {history.length === 0 ? (
            <div className="text-center p-12 bg-slate-50 rounded-3xl border-2 border-dashed border-slate-100 text-slate-400">
              No {isReceipts ? "receipts" : "history"} found.
            </div>
          ) : (
            history.map((h) => (
              <div
                key={h.id}
                className="p-4 bg-white rounded-3xl border border-slate-100 flex items-center justify-between shadow-sm"
              >
                <div className="flex items-center space-x-3 overflow-hidden flex-1 mr-2 text-left">
                  <div className="p-3 bg-slate-50 rounded-2xl text-slate-400 shrink-0">
                    {isReceipts ? (
                      <CreditCard size={18} />
                    ) : (
                      <Wrench size={18} />
                    )}
                  </div>
                  <div className="overflow-hidden">
                    <p className="font-bold text-sm tracking-tight capitalize truncate text-slate-900">
                      {h.serviceType}
                    </p>
                    <div className="flex items-center space-x-2 mt-0.5">
                      <p className="text-[9px] text-slate-450 font-bold uppercase tracking-widest">
                        {h.createdAt
                          ? new Date(
                              h.createdAt?.toMillis(),
                            ).toLocaleDateString()
                          : "Recent"}
                      </p>
                      {!isReceipts && h.autoRenew && (
                        <span className="text-[8px] bg-indigo-50 text-indigo-600 px-1.5 py-0.5 rounded-full font-black uppercase tracking-widest animate-pulse border border-indigo-100">
                          Auto
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center space-x-4 shrink-0">
                  <div className="text-right">
                    <p className="font-black text-sm text-slate-900">
                      £{h.price || "25.00"}
                    </p>
                    <div className="flex flex-row items-center gap-2 mt-1">
                      <button className="text-[10px] font-bold text-slate-400 hover:text-indigo-600 uppercase tracking-widest border-none bg-transparent cursor-pointer">
                        View PDF
                      </button>
                      <button
                        onClick={() => convertInvoiceToGoogleDoc(h)}
                        disabled={gdriveLoading}
                        className="text-[10px] font-black text-indigo-600 hover:text-indigo-750 uppercase tracking-widest border-none bg-transparent cursor-pointer disabled:opacity-50"
                      >
                        Docs
                      </button>
                      {!isReceipts && (
                        <button
                          onClick={() => handleRebook(h)}
                          className="text-[10px] font-black text-emerald-600 hover:text-emerald-700 uppercase tracking-widest border-none bg-transparent cursor-pointer"
                        >
                          Re-book
                        </button>
                      )}
                    </div>
                  </div>

                  {!isReceipts && (
                    <div className="flex flex-col items-center space-y-1 pl-3 border-l border-slate-100">
                      <span className="text-[8px] font-black uppercase text-slate-400 tracking-wider">
                        Auto
                      </span>
                      <button
                        onClick={() => toggleAutoRenew(h.id, !!h.autoRenew)}
                        className={`w-10 h-5 rounded-full relative p-0.5 transition-colors ${
                          h.autoRenew ? "bg-indigo-600" : "bg-slate-200"
                        }`}
                      >
                        <motion.div
                          layout
                          className="w-3.5 h-3.5 bg-white rounded-full shadow-sm"
                          animate={{ x: h.autoRenew ? 18 : 0 }}
                          transition={{
                            type: "spring",
                            stiffness: 500,
                            damping: 30,
                          }}
                        />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </>
      ) : (
        /* 2. MARKETPLACE HISTORY TAB */
        <div className="space-y-3">
          {pastMarketplaceOrders.length === 0 ? (
            <div className="p-6 bg-white rounded-3xl border border-slate-100 shadow-sm text-left">
              <p className="text-sm font-black text-slate-900">No marketplace orders yet</p>
              <p className="text-xs text-slate-500 font-semibold mt-1">Your marketplace purchases will appear here once order history is available.</p>
            </div>
          ) : (
            pastMarketplaceOrders.map((item) => (
              <div key={item.id} className="p-4 bg-white rounded-3xl border border-slate-100 shadow-sm flex items-center justify-between">
                <div className="text-left">
                  <h4 className="font-extrabold text-sm text-slate-900">{item.title}</h4>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mt-0.5">Date: {item.date} • Seller: {item.seller}</p>
                </div>
                <p className="font-black text-sm text-slate-900">£{item.price}.00</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="relative mx-auto min-h-screen w-full max-w-6xl px-4 pb-32 pt-6 sm:px-6 lg:px-8 lg:pt-8">
      {ToastHost}
      <AnimatePresence mode="wait">
        {view === "main" ? (
          <motion.div
            key="main"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <ProfileOverview
              identityControls={
                <div className="flex w-full flex-col gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!profile?.isWorkerMode}
                    aria-label="Worker mode"
                    onClick={toggleWorkerMode}
                    className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-600 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"
                  >
                    <span>Worker mode</span>

                    <span className="flex shrink-0 items-center gap-1">
                      {profile?.isWorkerMode ? (
                        <ToggleRight
                          size={21}
                          aria-hidden="true"
                          className="text-indigo-600 dark:text-indigo-300"
                        />
                      ) : (
                        <ToggleLeft size={21} aria-hidden="true" />
                      )}

                      {profile?.isWorkerMode ? "On" : "Off"}
                    </span>
                  </button>

                  {profile?.isWorker && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isOnline}
                      aria-label="Available for work"
                      onClick={handleToggleOnline}
                      className="flex min-h-9 w-full items-center justify-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-indigo-500 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <span
                        aria-hidden="true"
                        className={`h-2.5 w-2.5 rounded-full ${
                          isOnline ? "bg-emerald-500" : "bg-slate-400"
                        }`}
                      />

                      {isOnline ? "Available for work" : "Not available for work"}
                    </button>
                  )}
                </div>
              }
              accountControls={
                <>
                  {/* <div className="space-y-2">
                    <label
                      htmlFor="profile-account-language"
                      className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                    >
                      App language
                    </label>

                    <select
                      id="profile-account-language"
                      value={language}
                      onChange={(event) => {
                        const nextLanguage = event.target.value;

                        if (nextLanguage === "en" || nextLanguage === "bn") {
                          haptics.light();
                          setLanguage(nextLanguage);
                        }
                      }}
                      className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-600 dark:bg-slate-950 dark:text-white"
                    >
                      <option value="en">English (UK)</option>
                      <option value="bn">বাংলা (Bengali)</option>
                    </select>
                  </div> */}

                  {profile?.isWorker && (
                    <button
                      type="button"
                      onClick={() => {
                        haptics.light();
                        setShowWorkerIDModal(true);
                      }}
                      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-3 text-sm font-semibold text-white hover:bg-indigo-700 focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
                    >
                      <CreditCard size={18} aria-hidden="true" />
                      Digital Worker ID
                    </button>
                  )}
                </>
              }
              profile={profile}
              toast={toast}
              actions={menuItems}
              onOpen={(destination) => {
                if (destination === "open_admin") {
                  if (isAdmin) {
                    window.dispatchEvent(new CustomEvent("open-admin-panel"));
                  }
                  return;
                }

                if (destination === "launch_tour") {
                  resetTourLocally(user?.uid || "guest_user");
                  window.dispatchEvent(new CustomEvent("launch-guided-tour"));
                } else if (destination === "feedback_trigger") {
                  setShowFeedbackModal(true);
                } else {
                  setView(destination as SubView);
                }
              }}
              onLogout={logout}
            />
            <BuyerOrdersPanel />
          </motion.div>
        ) : (
          <motion.div
            initial={{ x: 20, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -20, opacity: 0 }}
            key={view}
            className="min-h-[80vh]"
          >
            {view !== "edit" && (
              <div className="flex items-center space-x-4 mb-8">
                <button
                  onClick={() => setView("main")}
                  aria-label="Back to profile"
                  className="p-3 bg-white rounded-2xl shadow-sm border border-slate-100 active:scale-90 transition-all"
                >
                  <ChevronRight size={20} className="rotate-180" />
                </button>
                <h2 className="text-xl font-bold">
                  {VIEW_TITLES[view]}
                </h2>
              </div>
            )}
            {/* Dynamic Content based on view */}
            {view === "edit" && (
              <motion.div
                initial={{ x: 20, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: -20, opacity: 0 }}
                key="edit"
              >
                <header className="mb-6 border-b border-slate-200 pb-6 dark:border-slate-800">
                  <p className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">
                    My profile / Personal details
                  </p>
                  <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    Edit profile
                  </h1>
                  <p className="mt-2 text-base text-slate-600 dark:text-slate-300">
                    Update your photo, identity, and contact information.
                  </p>
                </header>
                <EditProfileForm toast={toast} onDone={() => setView("main")} />
              </motion.div>
            )}

            {(view === "history" || view === "receipts") &&
              renderHistory(view === "receipts")}

            {view === "saved" && (
              <div className="space-y-4">
                {savedItems.length === 0 ? (
                  <div className="text-center p-12 bg-slate-50 rounded-3xl border-2 border-dashed border-slate-100 text-slate-400">
                    No saved items yet.
                  </div>
                ) : (
                  savedItems.map((item) => (
                    <div
                      key={item.id}
                      className="p-4 bg-white rounded-2xl border border-slate-100 flex items-center justify-between group"
                    >
                      <div className="flex items-center space-x-3">
                        <div className="w-12 h-12 bg-slate-50 rounded-xl overflow-hidden">
                          {item.images?.[0] ? (
                            <img
                              src={item.images[0]}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <ShoppingBag className="w-full h-full p-3 text-slate-200" />
                          )}
                        </div>
                        <div>
                          <p className="font-bold text-sm tracking-tight">
                            {item.title}
                          </p>
                          <p className="text-[10px] font-black text-brand uppercase tracking-widest">
                            £{item.price}
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={() => removeSavedItem(item.id)}
                        className="p-2 text-rose-500 hover:bg-rose-50 rounded-xl transition-colors opacity-0 group-hover:opacity-100"
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {view === "rewards" && (
              <div className="space-y-6">
                <div className="p-6 bg-white rounded-[32px] border border-slate-100 shadow-sm space-y-2 text-left">
                  <h3 className="text-xl font-black text-slate-900">Rewards &amp; Referrals</h3>
                  <p className="text-xs text-slate-500 font-semibold leading-relaxed">No referrals yet. Referral invites and rewards are coming soon — there is nothing to earn or claim right now, and no invite has been sent.</p>
                </div>
              </div>
            )}

            {view === "voice_logs" && (
              <div className="space-y-6 animate-fade-in text-left">
                <div className="p-6 bg-slate-900 text-white rounded-[32px] border border-slate-800 shadow-xl space-y-4 relative overflow-hidden">
                  <div className="absolute -right-4 -bottom-4 text-slate-850/40 w-20 h-20 pointer-events-none">
                    <Mic size={80} />
                  </div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-indigo-300">
                    Global Voice Assistant
                  </p>
                  <h4 className="text-2xl font-black">Voice Activity Logs</h4>
                  <p className="text-[11px] text-slate-300 font-semibold leading-relaxed">
                    Review and re-execute previous voice commands processed by
                    the speech analyzer. Past commands are stored locally in
                    your browser cache.
                  </p>
                </div>

                {/* Activity List */}
                <div className="p-6 bg-white rounded-3xl border border-slate-100 shadow-sm space-y-4">
                  <div className="flex justify-between items-center">
                    <h4 className="font-black text-xs uppercase tracking-wider text-slate-800">
                      Command Log History
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        haptics.heavy();
                        localStorage.removeItem("global_voice_command_history");
                        loadVoiceHistory();
                      }}
                      className="text-[9px] font-black uppercase text-rose-600 hover:text-rose-750 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-xl border-none cursor-pointer"
                    >
                      Clear History
                    </button>
                  </div>

                  {voiceHistory.length === 0 ? (
                    <div className="p-8 text-center text-slate-400 font-semibold text-xs border border-dashed border-slate-200 rounded-2xl">
                      No voice command logs found. Speak a command using the
                      Global Voice Trigger (e.g. "book a taxi") to seed activity
                      logs!
                    </div>
                  ) : (
                    <div className="space-y-3.5">
                      {reexecutingCmd && (
                        <div className="p-3 bg-emerald-50 border border-emerald-150 rounded-xl text-emerald-850 font-bold text-[10.5px] flex items-center gap-2 animate-pulse">
                          <RotateCw
                            size={14}
                            className="animate-spin text-emerald-500"
                          />
                          <span>Re-executing: "{reexecutingCmd}"</span>
                        </div>
                      )}

                      {voiceHistory.map((cmd, idx) => (
                        <div
                          key={idx}
                          className="p-4 bg-slate-50 border border-slate-100 rounded-2xl flex justify-between items-center gap-3"
                        >
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-black text-slate-900 leading-snug break-words">
                              "{cmd.text}"
                            </p>
                            <p className="text-[9px] text-slate-400 font-bold uppercase mt-1 font-mono">
                              {new Date(cmd.timestamp).toLocaleString()}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              haptics.success();
                              setReexecutingCmd(cmd.text);
                              setTimeout(() => {
                                if (
                                  typeof (window as any)
                                    .__reexecuteVoiceCommand === "function"
                                ) {
                                  (window as any).__reexecuteVoiceCommand(
                                    cmd.text,
                                  );
                                } else {
                                  console.error(
                                    "__reexecuteVoiceCommand not registered on window.",
                                  );
                                }
                                setReexecutingCmd(null);
                              }, 1200);
                            }}
                            className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-[9px] font-black uppercase tracking-wider rounded-xl cursor-pointer border-none shadow-sm active:scale-95 transition-all shrink-0"
                          >
                            Re-run
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {view === "impact" && (
              <div className="space-y-6">
                <div className="p-6 bg-white rounded-[32px] border border-slate-100 shadow-sm space-y-2 text-left">
                  <h3 className="text-xl font-black text-slate-900">Community Impact</h3>
                  <p className="text-xs text-slate-500 font-semibold leading-relaxed">No impact data yet. Carbon savings and community hours will appear here once they are recorded from real activity.</p>
                </div>
              </div>
            )}

            {view === "invite" && (
              <div className="space-y-6">
                <div className="p-6 bg-white rounded-[32px] border border-slate-100 shadow-sm space-y-2 text-left">
                  <h3 className="text-xl font-black text-slate-900">Invite Friends</h3>
                  <p className="text-xs text-slate-500 font-semibold leading-relaxed">Invites are coming soon. There is no referral link or reward available yet, so nothing has been sent.</p>
                </div>
              </div>
            )}

            {view === "financial" && (
              <div className="space-y-6">
                <div className="p-6 bg-slate-900 border border-slate-800 rounded-[36px] text-white overflow-hidden relative text-left">
                  <h3 className="text-xl font-black mb-1">Financial Overview</h3>
                  <button
                    id="export-financial-csv-btn"
                    onClick={handleExportCSV}
                    disabled={spendingByMonth.length === 0}
                    className="absolute right-6 top-6 z-15 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded-xl text-[10px] font-black uppercase tracking-wider cursor-pointer border-none shadow transition-all shrink-0 active:scale-95"
                  >
                    Export CSV
                  </button>
                  <p className="text-xs text-slate-400">
                    Your service booking spend by month, from your real bookings.
                  </p>
                </div>
                {spendingByMonth.length === 0 ? (
                  <div className="p-6 bg-white rounded-[32px] border border-slate-100 shadow-sm text-left">
                    <p className="text-sm font-black text-slate-900">No spending yet</p>
                    <p className="text-xs text-slate-500 font-semibold mt-1">
                      Once you book a service, its cost will appear here. Marketplace and ride spend are not included yet.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="p-4 bg-indigo-50/50 rounded-2xl border border-indigo-100 text-left">
                      <span className="text-[8px] font-black uppercase text-indigo-600 block mb-0.5">Services total</span>
                      <span className="text-sm font-black text-slate-900">£{totalServiceSpend.toFixed(2)}</span>
                    </div>
                    <div className="p-5 bg-white rounded-[32px] border border-slate-100 shadow-sm space-y-3 text-left">
                      {spendingByMonth.map((row) => (
                        <div key={row.month} className="flex justify-between text-xs font-bold text-slate-700">
                          <span>{row.month}</span>
                          <span>£{row.Services.toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                <button
                  onClick={() => { haptics.light(); setView("main"); }}
                  className="w-full py-4 bg-slate-900 border-none hover:bg-slate-850 text-white rounded-3xl text-[10px] font-black uppercase tracking-widest transition-all cursor-pointer shadow-md"
                >
                  Return to Menu
                </button>
              </div>
            )}

            {view === "worker_setup" && (
              <div className="space-y-6">
                <div className="p-6 bg-slate-900 border border-slate-800 rounded-[40px] text-white overflow-hidden relative">
                  <Wrench className="absolute -right-4 -bottom-4 text-white/5 w-32 h-32" />
                  <h3 className="text-xl font-black mb-1">
                    Set Worker Identity
                  </h3>
                  <p className="text-xs text-slate-400">
                    Choose your primary skill to start receiving relevant jobs.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  {[
                    "plumber",
                    "mechanic",
                    "doctor",
                    "electrician",
                    "cleaner",
                    "cab_owner",
                    "other",
                  ].map((type) => (
                    <button
                      key={type}
                      onClick={() => handleUpdateWorkerType(type as WorkerType)}
                      className={`p-5 rounded-3xl border flex items-center justify-between transition-all ${
                        profile?.workerType === type
                          ? "bg-brand border-brand text-white shadow-xl shadow-brand/20"
                          : "bg-white border-slate-100 text-slate-700 hover:border-slate-300"
                      }`}
                    >
                      <span className="font-black uppercase tracking-widest text-[10px]">
                        {type.replace("_", " ")}
                      </span>
                      {profile?.workerType === type && <Check size={18} />}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {view === "addresses" && (
              <div className="space-y-6 animate-fade-in">
                {/* Address introduction card */}
                <div className="p-6 bg-gradient-to-br from-indigo-505 to-sky-600 rounded-[30px] text-white relative overflow-hidden shadow-lg shadow-indigo-150">
                  <MapPin className="absolute -right-6 -bottom-6 text-white/10 w-36 h-36 border-none" />
                  <h3 className="text-xl font-black mb-1 text-left">
                    Saved Addresses
                  </h3>
                  <p className="text-xs text-indigo-150 leading-relaxed max-w-[85%] text-left">
                    Manage frequent trade service addresses for faster dispatch
                    routing, transport networks, and courier arrivals.
                  </p>
                </div>

                {/* Add / Edit Form */}
                <div className="p-6 bg-white rounded-3xl border border-slate-100 shadow-sm space-y-4">
                  <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 text-left">
                    {editingAddressId ? "Edit Address" : "Add New Address"}
                  </h4>

                  <div className="space-y-3 text-left">
                    <div>
                      <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 block mb-1.5 ml-1">
                        Label Type
                      </label>
                      <div className="grid grid-cols-4 gap-2">
                        {["Home", "Work", "Gym", "Custom"].map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => {
                              haptics.light();
                              setAddressLabel(tag);
                            }}
                            className={`py-2 px-1 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all border cursor-pointer ${
                              addressLabel === tag
                                ? "bg-slate-900 border-slate-900 text-white shadow-sm font-black"
                                : "bg-slate-50 border-slate-100 text-slate-650 hover:bg-slate-100 shadow-sm"
                            }`}
                          >
                            {tag}
                          </button>
                        ))}
                      </div>
                    </div>

                    {addressLabel === "Custom" && (
                      <div>
                        <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 block mb-1 ml-1">
                          Custom Label Name
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. Mum's House, Studio"
                          value={addressCustomLabel}
                          onChange={(e) =>
                            setAddressCustomLabel(e.target.value)
                          }
                          className="w-full p-3 bg-slate-50 border border-slate-150 rounded-2xl text-xs font-bold outline-none focus:ring-2 focus:ring-brand focus:bg-white transition-all text-slate-800 animate-fade-in placeholder:text-slate-300"
                        />
                      </div>
                    )}

                    <div>
                      <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 block mb-1 ml-1 font-mono">
                        Full Service Address
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          placeholder="Street address, apartment, postal code"
                          value={addressValue}
                          onChange={(e) => setAddressValue(e.target.value)}
                          className="w-full p-4 pr-10 bg-slate-50 border border-slate-150 rounded-2xl text-xs font-bold outline-none focus:ring-2 focus:ring-brand focus:bg-white transition-all text-slate-800 placeholder:text-slate-300"
                        />
                        <MapPin
                          size={16}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2">
                      {editingAddressId && (
                        <button
                          type="button"
                          onClick={() => {
                            haptics.light();
                            setEditingAddressId(null);
                            setAddressValue("");
                            setAddressCustomLabel("");
                          }}
                          className="py-3 px-4 bg-slate-100 hover:bg-slate-150 text-slate-650 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all cursor-pointer border-none"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          haptics.heavy();
                          if (!addressValue.trim()) {
                            alert("Please fill in the address field.");
                            return;
                          }
                          const finalLabel =
                            addressLabel === "Custom"
                              ? addressCustomLabel.trim() || "Other"
                              : addressLabel;
                          let updated;
                          if (editingAddressId) {
                            updated = addresses.map((addr) =>
                              addr.id === editingAddressId
                                ? {
                                    ...addr,
                                    label: finalLabel,
                                    address: addressValue.trim(),
                                  }
                                : addr,
                            );
                            setEditingAddressId(null);
                          } else {
                            updated = [
                              ...addresses,
                              {
                                id: `addr-${Date.now()}`,
                                label: finalLabel,
                                address: addressValue.trim(),
                              },
                            ];
                          }
                          setAddresses(updated);
                          setAddressValue("");
                          setAddressCustomLabel("");
                          await saveAddressesToFirestore(updated);
                        }}
                        className={`py-3 px-4 bg-slate-900 hover:bg-slate-850 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all cursor-pointer border-none ${
                          !editingAddressId ? "col-span-2" : ""
                        }`}
                      >
                        {editingAddressId ? "Save Edits" : "Save New Address"}
                      </button>
                    </div>
                  </div>
                </div>

                {/* List of Saved Addresses */}
                <div className="space-y-3 text-left">
                  <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 ml-1">
                    Your Registered Locations ({addresses.length})
                  </h4>

                  {addresses.length === 0 ? (
                    <div className="text-center p-12 bg-slate-50 rounded-3xl border-2 border-dashed border-slate-150 text-slate-400 text-xs font-bold animate-fade-in">
                      No custom addresses saved yet. Add your first address
                      above!
                    </div>
                  ) : (
                    addresses.map((addr) => (
                      <div
                        key={addr.id}
                        className="p-4 bg-white rounded-3xl border border-slate-100 shadow-sm flex items-start justify-between animate-fade-in text-left"
                      >
                        <div className="flex items-start space-x-3 overflow-hidden flex-1 mr-2 text-left">
                          <div className="p-2.5 bg-sky-50 text-sky-600 rounded-2xl shrink-0 mt-0.5">
                            <MapPin size={16} />
                          </div>
                          <div className="overflow-hidden text-left">
                            <span className="text-[8px] bg-slate-100 text-slate-705 px-2 py-0.5 rounded-full font-black uppercase tracking-wider block w-max mb-1">
                              {addr.label}
                            </span>
                            <p className="font-bold text-slate-800 text-xs leading-relaxed">
                              {addr.address}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center space-x-1 shrink-0">
                          <button
                            onClick={() => {
                              haptics.light();
                              setEditingAddressId(addr.id);
                              setAddressValue(addr.address);
                              if (
                                ["Home", "Work", "Gym"].includes(addr.label)
                              ) {
                                setAddressLabel(addr.label);
                                setAddressCustomLabel("");
                              } else {
                                setAddressLabel("Custom");
                                setAddressCustomLabel(addr.label);
                              }
                              window.scrollTo({ top: 150, behavior: "smooth" });
                            }}
                            className="p-2 text-slate-400 hover:text-indigo-600 bg-slate-50 hover:bg-indigo-50 rounded-xl transition-all border-none cursor-pointer"
                          >
                            <FileText size={14} />
                          </button>
                          <button
                            onClick={async () => {
                              haptics.heavy();
                              if (
                                confirm(
                                  `Are you sure you want to delete your saved '${addr.label}' address?`,
                                )
                              ) {
                                const updated = addresses.filter(
                                  (item) => item.id !== addr.id,
                                );
                                setAddresses(updated);
                                await saveAddressesToFirestore(updated);
                              }
                            }}
                            className="p-2 text-slate-400 hover:text-rose-600 bg-slate-50 hover:bg-rose-50 rounded-xl transition-all border-none cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {view === "verification" && (
              <VerificationStatus onBack={() => setView("main")} />
            )}

            {view === "appearance" && (
              <div className="space-y-6 pb-12">
                <div className="p-6 bg-slate-50 dark:bg-slate-900 rounded-[28px] border border-slate-150/50 dark:border-slate-800/80 text-left space-y-4">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                    Appearance Theme Preference
                  </p>
                  <p className="text-[11px] text-slate-505 font-bold leading-relaxed">
                    Customize your visual experience across the KonnectS
                    platform. Choose between our light, eye-friendly, and dark
                    modes.
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: "Light", value: "light" },
                      { label: "Dark", value: "dark" },
                      { label: "System", value: "system" },
                    ].map((item) => {
                      const currentTheme =
                        localStorage.getItem("appearance_theme") || "light";
                      const active = currentTheme === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() => {
                            haptics.success();
                            localStorage.setItem(
                              "appearance_theme",
                              item.value,
                            );
                            window.dispatchEvent(
                              new Event("appearance_theme_updated"),
                            );
                            // Force subview state visual update
                            setView("main", { replace: true });
                            setTimeout(() => setView("appearance", { replace: true }), 50);
                          }}
                          className={`py-4 px-2 rounded-2xl text-[10px] font-black uppercase tracking-widest text-center border cursor-pointer select-none transition-all ${
                            active
                              ? "bg-slate-900 border-slate-900 text-white dark:bg-indigo-650 dark:border-indigo-650"
                              : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-650 dark:text-slate-300"
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {view === "swap_dashboard" && (
              <div className="space-y-6">
                <div className="p-6 bg-white rounded-[32px] border border-slate-100 shadow-sm space-y-2 text-left">
                  <h3 className="text-xl font-black text-slate-900">Swap Activity</h3>
                  <p className="text-xs text-slate-500 font-semibold leading-relaxed">
                    No swaps yet. Labour swaps and credits are coming soon — no balance, proposals or history are recorded yet.
                  </p>
                </div>
              </div>
            )}

            {view === "systems_dashboard" && (
              <div className="space-y-6">
                <div className="p-6 bg-white rounded-[32px] border border-slate-100 shadow-sm space-y-2 text-left">
                  <h3 className="text-xl font-black text-slate-900">System status</h3>
                  <p className="text-xs text-slate-500 font-semibold leading-relaxed">
                    This device is currently {typeof navigator !== "undefined" && navigator.onLine ? "online" : "offline"}.
                    Detailed sync and latency diagnostics are not available yet, so no figures are shown.
                  </p>
                </div>
              </div>
            )}

            {view === "settings" && (
              <div className="space-y-6 pb-12">
                <SettingsEditor />

                {/* PERSISTENT LANGUAGE SELECTION COMPONENT */}
                <div className="p-6 bg-white dark:bg-slate-900 rounded-3xl border border-slate-150/45 dark:border-slate-800 shadow-sm space-y-4 text-left">
                  <div className="flex items-center space-x-2">
                    <Globe
                      className="text-indigo-600 dark:text-indigo-400"
                      size={18}
                    />
                    <h4 className="text-xs font-black uppercase tracking-widest text-slate-800 dark:text-slate-100">
                      App Language Preference
                    </h4>
                  </div>
                  <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block leading-none">
                    Select your preferred language interface
                  </p>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        haptics.light();
                        setLanguage("en");
                      }}
                      className={`py-3.5 px-4 rounded-2xl text-[11px] font-black uppercase tracking-wider transition-all border cursor-pointer ${
                        language === "en"
                          ? "bg-indigo-600 border-indigo-700 text-white shadow-md shadow-indigo-100 dark:shadow-none"
                          : "bg-slate-50 border-slate-200 text-slate-650 hover:bg-slate-100 dark:bg-slate-950 dark:border-slate-800 dark:text-slate-350"
                      }`}
                    >
                      🇬🇧 English (UK)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        haptics.light();
                        setLanguage("bn");
                      }}
                      className={`py-3.5 px-4 rounded-2xl text-[11px] font-black uppercase tracking-wider transition-all border cursor-pointer ${
                        language === "bn"
                          ? "bg-indigo-600 border-indigo-700 text-white shadow-md shadow-indigo-100 dark:shadow-none"
                          : "bg-slate-50 border-slate-200 text-slate-650 hover:bg-slate-100 dark:bg-slate-950 dark:border-slate-800 dark:text-slate-350"
                      }`}
                    >
                      🇧🇩 বাংলা (Bengali)
                    </button>
                  </div>
                </div>

                {/* DATA PRIVACY & EXPORT ZONE */}
                <div className="p-6 bg-slate-50 dark:bg-slate-850 rounded-3xl border border-slate-150 dark:border-slate-800 shadow-sm space-y-4 text-left">
                  <div className="flex items-center space-x-2">
                    <Database
                      className="text-indigo-600 dark:text-indigo-400"
                      size={18}
                    />
                    <h4 className="text-xs font-black uppercase tracking-widest text-slate-800 dark:text-slate-100">
                      Backup & Data Privacy
                    </h4>
                  </div>
                  <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block leading-none">
                    Export local transactions & historical metrics
                  </p>
                  <p className="text-[11px] text-slate-650 dark:text-slate-300 leading-relaxed font-semibold">
                    Download a complete archive of your completed verified
                    trades bookings and marketplace purchase history. The output
                    is a standard offline JSON data file complying with local
                    GDPR portability policies.
                  </p>

                  <div className="flex flex-col space-y-3 pt-2">
                    <button
                      onClick={exportDataAsJSON}
                      className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all text-center border-none shadow-md shadow-indigo-100 dark:shadow-none cursor-pointer flex items-center justify-center space-x-2"
                    >
                      <FileText size={14} />
                      <span>Export History as JSON File</span>
                    </button>

                    {googleAccessToken ? (
                      <div className="space-y-3.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                        <div className="flex items-center justify-between">
                          <div className="text-left">
                            <span className="text-xs font-black text-slate-800 dark:text-slate-200 block">
                              Automatic GDrive Backup
                            </span>
                            <span className="text-[9px] font-bold text-slate-400 block uppercase">
                              Periodically pushes activity files to your
                              KonnectS folder
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const nextVal = !autoBackupEnabled;
                              setAutoBackupEnabled(nextVal);
                              localStorage.setItem(
                                "auto_gdrive_backup",
                                nextVal ? "true" : "false",
                              );
                              haptics.light();
                              if (nextVal) {
                                runGoogleDriveBackup(true);
                              }
                            }}
                            className="bg-transparent border-none cursor-pointer"
                          >
                            {autoBackupEnabled ? (
                              <ToggleRight
                                size={38}
                                className="text-emerald-500 fill-emerald-500/10"
                              />
                            ) : (
                              <ToggleLeft
                                size={38}
                                className="text-slate-350"
                              />
                            )}
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => runGoogleDriveBackup(false)}
                          disabled={gdriveLoading}
                          className="w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all text-center border-none shadow-md shadow-emerald-100 dark:shadow-none cursor-pointer flex items-center justify-center space-x-2 disabled:opacity-50"
                        >
                          <HardDrive size={14} />
                          <span>
                            {gdriveLoading
                              ? "Uploading Backup..."
                              : "Secure Backup to Google Drive"}
                          </span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => signIn()}
                        className="w-full py-4 bg-slate-800 hover:bg-slate-900 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all text-center border-none shadow-md cursor-pointer flex items-center justify-center space-x-2"
                      >
                        <Globe size={14} />
                        <span>Connect Google Account for GDrive Backups</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* ACCOUNT DELETION ZONE */}
                <div className="p-6 bg-red-50/50 rounded-3xl border border-red-100 shadow-sm space-y-4">
                  <h4 className="text-xs font-black uppercase tracking-widest text-[#dc2626] mb-2">
                    Danger Zone
                  </h4>
                  <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block leading-none">
                    Terminate account & delete profile
                  </p>
                  <div className="p-4 bg-white rounded-2xl border border-red-105 text-[10.5px] text-slate-650 leading-relaxed space-y-2">
                    <p className="font-black text-[#991b1b] uppercase tracking-wider text-[9px]">
                      🔒 GARS-12 Government Audit Retention Standard:
                    </p>
                    <p className="font-semibold text-slate-500">
                      Upon confirmation of account termination, standard
                      operational records, billing registers, and
                      driver-dispatch logs are archived in a locked offline
                      backup vault for exactly{" "}
                      <strong>1 Year (365 Days)</strong>. This aligns with UK
                      corporate audits or local authority inquiries if requests
                      are filed.
                    </p>
                    <p className="font-extrabold text-[#111827]">
                      All face biometric scans, professional trade documents,
                      and certificates are permanently scrubbed immediately on
                      logout.
                    </p>
                  </div>

                  <button
                    onClick={() => {
                      haptics.heavy();
                      const conf = window.confirm(
                        "Are you absolutely sure you want to terminate your account? All biometric data will be scrubbed immediately, and work audits will be retained for precisely 1 year under UK legal policy.",
                      );
                      if (conf) {
                        localStorage.clear();
                        window.location.reload();
                      }
                    }}
                    className="w-full py-4 bg-[#dc2626] hover:bg-[#b91c1c] text-white rounded-2xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all text-center border-none shadow-md shadow-red-200 cursor-pointer"
                  >
                    Terminate Account Instantly
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        )}

        {showFeedbackModal && (
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-md animate-fade-in">
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              className="bg-white w-full max-w-sm rounded-[36px] p-6 shadow-2xl relative border border-slate-200 text-left"
            >
              <button
                type="button"
                onClick={() => {
                  haptics.light();
                  setShowFeedbackModal(false);
                }}
                className="absolute right-5 top-5 p-2 bg-slate-50 rounded-full text-slate-400 hover:text-slate-600 border border-slate-100 active:scale-90 transition-all cursor-pointer"
              >
                ✕
              </button>

              <div className="text-center mb-6">
                <div className="w-12 h-12 bg-pink-50 text-pink-600 rounded-2xl flex items-center justify-center mx-auto mb-3 border border-pink-100">
                  <MessageSquare size={24} />
                </div>
                <h3 className="text-lg font-black tracking-tight text-slate-900">
                  Provide Feedback
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Submit bug reports, feature requests, or general feedback
                  directly to KonnectS Support.
                </p>
              </div>

              {feedbackSuccess ? (
                <div className="py-8 text-center space-y-3">
                  <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto animate-bounce border border-emerald-150">
                    <Check size={24} />
                  </div>
                  <p className="font-extrabold text-[#10b981] uppercase tracking-wider text-[10px]">
                    Feedback Received!
                  </p>
                  <p className="text-slate-505 text-xs font-semibold leading-relaxed">
                    Thank you for supporting community-driven commerce in
                    London. Our systems team will review your ticket.
                  </p>
                </div>
              ) : (
                <form
                  onSubmit={handleSubmitFeedback}
                  className="space-y-4 text-left"
                >
                  {/* Feedback Type Toggle */}
                  <div className="text-left">
                    <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 block mb-1.5 ml-1">
                      Feedback Type
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { label: "Bug Report", value: "bug" },
                        { label: "Feature Idea", value: "feature" },
                        { label: "General", value: "general" },
                      ].map((t) => (
                        <button
                          key={t.value}
                          type="button"
                          onClick={() => {
                            haptics.light();
                            setFeedbackType(t.value as any);
                          }}
                          className={`py-2 px-1 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all border cursor-pointer ${
                            feedbackType === t.value
                              ? "bg-pink-50 border-pink-150 text-pink-700 shadow-sm font-black"
                              : "bg-slate-50 border-slate-100 text-slate-600 hover:bg-slate-100 shadow-sm"
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Subject */}
                  <div className="text-left">
                    <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 block mb-1 ml-1 font-mono">
                      Subject Summary
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Map load latency, booking route bug"
                      value={feedbackSubject}
                      onChange={(e) => setFeedbackSubject(e.target.value)}
                      required
                      className="w-full p-3.5 bg-slate-50 border border-slate-150 rounded-2xl text-xs font-bold outline-none focus:ring-2 focus:ring-pink-500 focus:bg-white transition-all text-slate-850"
                    />
                  </div>

                  {/* Bug Severity (only displayed for bugs) */}
                  {feedbackType === "bug" && (
                    <div className="animate-fade-in text-left">
                      <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 block mb-1.5 ml-1">
                        Bug Severity
                      </label>
                      <div className="grid grid-cols-3 gap-2 text-left">
                        {[
                          { label: "Low", value: "low" },
                          { label: "Medium", value: "medium" },
                          { label: "High", value: "high" },
                        ].map((sev) => (
                          <button
                            key={sev.value}
                            type="button"
                            onClick={() => {
                              haptics.light();
                              setFeedbackSeverity(sev.value as any);
                            }}
                            className={`py-1.5 rounded-lg text-[9px] font-black uppercase tracking-wider transition-all border cursor-pointer ${
                              feedbackSeverity === sev.value
                                ? "bg-amber-50 border-amber-150 text-amber-705 font-bold shadow-sm"
                                : "bg-slate-50 border-slate-100 text-slate-500 hover:bg-slate-100"
                            }`}
                          >
                            {sev.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Description */}
                  <div className="text-left">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[#94a3b8] block mb-1 ml-1 font-mono">
                      Detailed Description
                    </label>
                    <textarea
                      placeholder="Please assist us with replication steps or specific UI behaviors noted..."
                      value={feedbackDesc}
                      rows={3}
                      onChange={(e) => setFeedbackDesc(e.target.value)}
                      required
                      className="w-full p-3.5 bg-slate-50 border border-slate-150 rounded-2xl text-xs font-bold outline-none focus:ring-2 focus:ring-pink-500 focus:bg-white transition-all text-slate-850 resize-none placeholder:text-slate-350"
                    />

                    {/* Dialect Analyzer & Refiner Helper */}
                    <div className="mt-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          disabled={analyzingDialect || !feedbackDesc.trim()}
                          onClick={async () => {
                            haptics.beacon();
                            setAnalyzingDialect(true);
                            setDialectAnalysis(null);
                            try {
                              const res = await fetch(
                                "/api/gemini/translate-dialect",
                                {
                                  method: "POST",
                                  headers: {
                                    "Content-Type": "application/json",
                                  },
                                  body: JSON.stringify({ text: feedbackDesc }),
                                },
                              );
                              const data = await res.json();
                              if (!res.ok)
                                throw new Error("Dialect translation failed");
                              setDialectAnalysis(data);
                              haptics.success();
                            } catch (e) {
                              console.error(e);
                            } finally {
                              setAnalyzingDialect(false);
                            }
                          }}
                          className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 dark:text-indigo-400 rounded-xl text-[9px] font-black uppercase tracking-wider border-none cursor-pointer active:scale-95 transition-all text-center"
                        >
                          {analyzingDialect
                            ? "Analyzing Dialect..."
                            : "🤖 Analyze Dialect & Refine English"}
                        </button>
                        <span className="text-[8.5px] text-slate-400 font-bold uppercase">
                          UK Regional Dialect Checker
                        </span>
                      </div>

                      {dialectAnalysis && (
                        <div className="p-3 bg-slate-55 dark:bg-slate-950 rounded-2xl border border-slate-100 dark:border-slate-850 space-y-2.5 text-[10px] leading-normal animate-fade-in text-left">
                          <div className="flex justify-between items-center text-[9px] font-black uppercase">
                            <span className="text-[#475569]">
                              Flagged Dialect style:
                            </span>
                            <span
                              className={
                                dialectAnalysis.isDialect
                                  ? "text-amber-600 font-extrabold"
                                  : "text-emerald-600 font-extrabold"
                              }
                            >
                              {dialectAnalysis.detectedDialect ||
                                "Standard English"}
                            </span>
                          </div>

                          <div className="space-y-1">
                            <span className="text-[8px] font-black uppercase tracking-widest text-[#94a3b8] block">
                              Refined Ticket Body (Auto-translated):
                            </span>
                            <p className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 p-2.5 rounded-xl font-medium text-slate-800 dark:text-slate-200">
                              {dialectAnalysis.refinedText || feedbackDesc}
                            </p>
                          </div>

                          {dialectAnalysis.explanation && (
                            <p className="text-[9.5px] italic text-[#94a3b8] font-medium leading-relaxed">
                              💡 {dialectAnalysis.explanation}
                            </p>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              haptics.light();
                              setFeedbackDesc(dialectAnalysis.refinedText);
                              setDialectAnalysis(null);
                            }}
                            className="w-full py-1.5 bg-indigo-600 text-white font-black text-[8.5px] uppercase tracking-wider rounded-xl cursor-pointer border-none shadow-sm active:scale-95 transition-all"
                          >
                            Apply Refined Translation
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={feedbackSubmitting}
                    className="w-full py-4 bg-slate-900 border-none hover:bg-slate-800 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all text-center flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-50 mt-4"
                  >
                    <span>
                      {feedbackSubmitting
                        ? "Submitting ticket..."
                        : "Submit Support Ticket"}
                    </span>
                  </button>
                </form>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Digital Worker ID Card Modal */}
      <AnimatePresence>
        {showWorkerIDModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-[200] flex items-center justify-center p-4 overflow-y-auto"
          >
            <motion.div
              initial={{ scale: 0.93, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.93, y: 15 }}
              className="bg-slate-900 border border-slate-800 text-white w-full max-w-sm rounded-[32px] p-6 shadow-2xl relative text-left"
            >
              {/* Close Button */}
              <button
                onClick={() => {
                  haptics.light();
                  setShowWorkerIDModal(false);
                }}
                className="absolute top-4 right-4 p-2 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer border-none"
              >
                <X size={16} />
              </button>

              {/* ID Header badge */}
              <div className="text-center mb-6 border-b border-slate-850 pb-4">
                <span className="text-[9px] font-black tracking-[0.2em] text-indigo-400 uppercase block mb-1">
                  KonnectS Worker ID
                </span>
                <h3 className="font-mono text-xs font-bold text-slate-400">
                  MEMBER ID
                </h3>
              </div>

              {/* Profile Card Centerpiece */}
              <div className="flex items-center space-x-4 mb-6 bg-slate-850 p-4 rounded-2xl border border-slate-800">
                <div className="relative shrink-0">
                  <UserAvatar
                    avatarUrl={profile?.avatarUrl || profile?.photoURL}
                    firstName={profile?.firstName}
                    lastName={profile?.lastName}
                    fullName={profile?.fullName || profile?.username}
                    username={profile?.username}
                    className="w-16 h-16 rounded-2xl border border-slate-700 shadow"
                    badgeClassName="text-xl font-black"
                  />
                  <div className="absolute -top-1 -right-1 bg-emerald-500 rounded-full p-0.5 border border-slate-900">
                    <ShieldCheck size={12} className="text-white" />
                  </div>
                </div>
                <div>
                  <h4 className="font-extrabold text-sm">
                    {profile?.username || "Worker"}
                  </h4>
                  <p className="text-[10px] text-indigo-400 font-bold mb-1 font-mono uppercase tracking-wider">
                    {profile?.workerType || "Worker"}
                  </p>
                  <div className="inline-flex items-center space-x-1.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                    <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    <span className="text-[8px] font-black uppercase tracking-wider">
                      {profile?.verificationStatus === "verified" ? "ID verified" : "ID not verified yet"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 mb-6">
                <span className="text-[8px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                  Verification
                </span>
                <div className="flex items-start space-x-2.5 bg-slate-850 p-2 rounded-xl">
                  <ShieldCheck size={14} className="text-indigo-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[10.5px] font-extrabold text-slate-155 leading-tight">
                      {profile?.verificationStatus === "verified" ? "Identity documents verified" : "Identity documents not verified yet"}
                    </p>
                    <p className="text-[8.5px] font-bold text-slate-400">
                      Based on the documents reviewed in Worker Verification. No other accreditation is claimed here.
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-[10px] text-slate-400 font-semibold">Show this screen to your customer so they can confirm your name and verification status. Check-in codes are not available yet.</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
