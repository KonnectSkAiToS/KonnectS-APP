/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { forwardRef } from 'react';
import { motion, HTMLMotionProps } from 'framer-motion';

export type CardVariant = 'default' | 'interactive' | 'elevated' | 'outline' | 'ghost';

export interface CardProps extends HTMLMotionProps<'div'> {
  variant?: CardVariant;
  className?: string;
  children?: React.ReactNode;
}

const variantStyles: Record<CardVariant, string> = {
  default:
    'bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800/80 shadow-sm',
  interactive:
    'bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800/80 shadow-sm hover:shadow-md hover:border-slate-200 dark:hover:border-slate-700 transition-all cursor-pointer',
  elevated:
    'bg-white dark:bg-slate-900 border border-slate-100/80 dark:border-slate-800/60 shadow-lg shadow-slate-900/5 dark:shadow-slate-950/40',
  outline:
    'bg-transparent border border-slate-200 dark:border-slate-800 shadow-none',
  ghost:
    'bg-slate-50/70 dark:bg-slate-800/40 border border-transparent shadow-none',
};

export const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ variant = 'default', className = '', children, ...props }, ref) => {
    return (
      <motion.div
        ref={ref}
        className={`rounded-3xl p-5 md:p-6 transition-colors ${variantStyles[variant]} ${className}`}
        {...props}
      >
        {children}
      </motion.div>
    );
  }
);

Card.displayName = 'Card';

export interface CardHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
  children?: React.ReactNode;
}

export function CardHeader({ className = '', children, ...props }: CardHeaderProps) {
  return (
    <div className={`flex flex-col space-y-1.5 pb-4 ${className}`} {...props}>
      {children}
    </div>
  );
}

export interface CardTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  className?: string;
  children?: React.ReactNode;
  as?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
}

export function CardTitle({ className = '', children, as: Tag = 'h3', ...props }: CardTitleProps) {
  return (
    <Tag
      className={`text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white ${className}`}
      {...props}
    >
      {children}
    </Tag>
  );
}

export interface CardDescriptionProps extends React.HTMLAttributes<HTMLParagraphElement> {
  className?: string;
  children?: React.ReactNode;
}

export function CardDescription({ className = '', children, ...props }: CardDescriptionProps) {
  return (
    <p
      className={`text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium leading-relaxed ${className}`}
      {...props}
    >
      {children}
    </p>
  );
}

export interface CardContentProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
  children?: React.ReactNode;
}

export function CardContent({ className = '', children, ...props }: CardContentProps) {
  return (
    <div className={`space-y-3 ${className}`} {...props}>
      {children}
    </div>
  );
}

export interface CardFooterProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
  children?: React.ReactNode;
}

export function CardFooter({ className = '', children, ...props }: CardFooterProps) {
  return (
    <div className={`flex items-center pt-4 mt-2 border-t border-slate-100 dark:border-slate-800/80 ${className}`} {...props}>
      {children}
    </div>
  );
}
