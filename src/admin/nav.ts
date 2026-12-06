import {
  Archive,
  CalendarCheck,
  CalendarClock,
  ScrollText,
  Clapperboard,
  Crown,
  FileSignature,
  HandHeart,
  Handshake,
  History,
  House,
  Images,
  Inbox,
  LayoutDashboard,
  Mail,
  Mic,
  Newspaper,
  Palette,
  PanelTop,
  Scale,
  Tags,
  Tv,
  TextQuote,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { Dashboard } from './lib/data';
import { can, type Permission, type Role } from './lib/permissions';

export type BadgeKey = keyof Dashboard['pending'];

export interface NavLeaf {
  title: string;
  to: string;
  icon: LucideIcon;
  permission: Permission;
  badge?: BadgeKey;
  keywords?: string[];
  /** One line shown on the section's index page (Site, Inbox). */
  description?: string;
  /** Match only this exact path (used for the Overview). */
  end?: boolean;
}

export interface NavParent {
  title: string;
  icon: LucideIcon;
  children: NavLeaf[];
}

export type NavEntry = NavLeaf | NavParent;

export interface NavGroup {
  label: string;
  items: NavEntry[];
}

export const NAV: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ title: 'Overview', to: '/admin', icon: LayoutDashboard, permission: 'view', end: true, keywords: ['dashboard', 'home'] }],
  },
  {
    label: 'Content',
    items: [
      { title: 'Episodes', to: '/admin/episodes', icon: Clapperboard, permission: 'view', keywords: ['podcast', 'interviews', 'audio', 'video'] },
      { title: 'Reports', to: '/admin/reports', icon: Newspaper, permission: 'view', keywords: ['articles', 'written'] },
      { title: 'Topics', to: '/admin/topics', icon: Tags, permission: 'view', keywords: ['categories', 'topic', 'menu', 'filters', 'haiti', 'immigration', 'politics', 'sports'] },
      { title: 'Archive', to: '/admin/archive', icon: Archive, permission: 'view', keywords: ['interviews', 'the talk'] },
      { title: 'Sponsors', to: '/admin/sponsors', icon: Handshake, permission: 'view', keywords: ['partners', 'fowennurses', 'ads'] },
      { title: 'Media library', to: '/admin/media', icon: Images, permission: 'view', keywords: ['images', 'photos', 'uploads'] },
    ],
  },
  {
    label: 'Inbox',
    items: [
      {
        title: 'Submissions',
        icon: Inbox,
        children: [
          { title: 'Booking & ads', to: '/admin/inbox/bookings', description: 'Event bookings and advertising requests from the Booking page.', icon: CalendarCheck, permission: 'view', badge: 'booking_new', keywords: ['requests', 'events', 'advertising'] },
          { title: 'Guest requests', to: '/admin/inbox/guests', description: 'Pitches from people who want to be on the show.', icon: Mic, permission: 'view', badge: 'guest_new', keywords: ['pitches'] },
          { title: 'Talent releases', to: '/admin/inbox/releases', description: 'Signed talent releases. They hold personal data.', icon: FileSignature, permission: 'view_releases', keywords: ['signatures', 'legal'] },
          { title: 'Subscribers', to: '/admin/inbox/subscribers', description: 'Briefing and premiere-alert sign-ups, ready to export.', icon: Mail, permission: 'view', keywords: ['newsletter', 'briefing', 'emails'] },
        ],
      },
    ],
  },
  {
    label: 'Members & supporters',
    items: [
      { title: 'Members', to: '/admin/members', icon: UserRound, permission: 'view', keywords: ['accounts', 'users', 'sign-ups', 'profiles'] },
      { title: 'Memberships', to: '/admin/memberships', icon: Crown, permission: 'view', badge: 'memberships_attention', keywords: ['vip', 'vip club', 'supporter', 'plans', 'pledges', 'subscription', 'renewals', 'payments'] },
      { title: 'Donations', to: '/admin/donations', icon: HandHeart, permission: 'view', badge: 'donations_unpaid', keywords: ['donate', 'gifts', 'donors', 'pledges', 'payments', 'fundraising'] },
      { title: 'Live sessions', to: '/admin/live', icon: CalendarClock, permission: 'view', keywords: ['premiere', 'q&a', 'zoom', 'events', 'gala', 'rsvp', 'vip'] },
      { title: 'Briefings', to: '/admin/briefings', icon: ScrollText, permission: 'view', keywords: ['vip briefing', 'letter', 'newsletter', 'members'] },
    ],
  },
  {
    label: 'Site',
    items: [
      { title: 'Homepage', to: '/admin/site/home', description: 'Section order, the “Our story” video, fundraising figures and credits.', icon: House, permission: 'view', keywords: ['sections', 'timeline', 'fundraising', 'story', 'appearances', 'clients'] },
      { title: 'Header & footer', to: '/admin/site/header', description: 'Navigation, the announcement bar, social links and the footer.', icon: PanelTop, permission: 'view', keywords: ['navigation', 'menu', 'ticker', 'announcement', 'social', 'footer'] },
      { title: 'Watch & podcast', to: '/admin/site/watch', description: 'James Reports TV channels and the podcast playlists.', icon: Tv, permission: 'view', keywords: ['tv', 'channels', 'playlists', 'youtube'] },
      { title: 'Page copy', to: '/admin/site/copy', description: 'The text of the Booking, Support and VIP Club pages, and page introductions.', icon: TextQuote, permission: 'view', keywords: ['booking', 'services', 'advertising', 'support', 'donate', 'vip', 'benefits', 'faq', 'intro', 'text'] },
      { title: 'About page', to: '/admin/site/about', description: 'The biography on the About page.', icon: UserRound, permission: 'view', keywords: ['bio', 'biography'] },
      { title: 'Brand & SEO', to: '/admin/site/brand', description: 'Site name, search-engine text, contact addresses and page images.', icon: Palette, permission: 'view', keywords: ['name', 'seo', 'contact', 'images', 'logo'] },
      { title: 'Legal pages', to: '/admin/site/legal', description: 'Terms of use, privacy policy and refund policy shown on the website.', icon: Scale, permission: 'view', keywords: ['terms', 'privacy', 'refunds', 'policy', 'legal'] },
      { title: 'Members & payments', to: '/admin/site/members', description: 'Card payments, the paid-plans switch and manual payment details.', icon: Wallet, permission: 'view', keywords: ['accounts', 'sign up', 'cash app', 'zelle', 'paypal', 'payment details', 'open'] },
    ],
  },
  {
    label: 'Administration',
    items: [
      { title: 'Team', to: '/admin/team', icon: Users, permission: 'view', keywords: ['users', 'roles', 'invite', 'access'] },
      { title: 'Audit log', to: '/admin/audit', icon: History, permission: 'view_audit', keywords: ['history', 'activity', 'changes'] },
    ],
  },
];

export const isParent = (e: NavEntry): e is NavParent => 'children' in e;

/** The navigation the given role may see (parents without visible children disappear). */
export function navFor(role: Role | null | undefined): NavGroup[] {
  return NAV.map((g) => ({
    ...g,
    items: g.items
      .map((e) => (isParent(e) ? { ...e, children: e.children.filter((c) => can(role, c.permission)) } : e))
      .filter((e) => (isParent(e) ? e.children.length > 0 : can(role, e.permission))),
  })).filter((g) => g.items.length > 0);
}

export function flatNav(role: Role | null | undefined): NavLeaf[] {
  return navFor(role).flatMap((g) => g.items.flatMap((e) => (isParent(e) ? e.children : [e])));
}

export function isActivePath(pathname: string, leaf: NavLeaf): boolean {
  if (leaf.end) return pathname === leaf.to || pathname === `${leaf.to}/`;
  return pathname === leaf.to || pathname.startsWith(`${leaf.to}/`);
}
