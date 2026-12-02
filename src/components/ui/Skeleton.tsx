/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
  variant?: 'rectangular' | 'circular' | 'text' | 'card';
  width?: string | number;
  height?: string | number;
}

export function Skeleton({
  className = '',
  variant = 'rectangular',
  width,
  height,
  style,
  ...props
}: SkeletonProps) {
  const variantStyles = {
    rectangular: 'rounded-2xl',
    circular: 'rounded-full',
    text: 'rounded-lg h-4 w-full',
    card: 'rounded-3xl h-48 w-full',
  }[variant];

  return (
    <div
      className={`
        animate-pulse bg-slate-200/80 dark:bg-slate-800/80
        relative overflow-hidden
        before:absolute before:inset-0
        before:-translate-x-full
        before:animate-[shimmer_2s_infinite]
        before:bg-gradient-to-r
        before:from-transparent before:via-white/20 dark:before:via-white/5 before:to-transparent
        ${variantStyles}
        ${className}
      `}
      style={{
        width,
        height,
        ...style,
      }}
      aria-hidden="true"
      {...props}
    />
  );
}

export function CardSkeleton({ className = '' }: { className?: string }) {
  return (
    <div
      className={`p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 space-y-4 shadow-sm ${className}`}
    >
      <div className="flex items-center space-x-3">
        <Skeleton variant="circular" width={44} height={44} />
        <div className="space-y-1.5 flex-1">
          <Skeleton variant="text" width="60%" height={14} />
          <Skeleton variant="text" width="40%" height={10} />
        </div>
      </div>
      <Skeleton variant="rectangular" height={120} className="w-full" />
      <div className="space-y-2">
        <Skeleton variant="text" width="90%" />
        <Skeleton variant="text" width="75%" />
      </div>
      <div className="flex justify-between items-center pt-2">
        <Skeleton variant="rectangular" width={80} height={28} className="rounded-xl" />
        <Skeleton variant="rectangular" width={100} height={36} className="rounded-xl" />
      </div>
    </div>
  );
}

export function ListSkeleton({ count = 3, className = '' }: { count?: number; className?: string }) {
  return (
    <div className={`space-y-3 ${className}`}>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 flex items-center space-x-3.5 shadow-sm"
        >
          <Skeleton variant="circular" width={40} height={40} className="shrink-0" />
          <div className="flex-1 space-y-1.5">
            <Skeleton variant="text" width="50%" height={14} />
            <Skeleton variant="text" width="80%" height={11} />
          </div>
          <Skeleton variant="rectangular" width={60} height={28} className="rounded-xl shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function ProfileSkeleton({ className = '' }: { className?: string }) {
  return (
    <div className={`p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 space-y-5 shadow-sm ${className}`}>
      <div className="flex flex-col items-center space-y-3 text-center">
        <Skeleton variant="circular" width={88} height={88} />
        <Skeleton variant="text" width="45%" height={20} />
        <Skeleton variant="text" width="30%" height={12} />
      </div>
      <div className="grid grid-cols-3 gap-2.5 pt-2">
        <Skeleton variant="rectangular" height={60} className="rounded-2xl" />
        <Skeleton variant="rectangular" height={60} className="rounded-2xl" />
        <Skeleton variant="rectangular" height={60} className="rounded-2xl" />
      </div>
      <div className="space-y-2.5 pt-2">
        <Skeleton variant="text" width="100%" height={40} className="rounded-2xl" />
        <Skeleton variant="text" width="100%" height={40} className="rounded-2xl" />
      </div>
    </div>
  );
}

export function GridSkeleton({ count = 4, className = '' }: { count?: number; className?: string }) {
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 ${className}`}>
      {Array.from({ length: count }).map((_, i) => (
        <CardSkeleton key={i} />
      ))}
    </div>
  );
}
