import { Controller, useFieldArray, type FieldValues, type Path, type UseFormReturn } from 'react-hook-form';
import { z } from 'zod';
import { TextAreaField, TextField } from '@/admin/components/form';
import { ListField } from '@/admin/components/list-field';
import { Checkbox } from '@/admin/components/ui/checkbox';
import { Input } from '@/admin/components/ui/input';
import { Label } from '@/admin/components/ui/label';
import type { SiteConfig } from '@/lib/siteConfig';
import { ConfigForm, SettingsPage } from './site';

/*
 * Site → Page copy: the text of the Booking, Support and VIP pages and the
 * introductions under page titles. Each group saves on its own. Until a group
 * is saved the site shows the text it launched with (shown here as the
 * starting values).
 */

const text = (max: number, what: string) => z.string().trim().min(1, `Enter ${what}.`).max(max, `Use at most ${max} characters.`);
const optionalText = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`);

interface RowField {
  key: string;
  label: string;
  max: number;
  long?: boolean;
}

/** An ordered list of small text blocks (benefits, FAQ entries, ad products…). */
function RowsField<F extends FieldValues>({ form, name, label, description, max, fields, empty, addLabel, disabled }: Readonly<{ form: UseFormReturn<F>; name: string; label: string; description?: string; max: number; fields: RowField[]; empty: Record<string, unknown>; addLabel: string; disabled: boolean }>) {
  const arr = useFieldArray({ control: form.control, name: name as never });
  return (
    <ListField
      label={label}
      description={description}
      items={arr.fields}
      getKey={(f) => f.id}
      max={max}
      disabled={disabled}
      addLabel={addLabel}
      onAdd={() => arr.append(empty as never)}
      onRemove={arr.remove}
      onMove={arr.move}
      renderItem={(_, i) => (
        <div className="grid gap-2">
          {fields.map((fd) =>
            fd.long ? (
              <TextAreaField key={fd.key} control={form.control} name={`${name}.${i}.${fd.key}` as Path<F>} label={fd.label} max={fd.max} rows={3} disabled={disabled} />
            ) : (
              <TextField key={fd.key} control={form.control} name={`${name}.${i}.${fd.key}` as Path<F>} label={fd.label} max={fd.max} disabled={disabled} />
            ),
          )}
        </div>
      )}
    />
  );
}

// ================================================================ booking

const bookingSchema = z.object({
  services: z
    .array(z.object({ kicker: text(40, 'a short label'), title: text(80, 'a title'), body: text(400, 'a description'), itemsText: z.string() }))
    .length(3),
  adProducts: z.array(z.object({ tag: text(60, 'where it runs'), title: text(80, 'a name'), body: text(400, 'a description'), spec: text(120, 'the format') })).min(1, 'Keep at least one.').max(12),
  reachTitle: text(120, 'a heading'),
  reachText: optionalText(600),
  stats: z.array(z.object({ value: text(20, 'a figure'), label: text(60, 'a label') })).max(3),
});
type BookingForm = z.infer<typeof bookingSchema>;

const lines = (v: string) =>
  v
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 8);

function BookingFields({ form, disabled }: Readonly<{ form: UseFormReturn<BookingForm>; disabled: boolean }>) {
  return (
    <>
      <div className="grid gap-4">
        {[0, 1, 2].map((i) => (
          <fieldset key={i} className="grid gap-3 rounded-lg border p-3">
            <legend className="px-1 text-[13px] font-medium">Service {i + 1} {['(hosting photo)', '(stage photo)', '(field-reporting photo)'][i]}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField control={form.control} name={`services.${i}.kicker`} label="Label" max={40} disabled={disabled} />
              <TextField control={form.control} name={`services.${i}.title`} label="Title" max={80} disabled={disabled} />
            </div>
            <TextAreaField control={form.control} name={`services.${i}.body`} label="Description" max={400} rows={2} disabled={disabled} />
            <TextAreaField control={form.control} name={`services.${i}.itemsText`} label="List (one per line, up to 8)" max={700} rows={4} disabled={disabled} />
          </fieldset>
        ))}
      </div>
      <RowsField
        form={form}
        name="stats"
        label="Figures beside the photo"
        description="Up to three, e.g. 4× / Emmy Award winner."
        max={3}
        addLabel="Add figure"
        empty={{ value: '', label: '' }}
        fields={[
          { key: 'value', label: 'Figure', max: 20 },
          { key: 'label', label: 'Label', max: 60 },
        ]}
        disabled={disabled}
      />
      <TextField control={form.control} name="reachTitle" label="Advertising heading" max={120} disabled={disabled} />
      <TextAreaField control={form.control} name="reachText" label="Advertising text" max={600} rows={3} disabled={disabled} />
      <RowsField
        form={form}
        name="adProducts"
        label="Advertising products"
        max={12}
        addLabel="Add product"
        empty={{ tag: '', title: '', body: '', spec: '' }}
        fields={[
          { key: 'tag', label: 'Where it runs', max: 60 },
          { key: 'title', label: 'Name', max: 80 },
          { key: 'body', label: 'Description', max: 400, long: true },
          { key: 'spec', label: 'Format', max: 120 },
        ]}
        disabled={disabled}
      />
    </>
  );
}

// ================================================================ support

const supportSchema = z.object({
  uses: z.array(z.object({ title: text(60, 'a title'), text: text(300, 'a sentence') })).min(1, 'Keep at least one.').max(6),
  amountsText: z.string().refine((v) => {
    const xs = v.split(/[\s,]+/).filter(Boolean);
    return xs.length >= 1 && xs.length <= 8 && xs.every((x) => /^\d+$/.test(x) && Number(x) >= 1 && Number(x) <= 100000);
  }, 'Enter 1 to 8 whole-dollar amounts separated by commas, e.g. 5, 15, 25.'),
});
type SupportForm = z.infer<typeof supportSchema>;

// ==================================================================== vip

const qa = z.object({ q: text(160, 'a question'), a: text(600, 'an answer') });
const vipSchema = z.object({
  benefits: z.array(z.object({ title: text(80, 'a title'), text: text(300, 'a sentence') })).min(1, 'Keep at least one.').max(12),
  compare: z.array(z.object({ label: text(80, 'a row label'), free: z.boolean(), supporter: z.boolean(), vip: z.boolean() })).max(15),
  faq: z.array(qa).max(10),
  faqPledge: z.array(qa).max(10),
});
type VipForm = z.infer<typeof vipSchema>;

function CompareField({ form, disabled }: Readonly<{ form: UseFormReturn<VipForm>; disabled: boolean }>) {
  const arr = useFieldArray({ control: form.control, name: 'compare' });
  return (
    <ListField
      label="Plan comparison"
      description="One row per benefit: tick the plans that include it. The Supporter column shows once paid plans are open."
      items={arr.fields}
      getKey={(f) => f.id}
      max={15}
      disabled={disabled}
      addLabel="Add row"
      onAdd={() => arr.append({ label: '', free: false, supporter: false, vip: true })}
      onRemove={arr.remove}
      onMove={arr.move}
      renderItem={(_, i) => (
        <div className="grid gap-2">
          <Controller control={form.control} name={`compare.${i}.label`} render={({ field, fieldState }) => <Input {...field} maxLength={80} aria-label={`Row ${i + 1}`} aria-invalid={Boolean(fieldState.error) || undefined} disabled={disabled} />} />
          <div className="flex flex-wrap gap-4 text-[13px]">
            {(['free', 'supporter', 'vip'] as const).map((k) => (
              <Controller
                key={k}
                control={form.control}
                name={`compare.${i}.${k}`}
                render={({ field }) => (
                  <Label className="flex items-center gap-2 font-normal">
                    <Checkbox checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} disabled={disabled} />
                    {k === 'free' ? 'Free' : k === 'supporter' ? 'Supporter' : 'VIP'}
                  </Label>
                )}
              />
            ))}
          </div>
        </div>
      )}
    />
  );
}

// ================================================================= intros

const introsSchema = z.object({ episodes: optionalText(400), podcast: optionalText(400), archive: optionalText(400) });
type IntrosForm = z.infer<typeof introsSchema>;

// ================================================================== page

export function PageCopySettingsPage() {
  return (
    <SettingsPage title="Page copy" description="The text of the Booking, Support and VIP Club pages, and the introductions under page titles. Photos stay with the page design.">
      <ConfigForm<'booking', BookingForm>
        configKey="booking"
        title="Booking page"
        viewOnSite="/booking"
        schema={bookingSchema}
        toForm={(v) => ({ ...v, services: v.services.map((s) => ({ kicker: s.kicker, title: s.title, body: s.body, itemsText: s.items.join('\n') })) })}
        fromForm={(f): SiteConfig['booking'] => ({
          services: f.services.map((s) => ({ kicker: s.kicker.trim(), title: s.title.trim(), body: s.body.trim(), items: lines(s.itemsText) })),
          adProducts: f.adProducts.map((p) => ({ tag: p.tag.trim(), title: p.title.trim(), body: p.body.trim(), spec: p.spec.trim() })),
          reachTitle: f.reachTitle.trim(),
          reachText: f.reachText.trim(),
          stats: f.stats.map((s) => ({ value: s.value.trim(), label: s.label.trim() })),
        })}
      >
        {(form, disabled) => <BookingFields form={form} disabled={disabled} />}
      </ConfigForm>

      <ConfigForm<'support', SupportForm>
        configKey="support"
        title="Support page"
        description="What gifts pay for, and the preset amounts on the donation form."
        viewOnSite="/support"
        schema={supportSchema}
        toForm={(v) => ({ uses: v.uses, amountsText: v.amounts.join(', ') })}
        fromForm={(f): SiteConfig['support'] => ({
          uses: f.uses.map((u) => ({ title: u.title.trim(), text: u.text.trim() })),
          amounts: f.amountsText
            .split(/[\s,]+/)
            .filter(Boolean)
            .map(Number),
        })}
      >
        {(form, disabled) => (
          <>
            <RowsField
              form={form}
              name="uses"
              label="Where the money goes"
              max={6}
              addLabel="Add item"
              empty={{ title: '', text: '' }}
              fields={[
                { key: 'title', label: 'Title', max: 60 },
                { key: 'text', label: 'Sentence', max: 300, long: true },
              ]}
              disabled={disabled}
            />
            <TextField control={form.control} name="amountsText" label="Preset amounts ($)" max={80} disabled={disabled} description="Whole dollars, separated by commas. Visitors can still type their own amount." />
          </>
        )}
      </ConfigForm>

      <ConfigForm<'vip', VipForm>
        configKey="vip"
        title="VIP Club page"
        description="Only promise what members actually get: the site delivers early access, premieres and the live Q&A, no sponsor messages, members-only content, briefings and credits."
        viewOnSite="/vip"
        schema={vipSchema}
        toForm={(v) => v}
        fromForm={(f): SiteConfig['vip'] => ({
          benefits: f.benefits.map((b) => ({ title: b.title.trim(), text: b.text.trim() })),
          compare: f.compare.map((c) => ({ ...c, label: c.label.trim() })),
          faq: f.faq.map((x) => ({ q: x.q.trim(), a: x.a.trim() })),
          faqPledge: f.faqPledge.map((x) => ({ q: x.q.trim(), a: x.a.trim() })),
        })}
      >
        {(form, disabled) => (
          <>
            <RowsField
              form={form}
              name="benefits"
              label="Benefits"
              max={12}
              addLabel="Add benefit"
              empty={{ title: '', text: '' }}
              fields={[
                { key: 'title', label: 'Title', max: 80 },
                { key: 'text', label: 'Sentence', max: 300, long: true },
              ]}
              disabled={disabled}
            />
            <CompareField form={form} disabled={disabled} />
            <RowsField
              form={form}
              name="faq"
              label="Questions while paid plans are open"
              max={10}
              addLabel="Add question"
              empty={{ q: '', a: '' }}
              fields={[
                { key: 'q', label: 'Question', max: 160 },
                { key: 'a', label: 'Answer', max: 600, long: true },
              ]}
              disabled={disabled}
            />
            <RowsField
              form={form}
              name="faqPledge"
              label="Questions while paid plans are closed (request form)"
              max={10}
              addLabel="Add question"
              empty={{ q: '', a: '' }}
              fields={[
                { key: 'q', label: 'Question', max: 160 },
                { key: 'a', label: 'Answer', max: 600, long: true },
              ]}
              disabled={disabled}
            />
          </>
        )}
      </ConfigForm>

      <ConfigForm<'intros', IntrosForm>
        configKey="intros"
        title="Page introductions"
        description="The line under the title of these pages. Leave one empty to show no introduction."
        schema={introsSchema}
        toForm={(v) => v}
        fromForm={(f): SiteConfig['intros'] => ({ episodes: f.episodes.trim(), podcast: f.podcast.trim(), archive: f.archive.trim() })}
      >
        {(form, disabled) => (
          <>
            <TextAreaField control={form.control} name="episodes" label="Episodes page" max={400} rows={2} disabled={disabled} />
            <TextAreaField control={form.control} name="podcast" label="Podcast page" max={400} rows={2} disabled={disabled} />
            <TextAreaField control={form.control} name="archive" label="Archive page" max={400} rows={2} disabled={disabled} />
          </>
        )}
      </ConfigForm>
    </SettingsPage>
  );
}

// ================================================================= awards

const awardsSchema = z.object({
  title: text(120, 'a heading'),
  text: optionalText(600),
  stats: z.array(z.object({ value: text(20, 'a figure'), label: text(60, 'a label') })).max(6),
});
type AwardsForm = z.infer<typeof awardsSchema>;

/** The awards band on the About page (its photos stay with the design). */
export function AwardsForm() {
  return (
    <ConfigForm<'awards', AwardsForm>
      configKey="awards"
      title="Awards & recognition"
      viewOnSite="/about"
      schema={awardsSchema}
      toForm={(v) => v}
      fromForm={(f): SiteConfig['awards'] => ({ title: f.title.trim(), text: f.text.trim(), stats: f.stats.map((s) => ({ value: s.value.trim(), label: s.label.trim() })) })}
    >
      {(form, disabled) => (
        <>
          <TextField control={form.control} name="title" label="Heading" max={120} disabled={disabled} />
          <TextAreaField control={form.control} name="text" label="Text" max={600} rows={3} disabled={disabled} />
          <RowsField
            form={form}
            name="stats"
            label="Figures"
            description="The first one is highlighted in pink."
            max={6}
            addLabel="Add figure"
            empty={{ value: '', label: '' }}
            fields={[
              { key: 'value', label: 'Figure', max: 20 },
              { key: 'label', label: 'Label', max: 60 },
            ]}
            disabled={disabled}
          />
        </>
      )}
    </ConfigForm>
  );
}
