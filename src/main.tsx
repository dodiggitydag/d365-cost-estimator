import React from 'react';
import ReactDOM from 'react-dom/client';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { RecoveryScreen } from './ui/RecoveryScreen';
import './ui/styles.css';

// The static fallback in index.html is for the case where this file never runs.
// It is running, and everything from here on has its own way of reporting failure,
// so the fallback goes now: its reveal timer must not fire while the app's modules
// are still loading (a cold dev server takes longer than the timer allows).
document.getElementById('boot-fallback')?.remove();

const root = ReactDOM.createRoot(document.getElementById('root')!);

// The app is imported dynamically so that a failure while its modules load (the
// store reads saved data as it is imported) can be caught and shown. A static
// import that throws takes this file down with it, leaving only the static
// fallback. The single-file build inlines the import; no second file is fetched.
import('./ui/App').then(
  ({ App }) =>
    root.render(
      <React.StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </React.StrictMode>,
    ),
  (error: unknown) => root.render(<RecoveryScreen error={error} />),
);
