import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { SplashGate } from './components/SplashScreen.tsx';
import { auth } from './lib/firebase.ts';
import { installApiAuth } from './lib/apiAuth.ts';
import './index.css';

// Send the Firebase ID token with every /api request (the API requires it).
installApiAuth(async () => {
  await auth.authStateReady();
  return auth.currentUser ? auth.currentUser.getIdToken() : null;
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <SplashGate>
        <App />
      </SplashGate>
    </ErrorBoundary>
  </StrictMode>,
);
