import {createRoot} from 'react-dom/client';
import './index.css';

const root = createRoot(document.getElementById('root')!);
if (!import.meta.env.VITE_FIREBASE_API_KEY?.trim()) {
  root.render(
    <main role="alert" className="mx-auto max-w-lg p-8">
      <h1 className="text-xl font-bold">Firebase setup required</h1>
      <p>Ask the administrator to set VITE_FIREBASE_API_KEY in the build environment and rebuild the app.</p>
    </main>
  );
} else {
  void import('./App.tsx').then(({default: App}) => root.render(<App />));
}
