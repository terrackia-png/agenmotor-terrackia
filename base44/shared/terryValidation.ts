export function validateWorkerUrl(value: string | undefined): string {
  if (!value) throw new Error("TERRY_WORKER_URL is required");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("TERRY_WORKER_URL is invalid"); }
  const authority = value.match(/^https:\/\/([^/?#]+)/i)?.[1] || "";
  const validHostname = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.workers\.dev$/i.test(url.hostname);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".workers.dev") ||
      url.hostname === "workers.dev" || url.username || url.password ||
      url.port || /:\d+$/.test(authority) || url.pathname !== "/" || url.search || url.hash ||
      !validHostname) {
    throw new Error("TERRY_WORKER_URL must be a plain HTTPS *.workers.dev origin without credentials, port, path, query or fragment");
  }
  return url.origin;
}

export function validateTaskId(value: unknown): string {
  if (typeof value !== "string" || !/^task_[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(value)) {
    throw new Error("taskId is invalid");
  }
  return value;
}
