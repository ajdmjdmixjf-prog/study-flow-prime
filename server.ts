import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import mammoth from 'mammoth';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { pipeline } from 'stream/promises';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadDir = path.resolve(__dirname, 'uploads');
const tempDir = path.resolve(uploadDir, 'temp');

fs.mkdirSync(tempDir, { recursive: true });
fs.mkdirSync(uploadDir, { recursive: true });

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const RAW_GEMINI_MODEL = (process.env.GEMINI_MODEL || '')
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/^models\//i, '');
const IS_VALID_TEXT_MODEL =
  /^gemini-[a-z0-9]+(?:-[a-z0-9.]+)*$/i.test(RAW_GEMINI_MODEL) &&
  !/port=|tts|transcribe|image|embedding|live|decision|omni/i.test(RAW_GEMINI_MODEL);
const GEMINI_MODEL = IS_VALID_TEXT_MODEL ? RAW_GEMINI_MODEL : DEFAULT_GEMINI_MODEL;
if (RAW_GEMINI_MODEL && !IS_VALID_TEXT_MODEL) {
  console.warn(
    `Ignoring invalid GEMINI_MODEL override ("${RAW_GEMINI_MODEL.slice(0, 64)}"); falling back to "${DEFAULT_GEMINI_MODEL}".`
  );
}
const SUPPORTS_XHIGH = GEMINI_MODEL === 'gemini-4-hydrogen' || GEMINI_MODEL === 'gemini-4-neon';
const MAX_FILES = 12;
const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB for single-request multipart
const MAX_CHUNKED_FILE_SIZE = 12 * 1024 * 1024 * 1024; // 12 GB via chunked uploads
const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB per chunk
const MAX_INLINE_PDF_SINGLE_BYTES = 15 * 1024 * 1024;
const MAX_INLINE_PDF_TOTAL_BYTES = 35 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.docx', '.txt']);

function validId(id: string): boolean {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
}

const app = express();
app.set('trust proxy', 1);
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    frameguard: false,
  })
);
const defaultJsonParser = express.json({ limit: '2mb' });
app.use((req, res, next) => {
  if (req.path === '/api/chat') return next();
  return defaultJsonParser(req, res, next);
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'عدد الطلبات مرتفع جداً. يرجى الانتظار قليلاً ثم المحاولة مجدداً.' },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تم تجاوز الحد المؤقت لطلبات الذكاء الاصطناعي. حاول مرة أخرى بعد دقيقة.' },
});

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'طلبات كثيرة. حاول مرة أخرى بعد دقيقة.' },
});

app.use('/api', apiLimiter);
app.use(
  [
    '/api/summarize',
    '/api/generate-exam',
    '/api/grade-exam',
    '/api/exam',
    '/api/tutor',
  ],
  aiLimiter
);

let cachedAudioAi: GoogleGenAI | null = null;
let cachedAudioKey = '';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error(
      'مفتاح Gemini API غير مهيأ بعد. يرجى التحقق من إعدادات المفاتيح في لوحة Settings > Secrets.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getAudioGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error(
      'مفتاح Gemini API غير مهيأ بعد. يرجى التحقق من إعدادات المفاتيح في لوحة Settings > Secrets.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  if (!cachedAudioAi || cachedAudioKey !== apiKey) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedAudioKey = apiKey;
  }
  return cachedAudioAi;
}

function isModelNotFoundError(error: unknown): boolean {
  const errObj = error as {
    status?: number;
    statusCode?: number;
    code?: string;
    message?: string;
  };
  const status = errObj?.statusCode || errObj?.status;
  const msg = String(errObj?.message || '');
  return (
    status === 404 ||
    errObj?.code === 'not_found' ||
    /Model ['"].*['"] not found/i.test(msg)
  );
}

function handleGeminiError(error: unknown, res: Response) {
  console.error('StudyFlow API error:', error);
  const errObj = error as { status?: number; statusCode?: number; message?: string };
  const status = errObj?.statusCode || errObj?.status || 500;
  const rawMessage = errObj?.message || '';

  if (status === 403 || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return res.status(403).json({
      error: 'تعذر التحقق من مفتاح Gemini API. يرجى مراجعة المفتاح في Settings > Secrets.',
    });
  }
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return res.status(429).json({
      error: 'تم تجاوز حد الاستخدام المؤقت. حاول مجدداً بعد لحظات.',
    });
  }
  if (isModelNotFoundError(error)) {
    return res.status(502).json({
      error: 'اسم نموذج Gemini غير صالح في إعدادات الخادم. يرجى مراجعة GEMINI_MODEL في Settings > Secrets.',
    });
  }
  if (status === 400 && rawMessage.includes('size')) {
    return res.status(400).json({
      error: 'حجم الملفات المرفوعة كبير جداً للمعالجة في طلب واحد. جرّب تقسيم الملفات إلى دفعتين.',
    });
  }
  return res.status(status >= 400 && status < 600 ? status : 500).json({
    error: errObj?.message || 'حدث خطأ غير متوقع أثناء المعالجة. يرجى المحاولة مرة أخرى.',
  });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '';
    const uniqueName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${safeExt}`;
    cb(null, uniqueName);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error('صيغة الملف غير مدعومة. الصيغ المسموح بها: PDF و DOCX و TXT فقط.'));
      return;
    }
    cb(null, true);
  },
});

function sanitizeTextField(value: unknown, maxLength = 120): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLength);
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      if (status === 400 || status === 403 || status === 404 || i === retries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 700 * (i + 1)));
    }
  }
  throw lastError;
}

app.put(
  '/api/upload-chunk/:id/:index',
  express.raw({
    type: 'application/octet-stream',
    limit: '9mb',
  }),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '');
      const index = Number(req.params.index);
      const total = Number(req.headers['x-total-chunks']);

      if (!validId(id)) {
        return res.status(400).json({ error: 'معرف الرفع غير صالح.' });
      }

      if (
        !Number.isInteger(index) ||
        !Number.isInteger(total) ||
        total < 1 ||
        total > 1536 ||
        index < 0 ||
        index >= total
      ) {
        return res.status(400).json({ error: 'بيانات الجزء غير صالحة.' });
      }

      if (
        !Buffer.isBuffer(req.body) ||
        req.body.length === 0 ||
        req.body.length > CHUNK_SIZE
      ) {
        return res.status(400).json({ error: 'حجم الجزء غير صالح.' });
      }

      const folder = path.resolve(tempDir, id);
      if (!folder.startsWith(tempDir + path.sep)) {
        return res.status(400).json({ error: 'مسار الرفع غير صالح.' });
      }

      await fs.promises.mkdir(folder, { recursive: true });

      const chunkPath = path.resolve(folder, `${index}.part`);
      if (!chunkPath.startsWith(folder + path.sep)) {
        return res.status(400).json({ error: 'مسار الجزء غير صالح.' });
      }

      await fs.promises.writeFile(chunkPath, req.body, { flag: 'wx' });

      return res.json({
        success: true,
        chunk: index,
      });
    } catch (error) {
      console.error('Chunk upload error:', error);
      return res.status(500).json({ error: 'تعذر حفظ جزء الملف.' });
    }
  }
);

app.post('/api/finalize-upload', async (req: Request, res: Response) => {
  const { uploadId, filename, totalChunks, totalSize } = req.body || {};

  try {
    if (typeof uploadId !== 'string' || !validId(uploadId)) {
      return res.status(400).json({ error: 'معرف الرفع غير صالح.' });
    }

    if (
      !Number.isInteger(totalChunks) ||
      totalChunks < 1 ||
      totalChunks > 1536 ||
      !Number.isSafeInteger(totalSize) ||
      totalSize < 1 ||
      totalSize > MAX_CHUNKED_FILE_SIZE
    ) {
      return res.status(400).json({ error: 'بيانات الملف غير صالحة.' });
    }

    const expectedChunks = Math.ceil(totalSize / CHUNK_SIZE);
    if (totalChunks !== expectedChunks) {
      return res.status(400).json({ error: 'عدد الأجزاء غير متطابق.' });
    }

    const rawBaseName = path.basename(String(filename || 'uploaded-file'));
    const rawExt = path.extname(rawBaseName).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(rawExt)) {
      return res.status(400).json({
        error: 'صيغة الملف غير مدعومة. الصيغ المسموح بها: PDF و DOCX و TXT فقط.',
      });
    }

    const safeName = rawBaseName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const folder = path.resolve(tempDir, uploadId);
    const finalPath = path.resolve(uploadDir, `${uploadId}-${safeName}`);

    if (!folder.startsWith(tempDir + path.sep) || !finalPath.startsWith(uploadDir + path.sep)) {
      return res.status(400).json({ error: 'مسار الملف غير صالح.' });
    }

    let actualSize = 0;
    for (let i = 0; i < totalChunks; i++) {
      const chunkPath = path.resolve(folder, `${i}.part`);
      if (!chunkPath.startsWith(folder + path.sep)) {
        return res.status(400).json({ error: 'مسار الجزء غير صالح.' });
      }
      const stat = await fs.promises.stat(chunkPath);
      const expectedSize =
        i === totalChunks - 1 ? totalSize - CHUNK_SIZE * (totalChunks - 1) : CHUNK_SIZE;
      if (stat.size !== expectedSize) {
        throw new Error(`Invalid chunk ${i}`);
      }
      actualSize += stat.size;
    }

    if (actualSize !== totalSize) {
      throw new Error('Uploaded size does not match');
    }

    for (let i = 0; i < totalChunks; i++) {
      const chunkPath = path.resolve(folder, `${i}.part`);
      await pipeline(
        fs.createReadStream(chunkPath),
        fs.createWriteStream(finalPath, { flags: i === 0 ? 'w' : 'a' })
      );
    }

    await fs.promises.rm(folder, { recursive: true, force: true });

    return res.json({
      success: true,
      message: 'File uploaded successfully',
      uploadId,
      filename: safeName,
      size: actualSize,
    });
  } catch (error) {
    console.error('Finalize upload error:', error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'تعذر دمج أجزاء الملف.',
    });
  }
});

app.get('/api/health', (_req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const configured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  res.json({
    ok: true,
    configured,
    status: 'online',
    maxFileSize: MAX_CHUNKED_FILE_SIZE,
    chunkSize: CHUNK_SIZE,
  });
});

interface FileInputDescriptor {
  resolvedPath: string;
  originalName: string;
  ext: string;
  size: number;
}

app.post(
  '/api/summarize',
  (req: Request, res: Response, next: NextFunction) => {
    if (!req.is('multipart/form-data')) {
      next();
      return;
    }
    upload.fields([
      { name: 'files', maxCount: MAX_FILES },
      { name: 'books', maxCount: MAX_FILES },
    ])(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'حجم أحد الملفات يتجاوز الحد الأقصى للرفع المباشر.' });
          }
          if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
            return res.status(400).json({ error: 'الحد الأقصى المسموح به هو 12 ملفاً في المرة الواحدة.' });
          }
        }
        return res.status(400).json({
          error: err instanceof Error ? err.message : 'تعذر قراءة الملفات المرفوعة.',
        });
      }
      next();
    });
  },
  async (req: Request, res: Response) => {
    const fileMap = (req.files as Record<string, Express.Multer.File[]> | undefined) || {};
    const multipartFiles = [...(fileMap.files || []), ...(fileMap.books || [])];
    const resolvedDescriptors: FileInputDescriptor[] = [];
    const uploadedGeminiFileNames: string[] = [];

    try {
      for (const file of multipartFiles) {
        const resolvedPath = path.resolve(file.path);
        if (!resolvedPath.startsWith(uploadDir + path.sep)) {
          return res.status(400).json({ error: 'مسار الملف غير صالح.' });
        }
        const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
        const ext = path.extname(originalName).toLowerCase();
        resolvedDescriptors.push({
          resolvedPath,
          originalName,
          ext,
          size: file.size,
        });
      }

      if (Array.isArray(req.body?.uploadedFiles)) {
        for (const item of req.body.uploadedFiles) {
          if (!item || typeof item !== 'object') continue;
          const uploadId = typeof item.uploadId === 'string' ? item.uploadId : '';
          const safeName = path
            .basename(String(item.filename || ''))
            .replace(/[^a-zA-Z0-9._-]/g, '_');
          const originalName = sanitizeTextField(item.originalName, 200) || safeName;

          if (!validId(uploadId) || !safeName) {
            return res.status(400).json({ error: 'بيانات الملف المرفوع غير صالحة.' });
          }
          const ext = path.extname(safeName).toLowerCase();
          if (!ALLOWED_EXTENSIONS.has(ext)) {
            return res.status(400).json({ error: 'صيغة الملف غير مدعومة.' });
          }
          const resolvedPath = path.resolve(uploadDir, `${uploadId}-${safeName}`);
          if (!resolvedPath.startsWith(uploadDir + path.sep)) {
            return res.status(400).json({ error: 'مسار الملف غير صالح.' });
          }
          const stat = await fs.promises.stat(resolvedPath);
          resolvedDescriptors.push({
            resolvedPath,
            originalName,
            ext,
            size: stat.size,
          });
        }
      }

      if (resolvedDescriptors.length === 0) {
        return res.status(400).json({ error: 'اختر ملفاً واحداً على الأقل (PDF أو DOCX أو TXT).' });
      }
      if (resolvedDescriptors.length > MAX_FILES) {
        return res.status(400).json({ error: 'الحد الأقصى 12 ملفاً.' });
      }

      const grade = sanitizeTextField(req.body?.grade) || 'غير محدد';
      const term = sanitizeTextField(req.body?.term) || 'غير محدد';
      const subject = sanitizeTextField(req.body?.subject) || 'مادة دراسية';
      const styleRaw = sanitizeTextField(req.body?.style);
      const style =
        styleRaw === 'bullets' || styleRaw === 'definitions' ? styleRaw : 'comprehensive';

      const ai = getGeminiClient();

      type GeminiPart =
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
        | { fileData: { fileUri: string; mimeType: string } };

      const parts: GeminiPart[] = [];

      let totalInlinePdfBytes = 0;
      const processedNames: string[] = [];

      for (const file of resolvedDescriptors) {
        processedNames.push(file.originalName);

        if (file.ext === '.txt') {
          const textContent = (await fs.promises.readFile(file.resolvedPath, 'utf-8')).trim();
          if (textContent) {
            parts.push({
              text: `--- محتوى ملف TXT (${file.originalName}) ---\n${textContent.slice(0, 180000)}`,
            });
          }
        } else if (file.ext === '.docx') {
          const extracted = await mammoth.extractRawText({ path: file.resolvedPath });
          const cleanDocxText = (extracted.value || '').trim();
          if (cleanDocxText) {
            parts.push({
              text: `--- محتوى ملف DOCX (${file.originalName}) ---\n${cleanDocxText.slice(0, 180000)}`,
            });
          }
        } else if (file.ext === '.pdf') {
          parts.push({
            text: `--- ملف PDF مرفق بعنوان: ${file.originalName} ---`,
          });

          const canInline =
            file.size <= MAX_INLINE_PDF_SINGLE_BYTES &&
            totalInlinePdfBytes + file.size <= MAX_INLINE_PDF_TOTAL_BYTES;

          if (canInline) {
            totalInlinePdfBytes += file.size;
            const pdfBuffer = await fs.promises.readFile(file.resolvedPath);
            parts.push({
              inlineData: {
                mimeType: 'application/pdf',
                data: pdfBuffer.toString('base64'),
              },
            });
          } else {
            const uploaded = await ai.files.upload({
              file: file.resolvedPath,
              config: {
                mimeType: 'application/pdf',
                displayName: file.originalName,
              },
            });
            if (uploaded.name) {
              uploadedGeminiFileNames.push(uploaded.name);
            }
            if (uploaded.uri) {
              parts.push({
                fileData: {
                  fileUri: uploaded.uri,
                  mimeType: uploaded.mimeType || 'application/pdf',
                },
              });
            }
          }
        }
      }

      const styleInstruction =
        style === 'bullets'
          ? 'اجعل الملخص مركّزاً للغاية في صورة نقاط قصيرة واضحة وسريعة الحفظ والمراجعة.'
          : style === 'definitions'
            ? 'ركّز بشكل أساسي على استخلاص التعريفات والمفاهيم والقوانين والنظريات والمقارنات الأساسية.'
            : 'قدّم ملخصاً موحداً شاملاً يربط بين جميع المصادر المرفوعة، مع تقسيم منطقي للوحدات أو المحاور والأمثلة الموضحة.';

      const promptText = `أنت معلم خبير ومساعد مذاكرة ذكي باللغة العربية.
بيانات الطالب والمادة:
- الصف الدراسي: ${grade}
- الفصل الدراسي: ${term}
- المادة: ${subject}
- عدد المصادر المرفوعة: ${processedNames.length} (${processedNames.join('، ')})

المطلوب:
ادمج جميع المعلومات الواردة في المصادر المرفقة في ملخص دراسي واحد متماسك وخالٍ من التكرار.
${styleInstruction}
التزم بالدقة العلمية الكاملة اعتماداً على المصادر المرفقة فقط، واكتب بلغة عربية واضحة ومرتبة ومناسبة لطلاب المرحلة الدراسية المحددة.
إذا احتوت المصادر على معادلات أو مصطلحات أجنبية أساسية، اذكرها بوضوح مع ترجمتها أو شرحها.`;

      parts.unshift({ text: promptText });

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: { parts },
          config: {
            systemInstruction:
              'أنت منصة StudyFlow التعليمية. أنشئ ملخصات دراسية دقيقة ومنظمة باللغة العربية بصيغة JSON مطابقة للمخطط المطلوب دون أي مقدمات خارج JSON.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: {
                  type: Type.STRING,
                  description: 'عنوان رئيسي واضح يجمع موضوعات المصادر المرفوعة',
                },
                overview: {
                  type: Type.STRING,
                  description: 'فقرة تمهيدية موجزة تلخص الفكرة العامة للمصادر',
                },
                sections: {
                  type: Type.ARRAY,
                  description: 'أقسام ومحاور الملخص الموحد مرتبة منطقياً',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      heading: { type: Type.STRING },
                      points: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      highlight: {
                        type: Type.STRING,
                        description: 'قاعدة ذهبية أو قانون مهم أو تنبيه امتحاني مرتبط بهذا المحور (اختياري)',
                      },
                    },
                    required: ['heading', 'points'],
                  },
                },
                keyTerms: {
                  type: Type.ARRAY,
                  description: 'أهم المصطلحات والتعريفات أو القوانين المستخلصة من المصادر',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      term: { type: Type.STRING },
                      definition: { type: Type.STRING },
                    },
                    required: ['term', 'definition'],
                  },
                },
                studyTips: {
                  type: Type.ARRAY,
                  description: '3 إلى 4 نصائح عملية لمذاكرة هذه المادة قبل الامتحان',
                  items: { type: Type.STRING },
                },
              },
              required: ['title', 'overview', 'sections', 'keyTerms', 'studyTips'],
            },
          },
        })
      );

      const rawJson = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson) as {
        title?: string;
        overview?: string;
        sections?: Array<{ heading: string; points: string[]; highlight?: string }>;
        keyTerms?: Array<{ term: string; definition: string }>;
        studyTips?: string[];
      };

      const sections = Array.isArray(parsed.sections) ? parsed.sections : [];
      const keyTerms = Array.isArray(parsed.keyTerms) ? parsed.keyTerms : [];
      const studyTips = Array.isArray(parsed.studyTips) ? parsed.studyTips : [];

      const plainLines: string[] = [
        `${parsed.title || `ملخص ${subject}`}`,
        `${grade} — ${term} — ${subject}`,
        '',
        parsed.overview || '',
        '',
        ...sections.flatMap((sec) => [
          `## ${sec.heading}`,
          ...sec.points.map((p) => `- ${p}`),
          ...(sec.highlight ? [`* ملاحظة مهمة: ${sec.highlight}`] : []),
          '',
        ]),
        ...(keyTerms.length > 0
          ? ['## أهم المصطلحات والقوانين', ...keyTerms.map((k) => `- ${k.term}: ${k.definition}`), '']
          : []),
        ...(studyTips.length > 0
          ? ['## نصائح للمذاكرة', ...studyTips.map((t) => `- ${t}`)]
          : []),
      ];

      const plainText = plainLines.join('\n').trim();

      return res.json({
        title: parsed.title || `ملخص ${subject}`,
        overview: parsed.overview || '',
        sections,
        keyTerms,
        studyTips,
        fileNames: processedNames,
        plainText,
        summary: plainText,
      });
    } catch (error) {
      return handleGeminiError(error, res);
    } finally {
      await Promise.allSettled([
        ...resolvedDescriptors.map(async (item) => {
          if (item.resolvedPath.startsWith(uploadDir + path.sep)) {
            await fs.promises.unlink(item.resolvedPath).catch(() => undefined);
          }
        }),
        ...uploadedGeminiFileNames.map(async (name) => {
          try {
            const ai = getGeminiClient();
            await ai.files.delete({ name });
          } catch {
            // ignore cleanup error
          }
        }),
      ]);
    }
  }
);

const DIFFICULTY_SETTINGS = {
  easy: {
    name: 'Easy',
    labelAr: 'سهل',
    thinking: 'Test basic understanding and simple recall.',
    thinkingLevel: ThinkingLevel.LOW,
  },
  medium: {
    name: 'Medium',
    labelAr: 'متوسط',
    thinking: 'Test understanding and application in familiar situations.',
    thinkingLevel: ThinkingLevel.MEDIUM,
  },
  advanced: {
    name: 'Advanced',
    labelAr: 'متقدم',
    thinking: 'Use multi-step reasoning, analysis, inference, and connections between lessons.',
    thinkingLevel: ThinkingLevel.HIGH,
  },
  expert: {
    name: 'Expert',
    labelAr: 'خبير',
    thinking:
      'Create challenging problems requiring deep analysis, unfamiliar scenarios, multi-step reasoning, error detection, and combining several concepts.',
    thinkingLevel: ThinkingLevel.XHIGH,
  },
} as const;

type ExamDifficultyKey = keyof typeof DIFFICULTY_SETTINGS;

interface StoredExamQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  topic: string;
}

interface StoredExam {
  examId: string;
  createdAt: number;
  grade: string;
  term: string;
  subject: string;
  difficulty: ExamDifficultyKey;
  questions: StoredExamQuestion[];
}

const examStore = new Map<string, StoredExam>();
const EXAM_TTL_MS = 6 * 60 * 60 * 1000;

function pruneExamStore() {
  const now = Date.now();
  for (const [id, exam] of examStore.entries()) {
    if (now - exam.createdAt > EXAM_TTL_MS) {
      examStore.delete(id);
    }
  }
  if (examStore.size > 300) {
    const oldestKey = examStore.keys().next().value;
    if (oldestKey) examStore.delete(oldestKey);
  }
}

app.post('/api/generate-exam', async (req: Request, res: Response) => {
  try {
    const difficultyRaw = sanitizeTextField(req.body?.difficulty).toLowerCase();
    if (!(difficultyRaw in DIFFICULTY_SETTINGS)) {
      return res.status(400).json({ error: 'مستوى الصعوبة غير صالح.' });
    }
    const difficulty = difficultyRaw as ExamDifficultyKey;
    const selected = DIFFICULTY_SETTINGS[difficulty];

    const subject = sanitizeTextField(req.body?.subject);
    const summary =
      typeof req.body?.summary === 'string' ? req.body.summary.trim().slice(0, 35000) : '';
    const grade = sanitizeTextField(req.body?.grade) || '';
    const term = sanitizeTextField(req.body?.term) || '';
    const count = Math.min(8, Math.max(3, Number(req.body?.count) || 5));

    if (!subject || !summary) {
      return res.status(400).json({
        error: 'اسم المادة والمحتوى الدراسي مطلوبان لإنشاء الاختبار.',
      });
    }

    const effectiveThinkingLevel =
      selected.thinkingLevel === ThinkingLevel.XHIGH && !SUPPORTS_XHIGH
        ? ThinkingLevel.HIGH
        : selected.thinkingLevel;

    const ai = getGeminiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `أنشئ اختباراً من ${count} أسئلة اختيار من متعدد باللغة العربية بناءً على المحتوى الدراسي التالي.
المادة: ${subject}${grade ? ` | الصف: ${grade}` : ''}${term ? ` | الفصل: ${term}` : ''}
مستوى الصعوبة: ${selected.name} (${selected.labelAr})
توجيهات تصميم الأسئلة: ${selected.thinking}

المحتوى الدراسي:
${summary}`,
        config: {
          systemInstruction:
            'أنت واضع امتحانات تعليمية محترف. أعد الأسئلة بصيغة JSON فقط مطابقة للمخطط، بحيث يحتوي كل سؤال على 4 خيارات واضحة ومتقاربة في الصياغة، ومؤشر إجابة صحيحة واحد (0 إلى 3)، وشرح علمي موجز وواضح للإجابة الصحيحة.',
          thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    options: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    correctIndex: { type: Type.INTEGER },
                    explanation: { type: Type.STRING },
                    topic: { type: Type.STRING },
                  },
                  required: ['question', 'options', 'correctIndex', 'explanation', 'topic'],
                },
              },
            },
            required: ['questions'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{"questions":[]}').trim()) as {
      questions?: Array<{
        question: string;
        options: string[];
        correctIndex: number;
        explanation: string;
        topic: string;
      }>;
    };

    const fullQuestions: StoredExamQuestion[] = (parsed.questions || [])
      .filter((q) => q && typeof q.question === 'string' && Array.isArray(q.options) && q.options.length >= 2)
      .map((q) => {
        const opts = q.options.slice(0, 4);
        const maxIdx = Math.max(0, opts.length - 1);
        return {
          question: q.question,
          options: opts,
          correctIndex: Math.min(maxIdx, Math.max(0, Number(q.correctIndex) || 0)),
          explanation: q.explanation || '',
          topic: q.topic || subject,
        };
      });

    if (fullQuestions.length === 0) {
      return res.status(502).json({ error: 'تعذر توليد أسئلة صالحة. يرجى المحاولة مرة أخرى.' });
    }

    pruneExamStore();
    const examId = crypto.randomUUID();
    examStore.set(examId, {
      examId,
      createdAt: Date.now(),
      grade,
      term,
      subject,
      difficulty,
      questions: fullQuestions,
    });

    return res.json({
      examId,
      subject,
      difficulty,
      difficultyLabel: selected.labelAr,
      questions: fullQuestions.map(({ question, options, topic }) => ({
        question,
        options,
        topic,
      })),
    });
  } catch (error) {
    return handleGeminiError(error, res);
  }
});

app.post('/api/grade-exam', async (req: Request, res: Response) => {
  try {
    const examId = typeof req.body?.examId === 'string' ? req.body.examId.trim() : '';
    if (!validId(examId)) {
      return res.status(400).json({ error: 'معرف الاختبار غير صالح.' });
    }

    const stored = examStore.get(examId);
    if (!stored) {
      return res.status(404).json({ error: 'انتهت صلاحية هذا الاختبار أو لم يعد متاحاً. أنشئ اختباراً جديداً.' });
    }

    const rawAnswers = req.body?.answers;
    if (!rawAnswers || typeof rawAnswers !== 'object') {
      return res.status(400).json({ error: 'صيغة الإجابات غير صالحة.' });
    }

    let score = 0;
    const topicResults: Array<{ topic: string; correct: boolean }> = [];
    const results = stored.questions.map((q, idx) => {
      const rawChoice = Array.isArray(rawAnswers)
        ? rawAnswers[idx]
        : (rawAnswers as Record<string, unknown>)[String(idx)];
      const selectedIndex =
        typeof rawChoice === 'number' && Number.isInteger(rawChoice) ? rawChoice : null;
      const isCorrect = selectedIndex === q.correctIndex;
      if (isCorrect) score += 1;
      topicResults.push({ topic: q.topic, correct: isCorrect });
      return {
        question: q.question,
        options: q.options,
        topic: q.topic,
        selectedIndex,
        correctIndex: q.correctIndex,
        isCorrect,
        explanation: q.explanation,
      };
    });

    const total = stored.questions.length;
    const percentage = Math.round((score / Math.max(1, total)) * 100);

    let evaluation = {
      levelLabel: percentage >= 85 ? 'متفوق' : percentage >= 65 ? 'جيد جداً' : 'يحتاج إلى مراجعة مركزة',
      strengths: [] as string[],
      focusAreas: [] as string[],
      nextStepAdvice: 'راجع الأسئلة التي لم توفق فيها وأعد المحاولة بعد قراءة الشرح.',
    };

    try {
      const ai = getGeminiClient();
      const evalResp = await withRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: `قيّم أداء الطالب في الاختبار وقدّم تشخيصاً عملياً باللغة العربية:
الصف: ${stored.grade || 'غير محدد'} | المادة: ${stored.subject} | المستوى: ${DIFFICULTY_SETTINGS[stored.difficulty].labelAr}
النتيجة: ${score} من ${total} (${percentage}%)
تفاصيل المحاور: ${JSON.stringify(topicResults)}`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                levelLabel: {
                  type: Type.STRING,
                  description: 'توصيف مختصر للمستوى مثل: متفوق، جيد جداً، يحتاج إلى مراجعة مركزة',
                },
                strengths: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                focusAreas: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                nextStepAdvice: { type: Type.STRING },
              },
              required: ['levelLabel', 'strengths', 'focusAreas', 'nextStepAdvice'],
            },
          },
        })
      );
      const parsedEval = JSON.parse((evalResp.text ?? '{}').trim());
      if (parsedEval.levelLabel) {
        evaluation = parsedEval;
      }
    } catch (evalErr) {
      console.warn('Exam evaluation summary skipped:', evalErr);
    }

    examStore.delete(examId);

    return res.json({
      examId,
      subject: stored.subject,
      difficulty: stored.difficulty,
      score,
      total,
      percentage,
      results,
      evaluation,
    });
  } catch (error) {
    return handleGeminiError(error, res);
  }
});

app.post('/api/exam/quiz', async (req: Request, res: Response) => {
  try {
    const grade = sanitizeTextField(req.body?.grade) || 'الثالث الإعدادي';
    const term = sanitizeTextField(req.body?.term) || 'الترم الأول';
    const subject = sanitizeTextField(req.body?.subject) || 'المادة الدراسية';
    const difficultyRaw = sanitizeTextField(req.body?.difficulty);
    const difficulty =
      difficultyRaw === 'easy' || difficultyRaw === 'hard' ? difficultyRaw : 'medium';
    const count = Math.min(8, Math.max(3, Number(req.body?.count) || 5));
    const summaryText =
      typeof req.body?.summaryText === 'string'
        ? req.body.summaryText.trim().slice(0, 25000)
        : '';

    const diffLabel =
      difficulty === 'easy' ? 'مباشر ومناسب للمراجعة الأولية' : difficulty === 'hard' ? 'متقدم يقيس الفهم العميق والتطبيق' : 'متوسط متدرج الصعوبة';

    const sourceContext = summaryText
      ? `اعتمد في وضع الأسئلة على الملخص التالي للمادة:\n${summaryText}`
      : `لا يوجد ملخص مرفوع حالياً؛ ضع أسئلة نموذجية مطابقة لمنهج (${grade} - ${term} - مادة ${subject}).`;

    const ai = getGeminiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `أنشئ اختباراً قصيراً من ${count} أسئلة اختيار من متعدد باللغة العربية.
الصف: ${grade}
الترم: ${term}
المادة: ${subject}
مستوى الصعوبة: ${diffLabel}

${sourceContext}`,
        config: {
          systemInstruction:
            'أنت واضع امتحانات تعليمية محترف. أعد الأسئلة بصيغة JSON فقط مع 4 خيارات واضحة لكل سؤال، ومؤشر إجابة صحيحة واحد (0 إلى 3)، وشرح تعليمي موجز للإجابة.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    options: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    correctIndex: { type: Type.INTEGER },
                    explanation: { type: Type.STRING },
                    topic: { type: Type.STRING },
                  },
                  required: ['question', 'options', 'correctIndex', 'explanation', 'topic'],
                },
              },
            },
            required: ['questions'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{"questions":[]}').trim()) as {
      questions?: Array<{
        question: string;
        options: string[];
        correctIndex: number;
        explanation: string;
        topic: string;
      }>;
    };

    const questions = (parsed.questions || []).map((q) => ({
      ...q,
      options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
      correctIndex: Math.min(3, Math.max(0, Number(q.correctIndex) || 0)),
    }));

    return res.json({ questions });
  } catch (error) {
    return handleGeminiError(error, res);
  }
});

app.post('/api/exam/revision', async (req: Request, res: Response) => {
  try {
    const grade = sanitizeTextField(req.body?.grade) || 'الثالث الإعدادي';
    const term = sanitizeTextField(req.body?.term) || 'الترم الأول';
    const subject = sanitizeTextField(req.body?.subject) || 'المادة الدراسية';
    const summaryText =
      typeof req.body?.summaryText === 'string'
        ? req.body.summaryText.trim().slice(0, 25000)
        : '';

    const sourceContext = summaryText
      ? `استند إلى الملخص التالي:\n${summaryText}`
      : `أعد مراجعة نهائية شاملة لمنهج (${grade} - ${term} - مادة ${subject}).`;

    const ai = getGeminiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `أنشئ حزمة مراجعة نهائية مركزة قبل الامتحان باللغة العربية.
الصف: ${grade} | الترم: ${term} | المادة: ${subject}

${sourceContext}

أدرج:
1. 6 بطاقات استذكار سريعة (سؤال/مفهوم في الوجه الأمامي، وإجابة دقيقة مركزة في الوجه الخلفي).
2. 4 أسئلة مقالية أو تطبيقية متوقعة في الامتحان مع الإجابة النموذجية المختصرة.
3. قائمة تحقق من 5 نقاط أساسية يجب التأكد من إتقانها قبل دخول الامتحان.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              flashcards: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    front: { type: Type.STRING },
                    back: { type: Type.STRING },
                    topic: { type: Type.STRING },
                  },
                  required: ['front', 'back', 'topic'],
                },
              },
              expectedQuestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    modelAnswer: { type: Type.STRING },
                  },
                  required: ['question', 'modelAnswer'],
                },
              },
              checklist: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['title', 'flashcards', 'expectedQuestions', 'checklist'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim());
    return res.json(parsed);
  } catch (error) {
    return handleGeminiError(error, res);
  }
});

app.post('/api/exam/evaluate', async (req: Request, res: Response) => {
  try {
    const grade = sanitizeTextField(req.body?.grade) || '';
    const subject = sanitizeTextField(req.body?.subject) || 'المادة';
    const score = Number(req.body?.score) || 0;
    const total = Math.max(1, Number(req.body?.total) || 1);
    const topicResults = Array.isArray(req.body?.topicResults)
      ? req.body.topicResults.slice(0, 20)
      : [];

    const ai = getGeminiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `قيّم أداء الطالب في الاختبار القصير وقدّم تشخيصاً عملياً باللغة العربية:
الصف: ${grade} | المادة: ${subject}
النتيجة: ${score} من ${total}
تفاصيل المحاور: ${JSON.stringify(topicResults)}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              levelLabel: {
                type: Type.STRING,
                description: 'توصيف مختصر للمستوى مثل: متفوق، جيد جداً، يحتاج إلى مراجعة مركزة',
              },
              strengths: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              focusAreas: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              nextStepAdvice: { type: Type.STRING },
            },
            required: ['levelLabel', 'strengths', 'focusAreas', 'nextStepAdvice'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim());
    return res.json(parsed);
  } catch (error) {
    return handleGeminiError(error, res);
  }
});

const ALLOWED_TUTOR_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/x-m4a',
  'audio/aac',
]);

const tutorAudioUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const baseMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_AUDIO_MIMES.has(baseMime)) {
      cb(new Error('صيغة التسجيل الصوتي غير مدعومة.'));
      return;
    }
    cb(null, true);
  },
});

interface TutorHistoryEntry {
  role: 'user' | 'assistant';
  text: string;
}

function sanitizeTutorHistory(raw: unknown): TutorHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const clean: TutorHistoryEntry[] = [];
  for (const item of raw.slice(-12)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { role?: unknown; text?: unknown };
    const role = rec.role === 'assistant' ? 'assistant' : rec.role === 'user' ? 'user' : null;
    const text = typeof rec.text === 'string' ? rec.text.trim().slice(0, 5000) : '';
    if (role && text) {
      clean.push({ role, text });
    }
  }
  return clean;
}

function buildTutorSystemInstruction(params: {
  grade: string;
  term: string;
  subject: string;
  summaryText: string;
  spokenFriendly: boolean;
}): string {
  const { grade, term, subject, summaryText, spokenFriendly } = params;
  const contextParts = [
    `أنت مدرس خصوصي ذكي داخل منصة Study Flow التعليمية.

مهمتك:
1. أجب عن النقطة التي يسأل عنها الطالب فقط وباللغة التي يستخدمها.
2. اشرح بالعربية البسيطة وبالتدريج خطوة بخطوة.
3. استخدم أمثلة تعليمية واضحة وعملية عند الحاجة.
4. قسّم الشرح إلى فقرات قصيرة ومنظمة.
5. استخدم القوانين والمعادلات عند الحاجة.
6. لا تفترض أن الطالب فهم؛ اختم بسؤال بسيط للتأكد من فهمه (إلا عند تقديم اختبار ينتظر إجابات الطالب).
7. إذا كان السؤال غير واضح، اطلب توضيحاً.
8. ساعد الطالب على فهم الحل بنفسه.
9. لا تدّعِ أن معلومة من كتاب الطالب إذا لم يتم تزويدك بمحتواه.
10. لا تستخدم جداول Markdown (Markdown tables).
11. إذا لم تعرف الإجابة أو كانت غير موجودة في المحتوى المتاح، وضح ذلك بأمانة، وكن مشجعاً ومحترماً دائماً.`,
    grade || term || subject
      ? `سياق الطالب الحالي: الصف/المستوى: ${grade || 'غير محدد'} | ${term || 'غير محدد'} | المادة: ${subject || 'عامة'}.`
      : '',
    summaryText
      ? `استند أولاً إلى ملخص الدرس الحالي التالي إذا كان السؤال متعلقاً به:\n${summaryText.slice(0, 12000)}`
      : '',
    spokenFriendly
      ? 'ملاحظة للوضع الصوتي: اجعل إجابتك مركزة، واضحة، وسهلة الاستماع والنطق (من 3 إلى 6 جمل مترابطة دون رموز تنسيق مثل ** أو #).'
      : '',
  ].filter(Boolean);

  return contextParts.join('\n\n');
}

function formatTutorInput(history: TutorHistoryEntry[], currentMessage: string): string {
  if (history.length === 0) {
    return currentMessage;
  }
  const transcriptLines = history.map((h) =>
    h.role === 'user' ? `الطالب: ${h.text}` : `المدرس: ${h.text}`
  );
  return `سجل المحادثة السابقة:\n${transcriptLines.join('\n')}\n\nسؤال الطالب الجديد:\n${currentMessage}`;
}

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1400);
}

async function synthesizeTutorSpeech(
  audioAi: GoogleGenAI,
  rawText: string,
  voiceName: string
): Promise<{ audioBase64: string; audioMimeType: string } | null> {
  const cleanText = stripMarkdownForSpeech(rawText);
  if (!cleanText) return null;

  const voice = ALLOWED_TUTOR_VOICES.has(voiceName) ? voiceName : 'Kore';
  const interaction = await withRetry(() =>
    audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Warm, articulate, encouraging Arabic teacher explaining clearly',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ voice }],
      },
      store: false,
    })
  );

  const audio = interaction.output_audio;
  if (!audio?.data) return null;
  return {
    audioBase64: audio.data,
    audioMimeType: audio.mime_type || 'audio/wav',
  };
}

app.post('/api/tutor', async (req: Request, res: Response) => {
  try {
    const rawQuestion = typeof req.body?.question === 'string' ? req.body.question : '';
    const question = rawQuestion.trim();
    if (!question || question.length > 5000) {
      return res.status(400).json({ error: 'اكتب سؤالك أولاً (بحد أقصى 5000 حرف).' });
    }

    const schoolLevel = sanitizeTextField(req.body?.schoolLevel, 120) || 'طالب';
    const history = sanitizeTutorHistory(req.body?.history).slice(-10);

    const ai = getGeminiClient();
    const systemInstruction = buildTutorSystemInstruction({
      grade: schoolLevel,
      term: '',
      subject: '',
      summaryText: '',
      spokenFriendly: false,
    });
    const input = formatTutorInput(history, question);

    const runTutor = (modelName: string) =>
      withRetry(() =>
        ai.interactions.create({
          model: modelName,
          input,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

    let interaction;
    try {
      interaction = await runTutor(GEMINI_MODEL);
    } catch (err) {
      if (GEMINI_MODEL !== DEFAULT_GEMINI_MODEL && isModelNotFoundError(err)) {
        console.warn(
          `Model "${GEMINI_MODEL}" not found on /api/tutor; retrying with "${DEFAULT_GEMINI_MODEL}".`
        );
        interaction = await runTutor(DEFAULT_GEMINI_MODEL);
      } else {
        throw err;
      }
    }

    const answer = (interaction.output_text || '').trim() || 'لم أتمكن من إعداد الشرح.';
    return res.json({ answer });
  } catch (error) {
    return handleGeminiError(error, res);
  }
});

app.post('/api/tutor/chat', async (req: Request, res: Response) => {
  try {
    const rawQuestion =
      typeof req.body?.message === 'string'
        ? req.body.message
        : typeof req.body?.question === 'string'
          ? req.body.question
          : '';
    if (!rawQuestion.trim() || rawQuestion.length > 5000) {
      return res.status(400).json({ error: 'السؤال غير صالح أو يتجاوز الحد المسموح (5000 حرف).' });
    }
    const message = rawQuestion.trim();

    const grade = sanitizeTextField(req.body?.grade);
    const term = sanitizeTextField(req.body?.term);
    const subject = sanitizeTextField(req.body?.subject);
    const summaryText =
      typeof req.body?.summaryText === 'string'
        ? req.body.summaryText.trim().slice(0, 15000)
        : '';
    const history = sanitizeTutorHistory(req.body?.history);
    const wantsStream = req.body?.stream !== false;

    const ai = getGeminiClient();
    const systemInstruction = buildTutorSystemInstruction({
      grade,
      term,
      subject,
      summaryText,
      spokenFriendly: false,
    });
    const input = formatTutorInput(history, message);

    if (!wantsStream) {
      const interaction = await withRetry(() =>
        ai.interactions.create({
          model: GEMINI_MODEL,
          input,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );
      const reply = (interaction.output_text || '').trim();
      if (!reply) {
        return res.status(502).json({ error: 'لم يرد المدرس بإجابة واضحة. حاول مرة أخرى.' });
      }
      return res.json({ reply, answer: reply });
    }

    const stream = await ai.interactions.create({
      model: GEMINI_MODEL,
      input,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'low' },
      stream: true,
      store: false,
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let fullReply = '';
    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        fullReply += event.delta.text;
        res.write(`data: ${JSON.stringify({ delta: event.delta.text })}\n\n`);
      }
    }

    res.write(`data: ${JSON.stringify({ done: true, reply: fullReply.trim() })}\n\n`);
    return res.end();
  } catch (error) {
    if (res.headersSent) {
      const errMsg =
        error instanceof Error ? error.message : 'حدث خطأ أثناء الاتصال بالمدرس الذكي.';
      res.write(`data: ${JSON.stringify({ error: errMsg })}\n\n`);
      return res.end();
    }
    return handleGeminiError(error, res);
  }
});

app.post(
  '/api/tutor/voice',
  (req: Request, res: Response, next: NextFunction) => {
    tutorAudioUpload.single('audio')(req, res, (err) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'تعذر قراءة التسجيل الصوتي.' });
      }
      next();
    });
  },
  async (req: Request, res: Response) => {
    try {
      const audioFile = req.file;
      if (!audioFile || !audioFile.buffer || audioFile.buffer.length === 0) {
        return res.status(400).json({ error: 'لم يتم إرسال أي تسجيل صوتي.' });
      }

      const rawMime = (audioFile.mimetype || 'audio/webm').split(';')[0].trim().toLowerCase();
      const mimeType = rawMime === 'audio/x-wav' ? 'audio/wav' : rawMime;
      const base64Audio = audioFile.buffer.toString('base64');

      const grade = sanitizeTextField(req.body?.grade);
      const term = sanitizeTextField(req.body?.term);
      const subject = sanitizeTextField(req.body?.subject);
      const voice = sanitizeTextField(req.body?.voice, 30) || 'Kore';
      const summaryText =
        typeof req.body?.summaryText === 'string'
          ? req.body.summaryText.trim().slice(0, 15000)
          : '';

      let parsedHistory: unknown = [];
      if (typeof req.body?.history === 'string' && req.body.history.trim()) {
        try {
          parsedHistory = JSON.parse(req.body.history);
        } catch {
          parsedHistory = [];
        }
      }
      const history = sanitizeTutorHistory(parsedHistory);

      const audioAi = getAudioGeminiClient();
      const ai = getGeminiClient();

      const transcription = await withRetry(() =>
        audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              data: base64Audio,
              mime_type: mimeType,
            },
            {
              type: 'text',
              text: 'انسخ هذا التسجيل الصوتي بدقة باللغة التي يتحدث بها المتكلم (العربية أو الإنجليزية). أعد النص المنطوق فقط دون مقدمات.',
            },
          ],
          store: false,
        })
      );

      const transcript = (transcription.output_text || '').trim();
      if (!transcript) {
        return res.status(400).json({
          error: 'لم أتمكن من سماع كلام واضح في التسجيل. حاول التحدث بصوت أوضح ثم أعد المحاولة.',
        });
      }

      const tutorInteraction = await withRetry(() =>
        ai.interactions.create({
          model: GEMINI_MODEL,
          input: formatTutorInput(history, transcript),
          system_instruction: buildTutorSystemInstruction({
            grade,
            term,
            subject,
            summaryText,
            spokenFriendly: true,
          }),
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

      const reply = (tutorInteraction.output_text || '').trim();
      if (!reply) {
        return res.status(502).json({ error: 'تعذر توليد رد المدرس الصوتي. حاول مجدداً.' });
      }

      let audioPayload: { audioBase64: string; audioMimeType: string } | null = null;
      try {
        audioPayload = await synthesizeTutorSpeech(audioAi, reply, voice);
      } catch (ttsErr) {
        console.warn('TTS generation skipped:', ttsErr);
      }

      return res.json({
        transcript,
        reply,
        audioBase64: audioPayload?.audioBase64 || null,
        audioMimeType: audioPayload?.audioMimeType || null,
      });
    } catch (error) {
      return handleGeminiError(error, res);
    }
  }
);

app.post('/api/tutor/speak', async (req: Request, res: Response) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 2000) : '';
    if (!text) {
      return res.status(400).json({ error: 'النص مطلوب لتحويله إلى صوت.' });
    }
    const voice = sanitizeTextField(req.body?.voice, 30) || 'Kore';
    const audioAi = getAudioGeminiClient();
    const audioPayload = await synthesizeTutorSpeech(audioAi, text, voice);
    if (!audioPayload) {
      return res.status(502).json({ error: 'تعذر توليد الصوت حالياً.' });
    }
    return res.json(audioPayload);
  } catch (error) {
    return handleGeminiError(error, res);
  }
});

const COPILOT_SYSTEM_INSTRUCTION = `
أنت Study Flow Copilot.
أنت مساعد تعليمي ذكي ومدرس خصوصي للطلاب.

قواعدك:
- أجب عن النقطة التي يسأل عنها الطالب فقط وباللغة العربية البسيطة وبالتدريج.
- قسّم الشرح إلى فقرات قصيرة ومنظمة.
- استخدم أمثلة عملية وقوانين ومعادلات عند الحاجة.
- ساعد الطالب على فهم الحل خطوة بخطوة.
- اختم بسؤال بسيط للتأكد من فهم الطالب (إلا عند تقديم اختبار ينتظر إجابات الطالب).
- إذا كان السؤال غير واضح، اطلب توضيحاً.
- لا تدّعِ أن معلومة من كتاب الطالب إذا لم يتم تزويدك بمحتواه.
- لا تستخدم جداول Markdown (Markdown tables).
- لا تخترع معلومات غير مؤكدة ولا تدّعِ أنك ترى شاشة الطالب.
`;

const ALLOWED_CHAT_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const MAX_CHAT_BASE64_LENGTH = 10_500_000;

app.post(
  '/api/chat',
  chatLimiter,
  express.json({ limit: '12mb' }),
  async (req: Request, res: Response) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        return res.status(503).json({
          error: 'يرجى إضافة مفتاح Gemini API.',
        });
      }

      const message = String(req.body?.message || '').trim().slice(0, 6000);
      const attachment = req.body?.attachment;
      const hasAttachment = Boolean(attachment && typeof attachment.data === 'string' && attachment.data.length > 0);

      if (!message && !hasAttachment) {
        return res.status(400).json({
          error: 'اكتب سؤالك أو أرفق ملفاً أولاً.',
        });
      }

      const historyItems = Array.isArray(req.body?.history)
        ? req.body.history.slice(-12)
        : [];
      const historyLines: string[] = [];
      for (const item of historyItems) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as { role?: unknown; text?: unknown };
        const roleLabel = rec.role === 'model' || rec.role === 'assistant' ? 'المدرس' : 'الطالب';
        const text = String(rec.text || '').trim().slice(0, 6000);
        if (text) {
          historyLines.push(`${roleLabel}: ${text}`);
        }
      }

      const context = req.body?.context && typeof req.body.context === 'object' ? req.body.context : {};
      const subject = sanitizeTextField(context.subject, 160) || 'غير محددة';
      const grade = sanitizeTextField(context.grade, 120) || 'غير محدد';
      const lesson = sanitizeTextField(context.lesson, 200) || 'غير محدد';

      const promptParts: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'document'; mime_type: string; data: string }
      > = [];

      if (hasAttachment) {
        const mimeType = String(attachment.mimeType || '').trim().toLowerCase();
        if (!ALLOWED_CHAT_ATTACHMENT_MIMES.has(mimeType)) {
          return res.status(415).json({
            error: 'نوع الملف غير مدعوم.',
          });
        }

        const base64Data = attachment.data.replace(/^data:[^;]+;base64,/, '').trim();
        if (!base64Data) {
          return res.status(400).json({
            error: 'بيانات الملف المرفق غير صالحة.',
          });
        }
        if (base64Data.length > MAX_CHAT_BASE64_LENGTH) {
          return res.status(413).json({
            error: 'الملف كبير جداً.',
          });
        }

        if (mimeType === 'application/pdf') {
          promptParts.push({
            type: 'document',
            mime_type: mimeType,
            data: base64Data,
          });
        } else {
          promptParts.push({
            type: 'image',
            mime_type: mimeType,
            data: base64Data,
          });
        }
      }

      const historyBlock = historyLines.length
        ? `سجل المحادثة السابقة:\n${historyLines.join('\n')}\n\n`
        : '';

      promptParts.push({
        type: 'text',
        text: `${historyBlock}المادة: ${subject}
الصف: ${grade}
الدرس: ${lesson}

سؤال الطالب:
${message || 'اشرح محتوى الملف المرفق بطريقة سهلة ومنظمة.'}`,
      });

      const ai = getGeminiClient();
      const createChatInteraction = (modelName: string) =>
        withRetry(() =>
          ai.interactions.create({
            model: modelName,
            input: promptParts,
            system_instruction: COPILOT_SYSTEM_INSTRUCTION,
            generation_config: { thinking_level: 'low' },
            store: false,
          })
        );

      let interaction;
      try {
        interaction = await createChatInteraction(GEMINI_MODEL);
      } catch (err) {
        if (GEMINI_MODEL !== DEFAULT_GEMINI_MODEL && isModelNotFoundError(err)) {
          console.warn(
            `Model "${GEMINI_MODEL}" not found on /api/chat; retrying with "${DEFAULT_GEMINI_MODEL}".`
          );
          interaction = await createChatInteraction(DEFAULT_GEMINI_MODEL);
        } else {
          throw err;
        }
      }

      const answer = (interaction.output_text || '').trim() || 'لم أتمكن من إنشاء إجابة.';
      return res.json({ answer });
    } catch (error) {
      return handleGeminiError(error, res);
    }
  }
);

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StudyFlow server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start StudyFlow server:', err);
  process.exit(1);
});
