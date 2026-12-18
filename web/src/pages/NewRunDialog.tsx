import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, get, type Run, type Status } from '../api';
import { Field, Modal, useToast } from '../components/ui';
import { useT } from '../i18n';

const KINDS = ['public', 'games', 'auth', 'unit'] as const;

export function NewRunDialog({ onClose, preset }: { onClose: () => void; preset?: { kinds?: string[]; grep?: string; label?: string } }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const status = useQuery({ queryKey: ['status'], queryFn: () => get<Status>('/status') });
  const sites = status.data?.sites ?? [];
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosenSites = picked ?? sites.map((s) => s.id);
  const [kinds, setKinds] = useState<string[]>(preset?.kinds ?? ['public']);
  const [grep, setGrep] = useState(preset?.grep ?? '');
  const [label, setLabel] = useState(preset?.label ?? '');
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const start = async () => {
    try {
      const run = await api<Run>('POST', '/runs', { sites: chosenSites, kinds, grep, label: label || t('manualRun') });
      qc.invalidateQueries({ queryKey: ['status'] });
      qc.invalidateQueries({ queryKey: ['runs'] });
      onClose();
      navigate(`/runs/${run.id}`);
    } catch (e) {
      toast.fail(e);
    }
  };

  return (
    <Modal
      title={t('newRun')}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn primary" onClick={start} disabled={!kinds.length || !chosenSites.length}>
            ▶ {t('startRun')}
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label={t('sites')}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {sites.map((s) => (
              <label key={s.id} className="check">
                <input type="checkbox" checked={chosenSites.includes(s.id)} onChange={() => setPicked(toggle(chosenSites, s.id))} /> {s.id}{' '}
                <span className="faint">{s.geo}</span>
              </label>
            ))}
          </div>
        </Field>
        <Field label={t('kinds')}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {KINDS.map((k) => (
              <label key={k} className="check">
                <input type="checkbox" checked={kinds.includes(k)} onChange={() => setKinds(toggle(kinds, k))} /> {t(`kind_${k}`)}
              </label>
            ))}
          </div>
        </Field>
        <Field label={t('grep')}>
          <input value={grep} onChange={(e) => setGrep(e.target.value)} placeholder="balance|promo" />
        </Field>
        <Field label={t('label')}>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('manualRun')} />
        </Field>
      </div>
    </Modal>
  );
}
