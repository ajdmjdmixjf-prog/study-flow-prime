import { useState, type ChangeEvent, type DragEvent } from 'react';
import { AlertCircle, FileText, Loader2, Plus, Trash2, Upload } from 'lucide-react';
import type { SummaryStyle } from '../types';

export const GRADES = [
  'الأول الإعدادي',
  'الثاني الإعدادي',
  'الثالث الإعدادي',
  'الأول الثانوي',
  'الثاني الثانوي',
  'الثالث الثانوي',
] as const;

export const TERMS = ['الترم الأول', 'الترم الثاني'] as const;

const QUICK_SUBJECTS = ['الرياضيات', 'الفيزياء', 'الكيمياء', 'الأحياء', 'التاريخ', 'اللغة العربية'];

const MAX_FILES = 12;
const MAX_FILE_SIZE_BYTES = 12 * 1024 * 1024 * 1024;
const ALLOWED_EXTS = ['.pdf', '.docx', '.txt'];

export interface UploadProgressState {
  fileName: string;
  currentFile: number;
  totalFiles: number;
  percent: number;
}

interface LibrarySectionProps {
  grade: string;
  term: string;
  subject: string;
  style: SummaryStyle;
  files: File[];
  isGenerating: boolean;
  uploadProgress?: UploadProgressState | null;
  validationError?: string | null;
  onGradeChange: (val: string) => void;
  onTermChange: (val: string) => void;
  onSubjectChange: (val: string) => void;
  onStyleChange: (val: SummaryStyle) => void;
  onFilesChange: (files: File[]) => void;
  onSummarize: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(3)} GB`;
}

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

export function LibrarySection({
  grade,
  term,
  subject,
  style,
  files,
  isGenerating,
  uploadProgress,
  validationError,
  onGradeChange,
  onTermChange,
  onSubjectChange,
  onStyleChange,
  onFilesChange,
  onSummarize,
}: LibrarySectionProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [fileWarning, setFileWarning] = useState<string | null>(null);

  function addIncomingFiles(incoming: FileList | null) {
    if (!incoming || incoming.length === 0) return;
    setFileWarning(null);

    const nextFiles = [...files];
    const warnings: string[] = [];

    for (const file of Array.from(incoming)) {
      const ext = getExtension(file.name);
      if (!ALLOWED_EXTS.includes(ext)) {
        warnings.push(`تم تجاهل "${file.name}" لأن صيغته غير مدعومة.`);
        continue;
      }
      if (file.size === 0) {
        warnings.push(`تم تجاهل "${file.name}" لأنه ملف فارغ.`);
        continue;
      }
      if (file.size > MAX_FILE_SIZE_BYTES) {
        warnings.push(`تم تجاهل "${file.name}" لأن حجمه يتجاوز الحد المسموح: 12 جيجابايت.`);
        continue;
      }
      const duplicate = nextFiles.some(
        (existing) => existing.name === file.name && existing.size === file.size
      );
      if (duplicate) continue;

      if (nextFiles.length >= MAX_FILES) {
        warnings.push('تم الوصول إلى الحد الأقصى (12 ملفاً).');
        break;
      }
      nextFiles.push(file);
    }

    if (warnings.length > 0) {
      setFileWarning(warnings[0]);
    }
    onFilesChange(nextFiles);
  }

  function handleFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    addIncomingFiles(e.target.files);
    e.target.value = '';
  }

  function handleDragOver(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setIsDragging(false);
    addIncomingFiles(e.dataTransfer.files);
  }

  function removeFile(index: number) {
    setFileWarning(null);
    onFilesChange(files.filter((_, i) => i !== index));
  }

  function clearAllFiles() {
    setFileWarning(null);
    onFilesChange([]);
  }

  const styleOptions: Array<{ id: SummaryStyle; label: string }> = [
    { id: 'comprehensive', label: 'ملخص شامل' },
    { id: 'bullets', label: 'نقاط مركزة' },
    { id: 'definitions', label: 'تعريفات وقوانين' },
  ];

  return (
    <section id="library" className="max-w-[1120px] mx-auto px-5 py-9 sm:py-14 scroll-mt-6">
      <div className="mb-6">
        <span
          className="text-xs font-bold tracking-wide block mb-1.5"
          style={{ color: 'var(--sf-primary)' }}
        >
          مكتبة المصادر الشخصية
        </span>
        <h2
          className="font-display text-[28px] font-bold"
          style={{ color: 'var(--sf-text)' }}
        >
          مكتبة المصادر
        </h2>
        <p className="text-sm sm:text-base mt-1" style={{ color: 'var(--sf-muted)' }}>
          ارفع أكثر من كتاب أو مصدر للمادة الواحدة.
        </p>
      </div>

      <div className="sf-card p-6 sm:p-7 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="block space-y-2 text-sm font-bold" style={{ color: 'var(--sf-text)' }}>
            <span>الصف الدراسي</span>
            <select
              id="grade"
              value={grade}
              onChange={(e) => onGradeChange(e.target.value)}
              className="w-full min-h-[44px] rounded-[10px] border px-3 py-2.5 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-[#3563e9]"
              style={{
                backgroundColor: 'var(--sf-surface)',
                borderColor: 'var(--sf-line)',
                color: 'var(--sf-text)',
              }}
            >
              {GRADES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-2 text-sm font-bold" style={{ color: 'var(--sf-text)' }}>
            <span>الترم</span>
            <select
              id="term"
              value={term}
              onChange={(e) => onTermChange(e.target.value)}
              className="w-full min-h-[44px] rounded-[10px] border px-3 py-2.5 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-[#3563e9]"
              style={{
                backgroundColor: 'var(--sf-surface)',
                borderColor: 'var(--sf-line)',
                color: 'var(--sf-text)',
              }}
            >
              {TERMS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-2">
            <label
              htmlFor="subject"
              className="block text-sm font-bold"
              style={{ color: 'var(--sf-text)' }}
            >
              المادة
            </label>
            <input
              id="subject"
              type="text"
              value={subject}
              onChange={(e) => onSubjectChange(e.target.value)}
              placeholder="مثال: الرياضيات"
              className="w-full min-h-[44px] rounded-[10px] border px-3 py-2.5 text-sm font-normal placeholder:opacity-65 focus:outline-none focus:ring-2 focus:ring-[#3563e9]"
              style={{
                backgroundColor: 'var(--sf-surface)',
                borderColor: 'var(--sf-line)',
                color: 'var(--sf-text)',
              }}
            />
            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs"
              style={{ color: 'var(--sf-muted)' }}
            >
              <span>اختيار سريع:</span>
              {QUICK_SUBJECTS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => onSubjectChange(item)}
                  className={`hover:text-[#3563e9] dark:hover:text-[#7da0ff] transition-colors cursor-pointer whitespace-nowrap ${
                    subject === item ? 'font-bold underline underline-offset-4' : ''
                  }`}
                  style={subject === item ? { color: 'var(--sf-primary)' } : undefined}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          className="border-t pt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          style={{ borderColor: 'var(--sf-line)' }}
        >
          <div>
            <span className="text-sm font-bold" style={{ color: 'var(--sf-text)' }}>
              أسلوب التلخيص
            </span>
            <p className="text-xs mt-0.5" style={{ color: 'var(--sf-muted)' }}>
              اختر الطريقة الأنسب لهدفك من المذاكرة الآن.
            </p>
          </div>
          <div
            role="group"
            aria-label="أسلوب التلخيص"
            className="inline-flex items-center gap-1 p-1 rounded-[10px] self-start sm:self-auto"
            style={{ backgroundColor: 'var(--sf-soft)' }}
          >
            {styleOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onStyleChange(opt.id)}
                className={`px-3.5 py-2 min-h-[38px] rounded-[8px] text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  style === opt.id ? 'shadow-xs' : ''
                }`}
                style={{
                  backgroundColor: style === opt.id ? 'var(--sf-surface)' : 'transparent',
                  color: style === opt.id ? 'var(--sf-primary)' : 'var(--sf-muted)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor="books"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`min-h-[175px] flex flex-col items-center justify-center text-center rounded-[15px] border-2 border-dashed px-6 py-8 cursor-pointer gap-2 transition-colors ${
              isDragging ? 'ring-2 ring-[#3563e9]' : ''
            }`}
            style={{
              backgroundColor: 'var(--sf-soft)',
              borderColor: 'var(--sf-upload-border)',
            }}
          >
            <span className="inline-flex items-center justify-center" style={{ color: 'var(--sf-primary)' }}>
              {isDragging ? (
                <Upload className="w-8 h-8" aria-hidden="true" />
              ) : (
                <Plus className="w-8 h-8" aria-hidden="true" />
              )}
            </span>
            <strong className="font-display text-base font-bold" style={{ color: 'var(--sf-text)' }}>
              اضغط لاختيار ملفات المصادر
            </strong>
            <span className="text-sm font-medium" style={{ color: 'var(--sf-muted)' }}>
              PDF و DOCX و TXT
            </span>
            <small className="text-xs font-normal" style={{ color: 'var(--sf-muted)' }}>
              يمكنك اختيار أكثر من ملف أو سحبه إلى هنا
            </small>
          </label>
          <input
            id="books"
            type="file"
            accept=".pdf,.docx,.txt"
            multiple
            hidden
            onChange={handleFileInputChange}
          />
        </div>

        {fileWarning && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-[10px] border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm text-amber-900 dark:text-amber-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            <span>{fileWarning}</span>
          </div>
        )}

        <div id="fileList" className="space-y-3">
          {files.length === 0 ? (
            <p className="text-sm py-1" style={{ color: 'var(--sf-muted)' }}>
              لم يتم اختيار ملفات بعد.
            </p>
          ) : (
            <>
              <div
                className="flex items-center justify-between text-xs sm:text-sm"
                style={{ color: 'var(--sf-muted)' }}
              >
                <span className="tabular-nums font-semibold">
                  الملفات المحددة ({files.length} / {MAX_FILES})
                </span>
                <button
                  type="button"
                  onClick={clearAllFiles}
                  className="text-rose-700 dark:text-rose-400 hover:underline font-semibold cursor-pointer"
                >
                  إزالة الكل
                </button>
              </div>
              <ul
                className="divide-y rounded-[12px] border overflow-hidden"
                style={{ borderColor: 'var(--sf-line)' }}
              >
                {files.map((file, index) => {
                  const ext = getExtension(file.name).replace('.', '').toUpperCase() || 'FILE';
                  return (
                    <li
                      key={`${file.name}-${file.size}-${index}`}
                      className="flex items-center justify-between gap-4 px-4 py-3"
                      style={{
                        backgroundColor: 'var(--sf-bg)',
                        borderColor: 'var(--sf-line)',
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <FileText
                          className="w-4 h-4 shrink-0"
                          style={{ color: 'var(--sf-primary)' }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p
                            className="text-sm font-semibold truncate"
                            style={{ color: 'var(--sf-text)' }}
                          >
                            {file.name}
                          </p>
                          <p
                            className="text-xs tabular-nums"
                            style={{ color: 'var(--sf-muted)' }}
                          >
                            {ext} · {formatBytes(file.size)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFile(index)}
                        aria-label={`حذف ${file.name}`}
                        className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:text-rose-700 dark:hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                        style={{ color: 'var(--sf-muted)' }}
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        <div className="space-y-3 pt-1">
          {uploadProgress && (
            <div
              className="rounded-[10px] border p-3.5 space-y-2"
              style={{
                backgroundColor: 'var(--sf-soft)',
                borderColor: 'var(--sf-upload-border)',
              }}
            >
              <div className="flex items-center justify-between text-xs sm:text-sm font-semibold">
                <span className="truncate" style={{ color: 'var(--sf-text)' }}>
                  جارٍ رفع الملف ({uploadProgress.currentFile}/{uploadProgress.totalFiles}):{' '}
                  {uploadProgress.fileName}
                </span>
                <span className="tabular-nums shrink-0 mr-2" style={{ color: 'var(--sf-primary)' }}>
                  {uploadProgress.percent}%
                </span>
              </div>
              <div
                className="h-2 w-full rounded-[20px] overflow-hidden"
                style={{ backgroundColor: 'var(--sf-surface)' }}
              >
                <div
                  className="h-full rounded-[20px] transition-all duration-200"
                  style={{
                    width: `${uploadProgress.percent}%`,
                    backgroundColor: 'var(--sf-primary)',
                  }}
                />
              </div>
            </div>
          )}

          {validationError && (
            <div
              role="alert"
              className="flex items-center gap-2.5 rounded-[10px] border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-900 dark:text-rose-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-700 dark:text-rose-400" aria-hidden="true" />
              <span>{validationError}</span>
            </div>
          )}
          <button
            id="summarizeBtn"
            type="button"
            disabled={isGenerating}
            onClick={onSummarize}
            className="w-full min-h-[48px] px-6 py-3.5 rounded-[10px] bg-[#3563e9] hover:bg-[#2851cc] disabled:opacity-55 dark:bg-[#4772eb] dark:hover:bg-[#3563e9] text-white font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3563e9]"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>
                  {uploadProgress ? 'جارٍ رفع الملفات...' : 'جارٍ إنشاء الملخص...'}
                </span>
              </>
            ) : (
              <span>إنشاء ملخص موحد بالذكاء الاصطناعي</span>
            )}
          </button>
          <p className="text-xs text-center" style={{ color: 'var(--sf-muted)' }}>
            الحد الأقصى 12 ملفًا، مع دعم رفع الملفات الكبيرة عبر التجزئة التلقائية.
          </p>
        </div>
      </div>
    </section>
  );
}
