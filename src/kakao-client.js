import { readJson, writeJson } from "./file-store.js";
import { extractErrorMessage, fetchJsonWithRetry } from "./http-utils.js";
import { splitLongText } from "./message-utils.js";

const DEFAULT_LINK_URL = "https://discord.com/channels/@me";

function toIsoTimestamp(secondsFromNow) {
  return new Date(Date.now() + secondsFromNow * 1000).toISOString();
}

async function exchangeToken(config, formBody) {
  const { response, body } = await fetchJsonWithRetry(
    "https://kauth.kakao.com/oauth/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
      },
      body: formBody,
    },
    {
      timeoutMs: config.timeoutMs,
      maxRetries: config.maxRetries,
      retryBaseDelayMs: config.retryDelayMs,
      requestName: "Kakao token exchange",
    },
  );

  if (!response.ok) {
    const message = extractErrorMessage(body, `Kakao token exchange failed with status ${response.status}`);
    throw new Error(message);
  }

  return body;
}

export async function saveInitialKakaoToken(config, tokenResponse) {
  const tokenRecord = {
    accessToken: tokenResponse.access_token,
    accessTokenExpiresAt: toIsoTimestamp(tokenResponse.expires_in),
    refreshToken: tokenResponse.refresh_token,
    refreshTokenExpiresAt: tokenResponse.refresh_token_expires_in
      ? toIsoTimestamp(tokenResponse.refresh_token_expires_in)
      : null,
    scope: tokenResponse.scope ?? "",
  };

  await writeJson(config.tokenPath, tokenRecord);
}

export async function requestInitialKakaoToken(config, authorizationCode) {
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: config.restApiKey,
    redirect_uri: config.redirectUri,
    code: authorizationCode,
  });

  if (config.clientSecret) {
    form.set("client_secret", config.clientSecret);
  }

  return exchangeToken(config, form);
}

export class KakaoClient {
  constructor(config) {
    this.config = config;
  }

  async sendText(text, options = {}) {
    const chunks = splitLongText(text);
    const total = chunks.length;

    for (let index = 0; index < total; index += 1) {
      const prefix = total === 1 ? "" : `(${index + 1}/${total}) `;
      await this.sendChunk(`${prefix}${chunks[index]}`.trim(), options);
    }
  }

  async sendChunk(text, options = {}) {
    const linkUrl = options.linkUrl || this.config.webUrl || DEFAULT_LINK_URL;
    const templateObject = {
      object_type: "text",
      text,
      button_title: options.buttonTitle || "자세히 보기",
      link: {
        web_url: linkUrl,
        mobile_web_url: linkUrl,
      },
    };

    const form = new URLSearchParams({
      template_object: JSON.stringify(templateObject),
    });

    const responseBody = await this.callMemoApi(form);
    if (responseBody.result_code !== 0) {
      throw new Error(`Unexpected Kakao response: ${JSON.stringify(responseBody)}`);
    }
  }

  async callMemoApi(form, retry = true) {
    const accessToken = await this.getAccessToken();
    const { response, body } = await fetchJsonWithRetry(
      "https://kapi.kakao.com/v2/api/talk/memo/default/send",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
        },
        body: form,
      },
      {
        timeoutMs: this.config.timeoutMs,
        maxRetries: this.config.maxRetries,
        retryBaseDelayMs: this.config.retryDelayMs,
        requestName: "Kakao memo send",
      },
    );

    if (response.status === 401 && retry) {
      await this.refreshAccessToken();
      return this.callMemoApi(form, false);
    }

    if (!response.ok) {
      const message = extractErrorMessage(body, `Kakao memo send failed with status ${response.status}`);
      throw new Error(message);
    }

    return body;
  }

  async getAccessToken() {
    const tokenRecord = await this.readTokenRecord();
    const expiresAt = tokenRecord.accessTokenExpiresAt
      ? new Date(tokenRecord.accessTokenExpiresAt).getTime()
      : 0;

    if (tokenRecord.accessToken && expiresAt - Date.now() > 60_000) {
      return tokenRecord.accessToken;
    }

    const refreshed = await this.refreshAccessToken(tokenRecord);
    return refreshed.accessToken;
  }

  async refreshAccessToken(existingTokenRecord = null) {
    const tokenRecord = existingTokenRecord ?? (await this.readTokenRecord());
    if (!tokenRecord.refreshToken) {
      throw new Error("Kakao refresh token is missing. Run `npm run auth:kakao` first.");
    }

    const form = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: this.config.restApiKey,
      refresh_token: tokenRecord.refreshToken,
    });

    if (this.config.clientSecret) {
      form.set("client_secret", this.config.clientSecret);
    }

    const refreshed = await exchangeToken(this.config, form);
    const nextTokenRecord = {
      accessToken: refreshed.access_token,
      accessTokenExpiresAt: toIsoTimestamp(refreshed.expires_in),
      refreshToken: refreshed.refresh_token ?? tokenRecord.refreshToken,
      refreshTokenExpiresAt: refreshed.refresh_token_expires_in
        ? toIsoTimestamp(refreshed.refresh_token_expires_in)
        : tokenRecord.refreshTokenExpiresAt ?? null,
      scope: refreshed.scope ?? tokenRecord.scope ?? "",
    };

    await writeJson(this.config.tokenPath, nextTokenRecord);
    return nextTokenRecord;
  }

  async readTokenRecord() {
    try {
      return await readJson(this.config.tokenPath);
    } catch (error) {
      throw new Error(
        `Could not read Kakao token file at ${this.config.tokenPath}. Run \`npm run auth:kakao\` first.`,
      );
    }
  }
}
