import { useEffect, useState } from 'react';
import { Navbar } from './components/Navbar';
import { HeroSection } from './components/HeroSection';
import {
  GRADES,
  LibrarySection,
  TERMS,
  type UploadProgressState,
} from './components/LibrarySection';
import { SummarySection } from './components/SummarySection';
import { TutorSection } from './components/TutorSection';
import { ExamPrepSection, type ExamTab } from './components/ExamPrepSection';
import type { GeneratedSummary, QuizAttempt, SummaryStyle } from './types';

const CHUNK_SIZE = 8 * 1024 * 1024;

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const THEME_STORAGE_KEY = 'studyflow-theme';
const SUMMARIES_STORAGE_KEY = 'studyflow-summaries';
const ATTEMPTS_STORAGE_KEY = 'studyflow-quiz-attempts';

function loadInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

function loadSavedSummaries(): GeneratedSummary[] {
  try {
    const raw = localStorage.getItem(SUMMARIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadQuizAttempts(): QuizAttempt[] {
  try {
    const raw = localStorage.getItem(ATTEMPTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(loadInitialTheme);
  const [grade, setGrade] = useState<string>(GRADES[2]);
  const [term, setTerm] = useState<string>(TERMS[0]);
  const [subject, setSubject] = useState<string>('');
  const [style, setStyle] = useState<SummaryStyle>('comprehensive');
  const [files, setFiles] = useState<File[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);

  const [savedSummaries, setSavedSummaries] = useState<GeneratedSummary[]>(loadSavedSummaries);
  const [activeSummary, setActiveSummary] = useState<GeneratedSummary | null>(() => {
    const initial = loadSavedSummaries();
    return initial[0] || null;
  });

  const [summaryStatus, setSummaryStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(() =>
    loadSavedSummaries().length > 0 ? 'ready' : 'idle'
  );
  const [statusMessage, setStatusMessage] = useState<string>(() =>
    loadSavedSummaries().length > 0
      ? 'تم استعادة آخر ملخص محفوظ.'
      : 'في انتظار رفع المصادر.'
  );

  const [examTab, setExamTab] = useState<ExamTab>('quiz');
  const [quizAttempts, setQuizAttempts] = useState<QuizAttempt[]>(loadQuizAttempts);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(SUMMARIES_STORAGE_KEY, JSON.stringify(savedSummaries));
    } catch {
      // ignore
    }
  }, [savedSummaries]);

  useEffect(() => {
    try {
      localStorage.setItem(ATTEMPTS_STORAGE_KEY, JSON.stringify(quizAttempts));
    } catch {
      // ignore
    }
  }, [quizAttempts]);

  async function handleSummarize() {
    const trimmedSubject = subject.trim();
    if (!trimmedSubject) {
      const msg = 'اكتب اسم المادة أولاً.';
      setLibraryError(msg);
      setSummaryStatus('error');
      setStatusMessage(msg);
      document.getElementById('subject')?.focus();
      return;
    }

    if (files.length === 0) {
      const msg = 'اختر ملفاً واحداً على الأقل.';
      setLibraryError(msg);
      setSummaryStatus('error');
      setStatusMessage(msg);
      return;
    }

    if (files.length > 12) {
      const msg = 'الحد الأقصى 12 ملفاً.';
      setLibraryError(msg);
      setSummaryStatus('error');
      setStatusMessage(msg);
      return;
    }

    setLibraryError(null);
    setSummaryStatus('loading');
    setStatusMessage('جارٍ رفع المصادر...');

    try {
      const uploadedFiles: Array<{ uploadId: string; filename: string; originalName: string }> = [];

      for (let fIdx = 0; fIdx < files.length; fIdx++) {
        const file = files[fIdx];
        if (file.size <= 0) {
          throw new Error(`الملف "${file.name}" فارغ ولا يمكن رفعه.`);
        }

        const uploadId = generateUuid();
        const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
        let uploadedBytes = 0;

        for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
          const start = chunkIndex * CHUNK_SIZE;
          const end = Math.min(file.size, start + CHUNK_SIZE);
          const chunkBlob = file.slice(start, end);

          const chunkRes = await fetch(`/api/upload-chunk/${uploadId}/${chunkIndex}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/octet-stream',
              'x-total-chunks': String(totalChunks),
            },
            body: chunkBlob,
          });
          const chunkData = await chunkRes.json();
          if (!chunkRes.ok) {
            throw new Error(chunkData.error || 'فشل رفع جزء من الملف.');
          }

          uploadedBytes += chunkBlob.size;
          const percent = Math.round((uploadedBytes / file.size) * 100);
          setStatusMessage(`جارٍ رفع ${file.name}: ${percent}%`);
          setUploadProgress({
            fileName: file.name,
            currentFile: fIdx + 1,
            totalFiles: files.length,
            percent,
          });
        }

        const finalizeRes = await fetch('/api/finalize-upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uploadId,
            filename: file.name,
            totalChunks,
            totalSize: file.size,
          }),
        });
        const finalizeData = await finalizeRes.json();
        if (!finalizeRes.ok) {
          throw new Error(finalizeData.error || 'تعذر تجميع الملف.');
        }

        setStatusMessage(`تم رفع ${file.name} بنجاح.`);

        uploadedFiles.push({
          uploadId: finalizeData.uploadId,
          filename: finalizeData.filename,
          originalName: file.name,
        });
      }

      setUploadProgress(null);
      setStatusMessage('جارٍ إنشاء الملخص...');

      const response = await fetch('/api/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grade,
          term,
          subject: trimmedSubject,
          style,
          uploadedFiles,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'حدث خطأ.');
      }

      const newSummary: GeneratedSummary = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toISOString(),
        grade,
        term,
        subject: trimmedSubject,
        style,
        fileNames: Array.isArray(data.fileNames) ? data.fileNames : files.map((f) => f.name),
        title: data.title,
        overview: data.overview,
        sections: Array.isArray(data.sections) ? data.sections : [],
        keyTerms: Array.isArray(data.keyTerms) ? data.keyTerms : [],
        studyTips: Array.isArray(data.studyTips) ? data.studyTips : [],
        plainText: data.plainText || data.summary || '',
      };

      setActiveSummary(newSummary);
      setSavedSummaries((prev) => [newSummary, ...prev].slice(0, 15));
      setSummaryStatus('ready');
      setStatusMessage('تم إنشاء الملخص بنجاح.');

      document.getElementById('summaries')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      setUploadProgress(null);
      const msg = err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء تلخيص المصادر.';
      setLibraryError(msg);
      setSummaryStatus('error');
      setStatusMessage(msg);
    }
  }

  function handleDeleteSummary(id: string) {
    setSavedSummaries((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (activeSummary?.id === id) {
        const fallback = next[0] || null;
        setActiveSummary(fallback);
        if (!fallback) {
          setSummaryStatus('idle');
          setStatusMessage('في انتظار رفع المصادر.');
        }
      }
      return next;
    });
  }

  function handleSelectSummary(summary: GeneratedSummary) {
    setActiveSummary(summary);
    setSummaryStatus('ready');
    setStatusMessage(`عرض ملخص: ${summary.title}`);
  }

  function handleStartQuizFromSummary() {
    setExamTab('quiz');
    document.getElementById('exams')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div
      className="min-h-screen flex flex-col transition-colors"
      style={{ backgroundColor: 'var(--sf-bg)', color: 'var(--sf-text)' }}
    >
      <Navbar
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
      />

      <main className="flex-1">
        <HeroSection
          hasFiles={files.length > 0 || savedSummaries.length > 0}
          hasSummary={!!activeSummary}
          hasQuizAttempt={quizAttempts.length > 0}
        />

        <LibrarySection
          grade={grade}
          term={term}
          subject={subject}
          style={style}
          files={files}
          isGenerating={summaryStatus === 'loading'}
          uploadProgress={uploadProgress}
          validationError={libraryError}
          onGradeChange={setGrade}
          onTermChange={setTerm}
          onSubjectChange={(val) => {
            setSubject(val);
            if (val.trim()) setLibraryError(null);
          }}
          onStyleChange={setStyle}
          onFilesChange={(nextFiles) => {
            setFiles(nextFiles);
            if (nextFiles.length > 0) setLibraryError(null);
          }}
          onSummarize={handleSummarize}
        />

        <SummarySection
          status={summaryStatus}
          statusMessage={statusMessage}
          activeSummary={activeSummary}
          savedSummaries={savedSummaries}
          onSelectSummary={handleSelectSummary}
          onDeleteSummary={handleDeleteSummary}
          onStartQuizFromSummary={handleStartQuizFromSummary}
          onCopySuccess={() => {
            setSummaryStatus('ready');
            setStatusMessage('تم نسخ الملخص.');
          }}
        />

        <TutorSection
          grade={grade}
          term={term}
          subject={subject}
          activeSummary={activeSummary}
        />

        <ExamPrepSection
          activeTab={examTab}
          onTabChange={setExamTab}
          grade={grade}
          term={term}
          subject={subject}
          activeSummary={activeSummary}
          quizAttempts={quizAttempts}
          onRecordAttempt={(attempt) => setQuizAttempts((prev) => [attempt, ...prev].slice(0, 30))}
          onClearAttempts={() => setQuizAttempts([])}
        />
      </main>

      <footer
        className="py-8 mt-6 text-center text-sm"
        style={{ color: 'var(--sf-muted)' }}
      >
        StudyFlow © 2026
      </footer>
    </div>
  );
}
