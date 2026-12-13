/** Project management: list, create (blank / sample), rename, duplicate, delete, JSON export / import. */
import { useMemo, useRef, useState } from 'react';
import { useProject, useStore, useT, useToast, useWorkspace } from '../context.tsx';
import type { DictKey } from '../i18n.ts';
import { exportFileName, exportProject, importJson, type ImportError, type ImportResult } from '../model/io.ts';
import { canonical, TEMPLATES, type ProjectDoc, type TemplateId } from '../model/project.ts';
import { playerSimInput } from '../model/problem.ts';
import { dateTime, num, secsValue } from '../format.ts';
import { useSimBatch } from '../useSim.ts';
import { Icon } from '../ui/Icon.tsx';
import { Btn, Dialog, Heading, PanelHead, TechDetails } from '../ui/controls.tsx';
import { issueDetail, issueText } from '../issues.ts';
import type { EconomyModel } from '../../engine/index.ts';

/** Stand-in for labels when an imported file's model is too broken to name its facilities. */
const EMPTY_MODEL = { facilities: [] } as unknown as EconomyModel;

type DialogState =
  | { kind: 'new' }
  | { kind: 'rename'; id: string }
  | { kind: 'duplicate'; id: string }
  | { kind: 'delete'; id: string }
  | { kind: 'import'; result: ImportResult; fileName: string }
  | null;

export function ProjectsPage() {
  const store = useStore();
  const ws = useWorkspace();
  const cur = useProject();
  const { t, lang } = useT();
  const toast = useToast();
  const [dlg, setDlg] = useState<DialogState>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // First-rebirth time of every project's first player, computed by the real engine in a worker.
  const simKey = useMemo(() => canonical(ws.projects.map((p) => [p.id, p.model, p.players[0]])), [ws.projects]);
  const sims = useSimBatch(simKey, () =>
    ws.projects.filter((p) => p.players[0]).map((p) => ({ key: p.id, ...playerSimInput(p.model, p.players[0]!, 'summary') })),
  );

  const firstRebirth = (p: ProjectDoc): string | null => {
    const r = sims.batch?.results[p.id];
    if (!r) return null;
    const first = r.summary.rebirths[0];
    return first ? secsValue(first.endTime) : null;
  };

  const doExport = (shown: ProjectDoc) => {
    // export exactly what is stored (names as stored, plus which of them are built-in sample names)
    const p = store.getState().projects.find((x) => x.id === shown.id) ?? shown;
    const blob = new Blob([exportProject(p)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportFileName(p);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(t('projects.exported', { file: exportFileName(p) }));
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    setDlg({ kind: 'import', result: importJson(text, lang), fileName: f.name });
    if (fileRef.current) fileRef.current.value = '';
  };

  const tpl = TEMPLATES.find((x) => x.id === cur.template);
  const firstRun = cur.run;

  return (
    <>
      <Heading title={t('page.projects')} desc={t('projects.desc')}>
        <Btn icon="upload" onClick={() => fileRef.current?.click()} testId="import-btn">
          {t('projects.import')}
        </Btn>
        <Btn icon="plus" kind="primary" onClick={() => setDlg({ kind: 'new' })} testId="new-project">
          {t('projects.new')}
        </Btn>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="import-file"
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
      </Heading>

      <div className="project-grid" data-testid="project-list">
        {ws.projects.map((p) => {
          const fr = firstRebirth(p);
          return (
            <button
              type="button"
              key={p.id}
              className={`select-card ${p.id === cur.id ? 'chosen' : ''}`}
              aria-pressed={p.id === cur.id}
              data-testid="project-card"
              onClick={() => store.select(p.id)}
            >
              <div className="cover">
                <Icon name="layers" size={50} />
              </div>
              <div className="between">
                <strong className="clip">{p.name}</strong>
                {p.id === cur.id && <span className="tag">{t('projects.selected')}</span>}
              </div>
              <div className="between card-meta">
                <span>
                  {t('projects.card', { f: p.model.facilities.length, p: p.players.length })} · {t('projects.firstRebirth')}
                </span>
                <span className={`large ${fr ? '' : 'na'}`}>
                  {fr ?? '—'}
                  {fr && <small>{t('sec')}</small>}
                </span>
              </div>
              <small className="card-time">{t('projects.modified', { time: dateTime(p.updatedAt, lang) })}</small>
            </button>
          );
        })}
      </div>

      <PanelHead title={t('projects.current')}>
        <div className="actions">
          <Btn icon="edit" onClick={() => setDlg({ kind: 'rename', id: cur.id })} testId="rename">
            {t('rename')}
          </Btn>
          <Btn icon="copy" onClick={() => setDlg({ kind: 'duplicate', id: cur.id })} testId="duplicate">
            {t('duplicate')}
          </Btn>
          <Btn icon="download" onClick={() => doExport(cur)} testId="export">
            {t('projects.export')}
          </Btn>
          <Btn icon="trash" kind="danger" onClick={() => setDlg({ kind: 'delete', id: cur.id })} testId="delete">
            {t('delete')}
          </Btn>
          <Btn icon="arrow" kind="primary" onClick={() => store.setPage('economy')} testId="open-economy">
            {t('projects.open')}
          </Btn>
        </div>
      </PanelHead>
      <div className="panel pad" data-testid="project-detail">
        <h3>{cur.name}</h3>
        <p className="muted">
          {t('projects.summary', {
            base: num(cur.model.base.baseIncomePerSecond),
            cost: num(cur.model.rebirth.firstCost),
            n: cur.model.base.targetRebirths,
          })}{' '}
          · {cur.players.map((x) => x.name).join(', ')}
        </p>
        <p className="muted small">
          {t('projects.created', { time: dateTime(cur.createdAt, lang) })} · {t('projects.modified', { time: dateTime(cur.updatedAt, lang) })} ·{' '}
          {firstRun
            ? t('projects.lastRun', { when: dateTime(firstRun.finishedAt, lang), outcome: t(`state.${firstRun.result.outcome}` as DictKey) })
            : t('projects.noRun')}
        </p>
      </div>
      {tpl && cur.template !== 'blank' && (
        <p className="foot">
          <Icon name="layers" size={14} />
          {t(`template.note.${tpl.id}` as DictKey)}
        </p>
      )}

      {dlg?.kind === 'new' && <NewProjectDialog onClose={() => setDlg(null)} />}
      {dlg?.kind === 'rename' && <NameDialog mode="rename" id={dlg.id} onClose={() => setDlg(null)} />}
      {dlg?.kind === 'duplicate' && <NameDialog mode="duplicate" id={dlg.id} onClose={() => setDlg(null)} />}
      {dlg?.kind === 'delete' && <DeleteDialog id={dlg.id} onClose={() => setDlg(null)} />}
      {dlg?.kind === 'import' && <ImportDialog result={dlg.result} fileName={dlg.fileName} onClose={() => setDlg(null)} />}
    </>
  );
}

/** The new-project dialog (also used by the start screen, which then opens the workspace through `onCreated`). */
export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated?: (p: ProjectDoc) => void }) {
  const store = useStore();
  const { t, lang } = useT();
  const toast = useToast();
  const [template, setTemplate] = useState<TemplateId>('scrap');
  const [name, setName] = useState('');
  const placeholder = TEMPLATES.find((x) => x.id === template)!.title[lang];
  return (
    <Dialog open title={t('projects.new')} onClose={onClose} wide testId="dlg-new">
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          const p = store.create(template, name.trim() || placeholder);
          toast(t('projects.createdToast', { name: p.name }));
          onClose();
          onCreated?.(p);
        }}
      >
        <span className="label">{t('projects.template')}</span>
        <div className="template-grid" role="radiogroup" aria-label={t('projects.template')}>
          {TEMPLATES.map((x) => (
            <button
              type="button"
              role="radio"
              aria-checked={x.id === template}
              key={x.id}
              className={`select-card ${x.id === template ? 'chosen' : ''}`}
              data-testid={`tpl-${x.id}`}
              onClick={() => setTemplate(x.id)}
            >
              <strong>{x.title[lang]}</strong>
              <small>{t(`template.note.${x.id}` as DictKey)}</small>
            </button>
          ))}
        </div>
        <label className="label">
          {t('projects.name')}
          <input type="text" value={name} placeholder={placeholder} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="new-name" autoFocus />
        </label>
        <div className="actions end">
          <Btn onClick={onClose}>{t('cancel')}</Btn>
          <Btn kind="primary" type="submit" icon="plus" testId="new-create">
            {t('projects.create')}
          </Btn>
        </div>
      </form>
    </Dialog>
  );
}

function NameDialog({ mode, id, onClose }: { mode: 'rename' | 'duplicate'; id: string; onClose: () => void }) {
  const store = useStore();
  const ws = useWorkspace();
  const { t } = useT();
  const toast = useToast();
  const p = ws.projects.find((x) => x.id === id);
  const [name, setName] = useState(p ? (mode === 'rename' ? p.name : t('projects.copyName', { name: p.name })) : '');
  if (!p) return null;
  const empty = name.trim() === '';
  return (
    <Dialog open title={t(mode === 'rename' ? 'rename' : 'duplicate')} onClose={onClose} testId={`dlg-${mode}`}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (empty) return;
          if (mode === 'rename') {
            store.rename(id, name.trim());
            toast(t('projects.renamed'));
          } else {
            const c = store.duplicate(id, name.trim());
            if (c) toast(t('projects.duplicated', { name: c.name }));
          }
          onClose();
        }}
      >
        <label className="label">
          {t('projects.name')}
          <input type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="name-input" autoFocus className={empty ? 'invalid' : ''} />
          {empty && <span className="field-error">{t('err.empty')}</span>}
        </label>
        {mode === 'duplicate' && <p className="field-hint">{t('projects.duplicateHint')}</p>}
        <div className="actions end">
          <Btn onClick={onClose}>{t('cancel')}</Btn>
          <Btn kind="primary" type="submit" disabled={empty} testId="name-ok">
            {t(mode === 'rename' ? 'rename' : 'duplicate')}
          </Btn>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const store = useStore();
  const ws = useWorkspace();
  const { t } = useT();
  const toast = useToast();
  const p = ws.projects.find((x) => x.id === id);
  if (!p) return null;
  return (
    <Dialog open title={t('projects.deleteTitle')} onClose={onClose} testId="dlg-delete">
      <p>{t('projects.deleteBody', { name: p.name })}</p>
      {ws.projects.length === 1 && <p className="note warn">{t('projects.lastDelete')}</p>}
      <div className="actions end">
        <Btn onClick={onClose}>{t('cancel')}</Btn>
        <Btn
          kind="danger"
          icon="trash"
          testId="delete-ok"
          onClick={() => {
            store.remove(id);
            toast(t('projects.deleted', { name: p.name }));
            onClose();
          }}
        >
          {t('delete')}
        </Btn>
      </div>
    </Dialog>
  );
}

function importErrorText(e: ImportError, t: ReturnType<typeof useT>['t']): string {
  switch (e.code) {
    case 'newer-version':
      return t('import.err.newer-version', { version: e.version });
    default:
      return t(`import.err.${e.code}` as DictKey);
  }
}

/** Checks and imports a JSON file (also used by the start screen, which then opens the workspace through `onImported`). */
export function ImportDialog({ result, fileName, onClose, onImported }: { result: ImportResult; fileName: string; onClose: () => void; onImported?: (p: ProjectDoc) => void }) {
  const store = useStore();
  const ws = useWorkspace();
  const { t } = useT();
  const toast = useToast();
  const conflict = result.ok ? ws.projects.find((x) => x.id === result.project.id) : undefined;
  const [mode, setMode] = useState<'new' | 'overwrite'>('new');
  const [confirmed, setConfirmed] = useState(false);

  if (!result.ok) {
    const e = result.error;
    return (
      <Dialog open title={t('import.title')} onClose={onClose} testId="dlg-import">
        <div className="note err" data-testid="import-error">
          <strong>{t('import.failed')}</strong> <span className="mono">{fileName}</span>
          <p>{importErrorText(e, t)}</p>
          {e.code === 'invalid-model' && (
            <ul>
              {e.issues.slice(0, 12).map((i, k) => (
                <li key={k}>{issueText(i, t, EMPTY_MODEL)}</li>
              ))}
              {e.issues.length > 12 && <li>… +{e.issues.length - 12}</li>}
            </ul>
          )}
          <TechDetails lines={e.code === 'invalid-model' ? e.issues.map(issueDetail) : 'detail' in e ? [e.detail] : []} />
        </div>
        <p className="field-hint">{t('import.untouched')}</p>
        <div className="actions end">
          <Btn kind="primary" onClick={onClose}>
            {t('close')}
          </Btn>
        </div>
      </Dialog>
    );
  }

  const p = result.project;
  const blocked = mode === 'overwrite' && !confirmed;
  return (
    <Dialog open title={t('import.title')} onClose={onClose} testId="dlg-import">
      <div className="fields">
        <span className="label">{t('import.check')}</span>
        <div className="panel pad">
          <strong>{p.name}</strong> <span className="mono muted">{fileName}</span>
          <p className="muted">{t(result.source === 'project' ? 'import.source.project' : 'import.source.model')}</p>
          <p className="muted">
            {t('import.contents', { f: p.model.facilities.length, p: p.players.length, v: p.optimizer.variables.length, t: p.optimizer.targets.length })}
          </p>
        </div>
        {result.droppedRun && <p className="note warn">{t('import.droppedRun')}</p>}
        {conflict && (
          <div className="note warn" data-testid="import-conflict">
            <p>{t('import.conflict', { name: conflict.name })}</p>
            <label className="check">
              <input type="radio" name="import-mode" checked={mode === 'new'} onChange={() => setMode('new')} data-testid="import-as-new" />
              {t('import.asNew')}
            </label>
            <label className="check">
              <input type="radio" name="import-mode" checked={mode === 'overwrite'} onChange={() => setMode('overwrite')} data-testid="import-overwrite" />
              {t('import.overwrite')}
            </label>
            {mode === 'overwrite' && (
              <label className="check">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} data-testid="import-confirm" />
                {t('import.overwriteConfirm', { name: conflict.name })}
              </label>
            )}
          </div>
        )}
        <div className="actions end">
          <Btn onClick={onClose}>{t('cancel')}</Btn>
          <Btn
            kind="primary"
            icon="upload"
            disabled={blocked}
            testId="import-go"
            onClick={() => {
              const done = store.importProject(p, conflict ? mode : 'new');
              toast(t('import.done', { name: done.name }));
              onClose();
              onImported?.(done);
            }}
          >
            {t('import.go')}
          </Btn>
        </div>
      </div>
    </Dialog>
  );
}
