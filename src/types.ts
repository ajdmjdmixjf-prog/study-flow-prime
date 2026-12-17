export type SummaryStyle = 'comprehensive' | 'bullets' | 'definitions';

export type QuizDifficulty = 'easy' | 'medium' | 'advanced' | 'expert';

export interface SummarySection {
  heading: string;
  points: string[];
  highlight?: string;
}

export interface KeyTerm {
  term: string;
  definition: string;
}

export interface GeneratedSummary {
  id: string;
  createdAt: string;
  grade: string;
  term: string;
  subject: string;
  style: SummaryStyle;
  fileNames: string[];
  title: string;
  overview: string;
  sections: SummarySection[];
  keyTerms: KeyTerm[];
  studyTips: string[];
  plainText: string;
}

export interface ExamQuestionItem {
  question: string;
  options: string[];
  topic: string;
}

export interface GradedQuestionResult {
  question: string;
  options: string[];
  topic: string;
  selectedIndex: number | null;
  correctIndex: number;
  isCorrect: boolean;
  explanation: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  topic: string;
}

export interface RevisionFlashcard {
  front: string;
  back: string;
  topic: string;
}

export interface ExpectedQuestion {
  question: string;
  modelAnswer: string;
}

export interface RevisionPack {
  title: string;
  flashcards: RevisionFlashcard[];
  expectedQuestions: ExpectedQuestion[];
  checklist: string[];
}

export interface QuizAttempt {
  id: string;
  createdAt: string;
  grade: string;
  term: string;
  subject: string;
  score: number;
  total: number;
  percentage: number;
  difficulty: QuizDifficulty;
  levelLabel?: string;
  strengths?: string[];
  focusAreas?: string[];
  nextStepAdvice?: string;
}

export interface LevelEvaluation {
  levelLabel: string;
  strengths: string[];
  focusAreas: string[];
  nextStepAdvice: string;
}

export type TutorVoiceName = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export interface TutorMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  audioDataUrl?: string;
}

