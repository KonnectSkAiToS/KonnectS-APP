import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// P0-6: reachable UI must not invent user data, rewards, or trust claims.
// Dev-only surfaces (DeveloperHUD, WorkspaceHub behind import.meta.env.DEV,
// demo accounts behind isDemoModeEnabled) are deliberately not listed here.
const REACHABLE = [
  'components/ProfileView.tsx',
  'components/GuidedTour.tsx',
  'components/FetchView.tsx',
  'components/CharityView.tsx',
  'components/HomeView.tsx',
  'components/CommunityPulse.tsx',
  'components/MapView.tsx',
  'components/ExpenseInsight.tsx',
  'components/ReportIssueModal.tsx',
  'components/SettingsEditor.tsx',
];

const BANNED = [
  'DBS-checked',
  'DBS Verified',
  'DBS-verified',
  'Enhanced DBS Check Active',
  'vetted local professionals',
  'background-checked and Right to Work verified',
  'Charlotte W.',
  'charlotte@shoreditch.co.uk',
  '£10.00 Discount Earned',
  'Simulate Register',
  'Simulate First Task',
  'handleSimulateReferralSuccess',
  'KONNECT592',
  '172.5 kg',
  '42.5 hrs',
  '£835.00',
  '£1,407',
  'Simulated Local Community Aid',
  'Simulate Hour Check-In',
  'Simulate Device Environment Variables',
  'Ergonomic Desk Chair',
  '12 Borough High St',
  'sim-booking-plumber',
  'Use Test Photo',
  'Peak Deep Clean (£75.00)',
  'ISO-27001 Secure Cryptography',
  '£4,512.40',
];

describe('no fake data in reachable UI (P0-6)', () => {
  for (const file of REACHABLE) {
    it(`${file} contains no invented data or unproven claims`, () => {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      for (const banned of BANNED) {
        expect(source, `${file} still contains "${banned}"`).not.toContain(banned);
      }
    });
  }

  it('profile shows honest empty states', () => {
    const source = readFileSync(new URL('../components/ProfileView.tsx', import.meta.url), 'utf8');
    expect(source).toContain('No referrals yet');
    expect(source).toContain('No spending yet');
    expect(source).toContain('No marketplace orders yet');
    expect(source).toContain('Invites are coming soon');
  });
});
