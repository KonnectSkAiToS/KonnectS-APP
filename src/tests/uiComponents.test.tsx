/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import {
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
  Badge,
  Input,
  Textarea,
  Select,
  Modal,
  Skeleton,
  CardSkeleton,
  ListSkeleton,
  ProfileSkeleton,
  GridSkeleton,
  EmptyState,
} from '../components/ui';
import { Sidebar } from '../components/layout/Sidebar';
import { DesktopHeader } from '../components/layout/DesktopHeader';
import { Navigation } from '../components/Navigation';
import { AuthProvider } from '../contexts/AuthContext';
import { LanguageProvider } from '../contexts/LanguageContext';

function TestWrapper({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <LanguageProvider>
        {children}
      </LanguageProvider>
    </AuthProvider>
  );
}

describe('UI Core Components System', () => {
  describe('Button', () => {
    it('renders with children and standard classes', () => {
      const html = renderToString(<Button>Click Me</Button>);
      expect(html).toContain('Click Me');
      expect(html).toContain('bg-indigo-600');
    });

    it('renders loading state with spinner and text', () => {
      const html = renderToString(<Button isLoading loadingText="Saving...">Submit</Button>);
      expect(html).toContain('Saving...');
      expect(html).toContain('animate-spin');
      expect(html).toContain('disabled');
    });

    it('renders with left and right icons', () => {
      const html = renderToString(
        <Button
          leftIcon={<span data-testid="left-icon">Left</span>}
          rightIcon={<span data-testid="right-icon">Right</span>}
        >
          Action
        </Button>
      );
      expect(html).toContain('Left');
      expect(html).toContain('Right');
      expect(html).toContain('Action');
    });

    it('applies variant classes correctly', () => {
      const dangerHtml = renderToString(<Button variant="danger">Delete</Button>);
      expect(dangerHtml).toContain('bg-rose-500');

      const secondaryHtml = renderToString(<Button variant="secondary">Cancel</Button>);
      expect(secondaryHtml).toContain('bg-slate-100');

      const outlineHtml = renderToString(<Button variant="outline">Outline</Button>);
      expect(outlineHtml).toContain('border-slate-200');

      const ghostHtml = renderToString(<Button variant="ghost">Ghost</Button>);
      expect(ghostHtml).toContain('bg-transparent');
    });
  });

  describe('Card', () => {
    it('renders card with header, title, description, content, and footer', () => {
      const html = renderToString(
        <Card variant="interactive">
          <CardHeader>
            <CardTitle>Test Card Title</CardTitle>
            <CardDescription>Test card description</CardDescription>
          </CardHeader>
          <CardContent>
            <p>Body content goes here</p>
          </CardContent>
          <CardFooter>
            <Button size="sm">Action</Button>
          </CardFooter>
        </Card>
      );

      expect(html).toContain('Test Card Title');
      expect(html).toContain('Test card description');
      expect(html).toContain('Body content goes here');
      expect(html).toContain('Action');
      expect(html).toContain('rounded-3xl');
    });
  });

  describe('Badge', () => {
    it('renders with variants and dot indicator', () => {
      const html = renderToString(
        <Badge variant="success" dot>
          Verified
        </Badge>
      );
      expect(html).toContain('Verified');
      expect(html).toContain('bg-emerald-50');
      expect(html).toContain('rounded-full');
    });
  });

  describe('Input, Textarea, Select', () => {
    it('renders Input with label, hint, and error', () => {
      const html = renderToString(
        <Input label="Email" placeholder="you@example.com" hint="We will not share your email" error="Invalid email address" />
      );
      expect(html).toContain('Email');
      expect(html).toContain('you@example.com');
      expect(html).toContain('Invalid email address');
      expect(html).toContain('aria-invalid="true"');
      expect(html).toContain('min-h-[44px]');
    });

    it('renders Textarea with label and custom rows', () => {
      const html = renderToString(<Textarea label="Bio" placeholder="Tell us about yourself" rows={4} />);
      expect(html).toContain('Bio');
      expect(html).toContain('Tell us about yourself');
      expect(html).toContain('rows="4"');
    });

    it('renders Select with options', () => {
      const html = renderToString(
        <Select
          label="Category"
          options={[
            { value: 'plumbing', label: 'Plumbing' },
            { value: 'electrician', label: 'Electrician' },
          ]}
        />
      );
      expect(html).toContain('Category');
      expect(html).toContain('Plumbing');
      expect(html).toContain('Electrician');
    });
  });

  describe('Modal', () => {
    it('renders modal markup when open', () => {
      const html = renderToString(
        <Modal isOpen={true} onClose={() => {}} title="Edit Profile" description="Update your info">
          <div>Modal Body Content</div>
        </Modal>
      );

      expect(html).toContain('role="dialog"');
      expect(html).toContain('Edit Profile');
      expect(html).toContain('Update your info');
      expect(html).toContain('Modal Body Content');
    });

    it('renders nothing when closed', () => {
      const html = renderToString(
        <Modal isOpen={false} onClose={() => {}}>
          <div>Hidden Content</div>
        </Modal>
      );
      expect(html).toBe('');
    });
  });

  describe('Skeleton', () => {
    it('renders generic Skeleton, CardSkeleton, ListSkeleton, ProfileSkeleton, and GridSkeleton', () => {
      const html = renderToString(
        <div>
          <Skeleton variant="text" />
          <CardSkeleton />
          <ListSkeleton count={2} />
          <ProfileSkeleton />
          <GridSkeleton count={2} />
        </div>
      );
      expect(html).toContain('animate-pulse');
    });
  });

  describe('EmptyState', () => {
    it('renders empty state with title, description, and action button', () => {
      const html = renderToString(
        <EmptyState
          title="No Items Found"
          description="Try changing your search filters or check back later."
          action={{
            label: 'Explore Marketplace',
            onClick: () => {},
          }}
        />
      );

      expect(html).toContain('No Items Found');
      expect(html).toContain('Try changing your search filters or check back later.');
      expect(html).toContain('Explore Marketplace');
    });
  });

  describe('Layout Components', () => {
    it('renders Sidebar with navigation items and SOS trigger', () => {
      const html = renderToString(
        <TestWrapper>
          <Sidebar activeTab="home" setActiveTab={() => {}} />
        </TestWrapper>
      );
      expect(html).toContain('UrbanNet');
      expect(html).toContain('London • Shoreditch E1');
      expect(html).toContain('SOS');
    });

    it('renders DesktopHeader with search and filters', () => {
      const html = renderToString(
        <TestWrapper>
          <DesktopHeader unreadCount={2} />
        </TestWrapper>
      );
      expect(html).toContain('Search across services, goods, and rides');
      expect(html).toContain('Filters');
      expect(html).toContain('2');
    });

    it('renders Navigation with mobile tabs and touch target sizes', () => {
      const html = renderToString(
        <TestWrapper>
          <Navigation activeTab="home" setActiveTab={() => {}} />
        </TestWrapper>
      );
      expect(html).toContain('role="navigation"');
      expect(html).toContain('min-h-[44px]');
      expect(html).toContain('pb-safe');
    });
  });
});
