import { useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  GraduationCap,
  Loader2,
  Trash2,
} from 'lucide-react';
import type { GeneratedSummary } from '../types';

interface SummarySectionProps {
  status: 'idle' | 'loading' | 'ready' | 'error';
  statusMessage: string;
  activeSummary: GeneratedSummary | null;
  savedSummaries: GeneratedSummary[];
  onSelectSummary: (summary: GeneratedSummary) => void;
  onDeleteSummary: (id: string) => void;
  onStartQuizFromSummary: () => void;
  onCopySuccess: () => void;
}

export function SummarySection({
  status,
  statusMessage,
  activeSummary,
  savedSummaries,
  onSelectSummary,
  onDeleteSummary,
  onStartQuizFromSummary,
  onCopySuccess,
}: SummarySectionProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    if (!activeSummary) return;
    try {
      await navigator.clipboard.writeText(activeSummary.plainText);
      setCopied(true);
      onCopySuccess();
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function handleDownload() {
    if (!activeSummary) return;
    const blob = new Blob([activeSummary.plainText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeSummary.subject || 'summary'}-studyflow.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const StatusIcon =
    status === 'loading'
      ? Loader2
      : status === 'ready'
        ? CheckCircle2
        : status === 'error'
          ? AlertCircle
          : FileText;

  return (
    <section id="summaries" className="max-w-[1120px] mx-auto px-5 py-9 sm:py-14 scroll-mt-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <h2 className="font-display text-[28px] font-bold" style={{ color: 'var(--sf-text)' }}>
            الملخص الناتج
          </h2>
          <p className="text-sm sm:text-base mt-1" style={{ color: 'var(--sf-muted)' }}>
            سيظهر ملخص جميع المصادر هنا.
          </p>
        </div>
        {savedSummaries.length > 0 && (
          <div className="text-xs sm:text-sm tabular-nums" style={{ color: 'var(--sf-muted)' }}>
            الملخصات المحفوظة:{' '}
            <strong style={{ color: 'var(--sf-text)' }}>{savedSummaries.length}</strong>
          </div>
        )}
      </div>

      {savedSummaries.length > 0 && (
        <div className="mb-5 flex items-center gap-2 overflow-x-auto pb-2">
          {savedSummaries.map((item) => {
            const isSelected = activeSummary?.id === item.id;
            return (
              <div
                key={item.id}
                className="inline-flex items-center rounded-[10px] border transition-colors shrink-0"
                style={{
                  borderColor: isSelected ? 'var(--sf-primary)' : 'var(--sf-line)',
                  backgroundColor: isSelected ? 'var(--sf-soft)' : 'var(--sf-surface)',
                }}
              >
                <button
                  type="button"
                  onClick={() => onSelectSummary(item)}
                  className="px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
                  style={{ color: 'var(--sf-text)' }}
                >
                  {item.subject} · {item.grade}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSummary(item.id)}
                  aria-label={`حذف ملخص ${item.subject}`}
                  className="pl-2.5 pr-1 py-2 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  style={{ color: 'var(--sf-muted)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="sf-card p-6 sm:p-7 space-y-6">
        <div
          id="status"
          role="status"
          aria-live="polite"
          className={`flex items-center gap-2.5 text-sm font-bold pb-4 border-b ${
            status === 'ready'
              ? 'text-emerald-700 dark:text-emerald-400'
              : status === 'error'
                ? 'text-rose-700 dark:text-rose-400'
                : ''
          }`}
          style={{
            borderColor: 'var(--sf-line)',
            color:
              status === 'idle' || status === 'loading' ? 'var(--sf-primary)' : undefined,
          }}
        >
          <StatusIcon
            className={`w-4 h-4 shrink-0 ${status === 'loading' ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{statusMessage}</span>
        </div>

        <div id="summary" className="min-h-[140px]">
          {!activeSummary ? (
            <div className="py-10 text-center space-y-2">
              <BookMarked
                className="w-8 h-8 mx-auto opacity-35"
                style={{ color: 'var(--sf-muted)' }}
                aria-hidden="true"
              />
              <p className="text-sm sm:text-base" style={{ color: 'var(--sf-muted)' }}>
                ارفع ملفاتك واضغط على إنشاء الملخص.
              </p>
            </div>
          ) : (
            <article className="space-y-8">
              <header className="space-y-2">
                <div
                  className="flex flex-wrap items-center gap-2 text-xs"
                  style={{ color: 'var(--sf-muted)' }}
                >
                  <span>{activeSummary.grade}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeSummary.term}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeSummary.subject}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{activeSummary.fileNames.length} مصادر</span>
                </div>
                <h3
                  className="font-display text-xl sm:text-2xl font-bold"
                  style={{ color: 'var(--sf-text)' }}
                >
                  {activeSummary.title}
                </h3>
                {activeSummary.overview && (
                  <p
                    className="text-sm sm:text-base leading-[1.9] max-w-[72ch]"
                    style={{ color: 'var(--sf-muted)' }}
                  >
                    {activeSummary.overview}
                  </p>
                )}
              </header>

              {activeSummary.sections.length > 0 && (
                <div
                  className="space-y-6 border-t pt-6"
                  style={{ borderColor: 'var(--sf-line)' }}
                >
                  {activeSummary.sections.map((section, idx) => (
                    <div key={`${section.heading}-${idx}`} className="space-y-3">
                      <h4
                        className="font-display text-lg font-bold"
                        style={{ color: 'var(--sf-text)' }}
                      >
                        <span
                          className="font-mono-tabular ml-2"
                          style={{ color: 'var(--sf-primary)' }}
                        >
                          0{idx + 1}.
                        </span>
                        {section.heading}
                      </h4>
                      <ul
                        className="space-y-2 pr-4 list-disc marker:text-[#3563e9] dark:marker:text-[#7da0ff] text-sm sm:text-base leading-[1.9] max-w-[72ch]"
                        style={{ color: 'var(--sf-text)' }}
                      >
                        {section.points.map((pt, pIdx) => (
                          <li key={pIdx}>{pt}</li>
                        ))}
                      </ul>
                      {section.highlight && (
                        <div
                          className="rounded-[12px] border px-4 py-3 text-sm max-w-[72ch]"
                          style={{
                            backgroundColor: 'var(--sf-soft)',
                            borderColor: 'var(--sf-upload-border)',
                            color: 'var(--sf-text)',
                          }}
                        >
                          <strong className="font-bold ml-1.5">تنبيه مهم:</strong>
                          <span>{section.highlight}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {activeSummary.keyTerms.length > 0 && (
                <div
                  className="border-t pt-6 space-y-4"
                  style={{ borderColor: 'var(--sf-line)' }}
                >
                  <h4 className="font-display text-lg font-bold" style={{ color: 'var(--sf-text)' }}>
                    أهم المصطلحات والتعريفات
                  </h4>
                  <dl className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {activeSummary.keyTerms.map((item, idx) => (
                      <div
                        key={`${item.term}-${idx}`}
                        className="rounded-[12px] border p-4 space-y-1"
                        style={{
                          backgroundColor: 'var(--sf-bg)',
                          borderColor: 'var(--sf-line)',
                        }}
                      >
                        <dt
                          className="font-display font-bold text-sm"
                          style={{ color: 'var(--sf-text)' }}
                        >
                          {item.term}
                        </dt>
                        <dd
                          className="text-sm leading-relaxed"
                          style={{ color: 'var(--sf-muted)' }}
                        >
                          {item.definition}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {activeSummary.studyTips.length > 0 && (
                <div
                  className="border-t pt-6 space-y-3"
                  style={{ borderColor: 'var(--sf-line)' }}
                >
                  <h4 className="font-display text-lg font-bold" style={{ color: 'var(--sf-text)' }}>
                    نصائح للمذاكرة والمراجعة
                  </h4>
                  <ul
                    className="space-y-2 text-sm sm:text-base pr-4 list-disc marker:text-emerald-600 dark:marker:text-emerald-400"
                    style={{ color: 'var(--sf-text)' }}
                  >
                    {activeSummary.studyTips.map((tip, idx) => (
                      <li key={idx}>{tip}</li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          )}
        </div>

        <div
          className="flex flex-wrap items-center gap-3 pt-4 border-t"
          style={{ borderColor: 'var(--sf-line)' }}
        >
          <button
            id="copyBtn"
            type="button"
            disabled={!activeSummary}
            onClick={handleCopy}
            className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-[10px] border hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] disabled:opacity-45 disabled:cursor-not-allowed text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            style={{
              borderColor: 'var(--sf-line)',
              color: 'var(--sf-text)',
            }}
          >
            {copied ? (
              <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            ) : (
              <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{copied ? 'تم النسخ' : 'نسخ الملخص'}</span>
          </button>

          {activeSummary && (
            <>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-[10px] border hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                style={{
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              >
                <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>تحميل الملف</span>
              </button>

              <button
                type="button"
                onClick={onStartQuizFromSummary}
                className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-[10px] bg-[#3563e9] hover:bg-[#2851cc] dark:bg-[#4772eb] dark:hover:bg-[#3563e9] text-white text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <GraduationCap className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>اختبر فهمك من هذا الملخص</span>
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
