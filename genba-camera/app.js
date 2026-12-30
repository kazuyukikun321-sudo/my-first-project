"use strict";
const $ = id => document.getElementById(id);
const STAGES = ["調査", "作業前", "作業中", "作業後"];
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const two = n => String(n).padStart(2, "0");
const day = t => { const d = new Date(t); return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`; };
const clock = t => { const d = new Date(t); return `${d.getHours()}:${two(d.getMinutes())}`; };

/* ---- スマホの中の保存場所（ネットには送らない） ----
   photos は一覧用の小さい絵と情報、files は写真の本体 */
const dbReady = new Promise((ok, ng) => {
  const r = indexedDB.open("genba-camera", 1);
  r.onupgradeneeded = () => { for (const s of ["sites", "photos", "files"]) r.result.createObjectStore(s, { keyPath: "id" }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error);
});
async function tx(stores, mode, work) {
  const t = (await dbReady).transaction(stores, mode);
  return new Promise((ok, ng) => { const req = work(t); t.oncomplete = () => ok(req?.result); t.onabort = t.onerror = () => ng(t.error); });
}
const all = store => tx([store], "readonly", t => t.objectStore(store).getAll());
const put = (store, row) => tx([store], "readwrite", t => t.objectStore(store).put(row));
const fileOf = id => tx(["files"], "readonly", t => t.objectStore("files").get(id));

let sites = [], photos = [], cur = null, stage = STAGES[0], open = null, bigUrl = null;
const site = () => sites.find(s => s.id === cur);
const mine = id => photos.filter(p => p.site === id).sort((a, b) => a.at - b.at);
const failText = e => e?.name === "QuotaExceededError" ? "スマホの空きが足りず、保存できませんでした" : "保存できませんでした。もう一度試してください";
function say(id, text) { $(id).textContent = text; $(id).hidden = !text; }
function ask(text, go) { $("askText").textContent = text; $("askYes").onclick = () => { $("ask").close(); go(); }; $("ask").showModal(); }
$("askNo").onclick = () => $("ask").close();

/* ---- 画面 ---- */
function draw() {
  const s = site();
  $("home").hidden = !!s; $("site").hidden = !s; $("back").hidden = !s;
  $("title").textContent = s ? s.name || "名前のない現場" : "現場カメラ";
  s ? drawSite() : drawHome();
}
function drawHome() {
  $("sites").replaceChildren(...[...sites].sort((a, b) => b.createdAt - a.createdAt).map(s => {
    const list = mine(s.id);
    return el("button", { onclick: () => { cur = s.id; stage = list.at(-1)?.stage || STAGES[0]; $("name").value = s.name; say("msg", ""); draw(); scrollTo(0, 0); } },
      list[0] ? el("img", { src: list[0].thumb, alt: "" }) : el("i"),
      el("span", {}, el("b", { textContent: s.name || "名前のない現場" }), el("span", { textContent: `${day(s.createdAt)}　写真${list.length}枚` })));
  }));
}
function drawSite() {
  const list = mine(cur);
  $("stages").replaceChildren(...STAGES.map(t => el("button", { textContent: t, ariaPressed: String(t === stage), onclick: () => { stage = t; drawSite(); } })));
  $("shoot").textContent = `${stage}の写真を撮る`;
  $("openSend").disabled = !list.length;
  $("photos").replaceChildren(...STAGES.flatMap(t => {
    const own = list.filter(p => p.stage === t); if (!own.length) return [];
    return [el("h2", { textContent: `${t}　${own.length}枚` }), el("div", { className: "grid" }, ...own.map(p =>
      el("button", { onclick: () => openPhoto(p) }, el("img", { src: p.thumb, alt: `${t}の写真` }), `${clock(p.at)}${p.memo ? "　メモあり" : ""}`)))];
  }));
}
$("back").onclick = () => { cur = null; draw(); scrollTo(0, 0); };
$("newSite").onclick = async () => {
  const s = { id: uid("g"), name: "", createdAt: Date.now() };
  try { await put("sites", s); } catch (e) { return alert(failText(e)); }
  sites.push(s); cur = s.id; stage = STAGES[0]; $("name").value = ""; say("msg", ""); draw(); $("name").focus();
};
$("name").oninput = () => { const s = site(); s.name = $("name").value; $("title").textContent = s.name || "名前のない現場"; put("sites", s).catch(e => say("msg", failText(e))); };
$("delSite").onclick = () => ask(`「${site().name || "名前のない現場"}」と写真${mine(cur).length}枚を消しますか。元には戻せません。`, async () => {
  const id = cur, ids = mine(id).map(p => p.id);
  try { await tx(["sites", "photos", "files"], "readwrite", t => { t.objectStore("sites").delete(id); for (const p of ids) { t.objectStore("photos").delete(p); t.objectStore("files").delete(p); } }); } catch { return say("msg", "消せませんでした"); }
  sites = sites.filter(s => s.id !== id); photos = photos.filter(p => p.site !== id); cur = null; draw();
});

/* ---- 撮る ---- */
$("shoot").onclick = () => { $("cam").value = ""; $("cam").click(); };
$("choose").onclick = () => { $("lib").value = ""; $("lib").click(); };
$("cam").onchange = () => add([...$("cam").files], false);
$("lib").onchange = () => add([...$("lib").files], true);
function toJpeg(im, max, q) {
  const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = el("canvas", { width: Math.round(im.naturalWidth * k), height: Math.round(im.naturalHeight * k) });
  c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
  return c;
}
async function add(files, picked) {
  const to = cur, st = stage; let n = 0, bad = "";
  for (const f of files) {
    say("msg", `保存しています ${n + 1} / ${files.length}`);
    const url = URL.createObjectURL(f);
    try {
      const im = new Image(); im.src = url;
      await im.decode().catch(() => { throw new Error("open"); });
      const blob = await new Promise(r => toJpeg(im, 2400, .88).toBlob(r, "image/jpeg", .88));
      if (!blob) throw new Error("open");
      const p = { id: uid("p"), site: to, stage: st, at: picked && f.lastModified || Date.now(), memo: "", thumb: toJpeg(im, 320).toDataURL("image/jpeg", .7) };
      const data = await blob.arrayBuffer();
      await tx(["photos", "files"], "readwrite", t => { t.objectStore("photos").put(p); t.objectStore("files").put({ id: p.id, data }); });
      photos.push(p); n++;
    } catch (e) { bad = e.message === "open" ? "この写真は開けませんでした" : failText(e); }
    finally { URL.revokeObjectURL(url); }
  }
  say("msg", bad ? `${bad}（保存できたのは${files.length}枚中${n}枚）` : `${n}枚をスマホに保存しました`);
  draw();
}

/* ---- 1枚を見る ---- */
$("pStage").append(...STAGES.map(t => el("option", { value: t, textContent: t })));
async function openPhoto(p) {
  open = p; $("pStage").value = p.stage; $("pMemo").value = p.memo; $("when").textContent = `${day(p.at)} ${clock(p.at)}`;
  $("big").src = p.thumb; $("photo").showModal();
  const f = await fileOf(p.id).catch(() => null);
  if (f && open === p) { bigUrl = URL.createObjectURL(new Blob([f.data], { type: "image/jpeg" })); $("big").src = bigUrl; }
}
const savePhoto = () => put("photos", open).catch(e => say("msg", failText(e)));
$("pStage").onchange = () => { open.stage = $("pStage").value; savePhoto(); };
$("pMemo").oninput = () => { open.memo = $("pMemo").value; savePhoto(); };
$("pClose").onclick = () => $("photo").close();
$("photo").onclose = () => { open = null; if (bigUrl) URL.revokeObjectURL(bigUrl); bigUrl = null; draw(); };
$("pDel").onclick = () => { const p = open; ask("この写真を消しますか。元には戻せません。", async () => {
  try { await tx(["photos", "files"], "readwrite", t => { t.objectStore("photos").delete(p.id); t.objectStore("files").delete(p.id); }); } catch { return say("msg", "消せませんでした"); }
  photos = photos.filter(x => x !== p); $("photo").close();
}); };

/* ---- 渡す：区分ごとに写真を書き出す ---- */
const SOME = 10; // 一度に多く渡すとスマホが落ちるので小分けにする
$("openSend").onclick = () => {
  const s = site(), rows = []; say("sendMsg", "");
  for (const t of STAGES) {
    const own = mine(cur).filter(p => p.stage === t);
    for (let i = 0; i < own.length; i += SOME) {
      const part = own.slice(i, i + SOME), b = el("button", { className: "main", textContent: `${t}の写真を保存（${own.length > SOME ? `${i + 1}〜${i + part.length}枚目` : `${part.length}枚`}）` });
      b.onclick = () => give(b, s, t, part, i); rows.push(b);
    }
  }
  const memos = mine(cur).filter(p => p.memo);
  if (memos.length) rows.push(el("button", { textContent: "ひとことをまとめてコピー", onclick: async () => {
    try { await navigator.clipboard.writeText(memos.map(p => `${p.stage} ${clock(p.at)} ${p.memo}`).join("\n")); say("sendMsg", "コピーしました"); } catch { say("sendMsg", "コピーできませんでした"); }
  } }));
  $("sendList").replaceChildren(...rows); $("send").showModal(); $("send").scrollTop = 0;
};
$("sClose").onclick = () => $("send").close();
async function give(b, s, t, part, from) {
  b.disabled = true;
  try {
    const base = `${s.name || "現場"}_${t}`.replace(/[\\/:*?"<>|\s]+/g, "_"), files = [];
    for (const [i, p] of part.entries()) { const f = await fileOf(p.id); files.push(new File([f.data], `${base}_${two(from + i + 1)}.jpg`, { type: "image/jpeg", lastModified: p.at })); }
    const iPhone = /iPhone|iPad/.test(navigator.userAgent) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
    if (iPhone && navigator.canShare?.({ files })) {
      await navigator.share({ files }); say("sendMsg", "「画像を保存」を選んだなら、写真アプリに入っています");
    } else {
      for (const f of files) { const url = URL.createObjectURL(f); el("a", { href: url, download: f.name }).click(); setTimeout(() => URL.revokeObjectURL(url), 60000); await new Promise(r => setTimeout(r, 350)); }
      say("sendMsg", `${files.length}枚を「ダウンロード」に書き出しました。スマホに許可を聞かれたら「許可」を押してください`);
    }
  } catch (e) { say("sendMsg", e?.name === "AbortError" ? "保存をやめました" : "渡せませんでした。もう一度押してください"); }
  b.disabled = false;
}

/* ---- 起動 ---- */
(async () => {
  try { [sites, photos] = await Promise.all([all("sites"), all("photos")]); draw(); }
  catch { $("ready").textContent = "この開き方では保存できません。ふつうのブラウザーで開いてください"; $("newSite").disabled = true; return; }
  navigator.storage?.persist?.().catch(() => {});
  try {
    await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready;
    $("ready").textContent = "準備OK。電波がなくても使えます";
  } catch { $("ready").textContent = navigator.serviceWorker?.controller ? "準備OK。電波がなくても使えます" : "まだ電波なしでは使えません。ネットにつないで開き直してください"; }
})();
