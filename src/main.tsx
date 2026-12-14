import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import {
  applyAccentTheme,
  applyTheme,
  getInitialAccentTheme,
  getInitialTheme,
} from './lib/theme.ts';
import './index.css';

// Synchronize initial light/dark mode and accent theme before first paint
applyTheme(getInitialTheme());
applyAccentTheme(getInitialAccentTheme());

createRoot(document.getElementById('root')!).render(<App />);
