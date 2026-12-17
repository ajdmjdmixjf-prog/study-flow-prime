import { useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  Loader2,
  LogIn,
  LogOut,
  MessageSquareText,
  Mic,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { GeneratedSummary, TutorMessage, TutorVoiceName } from '../types';
import { useFirebaseAuth } from './FirebaseProvider';

interface TutorSectionProps {
  grade: string;
  term: string;
  subject: string;
  activeSummary: GeneratedSummary | null;
}

type TutorMode = 'text' | 'voice';

interface CloudMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode: TutorMode;
  subject: string;
  createdAtMs: number;
}

const VOICE_OPTIONS: Array<{ id: TutorVoiceName; label: string }> = [
  { id: 'Kore', label: 'نبرة هادئة (Kore)' },
  { id: 'Zephyr', label: 'نبرة مشرقة (Zephyr)' },
  { id: 'Puck', label: 'نبرة حيوية (Puck)' },
  { id: 'Charon', label: 'نبرة عميقة (Charon)' },
  { id: 'Fenrir', label: 'نبرة حازمة (Fenrir)' },
];

const STARTER_PROMPTS = [
  'اشرح لي الفكرة الأساسية في هذا الدرس بأسلوب مبسط',
  'أعطني مثالاً عملياً يوضح هذا المفهوم',
  'ما أهم النقاط التي قد تأتي في الامتحان؟',
];

function createLocalId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function TutorSection({
  grade,
  term,
  subject,
  activeSummary,
}: TutorSectionProps) {
  const { user, authReady, profileReady, authLoading, authError, signInWithGoogle, signOutUser } =
    useFirebaseAuth();

  const [mode, setMode] = useState<TutorMode>('text');
  const [selectedVoice, setSelectedVoice] = useState<TutorVoiceName>('Kore');
  const [question, setQuestion] = useState('');
  const [cloudMessages, setCloudMessages] = useState<CloudMessage[]>([]);
  const [localMessages, setLocalMessages] = useState<TutorMessage[]>([]);
  const [streamingReply, setStreamingReply] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevels, setAudioLevels] = useState<number[]>([14, 22, 16, 26, 18, 14]);
  const [error, setError] = useState('');
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [sessionResetAtMs, setSessionResetAtMs] = useState<number>(0);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const cancelRecordingRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeAudioElRef = useRef<HTMLAudioElement | null>(null);

  const effectiveSubject = (activeSummary?.subject || subject || '').trim();
  const effectiveGrade = activeSummary?.grade || grade;
  const effectiveTerm = activeSummary?.term || term;
  const effectiveSummaryText = activeSummary?.plainText || '';
  const displaySubject = effectiveSubject || 'المادة الدراسية';
  const isCloudSynced = Boolean(authReady && profileReady && user && user.emailVerified);

  const visibleCloudMessages = sessionResetAtMs
    ? cloudMessages.filter((m) => m.createdAtMs >= sessionResetAtMs)
    : cloudMessages;

  const messages: Array<{ id: string; role: 'user' | 'assistant'; text: string }> = isCloudSynced
    ? visibleCloudMessages.map((m) => ({ id: m.id, role: m.role, text: m.text }))
    : localMessages.map((m) => ({ id: m.id, role: m.role, text: m.text }));

  useEffect(() => {
    if (!authReady || !profileReady || !user || !user.emailVerified) {
      setCloudMessages([]);
      return;
    }

    const messagesPath = `users/${user.uid}/aiTutorMessages`;
    const q = query(
      collection(db, 'users', user.uid, 'aiTutorMessages'),
      where('ownerId', '==', user.uid),
      limit(60)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items: CloudMessage[] = snapshot.docs.map((snapDoc) => {
          const data = snapDoc.data() as {
            role?: unknown;
            text?: unknown;
            mode?: unknown;
            subject?: unknown;
            createdAt?: { toMillis?: () => number } | null;
          };
          const createdAtMs =
            data.createdAt && typeof data.createdAt.toMillis === 'function'
              ? data.createdAt.toMillis()
              : Date.now();
          return {
            id: snapDoc.id,
            role: data.role === 'assistant' ? 'assistant' : 'user',
            text: typeof data.text === 'string' ? data.text : '',
            mode: data.mode === 'voice' ? 'voice' : 'text',
            subject: typeof data.subject === 'string' ? data.subject : '',
            createdAtMs,
          };
        });
        items.sort((a, b) => a.createdAtMs - b.createdAtMs);
        setCloudMessages(items);
      },
      (snapshotError) => {
        setError('تعذر تحميل المحادثة.');
        handleFirestoreError(snapshotError, OperationType.LIST, messagesPath);
      }
    );

    return unsubscribe;
  }, [authReady, profileReady, user]);

  useEffect(() => {
    if (messagesContainerRef.current) {
      messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
    }
  }, [messages.length, streamingReply, loading]);

  useEffect(() => {
    return () => {
      cleanupRecorderResources();
      stopAllSpeech();
    };
  }, []);

  function stopAllSpeech() {
    if (activeAudioElRef.current) {
      activeAudioElRef.current.pause();
      activeAudioElRef.current.currentTime = 0;
      activeAudioElRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPlayingAudioId(null);
  }

  function playAudioDataUrl(dataUrl: string, messageId: string) {
    if (playingAudioId === messageId && activeAudioElRef.current) {
      stopAllSpeech();
      return;
    }
    stopAllSpeech();
    const audio = new Audio(dataUrl);
    activeAudioElRef.current = audio;
    setPlayingAudioId(messageId);
    audio.onended = () => {
      setPlayingAudioId(null);
      activeAudioElRef.current = null;
    };
    audio.onerror = () => {
      setPlayingAudioId(null);
      activeAudioElRef.current = null;
    };
    audio.play().catch(() => {
      setPlayingAudioId(null);
      activeAudioElRef.current = null;
    });
  }

  function speakWithBrowserFallback(text: string, messageId?: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setError('المتصفح لا يدعم تشغيل الصوت.');
      return;
    }
    stopAllSpeech();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ar-EG';
    utterance.rate = 0.95;
    utterance.pitch = 1;
    if (messageId) setPlayingAudioId(messageId);
    utterance.onend = () => setPlayingAudioId(null);
    utterance.onerror = () => setPlayingAudioId(null);
    window.speechSynthesis.speak(utterance);
  }

  async function speakText(text: string, messageId?: string) {
    const cleanText = text.trim();
    if (!cleanText) return;

    if (messageId && audioUrls[messageId]) {
      playAudioDataUrl(audioUrls[messageId], messageId);
      return;
    }

    if (messageId && playingAudioId === messageId) {
      stopAllSpeech();
      return;
    }

    const activeId = messageId || `temp-${Date.now()}`;
    setSpeakingMessageId(activeId);
    setError('');
    try {
      const res = await fetch('/api/tutor/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: cleanText,
          voice: selectedVoice,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.audioBase64) {
        throw new Error(data?.error || 'تعذر تشغيل الصوت.');
      }
      const dataUrl = `data:${data.audioMimeType || 'audio/wav'};base64,${data.audioBase64}`;
      if (messageId) {
        setAudioUrls((prev) => ({ ...prev, [messageId]: dataUrl }));
      }
      playAudioDataUrl(dataUrl, activeId);
    } catch {
      speakWithBrowserFallback(cleanText, activeId);
    } finally {
      setSpeakingMessageId(null);
    }
  }

  function cleanupRecorderResources() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setAudioLevels([14, 22, 16, 26, 18, 14]);
  }

  async function saveMessageToCloud(
    role: 'user' | 'assistant',
    text: string,
    msgMode: TutorMode
  ): Promise<string | null> {
    if (!user || !user.emailVerified) return null;
    const messagesPath = `users/${user.uid}/aiTutorMessages`;
    try {
      const docRef = await addDoc(collection(db, 'users', user.uid, 'aiTutorMessages'), {
        ownerId: user.uid,
        role,
        text: text.slice(0, 10000),
        mode: msgMode,
        subject: effectiveSubject.slice(0, 160),
        createdAt: serverTimestamp(),
      });
      return docRef.id;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, messagesPath);
    }
  }

  async function sendMessage(rawText = question, activeMode: TutorMode = mode) {
    const cleanText = rawText.trim();
    if (!cleanText || loading) return;

    setQuestion('');
    setError('');
    setLoading(true);
    setStreamingReply('');

    const historySnapshot = messages.slice(-12).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    try {
      if (isCloudSynced) {
        await saveMessageToCloud('user', cleanText, activeMode);
      } else {
        setLocalMessages((prev) => [
          ...prev,
          {
            id: createLocalId(),
            role: 'user',
            text: cleanText,
            createdAt: new Date().toISOString(),
          },
        ]);
      }

      const response = await fetch('/api/tutor/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: cleanText,
          grade: effectiveGrade,
          term: effectiveTerm,
          subject: effectiveSubject,
          summaryText: effectiveSummaryText,
          history: historySnapshot,
          stream: activeMode === 'text',
        }),
      });

      const contentType = response.headers.get('content-type') || '';

      if (!response.ok) {
        let errMessage = 'حدث خطأ أثناء الاتصال بالمدرس الذكي.';
        try {
          const errJson = await response.json();
          if (errJson?.error) errMessage = errJson.error;
        } catch {
          // keep default message
        }
        throw new Error(errMessage);
      }

      let finalAnswer = '';

      if (contentType.includes('application/json')) {
        const data = await response.json();
        finalAnswer = (data?.reply || '').trim();
      } else if (response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split('\n\n');
          buffer = events.pop() || '';

          for (const chunk of events) {
            const line = chunk.split('\n').find((l) => l.startsWith('data:'));
            if (!line) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;

            const payload = JSON.parse(jsonStr) as {
              delta?: string;
              done?: boolean;
              reply?: string;
              error?: string;
            };
            if (payload.error) {
              throw new Error(payload.error);
            }
            if (payload.delta) {
              finalAnswer += payload.delta;
              setStreamingReply((prev) => prev + payload.delta);
            }
            if (payload.done && payload.reply) {
              finalAnswer = payload.reply.trim();
            }
          }
        }
      }

      finalAnswer = finalAnswer.trim();
      if (!finalAnswer) {
        throw new Error('لم يرد المدرس بإجابة واضحة. حاول مرة أخرى.');
      }

      setStreamingReply('');

      let assistantMsgId: string | undefined;
      if (isCloudSynced) {
        const savedId = await saveMessageToCloud('assistant', finalAnswer, activeMode);
        if (savedId) assistantMsgId = savedId;
      } else {
        assistantMsgId = createLocalId();
        setLocalMessages((prev) => [
          ...prev,
          {
            id: assistantMsgId!,
            role: 'assistant',
            text: finalAnswer,
            createdAt: new Date().toISOString(),
          },
        ]);
      }

      if (activeMode === 'voice') {
        await speakText(finalAnswer, assistantMsgId);
      }
    } catch (err) {
      setStreamingReply('');
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بالمدرس الذكي.');
    } finally {
      setLoading(false);
    }
  }

  async function startListening() {
    if (listening || loading) return;
    setError('');
    stopAllSpeech();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('التعرف على الصوت غير مدعوم في هذا المتصفح. يمكنك استخدام المحادثة الكتابية أو الأسئلة السريعة.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      cancelRecordingRef.current = false;
      audioChunksRef.current = [];

      const mimeCandidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg',
      ];
      const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 32;
        source.connect(analyser);
        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        const updateBars = () => {
          analyser.getByteFrequencyData(dataArray);
          const nextLevels = [1, 2, 3, 4, 5, 6].map((idx) => {
            const val = dataArray[idx] || 0;
            return Math.max(12, Math.min(100, Math.round((val / 255) * 100)));
          });
          setAudioLevels(nextLevels);
          rafRef.current = requestAnimationFrame(updateBars);
        };
        updateBars();
      } catch {
        // Optional amplitude meter
      }

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const recordedMime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: recordedMime });
        cleanupRecorderResources();
        setListening(false);

        if (cancelRecordingRef.current) return;
        if (blob.size < 400) {
          setError('لم نتمكن من سماع السؤال. حاول التحدث بصوت أوضح.');
          return;
        }
        void submitRecordedVoice(blob, recordedMime);
      };

      recorder.start(250);
      setListening(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      cleanupRecorderResources();
      setError('تعذر الوصول إلى الميكروفون. تأكد من منح الإذن في المتصفح.');
    }
  }

  function stopListening(cancel = false) {
    cancelRecordingRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecorderResources();
      setListening(false);
    }
  }

  async function submitRecordedVoice(audioBlob: Blob, mimeType: string) {
    setLoading(true);
    setError('');

    try {
      const ext = mimeType.includes('mp4')
        ? 'm4a'
        : mimeType.includes('ogg')
          ? 'ogg'
          : 'webm';
      const formData = new FormData();
      formData.append('audio', audioBlob, `question.${ext}`);
      formData.append('grade', effectiveGrade);
      formData.append('term', effectiveTerm);
      formData.append('subject', effectiveSubject);
      formData.append('summaryText', effectiveSummaryText);
      formData.append('voice', selectedVoice);
      formData.append(
        'history',
        JSON.stringify(messages.slice(-12).map((m) => ({ role: m.role, text: m.text })))
      );

      const res = await fetch('/api/tutor/voice', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'تعذر معالجة الرسالة الصوتية.');
      }

      const audioDataUrl = data.audioBase64
        ? `data:${data.audioMimeType || 'audio/wav'};base64,${data.audioBase64}`
        : undefined;

      let assistantId: string;
      if (isCloudSynced) {
        await saveMessageToCloud('user', data.transcript, 'voice');
        assistantId =
          (await saveMessageToCloud('assistant', data.reply, 'voice')) || createLocalId();
      } else {
        const userId = createLocalId();
        assistantId = createLocalId();
        setLocalMessages((prev) => [
          ...prev,
          {
            id: userId,
            role: 'user',
            text: data.transcript,
            createdAt: new Date().toISOString(),
          },
          {
            id: assistantId,
            role: 'assistant',
            text: data.reply,
            createdAt: new Date().toISOString(),
          },
        ]);
      }

      if (audioDataUrl) {
        setAudioUrls((prev) => ({ ...prev, [assistantId]: audioDataUrl }));
        playAudioDataUrl(audioDataUrl, assistantId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء المحادثة الصوتية.');
    } finally {
      setLoading(false);
    }
  }

  function handleClearConversation() {
    stopAllSpeech();
    setError('');
    setStreamingReply('');

    if (isCloudSynced) {
      setSessionResetAtMs(Date.now());
    } else {
      setLocalMessages([]);
    }
  }

  return (
    <section id="tutor" className="max-w-[1120px] mx-auto px-5 py-9 sm:py-14 scroll-mt-6">
      <div className="ai-tutor sf-card max-w-[850px] mx-auto overflow-hidden">
        <header
          className="tutor-header px-6 py-5 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          style={{ borderColor: 'var(--sf-line)', backgroundColor: 'var(--sf-surface)' }}
        >
          <div className="flex items-center gap-3.5">
            <div
              className="tutor-logo w-11 h-11 rounded-[12px] flex items-center justify-center shrink-0 bg-[#3563e9] text-white"
              aria-hidden="true"
            >
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-bold" style={{ color: 'var(--sf-text)' }}>
                AI Tutor
              </h2>
              <p className="text-xs sm:text-sm" style={{ color: 'var(--sf-muted)' }}>
                مدرسك الذكي متاح لمساعدتك
                {activeSummary ? ` · ${activeSummary.title}` : effectiveSubject ? ` · ${displaySubject}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {authReady && (
              user ? (
                <div className="flex items-center gap-2.5">
                  <span className="text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                    {user.displayName || user.email}
                  </span>
                  <button
                    type="button"
                    disabled={authLoading}
                    onClick={() => void signOutUser()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-[10px] border text-xs font-bold cursor-pointer hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
                    style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-text)' }}
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>خروج</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={() => void signInWithGoogle()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-[10px] border text-xs sm:text-sm font-bold cursor-pointer hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
                  style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-primary)' }}
                >
                  {authLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <LogIn className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>تسجيل الدخول لحفظ المحادثات</span>
                </button>
              )
            )}

            {messages.length > 0 && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleClearConversation()}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-[10px] border text-xs font-bold cursor-pointer hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
                style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-text)' }}
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>محادثة جديدة</span>
              </button>
            )}
          </div>
        </header>

        <div
          className="tutor-modes px-6 py-4 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          style={{ borderColor: 'var(--sf-line)', backgroundColor: 'var(--sf-bg)' }}
        >
          <div className="mode-buttons grid grid-cols-2 gap-2.5 flex-1">
            <button
              id="textMode"
              type="button"
              aria-pressed={mode === 'text'}
              onClick={() => {
                setMode('text');
                stopAllSpeech();
              }}
              className={`mode px-4 py-3 min-h-[46px] rounded-[12px] border text-sm font-bold transition-colors cursor-pointer flex items-center justify-center gap-2 ${
                mode === 'text' ? 'active' : ''
              }`}
              style={
                mode === 'text'
                  ? {
                      backgroundColor: 'var(--sf-primary)',
                      borderColor: 'var(--sf-primary)',
                      color: '#ffffff',
                    }
                  : {
                      backgroundColor: 'var(--sf-surface)',
                      borderColor: 'var(--sf-line)',
                      color: 'var(--sf-text)',
                    }
              }
            >
              <MessageSquareText className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>المحادثة الكتابية</span>
            </button>

            <button
              id="voiceMode"
              type="button"
              aria-pressed={mode === 'voice'}
              onClick={() => setMode('voice')}
              className={`mode px-4 py-3 min-h-[46px] rounded-[12px] border text-sm font-bold transition-colors cursor-pointer flex items-center justify-center gap-2 ${
                mode === 'voice' ? 'active' : ''
              }`}
              style={
                mode === 'voice'
                  ? {
                      backgroundColor: 'var(--sf-primary)',
                      borderColor: 'var(--sf-primary)',
                      color: '#ffffff',
                    }
                  : {
                      backgroundColor: 'var(--sf-surface)',
                      borderColor: 'var(--sf-line)',
                      color: 'var(--sf-text)',
                    }
              }
            >
              <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>المحادثة الصوتية</span>
            </button>
          </div>

          {mode === 'voice' && (
            <div className="shrink-0">
              <label htmlFor="tutorVoiceSelect" className="sr-only">
                اختر نبرة الصوت
              </label>
              <select
                id="tutorVoiceSelect"
                value={selectedVoice}
                onChange={(e) => setSelectedVoice(e.target.value as TutorVoiceName)}
                className="w-full sm:w-auto min-h-[44px] rounded-[10px] border px-3 py-2 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#3563e9] cursor-pointer"
                style={{
                  backgroundColor: 'var(--sf-surface)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div
          id="textMessages"
          ref={messagesContainerRef}
          className="chat-messages px-6 py-6 min-h-[300px] max-h-[460px] overflow-y-auto space-y-4"
        >
          {messages.length === 0 && !streamingReply && (
            <div
              className="welcome-message rounded-[14px] p-6 text-center space-y-4"
              style={{ backgroundColor: 'var(--sf-soft)', color: 'var(--sf-text)' }}
            >
              <div className="space-y-1.5">
                <h3 className="font-display text-lg font-bold">أهلاً بك في AI Tutor</h3>
                <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--sf-muted)' }}>
                  اسألني عن أي درس أو معلومة لم تفهمها، وسأشرحها لك خطوة بخطوة.
                </p>
              </div>

              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={loading || listening}
                    onClick={() => void sendMessage(prompt, mode)}
                    className="text-xs sm:text-sm px-3.5 py-2 min-h-[40px] rounded-[10px] border font-semibold cursor-pointer transition-colors disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--sf-surface)',
                      borderColor: 'var(--sf-line)',
                      color: 'var(--sf-primary)',
                    }}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message) => {
            const isUser = message.role === 'user';
            const isSpeakingThis = speakingMessageId === message.id;
            const isPlayingThis = playingAudioId === message.id;

            return (
              <div
                key={message.id}
                className={`flex ${isUser ? 'justify-start' : 'justify-end'}`}
              >
                <div
                  className={`message ${message.role} max-w-[85%] rounded-[14px] px-4 py-3.5 text-sm leading-relaxed border space-y-2`}
                  style={
                    isUser
                      ? {
                          backgroundColor: 'var(--sf-primary)',
                          borderColor: 'var(--sf-primary)',
                          color: '#ffffff',
                        }
                      : {
                          backgroundColor: 'var(--sf-bg)',
                          borderColor: 'var(--sf-line)',
                          color: 'var(--sf-text)',
                        }
                  }
                >
                  <div className="message-name text-[11px] font-bold opacity-80">
                    {isUser ? 'أنت' : 'AI Tutor'}
                  </div>

                  <p className="whitespace-pre-wrap">{message.text}</p>

                  {!isUser && message.text && (
                    <button
                      type="button"
                      disabled={isSpeakingThis}
                      onClick={() => void speakText(message.text, message.id)}
                      className="speak-button inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-[8px] border text-xs font-bold cursor-pointer transition-colors disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--sf-surface)',
                        borderColor: 'var(--sf-line)',
                        color: 'var(--sf-primary)',
                      }}
                    >
                      {isSpeakingThis ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          <span>جارٍ تجهيز الصوت...</span>
                        </>
                      ) : isPlayingThis ? (
                        <>
                          <Square className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>إيقاف الصوت</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>استمع للإجابة</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {streamingReply && (
            <div className="flex justify-end">
              <div
                className="message assistant max-w-[85%] rounded-[14px] px-4 py-3.5 text-sm leading-relaxed border space-y-2"
                style={{
                  backgroundColor: 'var(--sf-bg)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              >
                <div className="message-name text-[11px] font-bold opacity-80">AI Tutor</div>
                <p className="whitespace-pre-wrap">{streamingReply}</p>
              </div>
            </div>
          )}

          {loading && !streamingReply && (
            <div
              className="typing inline-flex items-center gap-2 text-xs sm:text-sm font-semibold px-3 py-2"
              style={{ color: 'var(--sf-muted)' }}
            >
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              <span>AI Tutor يجهز الإجابة...</span>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {(error || authError) && (
          <div
            role="alert"
            className="tutor-error mx-6 mb-4 flex items-center gap-2.5 rounded-[10px] border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-900 dark:text-rose-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error || authError}</span>
          </div>
        )}

        <div
          className="px-6 py-4 border-t"
          style={{ borderColor: 'var(--sf-line)', backgroundColor: 'var(--sf-surface)' }}
        >
          {mode === 'text' ? (
            <form
              id="textTutorForm"
              className="chat-input flex flex-col sm:flex-row gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(question, 'text');
              }}
            >
              <input
                id="textTutorInput"
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="اكتب سؤالك هنا..."
                autoComplete="off"
                maxLength={5000}
                disabled={loading}
                required
                className="flex-1 min-h-[48px] rounded-[10px] border px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#3563e9]"
                style={{
                  backgroundColor: 'var(--sf-bg)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              />

              <button
                type="submit"
                disabled={loading || !question.trim()}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] rounded-[10px] bg-[#3563e9] hover:bg-[#2851cc] dark:bg-[#4772eb] dark:hover:bg-[#3563e9] text-white text-sm font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>إرسال</span>
              </button>
            </form>
          ) : (
            <div className="voice-controls flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="flex items-end gap-1 h-7" aria-hidden="true">
                  {audioLevels.map((lvl, idx) => (
                    <span
                      key={idx}
                      className="w-1.5 rounded-full transition-all duration-75"
                      style={{
                        height: listening ? `${Math.max(20, lvl)}%` : '22%',
                        backgroundColor: listening ? '#dc2626' : 'var(--sf-primary)',
                        opacity: listening ? 1 : 0.45,
                      }}
                    />
                  ))}
                </div>
                <p className="text-sm font-semibold" style={{ color: 'var(--sf-text)' }}>
                  {listening
                    ? `أنا أستمع إليك... (${String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:${String(recordingSeconds % 60).padStart(2, '0')})`
                    : 'اضغط وتحدث مع مدرسك الذكي'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                {listening ? (
                  <>
                    <button
                      type="button"
                      onClick={() => stopListening(true)}
                      className="px-4 py-2.5 min-h-[46px] rounded-[10px] border text-sm font-bold cursor-pointer"
                      style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-text)' }}
                    >
                      إلغاء
                    </button>
                    <button
                      type="button"
                      className="voice-button recording flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[46px] rounded-[10px] bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold cursor-pointer whitespace-nowrap"
                      onClick={() => stopListening(false)}
                      disabled={loading}
                    >
                      <Square className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>إيقاف الاستماع وإرسال</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="voice-button flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[46px] rounded-[10px] bg-[#3563e9] hover:bg-[#2851cc] dark:bg-[#4772eb] dark:hover:bg-[#3563e9] text-white text-sm font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    onClick={() => void startListening()}
                    disabled={loading}
                  >
                    <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>ابدأ التحدث</span>
                  </button>
                )}

                <button
                  type="button"
                  className="stop-speech inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[46px] rounded-[10px] border text-sm font-bold cursor-pointer hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
                  style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-text)' }}
                  onClick={stopAllSpeech}
                >
                  <VolumeX className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>إيقاف الصوت</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <footer
          className="tutor-footer px-6 py-3 border-t text-center text-xs font-semibold tracking-wider"
          style={{
            borderColor: 'var(--sf-line)',
            backgroundColor: 'var(--sf-bg)',
            color: 'var(--sf-muted)',
          }}
        >
          StudyFlow · AI Learning Assistant
        </footer>
      </div>
    </section>
  );
}
