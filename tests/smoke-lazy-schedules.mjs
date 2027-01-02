// Targeted real browser regression for lazy collection loading.
// Run: MFA_DATA_ROOT=/path/to/mfa-data BROWSER_EXECUTABLE=/path/to/chrome node tests/smoke-lazy-schedules.mjs
// Optional: MFA_PLAYWRIGHT_MODULE=/path/to/node_modules/playwright, MFA_EXPECTED_FIGURES=N.
// Use a complete release containing both schedules and collections, not a mock.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { serve, VIEWER_ROOT, DATA_ROOT } from "./serve.mjs";

const require = createRequire(import.meta.url);
async function playwright() {
  if (process.env.MFA_PLAYWRIGHT_MODULE) return require(process.env.MFA_PLAYWRIGHT_MODULE);
  try { return await import("playwright"); }
  catch { return createRequire(execFileSync("npm",["root","-g"],{encoding:"utf8"}).trim()+"/")("playwright"); }
}
for (const f of ["manifest.json","data/reported-fee-collections.csv","sources/index.csv","data/fee-schedules.csv"])
  assert(existsSync(path.join(DATA_ROOT,f)), "Complete local release required: "+f);
const server = await serve({"/mfa/":VIEWER_ROOT,"/mfa-data/":DATA_ROOT},0);
const origin = "http://127.0.0.1:"+server.address().port;
const { chromium } = await playwright();
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,headless:true,args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"]});
  const page=await browser.newPage({viewport:{width:1365,height:1000}});
  page.setDefaultTimeout(120000);
  const requests=[], errors=[];
  page.on("request",r=>{const u=new URL(r.url());if(u.pathname.startsWith("/mfa-data/"))requests.push(u.pathname);});
  page.on("pageerror",e=>errors.push(String(e)));
  // No external network dependence or synthetic data; serve exact fixture bytes.
  await page.route("**/*",r=>r.request().url().startsWith(origin)?r.continue():r.abort());
  const annual=()=>requests.filter(p=>p.endsWith("/data/reported-fee-collections.csv")).length;
  const schedules=()=>requests.filter(p=>p.endsWith("/data/fee-schedules.csv")).length;
  await page.goto(origin+"/mfa/?data=../mfa-data/&view=schedules");
  const roster=page.getByRole("region",{name:"Fee schedule jurisdictions"});
  await roster.locator(".sched-roster-table tbody tr").first().waitFor();
  assert.equal(annual(),0,"direct Schedules must not request collections before usable roster");
  assert.equal(schedules(),1);
  assert.match(await page.locator("#stats").innerText(),/Annual collection figures load on demand/);
  const originalRows=await roster.locator(".sched-roster-table").innerText();
  await page.locator('.view-tab[data-view="figures"]').click();
  await page.waitForFunction(()=>/\d[\d,]* printed figures/.test(document.querySelector("#stats")?.textContent||""));
  const count=Number((await page.locator(".result-bar strong").first().innerText()).replace(/,/g,""));
  assert(count>0,"do not render empty stub as real collection figures");
  if(process.env.MFA_EXPECTED_FIGURES)assert.equal(count,Number(process.env.MFA_EXPECTED_FIGURES));
  assert.equal(annual(),1,"load collections exactly once on first Figures view");
  await page.goBack();
  await roster.locator(".sched-roster-table tbody tr").first().waitFor();
  assert.equal(await roster.locator(".sched-roster-table").innerText(),originalRows);
  assert.equal(annual(),1,"Back must not refetch collections");
  assert.equal(schedules(),1,"Back must reuse schedule model");
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({status:"PASS",collectionFigures:count,annualCSVRequests:annual(),scheduleCSVRequests:schedules(),errors}));
} finally {
  if(browser)await browser.close();
  server.close();
}
