/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { VehicleProfile } from '../features/vehicle/model';

export type { VehicleProfile };
export type WorkerType = 'plumber' | 'mechanic' | 'doctor' | 'electrician' | 'cleaner' | 'cab_owner' | 'security' | 'other';
export type VerificationStatus = 'pending' | 'verified' | 'rejected' | 'in_progress';
export type ItemStatus = 'available' | 'sold' | 'deleted' | 'pending_pickup' | 'delivered';
export type ItemCondition = 'new' | 'used_good' | 'used_fair' | 'parts';
export type ServiceStatus = 'requested' | 'accepted' | 'completed' | 'cancelled';


export interface ContactPreferences {
  preferredMethod: "email" | "sms" | "both";
  serviceUpdates: boolean;
  communityUpdates: boolean;
  productNews: boolean;
}

export interface UserProfile {
  uid: string;
  email: string;
  username: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  dateOfBirth?: string;
  /** Set only by support staff once all 9 driver verification items (incl. DBS, PHV driver + vehicle licences, MOT) are manually approved. Unlocks offering rides. */
  driverVerified?: boolean;
  /** Public-safe vehicle (size/type/wheels); required before accepting rides. See features/vehicle. */
  vehicle?: VehicleProfile;
  /** Private: full registration plate. Never mirrored or shown to riders; display masked only. */
  vehicleRegistration?: string;
  gender?: string;
  avatarUrl?: string;
  /** Profile picture download URL (Firebase Storage: profile_pictures/{uid}) */
  photoURL?: string;
  displayName?: string;
  /** True once the user has finished or skipped the guided tour (synced across devices) */
  hasCompletedTour?: boolean;
  /** User's chosen intent; does not grant provider verification. */
onboardingRole?: 'service_provider' | 'community_member';

/** Preferred neighborhood, separate from live GPS location. */
neighborhood?: {
  name: string;
  radiusKm: number;
};

/** Set only after onboarding choices are successfully saved. */
hasCompletedOnboarding?: boolean;
requiresEmailVerification?: boolean;
  /** Set by admins: 'active' | 'warned' | 'temp_blocked' | 'perm_blocked' */
  moderationStatus?: 'active' | 'warned' | 'temp_blocked' | 'perm_blocked';
  moderationNotes?: string;
  mobileNumber?: string;
  contactPreferences?: ContactPreferences;
  bio?: string;
  isWorker: boolean;
  isWorkerMode?: boolean; 
  workerType?: WorkerType;
  verificationStatus?: VerificationStatus;
  verificationStep?: string;
  documents?: string[];
  rewardsPoints: number;
  referralCode: string;
  invitedBy?: string;
  hourlyRate?: number;
  isOnline?: boolean;
  availabilityStatus?: 'Active' | 'Busy';
  appLanguage?: string;
  referredUsersCount?: number;
  discountBalance?: number;
  rating?: number;
  reviewCount?: number;
  savedItems?: string[];
  location?: {
    lat: number;
    lng: number;
    address: string;
  };
  autoAcceptConfig?: {
    enabled: boolean;
    maxPrice?: number;
    minPrice?: number;
    serviceTypes?: string[];
  };
  priceDropNotificationsEnabled?: boolean;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  accessibilityFontScale?: 'normal' | 'large' | 'xlarge';
  accessibilityHighContrast?: boolean;
  darkMode?: boolean;
  savedAddresses?: Array<{ id: string; label: string; address: string }>;
  carbonSavingsKg?: number;
  earnedBadges?: string[];
  isPremiumWorker?: boolean;
  premiumExpiryDate?: string;
  skills?: string[];
  verificationPhoto?: string | null;
  loginCount?: number;
  updatedAt?: any;
  moderationState?: 'Warning' | 'Temporary Block' | 'Permanent Block' | 'Active';
  createdAt: any;
}

export interface MarketplaceItem {
  id: string;
  sellerId: string;
  title: string;
  description: string;
  price: number;
  isFree: boolean;
  category: string;
  images?: string[];
  status: ItemStatus;
  condition?: ItemCondition;
  tags?: string[];
  summary?: string;
  location?: {
    lat: number;
    lng: number;
    address: string;
  };
  createdAt: any;
}

export interface ServiceBooking {
  id: string;
  customerId: string;
  workerId?: string;
  serviceType: string;
  /**
   * 'requested' and 'declined' are direct quote requests from Showcase (see features/quotes).
   * 'work_done' means the worker marked the job done and the customer has not confirmed yet;
   * only the customer's confirmation makes it 'completed' (see features/jobs).
   */
  status: 'pending' | 'accepted' | 'completed' | 'cancelled' | 'timed_out' | 'negotiating' | 'requested' | 'declined' | 'work_done';
  workDoneAt?: any;
  completedAt?: any;
  description: string;
  /** Direct quote request: the one worker asked, until accepted or reposted to the job board. */
  requestedWorkerId?: string;
  requestExpiresAt?: any;
  origin?: 'showcase';
  sourceItemId?: string;
  outcode?: string;
  timing?: 'asap' | 'week' | 'month' | 'flexible';
  declineReason?: string;
  location?: {
    lat: number;
    lng: number;
    address: string;
  };
  pickupLocation?: {
    lat: number;
    lng: number;
    address: string;
  };
  dropoffLocation?: {
    lat: number;
    lng: number;
    address: string;
  };
  price?: number;
  suggestedPrice?: number;
  estimatedCompletionTime?: string;
  expiresAt: any;
  createdAt: any;
  updatedAt?: any;
  autoRenew?: boolean;
}

export interface RideRequest {
  id: string;
  passengerId: string;
  driverId?: string;
  pickup: string;
  dropoff: string;
  status: 'searching' | 'accepted' | 'in-progress' | 'completed' | 'timed_out';
  price: number;
  expiresAt: any;
  createdAt: any;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  recipientId: string;
  roomId: string;
  participants: string[];
  text: string;
  timestamp: any;
  // Phase 2 read receipts: sender is in readBy from creation; the recipient
  // (and only the recipient) may add themselves + readAt via a status-only
  // update enforced in firestore.rules. Legacy messages may have neither
  // field and count as unread for the recipient until marked.
  readBy?: string[];
  readAt?: any;
}
