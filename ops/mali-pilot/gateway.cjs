// The only ingress in the pilot. Both the application and data networks are internal.
const http = require("node:http");
const { readFileSync, createReadStream, statSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { join } = require("node:path");
const origin = process.env.PILOT_ORIGIN;
const profile = process.env.PILOT_PROFILE;
const database = process.env.PILOT_DB;
if (
  new URL(origin).origin !== origin ||
  !origin.startsWith("https://") ||
  !/^[a-f0-9-]{36}$/.test(profile) ||
  !["postqueen_qa", "postqueen_hml"].includes(database)
)
  throw Error("Missing pilot settings");
const reviewers = require("./reviewers.cjs");
const publicInfo = require("./public-info.cjs");
const robots = readFileSync(join(__dirname, "robots.txt"), "utf8");
const production = process.env.MALI_PRODUCTION === "true";
const mcp = production && process.env.MALI_STUDIO_MCP === "true" ? require("./studio-mcp.cjs") : null;
const reconnect = production && process.env.MALI_CHANNEL_RECONNECT === "true"
  ? require("./channel-connect.cjs").connections() : null;
const shares = production && process.env.MALI_SHARED_LINKS === "true"
  ? require("./shared-preview.cjs") : null;
const shareIndex = shares?.indexOfShares(JSON.parse(readFileSync("/run/mali-links/index.json", "utf8")));
const login = readFileSync(join(__dirname, "login.html"), "utf8")
  .replace("<!--mode-title-->", production ? "" : " · Homologação")
  .replace("<!--mode-tag-->", production ? "" : "<small>Homologação</small>")
  .replace("<!--mode-copy-->", production
    ? "Entre para criar e revisar as publicações da sua marca."
    : "Entre para revisar as publicações da sua marca.")
  .replace("<!--mode-hint-->", production
    ? "A aprovação não publica automaticamente. Confirme a conta antes de publicar um Story."
    : "Ambiente de teste. As alterações ficam salvas aqui. Nenhum conteúdo vai para as redes sociais.");
// The private alias mapping is never embedded in a page or client bundle.
const aliases = process.env.PILOT_EMAIL_MAP
  ? JSON.parse(readFileSync(process.env.PILOT_EMAIL_MAP, "utf8"))
  : Object.fromEntries(reviewers.map((id) => [id, id + "@pilot.invalid"]));
const addresses = reviewers.map((id) => aliases[id]);
if (new Set(addresses).size !== reviewers.length ||
    !addresses.every((v) => typeof v === "string" && /^[^@\s]+@[^@\s]+$/.test(v) && v === v.toLowerCase()))
  throw Error("Invalid reviewer settings");
const googleClient = process.env.PILOT_GOOGLE_CLIENT_ID;
if (googleClient && !/^[0-9]+-[a-z0-9_-]+\.apps\.googleusercontent\.com$/.test(googleClient))
  throw Error("Invalid sign-in settings");
const googlePage = googleClient && readFileSync(join(__dirname, "google.html"), "utf8");
const googleNonce = "__Host-pilot-google";
const sso = process.env.PILOT_MALI_SSO === "true" ? require("./sso.cjs") : null;
if (sso && origin !== sso.origin) throw Error("Incorrect sign-in origin");
const ssoRequests = sso?.challenges();
const challenges = new Map();
const sessions = new Map();
const lifetime = 7 * 86400;
const name = "__Host-pq-studio";
const attempts = [];
function send(res, status, body = "", type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type });
  res.end(body);
}
function enter(res, query, status = 200, message = "") {
  // Allow the same-origin password form to work after a failed SSO return.
  res.setHeader("Referrer-Policy", "same-origin");
  return send(
    res,
    status,
    login
      .replace("<!--mali-->", sso
        ? '<a class="google mali" href="/entrar/mali' + query.replaceAll("&", "&amp;") +
          '"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="12" rx="3"/>' +
          '<path d="M7 10V7a5 5 0 0 1 10 0v3m-5 5v2"/></svg>Entrar com a conta Mali</a>' +
          '<p class="hint">Google da empresa ou rede social já vinculada.</p>' +
          '<a class="learn" href="/como-entrar">Como entrar com Facebook ou Instagram</a>' +
          '<div class="alternative">ou entre com sua senha</div>'
        : "")
      .replace("<!--google-->", googlePage
        ? '<a class="google" href="/entrar/google' + query.replaceAll("&", "&amp;") +
          '"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7" r="4"/>' +
          '<path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/></svg>Entrar com Google</a>' +
          '<p class="hint">Use o Gmail já cadastrado no Mali Posts.</p>'
        : "")
      .replace(
        'action="/entrar"',
        'action="/entrar' + query.replaceAll("&", "&amp;") + '"',
      )
      .replace(
        "<!--error-->",
        message ? '<p role="alert">' + message + "</p>" : "",
      ),
    "text/html; charset=utf-8",
  );
}
function redirect(res, path) {
  res.writeHead(303, { Location: path });
  res.end();
}
function setSession(res, id) {
  res.setHeader(
    "Set-Cookie",
    name +
      "=" +
      id +
      "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
      (id ? lifetime : 0),
  );
}
async function collect(req, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new RangeError("Limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function challenge(req, res, query) {
  const current = readCookie(req, googleNonce);
  const browser = /^[a-f0-9]{64}$/.test(current || "")
    ? current
    : randomBytes(32).toString("hex");
  const nonce = randomBytes(32).toString("hex");
  const script = randomBytes(24).toString("base64");
  const now = Date.now();
  // Each tab gets a different challenge bound to the same HttpOnly cookie.
  for (const [key, entry] of challenges) if (entry.until <= now) challenges.delete(key);
  if (challenges.size >= 256) challenges.delete(challenges.keys().next().value);
  challenges.set(nonce, { browser, until: now + 300000 });
  res.setHeader("Set-Cookie",
    googleNonce + "=" + browser + "; Path=/; Max-Age=300; Secure; HttpOnly; SameSite=Lax");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; " +
    "img-src 'self' data: https://accounts.google.com; style-src 'unsafe-inline' https://accounts.google.com/gsi/style; " +
    "frame-src https://accounts.google.com/gsi/; connect-src https://accounts.google.com/gsi/; " +
    "script-src 'nonce-" + script + "' https://accounts.google.com/gsi/client");
  return send(res, 200, googlePage
    .replace("{{script}}", script).replace("{{client}}", googleClient)
    .replaceAll("{{nonce}}", nonce).replace("{{query}}", query.replaceAll("&", "&amp;")),
    "text/html; charset=utf-8");
}
async function identify(req, res, target, query, google = false) {
  if (
    !req.headers["content-type"]?.startsWith(
      "application/x-www-form-urlencoded",
    )
  )
    return send(res, 415);
  const now = Date.now();
  while (attempts.length && attempts[0] < now - 60000) attempts.shift();
  if (attempts.length >= 20)
    return enter(
      res,
      query,
      429,
      "Muitas tentativas. Aguarde um minuto e tente de novo.",
    );
  attempts.push(now);
  const form = new URLSearchParams((await collect(req, google ? 10000 : 2048)).toString("utf8"));
  const denied = () => enter(res, query, 401, google
    ? "Não foi possível confirmar este acesso. Use o mesmo Gmail cadastrado no Mali Posts. Para o Google da empresa, escolha a conta Mali."
    : "Confira o e-mail ou usuário e a senha.");
  let body;
  if (google) {
    const nonce = form.get("nonce");
    const entry = challenges.get(nonce);
    const credential = form.get("credential");
    if (!googleClient || !entry || entry.until <= now ||
        entry.browser !== readCookie(req, googleNonce)) return denied();
    challenges.delete(nonce);
    if (!credential || credential.length > 8192) return denied();
    body = { nonce, credential };
  } else {
    const user = form.get("user")?.trim().toLowerCase();
    const email = reviewers.includes(user) ? aliases[user] : user;
    const password = form.get("pass");
    if (!addresses.includes(email) || !password || password.length > 128)
      return denied();
    body = { email, password, provider: "LOCAL" };
  }
  return signIn(res, target, query, denied, google ? "pilot/google" : "login", body);
}

async function signIn(res, target, query, denied, route, body) {
  const now = Date.now();
  const auth = await fetch("http://backend:3000/auth/" + route, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      "user-agent": "Mali pilot",
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  const jwt = auth.headers
    .getSetCookie()
    .find((c) => c.startsWith("auth="))
    ?.split(";")[0]
    .slice(5);
  await auth.body?.cancel();
  if (auth.status === 429)
    return enter(
      res,
      query,
      429,
      "Aguarde um pouco antes de entrar novamente.",
    );
  if (auth.status >= 500)
    return enter(
      res,
      query,
      503,
      "O painel está indisponível. Tente de novo em instantes.",
    );
  if (!auth.ok || !jwt) return denied();
  for (const [id, s] of sessions) if (s.until < now) sessions.delete(id);
  if (sessions.size >= 128) sessions.delete(sessions.keys().next().value);
  const id = randomBytes(32).toString("hex");
  sessions.set(id, { jwt, until: now + lifetime * 1000 });
  setSession(res, id);
  return redirect(res, target);
}
async function media(req, res, file) {
  let size;
  try {
    size = statSync(file).size;
  } catch {
    return send(res, 404);
  }
  const type =
    {
      pdf: "application/pdf",
      js: "text/javascript",
      css: "text/css",
      mp3: "audio/mpeg",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webm: "video/webm",
      mov: "video/quicktime",
      m4v: "video/mp4",
      avif: "image/avif",
      gif: "image/gif",
    }[file.split(".").at(-1).toLowerCase()] ||
    (file.endsWith(".mp4")
      ? "video/mp4"
      : file.endsWith(".jpg")
        ? "image/jpeg"
        : file.endsWith(".png")
          ? "image/png"
          : file.endsWith(".webp")
            ? "image/webp"
            : "image/svg+xml");
  const range = req.headers.range;
  let start = 0,
    end = size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      start = match[1]
        ? Number(match[1])
        : Math.max(0, size - Number(match[2]));
      if (match[1] && match[2]) end = Math.min(size - 1, Number(match[2]));
    }
    if (!match || (!match[1] && !match[2]) || start > end || start >= size) {
      res.setHeader("Content-Range", "bytes */" + size);
      return send(res, 416);
    }
    res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
  }
  res.writeHead(range ? 206 : 200, {
    "Content-Type": type,
    "Content-Length": end - start + 1,
    "Accept-Ranges": "bytes",
  });
  if (req.method === "HEAD") return res.end();
  await pipeline(createReadStream(file, { start, end }), res);
}
// Private homologation only. No public registration or third party authorization.
const gates = {
  // A cached workspace tab may not yet send a brand. Never turn that into
  // a read or a draft for the default brand. Profile discovery stays global.
  needsBrand: /^\/api\/(?:flows|automations|studio\/(?:stories|instagram)|analytics|integrations|posts|sets|signatures|media|autopost|webhooks|notifications)(?:\/|$)/,
  read: /^\/api\/(?:studio|profiles|flows|automations|analytics|integrations|pilot-reviews|posts|sets|signatures|media|settings|notifications|announcements|autopost|webhooks|clipping|billing|approved-apps|oauth-app|third-party|user)(?:\/|$)/,
  write:
    /^\/api\/(?:studio\/(?:stories|instagram|reviews|brand|control|social|credentials|rules|repost(?:\/[\w-]+)?)|profiles(?:\/[a-z0-9-]+(?:\/members(?:\/[a-z0-9-]+)?)?)?|posts(?:\/(?:valid|credits|separate-posts|tags(?:\/[\w-]+)?|comments(?:\/[\w-]+(?:\/resolve)?)?|[\w-]+(?:\/(?:comments|repeat|date|status))?))?|pilot-reviews\/[\w-]+\/review-comments|signatures(?:\/[\w-]+)?|sets(?:\/[\w-]+)?|media\/(?:upload-server|upload-simple|information|[\w-]+)|flows(?:\/[\w-]+(?:\/(?:canvas|quick-update|status))?)?|automations(?:\/[\w-]+(?:\/activate)?)?|integrations\/(?:neuraltalk\/(?:simulation|channels\/[\w-]+\/publications)|[\w-]+\/(?:time|nickname|custom-name|customer-name|group))|user\/(?:personal|timezone|email-notifications|review-ask|product-news)|notifications(?:\/[\w-]+)?)\/?$/i,
  blocked:
    /^\/api\/(?:integrations\/(?:social|provider|telegram|moltbook|neuraltalk\/(?:connect|default-connection|accounts|inboxes))|user\/(?:impersonate|password|api-key|delete-account|identities\/)|flows\/webhook-config|analytics\/refresh|posts\/(?:generator|group\/[^/]+\/debug-export)|media\/generate-|billing\/(?:portal|checkout))/,
};
function refuse(res) {
  return send(
    res,
    403,
    JSON.stringify({
      message:
        production
          ? "Ação indisponível. Para publicar uma foto, use Instagram Stories na marca habilitada."
          : "Indisponível na homologação. Use os canais de simulação e dados de teste.",
    }),
    "application/json; charset=utf-8",
  );
}
function readCookie(req, key) {
  return (req.headers.cookie || "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(key + "="))
    ?.slice(key.length + 1);
}
function targetAfterLogin(url) {
  const shared = shares?.shareTarget(url);
  if (shared) return "/p/" + shared + "?share=true";
  const consent = mcp?.consentTarget(url);
  if (consent) return consent;
  const area = (url.searchParams.get("ir") || url.pathname.slice(1)).match(
    /^marca(?:[/-](revisao|persona|repost|instagram|comentarios|relatorios|publicacoes|credenciais|equipe|canais|status))?\/?$/,
  );
  if (area) {
    const post = url.searchParams.get("post");
    return (
      "/marca/" +
      (area[1] || "revisao") +
      (area[1] === "revisao" && /^[a-zA-Z0-9_-]{1,90}$/.test(post || "")
        ? "?post=" + post
        : "")
    );
  }
  const shortPost = url.pathname.match(/^\/p\/([\w-]+)$/)?.[1];
  const pilot = !!shortPost || url.pathname === "/piloto" ||
    (["/entrar", "/entrar/google", "/entrar/mali"].includes(url.pathname) && url.searchParams.get("ir") === "piloto");
  if (pilot && url.searchParams.has("marca")) {
    const brand = url.searchParams.get("marca");
    const post = shortPost ?? url.searchParams.get("post");
    if (!/^[a-z0-9_-]{1,90}$/.test(brand) ||
        (post !== null && !/^[a-zA-Z0-9-]{1,64}$/.test(post)))
      return "/piloto?post=indisponivel";
    return "/piloto?marca=" + brand + (post ? "&post=" + post : "");
  }
  const id = url.searchParams.get("post") || shortPost;
  if (id && /^[a-zA-Z0-9-]{1,64}$/.test(id)) return "/piloto?post=" + id;
  if (url.searchParams.has("post") || url.pathname.startsWith("/p/"))
    return "/piloto?post=indisponivel";
  const to = (url.searchParams.get("ir") || url.pathname.slice(1)).split(
    "/",
  )[0];
  if (
    /^(?:piloto|perfis|automacoes|neuraltalk|analytics|settings|channels|media|comparativo|connections|launches|stories)$/.test(
      to,
    )
  )
    return "/" + to + (to === "comparativo" ? "/" : "");
  return "/launches?display=month";
}
function loginQuery(url) {
  const shared = shares?.shareTarget(url);
  if (shared) return "?ir=previa&post=" + shared;
  const target = targetAfterLogin(url);
  if (target.startsWith("/oauth/authorize?")) return "?ir=oauth&" + target.split("?")[1];
  if (target.startsWith("/piloto?marca=")) return "?ir=piloto&" + target.slice(8);
  if (target.startsWith("/piloto?post=")) return target.slice(7);
  if (target.startsWith("/marca/"))
    return "?ir=marca-" + target.slice(7).replace("?post=", "&post=");
  if (target.includes("?")) return "";
  return "?ir=" + target.split("/")[1];
}
async function forward(req, res, url, api, session) {
  const path = url.pathname;
  const selected = req.headers.showprofile || profile;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(selected)) return refuse(res);
  const requestedLanguage = readCookie(req, "i18next");
  const lng = /^[a-z]{2}(?:-[A-Za-z]{2,5})?$/.test(requestedLanguage || "")
    ? requestedLanguage
    : "pt-BR";
  const mode = readCookie(req, "mode") === "dark" ? "dark" : "light";
  const headers = {
    "accept-language": lng,
    accept: req.headers.accept || "*/*",
    cookie:
      "auth=" +
      session.jwt +
      "; i18next=" +
      lng +
      "; mode=" +
      mode +
      "; showprofile=" +
      selected,
    showprofile: selected,
    "x-forwarded-host": new URL(origin).host,
    "x-forwarded-proto": "https",
  };
  if (api) headers.origin = origin;
  if (!api) {
    if (!requestedLanguage)
      res.setHeader(
        "Set-Cookie",
        "i18next=pt-BR; Path=/; Secure; SameSite=Lax",
      );
    for (const k of [
      "rsc",
      "next-router-state-tree",
      "next-router-prefetch",
      "next-url",
      "next-router-segment-prefetch",
    ]) {
      if (req.headers[k]) headers[k] = req.headers[k];
    }
  }
  const init = {
    method: req.method,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(
      path === "/api/notifications/stream" ? 85000 : 120000,
    ),
  };
  if (!["GET", "HEAD"].includes(req.method)) {
    const type = req.headers["content-type"] || "";
    const multipart =
      type.startsWith("multipart/form-data;") &&
      /^\/api\/media\/upload-(server|simple)$/.test(path);
    if (multipart) {
      if (
        !req.headers["content-length"] ||
        Number(req.headers["content-length"]) > 100 * 1024 * 1024
      )
        return send(res, 413);
      headers["content-type"] = type;
      headers["content-length"] = req.headers["content-length"];
      init.body = req;
      init.duplex = "half";
    } else {
      const data = await collect(req, 2 * 1024 * 1024);
      if (data.length) {
        if (type.split(";")[0].trim() !== "application/json")
          return send(res, 415);
        headers["content-type"] = "application/json";
        let input;
        try {
          input = JSON.parse(data);
        } catch {
          return send(res, 400);
        }
        if (
          /^\/api\/posts\/?$/.test(path) &&
          !(production ? ["draft"] : ["draft", "schedule"]).includes(input?.type)
        )
          return refuse(res);
        init.body = data;
      }
    }
  }
  const dest = api
    ? "http://backend:3000" + path.slice(4)
    : "http://frontend:4200" + path;
  const reply = await fetch(dest + url.search, init);
  if (reply.status >= 300 && reply.status < 400) {
    const target = new URL(reply.headers.get("location") || "/", origin);
    await reply.body?.cancel();
    if (
      ![
        new URL(origin).host,
        "frontend:4200",
        "localhost:4200",
        "0.0.0.0:4200",
      ].includes(target.host) ||
      target.pathname.startsWith("//")
    )
      return refuse(res);
    return redirect(res, target.pathname + target.search);
  }
  if (reply.status >= 500) {
    await reply.body?.cancel();
    return send(
      res,
      503,
      api
        ? JSON.stringify({
            message: "A operação não está disponível neste ambiente de teste.",
          })
        : "Não foi possível abrir a página. Tente novamente.",
      api ? "application/json" : "text/plain; charset=utf-8",
    );
  }
  if (!api && path.startsWith("/_next/static/") && reply.ok)
    res.setHeader("Cache-Control", "private, max-age=86400, immutable");
  const responseType =
    reply.headers.get("content-type") || "application/octet-stream";
  if (api && path === "/api/studio/export" && reply.ok)
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="relatorio-mali.csv"',
    );
  if (responseType.startsWith("text/event-stream")) {
    res.on("close", () => reply.body?.cancel().catch(() => {}));
  }
  res.writeHead(reply.status, { "Content-Type": responseType });
  if (reply.body) await pipeline(reply.body, res);
  else res.end();
}
// Reviewers and invitees never acquire an application session. Recheck
// validity and permissions on every request, including video range requests.
const temporary = new Map();
const entries = new Map();
const guestFiles = new Map([
  ["guest.html", "text/html; charset=utf-8"],
  ["guest.css", "text/css; charset=utf-8"],
  ["guest.js", "text/javascript; charset=utf-8"],
]);
function showGuest(res, key) {
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; img-src 'self'; font-src 'self'; media-src 'self'; style-src 'self'; script-src 'self'; form-action 'none'; connect-src 'self'",
  );
  return send(
    res,
    200,
    readFileSync(join(__dirname, key)),
    guestFiles.get(key),
  );
}
const guestRoute =
  /^\/(convite|revisao)\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\/midia\/([0-9]|1[0-9]))?$/;
async function guest(req, res, match, read) {
  const [, kind, id, item] = match;
  if (read && item === undefined) return showGuest(res, "guest.html");
  const deny = (
    status,
    message = "Acesso indisponível. Confira o código ou peça um novo convite.",
  ) =>
    send(
      res,
      status,
      JSON.stringify({ message }),
      "application/json; charset=utf-8",
    );
  if (
    (item !== undefined && (!read || kind !== "revisao")) ||
    (!read &&
      (req.method !== "POST" ||
        req.headers["content-type"]?.split(";")[0] !== "application/json"))
  )
    return deny(405);
  const key = "__Host-pq-g-" + id;
  const now = Date.now();
  for (const [k, v] of temporary) if (v.until <= now) temporary.delete(k);
  for (const [k, v] of entries) if (v.end <= now) entries.delete(k);
  const sessionId = readCookie(req, key);
  const active = temporary.get(sessionId);
  const allowed = active && active.id === id && active.kind === kind;
  let input;
  if (read) input = { action: "media", index: Number(item) };
  else {
    try {
      input = JSON.parse(await collect(req, 16000));
    } catch {
      return deny(400);
    }
    if (
      !input ||
      !["open", kind === "convite" ? "accept" : "respond"].includes(
        input.action,
      )
    )
      return deny(400);
  }
  const unlock = input.action === "open" && typeof input.code === "string";
  if (!unlock && !allowed) return deny(401);
  let tries;
  if (unlock) {
    tries = entries.get(id) || { count: 0, end: now + 300000 };
    if (tries.count >= 10 || entries.size >= 2048)
      return deny(429, "Aguarde cinco minutos para tentar de novo.");
    tries.count++;
    entries.set(id, tries);
  } else if (!read) {
    if (active.window < now) {
      active.window = now + 60000;
      active.count = 0;
    }
    if (++active.count > 35)
      return deny(429, "Aguarde um minuto para tentar de novo.");
  }
  const code = unlock ? input.code : active.code;
  const remote = await fetch("http://backend:3000/studio-guest/" + kind, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ ...input, id, code }),
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (remote.status >= 500) {
    await remote.body?.cancel();
    return deny(503, "O serviço está indisponível. Tente novamente.");
  }
  const data = await remote.json();
  if (!remote.ok) {
    if (allowed && !unlock && remote.status === 404)
      temporary.delete(sessionId);
    return deny(
      remote.status,
      [400, 403, 409, 429].includes(remote.status) &&
        typeof data.message === "string"
        ? data.message
        : undefined,
    );
  }
  if (read) {
    return typeof data.path === "string" &&
      /^\/uploads\/(?:pilot|\d{4}\/\d{2}\/\d{2})\/[\w-]+\.(?:mp4|jpg|jpeg|png|webp|gif|mov|webm|m4v|avif)$/i.test(
        data.path,
      )
      ? media(req, res, "/media" + data.path.slice(8))
      : deny(404);
  }
  if (unlock) {
    entries.delete(id);
    if (allowed) temporary.delete(sessionId);
    if (temporary.size >= 512) temporary.delete(temporary.keys().next().value);
    const ticket = randomBytes(32).toString("hex");
    const ttl = Math.min(
      10800,
      Math.ceil((Date.parse(data.expiresAt) - now) / 1000),
    );
    if (!(ttl > 0)) return deny(404);
    temporary.set(ticket, {
      id,
      kind,
      code,
      until: now + ttl * 1000,
      window: now + 60000,
      count: 0,
    });
    res.setHeader(
      "Set-Cookie",
      key +
        "=" +
        ticket +
        "; Path=/; Max-Age=" +
        ttl +
        "; HttpOnly; Secure; SameSite=Strict",
    );
  } else if (input.action === "accept") {
    temporary.delete(sessionId);
    res.setHeader(
      "Set-Cookie",
      key + "=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict",
    );
  }
  return send(
    res,
    200,
    JSON.stringify(data),
    "application/json; charset=utf-8",
  );
}

// Only a short-lived media copy is accessible without a session.
// This socket cannot publish, look up accounts or fetch library files.
function storyPhoto(req, res, path) {
  return new Promise((resolve, reject) => {
    const request = http.request({
      socketPath: "/run/story-assets/media.sock",
      method: req.method, path, agent: false, signal: AbortSignal.timeout(120000),
      headers: req.headers.range && /^bytes=\d{0,12}-\d{0,12}$/.test(req.headers.range)
        ? {Range: req.headers.range} : {},
    }, (reply) => {
      const size = Number(reply.headers["content-length"]);
      const video = path.endsWith(".mp4");
      const mime = video ? "video/mp4" : "image/jpeg";
      const partial = video && reply.statusCode === 206;
      const range = reply.headers["content-range"] || "";
      if (reply.statusCode === 416) {
        reply.resume();
        return resolve(send(res, 416));
      }
      if ((!partial && reply.statusCode !== 200) || reply.headers["content-type"] !== mime ||
          (partial && !/^bytes \d+-\d+\/\d+$/.test(range)) ||
          !Number.isSafeInteger(size) || size < 1 || size > (video ? 100 : 8) * 1024 * 1024) {
        reply.resume();
        return resolve(send(res, 404));
      }
      res.writeHead(reply.statusCode, {
        "Content-Type": mime, "Content-Length": size,
        ...(video ? {"Accept-Ranges": "bytes"} : {}),
        ...(partial ? {"Content-Range": range} : {}),
        "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      });
      pipeline(reply, res).then(resolve, reject);
    });
    request.on("error", reject);
    request.end();
  });
}

async function serve(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()",
  );
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; img-src 'self' data: blob:; connect-src 'self'; form-action 'self'",
  );
  if (
    !req.url.startsWith("/") ||
    req.url.startsWith("//") ||
    req.url.includes("\\") ||
    req.url.length > 6000
  )
    return send(res, 400);
  const url = new URL(req.url, origin);
  const path = url.pathname;
  if (url.origin !== origin || /%(?:2f|5c|2e|25|00)/i.test(path))
    return send(res, 400);
  if (production && process.env.MALI_LIVE_CHANNELS === "true" && path === "/api/public/ig-webhook") {
    if (req.url !== path || req.method !== "POST") return send(res, 405);
    const signature = req.headers["x-hub-signature-256"];
    if (!/^sha256=[0-9a-f]{64}$/.test(signature || "") ||
        req.headers["content-type"]?.split(";")[0].trim() !== "application/json")
      return send(res, 403);
    // Keep the exact signed bytes. Never forward the user's cookies or tenant headers.
    const reply = await fetch("http://backend:3000/public/ig-webhook", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { "content-type": "application/json", "x-hub-signature-256": signature },
      body: await collect(req, 1024 * 1024),
    });
    await reply.body?.cancel();
    return send(res, reply.status);
  }
  if (mcp && /^\/api\/studio-transfer\/m[uw]_[0-9a-f]{64}$/.test(path)) {
    const widget = path.startsWith("/api/studio-transfer/mw_");
    // Sandboxed widgets use a capability, never session cookies. No CORS
    // exception for ordinary uploads, OAuth, MCP or any other API route.
    if (widget && req.url === path) {
      if (req.headers.cookie || req.headers.authorization) return send(res, 403);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "no-store");
      if (req.method === "OPTIONS") {
        if (req.headers["access-control-request-method"] !== "POST") return send(res, 405);
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Postiz-Upload-Ticket");
        res.setHeader("Access-Control-Allow-Methods", "POST");
        return send(res, 204);
      }
    }
    const ticket = req.headers["x-postiz-upload-ticket"];
    const type = req.headers["content-type"];
    const length = Number(req.headers["content-length"]);
    if (req.method !== "POST" || req.url !== path || (!widget && req.headers.origin) ||
        !/^multipart\/form-data; *boundary=/.test(type || "") ||
        !/^[0-9a-f]{64}$/.test(ticket || "") || !Number.isSafeInteger(length) ||
        length < 1 || length > 101 * 1024 * 1024) return send(res, 400);
    const response = await fetch("http://backend:3000" + path.slice(4), {
      body: req, duplex: "half", method: "POST", redirect: "error",
      headers: { "x-postiz-upload-ticket": ticket, "content-type": type, "content-length": String(length) },
      signal: AbortSignal.timeout(180000),
    });
    res.setHeader("Cache-Control", "no-store");
    if (!response.ok) {
      await response.body?.cancel();
      return send(res, 400);
    }
    return send(res, 200, await response.text(), "application/json");
  }
  const endpoint = mcp?.machinePath(path);
  if (endpoint && req.url === path) {
    return mcp.forwardMachine(req, res, endpoint, { collect, send });
  }
  // No static email-claim or root issuer in this studio. Never fall back to
  // a browser login or the legacy server on an unsupported discovery path.
  if (mcp && process.env.MALI_MCP_DIRECT === "true" &&
      /^\/(?:api\/oauth\/userinfo|api\/mcp|(?:api\/)?\.well-known\/(?:oauth-protected-resource|oauth-authorization-server|openid-configuration))(?:\/|$)/.test(path))
    return send(res, 404);
  if (sso && path === sso.callback) {
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.method !== "POST" || req.headers.origin !== sso.endpoint || url.search ||
        req.headers["content-type"]?.split(";")[0].trim() !== "application/x-www-form-urlencoded")
      return send(res, 403);
    const params = new URLSearchParams((await collect(req, 10000)).toString("utf8"));
    const entry = ssoRequests.consume(readCookie(req, sso.browserCookie), params);
    const denied = () => enter(res, entry?.query || "", 401,
      "Não foi possível confirmar sua conta Mali. Confira o acesso da empresa. Se você já usava o Gmail no Mali Posts, escolha Entrar com Google.");
    if (!entry?.proof) return denied();
    return signIn(res, entry.target, entry.query, denied, "pilot/sso", entry.proof);
  }
  const read = req.method === "GET" || req.method === "HEAD";
  if (
    !read &&
    (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method) ||
      req.headers.origin !== origin)
  )
    return send(res, 403);
  if (path.startsWith("/story-media/")) {
    if (!production || !read || req.url !== path || !/^\/story-media\/[0-9a-f]{64}\.(?:jpg|mp4)$/.test(path))
      return send(res, 404);
    return storyPhoto(req, res, path);
  }
  const info = publicInfo.get(path.replace(/\/$/, ""));
  if (info) {
    if (!read) {
      res.setHeader("Allow", "GET, HEAD");
      return send(res, 405);
    }
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self'; style-src 'unsafe-inline'",
    );
    return send(res, 200, info, "text/html; charset=utf-8");
  }
  const id = (req.headers.cookie || "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(name + "="))
    ?.slice(name.length + 1);
  const external = path.match(guestRoute);
  if (external && !url.search) return guest(req, res, external, read);
  if (read && /^\/visita\/guest\.(js|css)$/.test(path))
    return showGuest(res, path.slice(8));
  if (/^\/(convite|revisao|visita)(\/|$)/.test(path)) return send(res, 404);
  const session = sessions.get(id);
  const valid = session?.until > Date.now();
  if (reconnect && /^\/(?:reconectar|integrations\/(?:connect|social))(?:\/|$)/.test(path)) {
    return reconnect(req, res, url, valid ? session : null, { send, redirect });
  }
  if (shares && path.startsWith("/p/") &&
      (url.searchParams.has("share") || url.searchParams.has("token"))) {
    const key = shares.shareTarget(url);
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!key || !read) return send(res, 404);
    if (!valid) return redirect(res, "/entrar" + loginQuery(url));
    const item = await shares.preview(key, shareIndex, session,
      readCookie(req, "showprofile") || profile);
    if (!item) return send(res, 404, "Prévia indisponível para esta conta.");
    return send(res, 200, req.method === "HEAD" ? "" : item, "text/html; charset=utf-8");
  }
  const requestedTarget = targetAfterLogin(url);
  const query = loginQuery(url);
  if (sso && path === "/entrar/mali") {
    if (read && valid) return redirect(res, requestedTarget);
    if (req.method !== "GET") return refuse(res);
    const entry = ssoRequests.begin(readCookie(req, sso.browserCookie), requestedTarget, query);
    if (!entry) return enter(res, query, 429, "Aguarde um instante e tente novamente.");
    res.setHeader("Set-Cookie", sso.browserCookie + "=" + entry.browser +
      "; Path=/; Max-Age=300; Secure; HttpOnly; SameSite=Lax");
    res.setHeader("Referrer-Policy", "no-referrer");
    return redirect(res, entry.location);
  }
  if (path === "/entrar/google" && googlePage) {
    if (read && valid) return redirect(res, requestedTarget);
    if (req.method === "GET") return challenge(req, res, query);
    if (req.method === "POST") return identify(req, res, requestedTarget, query, true);
    return refuse(res);
  }
  if (path === "/entrar") {
    if (read && valid) return redirect(res, requestedTarget);
    return read
      ? enter(res, query)
      : req.method === "POST"
        ? identify(req, res, requestedTarget, query)
        : refuse(res);
  }
  if (read && path === "/robots.txt")
    return send(res, 200, production
      ? robots.replace("User-agent: facebookexternalhit\n", "User-agent: facebookexternalhit\nAllow: /story-media/\n")
      : robots);
  if (read && (path === "/favicon.ico" || path === "/branding/mali-icon.svg"))
    return media(req, res, "/branding/mali-icon.svg");
  if (
    (read && path === "/auth/logout") ||
    (req.method === "POST" && path === "/api/user/logout")
  ) {
    sessions.delete(id);
    setSession(res, "");
    if (read) return redirect(res, "/entrar");
    return send(res, 200, "{}", "application/json");
  }
  const api = path.startsWith("/api/");
  if (!valid) {
    if (
      read &&
      !api &&
      !/^\/(?:uploads|_next|branding|icons|comparativo\/img)\//.test(path)
    )
      return redirect(res, "/entrar" + query);
    return send(res, 401);
  }
  if (
    read &&
    (path === "/" ||
      path === "/auth" ||
      path.startsWith("/auth/") ||
      path.startsWith("/p/"))
  )
    return redirect(res, requestedTarget);
  if (mcp && ((read && path === "/oauth/authorize") ||
      ((read || req.method === "POST") && path === "/api/oauth/authorize") ||
      (req.method === "DELETE" && /^\/api\/user\/approved-apps\/[\w-]{1,90}$/.test(path)))) {
    res.setHeader("Referrer-Policy", "no-referrer");
    return forward(req, res, url, api, session);
  }
  if (read && path === "/comparativo") return redirect(res, "/comparativo/");
  if (read && path === "/comparativo/") {
    return send(
      res,
      200,
      readFileSync("/comparativo/index.html"),
      "text/html; charset=utf-8",
    );
  }
  if (
    read &&
    /^\/comparativo\/(?:img\/[a-z0-9-]+\.jpg|comparativo\.pdf|guia\.css|guia\.js)$/.test(
      path,
    )
  )
    return media(req, res, path);
  if (
    read &&
    /^\/branding\/mali-(?:logo\.webp|apple-touch-icon\.png)$/.test(path)
  )
    return media(req, res, path);
  if (
    read &&
    /^\/uploads\/(?:pilot|\d{4}\/\d{2}\/\d{2})\/[a-zA-Z0-9_-]+\.(?:mp4|jpg|jpeg|png|webp|gif|mov|webm|m4v|mp3|avif)$/i.test(
      path,
    )
  )
    return media(req, res, "/media" + path.slice(8));
  if (api) {
    if (path.startsWith("/api/studio/instagram") &&
        (!production || process.env.MALI_INSTAGRAM_DELIVERY !== "true" ||
          path !== "/api/studio/instagram" || (!read && (req.method !== "POST" || url.search))))
      return refuse(res);
    if (path.startsWith("/api/studio/stories") &&
        (!production || path !== "/api/studio/stories" ||
          (!read && (req.method !== "POST" || url.search)))) return refuse(res);
    if (
      (production && process.env.MALI_LIVE_CHANNELS === "true" &&
        /^\/api\/integrations\/neuraltalk\/simulation\/?$/i.test(path)) ||
      gates.blocked.test(path) ||
      (gates.needsBrand.test(path) && path !== "/api/notifications/stream" && !req.headers.showprofile) ||
      !(read ? gates.read : gates.write).test(path)
    )
      return refuse(res);
    if (
      !read &&
      /^\/api\/media\//.test(path) &&
      !(
        /^\/api\/media\/(?:upload-simple|upload-server|information)$/.test(
          path,
        ) || req.method === "DELETE"
      )
    )
      return refuse(res);
    return forward(req, res, url, true, session);
  }
  if (
    !read ||
    /^\/(?:uploads|api|_next\/image|oauth|auth|integrations\/(?:social|connect)|provider|unsubscribe)(?:\/|$)/.test(
      path,
    )
  )
    return refuse(res);
  if (googleClient && path === "/marca/persona") {
    // Only this authenticated document needs the Google consent popup and Drive.
    const policy = res.getHeader("Content-Security-Policy");
    res.setHeader("Content-Security-Policy", policy
      .replace("script-src 'self' 'unsafe-inline';", "script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client;")
      .replace("style-src 'self' 'unsafe-inline';", "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style;")
      .replace("connect-src 'self';", "connect-src 'self' https://accounts.google.com/gsi/ https://www.googleapis.com/drive/v3/; frame-src https://accounts.google.com/gsi/;"));
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  }
  return forward(req, res, url, false, session);
}

http
  .createServer(
    { requestTimeout: 130000, headersTimeout: 15000 },
    (req, res) => {
      serve(req, res).catch((e) => {
        if (res.headersSent) return res.destroy();
        if (e instanceof RangeError) return send(res, 413);
        console.error(
          "Pilot request unavailable",
          e?.cause?.code || e?.code || e?.name,
        );
        return send(
          res,
          503,
          "Não foi possível abrir o painel. Tente novamente.",
        );
      });
    },
  )
  .listen(8080, "0.0.0.0");
