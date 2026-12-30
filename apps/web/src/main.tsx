import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

const root = createRoot(document.getElementById('root') as HTMLElement);

// The condition is constant in a production build, so the benchmark is not part of it.
if (import.meta.env.DEV && window.location.pathname === '/dev/benchmark') {
  const { Benchmark } = await import('./dev/Benchmark.tsx');
  root.render(<Benchmark />);
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
