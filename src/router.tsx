import { createBrowserRouter, type RouteObject } from 'react-router';
import { Layout } from './components/Layout';
import Home from './pages/Home';
import NotFound from './pages/NotFound';

type PageModule = { default: React.ComponentType } | Record<string, React.ComponentType>;

/** Loads a page on first visit; the home page ships in the main bundle. */
function page(load: () => Promise<PageModule>, name = 'default'): Pick<RouteObject, 'lazy'> {
  return { lazy: async () => ({ Component: (await load())[name as keyof PageModule] as React.ComponentType }) };
}

const fallback = <div style={{ minHeight: '100vh', background: '#F7F8FC' }} />;

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    hydrateFallbackElement: fallback,
    children: [
      { index: true, element: <Home /> },
      { path: 'watch', ...page(() => import('./pages/Watch')) },
      { path: 'podcast', ...page(() => import('./pages/Podcast')) },
      { path: 'episodes', ...page(() => import('./pages/Episodes')) },
      { path: 'episodes/:id', ...page(() => import('./pages/Episode')) },
      { path: 'reports', ...page(() => import('./pages/Simple'), 'Reports') },
      { path: 'reports/:id', ...page(() => import('./pages/Report')) },
      { path: 'archive', ...page(() => import('./pages/Simple'), 'Archive') },
      { path: 'about', ...page(() => import('./pages/About')) },
      { path: 'booking', ...page(() => import('./pages/Booking')) },
      { path: 'support', ...page(() => import('./pages/Support')) },
      { path: 'vip', ...page(() => import('./pages/Vip')) },
      { path: 'guest', ...page(() => import('./pages/Guest')) },
      { path: 'release', ...page(() => import('./pages/Release')) },
      { path: 'terms', ...page(() => import('./pages/Legal'), 'Terms') },
      { path: 'privacy', ...page(() => import('./pages/Legal'), 'Privacy') },
      { path: 'refunds', ...page(() => import('./pages/Legal'), 'Refunds') },
      { path: '*', element: <NotFound /> },
    ],
  },
  // The member account: a dashboard with its own sidebar, without the site's header and footer.
  {
    ...page(() => import('./pages/account/Layout'), 'AccountLayout'),
    hydrateFallbackElement: fallback,
    children: [
      { path: 'account', ...page(() => import('./pages/account/Overview')) },
      { path: 'account/profile', ...page(() => import('./pages/account/Profile')) },
      { path: 'account/membership', ...page(() => import('./pages/account/Membership')) },
      { path: 'account/live', ...page(() => import('./pages/account/Live')) },
      { path: 'account/briefings', ...page(() => import('./pages/account/Briefings')) },
      { path: 'account/briefings/:id', ...page(() => import('./pages/account/Briefings'), 'BriefingPage') },
    ],
  },
  // Sign-in, sign-up and password pages: the brand and the form, nothing else.
  {
    ...page(() => import('./pages/account/Layout'), 'AuthLayout'),
    hydrateFallbackElement: fallback,
    children: [
      { path: 'account/sign-in', ...page(() => import('./pages/account/Auth'), 'SignIn') },
      { path: 'account/sign-up', ...page(() => import('./pages/account/Auth'), 'SignUp') },
      { path: 'account/forgot-password', ...page(() => import('./pages/account/Auth'), 'ForgotPassword') },
      { path: 'account/reset-password', ...page(() => import('./pages/account/Auth'), 'ResetPassword') },
    ],
  },
];

export const router = createBrowserRouter(routes);
