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
  BookOpen,
  ClipboardCheck,
  FileText,
  HelpCircle,
  Loader2,
  LogIn,
  LogOut,
  Mic,
  Paperclip,
  PenTool,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { GeneratedSummary, TutorMessage, TutorVoiceName } from '../types';
import { CopilotWhiteboard } from './CopilotWhiteboard';
import { useFirebaseAuth } from './FirebaseProvider';
import { SmartLessonBoard } from './SmartLessonBoard';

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

interface ChatAttachment {
  name: string;
  mimeType: string;
  data: string;
}

const VOICE_OPTIONS: Array<{ id: TutorVoiceName; label: string }> = [
  { id: 'Kore', label: 'نبرة هادئة (Kore)' },
  { id: 'Zephyr', label: 'نبرة مشرقة (Zephyr)' },
  { id: 'Puck', label: 'نبرة حيوية (Puck)' },
  { id: 'Charon', label: 'نبرة عميقة (Charon)' },
  { id: 'Fenrir', label: 'نبرة حازمة (Fenrir)' },
];

const QUICK_SUGGESTIONS: Array<{
  title: string;
  subtitle: string;
  prompt: string;
}> = [
  {
    title: 'شرح درس',
    subtitle: 'اشرح الفكرة ببساطة وبأمثلة',
    prompt: 'اشرح لي الدرس الحالي بطريقة بسيطة ومنظمة مع أمثلة عملية.',
  },
  {
    title: 'إنشاء اختبار',
    subtitle: 'أسئلة متنوعة لاختبار فهمك',
    prompt: 'أنشئ لي اختباراً قصيراً من 5 أسئلة على الدرس الحالي مع توضيح الإجابة الصحيحة.',
  },
  {
    title: 'تلخيص الدرس',
    subtitle: 'أهم النقاط والقوانين بسرعة',
    prompt: 'لخّص لي الدرس الحالي في نقاط واضحة ومرتبة سهلة المراجعة قبل الامتحان.',
  },
  {
    title: 'حل سؤال',
    subtitle: 'خطوات واضحة للوصول للإجابة',
    prompt: 'أريد حل مسألة خطوة بخطوة مع شرح سبب كل خطوة. سأكتب السؤال أو أرفقه الآن.',
  },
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
  const [apiUnconfigured, setApiUnconfigured] = useState(false);
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [sessionResetAtMs, setSessionResetAtMs] = useState<number>(0);
  const [chatAttachment, setChatAttachment] = useState<ChatAttachment | null>(null);
  const [boardHighlighted, setBoardHighlighted] = useState(false);
  const [activeView, setActiveView] = useState<'board' | 'copilot'>('board');

  const [contextSubject, setContextSubject] = useState((activeSummary?.subject || subject || '').trim());
  const [contextGrade, setContextGrade] = useState(activeSummary?.grade || grade || '');
  const [contextLesson, setContextLesson] = useState(activeSummary?.title || '');

  const boardWrapperRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const cancelRecordingRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeAudioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setContextSubject((activeSummary?.subject || subject || '').trim());
  }, [activeSummary?.subject, subject]);

  useEffect(() => {
    setContextGrade(activeSummary?.grade || grade || '');
  }, [activeSummary?.grade, grade]);

  useEffect(() => {
    setContextLesson(activeSummary?.title || '');
  }, [activeSummary?.title]);

  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean } | null) => {
        if (active && data && data.configured === false) {
          setApiUnconfigured(true);
        }
      })
      .catch(() => {
        // Ignore transient network check errors
      });
    return () => {
      active = false;
    };
  }, []);

  const effectiveSubject = contextSubject.trim();
  const effectiveGrade = contextGrade.trim() || grade;
  const effectiveTerm = activeSummary?.term || term;
  const effectiveLesson = contextLesson.trim();
  const effectiveSummaryText = activeSummary?.plainText || '';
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
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [question]);

  useEffect(() => {
    return () => {
      cleanupRecorderResources();
      stopAllSpeech();
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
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

  function handleAttachmentChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setError('نوع الملف غير مدعوم. اختر صورة (JPG/PNG/WebP) أو ملف PDF.');
      return;
    }
    if (file.size > 7.5 * 1024 * 1024) {
      setError('الملف كبير جداً. الحد الأقصى للمرفق في المحادثة 7.5 ميجابايت.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setError('');
        setChatAttachment({
          name: file.name,
          mimeType: file.type,
          data: reader.result,
        });
      }
    };
    reader.onerror = () => {
      setError('تعذر قراءة الملف المرفق.');
    };
    reader.readAsDataURL(file);
  }

  async function sendMessage(rawText = question, activeMode: TutorMode = 'text') {
    const cleanText = rawText.trim();
    const pendingAttachment = activeMode === 'text' ? chatAttachment : null;
    if ((!cleanText && !pendingAttachment) || loading) return;

    const userDisplayText = pendingAttachment
      ? `${cleanText || 'اشرح محتوى الملف المرفق.'}\n[مرفق: ${pendingAttachment.name}]`
      : cleanText;

    setQuestion('');
    if (pendingAttachment) {
      setChatAttachment(null);
    }
    setError('');
    setLoading(true);
    setStreamingReply('');

    const historySnapshot = messages.slice(-12).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    const lessonContextPrefix = effectiveLesson
      ? `الدرس الحالي: ${effectiveLesson}\n\n`
      : '';
    const enrichedSummaryText =
      effectiveLesson && effectiveSummaryText
        ? `${lessonContextPrefix}${effectiveSummaryText}`
        : effectiveSummaryText || (effectiveLesson ? `الدرس الحالي: ${effectiveLesson}` : '');

    try {
      if (isCloudSynced) {
        await saveMessageToCloud('user', userDisplayText, activeMode);
      } else {
        setLocalMessages((prev) => [
          ...prev,
          {
            id: createLocalId(),
            role: 'user',
            text: userDisplayText,
            createdAt: new Date().toISOString(),
          },
        ]);
      }

      const response = pendingAttachment
        ? await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: cleanText,
              history: historySnapshot.map((item) => ({
                role: item.role === 'assistant' ? 'model' : 'user',
                text: item.text,
              })),
              context: {
                subject: effectiveSubject,
                grade: effectiveGrade,
                lesson: effectiveLesson,
              },
              attachment: {
                mimeType: pendingAttachment.mimeType,
                data: pendingAttachment.data,
              },
            }),
          })
        : await fetch('/api/tutor/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: cleanText,
              grade: effectiveGrade,
              term: effectiveTerm,
              subject: effectiveSubject,
              summaryText: enrichedSummaryText,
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
        finalAnswer = (data?.answer || data?.reply || '').trim();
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
      setError('التعرف على الصوت غير مدعوم في هذا المتصفح. يمكنك الكتابة أو استخدام الأسئلة السريعة.');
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
      formData.append(
        'summaryText',
        effectiveLesson && !effectiveSummaryText
          ? `الدرس الحالي: ${effectiveLesson}`
          : effectiveSummaryText
      );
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
    setQuestion('');
    setChatAttachment(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (listening) stopListening(true);

    if (isCloudSynced) {
      setSessionResetAtMs(Date.now());
    } else {
      setLocalMessages([]);
    }
  }

  function handleToolPrompt(kind: 'explain' | 'quiz' | 'summary') {
    const topic = effectiveLesson || effectiveSubject || 'الدرس الحالي';
    if (kind === 'explain') {
      void sendMessage(`اشرح لي "${topic}" بالتفصيل وبطريقة سهلة مع أمثلة عملية.`);
    } else if (kind === 'quiz') {
      void sendMessage(`أنشئ اختباراً من خمسة أسئلة عن "${topic}" وانتظر إجاباتي لتصحيحها لي.`);
    } else {
      void sendMessage(`لخّص لي أهم نقاط "${topic}" في قائمة مرتبة وسهلة الحفظ.`);
    }
  }

  function focusWhiteboard() {
    boardWrapperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setBoardHighlighted(true);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setBoardHighlighted(false);
    }, 1800);
  }

  function handleWhiteboardAttach(attachment: ChatAttachment) {
    setError('');
    setChatAttachment(attachment);
    if (!question.trim()) {
      setQuestion('اشرح أو حل المسألة الموضحة في رسم السبورة.');
    }
    textareaRef.current?.focus();
  }

  const isImageAttachment = chatAttachment?.mimeType.startsWith('image/');

  async function saveBoardExchange(qText: string, aText: string, msgMode: TutorMode) {
    if (isCloudSynced) {
      await saveMessageToCloud('user', qText, msgMode);
      await saveMessageToCloud('assistant', aText, msgMode);
    } else {
      setLocalMessages((prev) => [
        ...prev,
        {
          id: createLocalId(),
          role: 'user',
          text: qText,
          createdAt: new Date().toISOString(),
        },
        {
          id: createLocalId(),
          role: 'assistant',
          text: aText,
          createdAt: new Date().toISOString(),
        },
      ]);
    }
  }

  return (
    <section id="tutor" className="max-w-[1280px] mx-auto px-4 sm:px-5 py-9 sm:py-14 scroll-mt-6 space-y-5">
      <div className="flex justify-center">
        <div
          role="tablist"
          aria-label="أوضاع المدرس الذكي"
          className="inline-flex items-center p-1 rounded-[12px] border gap-1"
          style={{
            backgroundColor: 'var(--sf-surface)',
            borderColor: 'var(--sf-line)',
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'board'}
            onClick={() => setActiveView('board')}
            className={`px-4 py-2 min-h-[40px] rounded-[9px] text-xs sm:text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeView === 'board'
                ? 'bg-[#3563e9] text-white'
                : 'hover:bg-[#edf2ff] dark:hover:bg-[#202f4d]'
            }`}
            style={activeView === 'board' ? undefined : { color: 'var(--sf-text)' }}
          >
            السبورة الذكية الصوتية
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'copilot'}
            onClick={() => setActiveView('copilot')}
            className={`px-4 py-2 min-h-[40px] rounded-[9px] text-xs sm:text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeView === 'copilot'
                ? 'bg-[#3563e9] text-white'
                : 'hover:bg-[#edf2ff] dark:hover:bg-[#202f4d]'
            }`}
            style={activeView === 'copilot' ? undefined : { color: 'var(--sf-text)' }}
          >
            Study Flow Copilot
          </button>
        </div>
      </div>

      {activeView === 'board' ? (
        <SmartLessonBoard
          schoolLevel={effectiveGrade}
          subject={effectiveSubject}
          selectedVoice={selectedVoice}
          onSaveExchange={saveBoardExchange}
        />
      ) : (
      <div className="sf-card overflow-hidden grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)_290px]">
        {/* Right Sidebar (RTL first column): Brand, New Chat & Study Context */}
        <aside
          className="p-4 sm:p-5 border-b lg:border-b-0 lg:border-l flex flex-col gap-4"
          style={{
            borderColor: 'var(--sf-line)',
            backgroundColor: 'var(--sf-bg)',
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-[12px] flex items-center justify-center shrink-0 font-display font-extrabold text-base text-white bg-[#3563e9]"
              aria-hidden="true"
            >
              S
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold leading-tight truncate" style={{ color: 'var(--sf-text)' }}>
                Study Flow
              </h2>
              <p className="text-[11px] font-medium truncate" style={{ color: 'var(--sf-muted)' }}>
                AI Learning Space
              </p>
            </div>
          </div>

          <button
            id="newChat"
            type="button"
            disabled={loading}
            onClick={handleClearConversation}
            className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[42px] rounded-[12px] bg-[#3563e9] hover:bg-[#2851cc] dark:bg-[#4772eb] dark:hover:bg-[#3563e9] text-white text-sm font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>محادثة جديدة</span>
          </button>

          <div className="space-y-1.5">
            <p className="text-[11px] font-bold px-1" style={{ color: 'var(--sf-muted)' }}>
              المساعد الذكي
            </p>
            <div
              className="flex items-center gap-2 px-3 py-2.5 rounded-[10px] border text-sm font-bold"
              style={{
                backgroundColor: 'var(--sf-soft)',
                borderColor: 'var(--sf-line)',
                color: 'var(--sf-primary)',
              }}
            >
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Copilot AI</span>
            </div>
          </div>

          <div className="space-y-2.5">
            <p className="text-[11px] font-bold px-1" style={{ color: 'var(--sf-muted)' }}>
              معلومات الدراسة
            </p>

            <div className="space-y-1">
              <label htmlFor="copilotSubject" className="block text-xs font-semibold" style={{ color: 'var(--sf-text)' }}>
                المادة
              </label>
              <input
                id="copilotSubject"
                type="text"
                value={contextSubject}
                onChange={(e) => setContextSubject(e.target.value)}
                placeholder="مثال: الرياضيات"
                maxLength={120}
                className="w-full min-h-[40px] rounded-[10px] border px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#3563e9]"
                style={{
                  backgroundColor: 'var(--sf-surface)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="copilotGrade" className="block text-xs font-semibold" style={{ color: 'var(--sf-text)' }}>
                الصف الدراسي
              </label>
              <input
                id="copilotGrade"
                type="text"
                value={contextGrade}
                onChange={(e) => setContextGrade(e.target.value)}
                placeholder="مثال: أولى ثانوي"
                maxLength={120}
                className="w-full min-h-[40px] rounded-[10px] border px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#3563e9]"
                style={{
                  backgroundColor: 'var(--sf-surface)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="copilotLesson" className="block text-xs font-semibold" style={{ color: 'var(--sf-text)' }}>
                الدرس
              </label>
              <input
                id="copilotLesson"
                type="text"
                value={contextLesson}
                onChange={(e) => setContextLesson(e.target.value)}
                placeholder="اسم الدرس"
                maxLength={160}
                className="w-full min-h-[40px] rounded-[10px] border px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#3563e9]"
                style={{
                  backgroundColor: 'var(--sf-surface)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              />
            </div>

            <div className="space-y-1 pt-1">
              <label htmlFor="tutorVoiceSelect" className="block text-xs font-semibold" style={{ color: 'var(--sf-text)' }}>
                نبرة الصوت
              </label>
              <select
                id="tutorVoiceSelect"
                value={selectedVoice}
                onChange={(e) => setSelectedVoice(e.target.value as TutorVoiceName)}
                className="w-full min-h-[40px] rounded-[10px] border px-2.5 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#3563e9] cursor-pointer"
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
          </div>

          {apiUnconfigured && (
            <div
              role="alert"
              className="rounded-[10px] border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>خدمة الذكاء الاصطناعي غير مفعلة حالياً على الخادم.</span>
            </div>
          )}

          {authReady && (
            <div className="mt-auto pt-3 border-t space-y-2" style={{ borderColor: 'var(--sf-line)' }}>
              {user ? (
                <>
                  <p className="text-xs font-semibold truncate" style={{ color: 'var(--sf-muted)' }}>
                    {user.displayName || user.email}
                  </p>
                  <button
                    type="button"
                    disabled={authLoading}
                    onClick={() => void signOutUser()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[38px] rounded-[10px] border text-xs font-bold cursor-pointer hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
                    style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-text)' }}
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>تسجيل الخروج</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={() => void signInWithGoogle()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-[10px] border text-xs font-bold cursor-pointer hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--sf-surface)',
                    borderColor: 'var(--sf-line)',
                    color: 'var(--sf-primary)',
                  }}
                >
                  {authLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <LogIn className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>حفظ المحادثات</span>
                </button>
              )}
            </div>
          )}
        </aside>

        {/* Center Main Chat Panel */}
        <div className="flex flex-col min-h-[540px] lg:min-h-[650px]">
          <header
            className="px-5 py-4 border-b flex items-center justify-between gap-3"
            style={{ borderColor: 'var(--sf-line)', backgroundColor: 'var(--sf-surface)' }}
          >
            <div className="min-w-0">
              <p className="text-[11px] font-bold tracking-wider uppercase" style={{ color: 'var(--sf-muted)' }}>
                YOUR PERSONAL AI ASSISTANT
              </p>
              <h2 className="font-display text-xl sm:text-2xl font-bold truncate" style={{ color: 'var(--sf-text)' }}>
                Study Flow <span style={{ color: 'var(--sf-primary)' }}>Copilot</span>
              </h2>
            </div>

            <button
              id="clearChat"
              type="button"
              disabled={loading && !listening}
              onClick={handleClearConversation}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-[10px] border text-xs font-bold cursor-pointer transition-colors hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] disabled:opacity-50 whitespace-nowrap shrink-0"
              style={{
                borderColor: 'var(--sf-line)',
                color: 'var(--sf-text)',
              }}
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>مسح المحادثة</span>
            </button>
          </header>

          <div
            id="messages"
            ref={messagesContainerRef}
            className="flex-1 px-4 sm:px-6 py-5 overflow-y-auto space-y-4 max-h-[520px] lg:max-h-[560px]"
          >
            {messages.length === 0 && !streamingReply && (
              <div
                id="welcome"
                className="rounded-[16px] p-5 sm:p-7 text-center space-y-5 my-auto"
                style={{ backgroundColor: 'var(--sf-soft)', color: 'var(--sf-text)' }}
              >
                <div className="space-y-2">
                  <div
                    className="w-11 h-11 rounded-[12px] mx-auto flex items-center justify-center bg-[#3563e9] text-white"
                    aria-hidden="true"
                  >
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <h3 className="font-display text-lg sm:text-xl font-bold">
                    مرحباً بك في Study Flow AI
                  </h3>
                  <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--sf-muted)' }}>
                    أنا مساعدك الدراسي الذكي. اختر اقتراحاً سريعاً أو اكتب سؤالك أو أرفق صورة من السبورة.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-right max-w-lg mx-auto">
                  {QUICK_SUGGESTIONS.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      data-prompt={item.prompt}
                      disabled={loading || listening}
                      onClick={() => void sendMessage(item.prompt, 'text')}
                      className="rounded-[12px] border p-3.5 text-right transition-colors cursor-pointer disabled:opacity-50 hover:border-[#3563e9]"
                      style={{
                        backgroundColor: 'var(--sf-surface)',
                        borderColor: 'var(--sf-line)',
                      }}
                    >
                      <div className="text-sm font-bold" style={{ color: 'var(--sf-text)' }}>
                        {item.title}
                      </div>
                      <div className="text-xs mt-0.5" style={{ color: 'var(--sf-muted)' }}>
                        {item.subtitle}
                      </div>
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
                    className={`max-w-[88%] rounded-[14px] px-4 py-3 text-sm leading-relaxed border space-y-2 ${
                      isUser ? '' : ''
                    }`}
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
                    <div className="text-[11px] font-bold opacity-80">
                      {isUser ? 'أنت' : 'Copilot AI'}
                    </div>

                    <p className="whitespace-pre-wrap break-words">{message.text}</p>

                    {!isUser && message.text && (
                      <button
                        type="button"
                        disabled={isSpeakingThis}
                        onClick={() => void speakText(message.text, message.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-[8px] border text-xs font-bold cursor-pointer transition-colors disabled:opacity-60"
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
                            <span>إيقاف</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>استمع</span>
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
                  className="max-w-[88%] rounded-[14px] px-4 py-3 text-sm leading-relaxed border space-y-2"
                  style={{
                    backgroundColor: 'var(--sf-bg)',
                    borderColor: 'var(--sf-line)',
                    color: 'var(--sf-text)',
                  }}
                >
                  <div className="text-[11px] font-bold opacity-80">Copilot AI</div>
                  <p className="whitespace-pre-wrap break-words">{streamingReply}</p>
                </div>
              </div>
            )}

            {loading && !streamingReply && (
              <div
                className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold px-2 py-1"
                style={{ color: 'var(--sf-muted)' }}
              >
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>Copilot AI يجهز الإجابة...</span>
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          {(error || authError) && (
            <div
              role="alert"
              className="mx-4 sm:mx-6 mb-3 flex items-center gap-2 rounded-[10px] border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs sm:text-sm text-rose-900 dark:text-rose-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{error || authError}</span>
            </div>
          )}

          {/* Composer Area */}
          <div
            className="px-4 sm:px-6 py-4 border-t space-y-2.5"
            style={{ borderColor: 'var(--sf-line)', backgroundColor: 'var(--sf-surface)' }}
          >
            {chatAttachment && (
              <div
                id="filePreview"
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-[10px] border text-xs sm:text-sm"
                style={{
                  backgroundColor: 'var(--sf-soft)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {isImageAttachment ? (
                    <img
                      src={chatAttachment.data}
                      alt={chatAttachment.name}
                      className="w-9 h-9 rounded-[6px] object-cover border shrink-0 bg-white"
                      style={{ borderColor: 'var(--sf-line)' }}
                    />
                  ) : (
                    <FileText
                      className="w-5 h-5 shrink-0"
                      style={{ color: 'var(--sf-primary)' }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate font-semibold">{chatAttachment.name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setChatAttachment(null)}
                  aria-label="إزالة الملف المرفق"
                  className="p-1.5 rounded-md hover:opacity-75 cursor-pointer shrink-0"
                  style={{ color: 'var(--sf-muted)' }}
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {listening && (
              <div
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[10px] border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30"
              >
                <div className="flex items-center gap-3">
                  <div className="flex items-end gap-1 h-5" aria-hidden="true">
                    {audioLevels.map((lvl, idx) => (
                      <span
                        key={idx}
                        className="w-1 rounded-full bg-rose-600 transition-all duration-75"
                        style={{ height: `${Math.max(22, lvl)}%` }}
                      />
                    ))}
                  </div>
                  <span className="text-xs sm:text-sm font-bold text-rose-800 dark:text-rose-200 tabular-nums">
                    جارٍ التسجيل ({String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:
                    {String(recordingSeconds % 60).padStart(2, '0')})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => stopListening(true)}
                    className="px-2.5 py-1.5 min-h-[34px] rounded-[8px] border text-xs font-bold cursor-pointer bg-white dark:bg-transparent text-rose-900 dark:text-rose-200 border-rose-300 dark:border-rose-800 whitespace-nowrap"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onClick={() => stopListening(false)}
                    className="px-3 py-1.5 min-h-[34px] rounded-[8px] bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    إيقاف وإرسال
                  </button>
                </div>
              </div>
            )}

            <form
              id="chatForm"
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(question, 'text');
              }}
            >
              <input
                id="fileInput"
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={handleAttachmentChange}
                className="hidden"
              />

              <button
                type="button"
                disabled={loading || listening}
                onClick={() => fileInputRef.current?.click()}
                title="إرفاق صورة أو PDF"
                aria-label="إرفاق صورة أو ملف PDF"
                className="inline-flex items-center justify-center w-11 h-11 rounded-[10px] border cursor-pointer transition-colors disabled:opacity-55 hover:bg-[#edf2ff] dark:hover:bg-[#202f4d] shrink-0"
                style={{
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-primary)',
                }}
              >
                <Paperclip className="w-4 h-4" aria-hidden="true" />
              </button>

              <textarea
                id="message"
                ref={textareaRef}
                rows={1}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage(question, 'text');
                  }
                }}
                placeholder="اكتب سؤالك هنا أو أرفق صورة / PDF / رسم السبورة..."
                maxLength={5000}
                disabled={loading || listening}
                className="flex-1 min-h-[44px] max-h-[150px] resize-none rounded-[10px] border px-3.5 py-2.5 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#3563e9]"
                style={{
                  backgroundColor: 'var(--sf-bg)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              />

              <button
                id="voiceButton"
                type="button"
                disabled={loading}
                onClick={() => {
                  if (listening) {
                    stopListening(false);
                  } else {
                    void startListening();
                  }
                }}
                title={listening ? 'إيقاف وإرسال التسجيل' : 'التحدث بالصوت'}
                aria-label={listening ? 'إيقاف وإرسال التسجيل الصوتي' : 'بدء تسجيل سؤال صوتي'}
                className={`inline-flex items-center justify-center w-11 h-11 rounded-[10px] border cursor-pointer transition-colors disabled:opacity-55 shrink-0 ${
                  listening
                    ? 'bg-rose-600 border-rose-600 text-white hover:bg-rose-700'
                    : 'hover:bg-[#edf2ff] dark:hover:bg-[#202f4d]'
                }`}
                style={
                  listening
                    ? undefined
                    : {
                        borderColor: 'var(--sf-line)',
                        color: 'var(--sf-primary)',
                      }
                }
              >
                {listening ? (
                  <Square className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Mic className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              <button
                id="sendButton"
                type="submit"
                disabled={loading || listening || (!question.trim() && !chatAttachment)}
                aria-label="إرسال الرسالة"
                className="inline-flex items-center justify-center gap-1.5 px-4 h-11 rounded-[10px] bg-[#3563e9] hover:bg-[#2851cc] dark:bg-[#4772eb] dark:hover:bg-[#3563e9] text-white text-sm font-bold transition-colors cursor-pointer disabled:opacity-55 whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">إرسال</span>
              </button>
            </form>

            <p className="text-[11px] text-center" style={{ color: 'var(--sf-muted)' }}>
              قد يخطئ الذكاء الاصطناعي؛ راجع المعلومات المهمة.
            </p>
          </div>
        </div>

        {/* Left Sidebar (RTL third column): Learning Tools & Interactive Whiteboard */}
        <aside
          className="p-4 sm:p-5 border-t lg:border-t-0 lg:border-r flex flex-col gap-4"
          style={{
            borderColor: 'var(--sf-line)',
            backgroundColor: 'var(--sf-bg)',
          }}
        >
          <div className="space-y-2">
            <h3 className="font-display text-sm font-bold" style={{ color: 'var(--sf-text)' }}>
              أدوات التعلم السريعة
            </h3>
            <div className="grid grid-cols-2 lg:grid-cols-1 gap-2">
              <button
                id="explain"
                type="button"
                disabled={loading || listening}
                onClick={() => handleToolPrompt('explain')}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[42px] rounded-[10px] border text-xs sm:text-sm font-bold cursor-pointer transition-colors disabled:opacity-55 hover:border-[#3563e9] text-right whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--sf-surface)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              >
                <BookOpen className="w-4 h-4 shrink-0" style={{ color: 'var(--sf-primary)' }} aria-hidden="true" />
                <span className="truncate">شرح الدروس</span>
              </button>

              <button
                id="quiz"
                type="button"
                disabled={loading || listening}
                onClick={() => handleToolPrompt('quiz')}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[42px] rounded-[10px] border text-xs sm:text-sm font-bold cursor-pointer transition-colors disabled:opacity-55 hover:border-[#3563e9] text-right whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--sf-surface)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              >
                <ClipboardCheck className="w-4 h-4 shrink-0" style={{ color: 'var(--sf-primary)' }} aria-hidden="true" />
                <span className="truncate">إنشاء اختبار</span>
              </button>

              <button
                id="summary"
                type="button"
                disabled={loading || listening}
                onClick={() => handleToolPrompt('summary')}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[42px] rounded-[10px] border text-xs sm:text-sm font-bold cursor-pointer transition-colors disabled:opacity-55 hover:border-[#3563e9] text-right whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--sf-surface)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              >
                <HelpCircle className="w-4 h-4 shrink-0" style={{ color: 'var(--sf-primary)' }} aria-hidden="true" />
                <span className="truncate">تلخيص المحتوى</span>
              </button>

              <button
                id="boardTool"
                type="button"
                onClick={focusWhiteboard}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[42px] rounded-[10px] border text-xs sm:text-sm font-bold cursor-pointer transition-colors hover:border-[#3563e9] text-right whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--sf-surface)',
                  borderColor: 'var(--sf-line)',
                  color: 'var(--sf-text)',
                }}
              >
                <PenTool className="w-4 h-4 shrink-0" style={{ color: 'var(--sf-primary)' }} aria-hidden="true" />
                <span className="truncate">سبورة الشرح</span>
              </button>
            </div>
          </div>

          <div ref={boardWrapperRef} className="mt-1">
            <CopilotWhiteboard
              onAttachImage={handleWhiteboardAttach}
              highlighted={boardHighlighted}
              disabled={loading}
            />
          </div>
        </aside>
      </div>
      )}
    </section>
  );
}
