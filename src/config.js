/**
 * ============================================================
 *  НАСТРОЙКА ОНЛАЙН-РЕКОРДОВ
 * ============================================================
 *
 *  Игра статическая (GitHub Pages), поэтому таблица рекордов
 *  хранится в бесплатном облачном сервисе. По умолчанию выбран
 *  Firebase Realtime Database — у него нет пауз и он отдаёт
 *  данные обычными REST-запросами, без SDK.
 *
 *  GitHub Pages сам по себе НЕ хранит рекорды: если база не
 *  подключена, игра честно показывает локальную таблицу устройства.
 *
 *  --- Быстрая настройка Firebase (5 минут) ---
 *  1. Откройте https://console.firebase.google.com
 *  2. "Создать проект" (название любое, Google Analytics можно
 *     отключить) и дождитесь создания.
 *  3. Слева: "Build" → "Realtime Database" → "Создать базу данных"
 *     → регион по умолчанию → "Начать в тестовом режиме".
 *  4. Вкладка "Правила" (Rules) — вставьте правила из раздела
 *     "Онлайн-рекорды" в README.md и нажмите "Опубликовать".
 *  5. Вверху страницы базы скопируйте URL вида
 *     https://my-game-default-rtdb.firebaseio.com
 *  6. Укажите его одним из способов:
 *       а) для GitHub Pages — добавьте секрет репозитория
 *          FIREBASE_DATABASE_URL (см. README, раздел "Секреты");
 *       б) локально — впишите URL в manualFirebaseURL ниже;
 *       в) или передайте при сборке через VITE_FIREBASE_DATABASE_URL.
 *
 *  Пока URL пустой, игра работает как обычно, а экран
 *  "Лидерборды" показывает локальные результаты устройства.
 *
 *  --- Альтернатива: Supabase ---
 *  Добавьте секреты SUPABASE_URL и SUPABASE_ANON_KEY
 *  (или впишите их ниже). SQL для таблицы — в README.md.
 */

const env = import.meta.env || {};

const manualFirebaseURL = ""; // например: "https://my-game-default-rtdb.firebaseio.com"
const manualSupabaseURL = ""; // например: "https://abcdefghijkl.supabase.co"
const manualSupabaseAnonKey = ""; // публичный anon-ключ

const firebaseURL = String(env.VITE_FIREBASE_DATABASE_URL || manualFirebaseURL || "").trim();
const supabaseURL = String(env.VITE_SUPABASE_URL || manualSupabaseURL || "").trim();
const supabaseAnonKey = String(env.VITE_SUPABASE_ANON_KEY || manualSupabaseAnonKey || "").trim();

const envProvider = String(env.VITE_LEADERBOARD_PROVIDER || "").trim();
const provider =
  envProvider ||
  (firebaseURL ? "firebase" : supabaseURL && supabaseAnonKey ? "supabase" : "firebase");

export const LEADERBOARD_CONFIG = {
  /** "firebase" | "supabase" | "off" */
  provider,

  firebase: {
    /** Например: "https://cyberpank-escaper-default-rtdb.firebaseio.com" */
    databaseURL: firebaseURL,
  },

  supabase: {
    /** Например: "https://abcdefghijkl.supabase.co" */
    url: supabaseURL,
    /** Публичный anon-ключ (безопасен для клиента, доступ задают правила RLS) */
    anonKey: supabaseAnonKey,
  },
};
