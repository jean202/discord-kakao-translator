import crypto from "node:crypto";
import http from "node:http";
import { URL } from "node:url";
import { loadKakaoConfig } from "./config.js";
import { requestInitialKakaoToken, saveInitialKakaoToken } from "./kakao-client.js";

function renderHtml(title, body) {
  return `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <style>
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        margin: 40px;
        line-height: 1.6;
      }
      code {
        background: #f4f4f4;
        padding: 2px 6px;
        border-radius: 4px;
      }
    </style>
  </head>
  <body>
    <h1>${title}</h1>
    <p>${body}</p>
  </body>
</html>`;
}

async function main() {
  const config = loadKakaoConfig();
  const redirectUrl = new URL(config.redirectUri);
  const state = crypto.randomUUID();

  if (!["127.0.0.1", "localhost"].includes(redirectUrl.hostname)) {
    throw new Error("KAKAO_REDIRECT_URI must use localhost or 127.0.0.1 for this helper.");
  }
  if (!redirectUrl.port) {
    throw new Error("KAKAO_REDIRECT_URI must include an explicit port, for example http://127.0.0.1:4567/oauth/kakao/callback");
  }

  const authorizeUrl = new URL("https://kauth.kakao.com/oauth/authorize");
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", config.restApiKey);
  authorizeUrl.searchParams.set("redirect_uri", config.redirectUri);
  authorizeUrl.searchParams.set("scope", "talk_message");
  authorizeUrl.searchParams.set("state", state);

  const server = http.createServer(async (request, response) => {
    if (!request.url) {
      response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Missing request URL");
      return;
    }

    const requestUrl = new URL(request.url, config.redirectUri);
    if (requestUrl.pathname !== redirectUrl.pathname) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }

    const returnedState = requestUrl.searchParams.get("state");
    const error = requestUrl.searchParams.get("error");
    const code = requestUrl.searchParams.get("code");

    if (error) {
      response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      response.end(renderHtml("카카오 인증 실패", `오류: <code>${error}</code>`));
      server.close();
      return;
    }

    if (returnedState !== state || !code) {
      response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      response.end(renderHtml("카카오 인증 실패", "state 또는 code 값이 올바르지 않습니다."));
      server.close();
      return;
    }

    try {
      const tokenResponse = await requestInitialKakaoToken(config, code);
      await saveInitialKakaoToken(config, tokenResponse);

      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        renderHtml(
          "카카오 인증 완료",
          `토큰을 <code>${config.tokenPath}</code> 에 저장했습니다. 이 창은 닫아도 됩니다.`,
        ),
      );
      console.log(`[kakao] token saved to ${config.tokenPath}`);
    } catch (authError) {
      response.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        renderHtml(
          "카카오 인증 실패",
          `토큰 저장 중 오류가 발생했습니다: <code>${authError.message}</code>`,
        ),
      );
    } finally {
      server.close();
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(Number(redirectUrl.port), redirectUrl.hostname, resolve);
  });

  console.log(`[kakao] open this URL in your browser:\n${authorizeUrl.toString()}`);
  console.log(
    `[kakao] waiting for callback on ${redirectUrl.hostname}:${redirectUrl.port}${redirectUrl.pathname}`,
  );
}

main().catch((error) => {
  console.error("[kakao] auth helper failed:", error);
  process.exit(1);
});
