import { useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpenCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  ExamQuestionItem,
  GeneratedSummary,
  GradedQuestionResult,
  LevelEvaluation,
  QuizAttempt,
  QuizDifficulty,
  RevisionPack,
} from '../types';

export type ExamTab = 'quiz' | 'revision' | 'assessment';

interface ExamPrepSectionProps {
  activeTab: ExamTab;
  onTabChange: (tab: ExamTab) => void;
  grade: string;
  term: string;
  subject: string;
  activeSummary: GeneratedSummary | null;
  quizAttempts: QuizAttempt[];
  onRecordAttempt: (attempt: QuizAttempt) => void;
  onClearAttempts: () => void;
}

const ARABIC_LETTERS = ['أ', 'ب', 'ج', 'د'];

const DIFFICULTY_OPTIONS: Array<{
  id: QuizDifficulty;
  label: string;
  description: string;
}> = [
  { id: 'easy', label: 'سهل', description: 'اختبار الفهم الأساسي والتذكر المباشر.' },
  { id: 'medium', label: 'متوسط', description: 'اختبار الفهم والتطبيق في مواقف مألوفة.' },
  { id: 'advanced', label: 'متقدم', description: 'تحليل متعدد الخطوات واستنتاج وربط بين الدروس.' },
  { id: 'expert', label: 'خبير', description: 'مسائل عميقة وسيناريوهات جديدة واكتشاف الأخطاء.' },
];

const DIFFICULTY_LABELS: Record<QuizDifficulty, string> = {
  easy: 'سهل',
  medium: 'متوسط',
  advanced: 'متقدم',
  expert: 'خبير',
};

export function ExamPrepSection({
  activeTab,
  onTabChange,
  grade,
  term,
  subject,
  activeSummary,
  quizAttempts,
  onRecordAttempt,
  onClearAttempts,
}: ExamPrepSectionProps) {
  const [difficulty, setDifficulty] = useState<QuizDifficulty>('medium');
  const [questionCount, setQuestionCount] = useState<5 | 8>(5);
  const [manualStudyText, setManualStudyText] = useState('');
  const [quizLoading, setQuizLoading] = useState(false);
  const [submittingQuiz, setSubmittingQuiz] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [examId, setExamId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<ExamQuestionItem[]>([]);
  const [gradedResults, setGradedResults] = useState<GradedQuestionResult[] | null>(null);
  const [gradedScore, setGradedScore] = useState<{ score: number; total: number; percentage: number } | null>(null);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});
  const [latestEvaluation, setLatestEvaluation] = useState<LevelEvaluation | null>(null);

  const [revisionLoading, setRevisionLoading] = useState(false);
  const [revisionError, setRevisionError] = useState<string | null>(null);
  const [revisionPack, setRevisionPack] = useState<RevisionPack | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const [showBack, setShowBack] = useState(false);
  const [revealedQuestions, setRevealedQuestions] = useState<Record<number, boolean>>({});
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});

  const effectiveSubject = (activeSummary?.subject || subject || '').trim();
  const effectiveGrade = activeSummary?.grade || grade;
  const effectiveTerm = activeSummary?.term || term;
  const effectiveSummaryText = (activeSummary?.plainText || manualStudyText).trim();
  const displaySubject = effectiveSubject || 'المادة الدراسية';

  async function handleGenerateQuiz() {
    if (!effectiveSubject) {
      setQuizError('اكتب اسم المادة في مكتبة المصادر أولاً.');
      return;
    }
    if (!effectiveSummaryText) {
      setQuizError('أنشئ ملخصاً من مكتبة المصادر أو الصق نص الدرس أدناه لإنشاء الاختبار.');
      return;
    }

    setQuizLoading(true);
    setQuizError(null);
    setExamId(null);
    setGradedResults(null);
    setGradedScore(null);
    setSelectedAnswers({});
    setLatestEvaluation(null);

    try {
      const res = await fetch('/api/generate-exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: effectiveSubject,
          summary: effectiveSummaryText,
          difficulty,
          grade: effectiveGrade,
          term: effectiveTerm,
          count: questionCount,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'تعذر إنشاء الاختبار.');
      }
      if (!data.examId || !Array.isArray(data.questions) || data.questions.length === 0) {
        throw new Error('لم يتم إرجاع أسئلة صالحة. حاول مجدداً.');
      }
      setExamId(data.examId);
      setQuestions(data.questions);
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : 'حدث خطأ أثناء إنشاء الاختبار.');
    } finally {
      setQuizLoading(false);
    }
  }

  async function handleSubmitQuiz() {
    if (!examId || questions.length === 0) return;
    setSubmittingQuiz(true);
    setQuizError(null);

    try {
      const res = await fetch('/api/grade-exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examId,
          answers: selectedAnswers,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'تعذر تصحيح الاختبار.');
      }

      setGradedResults(Array.isArray(data.results) ? data.results : []);
      setGradedScore({
        score: Number(data.score) || 0,
        total: Number(data.total) || questions.length,
        percentage: Number(data.percentage) || 0,
      });
      if (data.evaluation) {
        setLatestEvaluation(data.evaluation as LevelEvaluation);
      }

      onRecordAttempt({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toISOString(),
        grade: effectiveGrade,
        term: effectiveTerm,
        subject: displaySubject,
        score: Number(data.score) || 0,
        total: Number(data.total) || questions.length,
        percentage: Number(data.percentage) || 0,
        difficulty,
        levelLabel: data.evaluation?.levelLabel,
        strengths: data.evaluation?.strengths,
        focusAreas: data.evaluation?.focusAreas,
        nextStepAdvice: data.evaluation?.nextStepAdvice,
      });
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : 'حدث خطأ أثناء تصحيح الاختبار.');
    } finally {
      setSubmittingQuiz(false);
    }
  }

  async function handleGenerateRevision() {
    setRevisionLoading(true);
    setRevisionError(null);
    setCardIndex(0);
    setShowBack(false);
    setRevealedQuestions({});
    setCheckedItems({});

    try {
      const res = await fetch('/api/exam/revision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grade: effectiveGrade,
          term: effectiveTerm,
          subject: effectiveSubject,
          summaryText: activeSummary?.plainText || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'تعذر إنشاء حزمة المراجعة النهائية.');
      }
      setRevisionPack(data as RevisionPack);
    } catch (err) {
      setRevisionError(err instanceof Error ? err.message : 'حدث خطأ أثناء إنشاء المراجعة.');
    } finally {
      setRevisionLoading(false);
    }
  }

  const featureCards: Array<{
    id: ExamTab;
    title: string;
    desc: string;
    icon: typeof ClipboardCheck;
  }> = [
    {
      id: 'quiz',
      title: 'اختبارات قصيرة',
      desc: 'اختبر فهمك بعد كل درس.',
      icon: ClipboardCheck,
    },
    {
      id: 'revision',
      title: 'مراجعة نهائية',
      desc: 'راجع أهم المعلومات قبل الامتحان.',
      icon: BookOpenCheck,
    },
    {
      id: 'assessment',
      title: 'تقييم المستوى',
      desc: 'تابع درجاتك وتقدمك الدراسي.',
      icon: BarChart3,
    },
  ];

  const answeredCount = Object.keys(selectedAnswers).length;
  const quizSubmitted = gradedResults !== null;
  const activeDifficultyInfo = DIFFICULTY_OPTIONS.find((d) => d.id === difficulty) || DIFFICULTY_OPTIONS[1];

  const avgScore =
    quizAttempts.length > 0
      ? Math.round(quizAttempts.reduce((sum, a) => sum + a.percentage, 0) / quizAttempts.length)
      : 0;
  const bestScore =
    quizAttempts.length > 0 ? Math.max(...quizAttempts.map((a) => a.percentage)) : 0;

  const latestSavedEval =
    latestEvaluation ||
    (quizAttempts[0]?.levelLabel
      ? {
          levelLabel: quizAttempts[0].levelLabel,
          strengths: quizAttempts[0].strengths || [],
          focusAreas: quizAttempts[0].focusAreas || [],
          nextStepAdvice: quizAttempts[0].nextStepAdvice || '',
        }
      : null);

  return (
    <section id="exams" className="max-w-[1120px] mx-auto px-5 py-9 sm:py-14 scroll-mt-6">
      <div className="mb-6">
        <h2 className="font-display text-[28px] font-bold" style={{ color: 'var(--sf-text)' }}>
          الاستعداد للامتحانات
        </h2>
        <p className="text-sm sm:text-base mt-1" style={{ color: 'var(--sf-muted)' }}>
          مساحة مخصصة للتدريب ومراجعة المعلومات في {displaySubject}.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        {featureCards.map((card) => {
          const Icon = card.icon;
          const isActive = activeTab === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => onTabChange(card.id)}
              aria-pressed={isActive}
              className="sf-card text-right p-6 transition-colors cursor-pointer flex flex-col gap-3"
              style={{
                borderColor: isActive ? 'var(--sf-primary)' : 'var(--sf-line)',
                backgroundColor: isActive ? 'var(--sf-soft)' : 'var(--sf-surface)',
              }}
            >
              <div className="flex items-center justify-between">
                <Icon
                  className="w-5 h-5"
                  style={{ color: isActive ? 'var(--sf-primary)' : 'var(--sf-muted)' }}
                  aria-hidden="true"
                />
                {isActive && (
                  <span
                    className="text-xs font-bold"
                    style={{ color: 'var(--sf-primary)' }}
                  >
                    نشط الآن
                  </span>
                )}
              </div>
              <div>
                <h3 className="font-display text-lg font-bold" style={{ color: 'var(--sf-text)' }}>
                  {card.title}
                </h3>
                <p className="text-sm mt-1" style={{ color: 'var(--sf-muted)' }}>
                  {card.desc}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {activeTab === 'quiz' ? (
        <div className="exam-settings max-w-[750px] mx-auto my-[25px] rounded-[16px] p-[25px] bg-white dark:bg-[#111827] border border-[#e3eaf3] dark:border-[#1e293b] text-[#17243a] dark:text-white shadow-[0_12px_35px_rgba(20,40,80,0.06)] dark:shadow-[0_12px_35px_rgba(4,9,20,0.35)]">
          <div className="space-y-2 mb-5">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#0284c7] dark:text-[#38bdf8] mb-5">
              اختبار قصير: {displaySubject}
            </h2>
            <p className="text-xs sm:text-sm text-[#5b6980] dark:text-slate-300">
              {activeSummary
                ? `يعتمد على ملخص "${activeSummary.title}" · ${activeDifficultyInfo.description}`
                : activeDifficultyInfo.description}
            </p>
          </div>

          <div className="space-y-4">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="difficulty"
                  className="text-sm font-bold text-[#17243a] dark:text-slate-100"
                >
                  مستوى الصعوبة
                </label>

                <div className="inline-flex items-center gap-1 p-1 rounded-[10px] bg-[#edf2ff] dark:bg-[#1e293b]">
                  {([5, 8] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setQuestionCount(cnt)}
                      className={`px-3 py-1.5 rounded-[8px] text-xs font-semibold tabular-nums cursor-pointer transition-colors whitespace-nowrap ${
                        questionCount === cnt
                          ? 'bg-white dark:bg-[#0284c7] text-[#0284c7] dark:text-white shadow-xs'
                          : 'text-[#5b6980] dark:text-slate-300 hover:text-[#17243a] dark:hover:text-white'
                      }`}
                    >
                      {cnt} أسئلة
                    </button>
                  ))}
                </div>
              </div>

              <select
                id="difficulty"
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as QuizDifficulty)}
                className="block w-full p-[13px] mt-[12px] mb-[20px] rounded-[10px] border border-[#cbd5e1] dark:border-[#334155] bg-[#f8fafc] dark:bg-[#1e293b] text-[#17243a] dark:text-white text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#38bdf8] cursor-pointer"
              >
                {DIFFICULTY_OPTIONS.map((lvl) => (
                  <option key={lvl.id} value={lvl.id}>
                    {lvl.label}
                  </option>
                ))}
              </select>
            </div>

            {!activeSummary && (
              <div className="space-y-2">
                <label
                  htmlFor="manualStudyText"
                  className="block text-sm font-bold text-[#17243a] dark:text-slate-100"
                >
                  محتوى الدرس أو الملخص للمذاكرة
                </label>
                <textarea
                  id="manualStudyText"
                  rows={4}
                  value={manualStudyText}
                  onChange={(e) => setManualStudyText(e.target.value)}
                  placeholder="الصق هنا نص الدرس أو الملخص الذي تريد إنشاء اختبار عليه (أو أنشئ ملخصاً تلقائياً من مكتبة المصادر أعلاه)..."
                  className="w-full rounded-[10px] border border-[#cbd5e1] dark:border-[#334155] bg-[#f8fafc] dark:bg-[#1e293b] text-[#17243a] dark:text-white placeholder:text-[#718096] dark:placeholder:text-slate-400 p-3.5 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#38bdf8]"
                />
              </div>
            )}

            <button
              id="generateExamBtn"
              type="button"
              disabled={quizLoading}
              onClick={handleGenerateQuiz}
              className="w-full p-[14px] min-h-[48px] rounded-[10px] bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm sm:text-base font-bold transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2 whitespace-nowrap"
            >
              {quizLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>جارٍ إعداد الاختبار...</span>
                </>
              ) : (
                <span>{questions.length > 0 ? 'إنشاء اختبار جديد' : 'إنشاء الاختبار'}</span>
              )}
            </button>

            {quizError && (
              <div
                role="alert"
                className="flex items-center gap-2.5 rounded-[10px] border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-900 dark:text-rose-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{quizError}</span>
              </div>
            )}
          </div>

          <div id="examContainer" className="mt-6 space-y-5">
            {questions.length === 0 && !quizLoading ? (
              <div className="pt-4 text-center">
                <p className="text-sm text-[#5b6980] dark:text-slate-400">
                  اختر مستوى الصعوبة ثم اضغط على «إنشاء الاختبار» لبدء التدريب وتصحيح الإجابات على الخادم.
                </p>
              </div>
            ) : null}

            {questions.length > 0 && (
              <div className="space-y-5">
                <div id="examResult">
                  {quizSubmitted && gradedScore && (
                    <div className="rounded-[12px] border border-[#9db2ed] dark:border-[#334155] bg-[#edf2ff] dark:bg-[#1e293b] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-xs font-bold text-[#0284c7] dark:text-[#38bdf8]">
                          نتيجة الاختبار · مستوى {DIFFICULTY_LABELS[difficulty]}
                        </p>
                        <p className="font-display text-2xl font-bold tabular-nums mt-0.5 text-[#17243a] dark:text-white">
                          {gradedScore.score} من {gradedScore.total} ({gradedScore.percentage}%)
                        </p>
                        {latestEvaluation && (
                          <p className="text-sm mt-1.5 text-[#17243a] dark:text-slate-200">
                            التقدير: <strong>{latestEvaluation.levelLabel}</strong> —{' '}
                            {latestEvaluation.nextStepAdvice}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onTabChange('assessment')}
                        className="px-4 py-2 min-h-[40px] rounded-[10px] border border-[#cbd5e1] dark:border-[#334155] bg-white dark:bg-[#111827] text-[#0284c7] dark:text-[#38bdf8] text-sm font-bold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        عرض تقييم المستوى الكامل
                      </button>
                    </div>
                  )}
                </div>

                <ol className="space-y-[15px]">
                  {questions.map((q, qIdx) => {
                    const userChoice = selectedAnswers[qIdx];
                    const graded = gradedResults?.[qIdx];
                    const isCorrect = graded ? graded.isCorrect : false;

                    return (
                      <li
                        key={qIdx}
                        className="exam-question rounded-[12px] p-[18px] mt-[15px] bg-[#f4f7fb] dark:bg-[#1e293b] border border-[#e3eaf3] dark:border-[#334155] space-y-4"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <h4 className="font-display text-base sm:text-lg font-bold leading-snug text-[#17243a] dark:text-white">
                            <span className="font-mono-tabular ml-2 text-[#0284c7] dark:text-[#38bdf8]">
                              {qIdx + 1}.
                            </span>
                            {q.question}
                          </h4>
                          <span className="text-xs shrink-0 text-[#5b6980] dark:text-slate-400">
                            {q.topic}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {q.options.map((opt, oIdx) => {
                            const selected = userChoice === oIdx;
                            const isRightOpt = graded ? graded.correctIndex === oIdx : false;

                            let optClasses =
                              'bg-white dark:bg-[#111827] border-[#e3eaf3] dark:border-[#334155] text-[#17243a] dark:text-slate-100 hover:border-[#0284c7] dark:hover:border-[#38bdf8]';

                            if (graded) {
                              if (isRightOpt) {
                                optClasses =
                                  'border-emerald-600 bg-emerald-50 dark:border-emerald-500 dark:bg-emerald-950/50 text-emerald-950 dark:text-emerald-100 font-bold';
                              } else if (selected && !isRightOpt) {
                                optClasses =
                                  'border-rose-500 bg-rose-50 dark:border-rose-500 dark:bg-rose-950/50 text-rose-950 dark:text-rose-100';
                              }
                            } else if (selected) {
                              optClasses =
                                'bg-[#edf2ff] dark:bg-[#0284c7]/20 border-[#0284c7] dark:border-[#38bdf8] text-[#17243a] dark:text-white font-bold';
                            }

                            return (
                              <button
                                key={oIdx}
                                type="button"
                                disabled={quizSubmitted || submittingQuiz}
                                onClick={() =>
                                  setSelectedAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))
                                }
                                className={`text-right px-4 py-3 min-h-[44px] rounded-[10px] border text-sm transition-colors flex items-center justify-between gap-2 cursor-pointer disabled:cursor-default ${optClasses}`}
                              >
                                <span>
                                  <strong className="ml-2">{ARABIC_LETTERS[oIdx]}.</strong>
                                  {opt}
                                </span>
                                {graded && isRightOpt && (
                                  <CheckCircle2
                                    className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                                {graded && selected && !isRightOpt && (
                                  <XCircle
                                    className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>

                        {graded && (
                          <div className="pt-2 text-xs sm:text-sm flex items-start gap-2 text-[#17243a] dark:text-slate-200">
                            {isCorrect ? (
                              <CheckCircle2
                                className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                                aria-hidden="true"
                              />
                            ) : (
                              <XCircle
                                className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
                                aria-hidden="true"
                              />
                            )}
                            <div>
                              <strong className="ml-1">
                                {isCorrect ? 'إجابة صحيحة:' : 'الإجابة الصحيحة:'}
                              </strong>
                              <span>{graded.explanation}</span>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <span className="text-xs sm:text-sm tabular-nums text-[#5b6980] dark:text-slate-300">
                    تمت الإجابة على {answeredCount} من {questions.length} أسئلة
                  </span>

                  {!quizSubmitted ? (
                    <button
                      type="button"
                      disabled={answeredCount < questions.length || submittingQuiz}
                      onClick={handleSubmitQuiz}
                      className="inline-flex items-center gap-2 px-6 py-2.5 min-h-[44px] rounded-[10px] bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 font-bold text-sm transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      {submittingQuiz ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                          <span>جارٍ التصحيح...</span>
                        </>
                      ) : (
                        <span>اعتماد الإجابات وحساب الدرجة</span>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleGenerateQuiz}
                      className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-[10px] border border-[#cbd5e1] dark:border-[#334155] text-[#17243a] dark:text-white text-sm font-bold cursor-pointer hover:bg-[#edf2ff] dark:hover:bg-[#1e293b]"
                    >
                      <RotateCcw className="w-4 h-4" aria-hidden="true" />
                      <span>إنشاء اختبار آخر</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
      <div className="sf-card p-6 sm:p-7">

        {activeTab === 'revision' && (
          <div className="space-y-6">
            <div
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b"
              style={{ borderColor: 'var(--sf-line)' }}
            >
              <div>
                <h3 className="font-display text-xl font-bold" style={{ color: 'var(--sf-text)' }}>
                  حزمة المراجعة النهائية: {displaySubject}
                </h3>
                <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--sf-muted)' }}>
                  بطاقات استذكار سريعة، أسئلة امتحانية متوقعة، وقائمة تحقق ليلة الامتحان.
                </p>
              </div>
              <button
                type="button"
                disabled={revisionLoading}
                onClick={handleGenerateRevision}
                className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-[10px] bg-[#3563e9] hover:bg-[#2851cc] dark:bg-[#4772eb] dark:hover:bg-[#3563e9] text-white text-sm font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {revisionLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>جاري تجهيز المراجعة...</span>
                  </>
                ) : (
                  <span>{revisionPack ? 'تحديث حزمة المراجعة' : 'إنشاء مراجعة نهائية'}</span>
                )}
              </button>
            </div>

            {revisionError && (
              <div
                role="alert"
                className="flex items-center gap-2.5 rounded-[10px] border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-900 dark:text-rose-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{revisionError}</span>
              </div>
            )}

            {!revisionPack && !revisionLoading ? (
              <div className="py-10 text-center">
                <p className="text-sm sm:text-base" style={{ color: 'var(--sf-muted)' }}>
                  اضغط على «إنشاء مراجعة نهائية» لاستخراج أهم البطاقات والأسئلة المتوقعة.
                </p>
              </div>
            ) : null}

            {revisionPack && (
              <div className="space-y-8">
                {revisionPack.flashcards.length > 0 && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h4
                        className="font-display text-lg font-bold"
                        style={{ color: 'var(--sf-text)' }}
                      >
                        بطاقات الاستذكار السريعة
                      </h4>
                      <span
                        className="font-mono-tabular text-xs"
                        style={{ color: 'var(--sf-muted)' }}
                      >
                        {cardIndex + 1} / {revisionPack.flashcards.length}
                      </span>
                    </div>

                    <div
                      className="rounded-[15px] border p-6 sm:p-8 space-y-5"
                      style={{
                        backgroundColor: 'var(--sf-bg)',
                        borderColor: 'var(--sf-line)',
                      }}
                    >
                      <div className="text-xs font-bold" style={{ color: 'var(--sf-primary)' }}>
                        {revisionPack.flashcards[cardIndex]?.topic}
                      </div>
                      <p
                        className="font-display text-lg sm:text-xl font-bold leading-relaxed"
                        style={{ color: 'var(--sf-text)' }}
                      >
                        {revisionPack.flashcards[cardIndex]?.front}
                      </p>

                      {showBack && (
                        <div
                          className="pt-4 border-t text-sm sm:text-base leading-relaxed"
                          style={{
                            borderColor: 'var(--sf-line)',
                            color: 'var(--sf-text)',
                          }}
                        >
                          {revisionPack.flashcards[cardIndex]?.back}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                        <button
                          type="button"
                          onClick={() => setShowBack((prev) => !prev)}
                          className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-[10px] border text-sm font-bold hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] cursor-pointer"
                          style={{
                            backgroundColor: 'var(--sf-surface)',
                            borderColor: 'var(--sf-line)',
                            color: 'var(--sf-text)',
                          }}
                        >
                          {showBack ? (
                            <>
                              <EyeOff className="w-4 h-4" aria-hidden="true" />
                              <span>إخفاء الإجابة</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-4 h-4" aria-hidden="true" />
                              <span>إظهار الإجابة</span>
                            </>
                          )}
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={cardIndex === 0}
                            onClick={() => {
                              setCardIndex((i) => Math.max(0, i - 1));
                              setShowBack(false);
                            }}
                            aria-label="البطاقة السابقة"
                            className="p-2.5 min-w-[40px] min-h-[40px] rounded-[10px] border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                            style={{
                              backgroundColor: 'var(--sf-surface)',
                              borderColor: 'var(--sf-line)',
                              color: 'var(--sf-text)',
                            }}
                          >
                            <ChevronRight className="w-4 h-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={cardIndex >= revisionPack.flashcards.length - 1}
                            onClick={() => {
                              setCardIndex((i) =>
                                Math.min(revisionPack.flashcards.length - 1, i + 1)
                              );
                              setShowBack(false);
                            }}
                            aria-label="البطاقة التالية"
                            className="p-2.5 min-w-[40px] min-h-[40px] rounded-[10px] border disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                            style={{
                              backgroundColor: 'var(--sf-surface)',
                              borderColor: 'var(--sf-line)',
                              color: 'var(--sf-text)',
                            }}
                          >
                            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {revisionPack.expectedQuestions.length > 0 && (
                  <div
                    className="space-y-3 border-t pt-6"
                    style={{ borderColor: 'var(--sf-line)' }}
                  >
                    <h4
                      className="font-display text-lg font-bold"
                      style={{ color: 'var(--sf-text)' }}
                    >
                      أسئلة متوقعة وإجاباتها النموذجية
                    </h4>
                    <div
                      className="divide-y border rounded-[12px] overflow-hidden"
                      style={{ borderColor: 'var(--sf-line)' }}
                    >
                      {revisionPack.expectedQuestions.map((item, idx) => {
                        const isOpen = !!revealedQuestions[idx];
                        return (
                          <div
                            key={idx}
                            style={{
                              backgroundColor: 'var(--sf-bg)',
                              borderColor: 'var(--sf-line)',
                            }}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedQuestions((prev) => ({
                                  ...prev,
                                  [idx]: !prev[idx],
                                }))
                              }
                              className="w-full text-right px-5 py-4 flex items-center justify-between gap-4 hover:opacity-85 transition-opacity cursor-pointer"
                            >
                              <span
                                className="font-bold text-sm sm:text-base"
                                style={{ color: 'var(--sf-text)' }}
                              >
                                {item.question}
                              </span>
                              <ChevronDown
                                className={`w-4 h-4 shrink-0 transition-transform ${
                                  isOpen ? 'rotate-180' : ''
                                }`}
                                style={{ color: 'var(--sf-muted)' }}
                                aria-hidden="true"
                              />
                            </button>
                            {isOpen && (
                              <div
                                className="px-5 pb-4 text-sm leading-relaxed border-t pt-3"
                                style={{
                                  borderColor: 'var(--sf-line)',
                                  color: 'var(--sf-muted)',
                                }}
                              >
                                {item.modelAnswer}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {revisionPack.checklist.length > 0 && (
                  <div
                    className="space-y-3 border-t pt-6"
                    style={{ borderColor: 'var(--sf-line)' }}
                  >
                    <h4
                      className="font-display text-lg font-bold"
                      style={{ color: 'var(--sf-text)' }}
                    >
                      قائمة التحقق قبل الامتحان
                    </h4>
                    <ul className="space-y-2.5">
                      {revisionPack.checklist.map((item, idx) => {
                        const checked = !!checkedItems[idx];
                        return (
                          <li key={idx}>
                            <label
                              className="flex items-start gap-3 text-sm sm:text-base cursor-pointer font-normal"
                              style={{ color: checked ? 'var(--sf-muted)' : 'var(--sf-text)' }}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setCheckedItems((prev) => ({ ...prev, [idx]: !prev[idx] }))
                                }
                                className="mt-1 w-4 h-4 rounded text-[#3563e9] focus:ring-[#3563e9]"
                              />
                              <span className={checked ? 'line-through' : ''}>{item}</span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'assessment' && (
          <div className="space-y-7">
            <div
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b"
              style={{ borderColor: 'var(--sf-line)' }}
            >
              <div>
                <h3 className="font-display text-xl font-bold" style={{ color: 'var(--sf-text)' }}>
                  تقييم المستوى والتقدم الدراسي
                </h3>
                <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--sf-muted)' }}>
                  ملخص درجاتك في الاختبارات القصيرة ونقاط القوة والتحسين.
                </p>
              </div>
              {quizAttempts.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAttempts}
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-rose-700 dark:text-rose-400 hover:underline font-semibold cursor-pointer self-start sm:self-auto"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                  <span>مسح سجل الدرجات</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div
                className="rounded-[12px] border p-5"
                style={{ backgroundColor: 'var(--sf-bg)', borderColor: 'var(--sf-line)' }}
              >
                <span className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                  الاختبارات المكتملة
                </span>
                <p
                  className="font-mono-tabular text-2xl font-bold mt-1"
                  style={{ color: 'var(--sf-text)' }}
                >
                  {quizAttempts.length}
                </p>
              </div>
              <div
                className="rounded-[12px] border p-5"
                style={{ backgroundColor: 'var(--sf-bg)', borderColor: 'var(--sf-line)' }}
              >
                <span className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                  متوسط الدرجات
                </span>
                <p
                  className="font-mono-tabular text-2xl font-bold mt-1"
                  style={{ color: 'var(--sf-primary)' }}
                >
                  {avgScore}%
                </p>
              </div>
              <div
                className="rounded-[12px] border p-5"
                style={{ backgroundColor: 'var(--sf-bg)', borderColor: 'var(--sf-line)' }}
              >
                <span className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                  أعلى نتيجة محققة
                </span>
                <p className="font-mono-tabular text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                  {bestScore}%
                </p>
              </div>
            </div>

            {latestSavedEval && (
              <div
                className="rounded-[12px] border p-5 space-y-4"
                style={{ borderColor: 'var(--sf-line)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4
                    className="font-display font-bold text-base"
                    style={{ color: 'var(--sf-text)' }}
                  >
                    تشخيص المستوى الأخير
                  </h4>
                  <span className="text-sm font-bold" style={{ color: 'var(--sf-primary)' }}>
                    {latestSavedEval.levelLabel}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                  {latestSavedEval.strengths.length > 0 && (
                    <div>
                      <p className="font-bold text-emerald-700 dark:text-emerald-400 mb-1.5">
                        نقاط القوة
                      </p>
                      <ul
                        className="space-y-1 pr-4 list-disc"
                        style={{ color: 'var(--sf-text)' }}
                      >
                        {latestSavedEval.strengths.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {latestSavedEval.focusAreas.length > 0 && (
                    <div>
                      <p className="font-bold text-amber-700 dark:text-amber-400 mb-1.5">
                        محاور تحتاج مراجعة إضافية
                      </p>
                      <ul
                        className="space-y-1 pr-4 list-disc"
                        style={{ color: 'var(--sf-text)' }}
                      >
                        {latestSavedEval.focusAreas.map((f, idx) => (
                          <li key={idx}>{f}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
                {latestSavedEval.nextStepAdvice && (
                  <p
                    className="text-sm border-t pt-3"
                    style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-muted)' }}
                  >
                    {latestSavedEval.nextStepAdvice}
                  </p>
                )}
              </div>
            )}

            {quizAttempts.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-sm sm:text-base" style={{ color: 'var(--sf-muted)' }}>
                  لم تُجرِ أي اختبارات بعد. ابدأ باختبار قصير ليظهر سجل تقدمك هنا.
                </p>
              </div>
            ) : (
              <ul
                className="divide-y border rounded-[12px] overflow-hidden"
                style={{ borderColor: 'var(--sf-line)' }}
              >
                {quizAttempts.map((attempt) => (
                  <li
                    key={attempt.id}
                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                    style={{ backgroundColor: 'var(--sf-bg)' }}
                  >
                    <div>
                      <p className="font-bold" style={{ color: 'var(--sf-text)' }}>
                        {attempt.subject}
                      </p>
                      <p className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                        {attempt.grade} · {attempt.term} · مستوى{' '}
                        {DIFFICULTY_LABELS[attempt.difficulty] || 'متقدم'} ·{' '}
                        {new Date(attempt.createdAt).toLocaleDateString('ar-EG')}
                      </p>
                    </div>
                    <div
                      className="font-mono-tabular text-sm font-bold"
                      style={{ color: 'var(--sf-text)' }}
                    >
                      {attempt.score} / {attempt.total} · {attempt.percentage}%
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      )}
    </section>
  );
}
