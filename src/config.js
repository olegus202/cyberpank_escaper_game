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
 *  6. Впишите его ниже в databaseURL (в кавычках) и сохраните файл.
 *
 *  Пока databaseURL пустой, игра работает как обычно, а экран
 *  "Рекорды" показывает локальные результаты устройства.
 *
 *  --- Альтернатива: Supabase ---
 *  provider: "supabase", затем url и anonKey из
 *  Project Settings → API. SQL для таблицы — в README.md.
 */

export const LEADERBOARD_CONFIG = {
  /** "firebase" | "supabase" | "off" */
  provider: "firebase",

  firebase: {
    /** Например: "https://cyberpank-escaper-default-rtdb.firebaseio.com" */
    databaseURL: "",
  },

  supabase: {
    /** Например: "https://abcdefghijkl.supabase.co" */
    url: "",
    /** Публичный anon-ключ (безопасен для клиента, доступ задают правила RLS) */
    anonKey: "",
  },
};
