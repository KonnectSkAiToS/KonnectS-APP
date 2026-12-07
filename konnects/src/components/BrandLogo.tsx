/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';

type Variant = 'full' | 'emblem';

// Files live in konnects/public/brand/ (see the upload bundle). `full` is the complete logo with its tagline,
// `emblem` is just the three hands, cropped to the 14:11 header slot.
const SRC: Record<Variant, string> = {
  full: '/brand/logo.png',
  emblem: '/brand/emblem.png',
};

interface BrandLogoProps {
  variant?: Variant;
  className?: string;
  alt?: string;
}

export function BrandLogo({ variant = 'full', className = '', alt = 'KonnectS' }: BrandLogoProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    // The logo file is missing or blocked: show the original "K" badge on the full-size screens, nothing in the header.
    if (variant === 'emblem') return null;
    return (
      <div className="w-14 h-14 bg-brand rounded-2xl flex items-center justify-center shadow-lg shadow-brand/20">
        <span className="text-white text-2xl font-black tracking-tighter italic">K</span>
      </div>
    );
  }

  return (
    <img
      src={SRC[variant]}
      alt={alt}
      draggable={false}
      onError={() => setFailed(true)}
      className={`bg-[#FDF9F6] object-contain ${className}`}
    />
  );
}
