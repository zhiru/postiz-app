"use strict";
const el = (id) => document.getElementById(id);
const show = (id, visible) => (el(id).hidden = !visible);
const set = (id, str) => (el(id).textContent = str || "");
const date = (value) =>
  new Date(value).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
const invite = location.pathname.startsWith("/convite/");
const labels = {
  APPROVAL: "Aprovou",
  COMMENT: "Comentou",
  CHANGE_REQUEST: "Pediu ajustes",
};
let data,
  index = 0,
  busy = false,
  start,
  loading = false;
const broken = new Set();
function mayApprove() {
  return !busy && !loading && !broken.size;
}
function checkApproval() {
  el("approve").disabled = !mayApprove();
}
if (invite) {
  document.title = "Convite privado · Mali Posts";
  set("title", "Convite privado");
}
async function api(body) {
  const res = await fetch(location.pathname, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const obj = await res.json().catch(() => ({}));
  if (!res.ok) {
    if ([401, 404].includes(res.status)) {
      show("access", true);
      show("content", false);
      el("asset").replaceChildren();
      set("caption", "");
      el("history").replaceChildren();
      data = undefined;
    }
    if (res.status === 409) show("refresh", true);
    throw new Error(
      obj.message || "Não foi possível concluir. Atualize e confira o convite.",
    );
  }
  return obj;
}
function message(str, error = false) {
  if (!el("access").hidden) {
    set("error", str);
    return;
  }
  set("message", str);
  el("message").dataset.error = String(error);
  if (str) el("message").focus();
}
async function guard(fn) {
  if (busy) return;
  busy = true;
  document
    .querySelectorAll("button:not(#prev):not(#next)")
    .forEach((b) => (b.disabled = true));
  try {
    message("");
    await fn();
  } catch (e) {
    message(
      e instanceof TypeError
        ? "Confira a conexão e tente novamente."
        : e.message,
      true,
    );
  } finally {
    busy = false;
    document
      .querySelectorAll("button:not(#prev):not(#next)")
      .forEach((b) => (b.disabled = false));
    checkApproval();
  }
}
function asset(i = 0) {
  if (!data || i < 0 || i >= data.media.length) return;
  index = i;
  loading = true;
  checkApproval();
  const item = data.media[i];
  const node = document.createElement(item.video ? "video" : "img");
  if (item.video) {
    node.setAttribute("aria-label", item.alt || "Vídeo");
    node.controls = true;
    node.playsInline = true;
    node.preload = "metadata";
    const position = () =>
      set(
        "position",
        (data.media.length > 1 ? "Lâmina " + (i + 1) + " · " : "") +
          "No vídeo em " +
          Math.floor(node.currentTime / 60) +
          ":" +
          String(Math.floor(node.currentTime % 60)).padStart(2, "0"),
      );
    node.ontimeupdate = () => {
      if (data && el("asset").contains(node)) position();
    };
    position();
  } else {
    node.alt = item.alt || "Lâmina " + (i + 1);
    set("position", data.media.length > 1 ? "Na lâmina " + (i + 1) : "");
  }
  const ready = () => {
    if (!el("asset").contains(node)) return;
    loading = false;
    broken.delete(i);
    checkApproval();
  };
  if (item.video) node.onloadedmetadata = ready;
  else node.onload = ready;
  node.onerror = () => {
    if (!el("asset").contains(node)) return;
    loading = false;
    broken.add(i);
    checkApproval();
    show("refresh", true);
    message(
      "A mídia não está disponível. Atualize a revisão antes de aprovar.",
      true,
    );
  };
  node.src = location.pathname + "/midia/" + i;
  el("asset").replaceChildren(node);
  show("paging", data.media.length > 1);
  el("prev").disabled = i === 0;
  el("next").disabled = i === data.media.length - 1;
  set("count", "Lâmina " + (i + 1) + " de " + data.media.length);
}
el("prev").onclick = () => asset(index - 1);
el("next").onclick = () => asset(index + 1);
el("asset").addEventListener(
  "touchstart",
  (e) => {
    start = e.touches.length === 1 ? e.touches[0] : null;
  },
  { passive: true },
);
el("asset").addEventListener(
  "touchend",
  (e) => {
    if (!data || !start || data.media[index].video) return;
    const end = e.changedTouches[0],
      dx = start.clientX - end.clientX;
    if (
      Math.abs(dx) > 40 &&
      Math.abs(dx) > Math.abs(start.clientY - end.clientY) * 1.5
    )
      asset(index + Math.sign(dx));
    start = null;
  },
  { passive: true },
);
el("preview").onkeydown = (e) => {
  if (
    e.target.tagName !== "VIDEO" &&
    ["ArrowLeft", "ArrowRight"].includes(e.key)
  ) {
    e.preventDefault();
    asset(index + (e.key === "ArrowLeft" ? -1 : 1));
  }
};
function historyList() {
  const list = el("history");
  list.replaceChildren();
  if (!data.history?.length) return;
  const h = document.createElement("h2");
  h.textContent = "Respostas deste link";
  list.append(h);
  for (const v of data.history) {
    const article = document.createElement("article");
    const title = document.createElement("strong");
    title.textContent = v.by + " · " + labels[v.kind];
    const meta = document.createElement("small");
    meta.textContent = [v.position, date(v.at)].filter(Boolean).join(" · ");
    article.append(title, meta, document.createTextNode(v.note || ""));
    list.append(article);
  }
}
async function openReview(code) {
  data = await api({ action: "open", code });
  loading = false;
  checkApproval();
  el("code").value = "";
  show("access", false);
  show("content", true);
  show("refresh", !!data.waiting);
  set("subject", data.title || data.channel);
  set("expiry", "Acesso até " + date(data.expiresAt) + " · Brasília");
  show("preview", !invite && data.media.length > 0);
  show("feedback", !invite);
  el("email").required = !invite;
  show("approve", !!data.approve);
  show("change", !!data.approve);
  show("comment", !!data.comment);
  show("accept", invite);
  show("respond", invite || data.approve || data.comment);
  if (invite) {
    set(
      "meta",
      data.kind === "channel"
        ? "Vincular canal de teste à marca " + data.brand
        : "Equipe · " +
            { MANAGER: "Gerente", EDITOR: "Editor", VIEWER: "Leitor" }[
              data.role
            ],
    );
    set("action", "Confirmar convite");
    set(
      "consent",
      data.kind === "channel"
        ? "Esta conexão é simulada e não usa contas externas."
        : "Este convite simula a entrada na equipe. O perfil de teste não tem senha nem acesso ao painel.",
    );
  } else {
    set(
      "meta",
      [
        data.channel,
        "Versão " + data.edition,
        date(data.date) + " · Brasília",
      ].join(" · "),
    );
    set("caption", data.caption);
    set("consent", data.waiting ? "Aguardando a revisão interna. Atualize este link depois da revisão."
      : data.automatic ? "A aprovação final solicita o agendamento no horário indicado acima."
      : "A equipe verá sua decisão. A aprovação mantém a peça em rascunho.");
    if (data.media.length) asset();
    if (data.waiting) set("message", "Aguardando a revisão interna.");
    else if (!data.approve && !data.comment)
      set("message", "Este link permite apenas visualizar a publicação.");
    historyList();
  }
  el("subject").focus();
}
el("access").onsubmit = (e) => {
  e.preventDefault();
  guard(() => openReview(el("code").value.trim()));
};
el("refresh").onclick = () => guard(() => openReview());
el("respond").onsubmit = (e) => {
  e.preventDefault();
  const kind = e.submitter?.value;
  if (!kind) return;
  const name = el("name").value.trim();
  if (!name) return message("Informe seu nome.", true);
  if (kind === "ACCEPT")
    return guard(async () => {
      await api({ action: "accept", name });
      show("respond", false);
      message("Convite de teste aceito. Você já pode fechar a página.");
    });
  if (kind === "APPROVAL" && !mayApprove())
    return message("Confira as mídias antes de aprovar.", true);
  const note = el("note").value.trim();
  if (kind !== "APPROVAL" && !note) {
    el("note").focus();
    return message("Escreva sua observação antes de enviar.", true);
  }
  const video = el("asset").querySelector("video");
  if (video) video.pause();
  const position =
    kind !== "APPROVAL" && data.media.length
      ? video
        ? Math.floor(video.currentTime)
        : index
      : undefined;
  if (
    kind === "APPROVAL" &&
    !window.confirm(
      "Aprovar a versão " +
        data.edition +
        (data.automatic ? " e agendar para " + date(data.date) + " (Brasília)?" :
          "? A equipe receberá sua decisão. Nada será publicado."),
    )
  )
    return;
  guard(async () => {
    const result = await api({
      action: "respond",
      name,
      email: el("email").value.trim(),
      note,
      kind,
      sequence: data.sequence,
      confirmSchedule: kind === "APPROVAL" && !!data.automatic,
      position,
      mediaIndex: position === undefined ? undefined : index,
    });
    data.sequence = result.sequence;
    el("note").value = "";
    if (result.schedule === "SCHEDULED") {
      show("respond", false);
      show("refresh", false);
      set("consent", "");
      message("Aprovação registrada. Publicação agendada.");
      return;
    }
    const state = await api({ action: "open" }).catch(() => null);
    show("refresh", !state || !!state.waiting);
    if (!state) show("respond", false);
    if (state && data) {
      data = state;
      show("approve", !!data.approve);
      show("change", !!data.approve);
      show("respond", !!data.approve || !!data.comment);
      historyList();
    }
    message(
      kind === "APPROVAL"
        ? result.schedule === "NEEDS_ATTENTION" ? "Aprovação registrada. A equipe precisa conferir o agendamento."
          : "Aprovação registrada. Nenhuma publicação foi agendada."
        : kind === "COMMENT"
          ? "Comentário registrado."
          : "Pedido de ajustes registrado.",
    );
  });
};
