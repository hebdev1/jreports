import { ExternalLink, Loader2, Save } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingBlock, Page, PageHeader, Panel, usePageTitle, useUnsavedGuard } from '@/admin/components/common';
import { Button } from '@/admin/components/ui/button';
import { Input } from '@/admin/components/ui/input';
import { Label } from '@/admin/components/ui/label';
import { useAuth } from '@/admin/lib/auth';
import { useSaveConfig, useSiteConfig } from '@/admin/lib/data';
import { toAdminError } from '@/admin/lib/errors';
import { hasText, isRichDoc, type RichDoc } from '@/lib/richtext';
import { LEGAL_PATHS, type LegalKey, type LegalPage, type SiteConfig } from '@/lib/siteConfig';

const RichTextEditor = lazy(() => import('@/admin/components/rich-text-editor').then((m) => ({ default: m.RichTextEditor })));

const PAGES: Array<{ key: LegalKey; hint: string }> = [
  { key: 'terms', hint: 'The rules for using the site, accounts and memberships.' },
  { key: 'privacy', hint: 'What the site collects (forms, accounts, payments), why, and how people reach you about it.' },
  { key: 'refunds', hint: 'How cancellations and refunds work for plans and donations. Stripe asks for this before live payments.' },
];

/**
 * Site → Legal pages: terms of use, privacy policy and refund policy, shown at
 * /terms, /privacy and /refunds. The footer links a page only once it has text.
 */
export function LegalSettingsPage() {
  usePageTitle('Legal pages');
  const { can } = useAuth();
  const config = useSiteConfig();
  const save = useSaveConfig('legal');
  const saved = config.data?.config.legal;
  const row = config.data?.rows.legal;
  const [draft, setDraft] = useState<SiteConfig['legal'] | null>(null);
  const [dirty, setDirty] = useState(false);
  useUnsavedGuard(dirty);

  useEffect(() => {
    if (saved && !dirty) setDraft(structuredClone(saved));
    // Reload the form only when the stored version changes and nothing is being edited.
  }, [saved, row?.version]);

  if (config.isError) return <Page><ErrorState error={config.error} onRetry={() => void config.refetch()} /></Page>;
  if (!draft) return <Page><LoadingBlock rows={8} /></Page>;

  const editable = can('manage_settings');
  const set = (key: LegalKey, patch: Partial<LegalPage>) => {
    setDraft((d) => (d ? { ...d, [key]: { ...d[key], ...patch } } : d));
    setDirty(true);
  };

  const onSave = async () => {
    if (!row) return toast.error('The legal pages aren’t set up in the database yet.');
    for (const p of PAGES) {
      if (!draft[p.key].title.trim()) return toast.error('Every page needs a title.');
      if (draft[p.key].body !== null && !isRichDoc(draft[p.key].body)) return toast.error('A page’s text couldn’t be read. Reload and try again.');
    }
    try {
      const value = Object.fromEntries(PAGES.map((p) => [p.key, { ...draft[p.key], title: draft[p.key].title.trim(), body: hasText(draft[p.key].body) ? draft[p.key].body : null }])) as SiteConfig['legal'];
      await save.mutateAsync({ value, version: row.version });
      setDirty(false);
      toast.success('Legal pages saved. The website shows them on the next page load.');
    } catch (err) {
      toast.error(toAdminError(err).message);
    }
  };

  return (
    <Page width="narrow">
      <PageHeader
        title="Legal pages"
        description="Terms of use, privacy policy and refund policy, published on the website. Have them reviewed before card payments go live. Drafts for review are in the repository under docs/legal."
        actions={
          editable && (
            <Button onClick={() => void onSave()} disabled={!dirty || save.isPending}>
              {save.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />} Save
            </Button>
          )
        }
      />
      <div className="grid gap-6">
        {PAGES.map((p) => {
          const page = draft[p.key];
          const live = hasText(saved?.[p.key].body);
          return (
            <Panel
              key={p.key}
              title={page.title || 'Untitled'}
              description={p.hint}
              actions={
                live ? (
                  <Button variant="ghost" size="sm" asChild>
                    <a href={LEGAL_PATHS[p.key]} target="_blank" rel="noopener">
                      View <ExternalLink aria-hidden="true" />
                    </a>
                  </Button>
                ) : (
                  <span className="text-[12px] text-muted-foreground">Not on the site yet</span>
                )
              }
            >
              <div className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
                  <div className="grid gap-1.5">
                    <Label htmlFor={`legal-${p.key}-title`}>Title</Label>
                    <Input id={`legal-${p.key}-title`} value={page.title} maxLength={120} disabled={!editable} onChange={(e) => set(p.key, { title: e.target.value })} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`legal-${p.key}-date`}>Last updated</Label>
                    <Input id={`legal-${p.key}-date`} type="date" value={page.updatedOn} disabled={!editable} onChange={(e) => set(p.key, { updatedOn: e.target.value })} />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <span className="text-sm font-medium">Text</span>
                  <Suspense fallback={<div role="status" aria-label="Loading the editor" className="h-[360px] animate-pulse rounded-lg border bg-muted" />}>
                    <RichTextEditor label={`${page.title} text`} value={(isRichDoc(page.body) ? page.body : null) as RichDoc | null} onChange={(v) => set(p.key, { body: v })} disabled={!editable} />
                  </Suspense>
                  <p className="text-[12px] text-muted-foreground">Leave it empty to keep the page off the site; the footer then uses the link set in Header &amp; footer, if any.</p>
                </div>
              </div>
            </Panel>
          );
        })}
      </div>
    </Page>
  );
}
