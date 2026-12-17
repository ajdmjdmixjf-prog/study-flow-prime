import { useState } from 'react';
import { BookOpen, CheckCircle2, FileText, GraduationCap } from 'lucide-react';

interface HeroSectionProps {
  hasFiles: boolean;
  hasSummary: boolean;
  hasQuizAttempt: boolean;
}

export function HeroSection({ hasFiles, hasSummary, hasQuizAttempt }: HeroSectionProps) {
  const [imgError, setImgError] = useState(false);

  const completedSteps =
    (hasFiles ? 1 : 0) + (hasSummary ? 1 : 0) + (hasQuizAttempt ? 1 : 0);
  const currentStep = Math.min(3, Math.max(1, completedSteps + (completedSteps < 3 ? 1 : 0)));
  const progressPercent = completedSteps === 0 ? 33 : Math.round((completedSteps / 3) * 100);

  const steps = [
    { label: 'رفع المصادر والكتب', done: hasFiles, icon: FileText },
    { label: 'إنشاء الملخص الموحد', done: hasSummary, icon: BookOpen },
    { label: 'الاختبار وتقييم المستوى', done: hasQuizAttempt, icon: GraduationCap },
  ];

  return (
    <section className="max-w-[1120px] mx-auto px-5 py-12 md:py-20">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-10 lg:gap-12 items-stretch">
        <div className="flex flex-col justify-center">
          <span
            className="text-xs font-bold tracking-wide mb-3"
            style={{ color: 'var(--sf-primary)' }}
          >
            مساحتك الذكية للمذاكرة
          </span>
          <h1
            className="font-display font-extrabold leading-[1.45] mb-5"
            style={{
              fontSize: 'clamp(2.15rem, 4vw, 2.85rem)',
              color: 'var(--sf-text)',
              textWrap: 'balance',
            }}
          >
            ذاكر بذكاء،
            <br />
            <span style={{ color: 'var(--sf-primary)' }}>وحقق أفضل نتائجك.</span>
          </h1>
          <p
            className="text-base leading-[2] max-w-lg mb-7"
            style={{ color: 'var(--sf-muted)' }}
          >
            اجمع كتبك ومصادرك في مكان واحد، وحوّلها إلى ملخصات واضحة تساعدك على المذاكرة.
          </p>
          <div>
            <a
              href="#library"
              className="inline-flex items-center justify-center px-6 py-3 min-h-[46px] rounded-[10px] font-bold text-sm sm:text-base text-white bg-[#3563e9] hover:bg-[#2851cc] dark:bg-[#4772eb] dark:hover:bg-[#3563e9] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3563e9] focus-visible:ring-offset-2"
            >
              ابدأ المذاكرة
            </a>
          </div>
        </div>

        <div className="flex flex-col">
          <div className="sf-card h-full overflow-hidden flex flex-col">
            <div className="relative h-44 w-full overflow-hidden bg-[#edf2ff] dark:bg-[#202f4d]">
              {!imgError ? (
                <img
                  src="/src/assets/images/studyflow_desk_editorial_1796377779997.jpg"
                  alt="مكتب مذاكرة منظم يضم كتباً ومفكرة في إضاءة هادئة"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <BookOpen className="w-10 h-10 text-[#3563e9]/60" aria-hidden="true" />
                </div>
              )}
              <div
                className="absolute inset-0 bg-gradient-to-t from-[#17243a]/80 via-[#17243a]/20 to-transparent"
                aria-hidden="true"
              />
              <div className="absolute bottom-3.5 right-6 left-6 flex items-end justify-between text-white">
                <h2 className="font-display text-lg font-bold">مساحة مذاكرتك</h2>
                <span className="font-mono-tabular text-2xl font-bold leading-none">
                  0{currentStep} / 03
                </span>
              </div>
            </div>

            <div className="p-6 flex-1 flex flex-col justify-between gap-5">
              <div>
                <div
                  className="flex items-center justify-between text-xs font-semibold mb-2"
                  style={{ color: 'var(--sf-muted)' }}
                >
                  <span>ارفع مصادرك وأنشئ ملخصك واختبر فهمك</span>
                  <span className="tabular-nums" style={{ color: 'var(--sf-text)' }}>
                    {progressPercent}%
                  </span>
                </div>
                <div
                  className="h-2 w-full rounded-[20px] overflow-hidden"
                  style={{ backgroundColor: 'var(--sf-soft)' }}
                  role="progressbar"
                  aria-valuenow={progressPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-[20px] transition-all duration-300"
                    style={{
                      width: `${progressPercent}%`,
                      backgroundColor: 'var(--sf-primary)',
                    }}
                  />
                </div>
              </div>

              <ul
                className="space-y-3 pt-4 border-t"
                style={{ borderColor: 'var(--sf-line)' }}
              >
                {steps.map((step, idx) => {
                  const Icon = step.done ? CheckCircle2 : step.icon;
                  return (
                    <li
                      key={step.label}
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <div className="flex items-center gap-2.5">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            step.done
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-[#718096] dark:text-[#a1aec3]'
                          }`}
                          aria-hidden="true"
                        />
                        <span
                          className={step.done ? 'font-bold' : 'font-normal'}
                          style={{
                            color: step.done ? 'var(--sf-text)' : 'var(--sf-muted)',
                          }}
                        >
                          0{idx + 1}. {step.label}
                        </span>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          step.done
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-[#718096] dark:text-[#a1aec3]'
                        }`}
                      >
                        {step.done ? 'مكتمل' : 'قيد الانتظار'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
