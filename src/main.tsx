import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Workspace } from './workspace/Workspace.tsx';
import { defaultStorage } from './workspace/store/storage.ts';
import { WorkspaceStore } from './workspace/store/workspaceStore.ts';
import './workspace/styles/tokens.css';
import './workspace/styles/workspace.css';

const lang = navigator.language?.toLowerCase().startsWith('ko') ? 'ko' : 'en';
const store = new WorkspaceStore(defaultStorage(), { lang });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Workspace store={store} />
  </StrictMode>,
);
