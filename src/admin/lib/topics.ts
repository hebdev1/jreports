import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { must } from './errors';
import { sb } from './supabase';

/** A category of episodes, reports and guest requests (Content → Topics). */
export interface TopicRow {
  id: string;
  name: string;
  description: string;
  color: string;
  sort_order: number;
  updated_at: string | null;
}

export const TOPICS_KEY = ['topics'] as const;

export function useTopics() {
  return useQuery({
    queryKey: TOPICS_KEY,
    queryFn: async () => must(await sb.from('topics').select('id, name, description, color, sort_order, updated_at').order('sort_order').order('name')) as TopicRow[],
    staleTime: 60_000,
  });
}

/** The topics as select options, in display order (empty while loading). */
export function useTopicOptions(): ReadonlyArray<{ value: string; label: string }> {
  const { data } = useTopics();
  return useMemo(() => (data ?? []).map((t) => ({ value: t.name, label: t.name })), [data]);
}

/** WCAG contrast ratio of white text on a #RRGGBB colour. */
export function contrastWithWhite(hex: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return 0;
  const [r, g, b] = m.slice(1).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05);
}
