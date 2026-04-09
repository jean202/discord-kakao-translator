const MEDIA_URL_PATTERN = /https?:\/\/\S+/giu;
const IMAGE_FILE_PATTERN = /\.(?:apng|avif|bmp|gif|heic|heif|jpe?g|jfif|png|svg|webp)(?:[?#].*)?$/iu;
const MEDIA_HOSTS = new Set([
  "tenor.com",
  "www.tenor.com",
  "media.tenor.com",
  "giphy.com",
  "www.giphy.com",
  "media.giphy.com",
]);

function cleanupMessageBody(text) {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .join("\n")
    .trim();
}

function normalizeMetadataText(text) {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function stripTrailingPunctuation(candidate) {
  const match = candidate.match(/[),.!?:;"'\]]+$/u);
  if (!match) {
    return { url: candidate, suffix: "" };
  }

  return {
    url: candidate.slice(0, -match[0].length),
    suffix: match[0],
  };
}

function isImageLikePath(value) {
  return IMAGE_FILE_PATTERN.test(value.toLowerCase());
}

function isExcludedMediaUrl(value) {
  try {
    const parsed = new URL(value);
    const hostname = parsed.hostname.toLowerCase();
    if (MEDIA_HOSTS.has(hostname)) {
      return true;
    }

    return isImageLikePath(parsed.pathname);
  } catch {
    return isImageLikePath(value);
  }
}

function stripExcludedMediaUrls(content) {
  if (!content) {
    return "";
  }

  const withoutMedia = content.replace(MEDIA_URL_PATTERN, (candidate) => {
    const { url, suffix } = stripTrailingPunctuation(candidate);
    if (!isExcludedMediaUrl(url)) {
      return candidate;
    }

    return suffix;
  });

  return cleanupMessageBody(withoutMedia);
}

function stripAllUrls(content) {
  if (!content) {
    return "";
  }

  const withoutUrls = content.replace(MEDIA_URL_PATTERN, (candidate) => {
    const { suffix } = stripTrailingPunctuation(candidate);
    return suffix;
  });

  return cleanupMessageBody(withoutUrls);
}

function isExcludedAttachment(attachment) {
  const contentType = attachment.contentType?.toLowerCase() ?? "";
  if (contentType.startsWith("image/")) {
    return true;
  }

  return isImageLikePath(attachment.name ?? "") || isImageLikePath(attachment.url ?? "");
}

function collectForwardableAttachmentUrls(message) {
  if (!message.attachments?.size) {
    return [];
  }

  return [...message.attachments.values()]
    .filter((attachment) => !isExcludedAttachment(attachment))
    .map((attachment) => attachment.url)
    .filter(Boolean);
}

export function buildSourceText(message) {
  const sections = [];
  const content = stripExcludedMediaUrls(message.content?.trim() ?? "");
  const attachmentLines = collectForwardableAttachmentUrls(message);

  if (content) {
    sections.push(content);
  }

  if (attachmentLines.length > 0) {
    sections.push(`Attachments:\n${attachmentLines.join("\n")}`);
  }

  return sections.join("\n\n").trim();
}

export function buildTextForLanguageCheck(message) {
  const contentWithoutMedia = stripExcludedMediaUrls(message.content?.trim() ?? "");
  return stripAllUrls(contentWithoutMedia);
}

export function isLikelyEnglish(text, minimumRatio) {
  const letters = [...text].filter((character) => /\p{L}/u.test(character));
  if (letters.length === 0) {
    return false;
  }

  const latinCount = letters.filter((character) => /[A-Za-z]/u.test(character)).length;
  const ratio = latinCount / letters.length;
  return ratio >= minimumRatio;
}

export function describeLocation(message) {
  if (message.guild) {
    const channelName =
      "name" in message.channel && message.channel.name
        ? `#${message.channel.name}`
        : "unknown-channel";
    return `${message.guild.name} / ${channelName}`;
  }

  return "DM";
}

export function sanitizeTranslatedText(text) {
  const normalized = normalizeMetadataText(text ?? "");
  if (!normalized) {
    return "";
  }

  const lines = normalized.split("\n");
  let index = 0;
  let strippedMetadata = false;

  while (index < lines.length && /^\[discord\]/iu.test(lines[index])) {
    strippedMetadata = true;
    index += 1;
  }

  while (
    index < lines.length &&
    /^(?:번역|translation|작성자|author|위치|location)\s*:/iu.test(lines[index])
  ) {
    strippedMetadata = true;
    index += 1;
  }

  if (index < lines.length) {
    const messageLine = lines[index].match(/^(?:메시지|message)\s*:\s*(.*)$/iu);
    if (messageLine) {
      strippedMetadata = true;
      if (messageLine[1]) {
        return [messageLine[1], ...lines.slice(index + 1)].join("\n").trim();
      }
      index += 1;
    }
  }

  const sanitized = lines.slice(index).join("\n").trim();
  if (strippedMetadata && sanitized) {
    return sanitized;
  }

  return normalized;
}

export function formatNotification(message, translatedText) {
  const sourceText = buildSourceText(message);
  const header = `[Discord] ${message.author.username} · ${describeLocation(message)}`;
  const sanitizedTranslation = sanitizeTranslatedText(translatedText);

  return `${header}

원문:
${sourceText}

번역:
${sanitizedTranslation}`.trim();
}

export function buildDiscordMessageLink(message) {
  if (message.guild) {
    return `https://discord.com/channels/${message.guild.id}/${message.channelId}/${message.id}`;
  }

  if (message.channelId) {
    return `https://discord.com/channels/@me/${message.channelId}`;
  }

  return "";
}

export function splitLongText(text, maxLength = 170) {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (normalized.length <= maxLength) {
    return [normalized];
  }

  const chunks = [];
  let cursor = 0;

  while (cursor < normalized.length) {
    let nextCursor = Math.min(cursor + maxLength, normalized.length);

    if (nextCursor < normalized.length) {
      const window = normalized.slice(cursor, nextCursor);
      const lastBreak = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(" "));
      if (lastBreak > Math.floor(maxLength * 0.6)) {
        nextCursor = cursor + lastBreak;
      }
    }

    const chunk = normalized.slice(cursor, nextCursor).trim();
    if (chunk) {
      chunks.push(chunk);
    }

    cursor = nextCursor;
  }

  return chunks;
}
