import { BriefcaseBusiness, CarTaxiFront, Droplets, LayoutGrid, ShieldCheck, SprayCan, Stethoscope, Wrench, Zap, type LucideIcon } from 'lucide-react';
import type { CategoryId } from './model';

const ICONS: Record<CategoryId, LucideIcon> = {
  all: LayoutGrid,
  plumber: Droplets,
  electrician: Zap,
  cleaner: SprayCan,
  mechanic: Wrench,
  doctor: Stethoscope,
  cab_owner: CarTaxiFront,
  security: ShieldCheck,
  other: BriefcaseBusiness,
};

export function CategoryIcon({ category, size = 16 }: { category: CategoryId; size?: number }) {
  const Icon = ICONS[category];
  return <Icon size={size} aria-hidden="true" />;
}
