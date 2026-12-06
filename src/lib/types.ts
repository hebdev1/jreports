import type { RichDoc } from './richtext';

/** A topic's name. The list is managed in the admin (Content → Topics). */
export type Topic = string;

/** A topic as the site shows it: its name, the line under it in the Episodes menu and its cover colour. */
export interface TopicInfo {
  name: string;
  description: string;
  color: string;
}

export const LANG_CODES = ['EN', 'FR', 'KR', 'ES'] as const;
export type LangCode = (typeof LANG_CODES)[number];

export const LANGUAGES = ['English', 'Français', 'Kreyòl', 'Español'] as const;
export type Language = (typeof LANGUAGES)[number];

export interface Chapter {
  at: number; // seconds from the start
  label: string;
}

export interface Episode {
  id: string;
  number: number;
  title: string;
  dek: string;
  guest: string;
  topic: Topic;
  language: LangCode;
  durationSeconds: number;
  publishedOn: string; // ISO date
  youtubeId: string | null;
  audioUrl: string | null;
  chapters: Chapter[];
  image?: PublicMedia | null;
  /** An uploaded video file, played on the episode page. */
  video?: PublicMedia | null;
  /** Set when there is an uploaded video; a members-only one is fetched through a short-lived link. */
  videoId?: string | null;
  seoTitle?: string;
  seoDescription?: string;
  access?: Access;
  /** When an early-access episode opens to everyone (null: no early access). */
  publicAt?: string | null;
}

/** Who may open an episode or report. */
export type Access = 'public' | 'supporter' | 'vip';

/** What visitors may see of an item they can't open yet (content_teasers()). */
export interface Teaser {
  entity: 'episodes' | 'reports';
  id: string;
  title: string;
  summary: string;
  topic: Topic;
  language: LangCode | null;
  publishedOn: string;
  number: number | null;
  image: { url: string; alt: string } | null;
  access: Access;
  publicAt: string | null;
}

export interface Report {
  id: string;
  topic: Topic;
  title: string;
  dek: string;
  readMinutes: number;
  publishedOn: string;
  url: string | null;
  /** True when the report has its own article page with full text. */
  hasArticle?: boolean;
  author?: string;
  image?: PublicMedia | null;
  access?: Access;
  publicAt?: string | null;
}

/** A report with its article text, for /reports/:id. */
export interface ReportArticle extends Report {
  body: RichDoc | null;
  seoTitle: string;
  seoDescription: string;
}

export interface ArchiveItem {
  id: number;
  name: string;
  show: string;
  imageUrl: string;
  href: string;
}

/** An image from the media library (the admin's "Media" section). */
export interface PublicMedia {
  id: string;
  source: 'bundled' | 'storage';
  url: string;
  alt: string;
  width: number | null;
  height: number | null;
  mime_type?: string;
}

export interface Sponsor {
  id: string;
  name: string;
  /** Trailing part of the name shown in red, e.g. "Nurses" in FowenNurses. */
  nameAccent: string;
  tagline: string;
  websiteUrl: string | null;
  phone: string;
  image: PublicMedia | null;
  thanksText: string;
  thanksImage: PublicMedia | null;
  placements: Array<'home_feature' | 'home_thanks'>;
}
