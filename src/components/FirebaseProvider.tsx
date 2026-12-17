import { Component, createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  profileReady: boolean;
  authLoading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

async function ensureUserProfile(firebaseUser: User): Promise<void> {
  if (!firebaseUser.emailVerified) return;
  const profilePath = `users/${firebaseUser.uid}`;
  const userRef = doc(db, 'users', firebaseUser.uid);
  const safeDisplayName =
    (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'طالب StudyFlow')
      .trim()
      .slice(0, 120) || 'طالب StudyFlow';

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: firebaseUser.uid,
        displayName: safeDisplayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.displayName !== safeDisplayName) {
      await updateDoc(userRef, {
        displayName: safeDisplayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setProfileReady(false);
        void ensureUserProfile(nextUser)
          .catch((err) => {
            console.error('Failed to sync user profile:', err);
          })
          .finally(() => {
            setProfileReady(true);
          });
      } else {
        setProfileReady(true);
      }
    });
    return unsubscribe;
  }, []);

  async function signInWithGoogle() {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user) {
        await ensureUserProfile(cred.user);
        setProfileReady(true);
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('قام المتصفح بحظر نافذة تسجيل الدخول. اسمح بالنوافذ المنبثقة ثم حاول مجدداً.');
      } else {
        setAuthError('تعذر تسجيل الدخول حالياً. يرجى المحاولة مرة أخرى.');
      }
    } finally {
      setAuthLoading(false);
    }
  }

  async function signOutUser() {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signOut(auth);
    } catch {
      setAuthError('تعذر تسجيل الخروج حالياً.');
    } finally {
      setAuthLoading(false);
    }
  }

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        profileReady,
        authLoading,
        authError,
        signInWithGoogle,
        signOutUser,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebaseAuth() {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebaseAuth must be used inside FirebaseProvider');
  }
  return ctx;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class FirebaseErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-screen flex items-center justify-center p-6"
          style={{ backgroundColor: 'var(--sf-bg)', color: 'var(--sf-text)' }}
        >
          <div className="sf-card max-w-md w-full p-7 text-center space-y-4">
            <h2 className="font-display text-xl font-bold">حدث خطأ غير متوقع</h2>
            <p className="text-sm" style={{ color: 'var(--sf-muted)' }}>
              تعذر إتمام إحدى عمليات قاعدة البيانات أو الواجهة. أعد تحميل الصفحة للمتابعة.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 min-h-[42px] rounded-[10px] bg-[#3563e9] text-white text-sm font-bold cursor-pointer"
            >
              إعادة تحميل الصفحة
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
