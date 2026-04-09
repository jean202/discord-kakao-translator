import { extractErrorMessage, fetchJsonWithRetry } from "./http-utils.js";

function extractOutputText(responseBody) {
  if (typeof responseBody.output_text === "string" && responseBody.output_text.trim()) {
    return responseBody.output_text.trim();
  }

  const parts = [];
  for (const item of responseBody.output ?? []) {
    for (const content of item.content ?? []) {
      if (content.type === "output_text" && typeof content.text === "string") {
        parts.push(content.text);
      }
    }
  }

  return parts.join("\n").trim();
}

export class OpenAiTranslator {
  constructor(config) {
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.timeoutMs = config.timeoutMs;
    this.maxRetries = config.maxRetries;
    this.retryDelayMs = config.retryDelayMs;
  }

  async translate(messageText) {
    const { response, body } = await fetchJsonWithRetry(
      "https://api.openai.com/v1/responses",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.model,
          instructions:
            "Translate only the provided Discord message body into natural Korean. Do not add headers, labels, author names, locations, or explanations. Preserve URLs, mentions, emojis, code blocks, and line breaks. Return only the Korean translation.",
          input: messageText,
        }),
      },
      {
        timeoutMs: this.timeoutMs,
        maxRetries: this.maxRetries,
        retryBaseDelayMs: this.retryDelayMs,
        requestName: "OpenAI translation request",
      },
    );

    if (!response.ok) {
      const message = extractErrorMessage(body, `OpenAI request failed with status ${response.status}`);
      throw new Error(message);
    }

    const translated = extractOutputText(body);
    if (!translated) {
      throw new Error("OpenAI returned an empty translation.");
    }

    return translated;
  }
}
