const $ = (id) => document.getElementById(id);

function toast(msg){
  const t = $("toast");
  if(!t) return alert(msg);
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(()=>t.classList.remove("show"), 2200);
}

async function api(url, method="GET", body){
  const opt = { method, headers: { "Content-Type":"application/json" } };
  if(body) opt.body = JSON.stringify(body);
  const r = await fetch(url, opt);
  const data = await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(data.message || "خطأ");
  return data;
}

function showModal(title, html){
  const wrap = $("modalWrap");
  const ttl = $("modalTitle");
  const body = $("modalBody");
  wrap.style.display = "block";
  ttl.textContent = title;
  body.innerHTML = html;
}
function closeModal(){
  const wrap = $("modalWrap");
  wrap.style.display = "none";
}

async function loadMe(){
  const data = await api("/api/me");
  return data;
}
