import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { BADGE_RANGE } from '@/admin/components/app-sidebar';
import { Page, PageHeader, usePageTitle } from '@/admin/components/common';
import { useAuth } from '@/admin/lib/auth';
import { useDashboard } from '@/admin/lib/data';
import { isParent, navFor, type BadgeKey, type NavLeaf } from '@/admin/nav';

const COPY: Record<'Site' | 'Inbox', { title: string; description: string }> = {
  Site: { title: 'Site settings', description: 'What the public website shows outside episodes, reports and the archive. Each page saves on its own.' },
  Inbox: { title: 'Inbox', description: 'What people sent from the website’s forms. Open a list to handle, mark or export them.' },
};

/**
 * /admin/site and /admin/inbox: the "Site" and "Inbox" breadcrumbs land here,
 * so each lists its pages (only the ones this role may open) instead of a blank page.
 */
export function SectionIndexPage({ group }: Readonly<{ group: 'Site' | 'Inbox' }>) {
  const { member } = useAuth();
  const copy = COPY[group];
  usePageTitle(copy.title);
  const badges: Partial<Record<BadgeKey, number>> = useDashboard(BADGE_RANGE.from, BADGE_RANGE.to).data?.pending ?? {};
  const leaves: NavLeaf[] = navFor(member?.role)
    .filter((g) => g.label === group)
    .flatMap((g) => g.items.flatMap((e) => (isParent(e) ? e.children : [e])));

  return (
    <Page width="narrow">
      <PageHeader title={copy.title} description={copy.description} />
      <ul className="divide-y rounded-xl border bg-card">
        {leaves.map((leaf) => {
          const waiting = leaf.badge ? badges[leaf.badge] : undefined;
          return (
            <li key={leaf.to}>
              <Link to={leaf.to} className="group flex items-center gap-4 px-4 py-4 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground group-hover:text-foreground">
                  <leaf.icon className="size-[18px]" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                    {leaf.title}
                    {waiting ? <span className="rounded-full bg-brand-red/10 px-1.5 text-[11px] font-semibold text-brand-red">{waiting} new</span> : null}
                  </span>
                  {leaf.description && <span className="mt-0.5 block text-sm text-muted-foreground">{leaf.description}</span>}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
    </Page>
  );
}
