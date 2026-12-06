# James Reports admin

The admin lives at **`/admin`** on the same site (for example `https://jamesreports.com/admin`). It is a separate app bundle (`admin/index.html` → `src/admin/`), so visitors never download it. It reads and writes Supabase directly with the **publishable** key. Every permission is enforced in the database through row-level security, triggers and role-checked functions. The UI only mirrors those rules.

- [Setup (one time)](#setup-one-time)
- [Roles](#roles)
- [Everyday guide](#everyday-guide)
- [Site ↔ admin coverage matrix](#site--admin-coverage-matrix)
- [How it is built](#how-it-is-built)
- [Security model](#security-model)
- [Verification report](#verification-report)
- [Known limits and blockers](#known-limits-and-blockers)

---

## Setup (one time)

These steps happen in the Supabase dashboard of the **James Reports** project (`zadipaukhnycrjuixxhj`). They need a person signed in to Supabase; nothing here can be done from the website.

### 1. Authentication URLs

**Authentication → URL Configuration**

| Setting | Value |
|---|---|
| Site URL | the production address, e.g. `https://jamesreports.com` |
| Redirect URLs | `https://jamesreports.com/admin/reset-password` · `https://jamesreports.com/account/**` · the same two paths on `http://localhost:5174`, `http://localhost:4174` and your Vercel preview pattern, e.g. `https://*-jreports.vercel.app/admin/reset-password` and `https://*-jreports.vercel.app/account/**` |

Invitation and team password emails send people to `/admin/reset-password`. Member emails (confirm the account, reset the password, confirm a new email) send them to `/account`, `/account/reset-password` and `/account/profile`. If an address isn't listed, Supabase falls back to the Site URL and the link won't work.

### 2. Public sign-up (member accounts)

The site has free member accounts (`/account`). Since 2026-12-02 anyone can create one and sign in: the header always shows **Sign in**, and the sign-in page offers **Create a free account**. The switch in **Site → Members & payments** now opens only the **paid plans** (Supporter and VIP).

Set in **Authentication**:

| Setting | Value |
|---|---|
| Sign In / Providers → Email → Allow new users to sign up | **On** |
| Confirm email | **On** (required: plans are matched to the account's confirmed email) |
| Secure email change | **On** |
| Allow anonymous sign-ins | Off |
| Minimum password length | 10 |
| Leaked password protection | On |
| Rate limits | Keep the defaults or lower |

A member account never reaches the admin: access to the admin comes only from the `admin_members` table, which members cannot write. "This account isn't on the team" is all a member sees at `/admin`.

**Optional CAPTCHA.** In **Authentication → Attack Protection**, turn on CAPTCHA with Cloudflare Turnstile and set the same site key as `VITE_TURNSTILE_SITE_KEY` in the hosting build variables. The sign-in, sign-up and password-reset forms of both the site and the admin then show the check. Turn both on together: with CAPTCHA on in Supabase but no site key in the build, nobody can sign in.

### 3. Email delivery (SMTP)

**Authentication → Emails → SMTP Settings.** Supabase's built-in sender is for testing only. It sends a handful of emails per hour and only to team addresses. Set up a real provider (Resend, Postmark, SendGrid, Amazon SES…) before inviting people. Otherwise invitations and "forgot password" emails fail with "Too many emails…" or never arrive. Use a sender on your own domain, e.g. `admin@jamesreports.com`.

### 4. Create the first owner

1. **Authentication → Users → Add user → Create new user.** Enter James's (or the site owner's) email and a strong password, and tick **Auto Confirm User**.
2. **SQL Editor → New query**, run:

   ```sql
   select private.grant_owner('owner@example.com');
   ```

   Use the same email. `grant_owner` lives in a private schema, so it can only be run from the SQL editor. It is not reachable through the website or the API.
3. Open `/admin`, sign in, and invite the rest of the team from **Administration → Team**.

### 5. Hosting

- **Vercel:** `vercel.json` already sends `/admin` and `/admin/*` to the admin app and everything else to the public site. It also adds `noindex`, `no-store` and anti-framing headers to `/admin`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the project's environment variables.
- **Apache / Hostinger:** `public/.htaccess` has the same rules. Upload the contents of `dist/`.
- **Never** add the secret key (`SUPABASE_SECRET_KEY`, `sb_secret_…`) to the host's build variables. The site doesn't use it. The invitation function reads its own key from Supabase's server environment.

### 6. Video uploads

The `videos` bucket accepts files up to 5 GB, but Supabase also has a project-wide cap that starts at 50 MB. In **Storage → Settings**, set **Global file size limit** to at least **5 GB** (the Pro plan allows up to 500 GB). Until then, videos over the old cap fail with a message that names this setting.

Videos are served from Supabase Storage, so every view counts as egress. The Pro plan includes 250 GB a month, then bills per GB (see Supabase pricing). If episode videos become popular, keep YouTube as the main player, or move video hosting to a streaming service.

### 7. Card payments (Stripe)

Plans and gifts can be paid by card through Stripe. Until this is done, “Card” falls back to the team emailing a payment link, and everything else works.

1. Create a Stripe account. Start in **test mode** (no real money; test cards such as `4242 4242 4242 4242`).
2. In Stripe, **Developers → API keys**: copy the **secret key** (`sk_test_…`).
3. **Developers → Webhooks → Add endpoint**: URL `https://zadipaukhnycrjuixxhj.supabase.co/functions/v1/stripe-webhook`, events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Copy its **signing secret** (`whsec_…`).
4. In Supabase, **Edge Functions → Secrets**, add `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `SITE_URL` (e.g. `https://jamesreports.com`, where Stripe sends people back).
5. In Stripe, **Settings → Billing → Customer portal**: allow cancelling (at the end of the billing period) and updating the payment method; leave plan switching off.
6. In the admin, **Site → Members & payments → Card payments → Set up the plans in Stripe** (owners). It creates the Supporter and VIP prices once.
7. Test a payment with a test card, check it appears in **Memberships**, then repeat steps 2–6 with the **live** keys (the live webhook has its own signing secret). Turn on **Radar** (fraud protection) before going live.

Stripe needs the site to show its terms, privacy and refund policy before live payments.

---

## Roles

| Role | Can |
|---|---|
| **Viewer** | See everything in the admin except signed talent releases and the audit log. Change nothing. |
| **Editor** | Viewer, plus: create and edit drafts, save changes to live items as drafts, upload images and edit descriptions, triage submissions (status and notes). Cannot publish. |
| **Admin** | Editor, plus: publish, unpublish, archive, delete, change site settings, read talent releases, update pledges, export CSV, read the audit log. |
| **Owner** | Admin, plus: invite people, change roles, remove people. |

Rules the database enforces whatever the UI does:

- Nobody can change or remove their **own** role. The team always keeps **at least one owner**.
- Editors can't change `status` or edit a published row directly. Their edits to live items are stored as drafts, and an admin publishes them.
- Published items can't be deleted (unpublish or archive first). Images in use can't be deleted.
- Saves are **version-checked**. If someone else saved first, you get a "changed since you opened it" message instead of silently overwriting their work.

---

## Everyday guide

### Episodes, reports, archive, sponsors

1. **Content → Episodes → New episode.** Fill in the form. YouTube accepts a full link or the 11-character ID. Chapters take `mm:ss` times. Click **Save draft**. Visitors don't see drafts.
2. **Preview** opens the episode as it will look on the site (`/episodes/<id>?preview=1`). Only signed-in team members can open previews; visitors get "Sign in to preview", and previews are never indexed.
3. An admin clicks **Publish**. It appears on the site on the next page load.
4. To change a **live** item, edit it and **Save draft**. The site keeps showing the published version (the list shows "Unpublished changes") until an admin clicks **Publish changes**. **Discard draft** throws the pending edits away.
5. **Unpublish** takes an item off the site and keeps it as a draft. **Archive** keeps it out of lists for good, and **Restore** brings it back as a draft. **Delete** only works on items that aren't published.
6. **History** (revisions) lists earlier saved versions. **Load into editor** copies one back into the form so you can save it again.
7. Archive interviews and sponsors have a **position** order. In the list, sort by position and use the arrows.

**Topics** (Content → Topics) is the list of categories for episodes, reports and guest requests. Editors add a topic (name, short description, cover colour) and change its order with the arrows; it shows up at once in the Topic menus of the episode and report editors, the site’s Episodes menu and filters, and the guest request form. Renaming a topic renames it on everything that uses it. Only admins delete, and only a topic nothing uses. The colour must keep white text readable (contrast 4.5:1), because covers put white text on it.

**Sponsors** have two placements: *Sponsor card* (the full-width banner) and *Thank-you block*. The card needs an image, and the thank-you block needs thank-you text. FowenNurses is already set up this way.

### Members-only and early-access content

Every episode and report has **Who can open it**:

- **Open to:** *Everyone*, *Supporters and VIP members*, or *VIP members only*.
- **Early access** (for items open to everyone): VIP members see it 24, 48 or 72 hours before everyone else. The clock starts when the item is **first published**; the list shows “VIP early access” until it opens to all.

The database enforces this, not the page: a visitor or member outside the plan gets nothing back for that item, not even its text or video address. Instead, the site shows its title and picture with a lock (“Episodes for members” on the Episodes page, “Reports for members” on Reports) and a door page explaining how to join.

**Videos for members.** A members-only or early-access episode must use a **members-only video**. In the episode, *Video file → Choose video* then only lists and uploads members-only videos: they go to a private storage bucket and play through links that last one hour, given only to people the episode is open to. The database refuses a public video on a gated episode. A members-only video stays private (it can be replaced, but not made public).

**YouTube.** The site hides a gated episode’s YouTube link, but YouTube itself doesn’t: keep that video **unlisted** (or scheduled) until the episode opens to everyone.

**No sponsor messages.** Signed-in Supporters and VIP members don’t see the home page’s sponsor card. The thank-you block stays.

### Live sessions, Briefings and credits (VIP benefits)

- **Members & supporters → Live sessions:** premieres, the monthly live Q&A and events. Each has a start time (in your time zone; members see theirs), a description, a **join link** (Zoom, a members-only stream…), and who it is for (*VIP members* or *Supporters and VIP members*). Members see a session, and its link, in their account under **Live** only when their plan includes it. Turn on **Members can ask to attend** for events with limited places: members tap “I’d like to attend”, and the session page lists them with an “Email everyone (Bcc)” button.
- **Members & supporters → Briefings:** the VIP briefing. Write the letter (same editor as report articles), choose its language and who it is for, then publish. Members read it in their account under **Briefings**. It isn’t emailed yet: that needs email delivery (SMTP) first.
- **Credits:** in **Profile & settings**, a VIP member can choose to be thanked by name (and how). Episode pages then list current VIP members who opted in. **Members → Copy VIP credits** copies the same list for the credits of a video.
- Editors save drafts of sessions and briefings; admins publish, unpublish and delete them.

### Episode videos

In an episode, **Watch and listen → Video file → Choose video** picks a video from the library or uploads a new one.

- **Files:** MP4 (H.264) plays in every browser. WebM and MOV are accepted, but MOV doesn't play everywhere. The limit is 5 GB.
- **Uploading:** large files go up in 6 MB parts. If the connection drops, choose the same file again and it continues where it stopped. You can cancel while it uploads.
- **Duration:** a new video fills in the episode's duration if that field is empty.
- **On the site:** the play button plays the uploaded video on the episode page, and chapters jump inside it. If the episode also has a YouTube link, "Watch on YouTube" stays.

### Report articles

A report is now a full article with its own page, `/reports/<slug>`.

- **Article:** the main text. The toolbar has:
  - text styles: paragraph, heading, subheading, small heading;
  - bold, italic, underline, strikethrough, highlight;
  - links: web, email, or a page of this site like `/episodes/ep-48`;
  - alignment;
  - bulleted and numbered lists, quotes, divider lines;
  - images from the media library and embedded YouTube videos;
  - clear formatting, undo and redo.

  Ctrl/⌘ + B, I and U work too. The word count and reading time are shown under the editor.
- **Reading time** is calculated from the text once there is article text.
- **Cover image** appears at the top of the article.
- **Byline** shows "By …". If empty, it shows "By James Reports".
- **Link to the original** is optional. With article text, it shows "Originally published at …". Without article text, the report's title opens the link, as before.
- **Preview** shows the article exactly as it will look before you publish.

The site only displays the formatting above. Anything else pasted in (scripts, unknown embeds, unsafe links) is dropped when the article is shown.

### Media library

- **Content → Media library → Upload** accepts images (PNG, JPEG, WebP, GIF or AVIF, up to 10 MB) and videos (MP4, WebM or MOV, up to 5 GB; see [setup step 6](#6-video-uploads)). Drag several files at once and each shows its progress. Use the **Images / Videos** tabs to filter.
- Add a **description** (alt text) to every image: screen readers read it aloud, and the overview flags images that lack one. For videos, the description labels the player.
- **Replace file** swaps the picture or video everywhere it is used and keeps its description.
- **Delete** is disabled while the file is used. This includes images placed inside an article. The details panel lists where it is used.
- The photos that shipped with the site are listed as **Site images**. They can be chosen anywhere but not deleted.

### Inbox

**Inbox → Submissions**: Booking & ads, Guest requests, Talent releases (admins only), Subscribers.

- Open a row to read the full submission, set its **status**, and keep private **notes**.
- Admins can **Export CSV** of the current filter (up to 5,000 rows). Formulas are neutralised, so the file is safe to open in Excel.
- Delete a submission only for spam or when the sender asks.

### Members, Memberships and Donations

**Members & supporters → Members** lists the accounts created on the website (`/account`), with their plan (Free, Supporter or VIP), when their paid time ends, and when they last signed in. Open one to see their memberships and gifts. Members change their own name, email and password; deleting an account is theirs to do.

**Members & supporters → Memberships** lists the two paid plans: **Supporter** ($5 a month: no sponsor messages on the site) and **VIP Club** ($45.99 a month). **Donations** lists gifts from the Support page, one-time or monthly. The badges count what needs the team: memberships awaiting a first payment or due for renewal, and donations awaiting payment.

**Payments are recorded one by one.** Until card payments are connected, money arrives by Cash App, Zelle or PayPal (or a card link the team sends), and an admin records each payment when it arrives:

- **Record a month’s payment** adds one month of access. The month starts where the paid time ends, or today if it has run out. The membership shows **Paid through** that date.
- A membership is **Active** while its paid time lasts, **Renewal due** once it has run out, **Cancelled, still active** after cancelling until the end of the paid time, then **Cancelled**.
- **Void** a payment recorded by mistake (with a reason). It takes back the time it added.
- **Cancel** stops renewal: no more payments are expected, and the member keeps access until the end of what was paid. **Reopen** undoes it.
- Members see the same thing in their account (Membership page): their plan, how to pay with the reference, their payment history, and a button to cancel.

Where members send manual payments is set in **Site → Members & payments** (Cash App $cashtag, Zelle email or phone, PayPal link, and a note). A method left empty tells the member the team will email them.

**Each tab shows:**
- **Figures for the chosen period** (7 days to all time), all from recorded payments:
  - Memberships: active members and their monthly total, awaiting a first payment, renewal due, new sign-ups, payments recorded.
  - Donations: received, pledged, awaiting payment, monthly donors and their monthly total, one-time gifts paid.
- **Preferred payment methods**, plus the split between plans for memberships.
- **The list:** filter by status, plan or frequency, and method, and search by name, email or reference. Admins can **Export CSV** of what's shown.

**Opening a row gives the detailed page:** the plan or gift, **Paid through**, the **Payments** list, **Record payment / Cancel / Reopen** (admins and owners), **Email [name]** (a ready message with the reference, and payment details to fill in when one is due), team notes (never shown to the supporter), a link to the member's account, and the activity log.

The old links `/admin/vip` and `/admin/inbox/pledges` open Memberships and Donations.

### Site settings (admins)

| Page | What it changes |
|---|---|
| **Site → Homepage** | Section order and visibility · highlight figures · "Our story" video · coverage timeline · Credits ("appeared on" / "produced for") · Fundraising figures |
| **Site → Header & footer** | Header links (also the footer's Explore column) · announcement bar · social links · footer languages line and Privacy/Terms links |
| **Site → Watch & podcast** | James Reports TV channels, scrolling headlines, premiere slot · Podcast playlists and the uploads playlist |
| **Site → About page** | Introduction, biography paragraphs, facts · the awards band (heading, text, figures) |
| **Site → Brand & SEO** | Site name, tagline, footer description · default page title and description · booking and advertising emails · **Page images** (home hero, about portrait, booking hero, VIP portrait, guest photo, default episode image) |
| **Site → Page copy** | Booking page (three services, figures beside the photo, advertising heading, text and products) · Support page (where the money goes, preset amounts) · VIP Club page (benefits, plan comparison, FAQ while plans are open and while closed) · introductions on Episodes, Podcast and Archive. Photos stay with the page design |
| **Site → Legal pages** | Terms of use, privacy policy and refund policy, shown at `/terms`, `/privacy` and `/refunds`. The footer links a page once it has text; until then it uses the Privacy/Terms links from Header & footer, if any |
| **Site → Members & payments** | Stripe connection check and “Set up the plans” (owners) · the **Paid plans** switch · Cash App, Zelle and PayPal details shown to members who pay by hand |

The **Site** and **Inbox** breadcrumbs open a short index of their pages.

Each group saves on its own with **Save**. **Defaults** fills in the values the site launched with, and nothing changes until you save. Leave a fundraising figure empty to hide it. Never publish estimates.

### Team (owners)

**Administration → Team → Invite someone.** Enter the email and choose a role. They receive an email to choose a password. If the person already has an account, they are added without an email. From the row's menu: **Send password link** (for a lost password or an expired invitation) and **Remove from team**.

### Audit log (admins)

Every change by a signed-in team member: content, media, settings, team, and triage. Filter by type, kind of change, person or dates, then expand a row to see *before → after*. Visitor submissions themselves aren't logged, and personal data from forms is never copied into the log.

### Other

- **Forgot your password?** (under the sign-in form) → `/admin/forgot-password`. Enter your email and you get a link that works once and expires after one hour. You can send it again after 60 seconds. The page never says whether an account exists. The link opens `/admin/reset-password`, where you choose a new password of at least 10 characters. Saving it signs out every other device. Expired or already-used links say so and offer a new one. Invitations use the same page for the first password.
- **Ctrl/⌘ + K** opens the command palette: jump to any page, search episodes, reports and sponsors, or create something new.
- **Account**: your display name, password, theme (light, dark or match device), and "sign out other devices".

---

## Site ↔ admin coverage matrix

Every part of the public site, and where it is managed. *Fixed in code* means it is part of the page design (layout, design copy, or a design photo set) and changes through a code edit; the reason is given.

### On every page

| Part | Managed in | Notes |
|---|---|---|
| Flag stripe | Fixed in code | Brand element of the design |
| Announcement bar (on/off, label, text, link) | **Site → Header & footer** | Hidden if settings fail to load (never shows a stale announcement) |
| Logo / wordmark | Fixed in code | Brand artwork. The tagline under it comes from **Brand & SEO** |
| Header links (labels, order, visibility, external links) | **Site → Header & footer → Navigation** | Episodes and Podcast keep their drop-downs |
| Episodes drop-down: topics and counts | Fixed list + **Episodes** | Topics are a fixed vocabulary (database constraint, colours); counts are live |
| Podcast drop-down | Fixed in code | Links to fixed pages |
| VIP Club, Donate, Subscribe buttons | Fixed in code | Link to fixed features |
| Subscribe dialog | Fixed copy · YouTube link from **Social** · sign-ups in **Inbox → Subscribers** | |
| Newsletter band | Fixed copy · sign-ups in **Inbox → Subscribers** | |
| "Request to be a guest" section | Photo: **Brand & SEO → Page images** · copy fixed · requests in **Inbox → Guest requests** | |
| Footer description, © name | **Brand & SEO → Brand** | |
| Footer languages line, Privacy/Terms links | **Header & footer → Footer** | Privacy/Terms show as plain text until a link is set |
| Footer Explore column | Same as header links | |
| Footer Guests / Partners columns | Fixed in code | Links to fixed pages |
| Footer Follow links | **Header & footer → Social links** | Empty links are hidden |
| Browser tab title, meta description | **Brand & SEO → Search engines**; per episode in **Episodes** | |
| Social-share preview (Open Graph tags) | Fixed in `index.html` | Crawlers don't run JavaScript; making these editable needs pre-rendering (see blockers) |
| "Some site information couldn't be loaded" notice | System | Shown if settings fail to load |

### Home

| Part | Managed in |
|---|---|
| Section order and visibility | **Site → Homepage** |
| Hero: latest episode | **Episodes** (newest published by date) |
| Hero: host photo | **Brand & SEO → Page images → Home hero** |
| Hero: highlight figures | **Site → Homepage** |
| Hero: "Host · James Pierre" card | Fixed in code (design copy) |
| "James has appeared on" | **Site → Homepage → Credits** |
| "Our story" video, title, text | **Site → Homepage** |
| Recent episodes | **Episodes** |
| Latest on the podcast | **Externally managed: YouTube.** Uploads playlist chosen in **Watch & podcast** |
| On the record (reports) | **Reports** |
| Coverage history timeline | **Site → Homepage** |
| Fundraising figures | **Site → Homepage → Fundraising** (hidden when empty) |
| Fundraising headline, quick amounts | Fixed in code (design copy) |
| From the archive | **Archive** |
| Sponsor card and thank-you block | **Sponsors** |

### Other pages

| Page | Managed in | Fixed in code (why) |
|---|---|---|
| Watch | Channels, headlines, premiere slot: **Watch & podcast**. Videos: **YouTube** | Program-guide times are computed from the clock |
| Podcast | Playlists and uploads: **Watch & podcast**. Videos: **YouTube** | Intro copy (design) |
| Episodes list | **Episodes** | Topic and language filters (fixed vocabularies) |
| Episode page | All episode fields, uploaded video, image, SEO and **Who can open it**: **Episodes**. Default image: **Page images**. Supporters line: **Fundraising**. VIP names: members' own **credits** choice | The design's "Transcript" box is removed until transcripts exist |
| Reports list | **Reports** | |
| Report article (`/reports/<slug>`) | Title, summary, byline, date, cover image, article text, original link, SEO: **Reports** | Page layout and article typography |
| Archive | **Archive** | |
| About | Intro, paragraphs, facts: **About page**. Portrait: **Page images** | Awards section copy and photos, gallery (design photo set) |
| Booking | Hero photo: **Page images**. Clients: **Credits**. Emails: **Brand & SEO → Contact**. Requests: **Inbox → Booking & ads** | Service cards, ad products, how-it-works, gala gallery, stats strip (design copy and photos) |
| Support (donate) | Gifts: **Donations**. Card gifts: Stripe (setup step 7) | Amounts and copy. No perks: plans are on the VIP Club page |
| VIP Club | Portrait: **Page images**. Sign-ups: **Memberships**. Shows the Supporter plan and joins through an account once **Members & payments → Paid plans** is on | Benefits list (only what the site delivers), comparison table, FAQ |
| Account (`/account/…`) | Plans: **Memberships**. Payment details: **Members & payments**. Live: **Live sessions**. Letters: **Briefings** | Page layout; free accounts open to anyone, plans hidden until **Paid plans** is on |
| Locked items | Title and picture from the item; door copy | Shown to visitors whose plan doesn't open the item |
| Guest request | Requests: **Inbox → Guest requests** | Copy |
| Talent release | Signatures: **Inbox → Talent releases** (admins) | Legal text is versioned in code (`terms_version`), on purpose |
| 404 | Fixed in code | |

---

## How it is built

| | |
|---|---|
| App | React 19 + TypeScript, React Router 8, separate Vite entry (`admin/index.html`) |
| UI | Tailwind CSS v4 (loaded only in the admin), shadcn/ui on Radix, Lucide icons, sonner toasts, cmdk palette |
| Data | `@supabase/supabase-js` (auth, storage, functions) + TanStack Query |
| Forms | React Hook Form + Zod, the same rules the database checks |
| Theme | Light / dark / system, saved per browser, applied before first paint |

```
admin/index.html                  admin entry (noindex)
src/admin/main.tsx                providers: theme, query client, router, toasts
src/admin/router.tsx              routes; everything behind <RequireTeam>
src/admin/nav.ts                  sidebar groups, filtered by role
src/admin/lib/                    supabase client, auth, permissions, data hooks, errors, format, theme
src/admin/components/             shell, sidebar, header, command palette, forms, media picker, ui/ (shadcn)
src/admin/collections/            the list + editor framework and the four content definitions
src/admin/routes/                 overview, media, inbox, site settings, team, audit, account, auth pages
src/lib/siteConfig.ts             settings shape + launch values, shared with the public site
src/lib/preview.ts                public-site draft preview (team session only)
supabase/functions/admin-invite/  owner-only invitation function
```

Database (see `supabase/migrations/`):

| Migration | Adds |
|---|---|
| `…_admin_foundation` | `admin_members` + role functions · `status`/`version` on content · `content_drafts`, `content_revisions` · `audit_log` + triggers · `media_assets` + public `media` bucket · `sponsors` · `site_config` with server-side validation · team policies on submissions · `admin_publish`, `admin_set_member_role`, `admin_remove_member`, `admin_update_profile`, `admin_media_usage`, `admin_dashboard`, `private.grant_owner` |
| `…_admin_seed` | Moves the site's existing images, the FowenNurses sponsor and every hard-coded setting into the database (nothing replaced with sample data), then drops the old `site_settings` table |
| `…_admin_add_member` | `admin_add_member`, used by the invite function |
| `…_supporters_tabs` | `support_pledges.paid_at` (set when a pledge is marked paid), `admin_pledge_summary` for the VIP Club and Donations figures, pending counts per kind for the sidebar badges |
| `…_episode_video_report_articles` | Videos in the media library (`kind`, public `videos` bucket, 5 GB, MP4/WebM/MOV), `episodes.video_id`, report `body` (TipTap JSON), `image_id`, `author`, SEO fields; image/video fields checked in the database; images inside articles count as "in use" |
| `…_member_accounts` | `member_profiles` (member number, name, credits choice), the profile trigger on new accounts, newsletter preferences for members, `site_config.membership` |
| `…_member_plans` | Supporter plan, `pledge_payments` ledger and paid-through dates, `admin_record_payment` / `admin_void_payment` / `admin_set_pledge_status`, member list and detail, members' own membership functions |
| `…_member_content` | Who can open each episode and report (`access`, early access, `public_at`), teasers for locked items, the private `member-videos` bucket |
| `…_member_perks` | Live sessions and replies, briefings, `vip_credits()` |
| `…_stripe_billing` | Stripe customers and processed events, the webhook's `stripe_handle_event` |
| `…_page_copy` | Settings keys `booking`, `support`, `vip`, `awards`, `intros` (checked in the database; empty until a page is saved, so the site keeps its launch text) |
| `…_topics` | The `topics` table (name, description, colour, order) read by everyone and edited by editors (admins delete); episodes, reports and guest requests point at a topic by name (renaming cascades, deleting one in use is refused); `admin_topic_usage()`; the guest form accepts the current topics |
| `…_admin_phase2` | Memberships and donations recorded, corrected or deleted by hand (`admin_create_pledge`, `admin_update_pledge`, `admin_delete_pledge`; deleting only without any payment) · team control of VIP credit names (`credits_blocked`, `admin_set_member_credit`) · places on live sessions (`capacity`, a locked count on replies, editors remove replies, `event_places_left`) · members list by plan · the `legal` settings key |

The first three migrations (`content_schema`, `submissions`, `seed_design_content`) create the public tables, the website's forms and the launch content.

---

## Security model

- **Authentication**: Supabase Auth with email and password. Sessions are stored in the browser under `jr-admin-auth`. An expired session sends you back to sign in.
- **Authorization lives in the database.** `private.has_role()` reads `admin_members`. Each table's policies and each `admin_*` function check it. Hiding a menu item is never the protection: a direct URL shows "You don't have access", and the data request is refused anyway.
- **No self-escalation**: role changes go only through `admin_set_member_role` and `admin_remove_member`, owner-only, never on yourself, never removing the last owner. `admin_members` has no insert, update or delete grants.
- **Public sign-up can't create staff**: a new account has no `admin_members` row, so it gets nothing.
- **Secrets**: the browser only ever has the publishable key. The invitation function uses the service key from Supabase's server environment, after checking that the caller is an owner. It then adds the member *with the caller's own token*, so the database re-checks the role and the audit log records who did it.
- **Storage**: the `media` bucket is public to read. Uploads and replacements need the editor role, deletions need admin. Type and size limits are enforced by the bucket.
- **Previews**: the public site reads the admin session token from the same origin's storage and queries as that team member. Row-level security decides what it sees, so visitors get nothing.
- **Hosting headers**: `/admin` is `noindex`, `no-store` and can't be framed.
- The Supabase security advisor lists the public form functions and the `admin_*` functions as "callable". **This is intended**: the form functions are the public endpoints, and every `admin_*` function checks the caller's role first.

---

## Verification report

Run on 2026-11-03 against the live project. Everything below was actually run.

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm test`: 8 files, 92 tests | **92 passed**. Includes the VIP Club and Donations tabs (summary from the database, list, detail page, mark-as-paid with confirmation and version check, read-only for viewers, follow-up email),  the article renderer (formatting kept, `javascript:` links, unsafe images and unknown embeds dropped), reading time, report pages and previews, the on-page episode video and chapter jumps, video file rules, the article editor (toolbar, word count, read-only mode), forgot/reset password (validation, neutral "sent" message, resend cooldown, expired links, password mismatch, sign-out of other devices). Covers: role matrix, role-filtered navigation, route guards (signed out → sign-in, non-member refused, direct link to a forbidden page refused, admin allowed), error mapping, content helpers, episode and sponsor validation, CSV formula neutralising, search escaping, overview ranges, audit display, the public site with admin settings (section order and visibility, announcement, header links, load-failure notice with no stale figures, sponsors from data, empty sponsors), draft preview without a session, preview token expiry, settings merge |
| `npm run build` | Pass (public + admin bundles). Build output scanned: no secret key, and no admin code in the public bundles |
| Row-level security matrix (rolled-back transaction, simulated roles) | Pass: editor can't publish or edit live rows directly; visitor sees only published rows; outsider sees nothing; viewer is read-only; stale version → conflict; owner can't demote themselves |
| Live API as an anonymous visitor | Refused: `admin_dashboard`, `admin_add_member`, reading the inbox, team, audit log and drafts, writing `site_config`, uploading to `media`, calling `admin-invite` without a token or with only the publishable key. `grant_owner` isn't exposed. Unpublished episodes aren't returned |
| Supabase security advisor | Only the intended "callable function" warnings above |
| Public site in the production build (`npm run preview`) | Home reads announcement, navigation, sponsors, hero image, timeline and fundraising from the database; no console errors |
| No horizontal overflow at 360, 390, 768, 1024, 1440 px | Pass for `/`, `/about`, `/booking`, `/watch`, `/podcast`, `/episodes`, `/admin/login` (and `/admin/forgot-password` at 360) |
| Admin when signed out | `/admin` redirects to `/admin/login`; page is `noindex` |
| Video upload, live (2026-11-04) | A 7 MB test file uploaded through the media library in two resumable parts to `<ref>.storage.supabase.co`, was listed as a video, and was served publicly with range requests (HTTP 206). It was then deleted through the Delete button, leaving nothing in the library or in storage |
| Article editor, live (2026-11-04) | In a new, unsaved report: headings, bold, italic, links and lists render, the word count and reading time update, and reading time locks to the text. Nothing was saved |
| Public report pages | `/reports`, an article page, a missing report (404) and the team preview render at 390 px with no overflow |
| VIP Club and Donations (2026-11-04) | Both tabs load the live summary and list with no failed requests. The old Pledges link redirects. In a rolled-back test, a visitor's VIP pledge and donation, the owner marking one paid, `paid_at` and both summaries were all correct, and the summary refused anonymous callers. The detail page wasn't opened live because there are no real pledges yet; it is covered by tests |
| Anonymous visitor, new data | Can read published episode videos and report articles. Can't write article text (401) or upload to `videos` (403) |

**Signed in as the first owner (2026-11-04):** all 19 admin pages plus the episode and sponsor editors open with real data, no errors and no horizontal overflow at 1280 px. This was checked read-only: nothing was saved or published. The check found and fixed a bug where the sidebar badge request sent a year-275760 date and got 400. **Not yet verified:** saving, publishing and uploading through the UI, and invitation email delivery (needs SMTP).

---

## Before opening the paid plans

Free accounts are already open (2026-12-02). A checklist for the day the plans go public; each item is in the setup steps above.

1. **Email delivery (SMTP)** is set up (step 3). Without it, new members never get their confirmation link: this one already matters, because sign-up is open.
2. **Sign-up settings** (step 2): sign-up on, confirm email on, secure email change on, anonymous sign-ins off, minimum password length 10, leaked password protection on.
3. **Redirect URLs** include `/account/**` for the production address (step 1).
4. **Manual payment details** are filled in (Site → Members & payments), or the team is ready to email payment details.
5. **Card payments** are connected and tested in test mode (step 7), or you accept that cards go through emailed links for now.
6. **Legal pages** (terms, privacy, refunds) are reviewed and linked in **Header & footer → Footer**.
7. Turn on **Site → Members & payments → Open the Supporter and VIP plans**. The VIP page joins through an account, the Supporter plan appears, and members can choose a plan from their account.

## Known limits and blockers

| Item | Status / what's needed |
|---|---|
| First owner account | Done (2026-11-04). Steps 1–3 above still apply |
| Invitation and reset emails | **Needs SMTP** (step 3). The built-in sender is heavily rate-limited |
| Member accounts | Free accounts open to anyone since 2026-12-02. The paid plans open with **Site → Members & payments → Paid plans** after the checklist below |
| Card payments | Built (Stripe). Need the keys and webhook (setup step 7); until then cards fall back to the team's payment link |
| VIP briefing by email | The briefing is read in the account; emailing it needs email delivery (SMTP) and a sending service |
| Legal pages | Drafts in `docs/legal/` for James to review; Stripe live mode needs them published |
| Social-share previews | Fixed in `index.html`. Per-page previews need pre-rendering or a server |
| Visitor analytics | None connected. The overview shows real submission counts only, never invented traffic |
| Transcripts | Not stored; the design's transcript box is removed from episode pages until they exist |
| Admin bundle size | ~845 KB (~237 KB gzipped), loaded only at `/admin`. The article editor (~440 KB) loads only when a report is opened, and the public site never loads it |
| Video file size | Needs the Supabase global file size limit raised (setup step 6). Video views count as Storage egress |
| Same-origin admin | The admin shares the site's origin, which makes previews work. Moving it to a subdomain would need a different preview mechanism |
