/* ===== Stage 3: Rodin Texture Generation (minimal UI) ===== */

/* ---------- constants ---------- */
const RODIN_BASE     = "https://api.hyper3d.com/api/v2";
const RODIN_TEXTURE  = `${RODIN_BASE}/rodin_texture_only`;
const RODIN_STATUS   = `${RODIN_BASE}/status`;
const RODIN_DOWNLOAD = `${RODIN_BASE}/download`;

/* ---------- tiny helpers ---------- */
function setBadge(el, type, text){
  el.classList.remove("ok","err");
  if (type==="ok")  el.classList.add("ok");
  if (type==="err") el.classList.add("err");
  el.textContent = text;
}
function escapeHtml(s){
  return String(s||"").replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

/* Make init visible to app.js */
window.initStage3 = function initStage3(appState){
  const s3Status   = document.getElementById("s3Status");
  const startBtn   = document.getElementById("startRodinBtn");
  const jobsGrid   = document.getElementById("jobsGrid");

  const glbInput        = document.getElementById("glbInput");
  const rodinMaterial   = document.getElementById("rodinMaterial");
  const rodinResolution = document.getElementById("rodinResolution");
  const rodinGeomFmt    = document.getElementById("rodinGeomFmt");
  const rodinRefScale   = document.getElementById("rodinRefScale");
  const rodinSeed       = document.getElementById("rodinSeed");

  // Reference images UI
  const addRefsBtn     = document.getElementById("addRefsBtn");
  const importBtn      = document.getElementById("importFromStage2Btn");
  const refFilePicker  = document.getElementById("refFilePicker");
  const refGrid        = document.getElementById("refGrid");
  const refStatus      = document.getElementById("refStatus");

  // local state
  let glbFile = null;
  let refImages = []; // [{ name, blob, dataUrl }]

  // Auto-populate from Stage 2 if available
  if (appState && Array.isArray(appState.generatedImages) && appState.generatedImages.length){
    importBtn.style.display = "inline-block";
    // import immediately for convenience
    const items = appState.generatedImages.map(g => ({ name: `${g.color}.png`, blob: g.blob }));
    addFilesToRefs(items, true);
  }

  /* ---------- ref images UI ---------- */
  addRefsBtn.addEventListener("click", ()=> refFilePicker.click());
  refFilePicker.addEventListener("change", async (e)=>{
    await addFilesToRefs(Array.from(e.target.files || []));
    refFilePicker.value = "";
  });
  importBtn.addEventListener("click", async ()=>{
    const items = (appState.generatedImages || []).map(g => ({ name: `${g.color}.png`, blob: g.blob }));
    await addFilesToRefs(items, true);
  });

  async function addFilesToRefs(filesOrItems, isFromStage2=false){
    let added = 0;
    for (const item of filesOrItems){
      const name = item instanceof File ? item.name : (item.name || "image.png");
      const blob = item instanceof File ? item : item.blob;
      if (!blob) continue;
      const dataUrl = await fileToDataURL(blob);
      refImages.push({ name, blob, dataUrl });
      added++;
    }
    renderRefGrid();
    refStatus.textContent = added
      ? `${isFromStage2 ? "Imported" : "Added"} ${added} image${added>1?"s":""}.`
      : "No images added.";
  }

  function renderRefGrid(){
    refGrid.innerHTML = "";
    if (!refImages.length){
      refGrid.innerHTML = `<div class="hint">No reference images yet. Click “Add images” or “Import from Stage 2”.</div>`;
      return;
    }
    refImages.forEach((it, i)=>{
      const card = document.createElement("div");
      card.className = "ref-card";
      card.innerHTML = `
        <img src="${it.dataUrl}" alt="reference ${escapeHtml(it.name)}" />
        <div class="ref-row">
          <span class="small">${escapeHtml(it.name)}</span>
          <button class="icon-btn" title="Remove" aria-label="Remove">
            <svg class="icon" viewBox="0 0 24 24">
              <path d="M16 9v10H8V9h8m-1.5-6h-5l-1 1H5v2h14V4h-3.5l-1-1z"/>
            </svg>
          </button>
        </div>
      `;
      card.querySelector(".icon-btn").addEventListener("click", ()=>{
        refImages.splice(i,1);
        renderRefGrid();
      });
      refGrid.appendChild(card);
    });
  }

  function fileToDataURL(file){
    return new Promise((resolve, reject)=>{
      const r = new FileReader();
      r.onload = ()=> resolve(r.result);
      r.onerror = ()=> reject(r.error);
      r.readAsDataURL(file);
    });
  }

  /* ---------- inputs ---------- */
  glbInput.addEventListener("change", (e)=> glbFile = e.target.files?.[0] || null);

  /* ---------- run pipeline ---------- */
  startBtn.addEventListener("click", async ()=>{
    if (!appState?.rodinKey)          { s3Status.textContent = "Enter your Rodin API key (header)."; return; }
    if (!glbFile)                      { s3Status.textContent = "Choose a GLB model."; return; }
    if (!refImages.length)             { s3Status.textContent = "Add at least one reference image."; return; }
    if (glbFile.size > 10*1024*1024)   { s3Status.textContent = "GLB exceeds 10 MB limit."; return; }

    s3Status.textContent = "Submitting texture jobs…";
    startBtn.disabled = true;
    jobsGrid.innerHTML = "";

    // Create minimal job cards
    const jobs = refImages.map((ri, idx)=> createJob(ri, idx));
    jobs.forEach(j => jobsGrid.appendChild(j.card));

    for (const job of jobs){
      try {
        // 1) SUBMIT
        await submitRodinTextureJob({
          apiKey: appState.rodinKey,
          imageBlob: job.ref.blob,
          imageName: job.ref.name || `ref_${Date.now()}.png`,
          modelFile: glbFile,
          modelName: glbFile.name,
          material: rodinMaterial.value,
          resolution: rodinResolution.value,
          geomFmt: rodinGeomFmt.value,
          refScale: rodinRefScale.value,
          seed: rodinSeed.value,
        }, job);

        // 2) STATUS POLL
        await pollRodinStatus({
          apiKey: appState.rodinKey,
          subscriptionKey: job.subscription_key
        }, job);

        // 3) DOWNLOAD (task uuid from SUBMIT)
        const files = await fetchRodinDownloads({
          apiKey: appState.rodinKey,
          taskUuid: job.download_uuid
        });

        if (Array.isArray(files) && files.length){
          // Show simple links; no viewer
          job.linksEl.innerHTML = files.map(item => {
            const name = escapeHtml(item.name || item.filename || "file");
            const url  = item.url || item.href;
            return `<a class="linkish" href="${url}" target="_blank" rel="noopener" download>${name}</a>`;
          }).join("<br/>");
          setBadge(job.badgeEl, "ok", "done");
        } else {
          job.linksEl.innerHTML = `<span class="small">No files returned.</span>`;
          setBadge(job.badgeEl, "err", "no-file");
        }
      } catch (e){
        setBadge(job.badgeEl, "err", "failed");
        job.errEl.textContent = String(e?.message || e || "Unknown error");
      }
    }

    s3Status.textContent = "All jobs finished.";
    startBtn.disabled = false;
  });

  function createJob(refImage, idx){
    const card = document.createElement("div");
    card.className = "job-card";
    card.innerHTML = `
      <div class="job-head">
        <div class="small">Ref ${idx+1}</div>
        <span class="badge">queued</span>
      </div>
      <div class="job-body">
        <div class="mini">task: <span class="mini tk">-</span></div>
        <div class="mini">subkey: <span class="mini sk">-</span></div>
        <div class="file-links small" style="margin-top:8px;"></div>
        <div class="small err" style="margin-top:6px;color:#dc2626;"></div>
      </div>
    `;
    return {
      ref: refImage,
      card,
      badgeEl:  card.querySelector(".badge"),
      taskEl:   card.querySelector(".tk"),
      skEl:     card.querySelector(".sk"),
      linksEl:  card.querySelector(".file-links"),
      errEl:    card.querySelector(".err"),
      // dynamic
      subscription_key: null,
      submit_uuid: null,
      download_uuid: null
    };
  }
};

/* ---------- Rodin API calls (minimal) ---------- */
async function submitRodinTextureJob(params, job){
  const {
    apiKey, imageBlob, imageName, modelFile, modelName,
    material, resolution, geomFmt, refScale, seed
  } = params;

  const fd = new FormData();
  fd.append("image", imageBlob, imageName);
  fd.append("model", modelFile, modelName);
  if (material)    fd.append("material", material);
  if (resolution)  fd.append("resolution", resolution);
  if (geomFmt)     fd.append("geometry_file_format", geomFmt);
  if (refScale)    fd.append("reference_scale", refScale);
  if (seed)        fd.append("seed", seed);

  const res = await fetch(RODIN_TEXTURE, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: fd
  });

  const text = await res.text().catch(()=> "");
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch {}

  if (!res.ok){
    const msg = (data && (data.error || data.message)) || text || res.statusText || "Unknown error";
    throw new Error(`Submit ${res.status}: ${msg}`);
  }

  job.submit_uuid      = data.uuid || data.task_uuid || data.id || null;  // task uuid for /download
  job.subscription_key = data.jobs?.subscription_key || data.subscription_key || null;
  job.download_uuid    = job.submit_uuid;

  if (!job.subscription_key) throw new Error("No subscription_key in submit response");

  job.taskEl.textContent = job.submit_uuid || "-";
  job.skEl.textContent   = job.subscription_key || "-";
  setBadge(job.badgeEl, "", "submitted");
}

async function pollRodinStatus({ apiKey, subscriptionKey }, job){
  let delay = 1500, max = 8000;
  for(;;){
    const r = await fetch(RODIN_STATUS, {
      method: "POST",
      headers: { Authorization:`Bearer ${apiKey}`, "Content-Type":"application/json" },
      body: JSON.stringify({ subscription_key: subscriptionKey })
    });

    const text = await r.text().catch(()=> "");
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch {}

    if (!r.ok){
      const msg = (data && (data.error || data.message)) || text || r.statusText || "Unknown error";
      throw new Error(`Status ${r.status}: ${msg}`);
    }

    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
    const statuses = jobs.map(j => (j.status || "").toLowerCase());

    if (jobs.some(j => /^(failed|error)$/i.test(j.status || ""))){
      // Prefer per-job error messages if present
      const firstErr = jobs.find(j => j.error || j.error_message);
      const detail = firstErr ? (firstErr.error || firstErr.error_message) : "One or more jobs failed";
      throw new Error(detail);
    }

    if (jobs.length && jobs.every(j => /^(done|succeeded|completed|complete)$/i.test(j.status || ""))){
      setBadge(job.badgeEl, "ok", "done");
      return;
    }

    setBadge(job.badgeEl, "", statuses.includes("generating") ? "generating" : "processing");

    await new Promise(res => setTimeout(res, delay));
    delay = Math.min(max, Math.round(delay * 1.4));
  }
}

async function fetchRodinDownloads({ apiKey, taskUuid }){
  const maxAttempts = 5;
  for (let attempt=0; attempt<maxAttempts; attempt++){
    const r = await fetch(RODIN_DOWNLOAD, {
      method:"POST",
      headers:{ Authorization:`Bearer ${apiKey}`, "Content-Type":"application/json" },
      body: JSON.stringify({ task_uuid: taskUuid })
    });

    const text = await r.text().catch(()=> "");
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch {}

    if (!r.ok){
      const msg = (data && (data.error || data.message)) || text || r.statusText || "Unknown error";
      throw new Error(`Download ${r.status}: ${msg}`);
    }

    const list = data.list || data.files || data.assets || [];
    if (Array.isArray(list) && list.length > 0) return list;

    await new Promise(res => setTimeout(res, 1200*(attempt+1)));
  }
  return [];
}

