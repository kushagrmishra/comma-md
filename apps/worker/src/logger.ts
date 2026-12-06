type LogLevel = "info" | "warn" | "error";

export function logWorker(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>,
): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    service: "convertkit-worker",
    level,
    event,
    ...(meta ?? {}),
  });
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}
