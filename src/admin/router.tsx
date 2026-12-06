import { createBrowserRouter, Navigate, Outlet, type RouteObject } from 'react-router';
import { CollectionEditor, CollectionList } from './collections/framework';
import { archiveDef, episodesDef, reportsDef, sponsorsDef } from './collections/defs';
import { ConfirmProvider } from './components/common';
import { AdminShell, RequirePermission } from './components/shell';
import { AuthProvider } from './lib/auth';
import { AccountPage } from './routes/account';
import { AuditPage } from './routes/audit';
import { ForgotPasswordPage, LoginPage, ResetPasswordPage } from './routes/auth';
import { InboxPage } from './routes/inbox';
import { LegalSettingsPage } from './routes/legal';
import { AwardsForm, PageCopySettingsPage } from './routes/copy';
import { MediaPage } from './routes/media';
import { NotFoundPage } from './routes/not-found';
import { OverviewPage } from './routes/overview';
import { SectionIndexPage } from './routes/section';
import { MemberPage, MembersPage } from './routes/members';
import { BriefingAdminPage, BriefingsAdminPage, EventPage, EventsPage } from './routes/perks';
import { PledgePage, PledgeRedirect, SupportersPage, VipRedirect } from './routes/supporters';
import { AboutSettingsPage, BrandSettingsPage, HeaderSettingsPage, HomeSettingsPage, MembersSettingsPage, WatchSettingsPage } from './routes/site';
import { TeamPage } from './routes/team';
import { TopicsPage } from './routes/topics';

function Root() {
  return (
    <AuthProvider>
      <ConfirmProvider>
        <Outlet />
      </ConfirmProvider>
    </AuthProvider>
  );
}

const collection = (def: Parameters<typeof CollectionList>[0]['def'], crumb: string): RouteObject => ({
  path: def.basePath.replace('/admin/', ''),
  handle: { crumb },
  children: [
    { index: true, element: <CollectionList def={def} /> },
    { path: ':id', element: <CollectionEditor def={def} /> },
  ],
});

export const adminRoutes: RouteObject[] = [
  {
    path: '/admin',
    element: <Root />,
    children: [
      { path: 'login', element: <LoginPage /> },
      { path: 'forgot-password', element: <ForgotPasswordPage /> },
      { path: 'reset-password', element: <ResetPasswordPage /> },
      {
        element: <AdminShell />,
        handle: { crumb: 'Admin' },
        children: [
          { index: true, element: <OverviewPage /> },
          collection(episodesDef as never, 'Episodes'),
          collection(reportsDef as never, 'Reports'),
          { path: 'topics', handle: { crumb: 'Topics' }, element: <TopicsPage /> },
          collection(archiveDef as never, 'Archive'),
          collection(sponsorsDef as never, 'Sponsors'),
          { path: 'media', handle: { crumb: 'Media library' }, element: <MediaPage /> },
          {
            path: 'inbox',
            handle: { crumb: 'Inbox' },
            children: [
              { index: true, element: <SectionIndexPage group="Inbox" /> },
              // Pledges moved to their own VIP Club and Donations tabs.
              { path: 'pledges', element: <Navigate to="/admin/donations" replace /> },
              { path: ':kind', element: <InboxPage /> },
            ],
          },
          {
            path: 'memberships',
            handle: { crumb: 'Memberships' },
            children: [
              { index: true, element: <SupportersPage kind="membership" /> },
              { path: ':id', element: <PledgePage kind="membership" /> },
            ],
          },
          // The VIP Club tab became Memberships (Supporter + VIP).
          { path: 'vip', element: <VipRedirect /> },
          { path: 'vip/:id', element: <VipRedirect /> },
          {
            path: 'members',
            handle: { crumb: 'Members' },
            children: [
              { index: true, element: <MembersPage /> },
              { path: ':id', element: <MemberPage /> },
            ],
          },
          {
            path: 'live',
            handle: { crumb: 'Live sessions' },
            children: [
              { index: true, element: <EventsPage /> },
              { path: ':id', element: <EventPage /> },
            ],
          },
          {
            path: 'briefings',
            handle: { crumb: 'Briefings' },
            children: [
              { index: true, element: <BriefingsAdminPage /> },
              { path: ':id', element: <BriefingAdminPage /> },
            ],
          },
          {
            path: 'donations',
            handle: { crumb: 'Donations' },
            children: [
              { index: true, element: <SupportersPage kind="donation" /> },
              { path: ':id', element: <PledgePage kind="donation" /> },
            ],
          },
          { path: 'pledges/:id', element: <PledgeRedirect /> },
          {
            path: 'site',
            handle: { crumb: 'Site' },
            children: [
              { index: true, element: <SectionIndexPage group="Site" /> },
              { path: 'home', handle: { crumb: 'Homepage' }, element: <HomeSettingsPage /> },
              { path: 'header', handle: { crumb: 'Header & footer' }, element: <HeaderSettingsPage /> },
              { path: 'watch', handle: { crumb: 'Watch & podcast' }, element: <WatchSettingsPage /> },
              { path: 'about', handle: { crumb: 'About page' }, element: <AboutSettingsPage extra={<AwardsForm />} /> },
              { path: 'copy', handle: { crumb: 'Page copy' }, element: <PageCopySettingsPage /> },
              { path: 'brand', handle: { crumb: 'Brand & SEO' }, element: <BrandSettingsPage /> },
              { path: 'members', handle: { crumb: 'Members & payments' }, element: <MembersSettingsPage /> },
              { path: 'legal', handle: { crumb: 'Legal pages' }, element: <LegalSettingsPage /> },
            ],
          },
          { path: 'team', handle: { crumb: 'Team' }, element: <TeamPage /> },
          {
            path: 'audit',
            handle: { crumb: 'Audit log' },
            element: (
              <RequirePermission permission="view_audit">
                <AuditPage />
              </RequirePermission>
            ),
          },
          { path: 'account', handle: { crumb: 'Account' }, element: <AccountPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage outside /> },
];

export const createAdminRouter = () => createBrowserRouter(adminRoutes);
