const express = require("express");
const path = require("path");
const session = require("express-session");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;

// ====== CONFIG ======
const MANAGER_CONTACT = { telegram: "@MRP_Manager", whatsapp: "+212600000000" };
const USD_TO_POINTS = 10;
const TASKS_TOTAL = 10;
const TASK_WAIT_SECONDS = 10;
const TASK_REWARD_POINTS = 15;

// ====== JSON "DB" ======
const DB_FILE = path.join(__dirname, "db.json");

function readDb() {
  if (!fs.existsSync(DB_FILE)) {
    const init = {
      users: [],
      wallet_transactions: [],
      tasks: [],
      user_tasks: [],
      task_runs: []
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(init, null, 2), "utf8");
  }
  return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
}
function writeDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}
function nowISO() { return new Date().toISOString(); }
function parseUsd(v){ const x = Number(String(v).replace(",", ".").trim()); return (isFinite(x) && x > 0) ? x : 0; }
function usdToPoints(usd){ return Math.floor(usd * USD_TO_POINTS); }
function randToken(){ return Math.random().toString(36).slice(2) + Date.now().toString(36); }
function nextId(arr){ return (arr.length ? Math.max(...arr.map(x=>x.id)) : 0) + 1; }

function seedTasks(db){
  if (db.tasks.length === TASKS_TOTAL) return;
  db.tasks = [];
  const titles = [
    "تأكيد طلب شراء #A102","مراجعة فاتورة شحن #B210","تتبع توصيل طرد #C077","تحديث حالة المخزون #D455",
    "مراجعة طلب عميل #E019","التأكد من عنوان التسليم #F330","تسجيل منتج جديد #G901","تحقق من الدفع #H620",
    "مطابقة المنتج مع الطلب #J118","إغلاق تقرير اليوم #K500"
  ];
  for(let i=1;i<=TASKS_TOTAL;i++){
    db.tasks.push({
      id: i,
      title: titles[i-1],
      order_index: i,
      reward_points: TASK_REWARD_POINTS,
      wait_seconds: TASK_WAIT_SECONDS,
      is_active: true
    });
  }
}

function ensureAdmin(db){
  const admin = db.users.find(u => u.is_admin);
  if (admin) return;
  const id = nextId(db.users);
  db.users.push({
    id,
    full_name: "Admin",
    email: "admin@mrp.local",
    phone: null,
    password_hash: bcrypt.hashSync("admin12345", 10),
    points_balance: 0,
    is_admin: true,
    status: "active",
    created_at: nowISO(),
    last_login_at: null
  });
}

function ensureUserTasks(db, userId){
  // create missing user_tasks rows if needed
  const activeTasks = db.tasks.filter(t=>t.is_active).sort((a,b)=>a.order_index-b.order_index);
  for(const t of activeTasks){
    const exists = db.user_tasks.find(x=>x.user_id===userId && x.task_id===t.id);
    if(!exists){
      db.user_tasks.push({
        id: nextId(db.user_tasks),
        user_id: userId,
        task_id: t.id,
        status: t.order_index===1 ? "available" : "locked",
        started_at: null,
        completed_at: null,
        earned_points: 0
      });
    }
  }
}

(function init(){
  const db = readDb();
  seedTasks(db);
  ensureAdmin(db);
  // ensure tasks for all users
  for(const u of db.users){
    if(!u.is_admin) ensureUserTasks(db, u.id);
  }
  writeDb(db);
  console.log("✅ JSON DB ready (db.json). Admin: admin@mrp.local / admin12345");
})();

// ====== Middleware ======
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(session({
  secret: process.env.SESSION_SECRET || "mrp_logistic_secret_change_me",
  resave: false,
  saveUninitialized: false
}));
app.use("/public", express.static(path.join(__dirname, "public")));

// ====== Auth helpers ======
function getUser(db, id){ return db.users.find(u => u.id === id); }

function requireAuth(req, res, next){
  const db = readDb();
  const u = getUser(db, req.session.userId);
  if(!u || u.status !== "active") return res.redirect("/login");
  req.user = u;
  req._db = db;
  next();
}
function requireAdmin(req, res, next){
  if(!req.user?.is_admin) return res.status(403).send("Forbidden");
  next();
}

// ====== Views ======
app.get("/", (req,res)=>res.redirect("/home"));
app.get("/login", (req,res)=>res.sendFile(path.join(__dirname,"views/login.html")));
app.get("/register", (req,res)=>res.sendFile(path.join(__dirname,"views/register.html")));
app.get("/home", requireAuth, (req,res)=>res.sendFile(path.join(__dirname,"views/home.html")));
app.get("/tasks", requireAuth, (req,res)=>res.sendFile(path.join(__dirname,"views/tasks.html")));
app.get("/admin", requireAuth, requireAdmin, (req,res)=>res.sendFile(path.join(__dirname,"views/admin.html")));

app.post("/logout", (req,res)=>req.session.destroy(()=>res.redirect("/login")));

// ====== AUTH APIs ======
app.post("/api/register", (req,res)=>{
  const db = readDb();
  const { full_name, email, phone, password } = req.body;
  const pw = (password || "").trim();
  if(pw.length < 6) return res.status(400).json({ ok:false, message:"كلمة المرور قصيرة." });
  if(!email && !phone) return res.status(400).json({ ok:false, message:"أدخل الإيميل أو الهاتف." });

  const exists = db.users.find(u => (email && u.email===email) || (phone && u.phone===phone));
  if(exists) return res.status(400).json({ ok:false, message:"الإيميل/الهاتف موجود مسبقاً." });

  const id = nextId(db.users);
  db.users.push({
    id,
    full_name: full_name || null,
    email: email || null,
    phone: phone || null,
    password_hash: bcrypt.hashSync(pw, 10),
    points_balance: 0,
    is_admin: false,
    status: "active",
    created_at: nowISO(),
    last_login_at: null
  });

  // init tasks
  ensureUserTasks(db, id);
  // force reset ordering: task1 available, rest locked
  resetUserTasksProgress(db, id, 1);

  writeDb(db);
  res.json({ ok:true });
});

app.post("/api/login", (req,res)=>{
  const db = readDb();
  const { emailOrPhone, password } = req.body;
  const v = (emailOrPhone || "").trim();
  const u = db.users.find(x => (x.email===v) || (x.phone===v));
  if(!u) return res.status(400).json({ ok:false, message:"بيانات غير صحيحة." });
  if(!bcrypt.compareSync((password||""), u.password_hash)) return res.status(400).json({ ok:false, message:"بيانات غير صحيحة." });
  if(u.status !== "active") return res.status(403).json({ ok:false, message:"الحساب غير نشط." });

  u.last_login_at = nowISO();
  writeDb(db);

  req.session.userId = u.id;
  res.json({ ok:true, is_admin: !!u.is_admin });
});

// ====== ME ======
app.get("/api/me", requireAuth, (req,res)=>{
  const db = req._db;
  if(!req.user.is_admin){
    ensureUserTasks(db, req.user.id);
    writeDb(db);
  }
  const done = db.user_tasks.filter(x=>x.user_id===req.user.id && x.status==="completed").length;

  res.json({
    ok:true,
    user: { id:req.user.id, full_name:req.user.full_name, points_balance:req.user.points_balance, is_admin: !!req.user.is_admin },
    config: {
      usd_to_points: USD_TO_POINTS,
      manager_contact: MANAGER_CONTACT,
      tasks_total: TASKS_TOTAL,
      task_wait_seconds: TASK_WAIT_SECONDS,
      task_reward_points: TASK_REWARD_POINTS
    },
    tasksDone: done
  });
});

// ====== Wallet ======
app.post("/api/wallet/request", requireAuth, (req,res)=>{
  const db = req._db;
  const { type, amount_usd } = req.body;
  if(!["deposit","withdraw"].includes(type)) return res.status(400).json({ ok:false, message:"نوع غير صحيح." });

  const usd = parseUsd(amount_usd);
  if(!usd) return res.status(400).json({ ok:false, message:"أدخل مبلغ صحيح بالدولار." });

  const points = usdToPoints(usd);
  if(type==="withdraw" && req.user.points_balance < points){
    return res.status(400).json({ ok:false, message:"رصيد النقاط غير كافٍ." });
  }

  const id = nextId(db.wallet_transactions);
  db.wallet_transactions.push({
    id,
    user_id: req.user.id,
    type,
    amount_usd: usd,
    rate_usd_to_points: USD_TO_POINTS,
    points_delta: type==="deposit" ? points : -points,
    status: "pending",
    created_at: nowISO(),
    processed_at: null
  });

  writeDb(db);
  res.json({ ok:true, message:"تم إنشاء الطلب. تواصل مع المدير لإتمام العملية.", manager: MANAGER_CONTACT });
});

app.get("/api/wallet/my", requireAuth, (req,res)=>{
  const db = req._db;
  const rows = db.wallet_transactions
    .filter(x=>x.user_id===req.user.id)
    .sort((a,b)=>b.id-a.id)
    .slice(0,20);
  res.json({ ok:true, rows });
});

// ====== Tasks (User) ======
app.get("/api/tasks", requireAuth, (req,res)=>{
  const db = req._db;
  ensureUserTasks(db, req.user.id);

  const rows = db.tasks
    .filter(t=>t.is_active)
    .sort((a,b)=>a.order_index-b.order_index)
    .map(t=>{
      const ut = db.user_tasks.find(x=>x.user_id===req.user.id && x.task_id===t.id);
      return { id:t.id, title:t.title, order_index:t.order_index, reward_points:t.reward_points, wait_seconds:t.wait_seconds, status: ut?.status || "locked" };
    });

  writeDb(db);
  res.json({ ok:true, rows });
});

app.post("/api/tasks/start", requireAuth, (req,res)=>{
  const db = req._db;
  ensureUserTasks(db, req.user.id);

  const candidates = db.user_tasks
    .filter(x=>x.user_id===req.user.id && x.status==="available")
    .map(x=>({ ut:x, t: db.tasks.find(t=>t.id===x.task_id) }))
    .filter(x=>x.t && x.t.is_active)
    .sort((a,b)=>a.t.order_index-b.t.order_index);

  const pick = candidates[0];
  if(!pick) return res.status(400).json({ ok:false, message:"لا توجد مهمة جاهزة." });

  const token = randToken();
  const start = Date.now();
  const expected = start + (pick.t.wait_seconds * 1000);

  db.task_runs.push({
    id: nextId(db.task_runs),
    user_id: req.user.id,
    task_id: pick.t.id,
    run_token: token,
    started_at: nowISO(),
    expected_finish_ms: expected,
    finished_at: null,
    status: "running"
  });

  writeDb(db);
  res.json({ ok:true, run_token: token, wait_seconds: pick.t.wait_seconds });
});

app.post("/api/tasks/finish", requireAuth, (req,res)=>{
  const db = req._db;
  ensureUserTasks(db, req.user.id);

  const { run_token } = req.body;
  const run = db.task_runs.find(r => r.run_token===run_token && r.user_id===req.user.id && r.status==="running");
  if(!run) return res.status(400).json({ ok:false, message:"جلسة غير صالحة." });

  if(Date.now() < run.expected_finish_ms){
    return res.status(400).json({ ok:false, message:"يجب انتظار 10 ثواني لإكمال المهمة." });
  }

  const task = db.tasks.find(t=>t.id===run.task_id);
  const ut = db.user_tasks.find(x=>x.user_id===req.user.id && x.task_id===task.id);
  if(!ut || ut.status!=="available") return res.status(400).json({ ok:false, message:"المهمة غير جاهزة." });

  ut.status = "completed";
  ut.completed_at = nowISO();
  ut.earned_points = task.reward_points;

  // open next in order
  const nextTask = db.tasks.find(t=>t.order_index === task.order_index+1 && t.is_active);
  if(nextTask){
    const nextUT = db.user_tasks.find(x=>x.user_id===req.user.id && x.task_id===nextTask.id);
    if(nextUT && nextUT.status==="locked") nextUT.status = "available";
  }

  req.user.points_balance += task.reward_points;

  run.status = "completed";
  run.finished_at = nowISO();

  writeDb(db);
  res.json({ ok:true, message:"لقد اكتملت المهمة ✅ وتمت إضافة المكافأة." });
});

// ====== ADMIN (Wallet + Users + Tasks Control) ======
app.get("/api/admin/requests", requireAuth, requireAdmin, (req,res)=>{
  const db = req._db;
  const rows = db.wallet_transactions
    .filter(x=>x.status==="pending")
    .sort((a,b)=>b.id-a.id)
    .slice(0,100)
    .map(x=>{
      const u = db.users.find(uu=>uu.id===x.user_id);
      return { ...x, full_name: u?.full_name, email:u?.email, phone:u?.phone };
    });
  res.json({ ok:true, rows });
});

app.post("/api/admin/requests/:id/approve", requireAuth, requireAdmin, (req,res)=>{
  const db = req._db;
  const id = Number(req.params.id);
  const row = db.wallet_transactions.find(x=>x.id===id);
  if(!row || row.status!=="pending") return res.status(400).json({ ok:false, message:"طلب غير صالح." });

  const u = db.users.find(uu=>uu.id===row.user_id);
  if(!u) return res.status(400).json({ ok:false, message:"مستخدم غير موجود." });

  u.points_balance += row.points_delta;
  row.status = "approved";
  row.processed_at = nowISO();

  writeDb(db);
  res.json({ ok:true });
});

app.post("/api/admin/requests/:id/reject", requireAuth, requireAdmin, (req,res)=>{
  const db = req._db;
  const id = Number(req.params.id);
  const row = db.wallet_transactions.find(x=>x.id===id);
  if(!row || row.status!=="pending") return res.status(400).json({ ok:false, message:"طلب غير صالح." });

  row.status = "rejected";
  row.processed_at = nowISO();

  writeDb(db);
  res.json({ ok:true });
});

app.get("/api/admin/users", requireAuth, requireAdmin, (req,res)=>{
  const db = req._db;
  const rows = db.users.filter(u=>!u.is_admin).sort((a,b)=>b.id-a.id).slice(0,200);
  res.json({ ok:true, rows });
});

app.post("/api/admin/users/:id/points", requireAuth, requireAdmin, (req,res)=>{
  const db = req._db;
  const id = Number(req.params.id);
  const points = Number(req.body.points);
  if(!isFinite(points) || points < 0) return res.status(400).json({ ok:false, message:"نقاط غير صالحة." });

  const u = db.users.find(uu=>uu.id===id && !uu.is_admin);
  if(!u) return res.status(400).json({ ok:false, message:"مستخدم غير موجود." });

  u.points_balance = Math.floor(points);
  writeDb(db);
  res.json({ ok:true });
});

// ---------- Admin Tasks Control ----------
function resetUserTasksProgress(db, userId, nextAvailableOrderIndex){
  // nextAvailableOrderIndex = 1..TASKS_TOTAL+1 (if TASKS_TOTAL+1 => all completed)
  ensureUserTasks(db, userId);

  const activeTasks = db.tasks.filter(t=>t.is_active).sort((a,b)=>a.order_index-b.order_index);

  for(const t of activeTasks){
    const ut = db.user_tasks.find(x=>x.user_id===userId && x.task_id===t.id);
    if(!ut) continue;

    if(nextAvailableOrderIndex <= 1){
      // reset all
      ut.status = (t.order_index === 1) ? "available" : "locked";
      ut.started_at = null;
      ut.completed_at = null;
      ut.earned_points = (ut.status === "completed") ? t.reward_points : 0;
      continue;
    }

    if(nextAvailableOrderIndex === TASKS_TOTAL + 1){
      // mark all completed
      ut.status = "completed";
      ut.completed_at = ut.completed_at || nowISO();
      ut.earned_points = t.reward_points;
      continue;
    }

    // general: tasks < nextAvailable => completed, task == nextAvailable => available, > => locked
    if(t.order_index < nextAvailableOrderIndex){
      ut.status = "completed";
      ut.completed_at = ut.completed_at || nowISO();
      ut.earned_points = t.reward_points;
    } else if(t.order_index === nextAvailableOrderIndex){
      ut.status = "available";
      ut.completed_at = null;
      ut.earned_points = 0;
    } else {
      ut.status = "locked";
      ut.completed_at = null;
      ut.earned_points = 0;
    }
  }

  // expire running task runs for that user
  for(const r of db.task_runs){
    if(r.user_id === userId && r.status === "running"){
      r.status = "expired";
      r.finished_at = nowISO();
    }
  }
}

app.get("/api/admin/users/:id/tasks", requireAuth, requireAdmin, (req,res)=>{
  const db = req._db;
  const userId = Number(req.params.id);
  const u = db.users.find(x=>x.id===userId && !x.is_admin);
  if(!u) return res.status(400).json({ ok:false, message:"مستخدم غير موجود." });

  ensureUserTasks(db, userId);

  const rows = db.tasks
    .filter(t=>t.is_active)
    .sort((a,b)=>a.order_index-b.order_index)
    .map(t=>{
      const ut = db.user_tasks.find(x=>x.user_id===userId && x.task_id===t.id);
      return {
        task_id: t.id,
        order_index: t.order_index,
        title: t.title,
        reward_points: t.reward_points,
        wait_seconds: t.wait_seconds,
        status: ut?.status || "locked"
      };
    });

  writeDb(db);
  res.json({ ok:true, user: { id:u.id, full_name:u.full_name, email:u.email, phone:u.phone }, rows });
});

// set one task status
app.post("/api/admin/users/:id/tasks/set", requireAuth, requireAdmin, (req,res)=>{
  const db = req._db;
  const userId = Number(req.params.id);
  const { task_id, status } = req.body;

  if(!["locked","available","completed"].includes(status)) {
    return res.status(400).json({ ok:false, message:"حالة غير صحيحة." });
  }

  const u = db.users.find(x=>x.id===userId && !x.is_admin);
  if(!u) return res.status(400).json({ ok:false, message:"مستخدم غير موجود." });

  ensureUserTasks(db, userId);
  const t = db.tasks.find(tt=>tt.id===Number(task_id));
  if(!t) return res.status(400).json({ ok:false, message:"مهمة غير موجودة." });

  const ut = db.user_tasks.find(x=>x.user_id===userId && x.task_id===t.id);
  if(!ut) return res.status(400).json({ ok:false, message:"user_tasks غير موجودة." });

  ut.status = status;
  if(status === "completed"){
    ut.completed_at = nowISO();
    ut.earned_points = t.reward_points;
  } else {
    ut.completed_at = null;
    ut.earned_points = 0;
  }

  // expire running runs
  for(const r of db.task_runs){
    if(r.user_id === userId && r.task_id === t.id && r.status === "running"){
      r.status = "expired";
      r.finished_at = nowISO();
    }
  }

  writeDb(db);
  res.json({ ok:true });
});

// reset tasks to default (task1 available)
app.post("/api/admin/users/:id/tasks/reset", requireAuth, requireAdmin, (req,res)=>{
  const db = req._db;
  const userId = Number(req.params.id);
  const u = db.users.find(x=>x.id===userId && !x.is_admin);
  if(!u) return res.status(400).json({ ok:false, message:"مستخدم غير موجود." });

  resetUserTasksProgress(db, userId, 1);
  writeDb(db);
  res.json({ ok:true });
});

// set progress by choosing next available task order_index
app.post("/api/admin/users/:id/tasks/set-progress", requireAuth, requireAdmin, (req,res)=>{
  const db = req._db;
  const userId = Number(req.params.id);
  const next_task_order = Number(req.body.next_task_order);

  const u = db.users.find(x=>x.id===userId && !x.is_admin);
  if(!u) return res.status(400).json({ ok:false, message:"مستخدم غير موجود." });

  if(!Number.isFinite(next_task_order) || next_task_order < 1 || next_task_order > (TASKS_TOTAL + 1)){
    return res.status(400).json({ ok:false, message:`قيمة progress غير صحيحة. استعمل 1..${TASKS_TOTAL+1}` });
  }

  resetUserTasksProgress(db, userId, next_task_order);
  writeDb(db);
  res.json({ ok:true });
});

app.listen(PORT, ()=>console.log(`✅ MRP Logistic running: http://localhost:${PORT}`));
