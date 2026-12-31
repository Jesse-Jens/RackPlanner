import '../fonts.ts';
import '../styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CustomerApp } from './CustomerApp.tsx';

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <CustomerApp />
  </StrictMode>,
);
