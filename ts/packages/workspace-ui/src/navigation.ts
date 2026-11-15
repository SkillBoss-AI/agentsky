import {
  activeNavigationKey,
  customerDiscountNavigation,
  developerNavigation,
  settingsNavigation,
  type NavigationResolver,
  type WorkspaceNavigationGroup,
  type WorkspaceNavigationItem,
} from "@uikit/components/workspace-navigation";

/** Billing is served by both services, so its row never leaves the app. */
const IN_APP_BILLING = "/settings?tab=billing";

/** The Settings directory as this app links to it. */
export function settingsNav(href: NavigationResolver): WorkspaceNavigationGroup[] {
  return settingsNavigation(href).map((group) => ({
    ...group,
    items: group.items.map((item) => (item.key === "billing" ? { ...item, href: IN_APP_BILLING } : item)),
  }));
}

/** The Developer & API directory as this app links to it. */
export function developerNav(href: NavigationResolver): WorkspaceNavigationGroup[] {
  return developerNavigation(href);
}

/** The referral-discount page, a part of Billing for people who can issue links: it lights Billing's row. */
export function gatewayPricingNavItem(href: NavigationResolver): WorkspaceNavigationItem {
  return customerDiscountNavigation(href);
}

/** Which Settings destination a URL is. `/settings?tab=x` names a panel; every
 *  other destination is its own path. */
export function activeSettingsKey(href: NavigationResolver, pathname: string, tab: string | null, subtab: string | null = null): string | null {
  const query = new URLSearchParams();
  if (tab) query.set("tab", tab);
  if (subtab) query.set("subtab", subtab);
  return activeNavigationKey(pathname, query.toString(), [...settingsNav(href).flatMap((group) => group.items), gatewayPricingNavItem(href)]);
}

/** Which Developer & API destination a path is. */
export function activeDeveloperKey(href: NavigationResolver, pathname: string): string | null {
  return activeNavigationKey(pathname, "", developerNav(href).flatMap((group) => group.items));
}

export function isExternalHref(href: string): boolean {
  return /^https?:\/\//.test(href);
}
