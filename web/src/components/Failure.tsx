import { useState, type ReactNode } from 'react';
import { explanationText, groupByCause, vendorReport, type Explanation } from '../../../lib/explain';
import { attachmentUrl, type TestResult } from '../api';
import { useT } from '../i18n';
import { projectLabel, useToast } from './ui';

export { explanationText, groupByCause, vendorReport, type Explanation };

export function LikelyBadge({ likely }: { likely: Explanation['likely'] }) {
  const t = useT();
  const cls = { site: 'st-failed', check: 'st-flaky', env: 'st-skipped' }[likely];
  return <span className={`badge ${cls}`}>{t(`likely_${likely}`)}</span>;
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useT();
  const toast = useToast();
  const [manual, setManual] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.ok(t('copied'));
    } catch {
      setManual(true); // no clipboard access (plain HTTP): let the person copy by hand
    }
  };
  return (
    <>
      <button className="btn sm" onClick={copy}>
        ⧉ {label}
      </button>
      {manual && <textarea readOnly rows={10} value={text} onFocus={(e) => e.target.select()} autoFocus style={{ width: '100%' }} />}
    </>
  );
}

const isUrl = (s: string) => /^https?:\/\//.test(s);

function Items({ list }: { list: string[] }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 4);
  return (
    <ul className="ex-list">
      {shown.map((x) => (
        <li key={x}>
          {isUrl(x) ? (
            <a href={x} target="_blank" rel="noreferrer">
              {x}
            </a>
          ) : (
            x
          )}
        </li>
      ))}
      {list.length > shown.length && (
        <li>
          <button className="linkish" onClick={() => setAll(true)}>
            {t('showMore', { n: list.length - shown.length })}
          </button>
        </li>
      )}
    </ul>
  );
}

/** What is wrong, where, how to check it: the readable part of a failure. */
export function ExplanationView({ e }: { e: Explanation }) {
  const t = useT();
  const lang = t.lang;
  return (
    <div className="ex">
      <p className="ex-what">{e.what[lang]}</p>
      <div className="ex-cols">
        <div>
          <h4>{t('exSteps')}</h4>
          <ol className="ex-list">
            {e.steps.map((s, i) => (
              <li key={i}>
                {s[lang].split(/(https?:\/\/[^\s,)]+)/).map((part, k) =>
                  isUrl(part) ? (
                    <a key={k} href={part} target="_blank" rel="noreferrer">
                      {part}
                    </a>
                  ) : (
                    part
                  ),
                )}
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h4>{t('exExpected')}</h4>
          <div>{e.expected[lang]}</div>
          <h4>{t('exActual')}</h4>
          <div>{e.actual[lang]}</div>
        </div>
      </div>
      {e.where.length > 0 && (
        <>
          <h4>{t('exWhere')}</h4>
          <Items list={e.where} />
        </>
      )}
      {e.found.length > 0 && (
        <>
          <h4>{t('exFound')}</h4>
          <Items list={e.found} />
        </>
      )}
      {e.screenshot && <div className="ex-note">🖼 {e.screenshot[lang]}</div>}
    </div>
  );
}

/** One card per cause: several checks that hit the same problem are shown once. */
export function FailureCard({
  explain,
  tests,
  badges,
  actions,
  extra,
}: {
  explain?: Explanation;
  tests: TestResult[];
  badges?: ReactNode;
  actions: ReactNode;
  extra?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="fail-card">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="row" style={{ gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
            {explain && <LikelyBadge likely={explain.likely} />}
            {badges}
            {[...new Set(tests.map((x) => x.project.split(':')[0]))].map((p) => (
              <span key={p} className="tag">
                {p}
              </span>
            ))}
          </div>
          <div className="fail-title ex-title">{explain ? explain.title[t.lang] : tests[0].title}</div>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {actions}
        </div>
      </div>
      {explain && <ExplanationView e={explain} />}
      {extra}
      {explain && explain.likely !== 'env' && (
        <div style={{ marginTop: 10 }}>
          <CopyButton text={vendorReport(explain)} label={t('copyForPlatform')} />
        </div>
      )}
      <Shots tests={tests} />
      <details className="ex-tech">
        <summary>{t('techDetails', { n: tests.length })}</summary>
        {tests.map((x) => (
          <div key={`${x.runId}-${x.id}`} style={{ marginTop: 10 }}>
            <div className="small">
              <span className="tag">{projectLabel(x.project)}</span> {x.title}
            </div>
            {x.error && (
              <div className="err" style={{ marginTop: 6 }}>
                <pre>{x.error}</pre>
              </div>
            )}
            <div className="att-links">
              {x.attachments
                .filter((a) => !a.contentType.startsWith('image/'))
                .map((a) => (
                  <a key={a.id} target="_blank" rel="noreferrer" href={attachmentUrl(a.id)}>
                    {a.name === 'trace' ? t('trace') : a.name === 'video' ? t('video') : a.name}
                  </a>
                ))}
            </div>
          </div>
        ))}
      </details>
    </div>
  );
}

function Shots({ tests }: { tests: TestResult[] }) {
  // Marked screenshots first: they show the problem itself.
  const imgs = tests
    .flatMap((x) => x.attachments.filter((a) => a.contentType.startsWith('image/')))
    .sort((a, b) => Number(b.name.startsWith('found-')) - Number(a.name.startsWith('found-')))
    .slice(0, 4);
  if (!imgs.length) return null;
  return (
    <div className="shots">
      {imgs.map((a) => (
        <a key={a.id} href={attachmentUrl(a.id)} target="_blank" rel="noreferrer">
          <img loading="lazy" src={attachmentUrl(a.id)} title={a.name} alt={a.name} />
        </a>
      ))}
    </div>
  );
}
