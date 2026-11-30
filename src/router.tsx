import { createBrowserRouter, type RouteObject } from 'react-router';
import { Layout } from './components/Layout';
import Home from './pages/Home';
import NotFound from './pages/NotFound';

type PageModule = { default: React.ComponentType } | Record<string, React.ComponentType>;

/** Loads a page on first visit; the home page ships in the main bundle. */
function page(load: () => Promise<PageModule>, name = 'default'): Pick<RouteObject, 'lazy'> {
  return { lazy: async () => ({ Component: (await load())[name as keyof PageModule] as React.ComponentType }) };
}

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    hydrateFallbackElement: <div style={{ minHeight: '100vh', background: '#F7F8FC' }} />,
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
      { path: 'account', ...page(() => import('./pages/account/Overview')) },
      { path: 'account/profile', ...page(() => import('./pages/account/Profile')) },
      { path: 'account/membership', ...page(() => import('./pages/account/Membership')) },
      { path: 'account/live', ...page(() => import('./pages/account/Live')) },
      { path: 'account/briefings', ...page(() => import('./pages/account/Briefings')) },
      { path: 'account/briefings/:id', ...page(() => import('./pages/account/Briefings'), 'BriefingPage') },
      { path: 'account/sign-in', ...page(() => import('./pages/account/Auth'), 'SignIn') },
      { path: 'account/sign-up', ...page(() => import('./pages/account/Auth'), 'SignUp') },
      { path: 'account/forgot-password', ...page(() => import('./pages/account/Auth'), 'ForgotPassword') },
      { path: 'account/reset-password', ...page(() => import('./pages/account/Auth'), 'ResetPassword') },
      { path: '*', element: <NotFound /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
