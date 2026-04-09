function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isAbortError(error) {
  return error?.name === "AbortError";
}

function isRetryableNetworkError(error) {
  return isAbortError(error) || error instanceof TypeError;
}

function defaultRetryableResponse(response) {
  return response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
}

function parseRetryAfterMs(value) {
  if (!value) {
    return null;
  }

  const seconds = Number(value);
  if (!Number.isNaN(seconds)) {
    return Math.max(0, Math.round(seconds * 1000));
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return null;
  }

  return Math.max(0, timestamp - Date.now());
}

function getRetryDelayMs(response, attempt, retryBaseDelayMs) {
  const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
  if (retryAfterMs !== null) {
    return retryAfterMs;
  }

  return retryBaseDelayMs * 2 ** attempt;
}

async function readResponseBody(response) {
  const text = await response.text();
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return { rawText: text };
  }
}

export function extractErrorMessage(body, fallbackMessage) {
  const candidates = [
    body?.error?.message,
    body?.error_description,
    body?.error,
    body?.msg,
    body?.message,
    body?.rawText,
  ];

  const message = candidates.find((value) => typeof value === "string" && value.trim());
  return message?.trim() || fallbackMessage;
}

export async function fetchJsonWithRetry(url, request, options = {}) {
  const {
    timeoutMs = 15_000,
    maxRetries = 2,
    retryBaseDelayMs = 1_000,
    requestName = "HTTP request",
    isRetryableResponse = defaultRetryableResponse,
  } = options;

  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(url, {
        ...request,
        signal: controller.signal,
      });

      const body = await readResponseBody(response);
      clearTimeout(timeoutId);
      if (attempt < maxRetries && isRetryableResponse(response, body)) {
        lastError = new Error(
          extractErrorMessage(body, `${requestName} failed with status ${response.status}`),
        );
        await delay(getRetryDelayMs(response, attempt, retryBaseDelayMs));
        continue;
      }

      return { response, body };
    } catch (error) {
      clearTimeout(timeoutId);

      const normalizedError = isAbortError(error)
        ? new Error(`${requestName} timed out after ${timeoutMs}ms`)
        : error;
      lastError = normalizedError;

      if (attempt < maxRetries && isRetryableNetworkError(error)) {
        await delay(retryBaseDelayMs * 2 ** attempt);
        continue;
      }

      throw normalizedError;
    }
  }

  throw lastError ?? new Error(`${requestName} failed`);
}
