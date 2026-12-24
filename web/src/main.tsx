import { createRoot } from 'react-dom/client';
import { outbox } from './lib/api';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles.css';
import './styles/shell.css';
import './styles/phone.css';
// After the shared styles, so a screen can override them.
import { App } from './App';

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from index.html');

outbox.start();

createRoot(root).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
