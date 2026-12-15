export function matchesUiShape(value: unknown, example: unknown): boolean {
  if (example === null) return value === null || typeof value === "boolean";
  if (Array.isArray(example)) return Array.isArray(value);
  if (typeof example === "object") return Boolean(value) && typeof value === "object" &&
    Object.entries(example as Record<string, unknown>).every(([key, part]) =>
      matchesUiShape((value as Record<string, unknown>)[key], part));
  return typeof value === typeof example;
}
