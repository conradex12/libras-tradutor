// Navegação entre as três telas: início, câmera (Libras → Português) e VLibras (Português → Libras).
// A rota fica no endereço (#/camera, #/portugues), então o botão "voltar" do navegador funciona.
//
// O reconhecimento por câmera (camera.js) é carregado só quando você abre esse modo. Assim, o
// início e o VLibras continuam funcionando mesmo se o MediaPipe não puder ser baixado.

import { enter as enterPortuguese, leave as leavePortuguese } from "./vlibras.js";

const $ = (selector) => document.querySelector(selector);

const VIEWS = {
  home: { el: "#view-home", title: "Libras Tradutor" },
  camera: { el: "#view-camera", title: "Libras → Português – Libras Tradutor" },
  portugues: { el: "#view-portugues", title: "Português → Libras – Libras Tradutor" },
};

let cameraModule = null;
function loadCamera() {
  cameraModule ||= import("./camera.js").catch((error) => { cameraModule = null; throw error; });
  return cameraModule;
}

function currentKey() {
  const key = location.hash.replace(/^#\/?/, "");
  return Object.hasOwn(VIEWS, key) ? key : "home";
}

async function route() {
  const key = currentKey();
  const previous = document.body.dataset.view;

  for (const [name, view] of Object.entries(VIEWS)) $(view.el).hidden = name !== key;
  document.body.dataset.view = key;
  document.title = VIEWS[key].title;

  if (previous && previous !== key) {
    window.scrollTo(0, 0);
    $(VIEWS[key].el).querySelector("h1")?.focus({ preventScroll: true });
  }

  if (key === "portugues") enterPortuguese(); else leavePortuguese();

  if (key === "camera") {
    try {
      const camera = await loadCamera();
      if (currentKey() === "camera") camera.start();   // o usuário pode ter saído enquanto carregava
    } catch (error) {
      console.error(error);
      const status = $("#status");
      status.textContent = "Não foi possível carregar o reconhecimento de mãos. Verifique a internet.";
      status.dataset.state = "err";
    }
  } else if (cameraModule) {
    cameraModule.then((camera) => camera.stop()).catch(() => {});
  }
}

window.addEventListener("hashchange", route);
route();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
