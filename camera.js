import {
  HandLandmarker,
  FilesetResolver,
  DrawingUtils,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

// Modo câmera (Libras → Português).
// Use start() ao abrir a tela e stop() ao sair: a câmera só fica ligada enquanto o modo está aberto.

// ---- Parâmetros ajustáveis ------------------------------------------------
const K = 5;                 // vizinhos do k-NN
const MAX_DIST = 1.6;        // acima disso, a mão não se parece com nada treinado
const MIN_CONF = 0.6;        // fração mínima de votos para aceitar a letra
const SMOOTH_N = 8;          // janela de suavização (frames)
const SMOOTH_MIN = 6;        // votos mínimos dentro da janela
const HOLD_MS = 900;         // tempo segurando o sinal para confirmar a letra
const RELEASE_MS = 350;      // tempo sem mão para liberar repetição da mesma letra
const REC_TOTAL = 40;        // exemplos por gravação
const REC_GAP_MS = 80;       // intervalo mínimo entre exemplos gravados
const STORE_KEY = "libras-samples-v1";
const DYNAMIC_STORE_KEY = "libras-dynamic-samples-v1";
const DYNAMIC_FRAMES = 30;
const DYNAMIC_LABELS = ["J", "Z"];
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

// ---- Elementos -------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const video = $("video"), overlay = $("overlay"), stage = $("stage");
const ctx = overlay.getContext("2d");
const badge = $("badge"), statusEl = $("status");
const textEl = $("text");

// ---- Estado ----------------------------------------------------------------
let landmarker = null;
let drawing = null;
let facing = "user";
let stream = null;
let samples = loadSamples();         // cache local e fallback
let dynamicSamples = loadDynamicSamples();
let serverStorage = false;
let dynamicCapture = null;
let dynamicTrainingLabel = "J";
let selected = "A";
let recording = 0;                   // quantos exemplos ainda faltam gravar
let lastRecAt = 0;
let history = [];
let heldLetter = null, heldSince = 0;
let locked = false;                  // true depois de confirmar, até soltar/mudar
let lastHandAt = 0;
let text = "";
let lastVideoTime = -1;
let running = false;                 // modo câmera aberto
let rafId = 0;
let session = 0;                     // invalida inicializações antigas se o usuário sair rápido
let modelPromise = null;
let dataPromise = null;

// ---- Armazenamento ---------------------------------------------------------
function loadSamples() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
}
function loadDynamicSamples() {
  try { return JSON.parse(localStorage.getItem(DYNAMIC_STORE_KEY)) || {}; } catch { return {}; }
}
async function saveToComputer(kind, data) {
  try {
    const response = await fetch("/api/dataset/" + kind, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data })
    });
    if (!response.ok) throw new Error("Falha ao gravar no banco");
    serverStorage = true;
    $("storageInfo").textContent = "Banco local conectado · dados salvos no computador";
  } catch (error) {
    serverStorage = false;
    $("storageInfo").textContent = "Servidor/banco indisponível · usando armazenamento temporário do navegador";
    console.warn(error);
  }
}
function saveDynamicSamples() {
  try { localStorage.setItem(DYNAMIC_STORE_KEY, JSON.stringify(dynamicSamples)); } catch {}
  saveToComputer("dynamic", dynamicSamples);
}
function saveSamples() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(samples)); } catch {}
  saveToComputer("static", samples);
}
async function loadComputerData() {
  try {
    const response = await fetch("/api/datasets");
    if (!response.ok) throw new Error("API indisponível");
    const data = await response.json();
    if (data.static && Object.keys(data.static).length) samples = data.static;
    else if (Object.keys(samples).length) await saveToComputer("static", samples);
    if (data.dynamic && Object.keys(data.dynamic).length) dynamicSamples = data.dynamic;
    else if (Object.keys(dynamicSamples).length) await saveToComputer("dynamic", dynamicSamples);
    localStorage.setItem(STORE_KEY, JSON.stringify(samples));
    localStorage.setItem(DYNAMIC_STORE_KEY, JSON.stringify(dynamicSamples));
    serverStorage = true;
    $("storageInfo").textContent = "Banco local conectado · dados salvos no computador";
  } catch {
    $("storageInfo").textContent = "Banco local indisponível · confira se iniciou pelo iniciar.bat";
  }
}
const totalSamples = () => Object.values(samples).reduce((n, a) => n + a.length, 0);

// ---- Características da mão ------------------------------------------------
// Translada para o pulso, corrige a proporção da imagem, normaliza a escala e
// espelha mãos "Left" para que as duas mãos usem os mesmos exemplos.
function features(lm, label) {
  const aspect = (video.videoWidth || 4) / (video.videoHeight || 3);
  const flip = label === "Left" ? -1 : 1;
  const w = lm[0];
  const pts = lm.map((p) => [
    (p.x - w.x) * aspect * flip,
    p.y - w.y,
    (p.z - w.z) * aspect,
  ]);
  const scale = Math.max(...pts.map((p) => Math.hypot(p[0], p[1], p[2]))) || 1;
  return pts.flat().map((v) => v / scale);
}

function dist(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}

// ---- Classificador k-NN ----------------------------------------------------
function classify(f) {
  const all = [];
  for (const [letter, arr] of Object.entries(samples))
    for (const s of arr) all.push([dist(f, s), letter]);
  if (all.length < K) return null;
  all.sort((a, b) => a[0] - b[0]);
  if (all[0][0] > MAX_DIST) return null;
  const votes = {};
  let sum = 0;
  for (const [d, l] of all.slice(0, K)) {
    const w = 1 / (d + 0.05);
    votes[l] = (votes[l] || 0) + w;
    sum += w;
  }
  const [best, score] = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
  return score / sum >= MIN_CONF ? best : null;
}

// ---- Reconhecimento de movimentos J/Z -------------------------------------
function resampleSequence(seq, count = DYNAMIC_FRAMES) {
  if (!seq.length) return [];
  if (seq.length === 1) return Array.from({length: count}, () => seq[0]);
  return Array.from({length: count}, (_, i) => {
    const pos = i * (seq.length - 1) / (count - 1);
    const lo = Math.floor(pos), hi = Math.min(seq.length - 1, lo + 1), t = pos - lo;
    return seq[lo].map((v, j) => v * (1 - t) + seq[hi][j] * t);
  });
}
function sequenceDistance(a, b) {
  const n=a.length, m=b.length, band=Math.max(5, Math.abs(n-m)+3);
  let prev=new Array(m+1).fill(Infinity), curr=new Array(m+1).fill(Infinity); prev[0]=0;
  for(let i=1;i<=n;i++) { curr.fill(Infinity); for(let j=Math.max(1,i-band);j<=Math.min(m,i+band);j++) {
    curr[j]=dist(a[i-1],b[j-1])+Math.min(prev[j],curr[j-1],prev[j-1]);
  } [prev,curr]=[curr,prev]; }
  return prev[m]/(n+m);
}
function classifyMovement(seq) {
  const query=resampleSequence(seq), ranked=[];
  for(const label of DYNAMIC_LABELS) for(const example of dynamicSamples[label]||[]) {
    if(Array.isArray(example)&&example.length) ranked.push({label,score:sequenceDistance(query,example)});
  }
  ranked.sort((a,b)=>a.score-b.score);
  return ranked.length && ranked[0].score < 0.42 ? ranked[0].label : null;
}
function startMovementCapture(mode,label=null) {
  if(!landmarker) return;
  dynamicCapture={mode,label,frames:[],lastAt:0};
  setStatus(mode==='train'?`Gravando movimento ${label}…`:'Faça o movimento J ou Z…');
  $("btnMoveTrain").disabled=true; $("btnMoveStart").disabled=true; $("btnMoveFinish").disabled=false;
  $("moveProgress").textContent='Faça o movimento completo e finalize a captura.';
}
function finishMovementCapture() {
  if(!dynamicCapture) return;
  const capture=dynamicCapture; dynamicCapture=null;
  $("btnMoveTrain").disabled=false; $("btnMoveStart").disabled=false; $("btnMoveFinish").disabled=true;
  if(capture.frames.length<8) { setStatus('Movimento muito curto. Tente novamente.'); return; }
  const seq=resampleSequence(capture.frames);
  if(capture.mode==='train') {
    (dynamicSamples[capture.label] ||= []).push(seq); saveDynamicSamples(); updateDynamicInfo();
    setStatus(`Exemplo de ${capture.label} salvo`);
  } else {
    const letter=classifyMovement(capture.frames);
    if(letter) addText(letter); showBadge(letter);
    setStatus(letter?`Movimento reconhecido: ${letter}`:'Não reconhecido. Grave mais exemplos.');
  }
}
function updateDynamicInfo() {
  $("dynamicInfo").textContent=`J: ${(dynamicSamples.J||[]).length} exemplos · Z: ${(dynamicSamples.Z||[]).length} exemplos. Grave 8–12 ou mais de cada letra.`;
}
function captureDynamicFrame(feature) {
  if(!dynamicCapture) return;
  const now=performance.now();
  if(now-dynamicCapture.lastAt<45) return;
  dynamicCapture.lastAt=now; dynamicCapture.frames.push(feature);
  $("moveProgress").textContent=`${dynamicCapture.frames.length} quadros capturados`;
}

// ---- Câmera ----------------------------------------------------------------
function stopStream() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
}

async function startCamera(token = session) {
  stopStream();
  setStatus("Abrindo câmera…");
  let media;
  try {
    media = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: facing, width: { ideal: 960 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (e) {
    if (token === session) setStatus("Câmera bloqueada ou indisponível. Permita o acesso no navegador.", "err");
    return false;
  }
  if (token !== session) { media.getTracks().forEach((t) => t.stop()); return false; }
  stream = media;
  video.srcObject = stream;
  await new Promise((r) => { video.onloadedmetadata = r; if (video.readyState >= 1) r(); });
  try { await video.play(); } catch { return false; }
  if (token !== session) return false;
  overlay.width = video.videoWidth;
  overlay.height = video.videoHeight;
  stage.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
  stage.classList.toggle("back", facing === "environment");
  // O botão de trocar câmera só faz sentido com duas ou mais câmeras.
  navigator.mediaDevices.enumerateDevices()
    .then((list) => { $("btnCam").hidden = list.filter((d) => d.kind === "videoinput").length < 2; })
    .catch(() => {});
  return true;
}

async function loadModel() {
  setStatus("Carregando modelo de mão…");
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: "VIDEO",
    numHands: 1,
  });
  try {
    landmarker = await HandLandmarker.createFromOptions(fileset, opts("GPU"));
  } catch {
    landmarker = await HandLandmarker.createFromOptions(fileset, opts("CPU"));
  }
  drawing = new DrawingUtils(ctx);
}

// ---- Loop principal --------------------------------------------------------
function loop() {
  if (!running) { rafId = 0; return; }
  rafId = requestAnimationFrame(loop);
  if (!landmarker || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;

  const now = performance.now();
  const res = landmarker.detectForVideo(video, now);
  ctx.clearRect(0, 0, overlay.width, overlay.height);

  if (!res.landmarks || res.landmarks.length === 0) {
    onNoHand(now);
    return;
  }
  const lm = res.landmarks[0];
  const label = res.handedness?.[0]?.[0]?.categoryName || "Right";
  drawing.drawConnectors(lm, HandLandmarker.HAND_CONNECTIONS, { color: "#38bdf8", lineWidth: 3 });
  drawing.drawLandmarks(lm, { color: "#f1f5f9", fillColor: "#0f172a", radius: 3 });
  lastHandAt = now;

  const f = features(lm, label);
  captureDynamicFrame(f);

  if (recording > 0) {
    if (now - lastRecAt >= REC_GAP_MS) {
      (samples[selected] ||= []).push(f.map((v) => +v.toFixed(4)));
      lastRecAt = now;
      recording--;
      updateProgress();
      if (recording === 0) { saveSamples(); renderLetters(); updateTrainInfo(); setStatus("Gravação concluída"); }
    }
    setHold((REC_TOTAL - recording) / REC_TOTAL);
    showBadge(selected);
    return;
  }

  const raw = classify(f);
  history.push(raw);
  if (history.length > SMOOTH_N) history.shift();
  const counts = {};
  history.forEach((l) => l && (counts[l] = (counts[l] || 0) + 1));
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  const stable = top && top[1] >= SMOOTH_MIN ? top[0] : null;

  showBadge(stable);
  handleHold(stable, now);
  if (totalSamples() < K) setStatus("Treine algumas letras primeiro", "warn");
  else setStatus("Mão detectada", "ok");
}

function onNoHand(now) {
  history = [];
  showBadge(null);
  setHold(0);
  heldLetter = null;
  if (now - lastHandAt > RELEASE_MS) locked = false;
  if (!recording) {
    if (totalSamples() < K) setStatus("Treine algumas letras primeiro", "warn");
    else setStatus("Mostre a mão para a câmera", "ok");
  }
}

function handleHold(letter, now) {
  if (!letter) { heldLetter = null; setHold(0); return; }
  if (letter !== heldLetter) {
    heldLetter = letter;
    heldSince = now;
    locked = false;               // mudou de letra: libera
    setHold(0);
    return;
  }
  if (locked) { setHold(1); return; }
  const p = Math.min(1, (now - heldSince) / HOLD_MS);
  setHold(p);
  if (p >= 1) {
    locked = true;
    addText(letter);
  }
}

// Anel de progresso em volta da letra (0 a 1).
function setHold(p) { badge.style.setProperty("--p", String(p)); }

function showBadge(letter) {
  badge.textContent = letter || "—";
  badge.classList.toggle("none", !letter);
}
function setStatus(s, state = "") {
  if (statusEl.textContent === s && statusEl.dataset.state === state) return;
  statusEl.textContent = s;
  statusEl.dataset.state = state;
}

// ---- Texto e voz -----------------------------------------------------------
function renderText() {
  textEl.innerHTML = "";
  textEl.append(document.createTextNode(text));
  const c = document.createElement("span");
  c.className = "cursor"; c.textContent = "|"; c.setAttribute("aria-hidden", "true");
  textEl.append(c);
  textEl.classList.toggle("empty", !text);
}
function addText(ch) { text += ch; renderText(); }

function speak(t) {
  if (!t.trim() || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(t);
  u.lang = "pt-BR";
  speechSynthesis.speak(u);
}

$("btnSpace").onclick = () => {
  if (!text || text.endsWith(" ")) return;
  const last = text.split(" ").pop();
  text += " "; renderText();
  if ($("autoSpeak").checked) speak(last);
};
$("btnBack").onclick = () => { text = text.slice(0, -1); renderText(); };
$("btnClear").onclick = () => { text = ""; renderText(); };
$("btnSpeak").onclick = () => speak(text);

// ---- Abas ------------------------------------------------------------------
function setTab(train) {
  $("paneTr").classList.toggle("hidden", train);
  $("paneTrain").classList.toggle("hidden", !train);
  $("tabTr").classList.toggle("on", !train);
  $("tabTrain").classList.toggle("on", train);
  $("tabTr").setAttribute("aria-selected", String(!train));
  $("tabTrain").setAttribute("aria-selected", String(train));
  recording = 0; updateProgress();
}
$("tabTr").onclick = () => setTab(false);
$("tabTrain").onclick = () => setTab(true);

// ---- Treino ----------------------------------------------------------------
function renderLetters() {
  const box = $("letters");
  box.innerHTML = "";
  for (const l of LETTERS) {
    const n = samples[l]?.length || 0;
    const b = document.createElement("button");
    b.innerHTML = `${l}<span>${n}</span>`;
    if (l === selected) b.classList.add("sel");
    if (n >= REC_TOTAL) b.classList.add("has");
    b.onclick = () => { selected = l; recording = 0; updateProgress(); renderLetters(); };
    box.append(b);
  }
}
function updateProgress() {
  const done = recording ? REC_TOTAL - recording : 0;
  $("prog").firstElementChild.style.width = (done / REC_TOTAL) * 100 + "%";
  $("btnRec").disabled = recording > 0;
}
function updateTrainInfo() {
  const trained = Object.keys(samples).filter((l) => samples[l].length).length;
  $("trainInfo").textContent =
    `${totalSamples()} exemplos em ${trained} letra(s).`;
}

$("btnRec").onclick = () => {
  if (!landmarker) return;
  recording = REC_TOTAL; lastRecAt = 0; updateProgress();
  setStatus(`Gravando "${selected}"…`);
};
$("btnDelLetter").onclick = () => {
  delete samples[selected]; saveSamples(); renderLetters(); updateTrainInfo();
};
$("btnDelAll").onclick = () => {
  if (confirm("Apagar todos os exemplos gravados?")) {
    samples = {}; saveSamples(); renderLetters(); updateTrainInfo();
  }
};
$("btnExport").onclick = () => {
  const blob = new Blob([JSON.stringify({ static: samples, dynamic: dynamicSamples }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "libras-dados-treinamento.json";
  a.click();
  URL.revokeObjectURL(a.href);
};
$("btnImport").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const imported = JSON.parse(await f.text());
    const data = imported.static || imported;
    if (imported.dynamic) {
      for (const label of DYNAMIC_LABELS) {
        if (Array.isArray(imported.dynamic[label])) dynamicSamples[label] = [...(dynamicSamples[label] || []), ...imported.dynamic[label]];
      }
      saveDynamicSamples(); updateDynamicInfo();
    }
    for (const [l, arr] of Object.entries(data)) {
      if (!LETTERS.includes(l) || !Array.isArray(arr)) continue;
      (samples[l] ||= []).push(...arr.filter((s) => Array.isArray(s) && s.length === 63));
    }
    saveSamples(); renderLetters(); updateTrainInfo();
    setStatus("Dados importados");
  } catch { setStatus("Arquivo inválido"); }
  e.target.value = "";
};

$("btnExportCsv").onclick = () => {
  const rows = ["tipo,letra,exemplo,quadro,coordenadas"];
  for (const [letter, arr] of Object.entries(samples)) arr.forEach((features, i) =>
    rows.push(["estatico", letter, i + 1, 1, '"' + features.join(" ") + '"'].join(",")));
  for (const label of DYNAMIC_LABELS) (dynamicSamples[label] || []).forEach((seq, i) =>
    seq.forEach((features, frame) => rows.push(["movimento", label, i + 1, frame + 1, '"' + features.join(" ") + '"'].join(","))));
  const blob = new Blob(["﻿" + rows.join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = "libras-dados-treinamento.csv"; a.click(); URL.revokeObjectURL(a.href);
};

// ---- Treino dos movimentos J/Z --------------------------------------------
$("dynamicLetter").onchange = (e) => { dynamicTrainingLabel=e.target.value; };
$("btnMoveTrain").onclick = () => startMovementCapture("train",dynamicTrainingLabel);
$("btnMoveStart").onclick = () => startMovementCapture("test");
$("btnMoveFinish").onclick = finishMovementCapture;

// ---- Trocar câmera ---------------------------------------------------------
$("btnCam").onclick = async () => {
  facing = facing === "user" ? "environment" : "user";
  let ok = await startCamera(session);
  if (!ok) { facing = facing === "user" ? "environment" : "user"; ok = await startCamera(session); }
  if (ok && running && !rafId) loop();
};

// ---- Abrir e fechar o modo câmera ------------------------------------------
export async function start() {
  if (running) return;
  running = true;
  const token = ++session;
  lastVideoTime = -1;
  setStatus("Iniciando…");
  dataPromise ||= loadComputerData();
  await dataPromise;
  if (token !== session) return;
  renderText(); renderLetters(); updateTrainInfo(); updateDynamicInfo(); updateProgress();
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus("A câmera só funciona em localhost ou HTTPS.", "err");
    return;
  }
  let cameraOk = false;
  try {
    modelPromise ||= loadModel().catch((e) => { modelPromise = null; throw e; });
    [, cameraOk] = await Promise.all([modelPromise, startCamera(token)]);
  } catch (e) {
    console.error(e);
    if (token === session) {
      stopStream();
      setStatus("Não foi possível carregar o reconhecimento de mãos. Verifique a internet.", "err");
    }
    return;
  }
  if (token !== session || !cameraOk) return;
  if (totalSamples() < K) setStatus("Vá em “Treinar” e grave suas letras", "warn");
  else setStatus("Mostre a mão para a câmera", "ok");
  if (!rafId) loop();
}

export function stop() {
  if (!running) return;
  running = false;
  session++;
  cancelAnimationFrame(rafId);
  rafId = 0;
  stopStream();
  recording = 0; dynamicCapture = null;
  heldLetter = null; locked = false; history = [];
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  showBadge(null); setHold(0); updateProgress();
  $("btnMoveTrain").disabled = false; $("btnMoveStart").disabled = false; $("btnMoveFinish").disabled = true;
  try { speechSynthesis.cancel(); } catch {}
}
