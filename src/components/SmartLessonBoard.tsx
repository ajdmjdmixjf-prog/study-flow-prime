import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Send,
  Square,
  VolumeX,
} from 'lucide-react';
import type { TutorVoiceName } from '../types';

interface SmartLessonBoardProps {
  schoolLevel: string;
  subject: string;
  selectedVoice: TutorVoiceName;
  onSaveExchange?: (question: string, answer: string, mode: 'text' | 'voice') => Promise<void> | void;
}

interface BoardTurn {
  role: 'user' | 'assistant';
  text: string;
}

type SpeechState = 'idle' | 'preparing' | 'playing' | 'paused' | 'stopped' | 'ended';

export function SmartLessonBoard({
  schoolLevel,
  subject,
  selectedVoice,
  onSaveExchange,
}: SmartLessonBoardProps) {
  const [question, setQuestion] = useState('');
  const [activeQuestion, setActiveQuestion] = useState('');
  const [lessonText, setLessonText] = useState('');
  const [history, setHistory] = useState<BoardTurn[]>([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [speechState, setSpeechState] = useState<SpeechState>('idle');
  const [voiceSpeed, setVoiceSpeed] = useState(1);
  const [error, setError] = useState('');
  const [audioDataUrl, setAudioDataUrl] = useState<string | null>(null);
  const [usingBrowserSpeech, setUsingBrowserSpeech] = useState(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const cancelRecordingRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.playbackRate = voiceSpeed;
    }
  }, [voiceSpeed]);

  useEffect(() => {
    return () => {
      cleanupRecorder();
      stopPlayback();
    };
  }, []);

  function cleanupRecorder() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }

  function stopPlayback(nextState: 'ended' | 'stopped' = 'ended') {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
      audioElRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setUsingBrowserSpeech(false);
    setSpeechState((prev) => (prev === 'idle' ? 'idle' : nextState));
  }

  function playDataUrl(url: string, rate = voiceSpeed) {
    stopPlayback();
    const audio = new Audio(url);
    audio.playbackRate = rate;
    audioElRef.current = audio;
    setUsingBrowserSpeech(false);
    setSpeechState('playing');

    audio.onended = () => {
      audioElRef.current = null;
      setSpeechState('ended');
    };
    audio.onerror = () => {
      audioElRef.current = null;
      setSpeechState('ended');
      setError('تعذر تشغيل الصوت المولد.');
    };
    audio.play().catch(() => {
      audioElRef.current = null;
      setSpeechState('ended');
    });
  }

  function speakWithBrowser(text: string, rate = voiceSpeed) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeechState('ended');
      setError('المتصفح لا يدعم تشغيل الصوت.');
      return;
    }
    stopPlayback();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ar-EG';
    utterance.rate = rate;
    utterance.pitch = 1;
    const voices = window.speechSynthesis.getVoices();
    const arabicVoice =
      voices.find((v) => v.lang.toLowerCase().startsWith('ar-eg')) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('ar'));
    if (arabicVoice) {
      utterance.voice = arabicVoice;
    }
    setUsingBrowserSpeech(true);
    setSpeechState('playing');
    utterance.onend = () => {
      setUsingBrowserSpeech(false);
      setSpeechState('ended');
    };
    utterance.onerror = () => {
      setUsingBrowserSpeech(false);
      setSpeechState('ended');
    };
    window.speechSynthesis.speak(utterance);
  }

  async function synthesizeAndPlay(text: string) {
    const clean = text.trim();
    if (!clean) return;
    setSpeechState('preparing');
    setAudioDataUrl(null);
    try {
      const res = await fetch('/api/tutor/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          voice: selectedVoice,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.audioBase64) {
        throw new Error(data?.error || 'تعذر تجهيز الصوت.');
      }
      const url = `data:${data.audioMimeType || 'audio/wav'};base64,${data.audioBase64}`;
      setAudioDataUrl(url);
      playDataUrl(url, voiceSpeed);
    } catch {
      speakWithBrowser(clean, voiceSpeed);
    }
  }

  function handlePause() {
    if (audioElRef.current && !audioElRef.current.paused) {
      audioElRef.current.pause();
      setSpeechState('paused');
      return;
    }
    if (
      usingBrowserSpeech &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      window.speechSynthesis.speaking
    ) {
      window.speechSynthesis.pause();
      setSpeechState('paused');
    }
  }

  function handleResume() {
    if (audioElRef.current && audioElRef.current.paused) {
      audioElRef.current.playbackRate = voiceSpeed;
      audioElRef.current.play().catch(() => {});
      setSpeechState('playing');
      return;
    }
    if (
      usingBrowserSpeech &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      window.speechSynthesis.paused
    ) {
      window.speechSynthesis.resume();
      setSpeechState('playing');
    }
  }

  function handleReplay() {
    if (!lessonText.trim()) return;
    if (audioDataUrl) {
      playDataUrl(audioDataUrl, voiceSpeed);
    } else {
      speakWithBrowser(lessonText, voiceSpeed);
    }
  }

  async function handleAskQuestion(raw = question) {
    const clean = raw.trim();
    if (!clean || loading || listening) return;

    stopPlayback();
    setError('');
    setLoading(true);
    setActiveQuestion(clean);
    setLessonText('');
    setAudioDataUrl(null);
    setQuestion('');

    const levelLabel = [schoolLevel.trim(), subject.trim()].filter(Boolean).join(' - ') || 'طالب';

    try {
      const res = await fetch('/api/tutor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: clean,
          schoolLevel: levelLabel,
          history: history.slice(-10),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'حدث خطأ أثناء إعداد الشرح.');
      }
      const answer = String(data?.answer || '').trim();
      if (!answer) {
        throw new Error('لم يرد المدرس بشرح واضح. حاول مرة أخرى.');
      }

      setLessonText(answer);
      setHistory((prev) =>
        [
          ...prev,
          { role: 'user' as const, text: clean },
          { role: 'assistant' as const, text: answer },
        ].slice(-12)
      );
      void onSaveExchange?.(clean, answer, 'text');
      void synthesizeAndPlay(answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء إعداد الشرح.');
      setSpeechState('idle');
    } finally {
      setLoading(false);
    }
  }

  async function startVoiceQuestion() {
    if (listening || loading) return;
    setError('');
    stopPlayback();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('الميكروفون غير مدعوم في هذا المتصفح. اكتب سؤالك بدلاً من ذلك.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      cancelRecordingRef.current = false;
      audioChunksRef.current = [];

      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mime });
        cleanupRecorder();
        setListening(false);
        if (cancelRecordingRef.current) return;
        if (blob.size < 400) {
          setError('لم نتمكن من سماع سؤالك. حاول التحدث بصوت أوضح.');
          return;
        }
        void submitVoiceQuestion(blob, mime);
      };

      recorder.start(250);
      setListening(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      cleanupRecorder();
      setError('تعذر الوصول إلى الميكروفون. تأكد من منح الإذن في المتصفح.');
    }
  }

  function stopVoiceQuestion(cancel = false) {
    cancelRecordingRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecorder();
      setListening(false);
    }
  }

  async function submitVoiceQuestion(blob: Blob, mimeType: string) {
    setLoading(true);
    setError('');
    setLessonText('');
    setAudioDataUrl(null);

    try {
      const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
      const formData = new FormData();
      formData.append('audio', blob, `question.${ext}`);
      formData.append('grade', schoolLevel);
      formData.append('subject', subject);
      formData.append('voice', selectedVoice);
      formData.append('history', JSON.stringify(history.slice(-10)));

      const res = await fetch('/api/tutor/voice', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'تعذر معالجة السؤال الصوتي.');
      }

      const transcript = String(data?.transcript || '').trim();
      const reply = String(data?.reply || '').trim();
      if (!reply) {
        throw new Error('لم يرد المدرس بشرح واضح.');
      }

      setActiveQuestion(transcript);
      setLessonText(reply);
      setHistory((prev) =>
        [
          ...prev,
          { role: 'user' as const, text: transcript || 'سؤال صوتي' },
          { role: 'assistant' as const, text: reply },
        ].slice(-12)
      );
      void onSaveExchange?.(transcript || 'سؤال صوتي', reply, 'voice');

      if (data.audioBase64) {
        const url = `data:${data.audioMimeType || 'audio/wav'};base64,${data.audioBase64}`;
        setAudioDataUrl(url);
        playDataUrl(url, voiceSpeed);
      } else {
        speakWithBrowser(reply, voiceSpeed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء معالجة الصوت.');
      setSpeechState('idle');
    } finally {
      setLoading(false);
    }
  }

  let statusLabel = 'في انتظار سؤالك';
  if (listening) {
    statusLabel = `جارٍ الاستماع (${String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:${String(recordingSeconds % 60).padStart(2, '0')})`;
  } else if (loading) {
    statusLabel = 'جاري إعداد الشرح...';
  } else if (speechState === 'preparing') {
    statusLabel = 'جاري تجهيز صوت المدرس...';
  } else if (speechState === 'playing') {
    statusLabel = 'المدرس يشرح الآن';
  } else if (speechState === 'paused') {
    statusLabel = 'تم الإيقاف مؤقتاً';
  } else if (speechState === 'stopped') {
    statusLabel = 'تم إيقاف الصوت';
  } else if (lessonText) {
    statusLabel = 'اكتمل الشرح';
  }

  return (
    <div className="sf-card max-w-[920px] mx-auto overflow-hidden">
      {/* Header */}
      <div
        className="px-6 py-5 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        style={{ borderColor: 'var(--sf-line)', backgroundColor: 'var(--sf-surface)' }}
      >
        <div className="flex items-center gap-3.5">
          <div
            className="w-11 h-11 rounded-[12px] bg-[#3563e9] text-white font-display font-extrabold text-sm flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            AI
          </div>
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold" style={{ color: 'var(--sf-text)' }}>
              مدرسك الذكي
            </h2>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--sf-muted)' }}>
              اسأل عن أي نقطة مش فاهمها، وأنا هشرحها لك بالصوت والكتابة.
            </p>
          </div>
        </div>

        <span
          id="lessonStatus"
          className="text-xs font-bold px-3 py-1.5 rounded-[8px] border self-start sm:self-auto whitespace-nowrap"
          style={{
            backgroundColor: 'var(--sf-soft)',
            borderColor: 'var(--sf-line)',
            color: 'var(--sf-primary)',
          }}
        >
          {statusLabel}
        </span>
      </div>

      <div className="p-5 sm:p-6 space-y-6">
        {/* Smart Lesson Board */}
        <div className="space-y-4">
          <div className="space-y-0.5">
            <h3 className="font-display text-lg font-bold" style={{ color: 'var(--sf-text)' }}>
              السبورة الذكية
            </h3>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--sf-muted)' }}>
              الشرح المكتوب يظهر هنا أثناء كلام المدرس.
            </p>
          </div>

          <div
            id="lessonContent"
            className="min-h-[210px] rounded-[14px] border p-5 sm:p-6 space-y-3"
            style={{
              backgroundColor: 'var(--sf-bg)',
              borderColor: 'var(--sf-line)',
              color: 'var(--sf-text)',
            }}
          >
            {activeQuestion && (
              <div
                className="text-xs sm:text-sm font-bold pb-3 border-b"
                style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-primary)' }}
              >
                سؤالك: {activeQuestion}
              </div>
            )}

            {loading ? (
              <div className="flex items-center gap-2.5 py-6 text-sm font-semibold" style={{ color: 'var(--sf-muted)' }}>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>المدرس يجهز لك شرحاً مبسطاً ومنظماً...</span>
              </div>
            ) : lessonText ? (
              <div className="text-sm sm:text-[15px] leading-8 whitespace-pre-wrap break-words">
                {lessonText}
              </div>
            ) : (
              <p className="text-sm py-8 text-center" style={{ color: 'var(--sf-muted)' }}>
                اكتب الجزء الذي تريد فهمه، وسيبدأ المدرس بشرحه هنا.
              </p>
            )}
          </div>

          {/* Speech Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              id="pauseBtn"
              type="button"
              disabled={speechState !== 'playing'}
              onClick={handlePause}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-[10px] border text-xs sm:text-sm font-bold cursor-pointer transition-colors disabled:opacity-45 hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
              style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-text)' }}
            >
              <Pause className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>إيقاف مؤقت</span>
            </button>

            <button
              id="resumeBtn"
              type="button"
              disabled={speechState !== 'paused'}
              onClick={handleResume}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-[10px] border text-xs sm:text-sm font-bold cursor-pointer transition-colors disabled:opacity-45 hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
              style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-text)' }}
            >
              <Play className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>استكمال الصوت</span>
            </button>

            <button
              id="replayBtn"
              type="button"
              disabled={!lessonText || loading || speechState === 'preparing'}
              onClick={handleReplay}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-[10px] border text-xs sm:text-sm font-bold cursor-pointer transition-colors disabled:opacity-45 hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
              style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-text)' }}
            >
              <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>إعادة الشرح</span>
            </button>

            <button
              id="stopBtn"
              type="button"
              disabled={speechState !== 'playing' && speechState !== 'paused'}
              onClick={() => stopPlayback('stopped')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-[10px] border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-bold cursor-pointer transition-colors disabled:opacity-45 hover:bg-rose-50 dark:hover:bg-rose-950/40 whitespace-nowrap"
            >
              <VolumeX className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>إيقاف الصوت</span>
            </button>
          </div>

          {/* Voice Speed Slider */}
          <div
            className="flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3 rounded-[12px] border"
            style={{ backgroundColor: 'var(--sf-bg)', borderColor: 'var(--sf-line)' }}
          >
            <label
              htmlFor="voiceSpeed"
              className="text-xs sm:text-sm font-bold whitespace-nowrap"
              style={{ color: 'var(--sf-text)' }}
            >
              سرعة صوت المدرس
            </label>
            <input
              id="voiceSpeed"
              type="range"
              min="0.7"
              max="1.3"
              step="0.1"
              value={voiceSpeed}
              onChange={(e) => setVoiceSpeed(Number(e.target.value))}
              className="flex-1 accent-[#3563e9] cursor-pointer"
            />
            <span
              className="text-xs font-mono-tabular font-bold min-w-[38px] text-left"
              style={{ color: 'var(--sf-primary)' }}
            >
              {voiceSpeed.toFixed(1)}x
            </span>
          </div>
        </div>

        {/* Question Panel */}
        <div className="pt-5 border-t space-y-3" style={{ borderColor: 'var(--sf-line)' }}>
          <h3 className="font-display text-lg font-bold" style={{ color: 'var(--sf-text)' }}>
            اسأل المدرس
          </h3>

          <textarea
            id="questionInput"
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleAskQuestion(question);
              }
            }}
            placeholder="مثلاً: مش فاهم قانون السرعة..."
            maxLength={5000}
            disabled={loading || listening}
            className="w-full rounded-[12px] border p-3.5 text-sm leading-relaxed resize-y focus:outline-none focus:ring-2 focus:ring-[#3563e9]"
            style={{
              backgroundColor: 'var(--sf-bg)',
              borderColor: 'var(--sf-line)',
              color: 'var(--sf-text)',
            }}
          />

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            {listening ? (
              <>
                <button
                  type="button"
                  onClick={() => stopVoiceQuestion(true)}
                  className="px-4 py-2.5 min-h-[44px] rounded-[10px] border text-sm font-bold cursor-pointer"
                  style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-text)' }}
                >
                  إلغاء
                </button>
                <button
                  id="micBtn"
                  type="button"
                  onClick={() => stopVoiceQuestion(false)}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-[10px] bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>إيقاف وإرسال السؤال</span>
                </button>
              </>
            ) : (
              <button
                id="micBtn"
                type="button"
                disabled={loading}
                onClick={() => void startVoiceQuestion()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-[10px] border text-sm font-bold cursor-pointer transition-colors disabled:opacity-55 hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
                style={{
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-primary)',
                }}
              >
                <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>تحدث بالسؤال</span>
              </button>
            )}

            <button
              id="sendBtn"
              type="button"
              disabled={loading || listening || !question.trim()}
              onClick={() => void handleAskQuestion(question)}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-[10px] bg-[#3563e9] hover:bg-[#2851cc] dark:bg-[#4772eb] dark:hover:bg-[#3563e9] text-white text-sm font-bold cursor-pointer transition-colors disabled:opacity-55 whitespace-nowrap"
            >
              <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>إرسال السؤال</span>
            </button>
          </div>

          <div id="errorMessage" role="alert" className="min-h-[20px]">
            {error && (
              <div className="flex items-center gap-2 rounded-[10px] border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs sm:text-sm text-rose-900 dark:text-rose-200">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
