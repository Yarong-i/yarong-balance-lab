import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Workspace } from './workspace/Workspace.tsx';
import { defaultStorage } from './workspace/store/storage.ts';
import { WorkspaceStore } from './workspace/store/workspaceStore.ts';
import { browserLanguages, detectLang } from './workspace/locale.ts';
import './workspace/styles/tokens.css';
import './workspace/styles/workspace.css';

// First visit: Korean browsers start in Korean, everything else in English. A language chosen in the app wins after that.
const store = new WorkspaceStore(defaultStorage(), { lang: detectLang(browserLanguages()) });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Workspace store={store} />
  </StrictMode>,
);
