// Phone-width check of every main page: horizontal overflow, small tap targets, tiny text, plus a screenshot each.
//   node scripts/mobile-audit.mjs <base-url> <lab.admin password> <screenshot folder>
import { chromium } from "playwright-core";
const BASE = process.argv[2], PW = process.argv[3], OUT = process.argv[4];
const b = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto(BASE + "/login"); await page.fill("#username", "lab.admin"); await page.fill("#password", PW);
await Promise.all([page.waitForURL(/dashboard/), page.click("button[type=submit]")]);
const pages = ["/dashboard","/worklist","/requests/new","/held","/qc","/inventory","/audit","/pricing","/staff","/settings","/orders/ORD-002","/orders/ORD-002/report","/orders/ORD-018/enter","/gaya","/account","/purchases/PUR-001/invoice"];
for (const p of pages) {
  const r = await page.goto(BASE + p, { waitUntil: "networkidle" }).catch(e => null);
  const info = await page.evaluate(() => {
    const W = document.documentElement.clientWidth, sw = document.documentElement.scrollWidth;
    const leaf = [...document.querySelectorAll("body *")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > W + 1 && getComputedStyle(e).position !== "fixed"; })
      .filter(e => !e.closest("[data-scroll],.table-wrap,.navrow,nav")).filter(e => ![...e.children].some(c => c.getBoundingClientRect().right > W + 1))
      .slice(0, 5).map(e => `${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}@${Math.round(e.getBoundingClientRect().right)}`);
    const tiny = [...document.querySelectorAll("a,button,input,select")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 30 && getComputedStyle(e).visibility !== "hidden"; }).length;
    const smallText = [...document.querySelectorAll("p,td,span,label,a,li")].filter(e => e.childElementCount === 0 && e.textContent.trim() && parseFloat(getComputedStyle(e).fontSize) < 12).length;
    return { title: document.title.split(" ·")[0], sw, W, leaf, tiny, smallText };
  });
  await page.screenshot({ path: `${OUT}/m${p.replace(/\//g, "_")}.png`, fullPage: false });
  console.log(p, r?.status(), JSON.stringify(info));
}
await b.close();
