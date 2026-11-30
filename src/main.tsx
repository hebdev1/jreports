import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { loadMemberClient, needsMemberClient } from './lib/member/session';
import { router } from './router';
import './styles/global.css';

// Members with a stored session (or arriving from an emailed link) get the
// auth client right away; everyone else never downloads it.
if (needsMemberClient(window.location)) void loadMemberClient().catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
