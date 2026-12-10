/**
 * Статусы игроков. У аккаунта может быть только один статус:
 * пустой (обычный игрок), «admin» или «developer».
 *
 * Поле `dev` оставлено для совместимости с аккаунтами, созданными до
 * появления рангов: старая метка разработчика читается как developer.
 */

export const ROLE_NONE = "";
export const ROLE_ADMIN = "admin";
export const ROLE_DEVELOPER = "developer";

export const ROLE_BADGES = {
  [ROLE_ADMIN]: "🕹️",
  [ROLE_DEVELOPER]: "🛠️",
};

export const ROLE_LABELS = {
  [ROLE_ADMIN]: "Админ",
  [ROLE_DEVELOPER]: "Разработчик",
};

export function normalizeRole(row) {
  if (!row || typeof row !== "object") return ROLE_NONE;
  if (row.role === ROLE_ADMIN) return ROLE_ADMIN;
  if (row.role === ROLE_DEVELOPER) return ROLE_DEVELOPER;
  // старые аккаунты: одна метка разработчика, без поля role
  if (row.dev === true) return ROLE_DEVELOPER;
  return ROLE_NONE;
}

export function roleBadge(role) {
  return ROLE_BADGES[role] || "";
}

export function roleLabel(role) {
  return ROLE_LABELS[role] || "Игрок";
}
