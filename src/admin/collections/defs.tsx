import { Archive, AudioLines, Clapperboard, FileText, Film, Handshake, ImageIcon, Newspaper, Video } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Controller, useFieldArray, useWatch, type Control, type FieldValues, type Path, type UseFormReturn } from 'react-hook-form';
import { z } from 'zod';
import { FormSection, SelectField, TextAreaField, TextField } from '@/admin/components/form';
import { ListField } from '@/admin/components/list-field';
import { MediaField, MediaPickerDialog, MediaThumb } from '@/admin/components/media-picker';
import { Button } from '@/admin/components/ui/button';
import { Checkbox } from '@/admin/components/ui/checkbox';
import { Input } from '@/admin/components/ui/input';
import { useMediaByIds } from '@/admin/lib/data';
import { formatDay, todayIso } from '@/admin/lib/format';
import { useTopicOptions } from '@/admin/lib/topics';
import { hasText, isRichDoc, readMinutes, type RichDoc } from '@/lib/richtext';
import { LANG_CODES } from '@/lib/types';
import type { CollectionDef, ContentRow } from './framework';
import { isHttps, parseClock, slugify, toClock, youtubeId } from './helpers';

// The article editor (TipTap) is large; it loads only when a report is opened.
const RichTextEditor = lazy(() => import('@/admin/components/rich-text-editor').then((m) => ({ default: m.RichTextEditor })));

const LANG_OPTIONS = [
  { value: 'EN', label: 'English' },
  { value: 'FR', label: 'Français' },
  { value: 'KR', label: 'Kreyòl' },
  { value: 'ES', label: 'Español' },
];
/** The Topic menu of the episode and report editors: the topics managed in Content → Topics. */
function TopicField<T extends FieldValues>({ control, disabled }: Readonly<{ control: Control<T>; disabled: boolean }>) {
  const options = useTopicOptions();
  return (
    <SelectField
      control={control}
      name={'topic' as Path<T>}
      label="Topic"
      required
      options={options}
      disabled={disabled}
      description={
        <>
          Add or rename topics in <Link to="/admin/topics" className="underline underline-offset-2">Topics</Link>.
        </>
      }
    />
  );
}

const LANG_LABEL = Object.fromEntries(LANG_OPTIONS.map((o) => [o.value, o.label]));
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CLOCK = /^(\d{1,2}:)?\d{1,3}:\d{2}$/;

// Who may open an episode or report (enforced by the database's read rules).
const ACCESS = ['public', 'supporter', 'vip'] as const;
const EARLY = ['0', '24', '48', '72'] as const;
const ACCESS_OPTIONS = [
  { value: 'public', label: 'Everyone' },
  { value: 'supporter', label: 'Supporters and VIP members' },
  { value: 'vip', label: 'VIP members only' },
];
const EARLY_OPTIONS = [
  { value: '0', label: 'No early access' },
  { value: '24', label: 'VIP members 24 hours early' },
  { value: '48', label: 'VIP members 48 hours early' },
  { value: '72', label: 'VIP members 72 hours early' },
];
const accessFields = { access: z.enum(ACCESS), early: z.enum(EARLY) };
type AccessForm = { access: (typeof ACCESS)[number]; early: (typeof EARLY)[number] };
interface AccessRow {
  access: (typeof ACCESS)[number];
  early_access_hours: number;
  public_at: string | null;
}
const accessFromRow = (r: Partial<AccessRow>): AccessForm => ({ access: r.access ?? 'public', early: String(r.early_access_hours ?? 0) as AccessForm['early'] });
// Early access only applies to items everyone gets later.
const accessToRow = (f: AccessForm) => ({ access: f.access, early_access_hours: f.access === 'public' ? Number(f.early) : 0 });

function AccessSection<T extends AccessForm & FieldValues>({ control, disabled, noun, publicAt }: Readonly<{ control: Control<T>; disabled: boolean; noun: 'episode' | 'report'; publicAt?: string | null }>) {
  const access = useWatch({ control, name: 'access' as Path<T> }) as AccessForm['access'];
  return (
    <FormSection title="Who can open it" description={`Members see it on the site once signed in. Everyone else sees its title and picture with a way to join, never the ${noun} itself.`}>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField control={control} name={'access' as Path<T>} label="Open to" required options={ACCESS_OPTIONS} disabled={disabled} />
        {access === 'public' && (
          <SelectField
            control={control}
            name={'early' as Path<T>}
            label="Early access"
            options={EARLY_OPTIONS}
            disabled={disabled}
            description={publicAt ? `Opened to everyone ${new Date(publicAt) > new Date() ? 'on' : 'since'} ${new Date(publicAt).toLocaleString()}.` : 'Counted from when it is first published.'}
          />
        )}
      </div>
      {noun === 'episode' && (
        <p className="text-[12px] text-muted-foreground">For members-only or early-access episodes, use a members-only video and keep the YouTube video unlisted until it opens to everyone: the site hides the YouTube link, but YouTube itself doesn’t.</p>
      )}
    </FormSection>
  );
}

function AccessCell({ r }: Readonly<{ r: Partial<AccessRow> }>) {
  if (r.access === 'vip') return <span className="text-xs font-semibold text-primary">VIP only</span>;
  if (r.access === 'supporter') return <span className="text-xs font-semibold text-info">Supporters</span>;
  if (r.early_access_hours) return <span className="text-xs text-muted-foreground">{r.public_at && new Date(r.public_at) > new Date() ? 'VIP early access' : `VIP ${r.early_access_hours} h early`}</span>;
  return <span className="text-xs text-muted-foreground">Everyone</span>;
}

// ================================================================ episodes

const episodeSchema = z
  .object({
    id: z.string().trim().min(1, 'Enter a URL slug.').max(80, 'Keep it under 80 characters.').regex(SLUG, 'Use lowercase letters, numbers and hyphens, e.g. ep-49.'),
    number: z.number({ error: 'Enter the episode number.' }).int('Use a whole number.').positive('Episode numbers start at 1.').max(100000),
    title: z.string().trim().min(1, 'Enter a title.').max(200, 'Keep the title under 200 characters.'),
    dek: z.string().trim().max(600, 'Keep the summary under 600 characters.'),
    guest: z.string().trim().max(200, 'Keep this under 200 characters.'),
    topic: z.string().min(1, 'Choose a topic.'),
    language: z.enum(LANG_CODES, { error: 'Choose a language.' }),
    duration: z.string().trim().regex(CLOCK, 'Use minutes:seconds, e.g. 58:12, or h:mm:ss.').refine((v) => parseClock(v) > 0, 'Enter a duration longer than 0:00.'),
    published_on: z.string().regex(DAY, 'Choose the release date.'),
    youtube: z.string().trim().refine((v) => v === '' || youtubeId(v) !== null, 'Paste a YouTube video link or its 11-character ID.'),
    audio_url: z.string().trim().max(500).refine((v) => v === '' || isHttps(v), 'Use an https:// link to the audio file.'),
    video_id: z.string().nullable(),
    chapters: z.array(z.object({ time: z.string().trim().regex(CLOCK, 'Use m:ss'), label: z.string().trim().min(1, 'Add a label.').max(120, 'Keep it under 120 characters.') })).max(30),
    image_id: z.string().nullable(),
    seo_title: z.string().trim().max(70, 'Search engines show about 70 characters.'),
    seo_description: z.string().trim().max(200, 'Keep it under 200 characters.'),
    ...accessFields,
  })
  .superRefine((v, ctx) => {
    const total = parseClock(v.duration);
    v.chapters.forEach((c, i) => {
      const at = parseClock(c.time);
      if (!Number.isNaN(at) && !Number.isNaN(total) && at >= total) ctx.addIssue({ code: 'custom', path: ['chapters', i, 'time'], message: 'This is after the end of the episode.' });
    });
  });
type EpisodeForm = z.infer<typeof episodeSchema>;

interface EpisodeRow extends ContentRow, Partial<AccessRow> {
  id: string;
  number: number;
  title: string;
  dek: string;
  guest: string;
  topic: string;
  language: (typeof LANG_CODES)[number];
  duration_seconds: number;
  published_on: string;
  youtube_id: string | null;
  audio_url: string | null;
  video_id: string | null;
  chapters: Array<{ at: number; label: string }>;
  image_id: string | null;
  seo_title: string;
  seo_description: string;
}

function EpisodeFields({ form, disabled, isNew }: Readonly<{ form: UseFormReturn<EpisodeForm>; disabled: boolean; isNew: boolean }>) {
  const { control } = form;
  const chapters = useFieldArray({ control, name: 'chapters' });
  const number = useWatch({ control, name: 'number' });
  const youtube = useWatch({ control, name: 'youtube' });
  const videoId = useWatch({ control, name: 'video_id' });
  const access = useWatch({ control, name: 'access' });
  const early = useWatch({ control, name: 'early' });
  // Gated or early-access episodes need a members-only video (the database checks this too).
  const membersVideo = access !== 'public' || early !== '0';
  const video = useMediaByIds([videoId]).data?.[videoId ?? ''];
  const parsedYt = youtube ? youtubeId(youtube) : null;

  // A newly chosen video fills in an empty duration.
  useEffect(() => {
    if (video?.duration_seconds && !form.getValues('duration')) form.setValue('duration', toClock(video.duration_seconds), { shouldDirty: true, shouldValidate: true });
  }, [video, form]);

  // Suggest the slug from the episode number while creating.
  useEffect(() => {
    if (isNew && number && !form.getFieldState('id').isDirty) form.setValue('id', `ep-${number}`, { shouldValidate: false });
  }, [isNew, number, form]);

  return (
    <>
      <FormSection title="Episode">
        <div className="grid gap-4 sm:grid-cols-[120px_1fr]">
          <TextField control={control} name="number" label="Number" type="number" inputMode="numeric" required disabled={disabled} />
          <TextField control={control} name="title" label="Title" required max={200} disabled={disabled} />
        </div>
        <TextAreaField control={control} name="dek" label="Summary" description="One or two sentences shown under the title." max={600} disabled={disabled} />
        <TextField control={control} name="guest" label="Guest line" description="E.g. “With an immigration attorney”." max={200} disabled={disabled} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TopicField control={control} disabled={disabled} />
          <SelectField control={control} name="language" label="Language" required options={LANG_OPTIONS} disabled={disabled} />
          <TextField control={control} name="published_on" label="Release date" type="date" required disabled={disabled} description="Episodes are listed newest first by this date." />
          <TextField control={control} name="duration" label="Duration" required placeholder="58:12" disabled={disabled} />
        </div>
        <TextField
          control={control}
          name="id"
          label="URL slug"
          required
          disabled={disabled || !isNew}
          description={isNew ? 'Used in the episode’s address: /episodes/your-slug. It can’t be changed after creation.' : `Address: /episodes/${form.getValues('id')}. Fixed after creation so shared links keep working.`}
        />
      </FormSection>

      <AccessSection control={control} disabled={disabled} noun="episode" />

      <FormSection title="Watch and listen" description="Play buttons only appear on the site when the episode has a video or an audio file.">
        <Controller
          control={control}
          name="video_id"
          render={({ field }) => (
            <MediaField
              kind="video"
              label="Video file"
              value={field.value}
              onChange={field.onChange}
              disabled={disabled}
              membersOnly={membersVideo}
              description="Plays on the episode page itself. Upload an MP4 (H.264) for every browser. When the episode also has a YouTube link, visitors can still open it on YouTube."
            />
          )}
        />
        <TextField
          control={control}
          name="youtube"
          label="YouTube video"
          placeholder="https://www.youtube.com/watch?v=…"
          disabled={disabled}
          description={parsedYt ? `Video ID: ${parsedYt}` : 'Paste the video link or ID. Leave empty if the episode isn’t on YouTube yet.'}
        />
        <TextField control={control} name="audio_url" label="Audio file (https link)" placeholder="https://…/episode.mp3" disabled={disabled} description="An MP3 or M4A URL. Enables the site’s audio player." />
        <ListField
          label="Chapters"
          description="Timestamps listed on the episode page. Visitors can jump to them when the episode has a video or audio."
          items={chapters.fields}
          getKey={(f) => f.id}
          max={30}
          addLabel="Add chapter"
          disabled={disabled}
          onAdd={() => chapters.append({ time: '', label: '' })}
          onRemove={chapters.remove}
          onMove={chapters.move}
          renderItem={(_, i) => (
            <div className="grid gap-2 sm:grid-cols-[100px_1fr]">
              <Controller
                control={control}
                name={`chapters.${i}.time`}
                render={({ field, fieldState }) => (
                  <div>
                    <Input {...field} placeholder="4:12" aria-label={`Chapter ${i + 1} time`} aria-invalid={Boolean(fieldState.error) || undefined} disabled={disabled} />
                    {fieldState.error && <p className="mt-1 text-[11px] text-destructive">{fieldState.error.message}</p>}
                  </div>
                )}
              />
              <Controller
                control={control}
                name={`chapters.${i}.label`}
                render={({ field, fieldState }) => (
                  <div>
                    <Input {...field} placeholder="Where things stand today" aria-label={`Chapter ${i + 1} label`} aria-invalid={Boolean(fieldState.error) || undefined} disabled={disabled} />
                    {fieldState.error && <p className="mt-1 text-[11px] text-destructive">{fieldState.error.message}</p>}
                  </div>
                )}
              />
            </div>
          )}
        />
      </FormSection>

      <FormSection title="Image">
        <Controller
          control={control}
          name="image_id"
          render={({ field }) => (
            <MediaField
              label="Episode image"
              value={field.value}
              onChange={field.onChange}
              disabled={disabled}
              description="Shown on the episode page. Without one, the default episode image (Brand & SEO → Page images) is used."
            />
          )}
        />
      </FormSection>

      <FormSection title="Search and sharing" description="Optional. Defaults to the episode title and summary.">
        <TextField control={control} name="seo_title" label="Search title" max={70} disabled={disabled} />
        <TextAreaField control={control} name="seo_description" label="Search description" max={200} rows={2} disabled={disabled} />
      </FormSection>
    </>
  );
}

export const episodesDef: CollectionDef<EpisodeForm, EpisodeRow> = {
  entity: 'episodes',
  singular: 'Episode',
  plural: 'Episodes',
  basePath: '/admin/episodes',
  description: 'Interviews shown on Home, Episodes and each episode page. Only published episodes are visible to visitors.',
  icon: Clapperboard,
  listSelect: 'id, number, title, guest, topic, language, published_on, youtube_id, audio_url, video_id, access, early_access_hours, public_at, status, version, updated_at, published_at',
  idOf: (r) => r.id,
  titleOf: (r) => r.title,
  searchColumns: ['title', 'guest', 'id'],
  sorts: [
    { value: 'newest', label: 'Newest release', column: 'published_on', ascending: false },
    { value: 'number', label: 'Episode number', column: 'number', ascending: false },
    { value: 'updated', label: 'Recently edited', column: 'updated_at', ascending: false },
    { value: 'title', label: 'Title A–Z', column: 'title', ascending: true },
  ],
  filters: [
    { key: 'topic', label: 'Topic', options: useTopicOptions },
    { key: 'language', label: 'Language', options: LANG_OPTIONS },
  ],
  columns: [
    {
      header: 'Episode',
      className: 'w-[40%]',
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">
            <span className="mr-1.5 text-muted-foreground">EP {r.number}</span>
            {r.title}
          </span>
          {r.guest && <span className="truncate text-xs font-normal text-muted-foreground">{r.guest}</span>}
        </span>
      ),
    },
    { header: 'Topic', className: 'hidden lg:table-cell', cell: (r) => r.topic },
    { header: 'Open to', className: 'hidden xl:table-cell', cell: (r) => <AccessCell r={r} /> },
    { header: 'Language', className: 'hidden lg:table-cell', cell: (r) => LANG_LABEL[r.language] },
    { header: 'Released', className: 'hidden sm:table-cell whitespace-nowrap', cell: (r) => formatDay(r.published_on) },
    {
      header: 'Media',
      className: 'hidden md:table-cell',
      cell: (r) =>
        r.youtube_id || r.audio_url || r.video_id ? (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            {r.video_id && <Film className="size-4" aria-label="Uploaded video" />}
            {r.youtube_id && <Video className="size-4" aria-label="YouTube video" />}
            {r.audio_url && <AudioLines className="size-4" aria-label="Audio file" />}
          </span>
        ) : (
          <span className="text-xs text-warning">No video or audio</span>
        ),
    },
  ],
  schema: episodeSchema,
  empty: () => ({
    id: '', number: null as unknown as number, title: '', dek: '', guest: '', topic: '', language: 'EN', duration: '', published_on: todayIso(),
    youtube: '', audio_url: '', video_id: null, chapters: [], image_id: null, seo_title: '', seo_description: '', access: 'public', early: '0',
  }),
  fromRow: (r) => ({
    id: r.id, number: r.number, title: r.title, dek: r.dek ?? '', guest: r.guest ?? '', topic: r.topic, language: r.language,
    duration: toClock(r.duration_seconds), published_on: r.published_on, youtube: r.youtube_id ?? '', audio_url: r.audio_url ?? '', video_id: r.video_id ?? null,
    chapters: (r.chapters ?? []).map((c) => ({ time: toClock(c.at), label: c.label })), image_id: r.image_id ?? null,
    seo_title: r.seo_title ?? '', seo_description: r.seo_description ?? '', ...accessFromRow(r),
  }),
  toRow: (f) => ({
    number: f.number, title: f.title.trim(), dek: f.dek.trim(), guest: f.guest.trim(), topic: f.topic, language: f.language,
    duration_seconds: parseClock(f.duration), published_on: f.published_on, youtube_id: f.youtube ? youtubeId(f.youtube) : null,
    audio_url: f.audio_url.trim() || null, video_id: f.video_id, chapters: f.chapters.map((c) => ({ at: parseClock(c.time), label: c.label.trim() })).sort((a, b) => a.at - b.at),
    image_id: f.image_id, seo_title: f.seo_title.trim(), seo_description: f.seo_description.trim(), ...accessToRow(f),
  }),
  makeId: (f) => f.id.trim(),
  Fields: EpisodeFields,
  publicUrl: (r) => `/episodes/${encodeURIComponent(r.id)}`,
  previewUrl: (id) => `/episodes/${encodeURIComponent(id)}?preview=1`,
};

// ================================================================= reports

const MAX_BODY_CHARS = 900_000;

const reportSchema = z
  .object({
    id: z.string().trim().min(1, 'Enter a slug.').max(120).regex(SLUG, 'Use lowercase letters, numbers and hyphens.'),
    title: z.string().trim().min(1, 'Enter a title.').max(200),
    dek: z.string().trim().max(600),
    topic: z.string().min(1, 'Choose a topic.'),
    author: z.string().trim().max(120, 'Keep the byline under 120 characters.'),
    read_minutes: z.number({ error: 'Enter the reading time.' }).int().min(1, 'At least 1 minute.').max(120, 'At most 120 minutes.'),
    published_on: z.string().regex(DAY, 'Choose the publication date.'),
    url: z.string().trim().max(500).refine((v) => v === '' || isHttps(v), 'Use an https:// link.'),
    body: z.custom<RichDoc | null>((v) => v === null || isRichDoc(v), 'The article text couldn’t be read. Reload and try again.'),
    image_id: z.string().nullable(),
    seo_title: z.string().trim().max(70, 'Search engines show about 70 characters.'),
    seo_description: z.string().trim().max(200, 'Keep it under 200 characters.'),
    ...accessFields,
  })
  .superRefine((v, ctx) => {
    if (v.body && JSON.stringify(v.body).length > MAX_BODY_CHARS) ctx.addIssue({ code: 'custom', path: ['body'], message: 'The article is too long to save. Split it into two reports.' });
  });
type ReportForm = z.infer<typeof reportSchema>;

interface ReportRow extends ContentRow, Partial<AccessRow> {
  id: string;
  title: string;
  dek: string;
  topic: string;
  author: string;
  read_minutes: number;
  published_on: string;
  url: string | null;
  body?: RichDoc | null;
  article?: string | null;
  image_id: string | null;
  seo_title: string;
  seo_description: string;
}

function ReportFields({ form, disabled, isNew }: Readonly<{ form: UseFormReturn<ReportForm>; disabled: boolean; isNew: boolean }>) {
  const { control } = form;
  const title = useWatch({ control, name: 'title' });
  const body = useWatch({ control, name: 'body' });
  const fromText = hasText(body) ? readMinutes(body) : null;
  useEffect(() => {
    if (isNew && !form.getFieldState('id').isDirty) form.setValue('id', slugify(title ?? ''), { shouldValidate: false });
  }, [isNew, title, form]);
  // With article text, the reading time follows the text.
  useEffect(() => {
    if (fromText !== null && form.getValues('read_minutes') !== fromText) form.setValue('read_minutes', fromText, { shouldDirty: true, shouldValidate: true });
  }, [fromText, form]);
  return (
    <>
      <FormSection title="Report">
        <TextField control={control} name="title" label="Title" required max={200} disabled={disabled} />
        <TextAreaField control={control} name="dek" label="Summary" description="Shown under the title on the site and in lists." max={600} disabled={disabled} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TopicField control={control} disabled={disabled} />
          <TextField control={control} name="author" label="Byline" placeholder="James Pierre" max={120} disabled={disabled} description="Leave empty to show “James Reports”." />
          <TextField control={control} name="published_on" label="Publication date" type="date" required disabled={disabled} />
          <TextField
            control={control}
            name="read_minutes"
            label="Reading time (minutes)"
            type="number"
            inputMode="numeric"
            required
            disabled={disabled || fromText !== null}
            description={fromText !== null ? 'Calculated from the article text.' : 'Calculated automatically once the article has text.'}
          />
        </div>
        <TextField
          control={control}
          name="id"
          label="URL slug"
          required
          disabled={disabled || !isNew}
          description={isNew ? 'Used in the report’s address: /reports/your-slug. It can’t be changed after creation.' : `Address: /reports/${form.getValues('id')}. Fixed after creation so shared links keep working.`}
        />
      </FormSection>

      <AccessSection control={control} disabled={disabled} noun="report" />

      <FormSection title="Article" description="The full text, shown on the report’s own page. Use headings to break up long pieces.">
        <Controller
          control={control}
          name="body"
          render={({ field, fieldState }) => (
            <div className="grid gap-1.5">
              <Suspense fallback={<div role="status" aria-label="Loading the editor" className="h-[440px] animate-pulse rounded-lg border bg-muted" />}>
                <RichTextEditor label="Article text" value={field.value} onChange={field.onChange} disabled={disabled} invalid={Boolean(fieldState.error)} describedBy={fieldState.error ? 'report-body-error' : undefined} />
              </Suspense>
              {fieldState.error && (
                <p id="report-body-error" className="text-[12px] text-destructive">
                  {fieldState.error.message}
                </p>
              )}
            </div>
          )}
        />
      </FormSection>

      <FormSection title="Cover image">
        <Controller
          control={control}
          name="image_id"
          render={({ field }) => <MediaField label="Cover image" value={field.value} onChange={field.onChange} disabled={disabled} description="Shown at the top of the report’s page and when it is shared." />}
        />
      </FormSection>

      <FormSection title="Original publication" description="Optional.">
        <TextField
          control={control}
          name="url"
          label="Link to the original"
          placeholder="https://…"
          disabled={disabled}
          description="With article text, the page shows “Originally published at …”. Without article text, the report’s title on the site opens this link."
        />
      </FormSection>

      <FormSection title="Search and sharing" description="Optional. Defaults to the title and summary.">
        <TextField control={control} name="seo_title" label="Search title" max={70} disabled={disabled} />
        <TextAreaField control={control} name="seo_description" label="Search description" max={200} rows={2} disabled={disabled} />
      </FormSection>
    </>
  );
}

export const reportsDef: CollectionDef<ReportForm, ReportRow> = {
  entity: 'reports',
  singular: 'Report',
  plural: 'Reports',
  basePath: '/admin/reports',
  description: 'Articles shown on the Reports page, each on its own page, and the four newest on Home.',
  icon: Newspaper,
  listSelect: 'id, title, topic, author, read_minutes, published_on, url, article:body->>type, access, early_access_hours, public_at, status, version, updated_at, published_at',
  idOf: (r) => r.id,
  titleOf: (r) => r.title,
  searchColumns: ['title', 'dek'],
  sorts: [
    { value: 'newest', label: 'Newest', column: 'published_on', ascending: false },
    { value: 'updated', label: 'Recently edited', column: 'updated_at', ascending: false },
    { value: 'title', label: 'Title A–Z', column: 'title', ascending: true },
  ],
  filters: [{ key: 'topic', label: 'Topic', options: useTopicOptions }],
  columns: [
    { header: 'Report', className: 'w-[50%]', cell: (r) => r.title },
    { header: 'Topic', className: 'hidden md:table-cell', cell: (r) => r.topic },
    { header: 'Open to', className: 'hidden xl:table-cell', cell: (r) => <AccessCell r={r} /> },
    { header: 'Published', className: 'hidden sm:table-cell whitespace-nowrap', cell: (r) => formatDay(r.published_on) },
    {
      header: 'Content',
      className: 'hidden lg:table-cell',
      cell: (r) =>
        r.article ? (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <FileText className="size-4" aria-hidden="true" /> Article · {r.read_minutes} min
          </span>
        ) : r.url ? (
          <span className="text-muted-foreground">External link</span>
        ) : (
          <span className="text-xs text-warning">Summary only</span>
        ),
    },
  ],
  schema: reportSchema,
  empty: () => ({ id: '', title: '', dek: '', topic: '', author: '', read_minutes: 5, published_on: todayIso(), url: '', body: null, image_id: null, seo_title: '', seo_description: '', access: 'public', early: '0' }),
  fromRow: (r) => ({
    id: r.id, title: r.title, dek: r.dek ?? '', topic: r.topic, author: r.author ?? '', read_minutes: r.read_minutes, published_on: r.published_on, url: r.url ?? '',
    body: isRichDoc(r.body) ? r.body : null, image_id: r.image_id ?? null, seo_title: r.seo_title ?? '', seo_description: r.seo_description ?? '', ...accessFromRow(r),
  }),
  toRow: (f) => ({
    title: f.title.trim(), dek: f.dek.trim(), topic: f.topic, author: f.author.trim(), read_minutes: hasText(f.body) ? readMinutes(f.body) : f.read_minutes,
    published_on: f.published_on, url: f.url.trim() || null, body: hasText(f.body) ? f.body : null, image_id: f.image_id, seo_title: f.seo_title.trim(), seo_description: f.seo_description.trim(),
    ...accessToRow(f),
  }),
  makeId: (f) => f.id.trim(),
  Fields: ReportFields,
  publicUrl: (r) => `/reports/${encodeURIComponent(r.id)}`,
  previewUrl: (id) => `/reports/${encodeURIComponent(id)}?preview=1`,
};

// ================================================================= archive

const archiveSchema = z.object({
  name: z.string().trim().min(1, 'Enter the name or title.').max(160),
  show: z.string().trim().max(160),
  image_url: z.string().trim().max(500).refine(isHttps, 'Use an https:// image link, or choose an uploaded image.'),
  href: z.string().trim().max(500).refine(isHttps, 'Use an https:// link to the interview.'),
  sort_order: z.number({ error: 'Enter a position.' }).int().min(0).max(100000),
});
type ArchiveForm = z.infer<typeof archiveSchema>;

interface ArchiveRow extends ContentRow {
  id: number;
  name: string;
  show: string;
  image_url: string;
  href: string;
  sort_order: number;
}

function ArchiveFields({ form, disabled }: Readonly<{ form: UseFormReturn<ArchiveForm>; disabled: boolean; isNew: boolean }>) {
  const { control } = form;
  const imageUrl = useWatch({ control, name: 'image_url' });
  const [picking, setPicking] = useState(false);
  return (
    <FormSection title="Interview">
      <TextField control={control} name="name" label="Guest or title" required max={160} disabled={disabled} />
      <TextField control={control} name="show" label="Show" placeholder="The Talk with James Pierre" max={160} disabled={disabled} />
      <TextField control={control} name="href" label="Link to the interview" required placeholder="https://www.jamespierre.com/…" disabled={disabled} />
      <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
        <div className="grid content-start gap-2">
          <TextField control={control} name="image_url" label="Image link" required placeholder="https://…" disabled={disabled} description="Paste an https image link (e.g. from jamespierre.com), or choose an uploaded image." />
          {!disabled && (
            <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setPicking(true)}>
              <ImageIcon aria-hidden="true" /> Choose from the media library
            </Button>
          )}
          <MediaPickerDialog
            open={picking}
            onOpenChange={setPicking}
            storageOnly
            onSelect={(asset) => {
              form.setValue('image_url', asset.url, { shouldDirty: true, shouldValidate: true });
              setPicking(false);
            }}
          />
        </div>
        <div className="overflow-hidden rounded-lg border" style={{ aspectRatio: '4 / 3' }}>
          <MediaThumb asset={isHttps(imageUrl ?? '') ? { url: imageUrl, alt: '' } : null} className="size-full" alt="Preview of the image link" />
        </div>
      </div>
      <TextField control={control} name="sort_order" label="Display position" type="number" inputMode="numeric" required disabled={disabled} description="Lower numbers appear first. You can also reorder from the list." />
    </FormSection>
  );
}

export const archiveDef: CollectionDef<ArchiveForm, ArchiveRow> = {
  entity: 'archive_items',
  singular: 'Archive interview',
  plural: 'Archive',
  basePath: '/admin/archive',
  description: 'Past interviews (The Talk, WPBT2, PBS Miami) linking to jamespierre.com. The first five appear on Home.',
  icon: Archive,
  listSelect: 'id, name, show, image_url, href, sort_order, status, version, updated_at, published_at',
  idOf: (r) => String(r.id),
  titleOf: (r) => r.name,
  searchColumns: ['name', 'show'],
  sorts: [
    { value: 'order', label: 'Display order', column: 'sort_order', ascending: true },
    { value: 'updated', label: 'Recently edited', column: 'updated_at', ascending: false },
    { value: 'name', label: 'Name A–Z', column: 'name', ascending: true },
  ],
  columns: [
    {
      header: 'Interview',
      className: 'w-[55%]',
      cell: (r) => (
        <span className="flex min-w-0 items-center gap-3">
          <MediaThumb asset={{ url: r.image_url, alt: '' }} className="h-9 w-12 shrink-0 rounded" alt="" />
          <span className="truncate">{r.name}</span>
        </span>
      ),
    },
    { header: 'Show', className: 'hidden md:table-cell', cell: (r) => r.show },
    { header: 'Position', className: 'hidden sm:table-cell tabular-nums', cell: (r) => r.sort_order },
  ],
  schema: archiveSchema,
  empty: () => ({ name: '', show: '', image_url: '', href: '', sort_order: 100 }),
  fromRow: (r) => ({ name: r.name, show: r.show ?? '', image_url: r.image_url, href: r.href, sort_order: r.sort_order }),
  toRow: (f) => ({ name: f.name.trim(), show: f.show.trim(), image_url: f.image_url.trim(), href: f.href.trim(), sort_order: f.sort_order }),
  Fields: ArchiveFields,
  publicUrl: () => '/archive',
  ordered: true,
};

// ================================================================ sponsors

const PLACEMENTS = [
  { value: 'home_feature', label: 'Sponsor card', description: 'Full-width card with the sponsor image, phone and website (Home).' },
  { value: 'home_thanks', label: 'Thank-you block', description: '“Our sponsors” block with the name, thank-you text and a photo (Home).' },
] as const;

const sponsorSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter the sponsor’s name.').max(120),
    name_accent: z.string().trim().max(60),
    tagline: z.string().trim().max(200),
    website_url: z.string().trim().max(500).refine((v) => v === '' || isHttps(v), 'Use an https:// link.'),
    phone: z.string().trim().max(40).refine((v) => v === '' || /^[+()\d\s.-]{7,40}$/.test(v), 'Enter a valid phone number.'),
    image_id: z.string().nullable(),
    thanks_text: z.string().trim().max(400),
    thanks_image_id: z.string().nullable(),
    placements: z.array(z.enum(['home_feature', 'home_thanks'])),
    sort_order: z.number({ error: 'Enter a position.' }).int().min(0).max(100000),
  })
  .superRefine((v, ctx) => {
    if (v.name_accent && !v.name.endsWith(v.name_accent)) ctx.addIssue({ code: 'custom', path: ['name_accent'], message: 'Must be the end of the name, e.g. “Nurses” for FowenNurses.' });
    if (v.placements.includes('home_feature') && !v.image_id) ctx.addIssue({ code: 'custom', path: ['image_id'], message: 'The sponsor card needs an image.' });
    if (v.placements.includes('home_thanks') && !v.thanks_text) ctx.addIssue({ code: 'custom', path: ['thanks_text'], message: 'The thank-you block needs a message.' });
  });
type SponsorForm = z.infer<typeof sponsorSchema>;

interface SponsorRow extends ContentRow {
  id: string;
  name: string;
  name_accent: string;
  tagline: string;
  website_url: string | null;
  phone: string;
  image_id: string | null;
  thanks_text: string;
  thanks_image_id: string | null;
  placements: Array<'home_feature' | 'home_thanks'>;
  sort_order: number;
}

function SponsorFields({ form, disabled }: Readonly<{ form: UseFormReturn<SponsorForm>; disabled: boolean; isNew: boolean }>) {
  const { control } = form;
  return (
    <>
      <FormSection title="Sponsor">
        <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
          <TextField control={control} name="name" label="Name" required max={120} disabled={disabled} />
          <TextField control={control} name="name_accent" label="Accent ending" max={60} disabled={disabled} description="Shown in red, e.g. “Nurses”." />
        </div>
        <TextField control={control} name="tagline" label="Tagline" max={200} disabled={disabled} description="E.g. “NCLEX preparation · 2,300+ nurses trained”." />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField control={control} name="website_url" label="Website" placeholder="https://…" disabled={disabled} />
          <TextField control={control} name="phone" label="Phone" type="tel" disabled={disabled} />
        </div>
      </FormSection>
      <FormSection title="Where it appears">
        <Controller
          control={control}
          name="placements"
          render={({ field }) => (
            <div role="group" aria-label="Placements" className="grid gap-2">
              {PLACEMENTS.map((p) => {
                const checked = field.value.includes(p.value);
                return (
                  <label key={p.value} className="flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                    <Checkbox
                      checked={checked}
                      disabled={disabled}
                      onCheckedChange={(v) => field.onChange(v ? [...field.value, p.value] : field.value.filter((x) => x !== p.value))}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="block text-[13px] font-medium">{p.label}</span>
                      <span className="block text-[12px] text-muted-foreground">{p.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        />
        <TextField control={control} name="sort_order" label="Display position" type="number" inputMode="numeric" required disabled={disabled} description="Lower numbers appear first when several sponsors share a placement." />
      </FormSection>
      <FormSection title="Sponsor card">
        <Controller
          control={control}
          name="image_id"
          render={({ field, fieldState }) => (
            <div>
              <MediaField label="Card image" value={field.value} onChange={field.onChange} disabled={disabled} aspect="3162 / 1796" description="Shown at its own proportions, never cropped." />
              {fieldState.error && <p className="mt-1 text-[12px] font-medium text-destructive">{fieldState.error.message}</p>}
            </div>
          )}
        />
      </FormSection>
      <FormSection title="Thank-you block">
        <TextAreaField control={control} name="thanks_text" label="Thank-you message" max={400} disabled={disabled} />
        <Controller
          control={control}
          name="thanks_image_id"
          render={({ field }) => <MediaField label="Photo" value={field.value} onChange={field.onChange} disabled={disabled} aspect="16 / 9" />}
        />
      </FormSection>
    </>
  );
}

/** Mirrors the public site's sponsor card and thank-you block. */
function SponsorPreview({ values }: Readonly<{ values: SponsorForm }>) {
  const media = useMediaByIds([values.image_id, values.thanks_image_id]);
  const card = values.image_id ? media.data?.[values.image_id] : null;
  const thanks = values.thanks_image_id ? media.data?.[values.thanks_image_id] : null;
  const head = values.name_accent && values.name.endsWith(values.name_accent) ? values.name.slice(0, -values.name_accent.length) : values.name;
  return (
    <div className="grid gap-8">
      {values.placements.includes('home_feature') ? (
        <div className="overflow-hidden rounded-[20px] bg-[#050B22] text-white">
          <div className="relative" style={{ aspectRatio: card?.width && card.height ? `${card.width} / ${card.height}` : '3162 / 1796' }}>
            <MediaThumb asset={card} className="absolute inset-0 size-full object-cover" />
            <span className="absolute right-3 top-3 rounded border border-white/30 bg-[#050B22]/70 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em]">Sponsor</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 bg-[#081230] px-5 py-4">
            <div className="min-w-0 flex-1">
              <p className="font-display text-lg font-bold uppercase tracking-wide">{values.name || 'Sponsor name'}</p>
              <p className="text-[13px] text-[#C3CCE6]">{values.tagline}</p>
            </div>
            {values.phone && <span className="text-sm font-semibold">{values.phone}</span>}
            {values.website_url && <span className="rounded-full bg-[#D21034] px-4 py-2 text-[13px] font-semibold">Visit {values.website_url.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')}</span>}
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Not shown as a sponsor card.</p>
      )}
      {values.placements.includes('home_thanks') ? (
        <div className="grid gap-4 rounded-xl border bg-white p-5 text-[#0B1F5C] sm:grid-cols-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#D21034]">Our sponsors</p>
            <p className="mt-2 font-display text-4xl font-bold leading-none">
              {head}
              <span className="text-[#D21034]">{values.name_accent && values.name.endsWith(values.name_accent) ? values.name_accent : ''}</span>
            </p>
            <p className="mt-3 text-sm text-[#4A5578]">{values.thanks_text}</p>
          </div>
          <div className="overflow-hidden rounded-xl" style={{ aspectRatio: '16 / 9' }}>
            <MediaThumb asset={thanks} className="size-full object-cover" />
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Not shown in the thank-you block.</p>
      )}
    </div>
  );
}

export const sponsorsDef: CollectionDef<SponsorForm, SponsorRow> = {
  entity: 'sponsors',
  singular: 'Sponsor',
  plural: 'Sponsors',
  basePath: '/admin/sponsors',
  description: 'Sponsors shown on the home page, as a full sponsor card and/or in the thank-you block.',
  icon: Handshake,
  listSelect: 'id, name, tagline, placements, sort_order, image_id, status, version, updated_at, published_at',
  idOf: (r) => r.id,
  titleOf: (r) => r.name,
  searchColumns: ['name', 'tagline'],
  sorts: [
    { value: 'order', label: 'Display order', column: 'sort_order', ascending: true },
    { value: 'updated', label: 'Recently edited', column: 'updated_at', ascending: false },
    { value: 'name', label: 'Name A–Z', column: 'name', ascending: true },
  ],
  columns: [
    { header: 'Sponsor', className: 'w-[40%]', cell: (r) => r.name },
    {
      header: 'Placements',
      className: 'hidden md:table-cell',
      cell: (r) => (r.placements?.length ? r.placements.map((p) => PLACEMENTS.find((x) => x.value === p)?.label).join(', ') : <span className="text-warning">Not placed</span>),
    },
    { header: 'Position', className: 'hidden sm:table-cell tabular-nums', cell: (r) => r.sort_order },
  ],
  schema: sponsorSchema,
  empty: () => ({ name: '', name_accent: '', tagline: '', website_url: '', phone: '', image_id: null, thanks_text: '', thanks_image_id: null, placements: [], sort_order: 10 }),
  fromRow: (r) => ({
    name: r.name, name_accent: r.name_accent ?? '', tagline: r.tagline ?? '', website_url: r.website_url ?? '', phone: r.phone ?? '',
    image_id: r.image_id, thanks_text: r.thanks_text ?? '', thanks_image_id: r.thanks_image_id, placements: r.placements ?? [], sort_order: r.sort_order,
  }),
  toRow: (f) => ({
    name: f.name.trim(), name_accent: f.name_accent.trim(), tagline: f.tagline.trim(), website_url: f.website_url.trim() || null, phone: f.phone.trim(),
    image_id: f.image_id, thanks_text: f.thanks_text.trim(), thanks_image_id: f.thanks_image_id, placements: f.placements, sort_order: f.sort_order,
  }),
  Fields: SponsorFields,
  Preview: SponsorPreview,
  publicUrl: () => '/',
  ordered: true,
};

