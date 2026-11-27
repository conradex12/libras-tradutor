// Modo Português → Libras.
// Usa o VLibras Widget (governo federal). O widget só é baixado quando este modo é aberto
// e fica escondido nos outros modos. Precisa de internet.
//
// Como o widget funciona (documentação oficial): com o painel aberto, o usuário passa o mouse
// sobre um texto da página e clica nele; o avatar então faz os sinais.

const ROOT = "https://vlibras.gov.br/app";
const SCRIPT_URL = ROOT + "/vlibras-plugin.js";
const PLACEHOLDER = "O texto que você escrever aparece aqui.";

const $ = (id) => document.getElementById(id);
const host = () => document.querySelector("[vw]");
const accessButton = () => document.querySelector("[vw-access-button]");
const inPortuguese = () => document.body.dataset.view === "portugues";

let widget = null;
let loading = null;
let autoOpened = false;

function loadWidget() {
  if (widget) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      try {
        widget = new window.VLibras.Widget(ROOT);
        resolve();
      } catch (e) {
        script.remove();
        reject(e);
      }
    };
    script.onerror = () => { script.remove(); reject(new Error("VLibras indisponível")); };
    document.head.append(script);
  }).catch((e) => { loading = null; throw e; });
  return loading;
}

function setState(state, text) {
  const el = $("vlStatus");
  el.dataset.state = state;
  el.textContent = text;
  $("vlRetry").hidden = state !== "err";
}

// Abre o painel do avatar, o mesmo efeito de tocar no ícone flutuante do VLibras.
function openAvatar() {
  accessButton()?.click();
  autoOpened = true;
}

export async function enter() {
  host()?.classList.remove("vw-off");
  if (!widget) setState("loading", "Carregando o VLibras…");
  try {
    await loadWidget();
  } catch {
    if (inPortuguese()) setState("err", "Sem conexão com o VLibras. Ele precisa de internet.");
    return;
  }
  if (!inPortuguese()) return;
  setState("ok", "VLibras pronto. Toque no ícone dele para abrir ou fechar o avatar.");
  if (!autoOpened) setTimeout(() => { if (inPortuguese() && !autoOpened) openAvatar(); }, 700);
}

export function leave() {
  host()?.classList.add("vw-off");
}

// ---- Formulário ------------------------------------------------------------------
const input = $("ptInput");
const preview = $("ptPreview");

function showText() {
  const value = input.value.trim();
  preview.textContent = value || PLACEHOLDER;
  preview.classList.toggle("empty", !value);
  return value;
}

// O widget não tem função para traduzir um texto por código. Este botão apenas repete o gesto
// documentado (passar o mouse e clicar no texto). Se o widget ignorar, o gesto manual funciona.
async function sendToAvatar() {
  const value = showText();
  if (!value) { input.focus(); return; }
  await enter();
  if (!widget) return;
  if (!autoOpened) openAvatar();
  setTimeout(() => {
    try {
      preview.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      preview.click();
    } catch {}
  }, 500);
}

input.addEventListener("input", showText);
$("ptSend").addEventListener("click", sendToAvatar);
$("ptClear").addEventListener("click", () => { input.value = ""; showText(); input.focus(); });
$("vlRetry").addEventListener("click", () => enter());
document.querySelectorAll("[data-phrase]").forEach((b) =>
  b.addEventListener("click", () => { input.value = b.dataset.phrase; showText(); input.focus(); }));
showText();
