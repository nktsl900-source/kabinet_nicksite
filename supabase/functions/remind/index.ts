// Кабинет: рассылка напоминаний. Запускается раз в минуту (pg_cron → pg_net).
import webpush from "npm:web-push@3.6.7";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (s: string, n: number) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const dow = (s: string) => new Date(s + "T12:00:00Z").getUTCDay();
const hmMinus = (tm: string, m: number) => { const [a, b] = tm.split(":").map(Number); let x = a * 60 + b - m, day = 0; while (x < 0) { x += 1440; day--; } return { tm: `${pad(Math.floor(x / 60))}:${pad(x % 60)}`, day }; };

// deno-lint-ignore no-explicit-any
function remindersFor(S: any, d: string) {
  const N = Object.assign({ tasks: true, atStart: true, lead: 0, morning: { on: true, tm: "10:00" }, evening: { on: true, tm: "22:00" }, habits: { on: false, tm: "21:00" }, warm: { on: false, tm: "19:00" }, doctor: { on: true, tm: "19:00" }, water: { on: true, from: "10:00", to: "22:00", every: 120 }, visit: { on: true, tm: "15:00" } }, S.notif || {});
  // deno-lint-ignore no-explicit-any
  const out: any[] = [], tom = addDays(d, 1), tasks = S.tasks || [], habits = S.habits || [], hlog = S.hlog || {};
  // deno-lint-ignore no-explicit-any
  const habOn = (h: any, s: string) => !h.days || !h.days.length || h.days.indexOf(dow(s)) >= 0;
  if (N.tasks) for (const t of tasks) {
    if (t.done || !t.tm) continue;
    const lead = (t.rem === undefined || t.rem === null || t.rem === "") ? +N.lead : +t.rem;
    if (lead < 0) continue;
    if (lead > 0) { const e = hmMinus(t.tm, lead); if (addDays(t.date, e.day) === d) out.push({ id: `t|${t.id}|${lead}`, at: e.tm, title: (lead >= 60 ? "Через " + (lead === 1440 ? "день" : lead / 60 + " ч") : "Через " + lead + " мин") + ": " + t.t, body: (t.date === d ? "Сегодня" : "Завтра") + " в " + t.tm }); }
    if (t.date === d && (lead === 0 || N.atStart)) out.push({ id: `t|${t.id}|0`, at: t.tm, title: t.t, body: "Пора: " + t.tm + (t.end ? "–" + t.end : "") });
  }
  // deno-lint-ignore no-explicit-any
  const td = tasks.filter((t: any) => t.date === d && !t.done);
  // deno-lint-ignore no-explicit-any
  if (N.morning.on) out.push({ id: "m", at: N.morning.tm, title: "План на сегодня", body: td.length ? "Дел: " + td.length + ". " + td.slice(0, 3).map((t: any) => (t.tm ? t.tm + " " : "") + t.t).join(", ") : "Дел пока нет. Загляни и запланируй день." });
  // deno-lint-ignore no-explicit-any
  if (N.evening.on) { const tn = tasks.filter((t: any) => t.date === tom).length; out.push({ id: "e", at: N.evening.tm, title: "Заполни план на завтра", body: tn ? "На завтра уже " + tn + " дел. Проверь и добавь главное." : "На завтра пока ничего нет." }); }
  // deno-lint-ignore no-explicit-any
  if (N.habits.on) { const hs = habits.filter((h: any) => habOn(h, d) && !hlog[h.id + "|" + d]); if (hs.length) out.push({ id: "h", at: N.habits.tm, title: "Привычки на сегодня", body: "Не отмечено: " + hs.map((h: any) => h.t).join(", ") }); }
  if (N.warm.on && !(S.warm && S.warm[d])) out.push({ id: "w", at: N.warm.tm, title: "Разминка английского", body: "10 минут: карточки, фраза и аудирование" });
  if (N.water.on) { const wn = (S.health && S.health.water && S.health.water.d === d) ? S.health.water.n : 0; if (wn < 8) { const m = (x: string) => { const [a, b] = x.split(":").map(Number); return a * 60 + b; }; const ev = Math.max(30, +N.water.every || 120); for (let x = m(N.water.from); x <= m(N.water.to); x += ev) { const at = `${pad(Math.floor(x / 60))}:${pad(x % 60)}`; out.push({ id: "v|" + at, at, title: "Выпей стакан воды", body: `Сегодня: ${wn} из 8 стаканов` }); } } }
  if (N.visit.on && S.lastSeen !== d) out.push({ id: "s", at: N.visit.tm, title: "Ты сегодня ещё не заходил", body: "Загляни в кабинет: отметь дела и привычки." });
  // deno-lint-ignore no-explicit-any
  if (N.doctor.on) ((S.health && S.health.doctors) || []).forEach((x: any, i: number) => { if (x.d === tom) out.push({ id: `d|${i}|${x.d}`, at: N.doctor.tm, title: "Завтра к врачу", body: x.t + (x.tm ? " в " + x.tm : "") }); });
  return out;
}

async function kv(user: string, key: string) {
  const r = await fetch(`${URL_}/rest/v1/kv?user_id=eq.${user}&key=eq.${encodeURIComponent(key)}&select=data`, { headers: H });
  const j = await r.json(); return j[0]?.data ?? null;
}
// deno-lint-ignore no-explicit-any
async function put(user: string, key: string, data: any) {
  await fetch(`${URL_}/rest/v1/kv?on_conflict=user_id,key`, { method: "POST", headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ user_id: user, key, data, updated_at: new Date().toISOString() }) });
}

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== Deno.env.get("CRON_SECRET")) return new Response("forbidden", { status: 403 });
  const test = new URL(req.url).searchParams.get("test");
  const r = await fetch(`${URL_}/rest/v1/kv?key=eq.push&select=user_id,data`, { headers: H });
  const rows = await r.json();
  const report: unknown[] = [];
  for (const row of rows) {
    const user = row.user_id, push = row.data || {};
    if (!push.subs || !push.subs.length) continue;
    const vap = await kv(user, "vapid"); if (!vap) continue;
    webpush.setVapidDetails(vap.subject || "mailto:noreply@example.com", vap.pub, vap.jwk.d);
    const st = await kv(user, "state"); const S = st?.state; if (!S) continue;
    const local = new Date(Date.now() + (push.tz ?? 420) * 60000);
    const d = iso(local), now = `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
    const lim = hmMinus(now, 10).tm;
    const log = (await kv(user, "pushlog")) || {};
    const sent: Record<string, number> = log[d] || {};
    let due = remindersFor(S, d).filter((x) => !sent[x.id] && x.at <= now && (x.at >= lim || lim > now));
    if (test) due = [{ id: "test" + Date.now(), title: "Тестовое уведомление с сервера", body: "Всё работает! Напоминания будут приходить, даже когда сайт закрыт." }];
    // deno-lint-ignore no-explicit-any
    const alive: any[] = [];
    for (const sub of push.subs) {
      let ok = true;
      for (const x of due) {
        try { await webpush.sendNotification(sub, JSON.stringify({ title: x.title, body: x.body, tag: x.id, url: "./#home" })); }
        // deno-lint-ignore no-explicit-any
        catch (e: any) { if (e.statusCode === 404 || e.statusCode === 410) ok = false; report.push({ err: e.statusCode }); }
      }
      if (ok) alive.push(sub);
    }
    if (alive.length !== push.subs.length) { push.subs = alive; await put(user, "push", push); }
    if (due.length && !test) { for (const x of due) sent[x.id] = 1; const keep: Record<string, unknown> = {}; keep[d] = sent; await put(user, "pushlog", keep); }
    report.push({ user: user.slice(0, 6), d, now, sent: due.length });
  }
  return new Response(JSON.stringify(report), { headers: { "Content-Type": "application/json" } });
});
