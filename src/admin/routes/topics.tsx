import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Loader2, MoreHorizontal, Pencil, Plus, Tags, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm, useWatch, type Control } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { EmptyState, ErrorState, LoadingBlock, Page, PageHeader, Panel, useConfirm, usePageTitle } from '@/admin/components/common';
import { Field, TextAreaField, TextField } from '@/admin/components/form';
import { Button } from '@/admin/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/admin/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/admin/components/ui/dropdown-menu';
import { Input } from '@/admin/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/admin/components/ui/table';
import { useAuth } from '@/admin/lib/auth';
import { AdminError, must, toAdminError } from '@/admin/lib/errors';
import { sb } from '@/admin/lib/supabase';
import { contrastWithWhite, TOPICS_KEY, useTopics, type TopicRow } from '@/admin/lib/topics';

interface Usage {
  name: string;
  episodes: number;
  reports: number;
  guest_requests: number;
}

const USAGE_KEY = ['topics', 'usage'] as const;

function useTopicUsage() {
  return useQuery({
    queryKey: USAGE_KEY,
    queryFn: async () => {
      const rows = must(await sb.rpc('admin_topic_usage')) as Usage[];
      return Object.fromEntries(rows.map((r) => [r.name, r]));
    },
  });
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

const topicSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(40, 'Keep the name under 40 characters.'),
  description: z.string().trim().max(120, 'Keep it under 120 characters.'),
  color: z
    .string()
    .trim()
    .regex(HEX, 'Use a colour code like #00209F.')
    .refine((v) => contrastWithWhite(v) >= 4.5, 'White text is hard to read on this colour. Choose a darker shade.'),
});
type TopicForm = z.infer<typeof topicSchema>;

/** Keeps the row as it was when the dialog opened; refuses the save if someone changed it since. */
async function updateTopic(t: TopicRow, values: Partial<Omit<TopicRow, 'id' | 'updated_at'>>) {
  let q = sb.from('topics').update(values).eq('id', t.id);
  q = t.updated_at ? q.eq('updated_at', t.updated_at) : q.is('updated_at', null);
  const rows = must(await q.select('id')) as Array<{ id: string }>;
  if (rows.length === 0) throw new AdminError('conflict', 'Someone else changed this topic since you opened it. Close this and try again.');
}

function ColorField({ control, disabled }: Readonly<{ control: Control<TopicForm>; disabled: boolean }>) {
  return (
    <Controller
      control={control}
      name="color"
      render={({ field, fieldState }) => (
        <Field label="Colour" required error={fieldState.error?.message} description="Used behind episode covers and in the Episodes menu, with white text on top.">
          {({ id, describedBy, invalid }) => (
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="Pick a colour"
                className="h-9 w-12 shrink-0 cursor-pointer rounded-md border bg-transparent p-1 disabled:cursor-not-allowed"
                value={HEX.test(field.value) ? field.value : '#0B1F5C'}
                onChange={(e) => field.onChange(e.target.value.toUpperCase())}
                disabled={disabled}
              />
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                className="w-32 font-mono uppercase"
                maxLength={7}
                value={field.value}
                onChange={(e) => field.onChange(e.target.value)}
                onBlur={field.onBlur}
                ref={field.ref}
                name={field.name}
                disabled={disabled}
              />
            </div>
          )}
        </Field>
      )}
    />
  );
}

function TopicDialog({ topic, nextOrder, onClose }: Readonly<{ topic: TopicRow | 'new'; nextOrder: number; onClose: () => void }>) {
  const qc = useQueryClient();
  const isNew = topic === 'new';
  const form = useForm<TopicForm>({
    resolver: zodResolver(topicSchema),
    defaultValues: isNew ? { name: '', description: '', color: '#0B1F5C' } : { name: topic.name, description: topic.description, color: topic.color.toUpperCase() },
  });
  const [name, color] = useWatch({ control: form.control, name: ['name', 'color'] });
  const renaming = !isNew && name.trim() !== '' && name.trim() !== topic.name;

  const save = useMutation({
    mutationFn: async (v: TopicForm) => {
      const values = { name: v.name.trim(), description: v.description.trim(), color: v.color.toUpperCase() };
      if (isNew) must(await sb.from('topics').insert({ ...values, sort_order: nextOrder }));
      else await updateTopic(topic, values);
      return values.name;
    },
    onSuccess: async (saved) => {
      await qc.invalidateQueries({ queryKey: TOPICS_KEY });
      // A rename cascades to episodes, reports and guest requests.
      if (renaming) void qc.invalidateQueries({ queryKey: ['list'] });
      toast.success(isNew ? `“${saved}” was added. It now appears in the topic menus.` : renaming ? `Renamed to “${saved}” everywhere it’s used.` : `“${saved}” was saved.`);
      onClose();
    },
    onError: (err) => {
      const e = toAdminError(err);
      if (e.kind === 'validation' && e.message.includes('already used')) form.setError('name', { message: 'There is already a topic with this name.' });
      else toast.error(e.message);
    },
  });

  const busy = save.isPending;
  const preview = HEX.test(color) ? color : '#0B1F5C';
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isNew ? 'Add a topic' : `Edit “${topic.name}”`}</DialogTitle>
          <DialogDescription>Topics sort episodes and reports. They appear in the site’s Episodes menu, the episode filters and the guest request form.</DialogDescription>
        </DialogHeader>
        <form id="topic-form" className="grid gap-4" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))}>
          <TextField
            control={form.control}
            name="name"
            label="Name"
            required
            max={40}
            disabled={busy}
            description={renaming ? 'Renaming changes it on every episode, report and guest request that uses it.' : undefined}
          />
          <TextAreaField control={form.control} name="description" label="Short description" description="Shown under the name in the Episodes menu." max={120} rows={2} disabled={busy} />
          <ColorField control={form.control} disabled={busy} />
          <div aria-hidden="true" className="flex items-center gap-3 rounded-lg border p-3">
            <span className="grid h-12 w-20 shrink-0 place-items-end justify-start rounded-md p-1.5 text-[10px] font-semibold uppercase tracking-wide text-white" style={{ background: preview }}>
              {name.trim() || 'Topic'}
            </span>
            <span className="text-[13px] text-muted-foreground">How a cover in this topic looks on the site.</span>
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="topic-form" disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />} {isNew ? 'Add topic' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function usedBy(u: Usage | undefined): string {
  if (!u) return '—';
  const parts = [
    u.episodes > 0 && `${u.episodes} episode${u.episodes === 1 ? '' : 's'}`,
    u.reports > 0 && `${u.reports} report${u.reports === 1 ? '' : 's'}`,
    u.guest_requests > 0 && `${u.guest_requests} guest request${u.guest_requests === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Not used yet';
}

const inUse = (u: Usage | undefined) => !u || u.episodes + u.reports + u.guest_requests > 0;

export function TopicsPage() {
  usePageTitle('Topics');
  const { can } = useAuth();
  const topics = useTopics();
  const usage = useTopicUsage();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<TopicRow | 'new' | null>(null);
  const canEdit = can('edit_content');
  const canDelete = can('delete');
  const list = topics.data ?? [];

  const move = useMutation({
    mutationFn: async ({ index, by }: { index: number; by: -1 | 1 }) => {
      const next = [...list];
      const [t] = next.splice(index, 1);
      next.splice(index + by, 0, t);
      // Renumber 1..n and save only the rows whose position changed.
      const changed = next.map((row, i) => ({ row, order: i + 1 })).filter(({ row, order }) => row.sort_order !== order);
      for (const { row, order } of changed) await updateTopic(row, { sort_order: order });
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: TOPICS_KEY }),
    onError: (err) => toast.error(toAdminError(err).message),
  });

  const remove = useMutation({
    mutationFn: async (t: TopicRow) => must(await sb.from('topics').delete().eq('id', t.id).select('id')),
    onSuccess: (_, t) => {
      void qc.invalidateQueries({ queryKey: TOPICS_KEY });
      toast.success(`“${t.name}” was deleted.`);
    },
    onError: (err) => toast.error(toAdminError(err).message),
  });

  const deleteTopic = async (t: TopicRow) => {
    const ok = await confirm({
      title: `Delete “${t.name}”?`,
      description: 'It disappears from the topic menus on the site and in the admin. Nothing uses it, so no content changes.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (ok) remove.mutate(t);
  };

  return (
    <Page>
      <PageHeader
        title="Topics"
        description="The categories of episodes, reports and guest requests. The list here is what the topic menus show, in this order."
        actions={
          canEdit && (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden="true" /> Add a topic
            </Button>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 rounded-xl border bg-card">
          {topics.isPending ? (
            <LoadingBlock rows={5} className="p-5" />
          ) : topics.isError ? (
            <div className="p-5">
              <ErrorState error={topics.error} onRetry={() => void topics.refetch()} />
            </div>
          ) : list.length === 0 ? (
            <EmptyState
              icon={Tags}
              title="No topics yet"
              description="Episodes and reports need a topic. Add one to start."
              action={canEdit && <Button onClick={() => setEditing('new')}><Plus aria-hidden="true" /> Add a topic</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  {canEdit && <TableHead className="w-[84px]">Order</TableHead>}
                  <TableHead>Topic</TableHead>
                  <TableHead className="hidden w-[38%] md:table-cell">Used by</TableHead>
                  {canEdit && <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((t, i) => {
                  const u = usage.data?.[t.name];
                  return (
                    <TableRow key={t.id}>
                      {canEdit && (
                        <TableCell>
                          <div className="flex gap-1">
                            <Button variant="ghost" size="icon" className="size-7" aria-label={`Move ${t.name} up`} disabled={i === 0 || move.isPending} onClick={() => move.mutate({ index: i, by: -1 })}>
                              <ArrowUp aria-hidden="true" />
                            </Button>
                            <Button variant="ghost" size="icon" className="size-7" aria-label={`Move ${t.name} down`} disabled={i === list.length - 1 || move.isPending} onClick={() => move.mutate({ index: i, by: 1 })}>
                              <ArrowDown aria-hidden="true" />
                            </Button>
                          </div>
                        </TableCell>
                      )}
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-3">
                          <span aria-hidden="true" className="size-3.5 shrink-0 rounded-[4px] ring-1 ring-inset ring-foreground/20" style={{ background: t.color }} />
                          <div className="min-w-0">
                            <p className="truncate font-medium">{t.name}</p>
                            {t.description && <p className="truncate text-[12px] text-muted-foreground">{t.description}</p>}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden text-[13px] text-muted-foreground md:table-cell">{usage.isPending ? '…' : usedBy(u)}</TableCell>
                      {canEdit && (
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${t.name}`}>
                                <MoreHorizontal aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => setEditing(t)}>
                                <Pencil aria-hidden="true" /> Edit
                              </DropdownMenuItem>
                              {canDelete && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem variant="destructive" disabled={inUse(u)} onSelect={() => void deleteTopic(t)}>
                                    <Trash2 aria-hidden="true" /> {inUse(u) && u ? 'In use, can’t delete' : 'Delete'}
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
        <Panel title="How topics work" className="self-start">
          <ul className="space-y-3 text-[13px] text-muted-foreground">
            <li>New topics appear at once in the Topic menus of the episode and report editors, the site’s Episodes menu and filters, and the guest request form.</li>
            <li>Renaming a topic renames it on every episode, report and guest request that uses it.</li>
            <li>A topic can be deleted only when nothing uses it. Move its episodes and reports to another topic first.</li>
          </ul>
          {!canEdit && <p className="mt-5 border-t pt-4 text-[13px] text-muted-foreground">Editors, admins and owners can add and edit topics.</p>}
          {canEdit && !canDelete && <p className="mt-5 border-t pt-4 text-[13px] text-muted-foreground">Only admins and owners can delete topics.</p>}
        </Panel>
      </div>
      {editing && <TopicDialog topic={editing} nextOrder={list.reduce((m, t) => Math.max(m, t.sort_order), 0) + 1} onClose={() => setEditing(null)} />}
    </Page>
  );
}
