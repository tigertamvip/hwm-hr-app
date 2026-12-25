// 周报推送（周日 8:00 触发，法定假日顺延到假日后第一个工作日）
import { isEmailEnabled, isExcluded, isPersonallyEmailEnabled, sendEmail, SUPABASE_ANON_KEY, SUPABASE_URL } from "../_shared/smtp.ts";

Deno.serve(async (_req) => {
  const enabled = await isEmailEnabled();
  if (!enabled) return new Response(JSON.stringify({ status: "disabled" }), { status: 200 });

  // ★ 中国法定假日表（2026 年）—— 数组格式（和 daily-deadline 一致）
  const holidays = ["2026-01-26","2026-01-27","2026-01-28","2026-01-29","2026-01-30","2026-01-31","2026-02-01",
    "2026-04-04","2026-04-05","2026-04-06",
    "2026-05-01","2026-05-02","2026-05-03","2026-05-04","2026-05-05",
    "2026-05-31","2026-06-01","2026-06-02",
    "2026-09-19","2026-09-20","2026-09-21",
    "2026-10-01","2026-10-02","2026-10-03","2026-10-04","2026-10-05","2026-10-06","2026-10-07"];

  const now = new Date();
  const dateStr = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;

  // 如果是法定假日，顺延到假日后第一个工作日（直接跳过）
  if (holidays.includes(dateStr)) {
    return new Response(JSON.stringify({ status: "holiday", date: dateStr }), { status: 200 });
  }

  // 只有周日才触发
  const dayOfWeek = now.getDay(); // 0=周日, 1=周一, ..., 6=周六
  if (dayOfWeek !== 0) {
    return new Response(JSON.stringify({ status: "skipped", reason: "非周日" }), { status: 200 });
  }

  const year = now.getFullYear();
  const weekNum = getISOWeek(now) - 1; // 上周
  const weekId = `${year}_W${String(weekNum).padStart(2, "0")}`;

  const url = "https://xgysfujnhwgevmojzkbf.supabase.co/rest/v1/hwm_employees?select=name,email";
  const res = await fetch(url, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
  });
  const employees = await res.json();

  const results: string[] = [];
  for (const emp of employees) {
    if (!emp.email || isExcluded(emp.name)) continue;
    if (!await isPersonallyEmailEnabled(emp.name)) continue;

    const wpRes = await fetch(
      `https://xgysfujnhwgevmojzkbf.supabase.co/rest/v1/hwm_workplans?select=plan_submitted,summary_submitted&username=eq.${encodeURIComponent(emp.name)}&week_id=eq.${weekId}`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
    );
    const plans = await wpRes.json();
    const planSubmitted = plans?.[0]?.plan_submitted;
    const sumSubmitted = plans?.[0]?.summary_submitted;

    if (planSubmitted && sumSubmitted) continue; // 都提交了，跳过

    const missing: string[] = [];
    if (!planSubmitted) missing.push("☐ 下周计划");
    if (!sumSubmitted) missing.push("☐ 上周小结");

    const html = `<div style="font-family:PingFang SC,Microsoft YaHei,sans-serif;max-width:600px;margin:0 auto">
<h2 style="color:#3B7DB4">⚠️ 周报提交提醒</h2>
<p>${emp.name} 你好，</p>
<p>温馨提醒：12:00 截止前你还有以下未提交：</p>
<p style="font-size:18px">${missing.join("<br>")}</p>
<p>⏰ 剩余 <b>2 小时</b></p>
<p>👉 <a href="https://hwm.tiger-buddy.com/app.html">立即提交</a></p>
<p style="color:#999;font-size:12px">本邮件系统自动提醒，无需回复。</p>
</div>`;

    await sendEmail(emp.email, `⚠️ 【MBO+AI 周报】还有 2 小时提交截止`, html);
    results.push(`${emp.name}: ${missing.join(", ")}`);
  }

  return new Response(JSON.stringify({ status: "ok", sent: results.length, details: results }), { status: 200 });
});

function getISOWeek(d: Date): number {
  const dt = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  return Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}
