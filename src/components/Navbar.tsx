import { Moon, Sun } from 'lucide-react';

interface NavbarProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function Navbar({ theme, onToggleTheme }: NavbarProps) {
  return (
    <header
      className="sticky top-0 z-40 h-[75px] border-b transition-colors"
      style={{
        backgroundColor: 'var(--sf-surface)',
        borderColor: 'var(--sf-line)',
      }}
    >
      <div className="max-w-[1120px] mx-auto px-5 h-full flex items-center justify-between gap-8">
        <a
          href="#"
          className="font-display text-2xl font-extrabold tracking-tight whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3563e9] rounded-md px-1"
          style={{ color: 'var(--sf-primary)' }}
        >
          StudyFlow
        </a>

        <nav
          aria-label="التنقل الرئيسي"
          className="hidden md:flex items-center gap-7 text-sm font-semibold"
          style={{ color: 'var(--sf-muted)' }}
        >
          <a
            href="#library"
            className="hover:text-[#3563e9] dark:hover:text-[#7da0ff] underline-offset-8 hover:underline transition-colors whitespace-nowrap shrink-0 py-2"
          >
            مكتبتي
          </a>
          <a
            href="#summaries"
            className="hover:text-[#3563e9] dark:hover:text-[#7da0ff] underline-offset-8 hover:underline transition-colors whitespace-nowrap shrink-0 py-2"
          >
            ملخصاتي
          </a>
          <a
            href="#tutor"
            className="hover:text-[#3563e9] dark:hover:text-[#7da0ff] underline-offset-8 hover:underline transition-colors whitespace-nowrap shrink-0 py-2"
          >
            المدرس الذكي
          </a>
          <a
            href="#exams"
            className="hover:text-[#3563e9] dark:hover:text-[#7da0ff] underline-offset-8 hover:underline transition-colors whitespace-nowrap shrink-0 py-2"
          >
            الامتحانات
          </a>
        </nav>

        <div className="shrink-0">
          <button
            id="themeBtn"
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'التبديل إلى المظهر الفاتح' : 'التبديل إلى المظهر الداكن'}
            className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] text-xs sm:text-sm font-bold rounded-[10px] border transition-colors cursor-pointer whitespace-nowrap shrink-0 hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3563e9]"
            style={{
              borderColor: 'var(--sf-line)',
              color: 'var(--sf-text)',
            }}
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4 text-[#3563e9] shrink-0" aria-hidden="true" />
            )}
            <span>تغيير المظهر</span>
          </button>
        </div>
      </div>
    </header>
  );
}
