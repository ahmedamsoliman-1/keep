export function relativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(time).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function initials(value: string): string {
  const words = value.trim().split(/\s+/u).filter(Boolean).slice(0, 2);
  if (words.length === 0) return "•";
  return words
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toUpperCase();
}

export function hostFromUrl(value: string): string {
  if (!value) return "";
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    return url.hostname.replace(/^www\./u, "");
  } catch {
    return value;
  }
}

export function safeHttpUrl(value: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export function groupCode(code: string): string {
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  return code.replace(/(.{3})/gu, "$1 ").trim();
}

export function tagsFromInput(value: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of value.split(",")) {
    const tag = raw.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags.slice(0, 30);
}

export function tagsToInput(tags: string[]): string {
  return tags.join(", ");
}

export function snippet(value: string, length = 140): string {
  const flat = value.replace(/\s+/gu, " ").trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function scopeLabel(scope: string): string {
  const [resource, action] = scope.split(":");
  const name = titleCase(resource ?? scope);
  if (action === "read") return `Read ${name.toLowerCase()}`;
  if (action === "write") return `Manage ${name.toLowerCase()}`;
  if (action === "receive") return "Receive shared clipboard";
  return scope;
}

export function passwordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
} {
  if (!password) return { score: 0, label: "Empty" };
  let points = 0;
  if (password.length >= 10) points += 1;
  if (password.length >= 16) points += 1;
  if (password.length >= 24) points += 1;
  if (/[a-z]/u.test(password) && /[A-Z]/u.test(password)) points += 1;
  if (/\d/u.test(password)) points += 1;
  if (/[^\w\s]/u.test(password)) points += 1;
  const score = Math.min(4, Math.max(0, points - 1)) as 0 | 1 | 2 | 3 | 4;
  return {
    score,
    label: ["Empty", "Weak", "Fair", "Good", "Strong"][score] ?? "Fair",
  };
}
