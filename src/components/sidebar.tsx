'use client';

import {
  AppSidebar,
  isSidebarItemActive,
  type AppSidebarGroup,
  type AppSidebarIcon,
  type AppSidebarItem,
} from '@bengo-hub/shared-ui-lib/navigation';
import { FeatureLock, useEntitlements } from '@bengo-hub/shared-ui-lib/subscription';
import {
  ArrowLeftRight,
  BarChart3,
  BookCopy,
  BookMarked,
  BookOpen,
  BookText,
  CircleDollarSign,
  ClipboardCheck,
  LayoutDashboard,
  Library,
  ListChecks,
  ScanLine,
  Settings,
  Shield,
  Tablet,
  Users,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { useCallback, useMemo } from 'react';

import { usePermissions } from '@/hooks/usePermissions';
import { isPlatformOwner as checkPlatformOwner } from '@/lib/auth/permissions';
import { isKnownFeature } from '@/lib/subscription/feature-catalog';
import { useBranding } from '@/providers/branding-provider';
import { useAuthStore } from '@/store/auth';
import { useOutletStore } from '@/store/outlet';

/** Element id of the sidebar, for the header menu button's aria-controls. */
export const SIDEBAR_ID = 'app-sidebar';

interface SidebarProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

interface NavItem {
  label: string;
  icon: AppSidebarIcon;
  href: string;
  /** Subscription feature code: shows the shared upgrade chip when not in the tenant's plan. */
  subFeature?: string;
  /** Django-style permission required to SEE this item (library.{module}.{action}). */
  perm?: string;
}

interface NavGroup {
  label: string;
  defaultCollapsed?: boolean;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ label: 'Dashboard', icon: LayoutDashboard, href: '' }],
  },
  {
    label: 'Catalog',
    items: [
      { label: 'Catalog (OPAC)', icon: Library, href: '/catalog', subFeature: 'library_catalog', perm: 'library.catalog.view' },
      { label: 'Cataloging', icon: BookText, href: '/cataloging', subFeature: 'library_catalog', perm: 'library.catalog.add' },
      { label: 'Copies & Holdings', icon: BookCopy, href: '/copies', subFeature: 'library_catalog', perm: 'library.copies.view' },
      { label: 'eBooks', icon: Tablet, href: '/ebooks', subFeature: 'library_ebooks', perm: 'library.ebooks.view' },
    ],
  },
  {
    label: 'Circulation',
    items: [
      { label: 'Circulation Desk', icon: BookOpen, href: '/circulation', subFeature: 'library_circulation', perm: 'library.circulation.checkout' },
      { label: 'Self-Checkout', icon: ScanLine, href: '/kiosk', subFeature: 'library_circulation', perm: 'library.circulation.checkout' },
      { label: 'Holds', icon: BookMarked, href: '/holds', subFeature: 'library_holds', perm: 'library.holds.view' },
      { label: 'Fines', icon: CircleDollarSign, href: '/fines', subFeature: 'library_fines', perm: 'library.fines.view' },
    ],
  },
  {
    label: 'Patrons',
    items: [
      { label: 'Members', icon: Users, href: '/members', subFeature: 'library_members', perm: 'library.members.view' },
      { label: 'Member Tiers', icon: ListChecks, href: '/members/tiers', subFeature: 'library_members', perm: 'library.member_tiers.view' },
      { label: 'Loan Policies', icon: ListChecks, href: '/members/policies', subFeature: 'library_members', perm: 'library.loan_policies.view' },
    ],
  },
  {
    label: 'Management',
    defaultCollapsed: true,
    items: [
      { label: 'Stocktake', icon: ClipboardCheck, href: '/stocktake', perm: 'library.stocktake.view' },
      { label: 'Branch Transfers', icon: ArrowLeftRight, href: '/transfers', perm: 'library.transfers.view' },
      { label: 'Reports', icon: BarChart3, href: '/reports', perm: 'library.reports.view' },
      { label: 'Branches', icon: Library, href: '/settings/branches', perm: 'library.branches.manage' },
      { label: 'Team & Roles', icon: Users, href: '/team', perm: 'library.team.view' },
      { label: 'Settings', icon: Settings, href: '/settings', perm: 'library.settings.manage' },
    ],
  },
];

const PLATFORM_NAV: NavItem[] = [{ label: 'Platform Admin', icon: Shield, href: '/platform' }];

/**
 * The shared AppSidebar (shared-ui-lib) with the brand from the library branding provider.
 * RBAC hides items; a plan feature never hides, it shows the shared FeatureLock chip.
 */
export function Sidebar({ open = false, onOpenChange }: SidebarProps) {
  const params = useParams();
  const pathname = usePathname();
  const orgSlug = params?.orgSlug as string;
  const { tenant, getServiceTitle } = useBranding();
  const logout = useAuthStore((s) => s.logout);
  const user = useAuthStore((s) => s.user);
  const { outlet, clearOutlet } = useOutletStore();
  const isPlatformOwner = checkPlatformOwner(user);
  const entitlements = useEntitlements();
  const { can } = usePermissions();
  const { resolvedTheme, setTheme } = useTheme();

  async function handleLogout() {
    clearOutlet();
    await logout();
  }

  const groups = useMemo<AppSidebarGroup[]>(() => {
    const toItem = (item: NavItem): AppSidebarItem => ({
      key: `${item.href}|${item.label}`,
      label: item.label,
      href: `/${orgSlug}${item.href}`,
      icon: item.icon,
      feature: item.subFeature,
      exact: item.href === '',
      // RBAC: read-only members see only their allowed pages (admin/superuser/platform bypass).
      hidden: !can(item.perm),
    });
    return [
      ...NAV_GROUPS.map((g) => ({
        key: g.label,
        label: g.label,
        defaultOpen: !g.defaultCollapsed,
        items: g.items.map(toItem),
      })),
      { key: 'platform', label: 'Platform', hidden: !isPlatformOwner, items: PLATFORM_NAV.map(toItem) },
    ];
  }, [orgSlug, can, isPlatformOwner]);

  // A feature locks only when it is a *recognised* code (FEATURE_CATALOG) missing from the plan.
  // Platform owners and exempt tenants never lock; unknown codes fail open so a typo can't hide a page.
  const isLocked = useCallback(
    (feature: string) =>
      !isPlatformOwner &&
      !entitlements.isExempt &&
      !entitlements.isLoading &&
      isKnownFeature(feature) &&
      !entitlements.features.includes(feature),
    [isPlatformOwner, entitlements.isExempt, entitlements.isLoading, entitlements.features],
  );

  // Longest match wins, so "/settings" is not lit beside "/settings/branches" (same for /members).
  const allItems = useMemo(() => groups.flatMap((g) => (g.hidden ? [] : g.items)).filter((i) => !i.hidden), [groups]);
  const isActive = useCallback(
    (item: AppSidebarItem, path: string | null | undefined) =>
      isSidebarItemActive(item, path) &&
      !allItems.some((o) => o.href.length > item.href.length && isSidebarItemActive(o, path)),
    [allItems],
  );

  const brandName = tenant?.orgName ? getServiceTitle('Library') : orgSlug;

  return (
    <AppSidebar
      id={SIDEBAR_ID}
      brand={{
        name: brandName,
        logoUrl: tenant?.logoUrl ?? null,
        href: `/${orgSlug}`,
        badge: isPlatformOwner ? 'Platform' : undefined,
      }}
      groups={groups}
      pathname={pathname}
      isActive={isActive}
      renderFeatureLock={(feature, node) =>
        isLocked(feature) ? (
          <FeatureLock feature={feature} mode="badge">
            {node}
          </FeatureLock>
        ) : (
          node
        )
      }
      LinkComponent={Link}
      user={
        user
          ? { name: user.fullName || tenant?.orgName || orgSlug, email: user.email, subtitle: outlet?.name ?? 'Library' }
          : null
      }
      onSignOut={() => void handleLogout()}
      theme={{ isDark: resolvedTheme === 'dark', onToggle: () => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark') }}
      mobileOpen={open}
      onMobileOpenChange={onOpenChange}
    />
  );
}
