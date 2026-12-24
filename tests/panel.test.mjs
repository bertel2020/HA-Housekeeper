// Run with: node --test tests/panel.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { buildPanel } from "../scripts/build_panel.mjs";
import { makeLoadFixture } from "../scripts/make_load_fixture.mjs";

const SOURCE = new URL("../custom_components/ha_housekeeper/frontend/ha-housekeeper-panel.js", import.meta.url);

function loadPanel(extra = {}) {
  const downloads = [];
  let PanelClass;
  const shadow = { innerHTML: "", querySelectorAll: () => [], querySelector: () => null };
  class FakeElement {
    attachShadow() { this.shadowRoot = shadow; return shadow; }
  }
  const context = {
    HTMLElement: FakeElement,
    customElements: { get: () => undefined, define: (_, cls) => { PanelClass = cls; } },
    Blob: class { constructor(parts) { this.text = parts.join(""); } },
    URL: { createObjectURL: blob => { downloads.push(blob); return "blob:x"; }, revokeObjectURL() {} },
    document: { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } },
    URLSearchParams,
    Intl, Map, Set, JSON, String, Number, Array, Object, Math, Date, setTimeout: () => 0,
    ...extra,
  };
  vm.runInNewContext(fs.readFileSync(SOURCE, "utf8") + "\nthis.TEXT = TEXT; this.NAV = NAV; this.NAV_GROUPS = NAV_GROUPS; this.OPTION_FIELDS = OPTION_FIELDS; this.matchLanguage = matchLanguage; this.pluralText = pluralText; this.csvCell = csvCell;", context);
  return { PanelClass, downloads, TEXT: context.TEXT, NAV: context.NAV, NAV_GROUPS: context.NAV_GROUPS, OPTION_FIELDS: context.OPTION_FIELDS, csvCell: context.csvCell, matchLanguage: context.matchLanguage, pluralText: context.pluralText, shadow };
}

const entriesOf = el => el.causeEntries().map(c => el.causeEntry(c)).join("");
const DATA = {
  meta: { helper_domains: ["template", "min_max", "derivative"], scanned_at: "2026-10-07T10:00:00+00:00", object_count: 3, status_counts: { active: 2, orphaned: 1 }, type_counts: { entity: 3 } },
  objects: [
    { object_type: "entity", object_id: "sensor.a", name: "<img src=x onerror=alert(1)>", status: "orphaned", reason: "state_missing", platform: "test" },
    { object_type: "entity", object_id: "sensor.b", name: "B", status: "active", reason: "state_available" },
    { object_type: "automation", object_id: "automation.c", name: "C", status: "active", automation_id: "123" },
  ],
  edges: [],
  findings: [
    { rule_id: "entity.state_missing", object_id: "sensor.a", classification: "orphaned", confidence: 0.75, first_detected_at: "2026-10-01T00:00:00+00:00", evidence: [{ kind: "state_missing" }] },
    { rule_id: "automation.missing_entity", object_id: "automation.c", classification: "orphaned", confidence: 0.98, affected_object: "=HYPERLINK(\"x\")", evidence: [{ location: "actions[0]" }] },
  ],
};

function panel(lang = "en", extra = {}) {
  const env = loadPanel(extra);
  const el = new env.PanelClass();
  el._hass = { language: lang };
  el.data = DATA;
  return { el, ...env };
}

test("the overview has one findings link and shows active policy violations among hints", () => {
  const { el } = panel("de");
  el.findingEntries = () => Array.from({ length: 6 }, (_, i) => ({ finding: { id: i } }));
  el.overviewFinding = () => '<div class="row">Befund</div>';
  el.entryTotal = () => 6; // the link counts entries, a chain once
  el.todoItems = () => [];
  const todo = el.todoCard();
  assert.equal((todo.match(/Alle Befunde \(6\)/g) || []).length, 1);
  el.ensureBatteryTrend = () => {};
  el.ensurePolicies = () => {};
  el.policies = { available: true, rules: [
    { enabled: true, count: 3, ignored: 2 },
    { enabled: false, count: 8, ignored: 0 },
  ] };
  const hints = el.cleanupCard();
  assert.match(hints, /data-jump="policies"[^>]*>[\s\S]*?Regelverstöße[\s\S]*?1 Regel aktiv[\s\S]*?>3<\/span>/);
  assert.ok(!hints.includes('>8</span>'), "disabled rules do not contribute violations");
  assert.equal(el.t("dbOvHint"), "Größe und Wachstum des Recorders.");
});

test("German and English texts define the same keys", () => {
  const { TEXT } = loadPanel();
  assert.deepEqual(Object.keys(TEXT.de).sort(), Object.keys(TEXT.en).sort());
});

test("home functions show a confirmed fault, a scan gap, and escapes function names", () => {
  const { el, NAV_GROUPS } = panel("de");
  assert.ok(NAV_GROUPS.find(([group]) => group === "navGroupWatch")[1].includes("monitor"));
  el.data = { ...DATA, monitor: [
    { id: "one", name: "<img src=x>", description: "", state: "problem", reason: "unavailable", reason_key: "entity:sensor.a", scanned_at: DATA.meta.scanned_at, members: [], incident_open: true },
    { id: "two", name: "Türklingel", description: "", state: "unverified", reason: "source_unread", scanned_at: DATA.meta.scanned_at, members: [], incident_open: false },
  ] };
  const html = el.monitorView();
  assert.match(html, /Beeinträchtigt/);
  assert.match(html, /Unbekannt/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<img src=x>/);
  assert.ok(html.includes('data-monitor-open="one"') && html.includes('data-lsort="monitor|state|asc"') && html.includes('class="tablewrap lt'), "the functions are a table; a row opens the function");
  el.monitorFilter = "unverified";
  assert.ok(el.monitorView().includes("Türklingel") && !el.monitorView().includes("&lt;img src=x&gt;") && el.lv.monitor.f.state === "unverified", "the deep-link filter lands in the list filter");
  el.monitorFilter = "";
  assert.ok(el.monitorView().includes("&lt;img src=x&gt;") && !el.lv.monitor.f.state, "clearing it shows every function again");
  el.monitorSelected = "one";
  assert.match(el.monitorDetail(), /Letzter Scan/);
});

test("the home functions history shows a flapping run as one line and filters by kind", () => {
  const { el } = panel("de");
  const at = "2026-10-14T09:00:00+00:00";
  el.data = { ...DATA, monitor: [{ id: "one", name: "Wasser", description: "", state: "ok", scanned_at: at, members: [{ object_key: "entity:sensor.x", required: true, rules: [] }], incident_open: false }] };
  el.monitorSelected = "one";
  el.journal = [{ plan_id: "p1", created_at: new Date().toISOString(), status: "verified", objects: ["sensor.x", "sensor.other"], summary: { total: 1, ok: 1 } }];
  el.monitorHistory = { one: { sig: "ok|" + at + "|undefined", retention_days: 30, entries: [
    { at, until: at, kind: "flapping", count: 7, state: "ok" }, { at, kind: "edited", added: ["entity:sensor.x"] },
  ] } };
  el.monitorHistory.one.availability = { window_days: 30, since: at, observed_seconds: 1000, ok_seconds: 999, problem_seconds: 1, unknown_seconds: 0, unstable_seconds: 0, incidents: 1, longest_seconds: 1, days: [{ date: "2026-10-13", state: "problem", problem_seconds: 3600 }, { date: "2026-10-14", state: "problem", problem_seconds: 540 }] };
  const html = el.monitorDetail();
  assert.match(html, /<b class="ok">99,9 %<\/b><span>Unauffällig, 30 Tage<\/span>/);
  assert.match(html, /<i class="problem" title="13\.10\.2026: Beeinträchtigt, 1 Std\./);
  assert.match(html, /<i class="problem short" title="14\.10\.2026: Beeinträchtigt, 9 Min\./);
  assert.match(html, /data-plan-open="p1"/);
  assert.ok(html.includes('data-lsort="monitor-history|time|desc"') && html.includes('data-lsort="monitor-members|state|asc"') && html.includes('data-object="entity:sensor.x"') === false, "history and objects are tables (the object is not in the inventory here, so its row opens nothing)");
  el.data.monitor[0].last_problem_at = new Date(Date.now() - 2 * 86400000).toISOString();
  assert.match(el.monitorLastProblemLine(), /Zuletzt beeinträchtigt.*Wasser.*2/);
  el.data.monitor[0].state = "problem";
  assert.equal(el.monitorLastProblemLine(), "");
  assert.match(html, /Wechselt häufig/);
  assert.match(html, /7 Wechsel/);
  el.lvState("monitor-history", "", "asc").f.kind = "config";
  const filtered = el.monitorDetail();
  assert.doesNotMatch(filtered, /7 Wechsel/);
  assert.match(filtered, /Geändert/);
});

test("a disabled home function remains editable but does not appear as an overview alarm", () => {
  const { el } = panel("de");
  el.data = { ...DATA, monitor: [{ id: "paused", name: "Wasseralarm", description: "", enabled: false, state: "disabled", reason: "disabled", members: [], incident_open: false }] };
  assert.match(el.monitorView(), /Deaktiviert/);
  el.monitorFilter = "disabled";
  assert.match(el.monitorView(), /Wasseralarm/);
  el.monitorSelected = "paused";
  assert.match(el.monitorDetail(), /Deaktiviert/);
  el.monitorForm = { id: "paused", name: "Wasseralarm", description: "", enabled: false, notify: true, members: [] };
  assert.match(el.monitorEditor(), /data-monitor-enabled /);
  assert.doesNotMatch(el.monitorEditor(), /data-monitor-enabled checked/);
  assert.ok(!el.todoItems().some(item => item.key.startsWith("monitor_")));
});

test("home functions editor keeps required members and offers only direct inventory objects", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [...DATA.objects.map(o => o.object_id === "sensor.b" ? { ...o, area_id: "bedroom" } : o),
    { object_type: "scene", object_id: "scene.home", name: "Home", status: "active" },
    { object_type: "script", object_id: "script.start", name: "Start", status: "active" },
    { object_type: "app", object_id: "mqtt", name: "MQTT", status: "stopped" },
    { object_type: "area", object_id: "bedroom", name: "Bedroom", status: "active" },
  ] };
  el.monitorForm = { name: "Water", description: "", notify: true, members: [{ object_key: "entity:sensor.b", required: false }] };
  assert.match(el.monitorEditor(), /Enter at least two characters/);
  assert.doesNotMatch(el.monitorEditor(), /data-monitor-pick=/);
  el.monitorQuery = "automation";
  const html = el.monitorEditor();
  assert.match(html, /data-monitor-required="0"/);
  assert.match(html, /data-monitor-pick="automation:automation.c"/);
  assert.doesNotMatch(html, /data-monitor-pick="entity:sensor.b"/);
  assert.match(html, /class="row monitor-choice"/);
  assert.match(el.styles(), /\.row\.monitor-choice\{grid-template-columns:auto minmax\(0,1fr\) auto\}/);
  assert.match(html, /class="chip active" type="button" data-monitor-type=""/, "the type of the results is a row of chips");
  assert.match(html, /data-monitor-type="scene"/);
  el.monitorQuery = "home";
  assert.match(el.monitorEditor(), /data-monitor-pick="scene:scene.home"/);
  el.monitorType = "other";
  el.monitorQuery = "start";
  assert.match(el.monitorEditor(), /data-monitor-pick="script:script.start"/);
  el.monitorQuery = "mqtt";
  assert.match(el.monitorEditor(), /data-monitor-pick="app:mqtt"/);
  el.monitorQuery = "bedroom";
  assert.doesNotMatch(el.monitorEditor(), /data-monitor-pick="area:/);
  el.monitorType = "";
  assert.match(el.monitorEditor(), /data-monitor-pick="entity:sensor.b" disabled/);
  el.monitorQuery = "sensor.b";
  assert.match(el.monitorEditor(), /Hinzugefügt|Added/);
  assert.match(el.monitorEditor(), /data-monitor-pick="entity:sensor.b" disabled/);
});

test("home functions suggest known dependencies and shows entity rules", () => {
  const { el } = panel("de");
  el.data = { ...DATA, objects: [...DATA.objects,
    { object_type: "device", object_id: "d1", name: "Gerät", status: "active" },
    { object_type: "config_entry", object_id: "c1", name: "Integration", status: "active" },
    { object_type: "app", object_id: "mqtt", name: "MQTT", status: "active" },
  ], edges: [
    { source: "automation:automation.c", target: "entity:sensor.b", relation: "TARGETS", confidence: "certain" },
    { source: "device:d1", target: "entity:sensor.b", relation: "PROVIDES", confidence: "certain" },
    { source: "config_entry:c1", target: "entity:sensor.b", relation: "PROVIDES", confidence: "certain" },
    { source: "config_entry:c1", target: "app:mqtt", relation: "CONNECTED", confidence: "probable" },
  ] };
  el.monitorForm = { name: "Test", description: "", notify: true, members: [
    { object_key: "automation:automation.c", required: true, rules: [] },
    { object_key: "entity:sensor.a", required: true, rules: [{ kind: "min_value", value: 20 }] },
  ] };
  const keys = el.monitorSuggestions().map(item => item.key);
  assert.equal(keys.slice().sort().join(","), ["app:mqtt", "config_entry:c1", "device:d1", "entity:sensor.b"].sort().join(","));
  const html = el.monitorEditor();
  assert.match(html, /data-monitor-rule-toggle="1:min_value" checked/);
  assert.match(html, /data-monitor-pick="app:mqtt"/);
  assert.match(html, /vermutlich/);
});

test("home functions preview requests the backend evaluation without saving", async () => {
  let run, request;
  const { el } = panel("en", { setTimeout: fn => { run = fn; return 1; }, clearTimeout: () => {} });
  el.monitorForm = { name: "Test", description: "", notify: false, members: [{ object_key: "entity:sensor.b", required: true, rules: [{ kind: "freshness", value: 24 }] }] };
  el._hass.callWS = async msg => { request = msg; return { preview: { state: "problem", reason: "rule_stale", reason_key: "entity:sensor.b", members: [{ object_key: "entity:sensor.b", state: "problem", reason: "rule_stale" }] } }; };
  el.queueMonitorPreview();
  await run();
  assert.equal(request.type, "ha_housekeeper/monitor_preview");
  assert.equal(request.members[0].rules[0].value, 24);
  assert.match(el.monitorPreviewHtml(), /Not updated in time/);
});

test("home functions overview counts a known finding only once", () => {
  const { el } = panel("de");
  el.ensureSysLight = el.ensureGoals = el.ensurePolicies = () => {};
  el.staleScan = () => null;
  el.causeList = () => [];
  const problem = { id: "one", name: "Water", state: "problem", reason: "orphaned", reason_key: "entity:sensor.a", scanned_at: DATA.meta.scanned_at, incident_open: true };
  el.data = { ...DATA, monitor: [problem], quarantine: [] };
  assert.equal(el.todoItems().find(i => i.key === "monitor_problem").area, "findings");
  el.data = { ...DATA, monitor: [{ ...problem, reason_key: "entity:sensor.b" }], quarantine: [] };
  assert.equal(el.todoItems().find(i => i.key === "monitor_problem").area, "state");
});

test("shared list search keeps an accessible name after its placeholder disappears", () => {
  for (const lang of ["de", "en"]) {
    const { el } = panel(lang);
    el.lvState("findings", "name", "asc");
    const html = el.listBar("findings", { sorts: [] });
    assert.match(html, /<input type="search" data-lq="findings"[^>]+aria-label="[^"]+"/);
  }
});

test("paging brings the new list page into view and announces its position", () => {
  const { el, shadow } = panel("de");
  el.pageSize = 20;
  el.pages = { findings: 2 };
  assert.match(el.paginate("findings", Array.from({ length: 45 }, (_, i) => i)).footer, /data-lpage-footer="findings" data-page-count="3"/);
  const calls = [];
  const region = {
    setAttribute: (key, value) => calls.push([key, value]),
    scrollIntoView: opts => calls.push(["scroll", opts.block]),
    focus: opts => calls.push(["focus", opts.preventScroll]),
  };
  const footer = { dataset: { lpageFooter: "findings", pageCount: "3" }, closest: () => region };
  shadow.querySelectorAll = () => [footer];
  el.focusListPage("findings");
  assert.deepEqual(calls, [["tabindex", "-1"], ["aria-label", "Seite 2 von 3"], ["scroll", "start"], ["focus", true]]);
});

test("modal focus stays in the top dialog and the page behind it is inert", () => {
  const { el } = panel();
  const focused = [];
  const control = name => ({
    name, focus: () => { root.activeElement = controls[name]; focused.push(name); },
    closest: () => null, getClientRects: () => [1],
  });
  const controls = { no: control("no"), yes: control("yes") };
  const dialog = { setAttribute() {}, focus() {} };
  const handlers = {};
  const top = {
    dataset: { confirmModal: "" },
    querySelector: () => dialog,
    querySelectorAll: () => [controls.no, controls.yes],
    contains: item => item === controls.no || item === controls.yes,
    addEventListener: (name, fn) => { handlers[name] = fn; },
  };
  const lower = { dataset: { noteModal: "" }, inert: false };
  const background = { inert: false };
  const root = {
    activeElement: controls.no,
    querySelectorAll: () => [lower, top],
    querySelector: () => background,
  };
  assert.equal(el.modalKey(top), "confirmModal");
  el.bindModalFocus(root);
  assert.equal(background.inert, true);
  assert.equal(lower.inert, true);
  const key = (shiftKey, target) => {
    root.activeElement = target;
    let prevented = false;
    handlers.keydown({ key: "Tab", shiftKey, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  assert.equal(key(true, controls.no), true);
  assert.equal(key(false, controls.yes), true);
  assert.deepEqual(focused, ["yes", "no"]);
});

test("closing a confirmation dialog restores focus to its opener", () => {
  const { el, shadow } = panel();
  const opener = { selector: '[data-plan-delete="p1"]', start: null, end: null };
  const cancel = { selector: "[data-confirm-no]", start: null, end: null };
  const modal = { dataset: { confirmModal: "" } };
  let shown = false, focused = opener;
  const restored = [];
  Object.defineProperty(shadow, "innerHTML", { configurable: true, set: html => { shown = html.includes("data-confirm-modal"); }, get: () => "" });
  shadow.querySelectorAll = () => shown ? [modal] : [];
  shadow.querySelector = () => null;
  el.captureFocus = () => focused;
  el.restoreFocus = saved => { if (saved) restored.push(saved.selector); };
  el.bind = () => { if (shown) focused = cancel; };
  el.bindModalFocus = () => {};
  el.fitNav = () => {};
  el.syncGuard = () => {};
  el.syncUrl = () => {};
  el.confirmAsk("Run?", () => {});
  assert.equal(el._modalReturnFocus.get("confirmModal"), opener);
  el.confirmClose();
  assert.equal(restored.at(-1), opener.selector);
  assert.equal(el._modalReturnFocus.size, 0);
});

test("a new number in the backup rule is saved only after the question while the automatic cleanup is on", async () => {
  const { el } = panel("en");
  const saved = [];
  el.setBackupAuto = async on => { saved.push(on); };
  el.loadBackupCleanup = () => {};
  el.bkc = { auto: { enabled: true } };
  el.bkcLast = 3; el.bkcDaysValue = 14;
  el.changeBackupRule("bkcLast", "", 100);
  assert.ok(!el.confirmState, "an emptied field is not a rule of 0");
  el.changeBackupRule("bkcLast", "0", 100);
  assert.ok(el.confirmState.text.includes("0") && el.bkcLast === 3 && saved.length === 0, "asks first, nothing saved");
  el.confirmClose();
  assert.ok(el.bkcLast === 3 && saved.length === 0, "cancel keeps the rule");
  el.changeBackupRule("bkcLast", "5", 100);
  await el.confirmState.run();
  assert.deepEqual(saved, [true]);
  assert.equal(el.bkcLast, 5);
});

test("a reload gives the open object page the new data and asks for its details again", async () => {
  const { el } = panel("en");
  const fresh = { ...DATA, objects: DATA.objects.map(o => o.object_id === "sensor.b" ? { ...o, status: "orphaned" } : o) };
  const asked = [];
  el.data = DATA;
  el._hass.callWS = async msg => { if (msg.type === "ha_housekeeper/detail") { asked.push(msg.object_id); return { relations: [] }; } return fresh; };
  await el.openObject(el.findObject("entity:sensor.b"));
  assert.deepEqual(asked, ["sensor.b"]);
  await el.load();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(el.selected.status, "orphaned", "the page shows the new status");
  assert.deepEqual(asked, ["sensor.b", "sensor.b"], "the details are asked for again");
  assert.ok(el.details.has("entity:sensor.b"));
});

test("the plan runs that the person confirmed, not the one the page shows when the check is back", async () => {
  const { el } = panel("en");
  const planA = { plan_id: "a", status: "dry_run", actions: [] }, planB = { plan_id: "b", status: "dry_run", actions: [] };
  const calls = [];
  el.plan = planA;
  el.planNeedsCheck = () => true;
  el.executePlan = async () => calls.push("execute");
  el._hass.callWS = async msg => {
    if (msg.type.includes("plan_")) calls.push(msg.type.split("/")[1] + ":" + msg.plan_id);
    if (msg.type.endsWith("plan_check")) el.plan = planB; // another plan is opened meanwhile
    return { current: true, token: "t", plan_id: msg.plan_id };
  };
  await el.confirmAndRun();
  assert.deepEqual(calls, ["plan_check:a"], "nothing is confirmed or run for the plan on screen");
  el.plan = planA; calls.length = 0;
  el.plan = null;
  await el.confirmAndRun();
  assert.deepEqual(calls, [], "a dropped plan does nothing and throws nothing");
});

test("a plan an agent made says so in the journal list and on its page", () => {
  const { el } = panel("en");
  const plan = { plan_id: "a", status: "dry_run", created_at: "2026-10-08T10:00:00+00:00", actions: [], summary: {}, via: "mcp" };
  el.ensureJournal = () => {};
  el.journal = [plan];
  assert.ok(el.planCard(plan).includes("via AI access"), "the page of the plan");
  assert.ok(el.journalView().includes("via AI access"), "the journal list");
  el.journal = [{ ...plan, via: null }];
  assert.ok(!el.planCard({ ...plan, via: null }).includes("via AI access"), "a plan of the panel has no badge");
  const open = { ...plan, actions: [{ kind: "replace_references", object_type: "entity", object_id: "sensor.old", target: "sensor.new", name: "sensor.old", verdict: "review", executable: true, reasons: [], used_by: [] }], summary: { total: 1, ok: 0, review: 1, blocked: 0 } };
  assert.ok(el.planCard(open).includes("Check every row before you confirm it"), "an executable plan of an agent asks to read every row");
  assert.ok(!el.planCard({ ...open, via: null }).includes("Check every row"), "none for a plan of the panel");
  assert.ok(!el.journalView().includes("via AI access"));
});

test("every view renders without throwing and escapes object names", () => {
  const { el, shadow } = panel("de");
  for (const view of ["overview", "inventory", "findingsNav", "graph"]) {
    el.view = view;
    el.render();
    assert.ok(shadow.innerHTML.length > 100, view);
    assert.ok(!shadow.innerHTML.includes("<img src=x"), `${view} leaks unescaped name`);
  }
});

test("detail page renders for an orphaned entity and escapes the name", () => {
  const { el, shadow } = panel();
  el.selected = DATA.objects[0];
  el.render();
  assert.ok(shadow.innerHTML.includes("&lt;img src=x"));
  assert.ok(!shadow.innerHTML.includes("<img src=x"));
  assert.ok(shadow.innerHTML.includes('data-action="back"'));
});

test("inventory lists an automation, script or scene once, not also as its entity", () => {
  const { el } = panel();
  const pair = (type, id) => [{ object_type: "entity", object_id: id, name: id, status: "active" }, { object_type: type, object_id: id, name: id, status: "active" }];
  el.data = { ...DATA, objects: [...DATA.objects, ...pair("automation", "automation.a"), ...pair("script", "script.s"), ...pair("scene", "scene.c")] };
  const ids = el.filtered().map(o => `${o.object_type}:${o.object_id}`);
  for (const id of ["automation.a", "script.s", "scene.c"]) assert.equal(ids.filter(k => k.endsWith(`:${id}`)).length, 1);
  assert.ok(!ids.includes("entity:automation.a"));
  el.typeFilter = "automation";
  assert.match(el.inventory(), /data-inv-sel="automation\.a"/);
  el.data.objects.find(o => o.object_type === "automation").entity_status = "orphaned";
  el.data.objects.find(o => o.object_type === "automation").entity_reason = "entity_disabled";
  el._memo = null;
  assert.match(el.inventory(), /Entity was disabled/);
});

test("inventory header selects and clears only the entities on the current page", () => {
  const { el } = panel();
  el.typeFilter = "entity";
  assert.match(el.inventory(), /data-inv-sel-page/);
  el.typeFilter = "config_entry";
  assert.doesNotMatch(el.inventory(), /data-inv-sel-page/);
  el._invPage = ["sensor.a", "sensor.b"];
  el.invSel = new Set(["sensor.a", "sensor.other"]);
  assert.match(el.invHeadBox(), /data-partial/);
  const box = { checked: true, hasAttribute: name => name === "data-partial" };
  const root = { querySelector: selector => selector === "[data-inv-sel-page]" ? box : null, querySelectorAll: () => [] };
  el.render = () => {};
  el.bindInvSel(root);
  assert.equal(box.indeterminate, true);
  box.onchange();
  assert.deepEqual([...el.invSel].sort(), ["sensor.a", "sensor.b", "sensor.other"]);
  assert.match(el.invHeadBox(), /checked/);
  box.checked = false;
  box.onchange();
  assert.deepEqual([...el.invSel], ["sensor.other"]);
  el._invPage = [];
  assert.equal(el.invHeadBox(), "");
});

test("navigation keeps a trail and goes back", () => {
  const { el } = panel();
  el.selected = DATA.objects[0];
  el.trail = [];
  el.openObject(DATA.objects[1]);
  assert.equal(el.trail.length, 1);
  el.goBack();
  assert.equal(el.selected, DATA.objects[0]);
  el.goBack();
  assert.equal(el.selected, null);
});

function diagnoseWith(extra, entityOverrides) {
  const { el } = panel();
  el.data = { ...DATA, objects: [...DATA.objects, ...extra] };
  const entity = { object_type: "entity", object_id: "light.x", name: "X", status: "unavailable", reason: "state_unavailable",
    state: "unavailable", config_entry_id: "e1", device_id: "d1", ...entityOverrides };
  return el.diagnose(entity);
}
const ENTRY = { object_type: "config_entry", object_id: "e1", name: "Hue", status: "active", state: "loaded" };
const DEVICE = { object_type: "device", object_id: "d1", name: "Lampe", status: "active" };

test("unavailable with healthy integration and device blames reachability", () => {
  const d = diagnoseWith([ENTRY, DEVICE], {});
  assert.deepEqual(Array.from(d.rows.map(r => r.tone)), ["ok", "ok", "red"]);
  assert.ok(d.cause.includes("nicht erreichbar") || d.cause.includes("unreachable"));
  assert.ok(d.hint);
});

test("diagnosis rows link the integration, the device and the working twin", () => {
  const d = diagnoseWith([ENTRY, DEVICE], { duplicate_of: "light.x_ok" });
  assert.deepEqual(Array.from(d.rows.map(r => r.link)), ["config_entry:e1", "device:d1", null, "entity:light.x_ok"]);
});

test("the detail summary links the integration, device and area of an entity", () => {
  const { el } = panel();
  el.data = { ...DATA, objects: [...DATA.objects, ENTRY, { ...DEVICE, area_id: "a1" }, { object_type: "area", object_id: "a1", name: "Keller" }], findings: [] };
  const html = el.detailSummary({ object_type: "entity", object_id: "light.x", platform: "hue", config_entry_id: "e1", device_id: "d1" }, "entity:light.x").map(r => r[1]).join("");
  assert.ok(['data-object="config_entry:e1"', 'data-object="device:d1"', 'data-object="area:a1"'].every(s => html.includes(s)));
});

test("the detail summary links an automation and its entity to each other", () => {
  const { el } = panel();
  const entity = { object_type: "entity", object_id: "automation.a", name: "A", status: "active" }, auto = { object_type: "automation", object_id: "automation.a", name: "A", status: "active" };
  el.data = { ...DATA, objects: [...DATA.objects, entity, auto], findings: [] };
  const rows = item => el.detailSummary(item, `${item.object_type}:${item.object_id}`).map(r => r[1]).join("");
  assert.ok(rows(auto).includes('data-object="entity:automation.a"'));
  assert.ok(rows(entity).includes('data-object="automation:automation.a"'));
});

test("unavailable with a failed integration blames the integration", () => {
  const d = diagnoseWith([{ ...ENTRY, state: "setup_error", status: "problem" }, DEVICE], {});
  assert.equal(d.rows[0].tone, "red");
  assert.ok(d.cause.includes("unavailable") || d.cause.includes("not loaded") || d.cause.includes("nicht geladen"));
  assert.ok(!d.cause.includes("nicht erreichbar"));
});

test("missing device and disabled entity are explained without alarm", () => {
  assert.equal(diagnoseWith([ENTRY], { reason: "device_missing", status: "orphaned", state: null }).rows[1].tone, "red");
  const off = diagnoseWith([ENTRY, DEVICE], { reason: "entity_disabled", status: "disabled", state: null, disabled_by: "user" });
  assert.ok(off.rows.every(r => r.tone !== "red"));
});

test("automation diagnosis lists missing references", () => {
  const { el } = panel();
  const d = el.diagnose(DATA.objects[2]);
  assert.equal(d.tone, "red");
  assert.equal(d.rows[0].tone, "red");
  assert.ok(d.rows[0].value.includes("actions[0]"));
});

test("haPath builds Home Assistant paths", () => {
  const { el } = panel();
  assert.equal(el.haPath({ object_type: "entity", object_id: "sensor.a b" }), "/config/entities?search=sensor.a%20b");
  assert.equal(el.haPath({ object_type: "entity", object_id: "sensor.a", device_id: "d9" }), "/config/devices/device/d9");
  assert.equal(el.haPath({ object_type: "automation", object_id: "automation.c", automation_id: "123" }), "/config/automation/edit/123");
  assert.equal(el.haPath({ object_type: "automation", object_id: "automation.c" }), "/config/entities?search=automation.c");
  assert.equal(el.haPath({ object_type: "device", object_id: "d1" }), "/config/devices/device/d1");
  assert.equal(el.haPath({ object_type: "config_entry", domain: "hue" }), "/config/integrations/integration/hue");
  assert.equal(el.haPath({ object_type: "unknown" }), null);
});

test("filtered applies query, type and status", () => {
  const { el } = panel();
  el.query = "sensor.b";
  assert.equal(JSON.stringify(el.filtered().map(o => o.object_id)), JSON.stringify(["sensor.b"]));
  el.query = "";
  el.typeFilter = "automation";
  assert.deepEqual(el.filtered().map(o => o.object_id), ["automation.c"]);
  el.typeFilter = "";
  el.statusFilter = "orphaned";
  assert.deepEqual(el.filtered().map(o => o.object_id), ["sensor.a"]);
});

test("findings are sorted by confidence", () => {
  const { el } = panel();
  assert.deepEqual(Array.from(el.sortedFindings().map(f => f.object_id)), ["automation.c", "sensor.a"]);
});

test("CSV export neutralises formulas and respects the filter", () => {
  const { el, downloads } = panel();
  el.exportFindings("csv");
  const csv = downloads[0].text;
  assert.ok(csv.startsWith("﻿"));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), csv);
  assert.deepEqual(["-3.5", -2, "+1e3", "-x"].map(loadPanel().csvCell), ['"-3.5"', '"-2"', '"+1e3"', `"'-x"`]); // numbers stay numbers
  assert.equal(csv.split("\r\n").length, 3);

  el.findingFilter = "nothing";
  el.exportFindings("csv");
  assert.equal(downloads[1].text.split("\r\n").length, 1);
});

test("JSON export carries scan time and rows", () => {
  const { el, downloads } = panel();
  el.exportFindings("json");
  const parsed = JSON.parse(downloads[0].text);
  assert.equal(parsed.scanned_at, DATA.meta.scanned_at);
  assert.equal(parsed.findings.length, 2);
  assert.equal(parsed.findings[0].rule_id, "automation.missing_entity");
});

function impactWith(edges, item, key) {
  const { el } = panel();
  el.data = { ...DATA, edges };
  return el.impact(item, key);
}
const E = (source, target, relation, confidence = "certain", location = "actions[0]") => ({ source, target, relation, confidence, location });

test("impact is safe when no automation uses the object", () => {
  const m = impactWith([], DATA.objects[1], "entity:sensor.b");
  assert.equal(m.tone, "ok");
  assert.equal(m.hits.length, 0);
});

test("impact flags certain references and ranks them first", () => {
  const edges = [
    E("automation:automation.p", "entity:sensor.b", "REFERENCES", "probable", "runtime_extraction"),
    E("automation:automation.c", "entity:sensor.b", "TRIGGERS_ON"),
  ];
  const m = impactWith(edges, DATA.objects[1], "entity:sensor.b");
  assert.equal(m.tone, "red");
  assert.equal(m.certain, 1);
  assert.equal(m.hits[0].key, "automation:automation.c");
});

test("impact of a device includes its entities, probable-only is a warning", () => {
  const edges = [
    E("device:d1", "entity:sensor.b", "PROVIDES"),
    E("automation:automation.c", "entity:sensor.b", "REFERENCES", "probable", "runtime_extraction"),
  ];
  const m = impactWith(edges, { object_type: "device", object_id: "d1" }, "device:d1");
  assert.equal(m.related, 1);
  assert.equal(m.tone, "warn");
  assert.equal(m.probable, 1);
});

test("impact card is skipped for automations and shows the verdict", () => {
  const { el } = panel();
  assert.equal(el.impactCard(DATA.objects[2], "automation:automation.c"), "");
  assert.ok(el.impactCard(DATA.objects[1], "entity:sensor.b").includes("No known usage"));
});

test("scripts and scenes get paths, diagnosis, finding keys and impact sources", () => {
  const { el } = panel();
  assert.equal(el.haPath({ object_type: "script", object_id: "script.tidy" }), "/config/script/edit/tidy");
  assert.equal(el.haPath({ object_type: "scene", object_id: "scene.a", scene_id: "42" }), "/config/scene/edit/42");
  assert.equal(el.haPath({ object_type: "scene", object_id: "scene.a", device_id: "d9" }), "/config/devices/device/d9");
  assert.equal(el.haPath({ object_type: "scene", object_id: "scene.a" }), "/config/entities?search=scene.a");
  assert.equal(el.findingKey({ rule_id: "script.missing_entity", object_id: "script.tidy" }), "script:script.tidy");

  const script = { object_type: "script", object_id: "script.tidy", name: "Tidy", status: "active" };
  el.data = { ...DATA, objects: [...DATA.objects, script], findings: [
    { rule_id: "script.missing_entity", object_id: "script.tidy", classification: "broken_reference", confidence: 0.98, affected_object: "light.gone", evidence: [{ location: "sequence/1/target/entity_id" }] },
  ] };
  const d = el.diagnose(script);
  assert.equal(d.tone, "red");
  assert.ok(d.rows[0].value.includes("light.gone"));

  el.data.edges = [E("script:script.tidy", "entity:sensor.b", "TARGETS"), E("scene:scene.a", "entity:sensor.b", "TARGETS")];
  const m = el.impact(DATA.objects[1], "entity:sensor.b");
  assert.equal(m.certain, 2);
  assert.equal(el.impact(script, "script:script.tidy"), null);
  el.selected = script;
  el.render();
});

test("dashboards get paths, diagnosis and count as usage in impact", () => {
  const { el } = panel();
  assert.equal(el.haPath({ object_type: "dashboard", object_id: "dash-living", url_path: "dash-living" }), "/dash-living");
  assert.equal(el.haPath({ object_type: "dashboard", object_id: "lovelace", url_path: null }), "/lovelace");
  el.data = { ...DATA, edges: [E("dashboard:dash-living", "entity:sensor.b", "SHOWS")] };
  const m = el.impact(DATA.objects[1], "entity:sensor.b");
  assert.equal(m.certain, 1);
  assert.equal(el.impact({ object_type: "dashboard", object_id: "x" }, "dashboard:x"), null);
  assert.ok(el.t("SHOWS") !== "SHOWS");
});

const COMPARE = {
  available: true, baseline: "previous", baselines: [{ id: "previous", at: "2026-10-06T10:00:00+00:00" }, { id: "2026-10-05T20:00:00+00:00", at: "2026-10-05T20:00:00+00:00" }],
  baseline_at: "2026-10-06T10:00:00+00:00", scanned_at: "2026-10-07T10:00:00+00:00",
  status_changes: { total: 2, items: [
    { object_type: "entity", object_id: "sensor.b", name: "B", from: "unavailable", to: "active" },
    { object_type: "entity", object_id: "sensor.a", name: "<b>A</b>", from: "active", to: "unavailable" },
  ] },
  new_findings: { total: 1, items: [DATA.findings[0]] },
  resolved_findings: { total: 1, items: [{ rule_id: "entity.state_missing", object_id: "sensor.gone", affected_object: null }] },
  new_objects: { total: 0, items: [] },
  removed_objects: { total: 1, items: [{ object_type: "entity", object_id: "sensor.gone" }] },
};

test("changes view lists worsened changes first and escapes names", () => {
  const { el, shadow } = panel("de");
  el.view = "changes";
  el.compare = COMPARE;
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("&lt;b&gt;A&lt;/b&gt;") && !html.includes("<b>A</b>"));
  assert.ok(html.indexOf("&lt;b&gt;A") < html.indexOf(">B<"), "worsened change must come first");
  assert.ok(html.includes('id="baseline"'));
  assert.ok(html.includes("Neue Befunde") && html.includes("Entfernte Objekte"));
});

test("loadCompare asks the backend with the selected baseline", async () => {
  const { el } = panel();
  const calls = [];
  el._hass.callWS = async msg => { calls.push(msg); return COMPARE; };
  el.view = "changes"; // the overview would fetch its own comparison
  el.compareBaseline = "2026-10-05T20:00:00+00:00";
  await el.loadCompare();
  assert.equal(JSON.stringify(calls), JSON.stringify([{ type: "ha_housekeeper/compare", baseline: "2026-10-05T20:00:00+00:00" }]));
  assert.equal(el.compare, COMPARE);
});

test("the status counts affected objects once, only of the base types, and not hidden findings", () => {
  const { el } = panel("en");
  const entity = id => ({ object_type: "entity", object_id: id, name: id, status: "orphaned" });
  const objects = [...Array.from({ length: 8 }, (_, i) => entity(`sensor.s${i}`)), { object_type: "dashboard", object_id: "dash", name: "d", status: "active" }];
  const finding = (rule, id, extra = {}) => ({ rule_id: rule, object_id: id, classification: "orphaned", confidence: 0.9, evidence: [], impact: "medium", ...extra });
  const base = { ...DATA, objects };
  el.data = { ...base, findings: [finding("entity.state_missing", "sensor.s0"), finding("entity.duplicate", "sensor.s0"), finding("entity.unavailable", "sensor.s0")] };
  assert.deepEqual([el.health().affected, el.health().base, el.health().percent, el.health().load], [1, 8, 75, 2]); // one object counts once, with its worst level: medium takes off two
  el.data = { ...base, findings: [finding("entity.state_missing", "sensor.s0"), finding("entity.state_missing", "sensor.s1", { ignored: true })] };
  assert.equal(el.health().affected, 1); // hidden findings do not count
  el.data = { ...base, findings: [finding("dashboard.missing_entity", "dash")] };
  assert.equal(el.health().affected, 0); // other object types are listed but not part of the ring
  el.data = { ...DATA, objects: [], findings: [finding("entity.state_missing", "sensor.s0")] };
  assert.equal(el.health().percent, 100); // no rated object, nothing to take off
  const many = Array.from({ length: 1000 }, (_, i) => entity(`sensor.m${i}`));
  el.data = { ...DATA, objects: many, findings: [finding("entity.state_missing", "sensor.m0")] };
  assert.equal(el.health().percent, 99.8, "one object takes its weight off the number of all objects");
  el.dbHealth = { available: true, findings: [{ level: "problem", kind: "gaps" }] };
  assert.equal(el.health().percent, 99.8, "the database check only runs in Maintenance, so it never moves the number");
  assert.ok(el.t("healthTip", { affected: 2, base: 8 }).includes("2") && el.t("healthHint").includes("points out of 100"));
  el.data = { ...base, causes: [], findings: [finding("entity.state_missing", "sensor.s0"), finding("entity.state_missing", "sensor.s1", { cause_id: "device:x" }), finding("entity.state_missing", "sensor.s2", { cause_id: "device:x" })] };
  assert.deepEqual([el.health().affected, el.health().base, el.health().load], [3, 8, 6], "the follow-ups of a cause count like any other object, with their own level");
});

test("hidden findings are excluded from counts, lists and export unless shown", () => {
  const { el, downloads } = panel("en");
  const findings = [{ ...DATA.findings[0], key: "k1", ignored: true, ignored_by: "user" }, { ...DATA.findings[1], key: "k2", ignored: false }];
  el.data = { ...DATA, findings };
  assert.equal(el.sortedFindings().length, 1);
  assert.equal(el.sortedFindings(true).length, 2);
  assert.equal(el.health().percent, 100, "findings without an impact take nothing off");
  el.exportFindings("json");
  assert.equal(JSON.parse(downloads[0].text).findings.length, 1);
  el.findingStatus = "all";
  el.exportFindings("json");
  assert.equal(JSON.parse(downloads[1].text).findings.length, 2);
  el.view = "findingsNav";
  el.render();
  assert.ok(el.shadowRoot.innerHTML.includes("data-shelf-more") && !el.shadowRoot.innerHTML.includes("Was wrong (1)"), "a false alarm lies behind More");
  el.folds = { ...el.folds, shelf: true }; el.render();
  assert.ok(el.shadowRoot.innerHTML.includes("False alarm (1)"));
});

test("detail page offers to hide and show findings, but not label-hidden ones", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [
    { ...DATA.findings[0], key: "k1", ignored: false },
    { rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable", confidence: 0.75, key: "k3", ignored: true, ignored_by: "label" },
  ] };
  const html = el.actionsCard(el.findObject("entity:sensor.a"), "entity:sensor.a");
  assert.ok(html.includes('data-fix-open="k1"'), "an open finding leads to the page Fix");
  assert.ok(!html.includes('data-ignore="k3"') && !html.includes('data-decide-open="k3"'));
  assert.ok(html.includes("housekeeper_ignore"));
});

test("battery view lists the lowest levels first and counts low ones", () => {
  const { el, shadow } = panel("en");
  const battery = (id, state, extra = {}) => ({ object_type: "entity", object_id: id, name: id, status: "active", device_class: "battery", state, unit: "%", ...extra });
  el.data = { ...DATA, meta: { ...DATA.meta, low_battery_percent: 20 }, objects: [
    battery("sensor.full", "95"), battery("sensor.low", "8"), battery("sensor.edge", "20"),
    battery("binary_sensor.flag", "on"), battery("binary_sensor.fine", "off"), battery("sensor.nan", "unknown"),
    battery("sensor.gone", "3", { status: "unavailable" }), { ...battery("sensor.temp", "1"), device_class: "temperature" },
  ] };
  assert.equal(el.lowBatteries().length, 3);
  assert.equal(JSON.stringify(Array.from(el.batteryRows().map(r => r.item.object_id))), JSON.stringify(["binary_sensor.flag", "sensor.low", "sensor.edge", "binary_sensor.fine", "sensor.gone", "sensor.full"]), "an unavailable battery stays in the list");
  assert.equal(el.batteryFilter, "all", "the table opens with every battery");
  el.batteryFilter = "low";
  el.view = "batteries";
  el.render();
  assert.ok(shadow.innerHTML.includes("sumvalue\">3<") && shadow.innerHTML.includes("sumvalue\">6<"));
  assert.ok(!shadow.innerHTML.includes("sensor.full"));
  el.batteryFilter = "all";
  el.render();
  assert.ok(shadow.innerHTML.includes("sensor.full"));
});

test("deep links select view, filter and object once", () => {
  const replaced = [];
  const window = { location: { search: "?view=findingsNav&filter=orphaned", pathname: "/ha-housekeeper" }, history: { replaceState: (_s, _t, url) => replaced.push(url) } };
  const { el } = panel("en", { window });
  el.isConnected = true;
  el._basePath = "/ha-housekeeper";
  el.findingStatus = "hidden"; el.lvState("findings", "impact", "desc").f.area = "Kitchen";
  el.applyUrl();
  assert.equal(el.view, "findingsNav");
  assert.equal(el.findingFilter, "orphaned");
  assert.equal(`${el.findingStatus}|${Object.keys(el.lv.findings.f).length}`, "|0", "a link starts from the plain open list, without kept filters");
  el.view = "overview";
  el.applyUrl();
  assert.equal(el.view, "overview", "applied only once");

  window.location.search = "?object=entity:sensor.b";
  const second = panel("en", { window });
  second.el.applyUrl();
  assert.equal(second.el.selected, DATA.objects[1]);

  el.view = "inventory";
  el.render();
  assert.equal(replaced.at(-1), "/ha-housekeeper?view=inventory");
  el.view = "overview";
  el.render();
  assert.equal(replaced.at(-1), "/ha-housekeeper");
  el._basePath = "/somewhere-else";
  const before = replaced.length;
  el.render();
  assert.equal(replaced.length, before, "never rewrites another page's URL");
});

test("unreferenced view lists active entities no source uses", () => {
  const { el, shadow } = panel("en");
  const ent = (id, extra = {}) => ({ object_type: "entity", object_id: id, name: id, status: "active", ...extra });
  el.data = { ...DATA, objects: [
    ent("light.used"), ent("light.lonely"), ent("sensor.lonely_sensor"), ent("sensor.diag", { entity_category: "diagnostic" }),
    ent("sensor.gone", { status: "unavailable" }), ent("automation.a"), ent("switch.in_group"),
  ], edges: [
    { source: "automation:automation.a", target: "entity:light.used", relation: "TARGETS" },
    { source: "entity:group.all", target: "entity:switch.in_group", relation: "INCLUDES" },
    { source: "device:d", target: "entity:sensor.lonely_sensor", relation: "PROVIDES" },
  ] };
  assert.equal(JSON.stringify(Array.from(el.unreferencedRows().map(o => o.object_id))), JSON.stringify(["light.lonely", "sensor.lonely_sensor"]));
  el.view = "unreferenced";
  el.render();
  assert.ok(shadow.innerHTML.includes("light.lonely") && !shadow.innerHTML.includes("light.used"));
  assert.ok(shadow.innerHTML.includes("hint only"));
  el.lv.unreferenced.f.domain = "light";
  el.render();
  assert.ok(shadow.innerHTML.includes("light.lonely") && !shadow.innerHTML.includes("sensor.lonely_sensor"));
});

test("long lists are paged with a default of 20 and a page-size choice", () => {
  const { el, shadow } = panel("en");
  const ent = i => ({ object_type: "entity", object_id: `light.l${String(i).padStart(2, "0")}`, name: `Lamp ${String(i).padStart(2, "0")}`, status: "active" });
  el.data = { ...DATA, objects: Array.from({ length: 45 }, (_, i) => ent(i)), edges: [] };
  el.view = "unreferenced";
  assert.equal(el.pageSize, 20);
  el.render();
  assert.equal((shadow.innerHTML.match(/<tr data-object="entity:light\.l/g) || []).length, 20);
  assert.ok(shadow.innerHTML.includes("1–20 of 45") && shadow.innerHTML.includes("Page 1 of 3"));
  el.pages.unreferenced = 3;
  el.render();
  assert.equal((shadow.innerHTML.match(/<tr data-object="entity:light\.l/g) || []).length, 5);
  assert.ok(shadow.innerHTML.includes("41–45 of 45"));
  el.pageSize = 50;
  el.pages = {};
  el.render();
  assert.equal((shadow.innerHTML.match(/<tr data-object="entity:light\.l/g) || []).length, 45);
  assert.ok(!shadow.innerHTML.includes("Page 1 of"));
});

test("findings can be searched, filtered by type, and sorted; export follows", () => {
  const { el, shadow } = panel("en");
  const f = (rule, id, conf, since) => ({ rule_id: rule, classification: "orphaned", object_id: id, confidence: conf, first_detected_at: since, ignored: false });
  el.data = { ...DATA, objects: [
    { object_type: "entity", object_id: "sensor.b", name: "Bravo", status: "orphaned" },
    { object_type: "entity", object_id: "sensor.a", name: "Alpha", status: "orphaned" },
    { object_type: "automation", object_id: "automation.c", name: "Charlie", status: "active" },
  ], edges: [], findings: [f("entity.x", "sensor.b", 0.9, "2026-01-02T00:00:00+00:00"), f("entity.x", "sensor.a", 0.8, null), f("automation.missing", "automation.c", 0.7, "2026-01-05T00:00:00+00:00")] };
  const ids = () => Array.from(el.visibleFindings().map(x => x.object_id)).join(",");
  el.view = "findingsNav";
  el.render();
  assert.equal(ids(), "sensor.b,sensor.a,automation.c");
  el.lv.findings.sort = "name"; el.lv.findings.dir = "asc";
  assert.equal(ids(), "sensor.a,sensor.b,automation.c");
  el.lv.findings.dir = "desc";
  assert.equal(ids(), "automation.c,sensor.b,sensor.a");
  el.lv.findings.sort = "since"; el.lv.findings.dir = "desc";
  assert.equal(ids(), "automation.c,sensor.b,sensor.a"); // missing date stays last
  el.lv.findings.dir = "asc";
  assert.equal(ids(), "sensor.b,automation.c,sensor.a");
  el.lv.findings.f.type = "entity";
  assert.equal(ids(), "sensor.b,sensor.a");
  el.lv.findings.q = "alpha";
  assert.equal(ids(), "sensor.a");
  assert.equal(el.exportRows().length, 1);
  el.render();
  assert.ok(shadow.innerHTML.includes('data-lq="findings"') && shadow.innerHTML.includes("data-ld=\"findings\""));
  el.lv.findings.q = "zzz";
  el.render();
  assert.ok(shadow.innerHTML.includes("No matches"));
});

test("findings render as a sortable table and compact rows change its layout", () => {
  const storage = fakeStorage();
  const { el } = panel("en", { localStorage: storage });
  el.data = { ...DATA, causes: [], findings: DATA.findings.map((f, i) => ({ ...f, key: `finding-${i}`, impact: i ? "low" : "high" })) };
  let html = el.findingsView();
  assert.match(html, /class="tablewrap lt findings-table"/);
  assert.match(html, /<th scope="col" aria-sort="descending"><button type="button" class="thbtn" data-lsort="findings\|impact\|desc"/);
  assert.match(html, /data-lsort="findings\|id\|asc"/);
  assert.match(html, /data-dense="findings" aria-pressed="false"/);
  assert.match(html, /<span class="listbar-actions">/);
  assert.match(html, /<td data-label="Level">/);
  assert.equal((html.match(/class="finding-data/g) || []).length, 2);
  el.render = () => {};
  el.toggleDenseList("findings");
  html = el.findingsView();
  assert.match(html, /class="tablewrap lt findings-table dense-list"/);
  assert.equal(JSON.parse(storage.getItem("ha_housekeeper.dense_lists")).findings, true);
});

test("cause and dashboard groups use the findings table columns in both densities", () => {
  const { el } = panel("en");
  const cause = { id: "outage-z", kind: "integration_down", object_type: "config_entry", object_id: "z", name: "Cloud", follower_count: 1, total_followers: 1, child_ids: [], consumers: {}, impact: "high" };
  const follower = { key: "follower", rule_id: "entity.state_unavailable", object_id: "sensor.b", classification: "unavailable", confidence: 0.9, impact: "medium", cause_id: cause.id, ignored: false };
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "config_entry", object_id: "z", name: "Cloud" }], causes: [cause], findings: [follower] };
  let html = el.findingsView();
  assert.match(html, /class="finding-data finding-cause og lvl0"/);
  assert.match(html, /data-fold="og:config_entry:z"/);
  assert.match(html, /<button[^>]*class="finding-fold"[^>]*data-fold="og:config_entry:z"[^>]*><ha-icon[^>]*><\/ha-icon><\/button><button[^>]*class="finding-link"[^>]*data-object="config_entry:z"/, "the arrow folds while the cause name opens its details");
  assert.doesNotMatch(html, /class="finding-group"/);
  el.folds = { "og:config_entry:z": true };
  el.denseLists().findings = true;
  html = el.findingsView();
  assert.match(html, /class="tablewrap lt findings-table dense-list"/);
  assert.match(html, /class="finding-data og lvl1"/, "the single finding below the cause is indented as a row of its own");
  const place = { view: "Archive", card: "Card", card_path: "views/0/cards/0", card_refs: 3, card_missing: 2 };
  const broken = i => ({ key: `broken-${i}`, rule_id: "dashboard.missing_entity", object_id: "dash", classification: "broken_reference", confidence: 0.9, impact: "low", affected_object: `sensor.${i}`, evidence: [{ location: `views/0/cards/0/${i}`, place }] });
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "dashboard", object_id: "dash", name: "Dash" }], causes: [], findings: [broken(1), broken(2)] };
  el.folds = { "og:dashboard:dash": true };
  html = el.findingsView();
  assert.match(html, /<button[^>]*class="finding-fold"[^>]*data-fold="og:dashboard:dash"[^>]*><ha-icon[^>]*><\/ha-icon><\/button><button[^>]*class="finding-link"[^>]*data-object="dashboard:dash"/, "the dashboard is the head");
  assert.match(html, /data-fsel-group="bg:dash\|views\/0\/cards\/0"/, "a card with several references is a head below it");
});

test("grouped causes and single findings obey the same table sort", () => {
  const { el } = panel("en");
  const cause = { id: "outage-z", kind: "integration_down", object_type: "config_entry", object_id: "z", name: "Zulu", follower_count: 1, total_followers: 1, child_ids: [], consumers: {}, impact: "high" };
  const single = { key: "single", rule_id: "entity.state_missing", object_id: "sensor.a", classification: "orphaned", confidence: 0.8, impact: "low", ignored: false };
  const follower = { ...single, key: "follower", object_id: "sensor.z", cause_id: cause.id };
  el.data = { ...DATA, causes: [cause], findings: [single, follower] };
  el.lvState("findings", "impact", "desc");
  el.lv.findings.sort = "name"; el.lv.findings.dir = "asc";
  let html = el.findingsView();
  assert.ok(html.indexOf('data-fsel="single"') < html.indexOf("Integration Zulu is not loaded"));
  el.lv.findings.dir = "desc";
  html = el.findingsView();
  assert.ok(html.indexOf("Integration Zulu is not loaded") < html.indexOf('data-fsel="single"'));
});

test("batteries and unreferenced lists filter by area and sort", () => {
  const { el } = panel("en");
  const ent = (id, name, area, extra = {}) => ({ object_type: "entity", object_id: id, name, area_id: area, status: "active", device_class: "battery", state: "50", unit: "%", ...extra });
  el.data = { ...DATA, objects: [
    { object_type: "area", object_id: "kitchen", name: "Kitchen" }, { object_type: "area", object_id: "hall", name: "Hall" },
    ent("sensor.a", "Zeta", "kitchen", { state: "40" }), ent("sensor.b", "Alpha", "hall", { state: "90" }), ent("sensor.c", "Mid", "kitchen", { state: "10" }),
  ], edges: [] };
  el.view = "batteries"; el.batteryFilter = "all"; el.render();
  const read = () => { el.render(); return el.shadowRoot.innerHTML.match(/<strong class="cut[^"]*"[^>]*>(Zeta|Alpha|Mid)<\/strong>/g).map(m => m.replace(/<[^>]+>/g, "")).join(","); };
  assert.equal(read(), "Mid,Zeta,Alpha"); // lowest level first
  el.lv.batteries.dir = "desc";
  assert.equal(read(), "Alpha,Zeta,Mid");
  el.lv.batteries.sort = "name"; el.lv.batteries.dir = "asc";
  assert.equal(read(), "Alpha,Mid,Zeta");
  el.lv.batteries.f.area = "Kitchen";
  assert.equal(read(), "Mid,Zeta");
  el.lv.batteries.q = "zet";
  assert.equal(read(), "Zeta");
});

function fakeStorage(initial = {}) {
  const store = { ...initial };
  return { store, getItem: key => (key in store ? store[key] : null), setItem: (key, value) => { store[key] = String(value); } };
}

test("compact rows belong to each eligible table and keep their own browser state", () => {
  const storage = fakeStorage();
  const { el } = panel("en", { localStorage: storage });
  const columns = [{ key: "name", label: "utName", cell: item => el.nameCell(item.name, item.id) }];
  const rows = [{ name: "Sensor", id: "sensor.a" }];
  for (const id of ["unreferenced", "batteries", "runs", "orphanstats"]) el.lvState(id, "name", "asc");
  const bar = id => el.listBar(id, { sorts: [], dense: true });
  assert.match(bar("unreferenced"), /data-dense="unreferenced" aria-pressed="false"/);
  assert.match(bar("orphanstats"), /data-dense="orphanstats"/, "every table offers compact rows");
  el.render = () => {};
  el.toggleDenseList("unreferenced");
  assert.match(bar("unreferenced"), /data-dense="unreferenced" aria-pressed="true"/);
  assert.match(el.listTable("unreferenced", columns, rows), /class="tablewrap lt dense-list"/);
  assert.doesNotMatch(el.listTable("batteries", columns, rows), /dense-list/);
  assert.doesNotMatch(el.listTable("orphanstats", columns, rows), /dense-list/);
  el.toggleDenseList("batteries");
  assert.equal(JSON.parse(storage.getItem("ha_housekeeper.dense_lists")).runs, undefined, "only lists that are on are kept");
  const { el: reopened } = panel("en", { localStorage: storage });
  assert.equal(reopened.isDenseList("unreferenced"), true);
  assert.equal(reopened.isDenseList("batteries"), true);
  assert.equal(reopened.isDenseList("runs"), false);
  assert.equal(reopened.isDenseList("orphanstats"), false);
  const legacy = panel("en", { localStorage: fakeStorage({ "ha_housekeeper.dense": "1" }) }).el;
  assert.equal(legacy.isDenseList("unreferenced"), true);
  assert.equal(legacy.isDenseList("runs"), true);
  assert.equal(legacy.isDenseList("findings"), false);
  assert.equal(legacy.isDenseList("orphanstats"), false);
});

test("settings are available before data has loaded", () => {
  const { el, shadow } = panel("de");
  el.data = null;
  el.view = "settings";
  el.settingsTab = "look";
  el.render();
  assert.ok(shadow.innerHTML.includes("Schriftgröße") && shadow.innerHTML.includes("Farbschema"));
});

test("display preferences are saved, validated, and turned into theme CSS", () => {
  const storage = fakeStorage();
  const { el } = panel("en", { localStorage: storage });
  assert.equal(el.prefs.size, "normal");
  assert.ok(el.themeCss().includes("--hk-fs:1.1;") && !el.themeCss().includes("--hk-surface")); // standard + automatic follows Home Assistant
  el.setPref("size", "large");
  el.setPref("mode", "dark");
  el.setPref("scheme", "housekeeper");
  el.setPref("pageSize", "50");
  const css = el.themeCss();
  assert.ok(css.includes("--hk-fs:1.25") && css.includes("color-scheme:dark") && css.includes("--hk-blue:#4fc3ae"));
  assert.equal(el.pageSize, 50);
  const saved = JSON.parse(storage.store["ha_housekeeper.prefs"]);
  assert.equal(saved.scheme, "housekeeper");
  el.setPref("scheme", "midnight");
  assert.ok(el.themeCss().includes("--hk-blue:#5aa9ff"));
  assert.equal(saved.pageSize, 50);
  // a fresh panel reads them back; invalid values fall back to defaults
  assert.equal(panel("en", { localStorage: storage }).el.prefs.mode, "dark");
  const broken = panel("en", { localStorage: fakeStorage({ "ha_housekeeper.prefs": JSON.stringify({ size: "huge", mode: "x", scheme: "neon", pageSize: 7, startView: "nope", graphMode: "cube" }) }) }).el;
  assert.equal(JSON.stringify(broken.prefs), JSON.stringify({ size: "normal", mode: "auto", scheme: "standard", density: "normal", motion: "auto", pageSize: 20, startView: "overview", graphMode: "list", language: "auto", view: "full", details: true, viewAsked: true, moreUses: 0 }));
});

test("the start view preference applies unless a deep link says otherwise", () => {
  const win = search => ({ location: { search, pathname: "/ha-housekeeper" }, dispatchEvent() {}, history: {} });
  const a = panel("en", { window: win("") }).el;
  a.prefs = { ...a.prefs, startView: "batteries" };
  a.applyUrl();
  assert.equal(a.view, "batteries");
  const b = panel("en", { window: win("?view=inventory") }).el;
  b.prefs = { ...b.prefs, startView: "batteries" };
  b.applyUrl();
  assert.equal(b.view, "inventory");
});

test("preferences sync with the Home Assistant user profile", async () => {
  const calls = [];
  const stored = { size: "large", mode: "dark", scheme: "modern", density: "compact", motion: "reduced", pageSize: 50, startView: "batteries" };
  const { el } = panel("en", { localStorage: fakeStorage() });
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type === "frontend/get_user_data" ? { value: stored } : null; } };
  await el.loadUserPrefs();
  assert.equal(el.prefs.size, "large");
  assert.equal(el.prefs.scheme, "modern");
  assert.equal(el.pageSize, 50);
  el.setPref("density", "normal");
  const write = calls.find(c => c.type === "frontend/set_user_data");
  assert.equal(write.key, "ha_housekeeper");
  assert.equal(write.value.density, "normal");
  // a failing or empty profile leaves the local preferences alone
  const { el: other } = panel("en", { localStorage: fakeStorage() });
  other._hass = { language: "en", callWS: async () => { throw new Error("nope"); } };
  await other.loadUserPrefs();
  assert.equal(other.prefs.size, "normal");
});

test("scan settings are validated and sent to the options command", async () => {
  const { el, shadow } = panel("en");
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return { options: {} }; } };
  el.data = { ...DATA, meta: { ...DATA.meta, min_unavailable_days: 7, unused_automation_days: 90, scan_interval_hours: 24, low_battery_percent: 20 } };
  el.view = "settings"; el.settingsTab = "scan";
  el.render();
  assert.ok(shadow.innerHTML.includes('data-opt="scan_interval_hours"') && shadow.innerHTML.includes('value="24"'));
  el.optDraft = { scan_interval_hours: "25" };
  el.render();
  assert.ok(shadow.innerHTML.includes('id="opt-scan_interval_hours" type="number" data-opt="scan_interval_hours" data-saved="24"') && shadow.innerHTML.includes('value="25"') && !/data-opts-save disabled/.test(shadow.innerHTML));
  el.optDraft = {};
  el._btRequested = el._runsRequested = true;
  el.forgetScanViews();
  assert.ok(!el._btRequested && !el._runsRequested);
  const input = (key, value) => ({ dataset: { opt: key }, value });
  el.shadowRoot.querySelectorAll = selector => (selector === "[data-opt]" ? [input("scan_interval_hours", "6"), input("low_battery_percent", "500")] : []);
  await el.saveOptions();
  assert.equal(sent.length, 0);
  assert.ok(el.optionsMessage.includes("allowed range"));
  el.shadowRoot.querySelectorAll = selector => (selector === "[data-opt]" ? [input("scan_interval_hours", "6"), input("low_battery_percent", "15")] : []);
  await el.saveOptions();
  assert.equal(JSON.stringify(sent[0]), JSON.stringify({ type: "ha_housekeeper/set_options", scan_interval_hours: 6, low_battery_percent: 15 }));
  assert.ok(el.optionsMessage.includes("Saved"));
});

test("cleanup view lists candidates, creates a dry-run plan and shows the verdicts", async () => {
  const { el, shadow } = panel("en");
  const ent = (id, status) => ({ object_type: "entity", object_id: id, name: id, status, platform: "x" });
  el.data = { ...DATA, objects: [ent("sensor.old", "orphaned"), ent("sensor.used", "orphaned"), ent("light.fine", "active")], edges: [],
    findings: [
      { rule_id: "entity.state_missing", object_id: "sensor.old", classification: "orphaned", confidence: 0.9, ignored: false },
      { rule_id: "entity.state_missing", object_id: "sensor.used", classification: "orphaned", confidence: 0.9, ignored: false },
      { rule_id: "automation.missing_entity", object_id: "automation.a", classification: "broken_reference", confidence: 0.9, ignored: false },
    ] };
  const calls = [];
  el._hass = { language: "en", callWS: async msg => {
    calls.push(msg);
    if (msg.type === "ha_housekeeper/plan_list") return { plans: [] };
    return { plan_id: "p1", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 2, ok: 1, review: 0, blocked: 1, uses: 1, statistics: 0 },
      actions: [{ kind: "remove_entity", object_id: "sensor.old", name: "Old", verdict: "ok", reasons: [], used_by: [] },
        { kind: "remove_entity", object_id: "sensor.used", name: "Used", verdict: "blocked", reasons: ["used_certain"], used_by: [{ source: "automation:automation.a", relation: "TARGETS", confidence: "certain" }] }] };
  } };
  assert.equal(el.cleanupCandidates().length, 2); // broken references are not entity candidates
  el.view = "cleanup";
  el.render();
  assert.ok(shadow.innerHTML.includes("Candidates (2)") && shadow.innerHTML.includes("Nothing is changed") && shadow.innerHTML.includes("disabled"));
  el.cleanupSel = new Set(["sensor.old", "sensor.used"]);
  await el.createPlan();
  const create = calls.find(c => c.type === "ha_housekeeper/plan_create");
  assert.equal(JSON.stringify(create.actions), JSON.stringify([{ kind: "disable_entity", object_id: "sensor.old" }, { kind: "disable_entity", object_id: "sensor.used" }]));
  el.view = "plan";
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Blocked") && html.includes("Definitely in use"));
  el.view = "journal";
  el.render();
  assert.ok(shadow.innerHTML.includes("2 checked: 1 with no known use, 0 to review, 1 blocked.") && shadow.innerHTML.includes('data-plan-open="p1"')); // journaled
  await el.deletePlan("p1");
  assert.equal(el.plan, null);
});

test("orphaned statistics have their own tab with search, kind filter and energy flag", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [], edges: [], findings: [], orphaned_statistics: [
    { statistic_id: "sensor.old_energy", unit: "kWh", has_sum: true, has_mean: false, in_energy: true },
    { statistic_id: "sensor.old_temp", unit: "°C", has_sum: false, has_mean: true, in_energy: false },
    { statistic_id: "sensor.old_both", unit: null, has_sum: true, has_mean: true, in_energy: false },
  ] };
  el.view = "unreferenced";
  el.unrefTab = "statistics";
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("sensor.old_energy") && html.includes("In the Energy dashboard") && html.includes("create a plan"));
  assert.equal((html.match(/>In the Energy dashboard</g) || []).length, 1);
  assert.ok(html.includes("so it cannot be deleted"), "the greyed box says why");
  el.lv.orphanstats.f.kind = "kindMean";
  el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes("sensor.old_temp") && !html.includes("sensor.old_energy"));
  el.lv.orphanstats.q = "nothing";
  el.render();
  assert.ok(shadow.innerHTML.includes("No matches"));
  el.data = { ...el.data, meta: { ...el.data.meta, recorder_available: false }, orphaned_statistics: [] };
  el.lv.orphanstats = undefined;
  el.render();
  assert.ok(shadow.innerHTML.includes("recorder is not available"));
});

test("orphaned statistics show their last entry and sort by it, oldest or newest first", async () => {
  const calls = [];
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const day = 86400, now = Date.now() / 1000;
  el._hass = { language: "en", callWS: async msg => { calls.push(msg.type); return { available: true, busy: false, last: { "sensor.a": now - 40 * day, "sensor.b": now - 3 * day, "sensor.c": null } }; } };
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [], edges: [], findings: [], orphaned_statistics: ["a", "b", "c"].map(n => ({ statistic_id: `sensor.${n}`, unit: "%", has_sum: false, has_mean: true, in_energy: false })) };
  el.view = "unreferenced"; el.unrefTab = "statistics";
  el.render();
  const loading = el.loadOrphanLast();
  assert.ok(shadow.innerHTML.includes("…</span>"), "the column says it is loading");
  await loading;
  assert.deepEqual(calls, ["ha_housekeeper/statistics_last"]);
  const order = () => [...shadow.innerHTML.matchAll(/<strong class="cut">(sensor\.[abc])<\/strong>/g)].map(m => m[1]);
  el.lv.orphanstats.sort = "last"; el.lv.orphanstats.dir = "desc";
  el.render();
  assert.deepEqual(order(), ["sensor.b", "sensor.a", "sensor.c"]); // newest first, no entry last
  assert.ok(shadow.innerHTML.includes("Last entry") && shadow.innerHTML.includes("no entry found") && shadow.innerHTML.includes("days ago"));
  el.lv.orphanstats.dir = "asc";
  el.render();
  assert.deepEqual(order(), ["sensor.a", "sensor.b", "sensor.c"]); // oldest first, no entry still last
  // A busy recorder shows a note and is not asked in a loop; opening the tab again retries.
  el._hass.callWS = async msg => { calls.push(msg.type); return { available: true, busy: true, last: {} }; };
  await el.loadOrphanLast();
  assert.ok(shadow.innerHTML.includes("Recorder busy"));
  const before = calls.length;
  el.render();
  assert.equal(calls.length, before);
  el.retryOrphanLast();
  assert.equal(el._orphanLastRequested, false);
});

test("unused entities are a table with columns that sort and filters for domain, area and integration", () => {
  const { el, shadow } = panel("en");
  const day = 864e5, iso = ms => new Date(Date.now() - ms).toISOString();
  const ent = (id, extra = {}) => ({ object_type: "entity", object_id: id, name: id, status: "active", platform: "hue", device_id: null, area_id: null, ...extra });
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, edges: [], findings: [], orphaned_statistics: [], objects: [
    { object_type: "area", object_id: "kitchen", name: "Kitchen", status: "active" },
    ent("light.a", { platform: "hue", area_id: "kitchen", last_changed: iso(3 * day), last_reported: iso(60000), status_since: iso(10 * day), has_statistics: true }),
    ent("sensor.b", { platform: "zha", last_changed: iso(30 * day), last_reported: iso(2 * day) }),
    ent("switch.c", { platform: "hue" }),
  ] };
  el.view = "unreferenced"; el.unrefTab = "entities";
  el.render();
  let html = shadow.innerHTML;
  for (const head of ["Name", "Domain", "Device", "Area", "Integration", "Last change", "Last report", "Observed", "Statistics"]) assert.ok(html.includes(`>${head}`), head);
  assert.ok(html.includes('class="sortgroup table-sort"') && html.includes('data-lsort="unreferenced|id|asc"'), "the mobile sort control keeps ID sorting available in the desktop table header");
  assert.ok(html.includes("data-lsort=\"unreferenced|changed|desc\"") && html.includes('aria-sort="ascending"'));
  assert.ok(html.includes("3 days ago") && html.includes("30 days ago") && html.includes("Kitchen"));
  const order = () => [...shadow.innerHTML.matchAll(/<span class="id cut[^"]*"[^>]*>([a-z_.]+)<\/span>/g)].map(m => m[1]);
  assert.equal(JSON.stringify(order()), JSON.stringify(["light.a", "sensor.b", "switch.c"]));
  el.lv.unreferenced.sort = "changed"; el.lv.unreferenced.dir = "desc"; el.render();
  assert.equal(JSON.stringify(order()), JSON.stringify(["light.a", "sensor.b", "switch.c"]), "newest first, unknown last");
  el.lv.unreferenced.dir = "asc"; el.render();
  assert.equal(JSON.stringify(order()), JSON.stringify(["sensor.b", "light.a", "switch.c"]), "oldest first, unknown still last");
  el.lv.unreferenced.f.platform = "zha"; el.render();
  assert.equal(JSON.stringify(order()), JSON.stringify(["sensor.b"]));
  el.lv.unreferenced.f.platform = ""; el.lv.unreferenced.q = "kitchen"; el.render();
  assert.equal(JSON.stringify(order()), JSON.stringify(["light.a"]), "the search covers the area");
  assert.ok(shadow.innerHTML.includes("data-object=\"entity:light.a\""), "a row opens the entity");
});

test("orphaned statistics are a table that filters by unit and by the age of the last entry", () => {
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const now = Date.now() / 1000, day = 86400;
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [], edges: [], findings: [], orphaned_statistics: [
    { statistic_id: "sensor.new", unit: "kWh", has_sum: true, has_mean: false, in_energy: false },
    { statistic_id: "sensor.old", unit: "°C", has_sum: false, has_mean: true, in_energy: false },
    { statistic_id: "sensor.dead", unit: "°C", has_sum: false, has_mean: true, in_energy: false },
  ] };
  el.orphanLast = { available: true, busy: false, last: { "sensor.new": now - 5 * day, "sensor.old": now - 400 * day, "sensor.dead": now - 900 * day } };
  el._orphanLastRequested = true;
  el.view = "unreferenced"; el.unrefTab = "statistics"; el.render();
  const ids = () => [...shadow.innerHTML.matchAll(/<strong class="cut">(sensor\.[a-z]+)<\/strong>/g)].map(m => m[1]);
  let html = shadow.innerHTML;
  for (const head of ["Statistic ID", "Kind", "Unit", "Last entry", "Energy dashboard"]) assert.ok(html.includes(`>${head}`), head);
  assert.equal(JSON.stringify(ids()), JSON.stringify(["sensor.dead", "sensor.new", "sensor.old"]));
  el.lv.orphanstats.f.age = "365"; el.render();
  assert.equal(JSON.stringify(ids()), JSON.stringify(["sensor.dead", "sensor.old"]), "older than a year");
  el.lv.orphanstats.f.age = "730"; el.render();
  assert.equal(JSON.stringify(ids()), JSON.stringify(["sensor.dead"]));
  el.lv.orphanstats.f.age = ""; el.lv.orphanstats.f.unit = "kWh"; el.render();
  assert.equal(JSON.stringify(ids()), JSON.stringify(["sensor.new"]));
  assert.ok(!shadow.innerHTML.includes('data-object="'), "statistics rows do not open anything");
});

test("changes can be searched and filtered by object type", () => {
  const { el, shadow } = panel("en");
  const part = items => ({ total: items.length, items });
  el.compare = { available: true, baseline_at: "2026-10-06T10:00:00+00:00", scanned_at: "2026-10-07T10:00:00+00:00", baselines: [],
    status_changes: part([]), new_findings: part([]), resolved_findings: part([]), removed_objects: part([]),
    new_objects: part([{ object_type: "entity", object_id: "light.kitchen", name: "Kitchen", status: "active" }, { object_type: "automation", object_id: "automation.night", name: "Night", status: "active" }]) };
  el.view = "changes";
  el.render();
  assert.ok(shadow.innerHTML.includes("light.kitchen") && shadow.innerHTML.includes("automation.night") && shadow.innerHTML.includes('data-lq="changes"'));
  el.lv.changes.f.type = "automation";
  el.render();
  assert.ok(!shadow.innerHTML.includes("light.kitchen") && shadow.innerHTML.includes("automation.night"));
  el.lv.changes.f.type = "";
  el.lv.changes.q = "kitch";
  el.render();
  assert.ok(shadow.innerHTML.includes("light.kitchen") && !shadow.innerHTML.includes("automation.night"));
  assert.ok(!shadow.innerHTML.includes("data-ls="));
});

test("a new scan makes the views computed from the last one load again", async () => {
  const { el } = panel("en", { setTimeout: () => 0, window: { location: { search: "", pathname: "/ha-housekeeper" }, dispatchEvent() {}, history: {}, setInterval: () => 0, clearInterval() {}, clearTimeout() {}, setTimeout: () => 0 } });
  const answers = { "ha_housekeeper/scan": { meta: { scanned_at: "b" }, findings: [], objects: [] } };
  el._hass = { language: "en", callWS: async msg => answers[msg.type] || {} };
  el.data = { meta: { scanned_at: "a" }, findings: [], objects: [] };
  el.view = "cleanup";
  el._policiesRequested = el._exposureRequested = el._qualityRequested = el._blueprintsRequested = true;
  await el.load(true);
  assert.ok(!el._policiesRequested && !el._exposureRequested && !el._qualityRequested && !el._blueprintsRequested);
  el._policiesRequested = true;
  await el.load(true);
  assert.ok(el._policiesRequested, "the same scan again changes nothing");
});

test("policies: rules switch, violations list with hide buttons, hidden ones are folded away", async () => {
  const calls = [];
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const item = (id, ignored = false, by = null) => ({ object_type: "entity", object_id: id, name: id, key: `policy.entity_area|${id}|`, ignored, by });
  el.folds = { polg_names: true, polg_autos: true, polg_helpers: true, polg_recorder: true, polg_security: true }; el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { available: true, enabled: 1, violations: 2, rules: [
    { id: "entity_area", enabled: true, count: 2, ignored: 2, items: [item("light.a"), item("light.b"), item("light.c", true, "user"), item("light.d", true, "label")] },
    { id: "device_area", enabled: false, count: 0, ignored: 0, items: [] }] }; } };
  el.view = "policies";
  el.render();
  assert.ok(shadow.innerHTML.includes("Checking rules"));
  await el.loadPolicies();
  let html = shadow.innerHTML;
  assert.ok(html.includes("Entity without an area") && html.includes("light.a") && html.includes("light.b") && !html.includes("light.c"), "hidden ones are folded away");
  assert.ok(html.includes("2 left out") && html.includes("Show left out"));
  el.viewTab = { policies: "rules" }; el.render(); html = shadow.innerHTML;
  assert.ok(html.includes("2 violations") && html.includes("Device without an area") && html.includes(">off<"));
  assert.equal((html.match(/data-policy-toggle=/g) || []).length, 2);
  assert.ok(/data-policy-toggle="entity_area"[^>]*checked/.test(html) && !/data-policy-toggle="device_area"[^>]*checked/.test(html));
  el.viewTab = {}; el.policyShowHidden = true; el.render(); html = shadow.innerHTML;
  assert.ok(html.includes("light.c") && html.includes("left out by label") && html.includes(">Check again<"));
  assert.equal((html.match(/data-policy-ignore=/g) || []).length, 1, "only the user's own decision can be undone");
  assert.equal((html.match(/data-polex-open=/g) || []).length, 2, "a row offers its fix and leaving out in its menu");
  assert.ok(html.includes("</ha-icon>Assign area<"));
  el.polOpen = ["policy.entity_area|light.a|", "policy.entity_area|light.b|"]; el.render(); html = shadow.innerHTML;
  assert.equal((html.match(/data-polex-open=/g) || []).length, 2, "folded open: the others ask what to do; the label hides one");
  await el.changePolicy({ type: "ha_housekeeper/set_policy", rule: "device_area", enabled: true });
  assert.equal(JSON.stringify(calls.map(c => c.type)), JSON.stringify(["ha_housekeeper/policies", "ha_housekeeper/set_policy", "ha_housekeeper/policies"]));
  el.policies = { available: true, enabled: 0, violations: 0, rules: [{ id: "entity_area", enabled: false, count: 0, ignored: 0, items: [] }] };
  el.render();
  assert.ok(shadow.innerHTML.includes("Recommended start"));
});

test("a setting of a rule that is not saved says so and keeps what was typed; a rule that waits is not fine", async () => {
  const calls = [];
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const rule = (id, extra = {}) => ({ id, enabled: true, count: 0, ignored: 0, items: [], ...extra });
  const limits = { automation_triggers: { value: 10, min: 2, max: 100 }, user_inactive: { value: 90, min: 1, max: 90 } };
  const answer = { available: true, enabled: 2, violations: 1, limits, rules: [rule("automation_triggers"), rule("state_rate", { pending: true }), rule("user_inactive", { enabled: false }), rule("entity_area", { count: 1, items: [{ object_type: "entity", object_id: "light.a", name: "A", key: "k" }] })] };
  let fail = false;
  el.folds = { polg_names: true, polg_autos: true, polg_helpers: true, polg_recorder: true, polg_security: true }; el._hass = { language: "en", callWS: async msg => { calls.push(msg.type); if (fail) throw { message: "disk full" }; return msg.type.endsWith("/policies") ? answer : {}; } };
  el.policies = { ...answer, rules: answer.rules.map(r => ({ ...r, count: 0, items: [] })) };
  el._policiesRequested = true; el.view = "policies"; el.render();
  assert.ok(shadow.innerHTML.includes("waits for numbers") && shadow.innerHTML.includes('data-jump="recorder" data-jump-tab="load"'));
  assert.ok(shadow.innerHTML.includes('id="polLimit-user_inactive"'), "the page of persons uses this limit, so it can be set while the rule is off");
  el.polDrafts = { automation_triggers: "999" };
  await el.setPolicyLimit("999", "automation_triggers");
  assert.ok(!calls.length && shadow.innerHTML.includes("from 2 to 100") && shadow.innerHTML.includes('value="999"'));
  fail = true; await el.setPolicyLimit("50", "automation_triggers");
  assert.ok(shadow.innerHTML.includes("disk full") && shadow.innerHTML.includes("data-policy-toggle"));
  fail = false; await el.changePolicy({ type: "ha_housekeeper/set_policy", rule: "entity_area", enabled: true }, "entity_area");
  assert.ok(shadow.innerHTML.includes("data-policy-toggle") && shadow.innerHTML.includes("1 violation") && shadow.innerHTML.includes('value="50"'), "stays on the rules, with what was typed");
});

test("the rules stand in groups, say what they would find and start with a recommended set", async () => {
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const server = fs.readFileSync(new URL("../custom_components/ha_housekeeper/policies.py", import.meta.url), "utf8");
  const ids = [...server.slice(server.indexOf("RULES = ("), server.indexOf("# Rules that conclude")).matchAll(/"(\w+)"/g)].map(m => m[1]);
  const rules = ids.map(id => ({ id, enabled: false, count: 0, ignored: 0, items: [] }));
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type.endsWith("/set_policies") ? { changed: msg.rules } : { available: true, rules, limits: {}, prefixes: {} }; } };
  el.policies = { available: true, rules, limits: {}, prefixes: {} };
  el.polPreview = { entity_area: { count: 7, items: [{ object_type: "entity", object_id: "light.a", name: "Lamp" }] }, device_area: { count: 0, items: [] }, state_rate: { pending: true } };
  el._policiesRequested = true; el.view = "policies"; el.polWould = "entity_area"; el.render();
  assert.equal((shadow.innerHTML.match(/data-fold="polg_/g) || []).length, 7, "every rule has a group: none is left for the rest");
  assert.ok(!shadow.innerHTML.includes("data-policy-toggle"), "the groups start closed");
  el.lv.polrules.f = { state: "off" }; el.render();
  const listed = [...shadow.innerHTML.matchAll(/data-policy-toggle="(\w+)"/g)].map(m => m[1]);
  assert.equal(listed.slice().sort().join(), ids.slice().sort().join(), "each once");
  assert.ok(shadow.innerHTML.includes("off · would find 7") && shadow.innerHTML.includes("light.a") && shadow.innerHTML.includes("and 6 more") && shadow.innerHTML.includes("off · would find nothing"));
  rules.find(r => r.id === "hacs_archived").enabled = true; el.render();
  assert.ok(shadow.innerHTML.includes("data-pol-start-go"), "a rule that is on from the start does not end the recommended start");
  el.polStartOff = new Set(["helper_cycle"]);
  await el.polStart();
  const sent = calls.find(c => c.type.endsWith("/set_policies"));
  assert.ok(sent.enabled && sent.rules.length === 2 && !sent.rules.includes("helper_cycle") && sent.rules.every(id => ids.includes(id)));
});

test("policies, second stage: duplicate names, labels and the naming scheme with its prefix editor", async () => {
  const calls = [];
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const it = (id, extra = {}) => ({ object_type: "entity", object_id: id, name: id, key: `k|${id}`, ignored: false, by: null, ...extra });
  let answer;
  el.folds = { polg_names: true, polg_autos: true, polg_helpers: true, polg_recorder: true, polg_security: true }; el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type.endsWith("/policies") ? answer : {}; } };
  el.policies = answer = { available: true, enabled: 3, violations: 4, prefixes: { sensor: "wz_" }, rules: [
    { id: "duplicate_name", enabled: true, count: 2, ignored: 0, items: [it("light.k1", { also: ["light.k2"] }), it("light.k2", { also: ["light.k1"] })] },
    { id: "automation_label", enabled: true, count: 1, ignored: 0, items: [it("automation.a")] },
    { id: "naming_scheme", enabled: true, count: 1, ignored: 0, items: [it("sensor.temp", { expected: "wz_" })] }] };
  el._policiesRequested = true; el.view = "policies"; el.render();
  const html = shadow.innerHTML;
  for (const text of ["Duplicate display name", "Automation without a label", "Naming scheme", "Same name as: light.k2", "Expects the prefix wz_"]) assert.ok(html.includes(text), text);
  el.viewTab = { policies: "rules" }; el.render();
  assert.ok(shadow.innerHTML.includes("Prefix: wz_"));
  const rulesHtml = shadow.innerHTML;
  assert.equal((rulesHtml.match(/id="polDomain"/g) || []).length, 1, "the prefix editor belongs to the naming scheme only");
  assert.ok(rulesHtml.includes("data-policy-prefix-add") && rulesHtml.includes('data-policy-prefix-remove="sensor"'));
  await el.addPolicyPrefix("  light ", " wz_ ");
  await el.addPolicyPrefix("", "x_"); // incomplete input sends nothing
  await el.removePolicyPrefix("sensor");
  assert.equal(JSON.stringify(calls.filter(c => c.type.endsWith("set_policy_prefix")).map(c => [c.domain, c.prefix])), JSON.stringify([["light", "wz_"], ["sensor", ""]]));
});

test("an overdue scan is an item in the to-do list of the overview", () => {
  const { el } = panel("en");
  const meta = scanned => ({ ...DATA.meta, scanned_at: scanned, scan_interval_hours: 24 });
  el.data = { ...DATA, meta: meta(new Date().toISOString()) };
  assert.equal(el.staleScan(), null);
  el.data = { ...DATA, meta: meta(new Date(Date.now() - 80 * 3.6e6).toISOString()) };
  assert.equal(el.staleScan().hours, 80);
  assert.ok(el.todoItems().find(i => i.key === "stale").text.includes("scans every 24 hours"));
  el.data = { ...DATA, meta: { ...meta(new Date(Date.now() - 80 * 3.6e6).toISOString()), scan_interval_hours: 0 } };
  assert.equal(el.staleScan(), null); // manual scans: only after a week
  el.data = { ...DATA, meta: { ...meta(new Date(Date.now() - 9 * 24 * 3.6e6).toISOString()), scan_interval_hours: 0 } };
  assert.ok(el.todoItems().find(i => i.key === "stale").text.includes("9 days old"));
});

test("the journal lists short entries and opening one fetches the plan", async () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  el.view = "cleanup";
  el.journal = [{ plan_id: "p9", created_at: "2026-10-07T10:00:00+00:00", status: "verified", executed: true, run: true, summary: { total: 1, ok: 1, review: 0, blocked: 0 } }];
  el.plan = null;
  el.view = "journal";
  el.render();
  assert.ok(shadow.innerHTML.includes('data-plan-open="p9"'));
  assert.ok(!shadow.innerHTML.includes("file copy was dropped"));
  el.journal = [{ ...el.journal[0], file_snapshot_dropped: true }];
  el.render();
  assert.ok(shadow.innerHTML.includes("file copy was dropped"));
  const asked = [];
  el._hass = { language: "en", callWS: async msg => { asked.push(msg); return { plan_id: "p9", created_at: "2026-10-07T10:00:00+00:00", status: "verified", executed: true, summary: { total: 1, ok: 1, review: 0, blocked: 0 },
    actions: [{ kind: "disable_entity", object_id: "sensor.a", name: "A", verdict: "ok", executable: true, reasons: [], used_by: [], result: { state: "done" } }] }; } };
  await el.openPlan("p9");
  assert.equal(JSON.stringify(asked), JSON.stringify([{ type: "ha_housekeeper/plan_detail", plan_id: "p9" }]));
  assert.equal(el.plan.plan_id, "p9");
  assert.ok(shadow.innerHTML.includes("sensor.a"));
});

test("navigation marks the current page and progress is announced to screen readers", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA };
  el.view = "findingsNav";
  el.render();
  let html = shadow.innerHTML;
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  assert.ok(/data-view="findingsNav"\s+aria-current="page"/.test(html));
  assert.ok(html.includes('role="status" aria-live="polite"'));
  assert.ok(!/aria-live="polite">[^<]/.test(html), "silent while idle");
  el.view = "settings";
  el.render();
  assert.ok(/data-view="settings"\s+aria-current="page"/.test(shadow.innerHTML));
  el.view = "cleanup";
  el.plan = { status: "running", actions: [] };
  el.planProgress = { done: 2, total: 5, phase: "execute" };
  assert.ok(el.liveStatus().includes("2") && el.liveStatus().includes("5"));
  el.plan = { status: "backup", actions: [] };
  assert.equal(el.liveStatus(), el.t("backupRunning"));
  el.plan = null; el.busy = true; el.scanStatus = { running: true, progress: 40 };
  assert.ok(el.liveStatus().includes("40%"));
  assert.ok(shadow.innerHTML.includes(":focus-visible") || el.styles().includes(":focus-visible"), "visible focus style");
  assert.ok(el.styles().includes(".sr-only{"));
});

test("the scan button is disabled while a plan runs", () => {
  const { el } = panel("en");
  el.data = { ...DATA };
  const disabled = () => /data-action="scan"\s+disabled/.test(el.heading());
  el.plan = null;
  assert.equal(disabled(), false);
  for (const status of ["backup", "running"]) { el.plan = { status }; assert.equal(disabled(), true, status); }
  el.plan = { status: "verified" };
  assert.equal(disabled(), false);
  assert.ok(el.t("err_cleanup_busy").includes("plan is running"));
});

test("a refusal of the backend is shown in the language of the panel", () => {
  const refusal = (code, message) => Object.assign(new Error(message), { code });
  for (const lang of ["de", "en"]) {
    const { el } = panel(lang);
    assert.equal(el.errText(refusal("not_found", "Plan not found")), el.t("err_plan_not_found"));
    assert.equal(el.errText(refusal("days_required", "Putting a finding off needs days")), el.t("err_days_required"));
    assert.equal(el.errText(refusal("scan_failed", "ValueError: boom")), el.t("err_failed", { detail: "boom" }));
    assert.equal(el.errText(refusal("other", "Something new")), "Something new");
  }
  assert.notEqual(panel("de").el.errText(refusal("not_found", "Plan not found")), panel("en").el.errText(refusal("not_found", "Plan not found")));
});

test("preliminary data during the Home Assistant start shows a banner on every page", () => {
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, preliminary: false } };
  assert.equal(el.warmupBanner(), "");
  assert.ok(!el.heading().includes("is starting"));
  el.data = { ...DATA, meta: { ...DATA.meta, preliminary: true, warmup_seconds_left: 120 } };
  assert.ok(el.warmupBanner().includes("is starting"));
  assert.ok(el.heading().includes("is starting")); // part of the page heading, so on every view
});

test("the start banner names the step and counts the warm-up down", () => {
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, preliminary: true } };
  el._warm = { booting: true, known: true };
  assert.ok(el.warmupBanner().includes("Home Assistant starts") && el.warmupBanner().includes("still loading"));
  el._warm = { until: Date.now() + 125000, known: true, done: 38, total: 41, pending: 3, names: ["Shelly", "HACS"] };
  let html = el.warmupBanner();
  assert.ok(html.includes("38 of 41 integrations loaded") && html.includes("2:0") && html.includes("Shelly") && html.includes("+1"));
  el._warm = { until: Date.now() + 45000, settling: true, known: true, done: 41, total: 41, pending: 0 };
  assert.ok(el.warmupBanner().includes("Safety buffer"));
  el._warm = { until: Date.now() + 45000, settling: true, known: true, done: 41, total: 41, pending: 1, names: ["Shelly"] };
  assert.ok(el.warmupBanner().includes("Shelly is reloading briefly"));
  el._warm = { until: Date.now() - 1000, known: true };
  el.scanStatus = { running: true, progress: 40, phase: "devices" };
  html = el.warmupBanner();
  assert.ok(html.includes("Devices and entities") && html.includes("2/4") && html.includes("40 %"));
  el._warm = { until: Date.now() + 290000, known: false }; // the figures of an old scan are not shown
  html = el.warmupBanner();
  assert.ok(html.includes("Asking for the state") && !html.includes("4:5"));
});

test("the recorder load header shows rows, entities and events as figures and names what was left out", () => {
  const { el } = panel("en");
  el.data = { ...DATA }; el._stormsRequested = 1; el._exposureRequested = true;
  el.storms = { ...STORMS, window_days: 7, per_day: 58857, excluded: { ignored: 2, disabled: 0, permanent: 1 } };
  const html = el.stormsView();
  assert.ok(html.includes("in the last 7 days") && html.includes("a day") && html.includes("have written") && html.includes("in the events table"));
  assert.ok(html.includes("2 hidden") && html.includes("1 down all the time") && !html.includes("0 disabled"));
  el.storms = { ...STORMS, excluded: {} };
  assert.ok(el.stormsView().includes("in the last 24 hours") && !el.stormsView().includes('class="exchips"'));
  el.viewTab = { recload: "shares" };
  assert.ok(el.stormsView().includes('data-lsort="stormshares|load|desc"') && el.stormsView().includes("41.5 %"), "the integration shares are a table with the load share");
  el.viewTab = { recload: "events" };
  assert.ok(el.stormsView().includes('data-lsort="stormevents|count|desc"') && el.stormsView().includes("state_changed"), "the events are a table with count and share");
});

test("a dry-run plan is confirmed, typed, executed with progress, and can be undone", async () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", status: "orphaned" }, { object_type: "entity", object_id: "sensor.b", name: "B", status: "orphaned" }], edges: [], findings: [] };
  const action = (id, verdict, extra = {}) => ({ kind: "disable_entity", object_id: id, name: id, verdict, executable: verdict !== "blocked", reasons: [], used_by: [], ...extra });
  const base = { plan_id: "p1", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 2, ok: 1, review: 1, blocked: 0 },
    actions: [action("sensor.a", "ok"), action("sensor.b", "review", { reasons: ["has_statistics"] })] };
  el.plan = base;
  el.view = "plan";
  const sent = [];
  let current = base;
  el._hass = { language: "en", callWS: async msg => {
    sent.push(msg);
    if (msg.type === "ha_housekeeper/plan_list") return { plans: [current] };
    if (msg.type === "ha_housekeeper/plan_confirm") return { plan_id: "p1", token: "tok", expires_at: "x", execute: msg.acknowledged.length ? ["sensor.a", "sensor.b"] : ["sensor.a"], needs_acknowledgement: msg.acknowledged.length ? [] : ["sensor.b"], skipped: [] };
    if (msg.type === "ha_housekeeper/plan_execute") return { started: true };
    if (msg.type === "ha_housekeeper/plan_cancel") return { cancelling: true };
    if (msg.type === "ha_housekeeper/plan_status") return { progress: { running: false, done: 1, total: 1 }, plan: current };
    if (msg.type === "ha_housekeeper/plan_undo") { current = { ...current, status: "undone" }; return { results: [{ object_id: "sensor.a", outcome: "undone" }], status: "undone" }; }
    if (msg.type === "ha_housekeeper/scan" || msg.type === "ha_housekeeper/inventory") return el.data;
    return {};
  } };
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("data-plan-confirm") && html.includes("data-plan-discard>Discard plan") && !html.includes('data-ack-all') && !html.includes("data-plan-execute"));
  assert.ok(shadow.innerHTML.includes("2 entities will be disabled") && shadow.innerHTML.includes('data-count="2"'), "the preview already names what runs");
  await el.confirmPlan();
  const confirm = sent.find(m => m.type === "ha_housekeeper/plan_confirm");
  assert.equal(JSON.stringify(confirm.acknowledged), JSON.stringify(["sensor.b"]), "the dialog is the acknowledgement: every step to review is sent");
  el.render();
  html = shadow.innerHTML;
  assert.ok(!html.includes("data-confirm-word") && !html.includes("data-plan-execute"), "one step: no second screen and no word to type");
  current = { ...base, status: "verified", executed: true, run: { started_at: "x" }, verification: { ok: true, checks: [{ check: "disabled", object_id: "sensor.a", ok: true }, { check: "no_new_broken_references", ok: true }] },
    actions: [action("sensor.a", "ok", { result: { state: "done" } }), action("sensor.b", "review", { result: { state: "not_run", reason: "entity_changed" } })] };
  await el.executePlan();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.find(m => m.type === "ha_housekeeper/plan_execute").token, "tok");
  el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes("Executed and verified") && html.includes("Disabled") && html.includes("changed after the preview") && html.includes("data-undo-all") && html.includes('data-undo-one="sensor.a"'));
  assert.ok(html.includes("✓ Entity is disabled") && !html.includes("data-plan-delete"));
  // Deleted statistics come back only from the backup: no undo buttons for them, undo stays for the rest.
  current = { ...current, actions: [action("sensor.old", "ok", { kind: "purge_statistics", result: { state: "done" } })] };
  el.plan = current;
  el.render();
  assert.ok(shadow.innerHTML.includes("sensor.old") && !shadow.innerHTML.includes("data-undo-all") && !shadow.innerHTML.includes('data-undo-one="sensor.old"'));
  await el.undoPlan();
  assert.ok(el.undoMessage.includes("sensor.a: enabled again"));
  assert.equal(el.plan.status, "undone");
});

test("a blocked removal cannot be confirmed; a ready one asks for the removal word and mentions the backup", async () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  const plan = (executable, reasons) => ({ plan_id: "p2", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 1, ok: executable ? 1 : 0, review: 0, blocked: executable ? 0 : 1 },
    actions: [{ kind: "remove_entity", object_id: "sensor.a", name: "A", verdict: executable ? "ok" : "blocked", executable, reasons, quarantine_days_left: 6, used_by: [] }] });
  el.view = "plan";
  el.journal = [];
  el.plan = plan(false, ["quarantine_too_short"]);
  el.render();
  assert.ok(!shadow.innerHTML.includes("data-plan-confirm") && shadow.innerHTML.includes("Nothing to run") && shadow.innerHTML.includes("The entry is blocked") && !shadow.innerHTML.includes('class="wz"') && shadow.innerHTML.includes("quarantine is still too short. (6 days to go)"));
  el.plan = plan(false, ["nothing_found"]);
  el.render();
  assert.ok(shadow.innerHTML.includes("Nothing to change") && !shadow.innerHTML.includes("Nothing to run") && !shadow.innerHTML.includes(">Blocked<"));
  el.plan = plan(true, []);
  el._hass = { language: "en", callWS: async () => ({ plan_id: "p2", token: "t", expires_at: "x", execute: ["sensor.a"], removals: ["sensor.a"], needs_acknowledgement: [], skipped: [] }) };
  el.render();
  assert.ok(shadow.innerHTML.includes("data-plan-confirm") && shadow.innerHTML.includes('data-risky="true"'));
  assert.ok(!shadow.innerHTML.includes("data-confirm-word") && shadow.innerHTML.includes("A backup is made first"));
});

test("removal candidates are the quarantined entities and wait for the quarantine period", () => {
  const { el, shadow } = panel("en");
  const ago = n => new Date(Date.now() - n * 864e5 - 3600e3).toISOString();
  const item = id => ({ object_type: "entity", object_id: id, name: id, status: "disabled" });
  el.data = { ...DATA, meta: { ...DATA.meta, quarantine_days: 14 }, objects: [item("sensor.old"), item("sensor.new")], edges: [], findings: [],
    quarantine: [{ object_id: "sensor.old", plan_id: "p", since: ago(20) }, { object_id: "sensor.new", plan_id: "p", since: ago(2) }] };
  el.journal = [];
  el.view = "cleanup"; el.viewTab = { cleanup: "quarantine" };
  el.cleanupKind = "remove_entity";
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Candidates (2)") && html.includes("Ready") && html.includes("12 days to go") && html.includes("Removal is possible only after 14 days"));
  assert.ok(/data-sel="sensor.new"[^>]*disabled/.test(html) && !/data-sel="sensor.old"[^>]*disabled/.test(html));
  assert.equal(JSON.stringify(el._cleanupVisible), JSON.stringify(["sensor.old"]));
  assert.ok(html.includes('<input type="checkbox" class="selbox" data-sel-page') && html.includes("<table") && html.includes('data-lsort="cleanup|status|asc"'), "candidates are a table with a page box in its head");
  el.cleanupSel.add("sensor.old");
  el.render();
  assert.ok(/data-sel-page checked/.test(shadow.innerHTML), "the page box is checked once every pickable row is");
  el.cleanupSel.clear();
  el.lv.cleanup.f.readiness = "waiting";
  el.render();
  assert.ok(shadow.innerHTML.includes("sensor.new") && !shadow.innerHTML.includes('data-sel="sensor.old"'));
});

test("the served panel file is built from panel-src and up to date", () => {
  assert.equal(fs.readFileSync(SOURCE, "utf8"), buildPanel(), "run: node scripts/build_panel.mjs");
});

const stepCData = () => {
  const ago = n => new Date(Date.now() - n * 864e5 - 3600e3).toISOString();
  const entity = (id, status, device_id) => ({ object_type: "entity", object_id: id, name: id, status, device_id });
  const device = (id, name, status = "active", extra = {}) => ({ object_type: "device", object_id: id, name, status, manufacturer: "Acme", model: "X1", ...extra });
  return { ago, data: { ...DATA, meta: { ...DATA.meta, quarantine_days: 14 }, findings: [], edges: [{ source: "automation:automation.heat", target: "entity:sensor.old", relation: "TRIGGERS_ON", confidence: "certain" }],
    objects: [device("d-dead", "Dead lamp"), device("d-live", "Live lamp"), device("d-q", "Quarantined plug", "disabled"), entity("light.dead", "orphaned", "d-dead"), entity("light.live", "active", "d-live"),
      entity("sensor.old", "unavailable"), entity("sensor.new", "active")],
    quarantine: [{ object_type: "device", object_id: "d-q", plan_id: "p", since: ago(20) }],
    recurring_devices: [{ device_id: "d-dead", name: "Dead lamp", forgotten_at: ago(3), plan_id: "p", domains: ["hue"] }] } };
};

test("device candidates are the devices without working entities; removal lists quarantined devices", () => {
  const { el, shadow } = panel("en");
  const { data } = stepCData();
  el.data = data; el.journal = []; el.view = "cleanup"; el.viewTab = { cleanup: "devices" };
  el.cleanupKind = "disable_device";
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("Candidates (1)") && html.includes('data-sel="d-dead"') && !html.includes('data-sel="d-live"') && !html.includes('data-sel="d-q"'));
  assert.ok(html.includes("1 entity") && html.includes('data-object="device:d-dead"'));
  for (const kind of ["remove_device", "forget_device"]) {
    el.viewTab = { cleanup: "quarantine" }; el.quarantineType = "device"; el.cleanupKind = kind; el.lv.cleanup = undefined; el.render();
    html = shadow.innerHTML;
    assert.ok(html.includes('data-sel="d-q"') && html.includes("Devices in quarantine") && !html.includes('data-sel="d-dead"'), kind);
  }
  for (const value of ["remove_device", "forget_device"]) assert.ok(html.includes(`value="${value}"`));
  assert.ok(!html.includes('value="disable_entity"') && !html.includes('value="disable_device"'));
  assert.ok(!html.includes('value="replace_references"'));
});

test("the replace assistant previews sources and sends the new entity with the plan", async () => {
  const { el, shadow } = panel("en");
  const { data } = stepCData();
  el.data = data; el.journal = []; el.view = "repair"; el.repairTask = "replace_wizard"; el.cleanupKind = "replace_wizard";
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("Replace entities") && html.includes('data-picker="replOld"'));
  assert.ok(/data-plan-create\s+disabled/.test(html));
  el.replOld = "sensor.old"; el.replNew = "sensor.";
  el.render();
  html = shadow.innerHTML;
  const offered = el.pickerResults("replNew").map(o => o.object_id);
  assert.ok(offered.includes("sensor.new") && !offered.includes("light.live") && !/data-plan-create\s+disabled/.test(html));
  el.replNew = "sensor.new";
  const sent = [];
  const plan = { plan_id: "r1", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 1, ok: 0, review: 1, blocked: 0 },
    actions: [{ kind: "replace_references", object_type: "entity", object_id: "sensor.old", target: "sensor.new", name: "sensor.old", verdict: "review", executable: true, reasons: ["config_rewrite", "source_manual"], used_by: [],
      sources: [{ source: "automation:automation.heat", type: "automation", name: "Heating", writable: true, reason: null, change_count: 2, changes: [{ location: "trigger/0/entity_id", from: "sensor.old", to: "sensor.new" }], manual: ["action/0/data/message"] },
        { source: "dashboard:yamlboard", type: "dashboard", name: "yamlboard", writable: false, reason: "yaml_mode", change_count: 0, changes: [], manual: [] }] }] };
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return plan; } };
  await el.createPlan();
  assert.equal(JSON.stringify(sent[0]), JSON.stringify({ type: "ha_housekeeper/plan_create", actions: [{ kind: "replace_references", object_id: "sensor.old", target: "sensor.new" }] }));
  el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes("sensor.old → sensor.new") && html.includes("Heating") && html.includes("2 changes") && html.includes("Trigger 1 · entity_id") && html.includes("<span>sensor.old</span>") && html.includes("<span>sensor.new</span>"));
  assert.ok(html.includes("To do by hand (2)") && html.includes("action/0/data/message") && html.includes("YAML dashboard") && html.includes("Rewrites configuration"));
  assert.equal(el.planWord(plan), "REPLACE");
  assert.ok(el.confirmSummary(plan, 1).startsWith("2 places are switched to the new entity"));
});

test("a plan that removes half of all entities or more warns before it runs", () => {
  const { el } = panel("en");
  const remove = n => Array.from({ length: n }, () => ({ kind: "remove_entity", executable: true, verdict: "ok" }));
  const plan = n => ({ actions: remove(n), summary: { totals: { entity: 120, device: 10 } } });
  el.ack = new Set();
  assert.equal(el.largeRemovalWarning(plan(59)), null);
  assert.ok(el.largeRemovalWarning(plan(66)).title.includes("66 of 120 entities (55 %)"));
  const devices = { actions: [{ kind: "forget_device", executable: true, verdict: "ok" }, { kind: "disable_device", executable: true, verdict: "ok" }], summary: { totals: { entity: 120, device: 2 } } };
  assert.ok(el.largeRemovalWarning(devices).title.includes("1 of 2 devices (50 %)"));
  assert.equal(el.largeRemovalWarning({ actions: [{ kind: "disable_entity", executable: true, verdict: "ok" }], summary: { totals: { entity: 1 } } }), null);
});

test("removing a device asks for the removal word and says that its entities go with it", () => {
  const { el } = panel("en");
  const plan = { actions: [{ kind: "forget_device", executable: true }, { kind: "disable_device", executable: true }] };
  assert.equal(el.planWord(plan), "REMOVE");
  assert.ok(el.confirmSummary(plan, 2).includes("2 devices will be removed together with their entities"));
  const quarantine = { actions: [{ kind: "disable_device", executable: true }] };
  assert.equal(el.planWord(quarantine), "DISABLE");
  assert.ok(el.confirmSummary(quarantine, 3).startsWith("3 devices will be disabled"));
  assert.equal(panel("de").el.planWord({ actions: [{ kind: "replace_references", executable: true }] }), "ERSETZEN");
});

// The detail page is split into tabs; some checks look at several of them.
function detailTabsHtml(el, shadow, ...tabs) {
  return tabs.map(tab => { el.detailTab = tab; el.render(); return shadow.innerHTML; }).join("\n");
}

test("an integration page says which integration it is, where it comes from and how it was set up", () => {
  const { el, shadow } = panel("de");
  const entry = { object_type: "config_entry", object_id: "01K72", name: "Bridge", domain: "hue", integration_name: "Philips Hue", custom: true, integration_dir: "custom_components/hue", integration_version: "1.2.3",
    documentation: "https://example.org/hue", source: "zeroconf", state: "setup_error", error: "Cannot connect", unique_id: "abc", entity_count: 4, device_count: 2, created_at: "2026-09-01T10:00:00+00:00", status: "problem" };
  el.data = { ...DATA, objects: [entry], edges: [], findings: [] };
  el.selected = entry; el.view = "detail"; el.details = new Map();
  const html = detailTabsHtml(el, shadow, "overview", "technical");
  for (const text of ["Philips Hue", "(hue)", "custom_components/hue · v1.2.3", "Automatisch entdeckt (zeroconf)", "Cannot connect", "01K72", "abc", "/config/integrations/integration/hue", 'href="https://example.org/hue"']) assert.ok(html.includes(text), text);
  assert.ok(html.includes("Meldung: Cannot connect"));
});

const propertyData = () => {
  const entry = { object_type: "config_entry", object_id: "ce1", name: "Hue Bridge", domain: "hue", integration_name: "Philips Hue", status: "active", state: "loaded" };
  const device = { object_type: "device", object_id: "dev1", name: "Küchenlampe", original_name: "Hue color lamp", manufacturer: "Signify", model: "LCT015", model_id: "9290", serial_number: "SN1", sw_version: "1.88", hw_version: "2", entry_type: null,
    configuration_url: "https://hue.local", area_id: "kitchen", via_device_id: "hub", config_entry_ids: ["ce1"], labels: ["lbl"], identifiers: ["hue:abc"], connections: ["mac:aa:bb"], status: "active", entity_count: 1, created_at: "2026-09-01T10:00:00+00:00" };
  const hub = { object_type: "device", object_id: "hub", name: "Hue Hub", status: "active", config_entry_ids: ["ce1"], labels: [] };
  const entity = { object_type: "entity", object_id: "light.kitchen", name: "Küche", original_name: "Color lamp", unique_id: "u-1", platform: "hue", device_id: "dev1", config_entry_id: "ce1", area_id: null, labels: ["lbl"], aliases: ["Deckenlicht"],
    entity_category: "diagnostic", disabled_by: "user", hidden_by: "integration", icon: "mdi:lamp", status: "active", state: "on", unit: "W", state_class: "measurement", device_class: "light", created_at: "2026-09-01T10:00:00+00:00", last_changed: "2026-10-07T09:00:00+00:00" };
  return { ...DATA, objects: [entry, device, hub, entity, { object_type: "area", object_id: "kitchen", name: "Küche (Raum)", status: "active" }, { object_type: "label", object_id: "lbl", name: "Wichtig", status: "active" }], edges: [], findings: [] };
};

const METER_PLAN = {
  plan_id: "m1", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 1, ok: 0, review: 1, blocked: 0 },
  actions: [{ kind: "migrate_meter", object_type: "entity", object_id: "sensor.meter_old", target: "sensor.meter_new", mode: "both", alt_id: "sensor.meter_old_alt", name: "Old meter", verdict: "review", executable: true,
    reasons: ["stats_write", "id_takeover", "stats_gap"], used_by: [],
    statistics: { import_count: 48, old_first: 1788220800, old_last: 1788390000, switch: 1788480000, offset: 47, unit: "kWh", dropped_overlap: 3, gap_hours: 24,
      preview: { before: [{ start: 1788386400, sum: 46 }, { start: 1788390000, sum: 47 }], after: [{ start: 1788480000, sum: 0, sum_after: 47 }] } } }],
};

test("the meter assistant offers the modes and sends the pair with the plan", async () => {
  const { el, shadow } = panel("en");
  const { data } = stepCData();
  data.objects.push({ object_type: "entity", object_id: "sensor.meter_old", name: "Old meter", status: "unavailable", has_statistics: true, unit: "kWh" },
    { object_type: "entity", object_id: "sensor.meter_new", name: "New meter", status: "active", unit: "kWh" },
    { object_type: "entity", object_id: "sensor.other_unit", name: "Other", status: "active", unit: "W" });
  el.data = data; el.journal = []; el.view = "repair"; el.repairTask = "replace_wizard"; el.cleanupKind = "replace_wizard";
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("Replace entities") && html.includes('data-picker="replOld"'));
  assert.ok(html.includes("Statistics and ID") && html.includes("References and statistics") && /data-plan-create\s+disabled/.test(html));
  el.replOld = "sensor.meter_old"; el.replNew = "sensor.meter_new"; el.replHow = "statistics";
  el.render();
  html = shadow.innerHTML;
  assert.ok(el.pickerResults("replNew").some(o => o.object_id === "sensor.meter_new"));
  el.replNew = "sensor.other_unit";
  assert.ok(el.rwOneInfo().off.statistics, "another unit blocks the kinds that write statistics");
  el.replNew = "sensor.meter_new";
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return METER_PLAN; } };
  await el.createPlan();
  assert.equal(JSON.stringify(sent[0]), JSON.stringify({ type: "ha_housekeeper/plan_create", actions: [{ kind: "migrate_meter", object_id: "sensor.meter_old", target: "sensor.meter_new", mode: "statistics" }] }));
});

test("a meter plan explains the copy, the shifted total and the ID move, and asks for MIGRATE", () => {
  const { el, shadow } = panel("en");
  const { data } = stepCData();
  el.data = data; el.journal = []; el.view = "plan"; el.repairTask = "migrate_meter"; el.plan = METER_PLAN;
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("sensor.meter_old → sensor.meter_new") && html.includes("48 hourly values"));
  assert.ok(html.includes("+47 kWh") && html.includes("3 hours twice") && html.includes("Gap of 24 hours"));
  assert.ok(html.includes("sensor.meter_old → sensor.meter_old_alt, then sensor.meter_new → sensor.meter_old"));
  assert.ok(html.includes("Experimental: writes into the recorder database"));
  assert.equal(el.planWord(METER_PLAN), "MIGRATE");
  assert.ok(el.confirmSummary(METER_PLAN, 1).startsWith("1 statistics takeovers: Housekeeper writes long-term statistics"));
  assert.equal(panel("de").el.planWord(METER_PLAN), "MIGRIEREN");
  const done = { ...METER_PLAN, status: "verified", actions: [{ ...METER_PLAN.actions[0], result: { state: "done", statistics_kept: true } }] };
  el.plan = done; el.render();
  assert.ok(shadow.innerHTML.includes("Migrated") && shadow.innerHTML.includes("only be reset with the backup"));
});

const COSTS = {
  available: true, total_states: 12000, first: 0, last: 1, size_bytes: 5 * 1024 * 1024, keep_days: 10, statistics_total: 300,
  entities: [
    { entity_id: "sensor.noisy", name: "<b>Noisy</b>", states: 9000, per_day: 900, share: 75, used: 0, has_statistics: false, known: true, excluded: false, suggest_exclude: true },
    { entity_id: "sensor.used", name: "Used", states: 2000, per_day: 200, share: 16.7, used: 3, has_statistics: false, known: true, excluded: false, suggest_exclude: false },
    { entity_id: "sensor.gone", name: "Gone", states: 100, per_day: 10, share: 0.8, used: 0, has_statistics: false, known: true, excluded: true, suggest_exclude: false },
  ],
  statistics: [{ statistic_id: "sensor.energy", rows: 250, known: true }],
};

test("the maintenance view loads the preflight; the recorder view offers the cost analysis on request", async () => {
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const sent = [];
  const state = { ha_version: "2026.2.3", backup: { available: true, level: "ok", age_hours: 5 }, disk: { free: 41e9 }, repairs: [{ issue_id: "old", domain: "demo" }], failed_entries: [], broken: [], updates: [{ entity_id: "update.core", name: "Core", installed: "2026.2.3", latest: "2026.3.0", group: "system" }] };
  const report = { state, checks: [{ check: "backup", level: "ok" }, { check: "repairs", level: "warn", count: 1 }, { check: "failed_entries", level: "ok", count: 0 }, { check: "broken", level: "ok", count: 0 }], verdict: "look", counts: { total: 1, system: 1, app: 0, hacs: 0, device: 0, blocked: 0 }, watch: { hours: 24, active: null } };
  el._hass = { language: "en", callWS: async msg => { sent.push(msg.type); return msg.type.endsWith("recorder_costs") ? COSTS : report; } };
  el.view = "maintenance"; el.viewTab = { maintenance: "updates" };
  el.render();
  assert.ok(shadow.innerHTML.includes("Updates") && shadow.innerHTML.includes("Checking"));
  assert.ok(!shadow.innerHTML.includes("Start analysis") && !shadow.innerHTML.includes("Storage use"), "the recorder topics moved to the Recorder view");
  await el.loadPreflight();
  let html = shadow.innerHTML;
  assert.deepEqual(sent, ["ha_housekeeper/preflight"]);
  assert.ok(html.includes("Last backup 5 h ago") && html.includes("Open repairs") && html.includes("1 · old"));
  assert.ok(html.includes("2026.2.3 → 2026.3.0") && html.includes("1 update open") && html.includes("watches for 24 hours"));
  el.view = "recorder"; el.viewTab = { recorder: "costs" };
  el.render();
  assert.ok(shadow.innerHTML.includes("Start analysis"));
  await el.loadCosts();
  html = shadow.innerHTML;
  assert.ok(html.includes("12,000 stored states") && html.includes("5 MB") && html.includes("kept 10 days"));
  assert.ok(html.includes("&lt;b&gt;Noisy&lt;/b&gt;") && !html.includes("<b>Noisy</b>"), "names are escaped");
  assert.ok(html.includes("Recommended") && html.includes("already excluded") && html.includes("3 uses"));
  assert.ok(!html.includes("Nothing selected") && / suggestions</.test(html) && html.includes("Select all suggested") && !html.includes("Copy YAML"), "without a pick there is only the bar");
  el.excludeSel.add("sensor.noisy");
  assert.equal(el.excludeSnippet(), "recorder:\n  exclude:\n    entities:\n      - sensor.noisy\n");
  el.render();
  assert.ok(shadow.innerHTML.includes("- sensor.noisy") && !shadow.innerHTML.includes("- sensor.used") && shadow.innerHTML.includes("1 selected"));
  assert.ok(shadow.innerHTML.includes("Copy YAML") && shadow.innerHTML.includes("What to do next"), "a pick opens the block and the steps");
});

test("the recorder costs are a sortable table with a bar column, clickable tiles and a refresh", async () => {
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const costs = { ...COSTS, took_ms: 1234, cached: false, entities: [
    { entity_id: "sensor.history", name: "History", states: 9000, per_day: 300, per_day_avg: 300, states_24h: 2, states_7d: 6, share: 75, used: 0, has_statistics: false, known: true, excluded: false, suggest_exclude: false },
    { entity_id: "sensor.loud", name: "Loud", states: 600, per_day: 600, per_day_avg: 600, states_24h: 500, states_7d: 3000, share: 5, used: 0, has_statistics: false, known: true, excluded: false, suggest_exclude: true },
  ] };
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return costs; } };
  el.view = "recorder"; el.viewTab = { recorder: "costs" };
  await el.loadCosts();
  assert.equal(JSON.stringify(sent[0]), JSON.stringify({ type: "ha_housekeeper/recorder_costs" }));
  let html = shadow.innerHTML;
  assert.ok(html.indexOf("sensor.loud") < html.indexOf("sensor.history"), "current rate first");
  assert.ok(html.includes("calculated in 1,234 ms") && html.includes('data-lf-set="costlist|state|suggest"') && html.includes("sysshare") && html.includes("3,000"));
  assert.ok(html.indexOf('class="sumtiles"') < html.indexOf('<div class="panel">'), "the tiles stand free above the card of the list, not inside it");
  assert.ok(!html.includes("data-cost-sort") && !html.includes("data-ex-only"));
  el.lv.costlist.sort = "states"; el.lv.costlist.dir = "desc"; el.render();
  html = shadow.innerHTML;
  assert.ok(html.indexOf("sensor.history") < html.indexOf("sensor.loud"), "by the total in the database");
  await el.loadCosts(true);
  assert.equal(JSON.stringify(sent[1]), JSON.stringify({ type: "ha_housekeeper/recorder_costs", refresh: true }));
  assert.ok(el.t("recorderCached", { ms: 5 }).includes("few minutes"));
});

const BACKUP_REPORT = {
  available: true, overall: "problem", counts: { ok: 3, note: 3, problem: 1, unknown: 0 }, schema: 1, backup_count: 2,
  checks: [
    { id: "setup", level: "ok", values: { agents: ["hassio.local", "cloud.cloud"], recurrence: "daily" } },
    { id: "newest", level: "problem", values: { age_hours: 70, limit_hours: 36, date: "2026-10-05T10:00:00+00:00", recurrence: "daily" } },
    { id: "last_run", level: "problem", values: { attempted: "2026-10-08T03:00:00+00:00", completed: "2026-10-05T03:00:00+00:00", failed_agents: ["<b>.x"], failed_attempt: true } },
    { id: "targets", level: "note", values: { local: ["hassio.local"], remote: [] } },
    { id: "size", level: "note", values: { size: 524288000, expected: 1048576000, ratio: 0.5, baseline: 3 } },
    { id: "retention", level: "ok", values: { copies: 3, days: null, count: 2, oldest_days: 6.4 } },
    { id: "encryption", level: "note", values: { configured: false, newest_protected: false } },
    { id: "emergency_kit", level: "note", values: { at: null, age_days: null } },
    { id: "restore_test", level: "ok", values: { at: "2026-09-01T00:00:00+00:00", age_days: 37 } },
    { id: "plan_backups", level: "note", values: { checked: 4, missing: 1 } },
    { id: "own_backups", level: "note", values: { count: 12, size: 3145728000 } },
  ],
  backups: [{ date: "2026-10-05T10:00:00+00:00", size: 524288000, agents: ["hassio.local"], protected: false, automatic: true, failed_agents: [] }],
  attest: { emergency_kit: null, restore_test: "2026-09-01T00:00:00+00:00" },
};

test("the history page tells when checks flap and can show only those", async () => {
  const { el, shadow } = panel("en");
  el.data = DATA;
  const entries = [
    { at: "2026-10-25T03:41:00+00:00", kind: "change", id: "a", area: "backup", check: "last_run", from: "problem", to: "ok", flaps: 4 },
    { at: "2026-10-25T01:00:00+00:00", kind: "change", id: "b", area: "database", check: "integrity", from: "ok", to: "problem" },
  ];
  el._hass = { language: "en", callWS: async () => ({ days: 7, entries, total: 2, strips: [], summary: { changes: 2, problems: 1, flapping: 1, longest_problem_seconds: 0 }, recurring: [], retention_days: 90, max_events: 5000 }) };
  el.view = "checklog"; el.render();
  await el.loadCheckLog();
  assert.ok(shadow.innerHTML.includes("1 check changes level unusually often"));
  el.clFlap = true; el.render();
  assert.ok(shadow.innerHTML.includes("Show all") && !shadow.innerHTML.includes("Integrity check"));
});

test("the last run of the backup card jumps to the history of that check", async () => {
  const { el, shadow } = panel("en");
  el.data = DATA;
  el._hass = { language: "en", callWS: async () => BACKUP_REPORT };
  el.view = "maintenance"; el.render();
  await el.loadBackup();
  const found = shadow.innerHTML.match(/data-jump="checklog" data-jump-cl="[^"]+"/g) || [];
  assert.deepEqual(found, ['data-jump="checklog" data-jump-cl="backup/last_run"']);
});

test("the backup card puts text and a word next to every level and escapes what comes from outside", async () => {
  const { el, shadow } = panel("en");
  el.data = DATA;
  el._hass = { language: "en", callWS: async () => BACKUP_REPORT };
  el.view = "maintenance"; el.render();
  assert.ok(shadow.innerHTML.includes("Backups") && shadow.innerHTML.includes("Checking backups"));
  await el.loadBackup();
  const html = shadow.innerHTML;
  for (const text of ["Targets and schedule", "Targets: Local, Nabu Casa · schedule: daily", "3 days ago · limit for the schedule: 36 h",
    "The last attempt", "no backup; last success", "Targets with errors: &lt;b&gt;", "Nabu Casa is set up as well, but the newest backup is only local (Local)", "500 MB instead of about 1,000 MB (50 %)",
    "Retention: 3 backups · present: 2, the oldest 6 days old", "No backup password set.", "Not confirmed yet", "Last on", "37 days ago",
    "not found any more", "Latest backups", "How to test a restore", "Housekeeper never performs a restore itself"]) assert.ok(html.includes(text), text);
  for (const word of [">OK<", ">Note<", ">Problem<"]) assert.ok(html.includes(word), word);
  assert.ok(!html.includes("<b>>") && !html.includes("cloud.<b>"));
  assert.ok(html.indexOf("Backups") < html.indexOf("Updates"), "the card comes first");
});

test("backups made outside Home Assistant can be stated where none is in order, and replace its checks", async () => {
  const { el, shadow } = panel("en");
  const docker = { available: true, overall: "problem", counts: { ok: 0, note: 0, problem: 2, unknown: 0 }, backup_count: 0, own_count: 0, backups: [], attest: {},
    checks: [{ id: "setup", level: "problem", values: { agents: [], recurrence: "never" } }, { id: "newest", level: "problem", values: { age_hours: null } }] };
  const external = { ...docker, overall: "ok", counts: { ok: 2, note: 0, problem: 0, unknown: 0 }, own_count: 2,
    checks: [{ id: "external", level: "ok", values: { at: "2026-10-18T00:00:00+00:00" } }, { id: "space", level: "ok", values: { free: 41e9, size: 1e8, need: 1.5e8 } }] };
  el._hass = { language: "en", callWS: async msg => (msg.kind === "external" ? external : docker) };
  el.view = "maintenance"; await el.loadBackup();
  assert.ok(shadow.innerHTML.includes('data-bh-open="external"') && shadow.innerHTML.includes("the Docker volume or the host"));
  el.bhForm = "external"; el.render();
  assert.ok(shadow.innerHTML.includes('data-bh-save="external"') && shadow.innerHTML.includes("the checks of schedule, age, location"));
  await el.loadBackup({ type: "ha_housekeeper/backup_attest", kind: "external" });
  const html = shadow.innerHTML;
  for (const text of ["Outside Home Assistant", "Housekeeper does not see these backups", 'data-bh-clear="external"', "Housekeeper backups", ">External<"]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes("Targets and schedule") && !html.includes('data-bh-open="external"'));
});

test("the backup card says when the component is missing or the call fails", async () => {
  const { el, shadow } = panel("de");
  el._hass = { language: "de", callWS: async () => ({ available: false, checks: [], backups: [], overall: "unknown" }) };
  el.view = "maintenance"; await el.loadBackup();
  assert.ok(shadow.innerHTML.includes("Backup-Komponente von Home Assistant ist nicht verfügbar"));
  el._hass = { language: "de", callWS: async () => { throw new Error("kaputt"); } };
  await el.loadBackup();
  assert.ok(shadow.innerHTML.includes("kaputt") && !shadow.innerHTML.includes("nicht verfügbar"));
});

test("backup confirmations are inline, saved with a date, and can be taken back", async () => {
  const { el, shadow } = panel("en");
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(JSON.stringify(msg)); return BACKUP_REPORT; } };
  el.view = "maintenance"; await el.loadBackup();
  const kit = { dataset: { bhSave: "emergency_kit" } }, restore = { dataset: { bhClear: "restore_test" } };
  const dates = { emergency_kit: { value: "2026-10-01" } };
  el.shadowRoot.querySelectorAll = selector => (selector === "[data-bh-save]" ? [kit] : selector === "[data-bh-clear]" ? [restore] : []);
  el.shadowRoot.querySelector = selector => { const m = /data-bh-date="(\w+)"/.exec(selector); return m ? dates[m[1]] || null : null; };
  el.render();
  assert.ok(shadow.innerHTML.includes('data-bh-open="emergency_kit"') && !shadow.innerHTML.includes("data-bh-save"), "the form opens only on a click");
  assert.ok(shadow.innerHTML.includes('data-bh-open="targets"'), "storage locations can be confirmed");
  assert.match(shadow.innerHTML, /<span class="bhactions"><button class="bhopen" data-bh-open="targets"[^>]*>[^<]+<\/button><span class="pill warn">Note<\/span>/, "the confirmation sits before the badge, which stays the right-hand status column");
  assert.match(shadow.innerHTML, /<\/div><div class="panel"><div class="sectionlabel">Latest backups<\/div>/, "recent backups have their own card");
  el.bhForm = "emergency_kit"; el.render();
  assert.ok(shadow.innerHTML.includes('data-bh-save="emergency_kit"') && !shadow.innerHTML.includes('data-bh-clear="emergency_kit"'), "only a recorded one can be taken back");
  el.bhForm = "restore_test"; el.render();
  assert.ok(shadow.innerHTML.includes('data-bh-clear="restore_test"'));
  el.bhForm = "targets"; el.render();
  assert.ok(shadow.innerHTML.includes('data-bh-save="targets"'));
  sent.length = 0;
  kit.onclick();
  await Promise.resolve();
  assert.equal(sent[0], JSON.stringify({ type: "ha_housekeeper/backup_attest", kind: "emergency_kit", date: "2026-10-01" }));
  restore.onclick();
  await Promise.resolve();
  assert.equal(sent[1], JSON.stringify({ type: "ha_housekeeper/backup_attest", kind: "restore_test", clear: true }));
});

test("the preflight says what follows an update: the watch is on, running or off", () => {
  const { el, shadow } = panel("en");
  const state = { ha_version: "2026.3.0", backup: { available: false }, repairs: [], failed_entries: [], broken: [], updates: [] };
  const show = watch => { el.preflight = { state, checks: [{ check: "backup", level: "warn" }], watch }; el.view = "maintenance"; el.viewTab = { maintenance: "updates" }; el._pfRequested = true; el.render(); return shadow.innerHTML; };
  assert.ok(show({ hours: 24, active: null }).includes("watches for 24 hours") && !show({ hours: 24, active: null }).includes("data-watch-go"));
  const running = show({ hours: 24, active: { id: "w1", until: new Date(Date.now() + 5 * 3600000).toISOString(), triggers: [{ kind: "ha_version", from: "1", to: "2" }], samples: 1, new: 2 } });
  assert.ok(running.includes("2 findings so far") && running.includes('data-watch-go="w1"'));
  assert.ok(show({ hours: 0, active: null }).includes("switched off"));
});

test("the updates tab judges first, groups the updates and trusts only safe picture addresses", () => {
  const { el, shadow } = panel("en");
  const update = (group, name, extra = {}) => ({ entity_id: `update.${name}`, name, installed: "1", latest: "2", group, ...extra });
  const updates = [update("system", "Core"), update("app", "Cloudflared", { picture: "/api/hassio/addons/x/icon" }), update("hacs", "Card", { blocked: true, picture: "javascript:alert(1)" })];
  el.preflight = { state: { backup: { available: true, level: "ok", age_hours: 5 }, disk: { free: 41e9 }, repairs: [], failed_entries: [], broken: [], updates },
    checks: [{ check: "backup", level: "ok" }, { check: "broken", level: "warn", count: 2 }], verdict: "look", counts: { total: 3, system: 1, app: 1, hacs: 1, device: 0, blocked: 1 }, watch: { hours: 24, active: null } };
  el.view = "maintenance"; el.viewTab = { maintenance: "updates" }; el._pfRequested = true; el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Look first") && html.includes("3 updates open") && html.includes("To check: Missing references"));
  assert.ok(html.indexOf("Cloudflared") < html.indexOf("Card") && html.includes("HACS cannot install it") && html.includes("All device firmware is up to date."));
  assert.ok(html.includes('src="/api/hassio/addons/x/icon"') && !html.includes("javascript:"));
});

test("inventory rows and sortable headers can be used with the keyboard", () => {
  const { el, shadow } = panel("en");
  el.view = "inventory";
  const row = { dataset: { object: "entity:sensor.b" }, click() { this.clicked = (this.clicked || 0) + 1; } };
  row.target = row;
  el.shadowRoot.querySelectorAll = selector => (selector === "tr[data-object], g[data-graph]" ? [row] : []);
  el.render();
  const html = shadow.innerHTML;
  assert.ok(/<tr data-object="[^"]+" tabindex="0" aria-label="[^"]+">/.test(html), "rows are focusable");
  assert.ok(/<th scope="col" aria-sort="[a-z]+"><button type="button" class="thbtn" data-lsort="inventory\|name\|asc">/.test(html), "headers hold a real button");
  const key = (k, target = row) => { const ev = { key: k, target, prevented: false, preventDefault() { this.prevented = true; } }; row.onkeydown(ev); return ev; };
  assert.ok(key("Enter").prevented && row.clicked === 1);
  assert.ok(key(" ").prevented && row.clicked === 2);
  assert.ok(!key("a").prevented && row.clicked === 2, "other keys do nothing");
  assert.ok(!key("Enter", {}).prevented && row.clicked === 2, "keys pressed inside a control are left alone");
});

test("the replacement preview warns about sources that undo only item by item", () => {
  const { el } = panel("en");
  const action = { sources: [
    { name: "Small", type: "automation", writable: true, change_count: 1, changes: [], manual: [], undo_per_item: false },
    { name: "Huge", type: "automation", writable: true, change_count: 1, changes: [], manual: [], undo_per_item: true },
  ] };
  const html = el.sourceList(action);
  assert.equal(html.split(el.t("sourceUndoPerItem")).length - 1, 1, "only the large source is flagged");
  assert.ok(html.indexOf("Huge") < html.indexOf(el.t("sourceUndoPerItem")));
  assert.ok(el.t("sourceUndoPerItem") !== "sourceUndoPerItem" && panel("de").el.t("sourceUndoPerItem").includes("Eintrag"));
});

test("typing in a search field changes the state at once and renders once after a pause", () => {
  const cancelled = new Set();
  const { el, shadow } = panel("en", { clearTimeout: id => cancelled.add(id) });
  el.view = "inventory";
  const queued = [];
  el.defer = fn => { queued.push(fn); return queued.length; };
  const input = { value: "", dataset: { lq: "inventory" } };
  shadow.querySelectorAll = selector => (selector === "[data-lq]" ? [input] : []);
  el.render(); // binds the field
  let renders = 0;
  const render = el.render.bind(el);
  el.render = () => { renders += 1; render(); };
  for (const text of ["r", "ra", "rau"]) { input.value = text; input.oninput(); }
  assert.equal(el.query, "rau", "the state follows every key");
  assert.equal(renders, 0, "nothing is rebuilt while typing");
  assert.deepEqual([...cancelled], [1, 2], "each key cancels the pending render");
  queued[2]();
  assert.equal(renders, 1);
  assert.ok(shadow.innerHTML.includes('value="rau"'));
});

test("a re-render puts the focus back on the same control", () => {
  const { el, shadow } = panel("en");
  const field = { id: "query", getAttribute() {}, attributes: [], selectionStart: 3, selectionEnd: 5 };
  shadow.activeElement = field;
  assert.deepEqual({ ...el.captureFocus() }, { selector: "#query", start: 3, end: 5 });
  const button = { localName: "button", getAttribute() {}, attributes: [{ name: "class", value: "x" }, { name: "data-sortbtn", value: 'a"b' }], selectionStart: undefined };
  shadow.activeElement = button;
  assert.equal(el.captureFocus().selector, 'button[data-sortbtn="a\\"b"]');
  shadow.activeElement = { getAttribute() {}, attributes: [{ name: "class", value: "x" }] };
  assert.equal(el.captureFocus(), null, "controls without id or data attribute are left alone");

  const calls = [];
  const next = { focus: opts => calls.push(["focus", opts.preventScroll]), setSelectionRange: (a, b) => calls.push(["range", a, b]), disabled: false };
  shadow.querySelector = selector => (selector === "#query" ? next : null);
  el.restoreFocus({ selector: "#query", start: 3, end: 5 });
  assert.deepEqual(calls, [["focus", true], ["range", 3, 5]]);
  calls.length = 0;
  el.restoreFocus({ selector: "#gone", start: null, end: null });
  el.restoreFocus(null);
  assert.deepEqual(calls, []);

  const radios = [{ localName: "input", attributes: [{ name: "data-protection", value: "" }] }, { localName: "input", attributes: [{ name: "data-protection", value: "" }] }];
  shadow.querySelectorAll = () => radios;
  shadow.activeElement = Object.assign({ getAttribute() {} }, radios[1]);
  radios[1].getAttribute = () => {};
  shadow.activeElement = radios[1];
  const saved = el.captureFocus();
  assert.equal(saved.at, 1, "radios with the same selector are told apart by position");
  radios[1].focus = () => calls.push(["radio", 1]);
  el.restoreFocus(saved);
  assert.deepEqual(calls, [["radio", 1]]);
});

test("scan progress updates the button and the status line without rebuilding the page", () => {
  const { el, shadow } = panel("en");
  const button = { innerHTML: "", disabled: false };
  const live = { textContent: "" };
  shadow.querySelector = selector => (selector === "[data-action='scan']" ? button : selector === "[data-live]" ? live : null);
  el.busy = true; el.scanStatus = { running: true, progress: 42 };
  el.renderProgress();
  assert.ok(button.innerHTML.includes("Scanning") && button.innerHTML.includes("42%") && button.disabled === true);
  assert.ok(live.textContent.includes("42%"));
  assert.equal(shadow.innerHTML, "", "the page was not rendered");
  shadow.querySelector = () => null; // no heading on screen (detail view): fall back to a full render
  el.renderProgress();
  assert.ok(shadow.innerHTML.includes('class="shell"'));
});

test("a later render swaps the page through a template, not outerHTML (WebKit, issue #7)", () => {
  const tpl = { innerHTML: "", content: {} };
  const { el, shadow } = panel("en", { document: { createElement: tag => (tag === "template" ? tpl : { click() {}, remove() {} }), body: { appendChild() {} } } });
  el.render();
  let swapped = null;
  const current = { replaceWith: node => { swapped = node; }, set outerHTML(_) { throw new Error("NoModificationAllowedError"); } };
  shadow.querySelector = selector => (selector === ".shell" ? current : selector === "style[data-hk]" ? {} : null);
  el.render();
  assert.equal(swapped, tpl.content);
  assert.ok(tpl.innerHTML.startsWith('<div class="shell'));
});

test("a view that throws shows a message, and a refused swap rebuilds the page instead of freezing", () => {
  const errors = [];
  const { el, shadow } = panel("en", { console: { error: (...a) => errors.push(a), debug() {} } });
  el.content = () => { throw new Error("broken view"); };
  el.render(); el.render();
  assert.ok(shadow.innerHTML.includes("This view could not be shown.") && shadow.innerHTML.includes("broken view") && shadow.innerHTML.includes('data-view="overview"'));
  assert.equal(errors.length, 1, "logged once");
  delete el.content;
  const current = { replaceWith() { throw new Error("NoModificationAllowedError"); } };
  shadow.querySelector = selector => (selector === ".shell" ? current : selector === "style[data-hk]" ? {} : null);
  shadow.innerHTML = "";
  el.render();
  assert.ok(shadow.innerHTML.includes('class="shell'));
});

test("derived lists follow the data: cache, search, ignore flag and edge index", () => {
  const { el } = panel("en");
  const first = el.filtered();
  assert.equal(el.filtered(), first, "the same filter returns the cached list");
  el.query = "b"; // matches B, not the two others
  assert.equal(JSON.stringify(el.filtered().map(o => o.object_id)), JSON.stringify(["sensor.b"]));
  el.query = "";
  const findings = el.sortedFindings().length;
  el.data.findings[0].ignored = true; el._rev += 1;
  assert.equal(el.sortedFindings().length, findings - 1);
  el.data.findings[0].ignored = false; el._rev += 1;

  el.data = { ...DATA, edges: [
    { source: "device:d", target: "entity:sensor.b", relation: "PROVIDES", confidence: "certain" },
    { source: "automation:automation.c", target: "entity:sensor.b", relation: "TRIGGERS_ON", confidence: "certain", location: "trigger[0]" },
  ] };
  assert.equal(JSON.stringify(el.edgesTo("entity:sensor.b").map(e => e.source)), JSON.stringify(["device:d", "automation:automation.c"]));
  assert.equal(JSON.stringify(el.edgesFrom("device:d").map(e => e.target)), JSON.stringify(["entity:sensor.b"]));
  assert.ok(el.edgeIndex().used.has("entity:sensor.b") && !el.edgeIndex().used.has("device:d"));
  // A device owns its entities, so what uses them is what breaks with the device.
  const impact = el.impact({ object_type: "device", object_id: "d" }, "device:d");
  assert.equal(JSON.stringify(impact.hits.map(h => h.key)), JSON.stringify(["automation:automation.c"]));
  assert.equal(impact.related, 1);
});

test("the navigation groups every view once, with settings at the foot", () => {
  const { NAV, NAV_GROUPS, TEXT } = loadPanel();
  const grouped = NAV_GROUPS.flatMap(([, views]) => [...views]);
  const expected = [...NAV].map(([view]) => view).filter(view => view !== "settings").sort();
  assert.equal(JSON.stringify([...grouped].sort()), JSON.stringify(expected), "every view except settings is in exactly one group");
  for (const lang of ["de", "en"]) for (const [label] of NAV_GROUPS) assert.ok(TEXT[lang][label], `${lang} ${label}`);
  const { el, shadow } = panel("en");
  el.view = "cleanup";
  el.render();
  const html = shadow.innerHTML;
  const menus = [...html.matchAll(/<div class="navmenu[^"]*"><button[^>]*data-menu="([^"]+)"/g)].map(m => m[1]);
  assert.equal(JSON.stringify(menus), JSON.stringify(["navGroupWatch", "navGroupMaintain", "navGroupOperation", "navGroupSecurity", "navGroupExplore"]), "five menus after the direct entries");
  assert.ok(html.includes('<nav class="topnav" id="topnav" aria-label="Main navigation">'));
  const order = ["overview", "findingsNav", "monitor", "autopause", "exceptions", "maintenance", "batteries", "cleanup", "repair", "journal", "reliability", "inventory", "changes", "settings"].map(v => html.indexOf(`data-view="${v}"`));
  const nav = html.slice(html.indexOf('<nav class="topnav"'), html.indexOf("</nav>"));
  assert.ok(nav.includes("data-menu=") && !nav.includes("<hr"), "no line inside a menu: every entry looks alike");
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), "views keep their order and settings comes last");
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1, "one current entry");
  assert.ok(/data-view="cleanup"\s+aria-current="page"/.test(html));
  el.view = "batteries"; el.render();
  assert.ok(/class="nav menubtn group-active" data-menu="navGroupMaintain"/.test(shadow.innerHTML), "the menu holding the current view is marked");
});

const TREND = {
  available: true, baseline_at: "2026-10-07T09:00:00+00:00",
  new_findings: { total: 3, items: [
    { rule_id: "entity.state_missing", object_id: "sensor.new1", classification: "unavailable", ignored: false },
    { rule_id: "automation.missing_entity", object_id: "automation.new2", classification: "broken_reference", ignored: false },
    { rule_id: "automation.missing_entity", object_id: "automation.hidden", classification: "broken_reference", ignored: true },
  ] },
  resolved_findings: { total: 5, items: [] }, status_changes: { total: 2, items: [] }, new_objects: { total: 0, items: [] },
};

test("the overview starts with what needs doing, most urgent first", () => {
  const { el, shadow } = panel("en");
  const now = new Date().toISOString();
  el.data = {
    ...DATA,
    meta: { ...DATA.meta, scanned_at: new Date(Date.now() - 80 * 3.6e6).toISOString(), scan_interval_hours: 24, quarantine_days: 14 },
    objects: [...DATA.objects, { object_type: "config_entry", object_id: "e1", name: "Hub", status: "problem", domain: "hue", state: "setup_error" }],
    quarantine: [{ object_id: "sensor.old", object_type: "entity", since: new Date(Date.now() - 20 * 864e5).toISOString() }, { object_id: "sensor.fresh", object_type: "entity", since: now }],
    causes: [{ id: "integration_down:e1", kind: "integration_down", object_type: "config_entry", object_id: "e1", name: "Hub", follower_count: 0, consumers: {}, impact: "high", state: "setup_error" }],
  };
  el.trend = TREND;
  el.backup = { available: true, overall: "problem", checks: [{ id: "newest", level: "problem" }, { id: "emergency_kit", level: "note" }, { id: "last_run", level: "problem" }] };
  const keys = el.todoItems().map(i => i.key);
  assert.equal(JSON.stringify(keys), JSON.stringify(["outages", "stale", "backup", "quarantine"]));
  const byKey = Object.fromEntries(el.todoItems().map(i => [i.key, i]));
  assert.equal(byKey.outages.count, 1);
  assert.equal(byKey.outages.hintText, "1 integration", "an outage without any affected entity still counts");
  assert.equal(byKey.quarantine.count, 1, "only entries past the quarantine period");
  assert.equal(byKey.backup.tone, "red");
  assert.equal(byKey.backup.hintText, "Latest backup, Last automatic run", "only the problems are named, not the notes");

  el.view = "overview"; el.folds = { todo_later: true }; el.render();
  const html = shadow.innerHTML;
  assert.ok(html.indexOf("What needs doing now?") > html.indexOf('class="summary"'), "the list comes after the key figures");
  assert.ok(html.indexOf('data-todo="outages"') < html.indexOf('data-todo="stale"'));
  assert.equal(html.split("Integration Hub is not loaded").length - 1, 1, "an outage appears once on the overview, not as a second card");
  assert.ok(html.includes("no entity affected") && !html.includes("Integrations with problems"));
  assert.ok(html.indexOf('class="summary"') < html.indexOf('class="ring') && html.indexOf('class="ring') < html.indexOf('data-jump="inventory" data-status'), "the health card is the first card of the statistics row");
});

test("jumping from a to-do row to the inventory sets its type and status filter", () => {
  const { el, shadow } = panel("en");
  const row = { dataset: { jump: "inventory", type: "config_entry", status: "problem" } };
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "config_entry", object_id: "E9", name: "Broken", domain: "hue", status: "problem" }] };
  shadow.querySelectorAll = selector => (selector === "[data-jump]" ? [row] : []);
  el.render();
  el.statusFilter = "x"; el.typeFilter = "y";
  row.onclick();
  assert.equal(el.view, "inventory");
  assert.equal(el.typeFilter, "config_entry");
  assert.equal(el.statusFilter, "problem");
});

test("the detail page keeps a summary on top and builds only the open tab", () => {
  const { el, shadow } = panel("en");
  el.data = propertyData();
  const entity = el.data.objects.find(o => o.object_id === "light.kitchen");
  el.selected = entity; el.view = "detail"; el.details = new Map([[el.objectKey(entity), { attributes: { effect_marker: "zebra-77" } }]]);
  el.render();
  let html = shadow.innerHTML;
  const summary = html.slice(html.indexOf('class="panel sumline"'), html.indexOf('class="tabs"'));
  for (const text of ["Integration", "hue", "Device", "Küchenlampe", "Area", "Küche (Raum)", "Risk when removed"]) assert.ok(summary.includes(text), text);
  assert.ok(html.includes('role="tablist"') && html.includes('role="tabpanel"'));
  const tabs = [...html.matchAll(/data-detail-tab="(\w+)"/g)].map(m => m[1]);
  assert.equal(JSON.stringify(tabs), JSON.stringify(["overview", "actions", "relations", "technical", "attributes", "history"]));
  assert.ok(/id="hk-tab-overview" aria-selected="true" aria-controls="hk-tabpanel" tabindex="0"/.test(html));
  assert.ok(/id="hk-tab-relations" aria-selected="false" aria-controls="hk-tabpanel" tabindex="-1"/.test(html), "roving tabindex");
  assert.ok(html.includes('class="panelhead"') && html.includes(el.t("knownTitle")), "overview: diagnosis and what is known");
  assert.ok(html.includes(`<span class="pill mute">${el.t("entity")}</span>`) && html.includes("data-xp-from"), "the header names the type and keeps the export of this one object");
  assert.ok(!html.includes("zebra-77") && !html.includes("u-1"), "other tabs are not built");

  html = detailTabsHtml(el, shadow, "attributes");
  assert.ok(html.includes("zebra-77"));
  html = detailTabsHtml(el, shadow, "relations");
  assert.ok(html.includes(el.t("relations") === "relations" ? "Relations" : el.t("relations")) || html.includes("hk-tabpanel"));
  assert.ok(!html.includes("zebra-77"));
  el.details = new Map(); // no attributes: no attributes tab, and a stale choice falls back to the overview
  el.detailTab = "attributes"; el.render();
  html = shadow.innerHTML;
  assert.ok(!html.includes('data-detail-tab="attributes"'));
  assert.ok(/id="hk-tab-overview" aria-selected="true"/.test(html));
});

test("detail tabs are chosen by click and arrow keys, and reset for another object", () => {
  const { el, shadow } = panel("en");
  el.data = propertyData();
  const entity = el.data.objects.find(o => o.object_id === "light.kitchen");
  el.selected = entity; el.view = "detail"; el.details = new Map();
  const buttons = ["overview", "relations", "technical"].map(id => ({ dataset: { detailTab: id } }));
  const focused = [];
  shadow.querySelectorAll = selector => (selector === "[data-detail-tab]" ? buttons : []);
  shadow.querySelector = selector => { const m = /^\[data-detail-tab="(\w+)"\]$/.exec(selector); return m ? { focus: () => focused.push(m[1]) } : null; };
  el.render();
  buttons[2].onclick();
  assert.equal(el.detailTab, "technical");
  const press = (button, key) => { const ev = { key, prevented: false, preventDefault() { this.prevented = true; } }; button.onkeydown(ev); return ev; };
  assert.ok(press(buttons[2], "ArrowRight").prevented);
  assert.equal(el.detailTab, "overview", "wraps around");
  press(buttons[0], "ArrowLeft");
  assert.equal(el.detailTab, "technical");
  press(buttons[2], "Home");
  assert.equal(el.detailTab, "overview");
  press(buttons[0], "End");
  assert.equal(el.detailTab, "technical");
  assert.equal(JSON.stringify(focused), JSON.stringify(["overview", "technical", "overview", "technical"]), "focus follows the arrow keys");
  assert.equal(focused.at(-1), "technical");
  assert.ok(!press(buttons[0], "a").prevented, "other keys are left alone");

  el.detailTab = "technical";
  const device = el.data.objects.find(o => o.object_id === "dev1");
  el.openObject(device);
  assert.equal(el.detailTab, "overview", "another object starts on the overview");
  el._pendingTab = "relations";
  el.openObject(entity);
  assert.equal(el.detailTab, "relations", "a deep link brings its tab");
  el.goBack();
  assert.equal(el.detailTab, "overview");
});

test("the address carries the selected detail tab and a deep link opens it", () => {
  const urls = [];
  const win = { location: { pathname: "/ha-housekeeper", search: "?object=entity%3Alight.kitchen&tab=technical" }, history: { state: null, replaceState: (_s, _t, url) => urls.push(url) } };
  const { el } = panel("en", { window: win });
  el.data = propertyData();
  el.isConnected = true; el._basePath = "/ha-housekeeper";
  el.applyUrl();
  assert.equal(el.selected.object_id, "light.kitchen");
  assert.equal(el.detailTab, "technical");
  el.syncUrl();
  assert.equal(urls.at(-1), "/ha-housekeeper?object=entity%3Alight.kitchen&tab=technical");
  el.detailTab = "overview";
  el.syncUrl();
  assert.equal(urls.at(-1), "/ha-housekeeper?object=entity%3Alight.kitchen", "the overview tab is the default and stays out of the address");
});

const stepStates = steps => steps.map(s => `${s.id.replace("step", "")}:${s.state}`).join(" ");
const act = (kind, extra = {}) => ({ kind, object_id: `sensor.${kind}`, name: kind, verdict: "ok", executable: true, reasons: [], used_by: [], ...extra });
const planOf = (status, actions, extra = {}) => ({ plan_id: "p1", created_at: "2026-10-07T10:00:00+00:00", status, executed: false, summary: { total: actions.length, ok: actions.length, review: 0, blocked: 0 }, actions, ...extra });

test("a plan with many rows has a search box for its rows, and the editors share the delete style and the place of the error", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  const many = Array.from({ length: 8 }, (_, i) => act("disable_entity", { object_id: `sensor.row_${i}`, name: `Row ${i}` }));
  let html = el.planCard(planOf("dry_run", many));
  assert.ok(html.includes('data-lq="planrows"') && (html.match(/class="row planrow/g) || []).length === 8, "the box shows from six rows on");
  el.lvState("planrows", "", "asc").q = "row 3"; el._planqFor = "p1";
  html = el.planCard(planOf("dry_run", many));
  assert.equal((html.match(/class="row planrow/g) || []).length, 1, "the search narrows the rows");
  html = el.planCard(planOf("dry_run", many, { plan_id: "p2" }));
  assert.equal((html.match(/class="row planrow/g) || []).length, 8, "another plan starts without the old search text");
  assert.ok(!el.planCard(planOf("dry_run", many.slice(0, 2))).includes('data-lq="planrows"'), "a short plan has no box");
  el.noteOpen(null, ""); el.noteDraft.error = "Give the entry a title.";
  const note = el.noteEditor();
  assert.ok(note.indexOf('role="alert"') > note.indexOf("note-actions") && !note.includes('<div class="error" role="alert">'), "the error stands in the bottom bar");
  el.noteOpen({ id: "n1", title: "t", at: "2026-10-08T18:05:00+00:00", target: "", note: "", source: "me", ref: "" });
  assert.ok(el.noteEditor().includes("btn dangersoft"), "delete is the soft red button");
  el.monitorForm = { id: "f1", name: "x", description: "", enabled: true, notify: true, members: [] };
  assert.ok(el.monitorEditor().includes("btn dangersoft") && !el.monitorEditor().includes("btn danger\""), "the same in the home functions editor");
});

test("the plan card shows the steps with text, marks undo kinds and folds the details", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  const plan = planOf("verified", [
    act("disable_entity"),
    act("migrate_meter", { object_id: "sensor.old_meter", target: "sensor.new_meter", sources: [] }),
    act("remove_entity", { executable: false, verdict: "blocked", reasons: ["used_certain"], used_by: [{ source: "automation:automation.a", relation: "TARGETS", confidence: "certain" }] }),
  ], { backup: { job_id: "job-9", at: "2026-10-07T10:05:00+00:00" }, verification: { ok: true, checks: [] } });
  const html = el.planCard(plan);
  assert.ok(html.indexOf('<ol class="stepper"') < html.indexOf('class="row planrow'), "the steps come before the actions");
  assert.equal((html.match(/aria-current="step"/g) || []).length, 0, "a finished plan has no current step");
  assert.ok(html.includes('<span class="sr-only">: done</span>') && html.includes('<span class="sr-only">: not needed</span>') === false);
  assert.ok(html.includes("Created") && html.includes(el.t("backupRestoreHint")));
  assert.equal((html.match(/Undo by Housekeeper/g) || []).length, 1);
  assert.equal((html.match(/Backup only/g) || []).length, 1, "merged statistics can only be restored from the backup");
  assert.equal((html.match(/<details class="rowdetails">/g) || []).length, 2, "the meter detail and the uses fold; the plain disable row has none");
  const open = el.planCard(planOf("dry_run", [act("disable_entity")]));
  assert.equal((open.match(/aria-current="step"/g) || []).length, 1);
  assert.ok(open.includes('<span class="sr-only">: not needed</span>') && open.includes('<span class="sr-only">: current</span>') && open.includes('<span class="sr-only">: pending</span>'));
  assert.ok(open.includes("Not needed: everything can be undone by Housekeeper"));
  for (const lang of ["de", "en"]) {
    const text = panel(lang).el.t.bind(panel(lang).el);
    for (const key of ["stepsLabel", "stepSelect", "stepAnalysis", "stepConfirm", "stepBackup", "stepRun", "stepVerify", "stepDone", "stepCurrent", "stepTodo", "stepSkipped", "stepFailed", "undoHousekeeper", "undoBackupOnly", "backupRestoreHint", "planDetails"]) assert.notEqual(text(key), key, `${lang} ${key}`);
  }
});

const graphData = () => {
  const obj = (object_type, object_id, name, status = "active", extra = {}) => ({ object_type, object_id, name, status, ...extra });
  const edge = (source, target, relation, confidence = "certain") => ({ source, target, relation, confidence });
  return { ...DATA, findings: [],
    objects: [obj("config_entry", "C", "Hub Eintrag"), obj("device", "D", "Gerät D"), obj("entity", "sensor.e", "Sensor E", "orphaned", { device_id: "D" }),
      obj("automation", "automation.a", "Automation A"), obj("script", "script.s", "Skript S"), obj("automation", "automation.b", "Automation B")],
    edges: [
      edge("config_entry:C", "device:D", "OWNS"), edge("device:D", "entity:sensor.e", "PROVIDES"),
      edge("automation:automation.a", "entity:sensor.e", "TRIGGERS_ON"), edge("script:script.s", "entity:sensor.e", "REFERENCES", "probable"),
      edge("automation:automation.b", "script:script.s", "TARGETS"), edge("script:script.s", "automation:automation.a", "TARGETS"),
      edge("entity:sensor.e", "entity:sensor.gone", "REFERENCES"),
    ] };
};
const graphPanel = (lang = "en", pref = "graph") => {
  const env = panel(lang);
  env.el.data = graphData();
  env.el.prefs = { ...env.el.prefs, graphMode: pref };
  env.el.graphSelected = env.el.findObject("entity:sensor.e");
  env.el.view = "graph";
  return env;
};
const keysOf = levels => levels.map(level => level.map(n => n.key).sort().join(","));

test("a text key has one text: a later file never overrides another one by accident", () => {
  const dir = new URL("../panel-src/", import.meta.url), seen = { de: new Map(), en: new Map() }, twice = [];
  const note = (lang, texts) => { for (const [k, v] of Object.entries(texts)) { if (seen[lang].has(k) && seen[lang].get(k) !== v) twice.push(`${lang}.${k}`); seen[lang].set(k, v); } };
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".js")).sort()) {
    const src = fs.readFileSync(new URL(file, dir), "utf8");
    if (file === "01-i18n.js") { const base = vm.runInNewContext(`${src};TEXT`); note("de", base.de); note("en", base.en); }
    for (const [, lang, body] of src.matchAll(/Object\.assign\(TEXT\.(de|en), (\{[\s\S]*?\})\);\n/g)) note(lang, vm.runInNewContext(`(${body})`));
  }
  assert.deepEqual(twice, []);
  assert.ok(seen.de.size > 7000);
});

test("the graph model walks origin to the left and users to the right, level by level", () => {
  const { el } = graphPanel();
  const item = el.graphSelected, key = "entity:sensor.e";
  const one = el.graphModel(item, key, { depth: 1 });
  assert.equal(JSON.stringify(keysOf(one.left)), JSON.stringify(["device:D,entity:sensor.gone"]));
  assert.equal(JSON.stringify(keysOf(one.right)), JSON.stringify(["automation:automation.a,script:script.s"]));
  assert.equal(one.missing, 1, "the target without an object is counted");
  assert.equal(one.probable, 1);
  const three = el.graphModel(item, key, { depth: 3 });
  assert.equal(JSON.stringify(keysOf(three.left)), JSON.stringify(["device:D,entity:sensor.gone", "config_entry:C"]));
  assert.equal(JSON.stringify(keysOf(three.right)), JSON.stringify(["automation:automation.a,script:script.s", "automation:automation.b"]));
  assert.equal(three.cycles, 0, "a second way to a node (script S reaches automation A directly and through the entity) is no loop");
  el.data.edges.push({ source: "automation:automation.a", target: "script:script.s", relation: "TARGETS", confidence: "certain" }); el._memo = null;
  assert.equal(el.graphModel(item, key, { depth: 3 }).cycles, 1, "automation A and script S target each other: that is one loop");
  assert.equal(three.count, 6);
  assert.equal(three.hidden, 0);
  assert.equal(three.right[1][0].via, "in");
  const svg = el.graphSvg(three, item, null);
  assert.ok(svg.includes("Origin · level 2") && svg.includes("Origin · level 1") && svg.includes("This object") && svg.includes("Usage · level 2"), "the columns are headed by origin, object and usage with their level");
  assert.equal(el.graphModel(item, key, { depth: 1, relation: "@origin" }).left.length, 1, "the origin filter keeps the origin relations");
});

test("graph filters by relation and certainty, and limits the nodes", () => {
  const { el } = graphPanel();
  const item = el.graphSelected, key = "entity:sensor.e";
  const trig = el.graphModel(item, key, { depth: 3, relation: "TRIGGERS_ON" });
  assert.equal(JSON.stringify(keysOf(trig.right)), JSON.stringify(["automation:automation.a"]));
  assert.equal(trig.left.length, 0, "the origin edge is filtered too");
  const sure = el.graphModel(item, key, { depth: 3, certainOnly: true });
  // The probable edge from script S is gone; S is still reached, one level later, over its certain edge to automation A.
  assert.equal(JSON.stringify(keysOf(sure.right)), JSON.stringify(["automation:automation.a", "script:script.s", "automation:automation.b"]));
  assert.equal(sure.probable, 0);
  const small = el.graphModel(item, key, { depth: 3, limit: 1 });
  assert.equal(small.right.flat().length, 1);
  assert.ok(small.hidden >= 2, "what does not fit is counted");
  assert.ok(small.edges.every(e => [...small.left.flat(), ...small.right.flat()].some(n => n.key === e.from) || e.from === key));
});

test("five or more leaf nodes of one type fold into one node that opens on a click", () => {
  const { el, shadow } = graphPanel();
  const data = graphData();
  for (let i = 0; i < 6; i++) {
    data.objects.push({ object_type: "automation", object_id: `automation.x${i}`, name: `X${i}`, status: "active" });
    data.edges.push({ source: `automation:automation.x${i}`, target: "entity:sensor.e", relation: "TRIGGERS_ON", confidence: "certain" });
  }
  el.data = data;
  const folded = el.graphModel(el.graphSelected, "entity:sensor.e", { depth: 1 });
  const node = folded.right[0].find(n => n.group);
  assert.equal(node.group.length, 7, "the six new automations and automation A");
  assert.ok(folded.edges.every(e => !e.from.startsWith("automation:automation.x")), "edges end at the group");
  el.graphDepth = 1;
  el.render();
  assert.ok(shadow.innerHTML.includes('data-graph-group="'));
  const id = node.key.slice(6);
  const open = el.graphModel(el.graphSelected, "entity:sensor.e", { depth: 1, open: new Set([id]) });
  assert.equal(open.right[0].filter(n => n.group).length, 0);
});

test("the sort and filter of a list come back, the search text does not; findings can be selected", () => {
  const storage = fakeStorage();
  const { el, shadow } = panel("en", { localStorage: storage });
  el.lvState("demo", "name", "asc");
  el.lv.demo.sort = "since"; el.lv.demo.dir = "desc"; el.lv.demo.q = "abc"; el.lv.demo.f.type = "x";
  el.persistLv("demo");
  const again = panel("en", { localStorage: storage }).el.lvState("demo", "name", "asc");
  assert.equal(`${again.sort}|${again.dir}|${again.q}|${again.f.type}`, "since|desc||x");
  el.data = { ...DATA, findings: [{ ...DATA.findings[0], key: "k1" }] };
  el.view = "findingsNav"; el.findSel = new Set(["k1"]);
  el.render();
  assert.ok(shadow.innerHTML.includes("data-fix-many"), "the selection bar is shown");
  assert.ok(!/data-fsel-group="og:/.test(shadow.innerHTML), "the head of its object has no box of its own, so it is not ticked with it");
  assert.equal(el.exportRows().length, 1);
});

test("a bulk action keeps the failed findings selected, and a full list of saved views is not overwritten", async () => {
  const { el } = panel("en");
  const toasts = [];
  el.toast = text => toasts.push(text);
  el.data = { ...DATA, findings: ["k1", "k2", "k3"].map(key => ({ ...DATA.findings[0], key, ignored: false })) };
  el.findSel = new Set(["k1", "k2", "k3"]);
  el._hass = { callWS: async msg => { if (msg.finding_key === "k2") throw new Error("boom"); return {}; } };
  await el.hideSelectedFindings();
  assert.deepEqual([...el.findSel], ["k2"]);
  assert.ok(toasts[0].startsWith("2 of 3 done, 1 failed"));
  el._views = { demo: Array.from({ length: 10 }, (_, i) => ({ name: `v${i}`, q: "", f: {}, sort: "name", dir: "asc" })) };
  el.lvState("demo", "name", "asc");
  el.commitView("demo", "new");
  assert.equal(el._views.demo.length, 10);
  assert.ok(!el._views.demo.some(v => v.name === "new") && el._views.demo[9].name === "v9");
});

test("the scan health banner shows only for a failed or an old scan, with the phase and the last good scan", () => {
  const { el } = panel("en");
  const meta = state => ({ ...DATA.meta, scan_health: { state, failed_phase: "automations", last_success_at: "2026-10-11T14:02:00+00:00", consecutive_failures: 3, error: "RuntimeError: boom" } });
  el.data = { ...DATA, meta: meta("ok") };
  assert.equal(el.healthBanner(), "");
  el.data = { ...DATA, meta: meta("failed") };
  assert.ok(el.healthBanner().includes("automations") && el.healthBanner().includes("3 failures in a row") && el.healthBanner().includes("boom"));
  el.data = { ...DATA, meta: meta("stale") };
  assert.ok(el.healthBanner().includes("No scan has succeeded since"));
});

test("blueprints tab, notification switch, diagnostics without names and the weekly report", async () => {
  const { el, shadow, downloads } = panel("en");
  el.view = "maintenance"; el.viewTab = { maintenance: "blueprints" };
  el.blueprints = { available: true, unused: 1, missing: 1, broken: 0, domains: [
    { domain: "automation", total: 2, unused: [{ path: "a/idle.yaml", name: "Idle" }], missing: [{ path: "a/gone.yaml", users: [{ id: "automation.c", name: "C" }], count: 1 }], broken: [] },
    { domain: "script", total: 0, unused: [], missing: [], broken: [] }] };
  el._blueprintsRequested = true;
  el.render();
  assert.ok(shadow.innerHTML.includes("a/gone.yaml") && shadow.innerHTML.includes("Idle") && shadow.innerHTML.includes("data-bp-refresh"));
  assert.ok(shadow.innerHTML.includes('data-bp-open="automation/a/idle.yaml"'), "rows open the detail");
  el.bpOpen = "automation/a/idle.yaml"; el._bpDetailKey = "automation/a/idle.yaml";
  el.bpDetail = { available: true, user_count: 1, size: 1200, modified: "2026-10-01T10:00:00+00:00", min_version: "2024.10.0", inputs: [{ key: "light", name: "Light", section: "", selector: "entity", has_default: false, default: null, description: null }],
    users: [{ id: "automation.c", name: "C", inputs: [{ key: "light", state: "missing_entity", value: "light.gone" }] }] };
  el.viewTab.blueprint = "inputs"; el.render();
  assert.ok(shadow.innerHTML.includes("Light") && shadow.innerHTML.includes("No default, must be set"));
  el.viewTab.blueprint = "users"; el.render();
  assert.ok(shadow.innerHTML.includes("light.gone") && shadow.innerHTML.includes("entity missing"));
  el.viewTab.blueprint = "technical"; el.render();
  assert.ok(shadow.innerHTML.includes("2024.10.0"));
  el.bpOpen = "";
  el.view = "settings"; el.settingsTab = "scan";
  el.data = { ...DATA, meta: { ...DATA.meta, notify: true } };
  el.render();
  assert.ok(/data-notify="references" checked/.test(shadow.innerHTML));
  const diag = JSON.stringify(el.diagnosticsData());
  assert.ok(!diag.includes("sensor.a") && diag.includes("findings_by_rule"), "numbers only, no ids");
  el.data = DATA;
  el.compare = { available: true, baseline_at: "2026-10-01T00:00:00+00:00", baselines: [], status_changes: { total: 0, items: [] }, new_findings: { total: 1, items: [DATA.findings[0]] }, resolved_findings: { total: 0, items: [] }, new_objects: { total: 0, items: [] }, removed_objects: { total: 0, items: [] } };
  await el.weeklyReport();
  assert.ok(downloads.at(-1).text.includes("# Housekeeper report") && downloads.at(-1).text.includes("sensor.a"));
});

test("orphaned statistics are selected and turned into a purge plan, which asks for the word; replacements get successor hints", async () => {
  const { el, shadow } = panel("en");
  const orphans = [{ statistic_id: "sensor.old_power", unit: "W", has_mean: true, in_energy: false }, { statistic_id: "sensor.grid", unit: "kWh", has_sum: true, in_energy: true }];
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, orphaned_statistics: orphans,
    objects: [...DATA.objects, { object_type: "entity", object_id: "sensor.new_power", name: "N", status: "active", unit: "W" }] };
  el.view = "unreferenced"; el.unrefTab = "statistics"; el._orphanLastRequested = true;
  el.render();
  assert.ok(shadow.innerHTML.includes('data-psel="sensor.old_power"') && shadow.innerHTML.includes('data-psel="sensor.grid"'), "an Energy series can be picked: it can be moved");
  el.purgeSel.add("sensor.old_power"); el.purgeSel.add("sensor.grid"); el.purgeOpen = true;
  assert.deepEqual([...el.purgeIds()], ["sensor.old_power"], "deleting skips what the Energy dashboard uses");
  el.render();
  assert.ok(!/data-purge-run disabled/.test(shadow.innerHTML), "making the preview needs no word: the plan asks for it");
  const asked = [];
  el._hass = { language: "en", callWS: async msg => { asked.push(msg); return { plan_id: "p9", status: "dry_run", actions: [], summary: {} }; } };
  el.load = async () => {};
  await el.purgeRun();
  assert.equal(JSON.stringify(asked[0]), JSON.stringify({ type: "ha_housekeeper/plan_create", actions: [{ kind: "purge_statistics", object_id: "sensor.old_power", states: true }] }));
  assert.equal(el.purgeSel.size, 0);
  assert.equal(el.view, "plan");
  assert.equal(el.plan.plan_id, "p9");
  assert.equal(el.planWord({ actions: [{ kind: "purge_statistics", executable: true }] }), "DELETE");
  assert.equal(el.successorsOf("sensor.power_new", "W")[0].object_id, "sensor.new_power");
});

test("the layout puts levels in columns without overlapping nodes", () => {
  const { el } = graphPanel();
  const model = el.graphModel(el.graphSelected, "entity:sensor.e", { depth: 3 });
  const layout = el.graphLayout(model), x = key => layout.at.get(key).x;
  assert.ok(x("config_entry:C") < x("device:D") && x("device:D") < x("entity:sensor.e") && x("entity:sensor.e") < x("script:script.s") && x("script:script.s") < x("automation:automation.b"));
  const boxes = [...layout.at.values()];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    assert.ok(a.x + layout.W <= b.x || b.x + layout.W <= a.x || a.y + layout.H <= b.y || b.y + layout.H <= a.y, "no two nodes overlap");
  }
  assert.ok(boxes.every(b => b.y >= 0 && b.y + layout.H <= layout.height + 0.001));
});

test("edges that share a side of a node leave it at different heights", () => {
  const { el, shadow } = graphPanel();
  el.graphDepth = 3;
  el.render();
  const starts = [...shadow.innerHTML.matchAll(/<path class="gedge[^"]*" d="M([\d.]+),([\d.]+) /g)].map(m => `${m[1]},${m[2]}`);
  assert.ok(starts.length > 1);
  const ends = [...shadow.innerHTML.matchAll(/ ([\d.]+),([\d.]+)" (?:marker-end|marker-start)/g)].map(m => `${m[1]},${m[2]}`);
  const both = [...starts, ...ends], rep = both.filter((x, i) => both.indexOf(x) !== i);
  assert.equal(rep.length, 0, "no two edge ends coincide");
});

test("a long journal and long relation groups get a search box", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  el.view = "cleanup";
  el.journal = Array.from({ length: 8 }, (_, i) => ({ plan_id: `p${i}`, created_at: `2026-10-0${i + 1}T10:00:00+00:00`, status: "verified", summary: { total: 1, ok: 1, review: 0, blocked: 0 } }));
  el.view = "journal";
  el.render();
  assert.ok(shadow.innerHTML.includes('data-lq="journal"'));
  el.lv.journal.q = "zzz";
  el.render();
  assert.ok(!shadow.innerHTML.includes("data-plan-open="));
});

test("the graph is an SVG with focusable nodes, edge directions and text for what colour shows", () => {
  const { el, shadow } = graphPanel();
  el.graphDepth = 3;
  el.data.edges.push({ source: "automation:automation.a", target: "script:script.s", relation: "TARGETS", confidence: "certain" }); el._memo = null; // a loop with S targeting A
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes('<svg class="graphsvg" role="group" aria-label="Dependency graph of'));
  assert.equal((html.match(/<g class="gnode[^"]*" data-graph="[^"]+" tabindex="0" role="button"/g) || []).length, 6, "every node but the centre can be opened with the keyboard");
  assert.equal((html.match(/class="gnode center"/g) || []).length, 1);
  assert.ok(html.includes("Orphaned") || html.includes("Verwaist") || /Entity · \w+/.test(html), "status stands in the node as text");
  assert.ok(html.includes("missing") && html.includes('class="gnode missing"'), "a missing target is marked and says so");
  assert.ok(/class="gedge prob"/.test(html) && /class="gedge cycle"/.test(html));
  // the arrow follows the flow of the value: device D provides E (left to right) and E feeds automation A (left to right), both arrows at the right end
  const device = /<path class="gedge" d="[^"]+" marker-end="url\(#hk-arrow\)"><title>device:D → entity:sensor.e/.test(html);
  const automation = /<path class="gedge" d="[^"]+" marker-end="url\(#hk-arrow\)"><title>automation:automation.a → entity:sensor.e/.test(html);
  assert.ok(device && automation, "arrows follow the flow of the value");
  assert.ok(html.includes("Missing targets: 1") && html.includes("Probable relations: 1") && html.includes("Cycles: 1"));
  assert.ok(html.includes("Solid: certain") && !html.includes('data-fold="graph_legend"'), "the legend is always shown");
});

test("the graph bar switches between list and graph, sets depth and filters", () => {
  const { el, shadow } = graphPanel("en", "list");
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes('data-pref="graphMode|graph"') && html.includes('aria-pressed="false"'));
  assert.ok(!html.includes('<svg class="graphsvg"') && html.includes('<div class="path">'), "the list is the default");
  el.prefs = { ...el.prefs, graphMode: "graph" };
  el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes('<svg class="graphsvg"') && !html.includes('<div class="path">'));
  for (const text of ["Levels", "Filter", "What breaks when removed?"]) assert.ok(html.includes(text), text);
  el._colOpen = "graph:filter"; el.render();
  assert.ok(shadow.innerHTML.includes('data-graph-rel="TRIGGERS_ON"') && shadow.innerHTML.includes("Certain only"), "the relation filter lists the relations that exist");

  const depthButtons = [1, 2, 3].map(n => ({ dataset: { graphDepth: String(n) } }));
  const relation = { dataset: { graphRel: "TRIGGERS_ON" } }, conf = { dataset: {} }, more = {}, impact = {};
  shadow.querySelectorAll = selector => ({ "[data-graph-depth]": depthButtons, "[data-graph-rel]": [relation], "[data-graph-sure]": [conf] }[selector] || []);
  shadow.querySelector = selector => ({ "[data-graph-impact]": { addEventListener: (_, fn) => { impact.fn = fn; } }, "[data-graph-more]": { addEventListener: (_, fn) => { more.fn = fn; } } }[selector] || null);
  el.render();
  depthButtons[2].onclick();
  assert.equal(el.graphDepth, 3);
  relation.onclick();
  assert.equal(el.graphRel, "TRIGGERS_ON");
  conf.onclick();
  assert.equal(el.graphConf, "certain");
  impact.fn();
  assert.equal(el.graphImpact, true);
  more.fn();
  assert.equal(el.graphLimit, 80);
});

test("on a narrow screen only the list is offered", () => {
  const { el, shadow } = graphPanel("en", "graph");
  const narrow = { matchMedia: () => ({ matches: false }) };
  const env = panel("en", narrow);
  env.el.data = graphData(); env.el.prefs = { ...env.el.prefs, graphMode: "graph" }; env.el.graphSelected = env.el.findObject("entity:sensor.e"); env.el.view = "graph";
  assert.equal(env.el.canGraph(), false);
  env.el.render();
  assert.ok(!env.shadow.innerHTML.includes('<svg class="graphsvg"') && env.shadow.innerHTML.includes('<div class="path">'));
  assert.ok(!env.shadow.innerHTML.includes("graphMode|"), "no switch without room for the graph");
  assert.equal(el.canGraph(), true);
  assert.ok(shadow !== undefined);
});

test("what breaks when the object is removed is highlighted, others fade", () => {
  const { el, shadow } = graphPanel();
  el.graphDepth = 2; el.graphImpact = true;
  el.render();
  const html = shadow.innerHTML;
  assert.ok(/<g class="gnode hit" data-graph="automation:automation.a"/.test(html) && /aria-label="Automation: Automation A, [^"]*breaks"/.test(html));
  assert.ok(/<g class="gnode gdim" data-graph="device:D"/.test(html));
  assert.ok(/class="gedge hit"/.test(html));
  const auto = graphPanel();
  auto.el.graphSelected = auto.el.findObject("automation:automation.a");
  auto.el.render();
  assert.ok(!auto.shadow.innerHTML.includes("data-graph-impact"), "nothing breaks when an automation goes: no button");
});

test("graph nodes open with Enter and Space and recentre the graph", () => {
  const { el, shadow } = graphPanel();
  const node = { dataset: { graph: "automation:automation.a" } };
  node.target = node;
  shadow.querySelectorAll = selector => (selector === "tr[data-object], g[data-graph]" ? [node] : selector === "[data-graph]" ? [node] : []);
  el.render();
  assert.equal(typeof node.onclick, "function");
  const ev = { key: "Enter", target: node, preventDefault() { this.prevented = true; } };
  node.onkeydown(ev);
  assert.ok(ev.prevented);
  assert.equal(el.graphSelected.object_id, "automation.a", "SVG nodes have no click(), so the handler is called directly");
  assert.equal(el.graphLimit, 40);
});

test("a large installation renders every view within generous time limits", () => {
  const { el } = panel("en");
  el.data = makeLoadFixture(8000);
  const views = ["overview", "inventory", "findingsNav", "unreferenced", "cleanup", "graph", "changes", "batteries"];
  const timings = {};
  for (const view of views) {
    el.view = view; el.pages = {};
    const started = performance.now();
    el.render();
    timings[view] = performance.now() - started;
  }
  // Limits are far above what a run takes (a few milliseconds) so only a real regression trips them.
  for (const [view, ms] of Object.entries(timings)) assert.ok(ms < 1500, `${view} took ${Math.round(ms)} ms`);
  // The expensive parts are cached: a second render of the same list is cheap.
  el.view = "inventory";
  const again = performance.now();
  el.render();
  assert.ok(performance.now() - again < 500);
  // Detail, relations and impact of one object stay fast with 8,000 objects and their edges.
  const entity = el.data.objects.find(o => o.object_type === "device");
  const started = performance.now();
  el.selected = entity; el.details = new Map(); el.detailTab = "relations"; el.render();
  el.detailTab = "overview"; el.render();
  assert.ok(performance.now() - started < 1500, "an object page");
  const graph = performance.now();
  el.selected = null; el.view = "graph"; el.graphSelected = entity; el.prefs = { ...el.prefs, graphMode: "graph" }; el.graphDepth = 3; el.render();
  assert.ok(performance.now() - graph < 1500, "the graph");
});

test("the whole confirmation flow works end to end against a scripted backend", async () => {
  const sent = [], snapshots = [];
  const action = { kind: "remove_entity", object_id: "sensor.old", name: "Old", verdict: "ok", executable: true, reasons: [], used_by: [] };
  const plan = (status, extra = {}) => ({ plan_id: "p1", created_at: new Date().toISOString(), status, executed: status !== "dry_run", summary: { total: 1, ok: 1, review: 0, blocked: 0 }, actions: [{ ...action, ...(extra.result ? { result: extra.result } : {}) }], ...(extra.plan || {}) });
  const statuses = [
    { progress: { running: true, phase: "backup" }, plan: plan("backup") },
    { progress: { running: true, phase: "running", done: 0, total: 1 }, plan: plan("running", { plan: { backup: { job_id: "j1", at: "2026-10-07T10:01:00+00:00" } } }) },
    { progress: { running: false }, plan: plan("verified", { result: { state: "done" }, plan: { backup: { job_id: "j1", at: "2026-10-07T10:01:00+00:00" }, verification: { ok: true, checks: [] } } }) },
  ];
  let undone = false;
  const { el, shadow } = panel("en", { setTimeout: fn => { fn(); return 0; } });
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "entity", object_id: "sensor.old", name: "Old", status: "disabled" }] };
  el._hass = { language: "en", callWS: async msg => {
    sent.push(msg.type.replace("ha_housekeeper/", ""));
    switch (msg.type) {
      case "ha_housekeeper/plan_create": return plan("dry_run");
      case "ha_housekeeper/plan_confirm": return { plan_id: "p1", token: "tok", execute: ["sensor.old"], needs_acknowledgement: [] };
      case "ha_housekeeper/plan_execute": assert.equal(msg.token, "tok"); return { started: true };
      case "ha_housekeeper/plan_status":
        if (undone) return { progress: { running: false }, plan: plan("undone", { result: { state: "undone" }, plan: { backup: { job_id: "j1", at: "2026-10-07T10:01:00+00:00" }, verification: { ok: true, checks: [] } } }) };
        return statuses.shift() || statuses.at(-1);
      case "ha_housekeeper/plan_undo": undone = true; return { results: [{ object_id: "sensor.old", outcome: "undone" }], status: "undone" };
      default: return el.data;
    } } };
  const render = el.render.bind(el);
  el.render = () => {
    render();
    if (el.plan) snapshots.push({ steps: stepStates(el.planSteps(el.plan, Boolean(el.confirmation))), live: el.liveStatus(), scanDisabled: el.cleanupRunning() });
  };
  el.view = "cleanup"; el.cleanupKind = "remove_entity"; el.cleanupSel = new Set(["sensor.old"]);

  await el.createPlan();
  assert.equal(el.plan.status, "dry_run");
  assert.ok(shadow.innerHTML.includes("data-plan-confirm"), "the plan asks for confirmation");
  assert.equal(stepStates(el.planSteps(el.plan, false)), "Select:done Analysis:current Confirm:todo Backup:todo Run:todo Verify:todo");

  await el.confirmPlan();
  assert.equal(el.confirmation.token, "tok");
  assert.ok(!shadow.innerHTML.includes("data-confirm-word") && !shadow.innerHTML.includes("data-plan-execute"), "one step, no word is typed");

  await el.executePlan();
  for (let i = 0; i < 100 && el._polling; i++) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(el._polling, null, "polling ended");
  assert.equal(el.plan.status, "verified");
  const seen = snapshots.map(s => s.steps);
  assert.ok(seen.includes("Select:done Analysis:done Confirm:done Backup:current Run:todo Verify:todo"), "the backup step was shown while it ran");
  assert.ok(seen.some(s => s.includes("Backup:done Run:current")), "then the run");
  assert.equal(seen.at(-1), "Select:done Analysis:done Confirm:done Backup:done Run:done Verify:done");
  assert.ok(snapshots.some(s => s.live.includes("Backup running")) && snapshots.some(s => s.scanDisabled), "screen readers and the scan button follow the run");
  assert.equal(JSON.stringify(sent.filter(type => type !== "plan_list").slice(0, 8)), JSON.stringify(["plan_create", "backup_health", "plan_confirm", "plan_execute", "plan_status", "plan_status", "plan_status", "inventory"]));
  assert.ok(shadow.innerHTML.includes("data-undo-all") && shadow.innerHTML.includes("Created"), "undo and the backup record are offered");
  el.undoAsk = "all"; el.render();
  assert.ok(shadow.innerHTML.includes("data-undo-all-yes") && !shadow.innerHTML.includes("data-undo-all>"), "undo asks before it goes");

  await el.undoPlan();
  assert.equal(el.undoAsk, null);
  assert.equal(el.plan.status, "undone");
  assert.ok(el.undoMessage.includes("Old: restored"));
  assert.ok(!el.cleanupRunning());
});

const RELIABILITY = {
  available: true, busy: false, cached: false, took_ms: 2800, window_days: 7,
  entries: [
    { entry_id: "e1", title: "Cloud <b>Hub</b>", domain: "hue", state: "setup_retry", reauth: true, entities: 12, permanent: 2, availability: 93.4, shared_outages: 3, longest_outage: 7200, layer: "cloud", last_disruption: { end: 1791470000, seconds: 3600, shared: true } },
    { entry_id: "e2", title: "Local Box", domain: "zha", state: "loaded", reauth: false, entities: 5, permanent: 0, availability: 100, shared_outages: 0, longest_outage: 0, layer: null, last_disruption: null },
    { entry_id: "e9", title: "Dead Gate", domain: "shelly", state: "setup_error", reauth: false, entities: 0, permanent: 6, dead: true, availability: null, shared_outages: 0, longest_outage: 0, layer: null, last_disruption: null },
  ],
};

test("the reliability view lists the worst integration first with numbers, words and the guessed layer", async () => {
  const { el, shadow } = panel("en");
  el.data = DATA; el.view = "reliability";
  el._hass = { language: "en", callWS: async () => RELIABILITY };
  el.render();
  assert.ok(shadow.innerHTML.includes("Evaluating the recorder"));
  await el.loadReliability();
  const html = shadow.innerHTML;
  for (const text of [el.t("relTabIntegrations"), "Cloud &lt;b&gt;Hub&lt;/b&gt;", "93.4 %", "12 entities", "2 h", "probably the cloud or its API", "Re-authentication open", "setup_retry", "No disruption", "calculated in 2.8 s", "24 hours", "7 days", "30 days"]) assert.ok(html.includes(text), text);
  assert.ok(html.indexOf("Dead Gate") < html.indexOf("Cloud &lt;b&gt;") && html.indexOf("Cloud &lt;b&gt;") < html.indexOf("Local Box"), "the dead one first");
  assert.ok(!html.includes("<b>Hub</b>"));
  assert.ok(html.includes("Down all the time") && html.includes("6 entities, the whole window") && !html.includes("Avg per integration"), "the average stands in the area tile only");
  assert.ok(!html.includes("Re-authentication open</button>") && html.includes('data-jump="findingsNav" data-filter="config_entry.reauth"'), "without the integration in the inventory: the findings asking for a login");
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "config_entry", object_id: "e1", name: "Cloud Hub", domain: "hue", status: "problem" }] };
  el.render();
  assert.ok(shadow.innerHTML.includes('role="link" tabindex="0" data-object="config_entry:e1"'), "the pill of an integration opens that integration, not every login");
});

test("reliability rows open the integration, and its detail page shows the numbers with the affected entities", async () => {
  const { el, shadow } = panel("en");
  const entry = { object_type: "config_entry", object_id: "e1", name: "Hue", status: "active", state: "loaded", domain: "hue" };
  el.data = { ...DATA, monitor: [{ id: "m1", name: "Light <b>function</b>", enabled: true, members: [{ object_key: "entity:light.a" }] }], objects: [...DATA.objects.filter(o => o.object_type !== "config_entry"), entry, { object_type: "entity", object_id: "light.a", name: "Lamp A", config_entry_id: "e1", status: "active" }] };
  el.view = "reliability";
  const days = Array.from({ length: 8 }, (_, i) => ({ date: `2026-10-0${i + 1}`, seconds: i === 2 ? 7200 : i === 5 ? 300 : 0 }));
  const periods = [{ start: 1791470000, end: 1791477200, seconds: 7200, kind: "shared", affected: 9 }];
  const withEntities = { ...RELIABILITY, computed_at: 1791470000, entries: [{ ...RELIABILITY.entries[0], days, periods, period_total: 3, affected_total: 20, affected: [{ entity_id: "light.a", name: "Lamp <i>A</i>", availability: 91.2 }] }, RELIABILITY.entries[1]] };
  el._hass = { language: "en", callWS: async () => withEntities };
  await el.loadReliability();
  const list = shadow.innerHTML;
  assert.ok(list.includes('data-object="config_entry:e1"'), "known entries open");
  assert.ok(!list.includes('data-object="config_entry:e2"'), "unknown entries stay plain rows");
  el.selected = entry; el.view = "detail"; el.detailTab = "reliability";
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes('data-detail-tab="reliability"'));
  for (const text of ["Entities with downtime (20)", "Lamp &lt;i&gt;A&lt;/i&gt;", "91.2 %", 'data-object="entity:light.a"', "Showing the 1 with the lowest availability of 20"]) assert.ok(html.includes(text), text);
  for (const text of ["Outage periods (3)", "9 of 14 entities", ">Shared<", 'class="problem short"', 'class="problem"', "Showing the last 1 of 3.", "Carries the house functions", 'data-monitor-last="m1"', "Light &lt;b&gt;function&lt;/b&gt;"]) assert.ok(html.includes(text), text);
  const facts = el.knownCard(entry, "config_entry:e1");
  assert.ok(facts.includes("Availability (7 days)") && facts.includes("93.4 %"));
  assert.ok(el.knownCard({ ...entry, status: "problem", reauth: true }, "config_entry:e1").includes("New login open"), "a loaded entry that wants a login says so");
  el.selected = { ...entry, object_id: "e3" }; el.detailTab = "reliability"; el.render();
  assert.ok(!shadow.innerHTML.includes('data-detail-tab="reliability"'), "no tab without numbers");
});

test("a window longer than the recorder keeps gets a note, in reliability and in the write load", () => {
  const { el } = panel("en");
  assert.ok(el.keepNote({ keep_days: 10, window_days: 30 }).includes("keeps only 10 days"));
  assert.equal(el.keepNote({ keep_days: 10, window_days: 7 }), "");
  assert.equal(el.keepNote({ keep_days: null, window_days: 30 }), "");
});

test("an old reliability reply is shown at once and renewed once in the background", async () => {
  const calls = [];
  const { el, shadow } = panel("en");
  el.data = DATA; el.view = "reliability";
  el._hass = { language: "en", callWS: async msg => { calls.push({ ...msg }); return msg.refresh ? { ...RELIABILITY, stale: false } : { ...RELIABILITY, stale: true, age_seconds: 3600, computed_at: 1791470000 }; } };
  await el.loadReliability();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.stringify(calls.map(c => c.refresh)), "[false,true]", "one renewal, no loop");
  assert.ok(!el.reliability.stale);
  el.reliability = { ...RELIABILITY, stale: true, age_seconds: 3600, computed_at: 1791470000 };
  assert.ok(el.reliabilityView().includes("As of "), "the age is named");
});

const AUTO_PAUSE = {
  settings: { enabled: false, attempts: 20, hours: 6, house_functions: false }, exclude: [], log: [["2026-10-23T12:00:00+00:00", "paused", "Ravensburg"]],
  schedule: { offsets: [1, 2, 3], end_hours: 168 },
  paused: [{ entry_id: "e1", title: "Ravensburg", domain: "waste_collection_schedule", since: "2026-10-23T10:00:00+00:00", next: "2026-10-23T13:00:00+00:00", reason: "auto", failures: 41, done: 1, exhausted: false }],
  candidates: [{ entry_id: "e2", title: "Strompreise", domain: "tibber", state: "loaded", attempts: 3, excluded: false, house_function: false }],
  pausable: [{ entry_id: "e2", title: "Strompreise", domain: "tibber", state: "loaded", warn: [] }],
};

test("the Auto-Pause page shows without the recorder numbers and offers pause, try and exclusion", () => {
  const { el } = panel("en");
  el._hass.callWS = async () => AUTO_PAUSE;
  el.data = DATA; el.view = "autopause"; el.autoPause = AUTO_PAUSE; el._apRequested = true; el._apKey = "";
  const html = el.autoPauseView();
  assert.ok(html.includes("Ravensburg") && html.includes("data-ap-try") && html.includes("data-ap-never") && html.includes("Try 2 of 3"));
  assert.ok(!html.includes("Under observation"));
  el.autoPause = { ...AUTO_PAUSE, candidates: [{ ...AUTO_PAUSE.candidates[0], window: 5, state: "setup_retry" }] };
  const watching = el.autoPauseView();
  assert.ok(watching.includes("With failed attempts") && watching.includes("5 of 20 failed attempts in 6 h") && watching.includes("would be paused at 20") && watching.includes("width:25%"));
  el.autoPause = AUTO_PAUSE;
  assert.ok(el.autoPausePage().includes("data-ap-refresh") && el.apPageParts("e2", "loaded").menu.some(e => e[2].includes("data-ap-send")) && el.apPageParts("e2", "setup_retry").primary.includes("data-ap-send"));
  assert.ok(el.apReliabilityNote().includes('data-jump="autopause"'), "the reliability page leads to a running pause");
});

test("the menu Monitoring says the state of each view in words, and old links land on the new pages", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, vacation: { active: true } }, reminders: [{ state: "due" }, { state: "due" }] };
  el.autoPause = { ...AUTO_PAUSE, paused: [] }; el.policies = { rules: [{ enabled: true, count: 3 }] };
  el.render();
  const html = shadow.innerHTML;
  for (const word of ["2 due", "off", "3 violations", "Vacation on"]) assert.ok(html.includes(`navst" title=`) && html.includes(`>${word}</span>`), word);
  for (const [search, view, tab] of [["?view=reliability&tab=autopause", "autopause", undefined], ["?view=maintenance&tab=goals", "policies", "goals"]]) {
    const window = { location: { search, pathname: "/ha-housekeeper" }, history: { replaceState() {} } };
    const other = panel("en", { window }).el;
    other.data = DATA; other.applyUrl();
    assert.equal(`${other.view}|${other.viewTab?.[other.view]}`, `${view}|${tab}`, search);
  }
});

test("a running pause is a maintenance row of the overview, a used-up one an open row, and a failing integration offers the pause", () => {
  const { el } = panel("en");
  el.data = DATA; el._apRequested = true; el._apKey = DATA.meta?.scanned_at || "";
  el.autoPause = { ...AUTO_PAUSE, paused: [AUTO_PAUSE.paused[0], { ...AUTO_PAUSE.paused[0], entry_id: "e9", title: "Old", exhausted: true }] };
  const items = el.apTodoItems();
  assert.equal(JSON.stringify(items.map(i => [i.key, i.area, i.tone])), JSON.stringify([["autopause_exhausted", "state", "warn"], ["autopause", "care", "warn"]]));
  assert.ok(items[1].text === "Ravensburg is paused" && items[1].hintText.startsWith("Try 2 of 3") && items[0].text.includes("7 days"));
  assert.ok(el.apRowMenu("e2", "setup_retry").includes('data-ap-send="e2"') && el.apRowMenu("e2", "loaded") === "" && el.apRowAction("e2") === "" && el.apRowAction("e1").includes("Paused") && el.apRowMenu("e1", "x") === "");
  assert.ok(el.apWouldPause("e2") && !el.apWouldPause("e1"));
});

test("a monitored function of a paused integration says paused instead of Disabled", () => {
  const { el } = panel("en");
  el.data = DATA; el._apRequested = true; el._apKey = DATA.meta?.scanned_at || ""; el.autoPause = AUTO_PAUSE;
  assert.equal(el.apMonitorReason("config_entry:e1", "disabled"), "paused by auto-pause");
  assert.equal(el.apMonitorReason("config_entry:e2", "disabled"), "Disabled");
});

test("the manual pause is picked from the search field of the panel and asks before it pauses", () => {
  const { el } = panel("en");
  const objects = [{ object_type: "config_entry", object_id: "e2", name: "Strompreise", domain: "tibber" }, { object_type: "config_entry", object_id: "e1", name: "Ravensburg", domain: "waste_collection_schedule" }, { object_type: "config_entry", object_id: "e3", name: "Strompreis Nord", domain: "x" }];
  el.data = { ...DATA, objects }; el._apRequested = true; el._apKey = DATA.meta?.scanned_at || ""; el.autoPause = AUTO_PAUSE;
  el.apPickText = "Strom";
  assert.equal(el.pickerResults("autopause").map(o => o.object_id).join(), "e2");
  el.data.objects.push({ object_type: "config_entry", object_id: "e1", name: "Ravensburg" });
  el.autoPause = { ...AUTO_PAUSE, candidates: [{ ...AUTO_PAUSE.candidates[0], entry_id: "e1" }] };
    assert.ok(el.autoPauseView().split('data-object="config_entry:e1"').length >= 3);
  el.autoPause = AUTO_PAUSE;
  el.folds = { ap_manual: true };
  assert.ok(el.autoPauseView().includes('data-picker="autopause"'));
  assert.ok(!el.autoPauseView().includes("ovvis"));
  el._picker = { name: "autopause", open: true, index: 0 };
  assert.ok(el.autoPauseView().includes("ovvis"));
  const page = el.autoPauseView();
  assert.ok(page.indexOf('data-fold="ap_settings"') < page.indexOf('data-fold="ap_manual"') && page.indexOf("Pause automatically") < page.indexOf('data-fold="ap_settings"'));
});

test("the reliability window switch and refresh ask the backend with the right arguments, once per window", async () => {
  const queue = [];
  const { el } = panel("en", { setTimeout: fn => { queue.push(fn); return 0; } });
  const calls = [];
  el._hass.callWS = async msg => { if (msg.type === "ha_housekeeper/auto_pause") return AUTO_PAUSE; calls.push(msg); return RELIABILITY; };
  const drain = async () => { while (queue.length) await queue.shift()(); };
  el.data = DATA; el.view = "reliability";
  el.ensureReliability(); el.ensureReliability(); el.render();
  await drain();
  assert.equal(calls.length, 1);
  assert.deepEqual({ ...calls[0] }, { type: "ha_housekeeper/reliability", window_days: 7, refresh: false });
  el.relWindow = 1; el.ensureReliability(); await drain();
  assert.equal(calls[1].window_days, 1);
  el.relWindow = 30; el.ensureReliability(); await drain();
  assert.equal(calls[2].window_days, 30);
  await el.loadReliability(true);
  assert.equal(calls[3].refresh, true);
});

const UNSTABLE = {
  total: 31, items: [
    { entity_id: "sensor.<b>x</b>", name: "Flatter <i>1</i>", entry_id: "e1", entry_title: "Zigbee", episodes: 12, per_day: 1.7, total_seconds: 4800, mean_seconds: 400, level: "flapping", pattern_hour: 23, used: 2 },
    { entity_id: "sensor.y", name: "Wackler", entry_id: "e1", entry_title: null, episodes: 4, per_day: 0.6, total_seconds: 120, mean_seconds: 30, level: "unstable", pattern_hour: null, used: 0 },
  ],
};

const RUNS = {
  schema: 1, window_days: 7, since: "2026-10-01T08:00:00+00:00", total: 3,
  items: [
    { object_type: "automation", entity_id: "automation.flur", name: "Flur <b>Licht</b>", status: "active", runs: 48, ok: 30, errors: 18, conditions: 0, mean_ms: 1200, max_ms: 95000, per_day: [2, 5, 8, 9, 7, 9, 8], lower_bound: true,
      findings: [{ kind: "failing", level: "warn", errors: 18, runs: 48, step: "action/2", step_count: 12 }, { kind: "long_wait", level: "info", seconds: 600 },
        { kind: "after_update", level: "warn", event: "ha_version", to: "2026.10.0", rate_before: 5, rate_after: 40 }] },
    { object_type: "script", entity_id: "script.nacht", name: "Nacht", status: "active", runs: 6, ok: 0, errors: 6, conditions: 0, mean_ms: null, max_ms: null, per_day: [0, 0, 1, 2, 1, 1, 1], lower_bound: false,
      findings: [{ kind: "never_ok", level: "red", runs: 6 }] },
    { object_type: "automation", entity_id: "automation.heizung", name: "Heizung", status: "active", runs: 140, ok: 140, errors: 0, conditions: 0, mean_ms: 300, max_ms: 900, per_day: [20, 20, 20, 20, 20, 20, 20], lower_bound: false, findings: [] },
  ],
};

test("the runs view loads once per visit and counts again on request", async () => {
  const queue = [];
  const { el } = panel("en", { setTimeout: fn => { queue.push(fn); return 0; } });
  const calls = [];
  el._hass.callWS = async msg => { calls.push(msg); return RUNS; };
  const drain = async () => { while (queue.length) await queue.shift()(); };
  el.data = DATA; el.view = "runs"; el.viewTab = { runs: "runs" };
  el.ensureRuns(); el.ensureRuns(); el.render();
  await drain();
  assert.equal(calls.length, 1);
  assert.deepEqual({ ...calls[0] }, { type: "ha_housekeeper/automation_runs" });
  await el.loadRuns();
  assert.equal(calls.length, 2);
});

test("conflicts and loops show their stage and escape names", () => {
  const { el } = panel("en");
  el.folds = { runs_conflicts: true };
  const html = el.conflictsPanel({ conflicts: { items: [
    { kind: "opposing", stage: "confirmed", days: 3, entity_id: "light.hall", automations: [{ entity_id: "automation.on", name: "On <i>x</i>" }, { entity_id: "automation.off", name: "Off" }], commands: ["light.turn_on", "light.turn_off"], reason: "trigger", detail: "sensor.door" },
    { kind: "loop", stage: "static", days: 0, entities: ["sensor.x", "sensor.y"], automations: [{ entity_id: "automation.a", name: "A" }] }] } });
  assert.ok(html.includes("repeated") && html.includes("possible") && html.includes("sensor.x</code> → <code>sensor.y"));
  assert.ok(!html.includes("<i>x</i>") && html.includes('data-object="automation:automation.on"'));
  assert.ok(html.includes('data-lsort="runs_conflicts|stage|asc"') && html.includes('class="tablewrap lt') && html.includes("Opposing") && html.includes("Loop"), "the conflicts are a table with stage and kind");
  assert.equal(el.conflictsPanel({}), "");
});

test("the graph goes back one node at a time, then to the page it was opened from", () => {
  const { el, shadow } = panel("en");
  const a = { object_type: "entity", object_id: "sensor.a", name: "Alpha", status: "active" };
  const b = { object_type: "entity", object_id: "sensor.b", name: "Beta", status: "active" };
  const c = { object_type: "entity", object_id: "sensor.c", name: "Gamma", status: "active" };
  el.data = { ...DATA, objects: [...DATA.objects, a, b, c] };
  el.selected = a; el.view = "detail"; el.detailTab = "technical";
  el.openGraph(a);
  assert.equal(el.view, "graph"); assert.equal(el.selected, null);
  assert.equal(el.graphBackLabel(), "Alpha", "the first back goes to the detail page");
  el.noteGraphStep(b); el.graphSelected = b;
  el.noteGraphStep(c); el.graphSelected = c;
  assert.equal(el.graphBackLabel(), "Beta");
  assert.ok(shadow.innerHTML.includes('data-action="graph-back"') || el.graph().includes('data-action="graph-back"'));
  el.graphBack();
  assert.equal(el.graphSelected, b);
  el.graphBack();
  assert.equal(el.graphSelected, a);
  el.graphBack();
  assert.equal(el.selected, a, "back on the detail page");
  assert.equal(el.detailTab, "technical", "with the tab it was left on");
  assert.equal(el.graphOrigin, null);
  assert.equal(el.graphBackLabel(), "");
});

test("leaving a page through a link keeps it for back, the menu clears the trail", () => {
  const { el } = panel("en");
  el.data = DATA; el.view = "overview";
  el.noteJump("findingsNav"); el.view = "findingsNav";
  el.noteJump("findingsNav");
  assert.equal(el.viewTrail.length, 1, "no step for the page we are on");
  assert.ok(el.heading().includes('data-action="view-back"') && el.heading().includes("Back to"));
  el.viewBack();
  assert.equal(el.view, "overview");
  assert.equal(el.viewTrail.length, 0);
  assert.ok(!el.heading().includes('data-action="view-back"'));
});

test("going back from a detail page restores the tab the previous one was left on", async () => {
  const { el } = panel("en");
  const a = { object_type: "entity", object_id: "sensor.a", name: "Alpha", status: "active" };
  const b = { object_type: "entity", object_id: "sensor.b", name: "Beta", status: "active" };
  el.data = { ...DATA, objects: [...DATA.objects, a, b] };
  el._hass = { language: "en", callWS: async () => ({}) };
  await el.openObject(a);
  el.detailTab = "relations";
  await el.openObject(b);
  assert.equal(el.detailTab, "overview");
  el.goBack();
  assert.equal(el.selected, a); assert.equal(el.detailTab, "relations");
  el.goBack();
  assert.equal(el.selected, null);
});

test("back from the page Fix opens the page of the object it came from; a form of the page does not turn up there", async () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.b", topic: "down", classification: "unavailable", impact: "low", ignored: false };
  const a = { object_type: "entity", object_id: "sensor.a", name: "Alpha", status: "active" };
  const b = { object_type: "entity", object_id: "sensor.b", name: "Beta", status: "unavailable" };
  const c = { object_type: "entity", object_id: "sensor.c", name: "Gamma", status: "active" };
  el.data = { ...DATA, objects: [a, b, c], findings: [f], causes: [] };
  el._hass = { language: "en", callWS: async () => ({ ways: [] }) };
  el.fcRecCard = () => ({ act: "later", head: "Later.", body: "Short." });
  el.view = "inventory";
  await el.openObject(a); await el.openObject(b); el.detailTab = "actions";
  el.openFix("k"); await new Promise(r => setTimeout(r, 0));
  assert.ok(el.heading().includes("Back to Beta"));
  assert.equal(el.decide?.kind, "snooze");
  await el.openObject(b);
  assert.ok(!el.findingRows("entity:sensor.b", b).includes("data-decide-form"), "the object over the page shows its buttons");
  el.goBack(); el.viewBack();
  assert.equal(el.view, "inventory"); assert.equal(el.selected, b); assert.equal(el.detailTab, "actions"); assert.equal(el.decide, null);
  el.goBack(); assert.equal(el.selected, a);
  el.goBack(); await el.openObject(c); el.goBack();
  assert.equal(el.selected, null, "a page opened from the list starts a new trail");
});

test("slow recorder views ask again by themselves while another calculation holds the lock, and renew an old reply once", async () => {
  const timers = [];
  const { el } = panel("en", { setTimeout: (fn, ms) => { timers.push([fn, ms]); return 0; } });
  el.data = DATA; el.view = "recorder";
  const calls = [];
  let answer = { available: true, busy: true, findings: [], window_days: 1 };
  el._hass = { language: "en", callWS: async msg => { if (msg.type.endsWith("/storms")) { calls.push(msg.refresh); return answer; } return { available: true, busy: false, findings: [] }; } };
  await el.loadStorms();
  assert.equal(timers.filter(([, ms]) => ms === 8000).length, 1, "one retry is scheduled");
  assert.ok(el.stormsView().includes("asks again by itself"));
  answer = { ...RELIABILITY, available: true, busy: false, stale: true, age_seconds: 3600, computed_at: 1791470000, findings: [], entities: [], integrations: [], events: [], total_rows: 0, per_day: 0, entity_count: 0, event_total: 0 };
  const [retry] = timers.find(([, ms]) => ms === 8000);
  retry();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.stringify(calls), "[false,false,true]", "the stale reply is renewed once with refresh");
  el._busyTries = {};
  for (let i = 0; i < 15; i++) el.followUp("x", "recorder", { busy: true }, () => {}, false);
  assert.equal(timers.filter(([, ms]) => ms === 8000).length <= 13, true, "the retries are limited");
});

test("the runs view searches and filters the table and the list of what stands out, and sorts by column", () => {
  const { el } = panel("en");
  el.data = DATA; el.runs = RUNS; el.view = "runs"; el.viewTab = { runs: "runs" }; el._runsRequested = true;
  assert.ok(!el.runsView().includes('data-lq="runs"'), "a short list needs no search box");
  const st = el.lvState("runs", "runs", "desc");
  st.q = "nacht";
  let html = el.runsView();
  assert.ok(html.includes('data-lq="runs"'), "the box stays while a text is set");
  assert.ok(html.includes("script.nacht") && !html.includes("automation.heizung") && !html.includes("Flur"), "table and attention list are cut");
  st.q = "zzz";
  assert.ok(el.runsView().includes("No matches for these filters."));
  st.q = ""; st.f = { type: "script" };
  html = el.runsView();
  assert.ok(html.includes("script.nacht") && !html.includes("automation.heizung"));
  st.f = { outcome: "errors" };
  html = el.runsView();
  assert.ok(html.includes("script.nacht") && html.includes("automation.flur") && !html.includes("automation.heizung"), "only runs with errors");
  st.f = {}; st.sort = "errors"; st.dir = "desc";
  html = el.runsView();
  assert.ok(html.indexOf("automation.flur") < html.indexOf("script.nacht") && html.indexOf("script.nacht") < html.indexOf("automation.heizung"));
  assert.ok(html.includes('data-lsort="runs|errors|desc"'));
  assert.ok(html.includes("from 3 errors and 20 % of the runs") && html.includes("5 times its own normal (28 days before) and at least 100 runs a day"), "the footnote names the limits");
});

test("reliability and the unstable entities can be searched and filtered", () => {
  const { el } = panel("en");
  el.data = DATA; el.view = "reliability"; el._relRequested = 7;
  const entries = Array.from({ length: 7 }, (_, i) => ({ ...RELIABILITY.entries[1], entry_id: `x${i}`, title: `Box ${i}`, domain: i === 3 ? "zha" : "hue", availability: 99 - i, shared_outages: i === 3 ? 2 : 0, reauth: i === 5, state: i === 6 ? "setup_retry" : "loaded" }));
  const unstable = { total: 7, excluded: {}, items: Array.from({ length: 7 }, (_, i) => ({ entity_id: `sensor.u${i}`, name: `Flatter ${i}`, entry_title: "Hue", level: "unstable", episodes: 3, per_day: 1, total_seconds: 60, mean_seconds: 20, used: 0, pattern_hour: null })) };
  el.reliability = { ...RELIABILITY, entries, unstable, coverage: undefined };
  let html = el.reliabilityView();
  assert.ok(html.includes('data-lq="relentries"') && !html.includes('data-lq="relunstable"'), "the open tab holds its list");
  el.viewTab = { reliability: "unstable" };
  assert.ok(el.reliabilityView().includes('data-lq="relunstable"') && el.reliabilityView().includes('data-lf-set="relunstable|level|unstable"'), "the unstable tab has tiles that set the level filter");
  el.viewTab = {};
  assert.ok(html.indexOf("Box 6") < html.indexOf("Box 0"), "worst availability first");
  el.lvState("relentries", "avail", "asc").f = { state: "outages" };
  html = el.reliabilityView();
  assert.ok(html.includes("Box 3") && !html.includes("Box 0"));
  el.lv.relentries.f = { state: "setup" };
  assert.ok(!el.reliabilityView().includes("Box 3"));
  assert.ok(el.reliabilityView().includes("too small") === false, "five entities are enough for a shared outage");
  el.lv.relentries.f = {}; el.lv.relentries.q = "zha";
  assert.ok(el.reliabilityView().includes("Box 3") && !el.reliabilityView().includes("Box 0"));
  el.lv.relentries.q = ""; el.lvState("relunstable", "", "asc").q = "flatter 4"; el.viewTab = { reliability: "unstable" };
  html = el.reliabilityView();
  assert.ok(html.includes("sensor.u4") && !html.includes("sensor.u2"));
});

test("the load view, the policies and the exposure view have a search box once they are long enough", () => {
  const { el } = panel("en");
  el.data = { ...DATA }; el._stormsRequested = 1; el._exposureRequested = true;
  const entities = Array.from({ length: 7 }, (_, i) => ({ entity_id: `sensor.e${i}`, name: `Laut ${i}`, rows: 10 - i, per_day: 10, no_new_state: 0, attr_bytes: null, peak_hour: null }));
  el.storms = { ...STORMS, entities };
  el.viewTab = { recload: "entities" };
  assert.ok(el.stormsView().includes('data-lq="stormentities"'));
  el.lvState("stormentities", "", "asc").q = "laut 5";
  let html = el.stormsView();
  assert.ok(html.includes("sensor.e5") && !html.includes("sensor.e2"));
  const items = Array.from({ length: 12 }, (_, i) => ({ key: `policy.entity_area|light.l${i}|`, object_type: "entity", object_id: `light.l${i}`, name: `Lampe ${i}`, ignored: false }));
  el.policies = { available: true, enabled: 1, violations: 12, prefixes: {}, rules: [{ id: "entity_area", enabled: true, count: 12, ignored: 0, items }] };
  el._policiesRequested = true;
  html = el.policiesView();
  assert.ok(html.includes('data-lq="polviol"') && html.includes('data-dense="polviol"') && html.includes('data-lsort="polviol|rule|asc"'), "the violations table has search, density control and sortable columns");
  assert.ok(html.includes("data-pol-page") && html.includes('data-lf="polviol|rule"') && html.includes('class="tablewrap lt pols'), "page box in the head, filter by rule");
  el.lvState("polviol", "", "asc").q = "lampe 11";
  html = el.policiesView();
  assert.ok(html.includes("Lampe 11") && !html.includes("Lampe 3"));
  el.exposure = { ...EXPO, findings: [{ kind: "alias_duplicate", level: "warn", assistant: "conversation", alias: "Küche", count: 6, items: Array.from({ length: 6 }, (_, i) => ({ entity_id: `light.k${i}`, name: `Küche ${i}` })) }, EXPO.findings[0]] };
  el.folds = { expo_alias_duplicate: true };
  html = el.exposureView();
  assert.ok(html.includes('data-lq="expofind_alias_duplicate"') && html.includes('data-lsort="expofind_alias_duplicate|name|asc"') && !html.includes('data-lq="exposure"'), "an open finding lists its entities as a table with search and sorting; no search over the page");
  const exposed = { ...EXPO, exposed_entities: Array.from({ length: 7 }, (_, i) => ({ entity_id: `light.ex${i}`, name: `Light ${i}`, assistants: ["conversation"] })) };
  html = el.expoSourceTab(exposed, { id: "conversation", label: "Assist", status: "ok", count: 7 });
  assert.ok(html.includes('data-lq="expo_conversation"') && html.includes('data-dense="expo_conversation"'), "a table of a source offers compact rows");
  assert.ok(html.includes("<table") && html.includes('data-lf="expo_conversation|domain"') && html.includes("mdi:lightbulb-outline") && !html.includes("mdi:chevron-right"), "a source is a table with a domain filter and domain symbols, no arrow");
  el.lvState("expofind_alias_duplicate", "", "asc").q = "küche 2";
  html = el.exposureView();
  assert.ok(html.includes("light.k2") && !html.includes("light.k4"), "the search of a finding cuts its table");
  el.lv.expofind_alias_duplicate.q = "nothing like this";
  assert.ok(el.exposureView().includes("No matches for these filters."));
});

test("exposure findings fold: all closed at first, the head toggles and the open one lists its entities in a table", () => {
  const { el } = panel("en");
  el.data = { ...DATA }; el._exposureRequested = true;
  const items = n => Array.from({ length: n }, (_, i) => ({ entity_id: `light.x${i}`, name: `X ${i}` }));
  el.exposure = { ...EXPO, findings: [
    { kind: "stale_exposed", level: "warn", count: 14, items: items(14) },
    { kind: "diagnostic_exposed", level: "hint", count: 2, items: [{ entity_id: "sensor.diag", name: "Diag" }] },
  ] };
  let html = el.exposureView();
  assert.ok(html.includes("To check") && html.includes("For your information"));
  assert.ok(!html.includes("light.x0") && !html.includes("sensor.diag"), "everything is closed at first");
  assert.ok(html.includes('aria-expanded="false"'));
  el.folds = { expo_stale_exposed: true };
  html = el.exposureView();
  assert.ok(html.includes("light.x9") && html.includes("light.x13") && !html.includes("data-expo-all") && html.includes('data-lq="expofind_stale_exposed"'), "all entities of an open finding sit in its table, no show-all link");
  el.folds = { expo_stale_exposed: true, expo_diagnostic_exposed: true };
  html = el.exposureView();
  assert.ok(html.includes("light.x13") && html.includes("sensor.diag"));
});

test("polish: the to-do list groups by urgency, the cleanup view has tabs, the quality list filters", () => {
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, scanned_at: new Date().toISOString() }, regressions: [{ plan_id: "p", at: "2026-10-08T10:00:00+00:00", new_count: 1 }], criteria_alerts: [{ entity_id: "automation.a", ok: 0, missed: 3 }],
    findings: [...DATA.findings, { key: "g1", rule_id: "automation.goal_missed", object_id: "automation.a", classification: "problem", confidence: 0.8, ignored: false }] };
  const card = el.todoCard();
  assert.ok(card.includes("todogrp red") && card.includes('data-fold="todo_care"') && !card.includes("todogrp open"), "groups without rows are left out, maintenance folds while something else is open");
  el.view = "cleanup"; el.journal = []; el._journalRequested = true; el.purges = [{ at: "2026-10-01T10:00:00+00:00", removed: ["sensor.a"], skipped: [], states: false }];
  const html = el.cleanupView();
  assert.ok(html.includes('data-view-tab="cleanup|entities"') && html.includes('data-view-tab="cleanup|devices"') && html.includes('data-view-tab="cleanup|unused"') && html.includes('data-view-tab="cleanup|stats"') && !html.includes('data-view-tab="cleanup|purges"'), "old purges are noted in the Journal, no tab here");
  el.diag = { quality: { items: [{ entity_id: "automation.ok", name: "Fine", status: "on", worst: "ok", dimensions: Object.fromEntries(["integrity", "reliability", "effectiveness", "maintainability", "restart_safety", "efficiency", "conflicts"].map(id => [id, { level: "ok", reasons: [] }])) }] }, criteria: {}, detail: {} };
  el._qualityRequested = true;
  el.lvState("overview", "worst", "asc").f.level = "problem";
  assert.ok(el.qualityView().includes("data-lf-set="));
});

test("the scripts tab lists scripts with their callers", () => {
  const { el } = panel("en");
  const dims = Object.fromEntries(["integrity", "reliability", "maintainability", "efficiency"].map(id => [id, { level: "ok", reasons: [] }]));
  el.diag = { quality: { items: [], scripts: [{ entity_id: "script.lonely", name: "Lonely", status: "active", worst: "ok", dimensions: dims, callers: { automation: 0, script: 0 } }, { entity_id: "script.used", name: "Used", status: "active", worst: "ok", dimensions: dims, callers: { automation: 2, script: 1 } }] }, criteria: {}, detail: {} };
  el._qualityRequested = true; el._runsRequested = true;
  const html = el.scriptsView();
  assert.ok(html.includes('data-object="script:script.lonely"') && html.includes("nobody") && html.includes("2 automations · 1 script"));
});

test("open previews can be selected and merged into one plan; a ran plan cannot", async () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  el.view = "journal";
  // One time for all: the journal sorts by date, so a clock tick between a and b would turn the page box into "b,a".
  const at = new Date().toISOString();
  const short = (id, extra = {}) => ({ plan_id: id, created_at: at, status: "dry_run", summary: { total: 1, ok: 1, review: 0, blocked: 0 }, ...extra });
  el.journal = [short("a"), short("b"), short("c", { executed: true, status: "verified" })];
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { plan: { ...short("n"), actions: [] }, merged: msg.plan_ids, conflicts: [{ object_id: "sensor.x", kinds: ["remove_entity", "replace_references"] }], dropped: 0 }; } };
  el.render();
  assert.ok(shadow.innerHTML.includes('data-merge-sel="a"') && shadow.innerHTML.includes('data-merge-sel="b"') && !shadow.innerHTML.includes('data-merge-sel="c"'));
  assert.ok(!/<button class="btn" data-merge/.test(shadow.innerHTML), "no action before a pick");
  el.mergeSel = new Set(["a"]); el.render();
  assert.ok(/data-merge disabled/.test(shadow.innerHTML), "needs two");
  el.mergeSel = new Set(); el.render();
  assert.ok(shadow.innerHTML.includes('data-merge-page="a,b"') && shadow.innerHTML.includes("<table"), "the journal is a table with a page box for the plans that can be merged");
  assert.ok(/<tr data-plan-open="a" tabindex="0"/.test(shadow.innerHTML) && !/<button class="btn" data-plan-open/.test(shadow.innerHTML) && shadow.innerHTML.includes('class="jsum"'), "the row opens the plan, there is no open button, the check column wraps");
  el.toggleDenseList("journal");
  assert.ok(!el.journalView().includes('class="jsum"'), "the compact row leaves the check column out");
  el.toggleDenseList("journal");
  el.mergeSel = new Set(["a", "b"]);
  el.render();
  assert.ok(/data-merge-page="a,b" checked/.test(shadow.innerHTML), "the page box is checked once both are");
  await el.mergePlans();
  assert.equal(JSON.stringify(calls[0].plan_ids), '["a","b"]');
  assert.equal(el.plan.plan_id, "n");
  assert.equal(JSON.stringify(el.journal.map(p => p.plan_id)), '["n","c"]');
  assert.ok(el.mergeNote.includes("1 objects were left out") && el.mergeNote.includes("sensor.x"));
});

test("a click on the row menu of the journal does not open the plan", () => {
  const { el, shadow } = panel("en");
  const row = { dataset: { planOpen: "a" }, tagName: "TR", contains: () => true };
  shadow.querySelectorAll = selector => (selector === "[data-plan-open]" ? [row] : []);
  const opened = [];
  el.openPlan = id => opened.push(id);
  el.render();
  const click = hit => row.onclick({ target: { closest: list => (list.split(", ").includes(hit) ? {} : null) } });
  click("summary"); click(".menupop");
  assert.equal(opened.length, 0);
  click("td");
  assert.equal(opened.join(), "a");
});

test("picked previews can be deleted at once; a ran plan is not among them", async () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  const short = (id, extra = {}) => ({ plan_id: id, created_at: new Date().toISOString(), status: "dry_run", summary: { total: 1, ok: 1, review: 0, blocked: 0 }, ...extra });
  el.journal = [short("a"), short("b"), short("c", { executed: true, status: "verified" })];
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { if (msg.type === "ha_housekeeper/plan_delete") calls.push(msg.plan_id); return { removed: true }; } };
  el.mergeSel = new Set(["a", "c"]);
  await el.deletePlans();
  assert.equal(JSON.stringify(calls), '["a"]');
  assert.equal(JSON.stringify(el.journal.map(p => p.plan_id)), '["b","c"]');
  assert.equal(el.mergeSel.size, 0);
});

test("the improve block asks for the switch, offers fixes and turns one into a plan under cleanup", async () => {
  const { el } = panel("en");
  el.data = { ...DATA };
  const calls = [];
  let enabled = false;
  el._hass = { language: "en", callWS: async msg => {
    calls.push(msg);
    if (msg.type.endsWith("/refactor_proposals")) return { entity_id: msg.entity_id, enabled, editable: true, reason: null, proposals: [{ fix: "add_description" }, { fix: "remove_duplicate_triggers", count: 2 }] };
    if (msg.type.endsWith("/refactor_set")) { enabled = msg.enabled; return { enabled }; }
    return { plan_id: "r1", status: "dry_run", actions: [], summary: { total: 1, ok: 0, review: 1, blocked: 0 } };
  } };
  el.diag = { quality: null, loading: false, error: "", sel: "automation.hall", criteria: {}, draft: null, message: "", detail: {} };
  await el.loadRefactor("automation.hall");
  assert.ok(el.refactorCard("automation.hall").includes('data-refactor-switch="on"') && !el.refactorCard("automation.hall").includes("data-refactor-plan"));
  await el.setRefactor(true);
  const card = el.refactorCard("automation.hall");
  assert.ok(card.includes('data-refactor-plan="add_description"') && card.includes("2 triggers are exactly the same"));
  el.refactorState().text.add_description = "  Warms the hall ";
  const render = el.render.bind(el); let scrolled = false;
  el.render = () => { scrolled ||= Boolean(el._scrollPlan); render(); };
  await el.makeRefactorPlan("automation.hall", "add_description");
  el.render = render;
  assert.ok(scrolled, "the page opens at the new plan");
  const create = calls.find(c => c.type.endsWith("/plan_create"));
  assert.equal(JSON.stringify(create.actions), JSON.stringify([{ kind: "refactor_automation", object_id: "automation.hall", fix: "add_description", values: { description: "Warms the hall" } }]));
  assert.equal(el.view, "plan");
  assert.equal(el.plan.plan_id, "r1");
  enabled = true;
  el.refactor.by["automation.hall"] = { enabled: true, editable: true, proposals: [{ fix: "set_timeout", count: 2, paths: ["action/0", "action/2"] }, { fix: "set_mode", mode: "single", max: null }] };
  const more = el.refactorCard("automation.hall");
  assert.ok(more.includes("data-refactor-timeout") && more.includes("action/0, action/2") && more.includes("data-refactor-mode") && !more.includes("data-refactor-max"));
  el.refactorState().timeout = "90"; el.refactorState().keep = false; el.refactorState().mode = "queued"; el.refactorState().max = "4";
  assert.ok(el.refactorCard("automation.hall").includes("data-refactor-max"));
  calls.length = 0;
  await el.makeRefactorPlan("automation.hall", "set_timeout");
  await el.makeRefactorPlan("automation.hall", "set_mode");
  const [t, m] = calls.filter(c => c.type.endsWith("/plan_create")).map(c => JSON.stringify(c.actions[0].values));
  assert.equal(t, '{"timeout":90,"continue_on_timeout":false}');
  assert.equal(m, '{"mode":"queued","max":4}');
});

test("an object leaves quarantine after a question, through the undo of just that object", async () => {
  const { el, shadow } = panel("en");
  const item = id => ({ object_type: "entity", object_id: id, name: id.toUpperCase(), status: "disabled" });
  el.data = { ...DATA, meta: { ...DATA.meta, quarantine_days: 14 }, objects: [item("sensor.a"), item("sensor.b")], edges: [], findings: [],
    quarantine: [{ object_id: "sensor.a", object_type: "entity", plan_id: "p1", since: new Date().toISOString() }, { object_id: "sensor.b", plan_id: "p2", since: new Date().toISOString() }] };
  el.journal = []; el.view = "cleanup"; el.viewTab = { cleanup: "quarantine" };
  el.render();
  let html = shadow.innerHTML;
  assert.equal(html.split("data-release=\"").length - 1, 2);
  assert.ok(html.includes('data-object="entity:sensor.a"'));
  el.releaseConfirm = "entity:sensor.a"; el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes("Enable it again?") && html.includes('data-release-yes="entity:sensor.a"') && html.includes('data-release="entity:sensor.b"'));
  const calls = [];
  el._hass.callWS = async msg => { calls.push({ ...msg }); return msg.type.endsWith("plan_list") ? { plans: [] } : { results: [{ object_id: "sensor.a", outcome: "undone" }], status: "undone" }; };
  el.load = async () => { el.data = { ...el.data, quarantine: el.data.quarantine.slice(1) }; };
  await el.releaseQuarantine("entity:sensor.a");
  assert.equal(JSON.stringify(calls.filter(c => c.type.endsWith("plan_undo"))), JSON.stringify([{ type: "ha_housekeeper/plan_undo", plan_id: "p1", object_ids: ["sensor.a"] }]));
  html = shadow.innerHTML;
  assert.ok(html.includes("sensor.a: enabled again") && html.split("data-release=\"").length - 1 === 1 && el.releaseConfirm === null);
  el._hass.callWS = async () => { throw new Error("boom"); };
  await el.releaseQuarantine("entity:sensor.b");
  assert.ok(shadow.innerHTML.includes("boom"));
});

test("a quarantined entity's detail page offers to take it out of quarantine", () => {
  const { el, shadow } = panel("en");
  const entity = { object_type: "entity", object_id: "sensor.q", name: "Q", status: "disabled", disabled_by: "user", state: null };
  el.data = { ...DATA, objects: [...DATA.objects, entity], quarantine: [{ object_id: "sensor.q", object_type: "entity", plan_id: "p1", since: new Date().toISOString() }] };
  el.selected = entity; el.view = "detail"; el.detailTab = "overview";
  el.render();
  assert.ok(shadow.innerHTML.includes('data-release="entity:sensor.q"'));
});

test("an orphaned statistic names likely successors by domain, unit and name, and explains what to do", () => {
  const { el, shadow } = panel("en");
  const entity = (id, unit, status = "active") => ({ object_type: "entity", object_id: id, name: id, status, unit });
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true },
    objects: [entity("sensor.wohnzimmer_energie_neu", "kWh"), entity("sensor.wohnzimmer_energie_zaehler", "Wh"), entity("sensor.garten_feuchte", "%"), entity("sensor.wohnzimmer_energie_alt2", "kWh", "disabled"), entity("light.wohnzimmer_energie", "kWh")],
    orphaned_statistics: [{ statistic_id: "sensor.wohnzimmer_energie", unit: "kWh", has_sum: true, has_mean: false, in_energy: false }, { statistic_id: "sensor.garage_tuer", unit: "", has_sum: false, has_mean: true, in_energy: false }] };
  el.view = "unreferenced"; el.unrefTab = "statistics";
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Possible successors:") && html.includes('data-object="entity:sensor.wohnzimmer_energie_neu"'));
  assert.ok(!html.includes("energie_zaehler") && !html.includes("energie_alt2") && !html.includes('data-object="entity:light.'), "other unit, disabled and other domain are not suggested");
  assert.equal(html.split('<small class="statsucc">Possible successors:').length - 1, 1, "no suggestion without a similar name");
  assert.ok(html.includes('data-tip-sub="Possible successors: sensor.wohnzimmer_energie_neu"'), "the tooltip of the name holds them for the compact rows");
  assert.ok(html.includes("Move to a successor") && html.includes("makes a backup first"));
});

const STORMS = {
  available: true, busy: false, cached: false, took_ms: 4100, window_days: 1, total_rows: 412000, per_day: 412000, entity_count: 380, event_total: 150000, state_changed_events: 140000,
  findings: [
    { kind: "storm", entity_id: "sensor.laut", name: "Lauter <b>Sensor</b>", window_days: 1, per_day: 72000, peak_hour: 5100, rows: 72000, followers: { automation: 2, entity: 1 } },
    { kind: "attribute_flood", entity_id: "sensor.attr", name: "Attr", window_days: 1, per_day: 2000, attr_bytes: 5200, followers: {} },
    { kind: "no_new_state", entity_id: "sensor.same", name: "Same", window_days: 1, per_day: 9000, share: 96, followers: {} },
    { kind: "integration_share", entry_id: "e1", title: "Cloud-Hub", window_days: 1, per_day: 80000, load_share: 41.5, row_share: 19.4 },
    { kind: "event_burst", event_type: "zha_event", count: 120000, window_days: 1 }],
  entities: [{ entity_id: "sensor.laut", name: "Lauter Sensor", rows: 72000, per_day: 72000, no_new_state: 0.12, attr_bytes: 640, peak_hour: 5100 }, { entity_id: "sensor.calm", name: null, rows: 10, per_day: 10, no_new_state: 0, attr_bytes: null, peak_hour: null }],
  integrations: [{ entry_id: "e1", title: "Cloud-Hub", domain: "hue", entities: 12, rows: 80000, per_day: 80000, row_share: 19.4, load_share: 41.5 }],
  events: [{ type: "state_changed", count: 140000 }],
};

test("the load view loads once per window, asks the backend with the right arguments and counts again on request", async () => {
  const { el } = panel("en");
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { if (msg.type.endsWith("/storms")) calls.push(msg); return STORMS; } };
  el.data = { ...DATA };
  el.stormsView(); el.stormsView();
  await el.loadStorms();
  assert.equal(JSON.stringify(calls[0]), JSON.stringify({ type: "ha_housekeeper/storms", window_days: 1, refresh: false }));
  el.stormsWindow = 7; el.storms = null;
  await el.loadStorms(true);
  assert.equal(JSON.stringify(calls[1]), JSON.stringify({ type: "ha_housekeeper/storms", window_days: 7, refresh: true }));
  el.stormsWindow = 30; el.storms = null;
  await el.loadStorms();
  assert.equal(calls[2].window_days, 30);
  assert.ok(el.stormsView().includes('data-storm-window="30"') && el.stormsView().includes("30 days"));
  el._stormsRequested = 30;
  const before = calls.length; el.stormsView();
  assert.equal(calls.length, before, "no repeated load");
});

test("an integration's loudest entities can be shown on their own and the filter can be cleared", () => {
  const { el } = panel("en");
  el.data = { ...DATA }; el._stormsRequested = 1;
  el.storms = { ...STORMS, entities: [{ entity_id: "sensor.in", name: "In", entry_id: "e1", rows: 5, per_day: 5, no_new_state: 0, attr_bytes: null, peak_hour: null }, { entity_id: "sensor.out", name: "Out", entry_id: "e2", rows: 4, per_day: 4, no_new_state: 0, attr_bytes: null, peak_hour: null }] };
  el.viewTab = { recload: "shares" };
  assert.ok(el.stormsView().includes('data-storm-entry="e1"'));
  el.stormEntry = "e1"; el.viewTab = { recload: "entities" };
  const html = el.stormsView();
  assert.ok(html.includes("sensor.in") && !html.includes("sensor.out") && html.includes("Only Cloud-Hub: 1 of 12") && html.includes("data-storm-entry-clear"));
});

test("a plan with several pairs sums up the changes and folds each row's details", () => {
  const { el } = panel("en");
  const src = (type, n) => ({ type, name: type, writable: true, change_count: n, changes: [], manual: [] });
  const plan = { actions: [{ kind: "replace_references", sources: [src("automation", 3), src("energy", 1)] }, { kind: "migrate_meter" }, { kind: "replace_references", sources: [src("script", 2)] }] };
  const html = el.exchangeSummary(plan);
  assert.ok(html.includes("3 pairs") && html.includes("6 changes in 3 sources") && html.includes("1 statistics takeovers") && html.includes("Energy dashboard"));
  assert.equal(el.exchangeSummary({ actions: [plan.actions[0]] }), "", "a single action has no sum");
});

test("the replace form checks the pair before any preview and keeps the button off for a plan that would be blocked", () => {
  const { el } = panel("en");
  const ent = (id, extra = {}) => ({ object_type: "entity", object_id: id, name: id, status: "active", unit: "kWh", ...extra });
  el.data = { ...DATA, objects: [ent("sensor.a", { has_statistics: true }), ent("sensor.b"), ent("sensor.c", { unit: "W" }), ent("sensor.d", { status: "disabled" })], edges: [{ source: "automation:automation.x", target: "entity:sensor.a", relation: "TRIGGERS_ON" }, { source: "dashboard:energy", target: "entity:sensor.a", relation: "SHOWS" }] };
  el.replOld = "sensor.a"; el.replNew = "sensor.b";
  let html = el.rwOneCard();
  assert.ok(html.includes("Automation") && html.includes("Energy dashboard") && html.includes("The new entity works") && html.includes("Same unit (kWh)") && !/data-plan-create\s+disabled/.test(html));
  el.replNew = "sensor.c"; assert.ok(el.rwOneCard().includes("Unit or device class differ"));
  el.replNew = "sensor.d"; html = el.rwOneCard();
  assert.ok(html.includes("does not work") && /data-plan-create\s+disabled/.test(html));
});

test("the single view asks the backend for the suggestion of the old entity and lists where it is used", async () => {
  const { el } = panel("en");
  const ent = id => ({ object_type: "entity", object_id: id, name: id, status: "active", unit: "W" });
  el.data = { ...DATA, objects: [ent("sensor.old"), ent("sensor.other_name")], edges: [{ source: "automation:automation.x", target: "entity:sensor.old", relation: "TRIGGERS_ON" }] };
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { pairs: [{ object_id: "sensor.old", candidates: [{ object_id: "sensor.other_name", name: "Other", score: 5, reasons: ["same_unit"] }] }] }; } };
  el.replOld = "sensor.old"; el.rwOneCard();
  await new Promise(r => setTimeout(r, 0));
  const asked = () => calls.filter(c => c.type === "ha_housekeeper/entity_pairs");
  assert.equal(JSON.stringify(asked().map(c => c.old_entity_ids)), JSON.stringify([["sensor.old"]]));
  const html = el.rwOneCard();
  assert.ok(html.includes('data-repl-pick="sensor.other_name"') && html.includes("will be replaced") && html.includes("automation.x"));
  assert.equal(asked().length, 1, "asked once per old entity");
});

test("the backup card names the last backup, calls it old after 72 hours and warns when the new one is skipped", () => {
  const { el } = panel("en");
  const plan = { plan_id: "p", status: "dry_run", actions: [{ kind: "remove_entity", object_id: "sensor.a", executable: true, verdict: "ok", reasons: [] }], summary: {} };
  el.plan = plan; el._bhRequested = true; el._bhKey = el.data?.meta?.scanned_at || "";
  const checks = hours => [{ id: "newest", values: { age_hours: hours } }, { id: "targets", values: { local: ["hassio.local"], remote: [] } }];
  el.backup = { available: true, checks: checks(70) };
  let html = el.planBackupCard(plan);
  assert.ok(html.includes("A backup is made first") && html.includes("Last backup: 3 days ago") && html.includes("Local only") && html.includes("bkcard ok"));
  el.backup = { available: true, checks: checks(100) };
  assert.ok(el.planBackupCard(plan).includes("is 4 days old") && el.planBackupCard(plan).includes("bkcard warn"));
  el.skipBackupPlan = "p";
  html = el.planBackupCard(plan);
  assert.ok(html.includes("bkcard red") && html.includes("No new backup before the plan") && html.includes("from 4 days ago"));
});

test("cancel in the replace assistant empties it and returns to the choice of a task", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [], edges: [] };
  el.repairTask = "replace_wizard"; el.replOld = "sensor.a"; el.replNew = "sensor.b"; el.replHow = "both";
  assert.ok(el.rwOneCard().includes("data-rw-cancel"));
  el.rwCancel();
  assert.ok(!el.repairTask && !el.replOld && !el.replNew && !el.replHow);
});

test("the single view of the replace assistant turns the chosen kind into one action and blocks what cannot work", () => {
  const { el } = panel("en");
  const ent = (id, extra = {}) => ({ object_type: "entity", object_id: id, name: id, status: "active", unit: "kWh", device_class: "energy", state_class: "total_increasing", ...extra });
  el.data = { ...DATA, objects: [ent("sensor.a", { has_statistics: true }), ent("sensor.b"), ent("sensor.c", { unit: "W" })], edges: [{ source: "automation:automation.x", target: "entity:sensor.a", relation: "TRIGGERS_ON" }] };
  el.replOld = "sensor.a"; el.replNew = "sensor.b"; el.replHow = "";
  assert.equal(JSON.stringify(el.rwOneActions()), JSON.stringify([{ kind: "migrate_meter", object_id: "sensor.a", target: "sensor.b", mode: "replace_statistics" }]), "a meter takes references and statistics by default");
  el.replHow = "replace";
  assert.equal(el.rwOneActions()[0].kind, "replace_references");
  el.replNew = "sensor.c"; el.replHow = "both";
  assert.ok(el.rwOneInfo().off.both && el.rwOneInfo().how === "replace", "another unit blocks the kinds that write statistics and falls back to the references");
});

test("the entity page trims history: tables and period become one plan action, a stretch only for states", () => {
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", status: "active" }] };
  const item = el.findObject("entity:sensor.a");
  assert.ok(!el.entityTrimCard(item).includes("data-et-table"), "no card body before the rows are counted");
  el.entityRec = { "sensor.a": { data: { states: { rows: 900, first: 1_700_000_000 }, short: { rows: 0 }, long: { rows: 40, first: 1_700_000_000 } } } };
  const html = el.entityTrimCard(item);
  assert.ok(html.includes("900 rows") && html.includes("data-et-mode") && /data-et-table="short_term"[^>]*disabled/.test(html));
  assert.equal(JSON.stringify(el.entityTrimAction(item)), JSON.stringify({ kind: "trim_history", object_id: "sensor.a", keep_days: 30 }));
  const e = el.entityTrimState("sensor.a"); e.tables.add("long_term");
  assert.equal(JSON.stringify(el.entityTrimAction(item)), JSON.stringify({ kind: "trim_history", object_id: "sensor.a", keep_days: 30, tables: ["states", "long_term"] }));
  assert.ok(el.entityTrimCard(item).includes("long-term statistics") && !el.entityTrimCard(item).includes("data-et-mode"), "a stretch is not offered with statistics");
  e.tables = new Set(["states"]); e.mode = "range"; e.from = "2026-03-01"; e.to = "2026-03-05";
  const range = el.entityTrimAction(item).range;
  assert.equal(range.to - range.from, 5 * 86400, "both days count: the end is the next midnight");
});

const DBH = {
  available: true, busy: false, cached: false, took_ms: 3200, supported: true, dialect: "sqlite", db_bytes: 11 * 1024 ** 3, wal_bytes: 3 * 1024 ** 3, growth: { known: true, per_day: 80 * 1024 ** 2 }, restart_gaps: 2,
  findings: [
    { kind: "duplicates", level: "problem", groups: 7, capped: false, series: [{ statistic_id: "sensor.a", name: "A <i>x</i>", groups: 5 }] },
    { kind: "statistics_issues", level: "problem", series_total: 1, series: [{ statistic_id: "sensor.b", name: "B", types: ["units_changed", "odd_type"] }] },
    { kind: "recorder_gap", level: "problem", gaps: 2, longest_seconds: 7200, latest: [{ start: 1790000000, end: 1790007200, seconds: 7200, cause: "recorder" }] },
    { kind: "wal_large", level: "hint", wal_bytes: 3 * 1024 ** 3, db_bytes: 11 * 1024 ** 3 },
    { kind: "growth", level: "hint", recent_bytes: 600 * 1024 ** 2, base_bytes: 100 * 1024 ** 2 },
    { kind: "missing_hours", level: "hint", series_total: 1, series: [{ statistic_id: "sensor.c", name: "C", missing: 9 }] }],
};

test("the database card loads once per visit of Maintenance and asks the backend", async () => {
  const { el } = panel("en");
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { if (msg.type.endsWith("/db_health")) calls.push(msg); return DBH; } };
  el.data = { ...DATA };
  el.dbCard(); el.ensureDbHealth(); el.ensureDbHealth();
  await el.loadDbHealth();
  assert.equal(JSON.stringify(calls[0]), JSON.stringify({ type: "ha_housekeeper/db_health", refresh: false }));
  await el.loadDbHealth(true);
  assert.equal(calls.at(-1).refresh, true);
  await el.loadDbHealth(false, true);
  assert.equal(calls.at(-1).check, true);
});

test("only database problems reach the overview to-do list, and only once they were calculated", () => {
  const { el } = panel("en");
  el.data = { ...DATA, quarantine: [] };
  el.dbHealth = null;
  assert.ok(!el.todoItems().some(i => i.key === "db"));
  el.dbHealth = { ...DBH, findings: [DBH.findings[3]] };
  assert.ok(!el.todoItems().some(i => i.key === "db"), "hints stay out");
  el.dbHealth = DBH;
  const item = el.todoItems().find(i => i.key === "db");
  assert.ok(item && item.view === "recorder" && item.hintText.includes("Duplicate statistics timestamps"));
});

const EXPO = {
  available: true, checked: 12, webhooks: 3,
  assistants: [
    { id: "conversation", status: "ok", exposed: 9 },
    { id: "cloud.alexa", status: "inactive", exposed: 0 },
    { id: "cloud.google_assistant", status: "unavailable", exposed: 0 },
  ],
  bridges: [{ kind: "homekit", title: "Bridge <b>", exposed: 4 }],
  exposed_entities: [{ entity_id: "lock.door", name: "Door <i>", assistants: ["conversation", "homekit"] }, { entity_id: "light.a", name: "A", assistants: ["conversation"] }], exposed_total: 2,
  findings: [
    { kind: "sensitive_exposed", level: "hint", count: 12, items: [{ entity_id: "lock.door", name: "Door <i>", assistants: ["conversation", "homekit"] }] },
    { kind: "alias_duplicate", level: "warn", assistant: "conversation", alias: "Küche", count: 2, items: [{ entity_id: "light.a", name: "A" }, { entity_id: "light.b", name: "B" }] },
    { kind: "webhook_orphan", level: "warn", domain: "gone", count: 2 },
  ],
};

test("the list of an assistant ticks entities and takes them out of that assistant only, a bridge has no boxes", async () => {
  const { el } = panel("de");
  const calls = [];
  el._hass = { language: "de", callWS: async msg => { calls.push(msg); return { plan_id: "p1", actions: [] }; } };
  el.openNewPlan = () => {};
  el.exposure = EXPO; el._exposureRequested = true;
  el.viewTab = { exposure: "conversation" };
  let html = el.exposureView();
  assert.ok(html.includes('data-expo-sel="conversation|light.a"') && html.includes("data-expo-sel-page") && html.includes('data-expo-from="conversation|light.a"'), "boxes in the rows and the head, and the row menu");
  assert.ok(html.includes("Alle 2 Entitäten der Liste") && !html.includes("Aus Assist entfernen …") && !html.includes("0 ausgewählt"), "the bar is that of the inventory: the action comes with the first pick");
  el.expoSelOf("conversation").add("light.a");
  html = el.exposureView();
  assert.ok(html.includes("1 ausgewählt") && html.includes("Aus Assist entfernen …") && html.includes('data-expo-sel="conversation|light.a" checked'));
  await el.makeExposureFrom("conversation");
  assert.equal(JSON.stringify(calls.find(c => c.type.endsWith("/plan_create"))?.actions), JSON.stringify([{ kind: "set_exposure", object_id: "light.a", target: "remove", assistants: ["conversation"] }]));
  assert.equal(el.expoSelOf("conversation").size, 0, "the selection is cleared once the plan is made");
  el.viewTab = { exposure: "homekit" };
  assert.ok(!el.exposureView().includes("data-expo-sel"), "the filter of a bridge is not changed from here");
});

test("the exposure view loads once, asks the backend and handles errors and an empty result", async () => {
  const { el } = panel("en");
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { if (msg.type.endsWith("/exposure")) calls.push(msg); return EXPO; } };
  el.data = { ...DATA };
  el.exposureView(); el.ensureExposure();
  await el.loadExposure();
  assert.equal(JSON.stringify(calls[0]), JSON.stringify({ type: "ha_housekeeper/exposure" }));
  el.exposure = { ...EXPO, findings: [] }; el.viewTab = { exposure: "findings" };
  assert.ok(el.exposureView().includes("Nothing unusual in the exposure."));
  el.exposure = null; el.exposureError = "boom";
  assert.ok(el.exposureView().includes("boom"));
});

test("the reliability comparison asks for the period before and shows the difference in words", async () => {
  const { el, shadow } = panel("en");
  const calls = [];
  const row = { entry_id: "e", title: "Hue", domain: "hue", state: "loaded", entities: 3, permanent: 0, availability: 99, shared_outages: 0, longest_outage: 0, layer: null, last_disruption: null, previous_availability: 95.5, delta: 3.5 };
  el._hass = { language: "en", callWS: async msg => { if (msg.type.endsWith("/reliability")) calls.push(msg); return { available: true, busy: false, window_days: 7, entries: [row, { ...row, entry_id: "f", title: "Zigbee", previous_availability: null, delta: null }], unstable: { items: [], total: 0 }, comparison: { requested: true, available: true }, coverage: { known: 3, with_data: 3, observed_share: 100 } }; } };
  el.data = DATA; el.view = "reliability";
  el.relCompare = true;
  await el.loadReliability();
  assert.equal(calls.at(-1).compare, true);
  const html = el.reliabilityView();
  assert.ok(html.includes("+3.5") && html.includes("Change") && html.includes('data-rel-compare'));
  el.relCompare = false;
  await el.loadReliability();
  assert.ok(!("compare" in calls.at(-1)));
});

const QUICK = {
  ...DATA,
  objects: [
    { object_type: "entity", object_id: "sensor.kueche_temp", name: "Küche Temperatur", status: "active", platform: "mqtt" },
    { object_type: "entity", object_id: "light.kueche", name: "Küche Licht", status: "active", platform: "hue" },
    { object_type: "automation", object_id: "automation.kueche_aus", name: "Küche aus", status: "active" },
    { object_type: "device", object_id: "dev1", name: "Hue Bridge", status: "active", manufacturer: "Signify", model: "BSB002" },
    { object_type: "area", object_id: "kueche", name: "Küche", status: "active" },
    { object_type: "entity", object_id: "sensor.<b>x</b>", name: "<b>Küche</b> böse", status: "active" },
  ],
};

test("the top bar search finds entities, devices and automations, best match first, and escapes names", () => {
  const { el } = panel("en");
  el.data = QUICK;
  el.quickQuery = "k"; assert.equal(el.quickResults().length, 0, "one letter does not search");
  el.quickQuery = "küche";
  const names = el.quickResults().map(o => o.object_id);
  assert.ok(names.includes("light.kueche") && names.includes("automation.kueche_aus") && !names.includes("kueche"), "areas are not offered");
  el.quickQuery = "signify bsb"; assert.equal(JSON.stringify(el.quickResults().map(o => o.object_id)), JSON.stringify(["dev1"]), "manufacturer and model count");
  el.quickQuery = "küche"; el.quickOpen = true;
  const html = el.quickSearchBox();
  assert.ok(html.includes('role="combobox"') && html.includes('role="listbox"') && html.includes("data-quick-entry"));
  assert.ok(html.includes("&lt;b&gt;Küche&lt;/b&gt; böse") && !html.includes("<b>Küche</b>"));
  el.quickQuery = "zzzz"; assert.ok(el.quickSearchBox().includes("No results"));
});

test("the search opens the chosen object and closes; the keyboard moves through the results", () => {
  const { el } = panel("en");
  el.data = QUICK;
  const opened = [];
  el.openObject = o => opened.push(o.object_id);
  el.quickQuery = "küche"; el.quickOpen = true;
  const first = el.quickResults()[0].object_id;
  el.quickPick(`entity:${first}`);
  assert.equal(JSON.stringify(opened), JSON.stringify([first]));
  assert.equal(el.quickQuery, ""); assert.equal(el.quickOpen, false);
  el.quickPick("entity:does.not.exist");
  assert.equal(opened.length, 1);
});

test("a list view can be saved under a name, applied again, overwritten and deleted", () => {
  const storage = fakeStorage({});
  const { el } = panel("en", { localStorage: storage });
  const save = name => { el.saveView("inv"); assert.ok(el.viewsControl("inv").includes('class="viewform"')); el.commitView("inv", name); };
  const read = () => JSON.parse(storage.getItem("ha_housekeeper.views"));
  el.data = DATA;
  const st = el.lvState("inv", "name", "asc");
  assert.equal(el.viewsControl("inv"), "", "nothing to save and nothing saved: no control");
  st.q = "sensor"; st.f = { status: "orphaned", type: "" };
  assert.ok(el.viewsControl("inv").includes("data-lview-save"));
  save("Kaputte Sensoren");
  assert.equal(read().inv[0].name, "Kaputte Sensoren");
  assert.equal(JSON.stringify(read().inv[0].f), JSON.stringify({ status: "orphaned" }), "empty filters are not stored");
  st.q = ""; st.f = {}; st.sort = "status"; st.dir = "desc";
  el.applyView("inv", "Kaputte Sensoren");
  assert.equal(st.q, "sensor"); assert.equal(st.f.status, "orphaned"); assert.equal(st.sort, "name"); assert.equal(st.dir, "asc");
  const bar = el.viewsControl("inv");
  assert.ok(bar.includes("data-lview-open") && bar.includes("withname"));
  el._viewOpen = "inv";
  assert.ok(el.viewsControl("inv").includes("data-lview-pick") && el.viewsControl("inv").includes("data-lview-delete"));
  st.q = "neu"; save("Kaputte Sensoren");
  assert.equal(read().inv.length, 1, "the same name overwrites");
  save("  ");
  assert.equal(read().inv.length, 1, "no name, no view");
  el.cancelView("inv");
  assert.ok(!el.viewsControl("inv").includes("data-lview-form"), "cancel closes the form");
  el.deleteView("inv", "Kaputte Sensoren");
  assert.equal(read().inv.length, 0);
});

test("saved views from a broken browser store are ignored and a failing write does not crash", () => {
  const broken = JSON.stringify({ inv: [1, { name: 5 }, { name: "ok", q: "", f: { a: "b", c: 3 }, sort: "name", dir: "up" }, { name: "ok", q: "x", f: { a: "b", c: 3 }, sort: "name", dir: "asc" }], other: "x" });
  const { el } = panel("en", { localStorage: { getItem: () => broken, setItem() { throw new Error("full"); } } });
  el.data = DATA;
  const views = el.viewsStore();
  assert.equal(views.inv.length, 1); assert.equal(JSON.stringify(views.inv[0].f), JSON.stringify({ a: "b" })); assert.ok(!views.other);
  const st = el.lvState("inv", "name", "asc"); st.q = "z";
  el.saveView("inv"); el.commitView("inv", "neu");
  assert.equal(views.inv.length, 2);
});

test("the Recorder view holds the load, the costs and the database, and starts the database check after the load", async () => {
  const queue = [];
  const { el, shadow } = panel("en", { setTimeout: fn => { queue.push(fn); return 0; } });
  el.data = { ...DATA }; el.view = "recorder";
  el._hass = { language: "en", callWS: async msg => (msg.type.endsWith("/storms") ? STORMS : msg.type.endsWith("/db_health") ? DBH : COSTS) };
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("Write load") && html.includes("Storage use") && html.includes("Database"));
  assert.equal(queue.length, 1, "only the load query is started at first");
  assert.ok(!el._dbRequested);
  await el.loadStorms();
  assert.equal(el._dbRequested, true, "the database check follows once the load is there");
  assert.ok(el.maintenanceView && !el.maintenanceView().includes("Storage use"));
});

test("the database tab opened directly checks the database first and the load after it", async () => {
  const queue = [];
  const { el } = panel("en", { setTimeout: fn => { queue.push(fn); return 0; } });
  el.data = { ...DATA }; el.view = "recorder"; el.viewTab = { recorder: "db" };
  el._hass = { language: "en", callWS: async msg => (msg.type.endsWith("/storms") ? STORMS : DBH) };
  el.render();
  assert.ok(el._dbRequested && el._stormsRequested === null, "the database query starts, the load waits");
  await el.loadDbHealth();
  assert.equal(el._stormsRequested, el.stormsWindow, "the load follows once the database is there");
});

test("the old load link opens the Recorder view", () => {
  const window = { location: { search: "?view=storms", pathname: "/ha-housekeeper" }, history: { replaceState() {} } };
  const { el } = panel("en", { window });
  el.data = { ...DATA };
  el.applyUrl();
  assert.equal(el.view, "recorder");
});

test("a page exports all its sections as one file in Markdown or JSON, and as CSV files per section", () => {
  const { el } = panel("en");
  const saved = [];
  el.downloadText = (name, text) => saved.push([name, text]);
  el.downloadRows = (name, header, rows) => saved.push([name, header, rows]);
  el.setPageExporter("pg", "page", "Page", [
    { name: "a", title: "A", header: ["Name", "N"], rows: () => [["x|y", 1]] },
    { name: "b", title: "B", header: ["Id"], rows: () => [["z"]] },
  ]);
  assert.ok(el.pageBar({ exportId: "pg" }).includes('data-exp-menu="pg"'));
  el.exportList("pg", "md");
  assert.ok(saved[0][0] === "page.md" && saved[0][1].includes("## A") && saved[0][1].includes("x\\|y") && saved[0][1].includes("## B"));
  el.exportList("pg", "json");
  assert.deepEqual(JSON.parse(saved[1][1]), { a: [{ Name: "x|y", N: 1 }], b: [{ Id: "z" }] });
  el.exportList("pg", "csv");
  assert.equal(saved[2][0], "page-a");
});

test("a list can hide columns and offers its rows as CSV", () => {
  const { el, shadow } = panel("en");
  el.data = DATA; el.view = "inventory"; el.render();
  assert.ok(shadow.innerHTML.includes('data-exp-fmt="inventory|csv"') && shadow.innerHTML.includes('data-exp-fmt="inventory|json"') && shadow.innerHTML.includes("data-exp-guided"), "the View menu of the list bar offers the formats and the guided export");
  assert.ok(!shadow.innerHTML.includes('data-exp-menu="inventory"') && !shadow.innerHTML.includes('data-col-open="inventory"') && shadow.innerHTML.includes('data-dense="inventory"'), "compact rows, columns and export are one button");
  assert.ok(!shadow.innerHTML.includes('data-export-list="inventory"') && !shadow.innerHTML.includes("data-xp-open"), "no separate download button and no extra row");
  assert.ok(shadow.innerHTML.includes(">Type<"));
  el.toggleCol("inventory", "type");
  assert.ok(!shadow.innerHTML.includes('data-lsort="inventory|type|asc"'), "a hidden column has no header");
  assert.ok(el.colHidden("inventory", "type") && !el.colHidden("inventory", "status"));
  const ex = el._exporters.inventory;
  assert.equal(ex.rows().length, el.filtered().length);
  el.render();
  assert.ok(/data-col="inventory\|status" aria-pressed="true"/.test(shadow.innerHTML) && shadow.innerHTML.includes('data-col="inventory|type" aria-pressed="false"'), "every column has a row that says whether it shows");
  assert.ok(/data-lmenu="inventory" open/.test(shadow.innerHTML), "picking a column leaves the menu open");
});

test("the flow tab shows triggers, conditions and nested actions and marks missing objects", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "light.hall", name: "Hall light", status: "active" }], edges: [], findings: [] };
  const item = {
    object_type: "automation", object_id: "automation.hall", name: "Hall",
    triggers: [{ trigger: "state", entity_id: "binary_sensor.gone", to: "on" }], conditions: [{ condition: "state", entity_id: "light.hall", state: "off" }],
    actions: [{ choose: [{ conditions: [{ condition: "template", value_template: "{{ true }}" }], sequence: [{ action: "light.turn_on", target: { entity_id: "light.hall" } }] }], default: [{ delay: { seconds: 5 } }] }],
  };
  assert.ok(el.detailTabs(item, "automation:automation.hall").some(([id]) => id === "flow"));
  const html = el.flowCard(item, "automation:automation.hall");
  assert.ok(html.includes("Choose") && html.includes("Hall light") && html.includes("light.turn_on") && html.includes("Delay") && html.includes("action/0/choose/0/sequence/0"));
  assert.ok(html.includes("binary_sensor.gone") && html.includes("fstep broken"));
  const script = el.flowCard({ object_type: "script", object_id: "script.x", name: "X", actions: [{ delay: "00:01:00" }] }, "script:script.x");
  assert.ok(script.includes("sequence/0") && !html.includes("Trigger</h2>x"));
});

test("findings that began with an update get a line, a tile and a filter", () => {
  const { el } = panel("en");
  const finding = { key: "k1", rule_id: "entity.unavailable", object_id: "light.a", classification: "unavailable", confidence: 0.9, ignored: false };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "light.a", name: "A", status: "unavailable" }], edges: [], findings: [finding, { ...finding, key: "k2", object_id: "light.b" }] };
  el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  el.corr = { groups: [{ id: "g", kind: "entry_version", at: "2026-10-01T10:05:00+00:00", domain: "hue", from: "1", to: "2", total: 1, keys: ["k1"], only_group: false }], by_key: { k1: "g" } };
  assert.ok(el.corrLine("k1").includes("Update of hue 1 → 2") && el.corrLine("k2") === "");
  assert.deepEqual(el.visibleFindings().length, 2);
  el.findingAfter = true;
  assert.deepEqual(el.visibleFindings().map(f => f.key), ["k1"]);
  assert.ok(el.findingsView().includes('data-fold="corr"') && !el.findingsView().includes('data-finding-after="1"'), "the hint row opens the card; the filter is in it");
  assert.ok(el.findingsView().includes('data-fclear="after"'), "an active filter from the card stays visible as a note");
  assert.ok(!el.corrGroupsCard().includes("Update of hue"));
  el.folds = { corr: true, "corr_g": true };
  const card = el.corrGroupsCard();
  assert.ok(card.includes("Update of hue 1 → 2") && card.includes("1× ") && card.includes('data-inc-row="corr_g"') && card.includes('data-corr-show="g"'), "a row of the list, its details below it");
  assert.ok(!card.includes('data-object="entity:light.a"'), "the findings are not listed again in the card");
  el.findingAfter = false; el.findingCorr = "g";
  assert.deepEqual(el.visibleFindings().map(f => f.key), ["k1"]);
  assert.ok(el.findingsView().includes('data-fclear="corr"') && el.findingsView().includes("Update of hue 1 → 2 (1)"), "the button narrows the list and the note names the incident");
});

test("the findings page has an info button that opens the help with every number named", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], causes: [], findings: [] };
  el.view = "findingsNav"; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  assert.ok(el.heading().includes('data-fold="findings_help"') && !el.findingsView().includes("helpcard"));
  el.folds = { findings_help: true };
  const help = el.findingsView();
  assert.ok(help.includes("helpcard") && help.includes("Certainty") && help.includes("n incidents"));
});

test("the follow-ups of a chain sit indented below it, and one button opens or closes all heads", () => {
  const { el } = panel("en");
  const cause = { id: "device_down:d1", kind: "device_down", object_type: "device", object_id: "d1", name: "Keypad", follower_count: 2, total_followers: 2, consumers: {}, impact: "high", parent_id: null, child_ids: [], finding_key: "own" };
  const f = (key, extra = {}) => ({ key, rule_id: "entity.state_unavailable", object_id: key, classification: "unavailable", confidence: 0.9, ignored: false, impact: "high", impact_facts: [], first_detected_at: new Date().toISOString(), ...extra });
  el.data = { ...DATA, objects: [], edges: [], causes: [cause], findings: [f("own", { rule_id: "device.down", cause_id: "device_down:d1" }), f("x", { cause_id: "device_down:d1" }), f("y", { cause_id: "device_down:d1" })] };
  el.render = () => {};
  const closed = el.findingsView();
  assert.ok(!closed.includes("og lvl1") && closed.includes("mdi:chevron-right") && closed.includes('data-fold-all="open"'));
  el.foldAllFindings(true);
  const open = el.findingsView();
  assert.ok(open.includes("mdi:chevron-down") && /og lvl1/.test(open) && open.includes('data-fold-all="close"'), "one button, it closes once a head is open");
  el.foldAllFindings(false);
  assert.ok(!el.findingsView().includes("og lvl1"));
});

test("the object stands above its broken references, and a target others miss too leads to all of them", () => {
  const { el } = panel("en");
  const cause = (id, n) => ({ id: `entity_missing:${id}`, kind: "entity_missing", object_type: "entity", object_id: id, name: id, virtual: true, follower_count: n, total_followers: n, consumers: {}, impact: "low", parent_id: null, child_ids: [] });
  const f = (rule, object_id, target) => ({ key: `${object_id}|${target}`, rule_id: rule, object_id, classification: "broken_reference", topic: "broken_references", confidence: 0.98, ignored: false, impact: "low", affected_object: target, cause_id: `entity_missing:${target}`, evidence: [{ location: "actions/1/target" }] });
  const list = [f("config_entry.missing_entity", "e1", "sensor.co2"), f("config_entry.missing_entity", "e1", "sensor.hum"), f("automation.missing_entity", "automation.a", "sensor.gone"), f("automation.missing_entity", "automation.b", "sensor.gone")];
  el.data = { ...DATA, edges: [], objects: [{ object_type: "config_entry", object_id: "e1", name: "Proxon", domain: "proxon", status: "active" }], causes: [cause("sensor.co2", 1), cause("sensor.hum", 1), cause("sensor.gone", 2)], findings: list };
  assert.deepEqual([...el.objectTree(list, list, true)].map(n => [n.key, n.findings.length]), [["config_entry:e1", 2], ["automation:automation.a", 1], ["automation:automation.b", 1]], "no missing target is a head");
  el.view = "findingsNav"; el.folds = { "og:config_entry:e1": true };
  const html = el.findingsView();
  assert.ok(html.includes("<strong>Entity sensor.co2 does not exist</strong>") && html.includes("<strong>Entity sensor.hum does not exist</strong>"), "the rows below the head name the problem");
  assert.equal((html.match(/also in 1 more/g) || []).length, 2, "only the target two objects miss is shared");
  assert.ok(!html.includes("follow-up"), "a broken reference is no follow-up");
  el.findingCause = "entity_missing:sensor.gone";
  const narrowed = el.findingsView();
  assert.ok(narrowed.includes("Fix all 2") && !narrowed.includes("also in 1 more") && !narrowed.includes("Proxon"));
  assert.deepEqual([...el.findingEntries()].map(e => e.cause?.name || e.finding.object_id).sort(), ["e1", "e1", "sensor.gone"], "the overview keeps one row for the shared target only");
});

test("an automation with a problem of its own stands beside the outage, which says where its follow-up is", () => {
  const { el } = panel("en");
  const cause = { id: "device_down:d1", kind: "device_down", object_type: "device", object_id: "d1", name: "Keypad", follower_count: 2, total_followers: 2, consumers: {}, impact: "high", parent_id: null, child_ids: [], finding_key: "own" };
  const f = (key, rule_id, object_id, extra = {}) => ({ key, rule_id, object_id, classification: "problem", topic: "down", confidence: 0.9, ignored: false, impact: "high", cause_id: "device_down:d1", evidence: [], ...extra });
  const list = [f("own", "device.down", "d1"), f("b1", "automation.blocked", "automation.only"), f("b2", "automation.blocked", "automation.mixed"), f("m", "automation.missing_entity", "automation.mixed", { classification: "broken_reference", topic: "broken_references", cause_id: undefined, affected_object: "light.gone" })];
  el.data = { ...DATA, edges: [], objects: [{ object_type: "automation", object_id: "automation.mixed", name: "Night light" }], causes: [cause], findings: list };
  const tree = el.objectTree(list, list, true);
  assert.deepEqual([...tree].map(n => [n.key, [...n.kids].map(k => k.key)]), [["device:d1", ["automation:automation.only"]], ["automation:automation.mixed", []]]);
  assert.equal(el.objectTree([list[0], list[2]], list, false).length, 2, "a filter does not move it below the outage");
  el.view = "findingsNav"; el.folds = { "og:device:d1": true, "og:automation:automation.mixed": true };
  const html = el.findingsView();
  assert.ok(html.includes("1 more follow-up is listed at “Night light”") && html.includes('data-og-goto="automation:automation.mixed"') && html.includes("Follow-up of Keypad"));
});

test("an outage opened under a status or filter still shows the follow-ups the list leaves out", () => {
  const { el } = panel("en");
  const cause = { id: "device_down:d1", kind: "device_down", object_type: "device", object_id: "d1", name: "Keypad", follower_count: 2, total_followers: 2, consumers: {}, impact: "high", parent_id: null, child_ids: [], finding_key: "own" };
  const f = (key, extra = {}) => ({ key, rule_id: "entity.state_unavailable", object_id: key, classification: "unavailable", confidence: 0.9, ignored: false, impact: "high", impact_facts: [], first_detected_at: new Date().toISOString(), ...extra });
  el.data = { ...DATA, objects: [], edges: [], causes: [cause], findings: [f("own", { rule_id: "device.down", cause_id: "device_down:d1" }), f("x", { cause_id: "device_down:d1" }), f("y", { cause_id: "device_down:d1" })] };
  el.lvState("findings", "name", "asc"); el._findAll = ["own"]; el.folds = { "og:device:d1": true };
  const html = el.nodeRows({ key: "device:d1", findings: [el.data.findings[0]], kids: [], parent: null, cause, total: 1 });
  assert.ok(html.includes("2 follow-ups do not belong to this list") && (html.match(/finding-data ctxrow/g) || []).length === 2, "both follow-ups are there, dimmed");
  el._findAll = ["own", "x", "y"];
  assert.ok(!el.nodeRows({ key: "device:d1", findings: [el.data.findings[0]], kids: [], parent: null, cause, total: 1 }).includes("ctxrow"), "nothing is added when the list shows them");
});

test("labels are always a row: the own ones, or a note that none are assigned", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "label", object_id: "l1", name: "Kitchen" }], edges: [], findings: [] };
  const rows = item => el.labelRows(item)[0][1];
  assert.ok(rows({ object_type: "automation", object_id: "automation.a", labels: ["l1"] }).includes("Kitchen"));
  assert.ok(rows({ object_type: "automation", object_id: "automation.a", labels: [] }).includes("No labels assigned"));
  assert.ok(rows({ object_type: "script", object_id: "script.a" }).includes("No labels assigned"));
  assert.ok(el.propertyCards({ object_type: "scene", object_id: "scene.a", labels: [] }).includes("No labels assigned"));
});

test("the selection row of the findings list names the size of the view at its right end", () => {
  const { el } = panel("en");
  const f = key => ({ key, rule_id: "entity.stale", object_id: key, classification: "unused", confidence: 0.7, ignored: false, impact: "info", impact_facts: [] });
  el.data = { ...DATA, objects: [], edges: [], causes: [], findings: [f("a"), f("b"), f("c")] };
  el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || ""; el.series = null; el._seriesFor = el.data;
  assert.ok(/viewcount" role="status">3 objects with 3 findings/.test(el.findingsView()));
  el.findSel = new Set(["a"]);
  assert.ok(/1 selected.*viewcount" role="status">3 objects with 3 findings/s.test(el.findingsView()));
  el.showFollowers = true;
  assert.ok(/viewcount" role="status">3 objects with 3 findings/.test(el.findingsView()), "the flat list counts the same way");
});

test("a reason tile counts every finding of its reason and names the follow-ups below it", () => {
  const { el } = panel("en");
  const f = (key, cause) => ({ key, rule_id: "entity.state_unavailable", object_id: key, classification: "unavailable", confidence: 0.9, ignored: false, impact: "medium", cause_id: cause });
  el.data = { ...DATA, objects: [], edges: [], causes: [], findings: [f("a"), f("b"), f("c", "device:x"), f("d", "device:x")] };
  el.series = null; el._seriesFor = el.data; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  const html = el.findingsView();
  assert.ok(html.includes("Unavailable") && /sumvalue">2<\/b><small>objects · 4 findings · 2 of them follow-ups/.test(html));
});

test("the button for findings after an update counts every finding and names the follow-ups among them", () => {
  const { el } = panel("en");
  const f = (key, cause) => ({ key, rule_id: "entity.state_unavailable", object_id: key, classification: "unavailable", confidence: 0.9, ignored: false, impact: "medium", impact_facts: [], cause_id: cause });
  el.data = { ...DATA, objects: [], edges: [], causes: [], findings: [f("a"), f("b"), f("c", "device:x")] };
  el.corr = { groups: [{ id: "g", kind: "entry_version", at: "2026-10-01T10:05:00+00:00", domain: "hue", from: "1", to: "2", total: 3, keys: ["a", "b", "c"], only_group: false }], by_key: { a: "g", b: "g", c: "g" } };
  el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || ""; el.series = null; el._seriesFor = el.data;
  el.findingAfter = true; el.folds = { corr: true };
  const html = el.findingsView();
  assert.ok(html.includes("3 findings began together with an update") && html.includes("1 of them follow-ups") && html.includes("3 objects with 3 findings"));
});

test("the detail page rates a finding: level with what hangs on it, certainty, and how long Housekeeper still waits", () => {
  const { el } = panel("en");
  const ago = h => new Date(Date.now() - h * 3600000).toISOString();
  const out = { key: "o", rule_id: "entity.state_unavailable", object_id: "light.a", classification: "unavailable", confidence: 0.75, ignored: false, impact: "low", impact_facts: [], urgency: "whenever", reach: "none", watching: true, watch_until: ago(-18), first_detected_at: ago(6) };
  const dup = { key: "d", rule_id: "entity.possible_duplicate", object_id: "sensor.x_2", classification: "possible_duplicate", confidence: 0.7, ignored: false, impact: "info", impact_facts: [], urgency: "whenever", reach: "none", guess: true, first_detected_at: ago(100) };
  el.data = { ...DATA, objects: [], edges: [], causes: [], findings: [out, dup] };
  const a = el.ratingBlock({ object_type: "entity", object_id: "light.a" }, el.findingKey(out));
  assert.ok(a.includes("for 6 h") && a.includes("75 %") && a.includes("Being watched") && a.includes("Housekeeper waits until") && !a.includes("rbar"));
  const b = el.ratingBlock({ object_type: "entity", object_id: "sensor.x_2" }, el.findingKey(dup));
  assert.ok(b.includes("Can wait") && b.includes("Housekeeper finds no use for it.") && b.includes("a guess") && b.includes("70 %"));
  Object.assign(el.data.findings[0], { urgency: "now", reach: "active", watching: false });
  const c = el.ratingBlock({ object_type: "entity", object_id: "light.a" }, el.findingKey(out));
  assert.ok(c.includes("Look now") && c.includes("An automation or script that is on uses it.") && !c.includes("waits until"));
  assert.equal(el.ratingBlock({ object_type: "entity", object_id: "light.zz" }, "entity:light.zz"), "");
});

test("the watch after an update shows a band while it runs and a card with what failed since", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "light.a", name: "Hall lamp", status: "unavailable" }], edges: [], findings: [] };
  el._watchRequested = true; el._watchKey = el.data.meta.scanned_at || "";
  const result = { verdict: "worse", new: ["entity:light.a"], fixed: [], transient: [], new_findings: [] };
  const trigger = [{ kind: "ha_version", from: "2026.10.1", to: "2026.10.2" }];
  const running = { id: "w1", started_at: "2026-10-14T03:00:00+00:00", until: new Date(Date.now() + 5 * 3600000).toISOString(), triggers: trigger, before: { at: "2026-10-13T20:00:00+00:00" }, samples: [{}], closed_at: null, result };
  el.watch = { hours: 24, watches: [running] };
  const meta = { started_at: running.started_at, until: running.until, triggers: trigger, samples: 1, new: 1 };
  el.data = { ...el.data, meta: { ...el.data.meta, watch: meta } };
  assert.ok(el.watchBand().includes("Home Assistant update 2026.10.1 → 2026.10.2") && el.watchBand().includes("1 objects affected"));
  el.data = { ...el.data, meta: { ...el.data.meta, watch: { ...meta, samples: 0, new: 0 } } };
  assert.ok(el.watchBand().includes("first check comes 30 minutes"));
  el.data = { ...el.data, meta: { ...el.data.meta, watch: null } };
  assert.equal(el.watchBand(), "");
  el.corr = { groups: [], by_key: {} }; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  el.folds = { corr: true, corr_w_w1: true };
  const live = el.corrGroupsCard();
  assert.ok(live.includes("data-watch-end"), "a running watch can be ended from its row");
  el.watch = { hours: 24, watches: [{ ...running, closed_at: "2026-10-15T03:00:00+00:00", result }] };
  const card = el.corrGroupsCard();
  assert.ok(card.includes("Worse") && card.includes("Failed since (1)") && card.includes("Hall lamp") && card.includes('data-object="entity:light.a"') && !card.includes("data-watch-end"));
  el.watch = { hours: 24, watches: [] };
  assert.equal(el.corrGroupsCard(), "");
});

test("a watch joins the incident that holds the same update, and ending it asks first", () => {
  const { el } = panel("en");
  const trigger = { kind: "ha_version", from: "2026.10.1", to: "2026.10.2" };
  el.data = { ...DATA, objects: [], edges: [], findings: [] };
  el._watchRequested = true; el._watchKey = el.data.meta.scanned_at || ""; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  el.corr = { groups: [{ id: "g1", kind: "entry_version", at: "2026-10-14T19:30:00+00:00", domain: "hue", from: "1", to: "2", total: 3, keys: [], only_group: false, also: [trigger] }], by_key: {} };
  el.watch = { hours: 24, watches: [{ id: "w1", started_at: "2026-10-14T19:25:00+00:00", until: new Date(Date.now() + 3600000).toISOString(), triggers: [trigger], before: null, samples: [], closed_at: null, result: { verdict: "pending", new: [], fixed: [], transient: [], new_findings: [] } }] };
  const items = el.incidents();
  assert.equal(items.length, 1);
  assert.ok(items[0].group && items[0].watch);
  assert.equal(el.incidentFoldId("w1"), "corr_g1");
  el.folds = { corr: true, corr_g1: true };
  const card = el.corrGroupsCard();
  assert.ok(card.includes("began with it · 3") && card.includes("Running") && card.includes("data-watch-end") && card.includes("incsec obs"));
  el.askEndWatch();
  assert.ok(el.confirmState && el.confirmState.text.includes("judged now"));
});

test("a device has a history tab with its steps and no note; removed devices show their logbook entry and the plan in the Journal", () => {
  const { el } = panel("en");
  el.data = DATA;
  const device = { object_type: "device", object_id: "d1", name: "Hub", status: "active" };
  assert.ok(el.detailTabs(device, "device:d1").some(([id]) => id === "history"));
  el.life = new Map([["d1", { steps: [{ kind: "discovered", at: "2026-01-01T00:00:00+00:00" }, { kind: "replaced", at: "2026-02-01T00:00:00+00:00", from: "light.old", to: "light.new" }], unstable: "flapping" }]]);
  const html = el.lifeCard(device);
  assert.ok(html.includes("Discovered") && html.includes("light.old → light.new") && html.includes("flapping") && !html.includes("<textarea") && !html.includes("data-life-save"));
  el.journal = [{ plan_id: "p1", created_at: "2026-03-01T00:00:00+00:00", status: "verified", summary: { total: 1, ok: 1, review: 0, blocked: 0 } }];
  el.removed = [{ object_id: "d9", name: "Old hub", kind: "remove_device", group: "device", at: "2026-03-01T00:00:00+00:00", plan_id: "p1" }, { object_id: "d8", name: "Old plug", kind: "forget_device", group: "device", at: "2026-03-02T00:00:00+00:00" }];
  el.data = { ...DATA, notes: [{ id: "n1", title: "Device “Old plug” forgotten", at: "2026-03-02T00:00:00+00:00", target: "device:d8", note: "broken <b>", source: "housekeeper", ref: "forget_device:d8" }] };
  const list = el.removedCard();
  assert.ok(list.includes("Old hub") && list.includes("Device removed") && list.includes("Device “Old plug” forgotten") && list.includes('data-note-edit="n1"') && list.includes("broken &lt;b&gt;") && !list.includes("<b>"));
  assert.ok(/class="menuitem"[^>]*data-plan-open="p1"><ha-icon[^>]*><\/ha-icon>Open plan/.test(list) && list.includes("beyond the 300 newest"), "the plan is in the row menu, and the list says how far back it reaches");
});

test("missing statistics hours say what all series lack, name the periods and list the series", () => {
  const { el } = panel("en");
  el.data = DATA;
  const f = { kind: "missing_hours", level: "hint", series_total: 2, own_series: 1, gap_hours: 20, gaps_total: 1,
    gaps: [{ start: 1_000_000, end: 1_072_000, hours: 20, cause: "recorder" }],
    series: [{ statistic_id: "sensor.b", name: "B <i>", missing: 30, shared: 20, own: 10 }, { statistic_id: "sensor.a", name: "A", missing: 20, shared: 20, own: 0 }] };
  const text = el.dbFindingText(f);
  assert.ok(text.includes("20 hours are missing from all series at once") && text.includes("single sensors have gaps of their own"));
  const extra = el.dbFindingExtra(f);
  assert.ok(extra.includes("The recorder was not running") && extra.includes("B &lt;i&gt;") && !extra.includes("<i>"));
  assert.ok(extra.includes('data-lsort="dbgaps|start|desc"'), "the gaps are a table");
  assert.ok(el.dbFindingExtra({ kind: "growth" }) === "");
});

test("the browser's back button steps back inside the panel, one history entry in front of it", () => {
  const calls = [];
  const win = { location: { pathname: "/ha-housekeeper", href: "/ha-housekeeper", search: "" }, history: { state: null, pushState: () => calls.push("push"), back: () => calls.push("back"), replaceState() {} } };
  const { el } = panel("en", { window: win });
  el._basePath = "/ha-housekeeper";
  el.view = "inventory";
  el.syncGuard();
  assert.deepEqual(calls, [], "nothing to go back to: no entry");
  el.selected = DATA.objects[0];
  el.syncGuard(); el.syncGuard();
  assert.deepEqual(calls, ["push"], "one entry while there is a way back");
  el.onPopState();
  assert.equal(el.selected, null, "back leaves the detail page");
  assert.equal(el._guard, false);
  el.selected = DATA.objects[0]; el.syncGuard();
  el.selected = null; el.syncGuard();
  assert.deepEqual(calls, ["push", "push", "back"], "own back button: the spare entry is removed");
  el.onPopState();
  assert.equal(el.view, "inventory", "that pop is ignored");
});

test("a finding can be kept on purpose with a reason, put off for days, and comes back as due", async () => {
  const { el } = panel("en");
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { if (msg.type.endsWith("/ignore")) sent.push(msg); return {}; } };
  el.data = { ...DATA, findings: [{ ...DATA.findings[0], key: "k1", ignored: false }, { ...DATA.findings[1], key: "k2", ignored: false, resurfaced: true }] };
  el.openDecide("k1");
  assert.ok(el.actionsCard(el.findObject("entity:sensor.a"), "entity:sensor.a").includes("data-decide-form"));
  el.decide.kind = "keep";
  await el.commitDecide();
  assert.equal(sent.length, 0, "keeping on purpose needs a reason");
  assert.equal(el.decide.error, "decideNeedReason");
  el.decide.reason = " Reserve "; await el.commitDecide();
  assert.equal(JSON.stringify(sent[0]), JSON.stringify({ type: "ha_housekeeper/ignore", finding_key: "k1", ignored: true, kind: "keep", reason: "Reserve" }));
  const f = el.data.findings[0];
  assert.ok(f.ignored && f.ignore_info.kind === "keep" && el.decide === null);
  assert.ok(el.decisionLabel(f).includes("Fine as is") && el.decisionLabel(f).includes("Reserve"));
  const due = { resurfaced: true, impact: "high", due_info: { kind: "snooze", at: "2026-07-01T00:00:00+00:00", until: "2026-10-01T00:00:00+00:00", worse: "2026-10-20T00:00:00+00:00", impact_at: "low" } };
  assert.ok(el.dueLine(due).includes("Later") && el.dueLine(due).includes("got worse") && el.dueLine(due).includes("more hangs on it now"), "a later that got worse says so");
  assert.equal(el.defaultDays("keep"), 365); assert.equal(el.findingCritical({ impact_facts: [{ fact: "critical" }] }), true);
  el.openDecide("k2"); el.decide.kind = "snooze"; el.decide.days = 0; await el.commitDecide();
  assert.equal(sent[1].kind, "snooze"); assert.equal(sent[1].days, 30, "put off needs a time: 30 days by default");
  assert.equal(el.data.findings[1].resurfaced, false);
  el.data.findings[1].ignored = false; el.data.findings[1].resurfaced = true;
  assert.ok(el.findingRow(el.data.findings[1]).includes("Due again"));
});

test("a mark can be set and cleared on the detail page and hides nothing in the panel by itself", async () => {
  const { el } = panel("en");
  const sent = [];
  el.data = { ...DATA, objects: DATA.objects.map(o => ({ ...o })) };
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return msg.type.endsWith("/inventory") ? { ...DATA, objects: DATA.objects.map(o => o.object_id === "sensor.b" ? { ...o, mark: { kind: "seasonal", reason: "Winter", until: null, target: null }, } : { ...o }) } : {}; } };
  const item = el.data.objects[1];
  el.selected = item;
  assert.ok(el.markCard(item).includes('data-mark-open="entity:sensor.b"'));
  assert.equal(el.markCard({ object_type: "automation", object_id: "automation.c" }), "", "only entities and devices");
  el.openMark("entity:sensor.b");
  el.markForm.kind = "seasonal"; el.markForm.reason = " Winter "; el.markForm.days = 90;
  await el.commitMark();
  assert.equal(JSON.stringify(sent.find(m => m.type === "ha_housekeeper/mark_set")), JSON.stringify({ type: "ha_housekeeper/mark_set", object_type: "entity", object_id: "sensor.b", kind: "seasonal", reason: "Winter", days: 90, auto_clear: true, grace_minutes: 30 }));
  assert.equal(el.markForm, null);
  assert.ok(el.markCard(el.selected).includes("Seasonal") && el.markCard(el.selected).includes("data-mark-clear"));
  await el.clearMark("entity:sensor.b");
  assert.equal(sent.at(-2).type, "ha_housekeeper/mark_clear");
});

test("a mark that ends when the object reports again sends its wait and says so in its line", async () => {
  const { el } = panel("en");
  const sent = [];
  el.data = { ...DATA, objects: DATA.objects.map(o => ({ ...o })) };
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return msg.type.endsWith("/inventory") ? DATA : {}; } };
  el.openMark("entity:sensor.b");
  el.markForm.kind = "seasonal"; el.markForm.autoClear = true; el.markForm.grace = 60;
  assert.ok(el.markFormHtml(el.markForm, "entity:sensor.b").includes("Wait"));
  await el.commitMark();
  const msg = sent.find(m => m.type === "ha_housekeeper/mark_set");
  assert.equal(msg.auto_clear, true);
  assert.equal(msg.grace_minutes, 60);
  assert.ok(el.markLine({ kind: "seasonal", auto_clear: true }).includes("ends when it reports again"));
});

test("findings sort by impact first, then certainty, and say why", () => {
  const { el } = panel("en");
  const f = (id, impact, confidence, facts = []) => ({ rule_id: "entity.state_unavailable", object_id: id, classification: "unavailable", confidence, impact, impact_facts: facts, key: id, ignored: false });
  el.data = { ...DATA, findings: [f("sensor.a", "none", 0.99), f("sensor.b", "medium", 0.5), f("lock.c", "high", 0.4, [{ fact: "critical", why: "kind" }, { fact: "used_by_active", n: 3 }])] };
  assert.deepEqual(el.sortedFindings().map(x => x.object_id), ["lock.c", "sensor.b", "sensor.a"]);
  assert.equal(el.impactLine(el.data.findings[2]), "Look now (critical: kind of object · used by 3 active automations or scripts)");
  assert.equal(el.findingSorts()[0].key, "impact");
});

test("follow-up findings of a cause stay folded until asked for, and the export keeps them", () => {
  const { el } = panel("en");
  const f = (id, cause) => ({ rule_id: "entity.state_unavailable", object_id: id, classification: "unavailable", confidence: 0.75, key: id, ignored: false, cause_id: cause });
  const cause = { id: "integration_down:e1", kind: "integration_down", object_type: "config_entry", object_id: "e1", name: "Cloud", follower_count: 2, consumers: { automation: 1 }, impact: "high", state: "setup_error", error: "timeout" };
  el.data = { ...DATA, findings: [f("sensor.a", cause.id), f("sensor.b", cause.id), f("sensor.c")], causes: [cause] };
  assert.deepEqual(el.collapseFollowers(el.visibleFindings()).map(x => x.object_id), ["sensor.c"]);
  assert.equal(el.exportRows().length, 3);
  const html = el.findingsView();
  assert.ok(html.includes("Integration Cloud is not loaded") && html.includes("2 follow-ups") && html.includes("explains 2 more findings") && html.includes("data-toggle-followers"));
  assert.ok(entriesOf(el).includes("1 automation affected") && !entriesOf(el).includes("timeout"));
  el.showFollowers = true;
  assert.equal(el.collapseFollowers(el.visibleFindings()).length, 3);
  assert.equal(el.todoItems().some(i => i.key === "outages"), true);
  el.data = { ...el.data, causes: [{ ...cause, follower_count: 0, consumers: {} }] };
  assert.ok(entriesOf(el).includes("no entity affected") && entriesOf(el).split("data-fold=").length === 1, "an outage without follow-ups is a plain row, not a fold");
});

test("the findings list is one list: a chain is one entry with a counter and opens into its parts; the flat list names the cause", () => {
  const { el } = panel("en");
  const f = (id, cause) => ({ rule_id: "entity.state_unavailable", object_id: id, classification: "unavailable", confidence: 0.75, key: id, ignored: false, cause_id: cause });
  const app = { id: "app_down:a", kind: "app_down", object_type: "app", object_id: "a", name: "Zigbee2MQTT", follower_count: 0, total_followers: 2, child_ids: ["integration_down:e1"], parent_id: null, consumers: {}, impact: "high" };
  const integ = { id: "integration_down:e1", kind: "integration_down", object_type: "config_entry", object_id: "e1", name: "MQTT", follower_count: 2, total_followers: 2, child_ids: [], parent_id: app.id, consumers: {}, impact: "high" };
  el.data = { ...DATA, findings: [f("sensor.a", integ.id), f("sensor.b", integ.id), f("sensor.c")], causes: [app, integ] };
  assert.equal(el.findingTotal(), 3, "every open finding counts, the follow-ups of the chain too");
  el.folds = { "og:app:a": true, "og:config_entry:e1": true };
  const html = el.findingsView();
  assert.ok(html.includes("App Zigbee2MQTT is stopped") && html.includes("2 follow-ups") && html.includes("Integration MQTT is not loaded") && html.includes("sensor.a") && html.includes("sensor.c"));
  assert.ok(!html.includes("Single findings"), "no separate groups");
  el.data = { ...el.data, findings: [...el.data.findings, { ...f("x", "integration_down:e1"), rule_id: "config_entry.not_loaded", key: "own1" }], causes: [app, { ...integ, finding_key: "own1" }] };
  el.findingsView();
  assert.ok(el._findGroups["og:app:a"].includes("own1"), "an outage with a finding of its own is picked with its head");
  el.findingFollowers = true;
  assert.ok(!el.findingsView().includes("sensor.c"), "the follow-ups of the total tile keep only the chains");
  el.findingFollowers = false; el.showFollowers = true;
  assert.ok(el.findingsView().includes("Follow-up of MQTT"));
});

test("Done lists what a plan fixed and what ended by itself; objects removed or sources not read are not fixed", async () => {
  const { el } = panel("en");
  const now = new Date().toISOString();
  el.data = { ...DATA, findings: [] };
  el.journal = [{ plan_id: "p1", status: "executed", finished_at: now, undoable: true, kinds: ["disable_entity"], done_count: 400, done_objects: ["sensor.z"] }];
  el._hass = { language: "en", callWS: async () => ({ available: true, baseline_at: now, baselines: [], resolved_findings: { items: [{ rule_id: "entity.state_unavailable", object_id: "sensor.back" }, { rule_id: "entity.state_unavailable", object_id: "sensor.z" }] }, ended_findings: { items: [{ rule_id: "entity.state_unavailable", object_id: "sensor.gone", reason: "object_removed" }] } }) };
  el.render = () => {};
  await el.loadEnded();
  assert.equal(el.doneCount(), 2, "the plan and the one that came back; the plan's own object is not counted twice");
  assert.ok(!el.fixedList().includes("Entity disabled"), "every group starts folded");
  el.folds = { ...el.folds, done_plan: true, done_back: true };
  const html = el.fixedList();
  assert.ok(html.includes("Fixed by a plan") && html.includes("Entity disabled") && html.includes("400 objects") && html.includes("can be undone: yes"));
  assert.ok(html.includes("Back in order by itself") && html.includes("sensor.back") && !html.includes("sensor.z</strong>"));
  assert.ok(html.includes("Object removed (not fixed)"));
});

test("the selection bar can mark a device that is down once instead of each of its entities", async () => {
  const { el } = panel("en");
  const calls = [];
  const f = id => ({ rule_id: "entity.state_unknown", object_id: id, classification: "unknown", confidence: 0.9, key: `u|${id}`, ignored: false, evidence: [] });
  const ent = id => ({ object_type: "entity", object_id: id, name: id, status: "unknown", device_id: "tv" });
  el.data = { ...DATA, objects: [ent("sensor.a"), ent("sensor.b"), { object_type: "device", object_id: "tv", name: "TV", status: "active" }], findings: [f("sensor.a"), f("sensor.b")], causes: [] };
  el.findSel = new Set(["u|sensor.a", "u|sensor.b"]);
  assert.equal(el.markDeviceCount(), 0, "a device that still works is never marked as a whole");
  el.data.findings.push({ rule_id: "device.down", object_id: "tv", classification: "problem", key: "d|tv", ignored: false, evidence: [] });
  assert.equal(el.markDeviceCount(), 1);
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type === "ha_housekeeper/inventory" ? { ...DATA, findings: [], causes: [] } : {}; } };
  el.bulk = { kind: "mark", reason: "", days: 0, markKind: "", error: "", onDevice: true };
  assert.ok(el.bulkForm().includes("data-bulk-ondevice") && el.bulkForm().includes("· 1 object") && !el.bulkForm().includes("· 1 objects"));
  await el.commitBulk();
  assert.deepEqual(calls.filter(c => c.type === "ha_housekeeper/mark_set").map(c => `${c.object_type}:${c.object_id}`), ["device:tv"]);
  assert.equal(el.findSel.size, 0);
});

test("the decision form offers \"unknown is normal\" for the objects, only when every pick is unknown", () => {
  const { el } = panel("en");
  const obj = id => ({ object_type: "entity", object_id: id, name: id, status: "unknown" });
  const f = (rule, id) => ({ rule_id: rule, object_id: id, classification: rule === "entity.state_unknown" ? "unknown" : "unavailable", confidence: 0.75, key: `${rule}|${id}`, ignored: false, evidence: [] });
  el.data = { ...DATA, objects: [obj("sensor.a"), obj("sensor.b")], findings: [f("entity.state_unknown", "sensor.a"), f("entity.state_unknown", "sensor.b"), f("entity.state_unavailable", "sensor.b")], causes: [] };
  el.findSel = new Set(["entity.state_unknown|sensor.a", "entity.state_unknown|sensor.b"]);
  el.bulk = { kind: "mark", reason: "", days: 30, markKind: "", error: "" };
  assert.ok(el.bulkForm().includes("data-dseg-unknown") && !el.findSelBar([]).includes("data-exc-unknown") && !el.rowMenu(el.data.findings[0]).includes("data-exc-unknown"), "a tile of the field objects, no entry of a menu");
  el.bulk = { kind: "status", state: "keep", reason: "", days: 30, error: "" };
  assert.ok(el.bulkForm().includes('data-dseg-kind="unknown"'), "the status form points to the rule");
  el.findSel.add("entity.state_unavailable|sensor.b");
  assert.ok(!el.bulkForm().includes('data-dseg-kind="unknown"'));
  el.bulk = { kind: "mark", reason: "", days: 30, markKind: "", error: "" };
  assert.ok(!el.bulkForm().includes("data-dseg-unknown"));
});

test("the selection bar sets a mark on every picked object that can carry one", async () => {
  const { el } = panel("en");
  const calls = [];
  const obj = (type, id) => ({ object_type: type, object_id: id, name: id, status: "active" });
  const f = (rule, id) => ({ rule_id: rule, object_id: id, classification: "unavailable", confidence: 0.9, key: `${rule}|${id}`, ignored: false, evidence: [] });
  el.data = { ...DATA, objects: [obj("device", "dev.a"), obj("automation", "automation.x"), obj("config_entry", "e1")], findings: [f("device.down", "dev.a"), f("automation.stale", "automation.x"), f("config_entry.not_loaded", "e1")], causes: [] };
  el.findSel = new Set(["device.down|dev.a", "automation.stale|automation.x"]);
  assert.equal([...el.markTargets().values()].join(), "device:dev.a", "an automation cannot be marked");
  assert.equal(el.markKindsHere(new Map([["x", "entity:sensor.a"]])).join(), "keep", "an entity is only kept; what is off or seasonal is said of its device");
  assert.ok(!el.findSelBar([]).includes("data-fsel-state=") && el.findSelBar([]).includes("data-fix-many") && ["keep", "note"].every(k => el.fixManyEntries().some(e => e.k === k)), "the selection opens the page Fix, where the note and the status are entries");
  el.bulk = { kind: "status", state: "keep", reason: "", days: 30, error: "" };
  assert.ok(el.bulkForm().includes('data-dseg="object"'));
  el.findSel.add("config_entry.not_loaded|e1");
  assert.equal(el.markKindsFor(el.markTargets()).join(), "expected_offline,seasonal,spare", "an integration takes fewer kinds");
  el._hass = { language: "en", callWS: async msg => { calls.push(JSON.stringify(msg)); return msg.type === "ha_housekeeper/inventory" ? { ...DATA, findings: [], causes: [] } : {}; } };
  el.bulk = { kind: "mark", reason: "away", days: 30, markKind: "seasonal", error: "" };
  await el.commitBulk();
  assert.equal(calls.filter(c => c.includes("mark_set")).length, 2);
  assert.ok(calls[0].includes('"object_type":"device"') && calls[0].includes('"kind":"seasonal"') && calls[0].includes('"days":30'));
  // a time window travels with the mark; the same start and end is refused
  calls.length = 0;
  el.data = { ...DATA, objects: [obj("device", "dev.a")], findings: [f("device.down", "dev.a")], causes: [] };
  el.findSel = new Set(["device.down|dev.a"]);
  el.bulk = { kind: "mark", reason: "", days: 0, markKind: "seasonal", error: "", wmode: "time", from: "21:00", to: "21:00", grace: 60 };
  assert.ok(el.bulkForm().includes("data-bulk-wmode") && el.bulkForm().includes("data-bulk-from"));
  await el.commitBulk();
  assert.equal(calls.filter(c => c.includes("mark_set")).length, 0); assert.equal(el.bulk.error, "markWindowSame");
  el.bulk.to = "06:00";
  await el.commitBulk();
  const sentMark = JSON.parse(calls.find(c => c.includes("mark_set")));
  assert.deepEqual([sentMark.window, sentMark.grace_minutes, sentMark.auto_clear], [{ mode: "time", from: "21:00", to: "06:00" }, 60, undefined]);
});

test("an object shows the rules it breaks on its overview, and nothing when there are none", () => {
  const { el } = panel("en", { setTimeout: () => 0 });
  const mk = (id, ignored) => ({ object_type: "entity", object_id: id, name: id, key: `policy.entity_area|${id}|`, ignored, by: null });
  el.policies = { rules: [{ id: "entity_area", enabled: true, count: 2, ignored: 1, items: [mk("light.a", false), mk("light.b", true)] }] };
  const html = el.polObjectCard({ object_type: "entity", object_id: "light.a" });
  assert.ok(html.includes("Rules · 1 violation") && html.includes('data-pol-row="policy.entity_area|light.a|"') && html.includes('data-view="policies"') && !html.includes("data-pol-sel"));
  assert.equal(el.polObjectCard({ object_type: "entity", object_id: "light.b" }), "");
  assert.equal(el.polObjectCard({ object_type: "entity", object_id: "light.c" }), "");
});

test("a violation is left out with a reason alone, several at once from the selection", async () => {
  const calls = [];
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const [key, other] = ["policy.entity_area|light.a|", "policy.automation_triggers|automation.b|"];
  const rules = items => ({ available: true, enabled: 1, violations: 1, rules: [{ id: "entity_area", enabled: true, count: 1, ignored: 0, items }] });
  const open = { object_type: "entity", object_id: "light.a", name: "light.a", key, ignored: false, by: null, resurfaced: true };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return rules([{ ...open, ignored: true, by: "user", resurfaced: false, ignore_info: { kind: "ignore", reason: "Reserve", until: null } }]); } };
  el.policies = rules([open]);
  el.view = "policies";
  el.openExempt([key]);
  assert.ok(shadow.innerHTML.includes("data-polex-form") && !shadow.innerHTML.includes("data-decide-kind"), "no questions about findings");
  el.polEx.reason = "Reserve";
  await el.commitExempt();
  assert.deepEqual([calls[0].kind, calls[0].reason, "days" in calls[0], calls[1].type], ["ignore", "Reserve", false, "ha_housekeeper/policies"]);
  el.policyShowHidden = true; el.render();
  assert.ok(shadow.innerHTML.includes("left out · Reserve") && el.polEx === null);
  calls.length = 0;
  el.polSel = new Set([key, other]);
  el.openExempt([...el.polSel], true);
  el.polEx.days = 30;
  await el.commitExempt();
  assert.deepEqual([calls.filter(c => c.type.endsWith("/ignore")).map(c => c.days).join(), el.polSel.size], ["30,30", 0]);
  // What was left out by hand can be ticked too and is taken back together.
  calls.length = 0;
  el.polSel = new Set([key, other]);
  assert.ok(el.polSelBar(1).includes("Check again (1)") && el.polSelBar(1).includes("Leave out (1)"));
  await el.polTakeBack(el.polPicked(true));
  assert.deepEqual([calls[0].finding_key, calls[0].ignored, [...el.polSel]], [key, false, [other]]);
});

test("the menu names a missed goal before violations, and both in the hint", () => {
  const { el } = panel("en");
  const st = (violations, goals) => el.navStatus({}, violations, goals).policies;
  assert.deepEqual([st(4, 1).tone, st(4, 1).text, st(4, 1).hint], ["red", "1 goal missed", "1 goal missed · 4 violations"]);
  assert.deepEqual([st(4, 0).tone, st(4, 0).text, st(0, 0)], ["warn", "4 violations", undefined]);
});

test("a list of violations that was cut says how many there are", () => {
  const { el } = panel("en");
  const item = { object_type: "area", object_id: "a", name: "A", key: "policy.area_empty|a|", ignored: false };
  const rule = (count, ignored = 0) => ({ rules: [{ id: "area_empty", enabled: true, count, ignored, items: [item] }] });
  assert.ok(el.polViolations(rule(7)).includes("1 of 7 shown"));
  assert.ok(!el.polViolations(rule(1, 3)).includes(" shown"), "left out rows are not missing ones");
});

test("a goal leads to the list it counts, with the filter set", () => {
  const { el } = panel("en");
  assert.ok(el.goalJump("broken_references").includes('data-jump="findingsNav"') && el.goalJump("broken_references").includes('data-filter="broken_reference"'));
  assert.ok(el.goalJump("devices_without_area").includes('data-jump-tab="violations"') && el.goalJump("devices_without_area").includes('data-jump-lf="polviol|rule|device_area"'));
  el.policies = { rules: [{ id: "device_area", enabled: false, count: 0, items: [] }] };
  assert.ok(el.goalJump("devices_without_area").includes('data-jump-tab="rules"'), "no empty list while the rule is off");
  el.policies = null;
  el.setListFilter("polviol", "rule", "device_area");
  assert.deepEqual(JSON.parse(JSON.stringify(el.lvState("polviol", "name", "asc").f)), { rule: "device_area" });
  el.setListFilter("polviol", "rule", "other");
  assert.equal(el.lv.polviol.f.rule, "other");
});

test("new violations are marked and filtered, a rule shows its line, and one that cannot be read is not all fine", () => {
  const { el } = panel("en", { setTimeout: () => 0 });
  const item = (id, extra) => ({ object_type: "entity", object_id: id, name: id, key: `policy.label_unused|${id}|`, ignored: false, ...extra });
  const days = [["2026-12-01", 3], ["2026-12-02", 3], ["2026-12-03", 2]];
  const rule = { id: "label_unused", enabled: true, count: 2, ignored: 0, new: 1, fixed: 2, since: "2026-11-01T00:00:00+00:00", days, items: [item("light.old", { since: "" }), item("light.fresh", { since: "2026-12-03T00:00:00+00:00", new: true })] };
  el.policies = { rules: [rule], limits: {}, prefixes: {} }; el.goals = { goals: [] };
  let html = el.polViolations(el.policies);
  assert.ok(html.includes("In 7 days: 1 new, 2 fixed") && html.includes("New (1)") && (html.match(/newtag/g) || []).length === 1);
  el.lv.polviol.f = { age: "new", rule: "label_unused" };
  html = el.polViolations(el.policies);
  assert.ok(html.includes("light.fresh") && !html.includes("light.old") && html.includes('data-goal-from="label_unused"') && html.includes("<polyline"));
  assert.ok(el.polSince({ ...rule.items[0], rule: rule.id }).includes("first watched") && el.polSince({ rule: rule.id }) === "", "what no scan has seen yet says nothing");
  assert.ok(el.polRuleBlock(rule).includes("2 violations · 1 new"));
  const out = el.polRuleBlock({ ...rule, count: 0, items: [], unread: true, last: 2 });
  assert.ok(out.includes("cannot be read · last 2") && !out.includes("No violations"));
});

test("a goal is made from a rule, named like it and taken away with undo", async () => {
  const calls = [], { el } = panel("en", { setTimeout: () => 0 });
  const rule = (id, count, enabled = true) => ({ id, enabled, count, ignored: 0, items: [] });
  el.policies = { rules: [rule("device_area", 4), rule("helper_cycle", 3), rule("label_unused", 1, false)], limits: {}, prefixes: {} };
  const reply = { goals: [], met: 0, missed: 0 };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type.endsWith("/goals") ? reply : {}; } };
  el.goals = { goals: [{ id: "unavailable", unit: "count", state: "met", value: 1, limit: 2, enabled: true, default: 1 }], met: 1, missed: 0 };
  assert.deepEqual([...el.goalRulesFree()], ["helper_cycle"], "rules that are off and the one with a fixed goal are not offered");
  el.newRuleGoal();
  assert.equal(el.goalForm.limit, 3, "no worse than today");
  await el.commitGoal();
  assert.ok(calls.some(c => c.type.endsWith("/goal_set") && c.goal === "rule:helper_cycle" && c.limit === 3));
  el.goals = { goals: [{ id: "rule:helper_cycle", rule: "helper_cycle", unit: "count", state: "missed", value: 4, limit: 3, enabled: true }], met: 0, missed: 1 };
  assert.ok(el.todoItems().some(i => i.key === "goal_rule:helper_cycle" && i.text === el.t("polRule_helper_cycle") && i.jump.includes("polviol|rule|helper_cycle")));
  assert.equal(el.clCheckName("goals", "rule:helper_cycle"), el.t("polRule_helper_cycle"));
  await el.removeGoal("rule:helper_cycle");
  assert.ok(calls.some(c => c.type.endsWith("/goal_remove")));
});

test("maintenance goals show state and values, and a limit is saved through goal_set", async () => {
  const calls = [];
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const goal = (id, extra) => ({ id, unit: "count", enabled: true, limit: 10, default: 10, value: 3, never: false, state: "met", ...extra });
  const reply = { goals: [goal("unavailable", { value: 11, state: "missed" }), goal("backup_age", { unit: "hours", limit: 36, value: null, never: true, state: "missed" }), goal("recorder_growth", { unit: "mb_per_day", state: "unknown", value: null })], met: 0, missed: 2 };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type === "ha_housekeeper/goals" ? reply : { saved: true }; } };
  await el.loadGoals();
  let html = el.goalsCard();
  assert.ok(html.includes("0 of 3 met · 1 cannot be measured yet") && html.includes("now 11 · at most 10") && html.includes("no backup · at most 36 h") && html.includes("cannot be measured yet"));
  assert.ok(html.includes(">Missed<") && html.includes(">Unknown<"));
  el.openGoal("unavailable");
  assert.ok(el.goalsCard().includes("data-goal-form"));
  el.goalForm.limit = "20"; el.goalForm.enabled = false;
  await el.commitGoal();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c => c.type === "ha_housekeeper/goal_set"))), { type: "ha_housekeeper/goal_set", goal: "unavailable", enabled: false, limit: 20 });
  assert.equal(el.goalForm, null);
  const compact = el.goalsCard(true);
  assert.ok(compact.includes("data-goals-settings") && !compact.includes("data-goal-open") && compact.includes("no backup"));
});

test("the cleanup journal notes recorder purges with backup, user and result", () => {
  const { el } = panel("en");
  el._hass = { language: "en", user: { id: "u1" } };
  el.purges = [{ at: "2026-10-09T10:00:00+00:00", by: "u1", removed: ["sensor.a", "sensor.b"], skipped: [{ id: "sensor.c", reason: "changed" }], states: true, backup: { job_id: "job-7" }, error: null }];
  const html = el.purgeJournalCard();
  assert.ok(html.includes("Deleted statistics (1)") && html.includes("sensor.a, sensor.b") && html.includes("2 deleted, 1 skipped") && html.includes("backup job-7") && html.includes("by you") && html.includes("with states"));
  el.purges = [];
  assert.equal(el.purgeJournalCard(), "");
});

test("the replace assistant takes proposals only on request, defaults the kind by statistics and stops on a doubled target", async () => {
  const calls = [];
  const { el } = panel("en", { setTimeout: () => 0 });
  el.data = { objects: [{ object_type: "entity", object_id: "light.a", name: "A", status: "unavailable" }, { object_type: "entity", object_id: "sensor.b", name: "B", status: "unavailable" }, { object_type: "entity", object_id: "light.n", name: "N", status: "active" }, { object_type: "entity", object_id: "sensor.n", name: "SN", status: "active" }], quarantine: [], findings: [], edges: [], meta: {} };
  const cand = (id, score = 5) => ({ object_id: id, name: id, score, reasons: [], status: "active", unit: null });
  const result = { unknown: [], pairs: [
    { object_id: "light.a", name: "A", used: 2, has_statistics: false, unit: null, candidates: [cand("light.n")] },
    { object_id: "sensor.b", name: "B", used: 1, has_statistics: true, meter: true, unit: null, candidates: [cand("light.n"), cand("sensor.n")] },
  ] };
  el._hass = { language: "en", callWS: async msg => { calls.push(JSON.parse(JSON.stringify(msg))); return msg.type === "ha_housekeeper/entity_pairs" ? result : { plan_id: "p1", actions: [], status: "dry_run", summary: {} }; } };
  el.rwState().single = false;
  el.rwState().sel = new Set(["light.a", "sensor.b"]);
  await el.rwLoadPairs();
  assert.deepEqual(calls.find(c => c.type === "ha_housekeeper/entity_pairs").old_entity_ids, ["light.a", "sensor.b"]);
  assert.equal(el.rwActions().length, 0, "nothing is chosen for the person");
  el.rwTakeAll();
  assert.deepEqual(JSON.parse(JSON.stringify(el.rwActions())), [{ kind: "replace_references", object_id: "light.a", target: "light.n" }, { kind: "migrate_meter", object_id: "sensor.b", target: "light.n", mode: "replace_statistics" }]);
  assert.equal(el.rwDefaultHow({ has_statistics: true, meter: false }), "replace", "a measurement with statistics only switches the references by default");
  assert.equal(el.rwErrorCount(), 2, "one new entity for two old ones marks both rows");
  assert.ok(el.rwCard().includes("Fix the errors") || el.rwSetupCard().includes("Fix the errors"));
  el.rwState().step = 2;
  assert.ok(/data-rw-create[^>]*disabled/.test(el.rwCard()), "no preview with an error in a row");
  assert.ok(el.rwCard().includes('data-picker="rwt:light.a"'), "the target is the standard picker");
  el.rwChoose("sensor.b", "");
  assert.equal(el.pickerResults("rwt:sensor.b")[0].object_id, "sensor.n", "the proposal comes first when nothing is typed");
  el.rwChoose("sensor.b", "light.n");
  el.rwChoose("sensor.b", "sensor.n");
  assert.equal(el.rwErrorCount(), 0);
  await el.rwCreatePlan();
  assert.equal(calls.find(c => c.type === "ha_housekeeper/plan_create").actions.length, 2);
  assert.equal(el.plan.plan_id, "p1");
});

test("a CSV file of pairs is read with any delimiter, header and quotes, and bad rows are named", () => {
  const { el } = panel("en");
  const text = "\ufeffalt;neu;art\r\n# note\r\nlight.a;light.n;\r\n\"SENSOR.B\";sensor.n;both\r\nlight.a;light.m;\r\nlight.x;light.x;\r\nnot an id;light.y;\r\nlight.c;light.y;weird\r\nlight.d;;\r\n";
  const got = JSON.parse(JSON.stringify(el.rwParseCsv(text)));
  assert.deepEqual(got.rows.map(r => [r.old, r.target, r.how]), [["light.a", "light.n", ""], ["sensor.b", "sensor.n", "both"], ["light.d", "", ""]]);
  assert.deepEqual(got.skipped.map(r => [r.line, r.key]), [[5, "dup"], [6, "same"], [7, "badid"], [8, "how"]]);
  assert.equal(got.total, 7);
  assert.deepEqual(JSON.parse(JSON.stringify(el.rwParseCsv("old,new\nlight.a,light.n").rows)), [{ line: 2, old: "light.a", target: "light.n", how: "" }]);
});

test("a CSV file chooses the old entities and fills in the new ones, the file wins and what it cannot do is listed", async () => {
  const { el } = panel("en", { setTimeout: () => 0 });
  const ent = (id, status = "active") => ({ object_type: "entity", object_id: id, name: id, status });
  el.data = { objects: [ent("light.a", "unavailable"), ent("sensor.b", "unavailable"), ent("light.n"), ent("sensor.n"), ent("light.off", "disabled"), ent("light.keep", "unavailable")], edges: [], findings: [], meta: {} };
  const cand = id => ({ object_id: id, name: id, score: 5, reasons: [], status: "active", unit: null });
  el._hass = { language: "en", callWS: async msg => ({ unknown: [], pairs: msg.old_entity_ids.map(id => ({ object_id: id, name: id, used: 1, has_statistics: id === "sensor.b", meter: id === "sensor.b", unit: null, candidates: [cand("light.n")] })) }) };
  el.rwState().single = false;
  el.rwState().sel = new Set(["light.keep"]);
  const parsed = el.rwParseCsv("alt;neu;art\nlight.a;light.n;\nsensor.b;sensor.n;both\nlight.gone;light.n;\nlight.keep;light.off;\nlight.a;sensor.n;id\nsensor.b;sensor.n;statistics\n");
  const done = await el.rwCsvApply(parsed, "x.csv");
  assert.equal(done.applied, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(done.skipped.map(s => s.key).sort())), ["dup", "dup", "off", "old"]);
  assert.ok(el.rwState().sel.has("light.keep"), "the rest of the choice stays");
  assert.deepEqual(JSON.parse(JSON.stringify(el.rwActions())), [{ kind: "replace_references", object_id: "light.a", target: "light.n" }, { kind: "migrate_meter", object_id: "sensor.b", target: "sensor.n", mode: "both" }]);
  assert.equal(el.rwState().step, 2);
});

test("the exchange assistant preselects nothing and turns only confirmed pairs into actions", async () => {
  const calls = [];
  const { el } = panel("en", { setTimeout: () => 0 });
  el.data = { objects: [{ object_type: "device", object_id: "old", name: "Plug A" }, { object_type: "device", object_id: "new", name: "Plug B" }], quarantine: [], findings: [], edges: [], meta: {} };
  const pairs = { old: { device_id: "old", name: "Plug A" }, new: { device_id: "new", name: "Plug B" }, unmatched_new: [], pairs: [
    { object_id: "sensor.a_power", name: "Power", status: "active", used: 2, meter: false, candidates: [{ object_id: "sensor.b_power", name: "Power B", score: 6, reasons: ["same_class", "same_unit"], status: "active" }] },
    { object_id: "sensor.a_total", name: "Total", status: "active", used: 0, meter: true, candidates: [{ object_id: "sensor.b_total", name: "Total B", score: 2, reasons: [], status: "active" }] },
    { object_id: "switch.a", name: "Switch", status: "active", used: 0, meter: false, candidates: [] },
  ] };
  el._hass = { language: "en", callWS: async msg => { calls.push(JSON.parse(JSON.stringify(msg))); return msg.type === "ha_housekeeper/device_pairs" ? pairs : { plan_id: "p1", actions: [], status: "dry_run", summary: {} }; } };
  el.exchangeState().oldDev = "old"; el.exchangeState().newDev = "new";
  await el.loadPairs();
  assert.deepEqual(el.exchangeActions(), [], "nothing is chosen for the person");
  let html = el.exchangeCard();
  assert.ok(html.includes("suggested") && html.includes("same device class, same unit") && html.includes("Nothing to replace") && html.includes("0 pairs confirmed"));
  assert.ok(/data-ex-target="switch.a"[^>]*disabled/.test(html), "a pair without use and without meter cannot be chosen");
  el.ex.choices["sensor.a_power"] = { target: "sensor.b_power" };
  el.ex.choices["sensor.a_total"] = { target: "sensor.b_total", how: "statistics" };
  assert.ok(el.exchangeCard().includes("data-ex-how"));
  el.lv.exchangepairs.f.target = "chosen";
  html = el.exchangeCard();
  assert.ok(html.includes('data-ex-target="sensor.a_power"') && !html.includes('data-ex-target="switch.a"'), "the pair list filters by what was chosen");
  el.lv.exchangepairs.f.target = "";
  assert.equal(el.exchangeActions().length, 2, "the choices survive the filter");
  await el.createExchangePlan();
  const create = calls.find(c => c.type === "ha_housekeeper/plan_create");
  assert.deepEqual(create.actions, [{ kind: "replace_references", object_id: "sensor.a_power", target: "sensor.b_power" }, { kind: "migrate_meter", object_id: "sensor.a_total", target: "sensor.b_total", mode: "statistics" }]);
  assert.equal(el.plan.plan_id, "p1");
});

test("a plan shows its follow-up, expected end state and audit report; a regression reaches the to-do list", async () => {
  const { el } = panel("en", { setTimeout: () => 0 });
  const plan = { plan_id: "p1", status: "verified", actions: [], followup: { state: "regression", at: "2026-10-09T10:00:00+00:00", new_count: 2, new: [{ classification: "broken_reference", object_id: "automation.x", key: "k" }] },
    simulation: { removed: 3, removed_devices: 1, disabled: 0, disabled_devices: 0, replaced: 4, replaced_by_source: [{ name: "Light", type: "automation", count: 4 }], meters: 0, remaining_certain: 1, remaining_uncertain: 2, statistics_orphaned_count: 1, blocked: 0 } };
  const follow = el.followupLine(plan);
  assert.ok(follow.includes("Regression") && follow.includes("2 new findings") && follow.includes("broken reference: automation.x"));
  const kinds = el.simulationBlock({ ...plan, simulation: { ...plan.simulation, kinds: { disabled: { automation: 1, script: 2 }, hidden: { scene: 1 } } } });
  assert.ok(kinds.includes("1 automation disabled") && kinds.includes("2 scripts disabled") && kinds.includes("1 scene are hidden"), "each kind is named as what it is");
  const sim = el.simulationBlock(plan);
  assert.ok(sim.includes("3 entities removed (1 device)") && sim.includes("4 references replaced (Light: 4)") && sim.includes("1 certain uses remain") && sim.includes("2 uncertain or manual uses remain") && sim.includes("1 statistics likely orphaned") && sim.includes("Limits:"));
  const counted = el.simulationBlock({ ...plan, simulation: { ...plan.simulation, rows_counted: true, purge_rows: 1234, history_rows_kept: 56 } });
  assert.ok(counted.includes("recorder rows will be removed") && counted.includes("56 history rows stay"));
  const split = el.simulationBlock({ ...plan, recorder_keep_days: 10, simulation: { ...plan.simulation, removed: 1, removed_devices: 0, rows_counted: true, purge_rows: 0, history_rows_kept: 165, history_states_kept: 163, history_stats_kept: 2 } });
  assert.ok(el.simulationBlock({ ...plan, recorder_auto_purge: false, simulation: { ...plan.simulation, rows_counted: true, purge_rows: 0, history_states_kept: 3, history_stats_kept: 0 } }).includes("3 stored states stay in the database for good"));
  assert.ok(split.includes("1 entity removed<") && split.includes("163 stored states stay in the database until the recorder deletes them after 10 days") && split.includes("2 rows of long-term statistics stay for good"));
  assert.ok(!sim.includes("recorder rows"), "no numbers without a count");
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { filename: "housekeeper-plan-p1.md", anonymized: !msg.anonymize === false, markdown: "# Audit report" }; } };
  await el.loadReport("p1");
  assert.equal(calls[0].anonymize, false);
  assert.ok(el.reportBlock(plan).includes("# Audit report") && el.reportBlock(plan).includes("data-report-download"));
  el.data = { objects: [], quarantine: [], findings: [], edges: [], meta: {}, regressions: [{ plan_id: "p1", at: "2026-10-09T10:00:00+00:00", new_count: 2 }] };
  assert.ok(el.todoItems().some(item => item.key === "followup" && item.count === 1));
});

test("the unused view has a tab for the entities and one for the orphaned statistics", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, orphaned_statistics: [{ statistic_id: "sensor.old", in_energy: false }] };
  el.view = "unreferenced"; el._orphanLastRequested = true;
  el.render();
  assert.ok(shadow.innerHTML.includes('data-view-tab="unreferenced|statistics"'));
  el.pickViewTab("unreferenced|statistics");
  assert.equal(el.unrefTab, "statistics");
  assert.ok(shadow.innerHTML.includes('aria-selected="true"') && shadow.innerHTML.includes('data-psel="sensor.old"'));
});

test("automation diagnostics: quality dimensions, criteria, coverage, comparison and the dry run", async () => {
  const calls = [];
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  const dim = (level, key = "runs") => ({ level, reasons: [{ key, count: 3 }] });
  const quality = { items: [{ entity_id: "automation.hall", name: "Hall", status: "active", worst: "red", dimensions: { integrity: dim("ok"), reliability: dim("red", "failing"), effectiveness: dim("unknown", "no_criteria"), maintainability: dim("info", "no_description"), restart_safety: dim("ok"), efficiency: dim("ok"), conflicts: dim("warn", "conflict") } }] };
  const answers = {
    "ha_housekeeper/automation_quality": quality,
    "ha_housekeeper/criteria": { entity_id: "automation.hall", criteria: [], stats: { ok: 0, missed: 0 }, recent: [], limits: {} },
    "ha_housekeeper/criteria_set": { entity_id: "automation.hall", criteria: [{ id: "a1", targets: [{ entity_id: "light.hall", state: "on" }], within: 5, hold: 0 }], stats: { ok: 2, missed: 1 }, recent: [] },
    "ha_housekeeper/coverage": { enabled: true, runs: 12, since: "2026-09-20T10:00:00+00:00", ready: true, never: ["trigger/1"], thresholds: { min_runs: 10, min_days: 7 }, rows: [{ id: "trigger/0", kind: "trigger", label: "state: binary_sensor.door", count: 12, mean_ms: 1500, max_ms: 2000 }, { id: "trigger/1", kind: "trigger", label: "time: 07:00", count: 0, mean_ms: null, max_ms: null }] },
    "ha_housekeeper/trace_compare": { runs: [{ run_id: "r1", start: "2026-10-09T08:00:00+00:00", execution: "finished", trigger: "state of x" }, { run_id: "r2", start: "2026-10-09T09:00:00+00:00", execution: "error", trigger: "time" }] },
    "ha_housekeeper/automation_dry_run": { executes: false, triggers: [{ index: 0, result: true, platform: "state" }], conditions: true, branches: ["action/0/default"], calls: [{ service: "lock.unlock", targets: ["lock.front"], certain: false, critical: true, missing: [], disabled: [], templated: false }], uncertain: true, limits: [] },
  };
  el._hass = { language: "en", callWS: async msg => { calls.push(JSON.parse(JSON.stringify(msg))); if (msg.type === "ha_housekeeper/trace_compare" && msg.run_a) return { older: {}, newer: {}, differences: [{ kind: "execution", a: "finished", b: "error" }, { kind: "duration", a: 1000, b: 4000, factor: 4 }], updates_between: [], criterion: { older: true, newer: false } }; return answers[msg.type]; } };
  el.data = { ...DATA, objects: [...DATA.objects] };
  await el.loadQuality();
  let html = el.qualityView();
  assert.ok(html.includes("Hall") && html.includes("Reliability") && html.includes("Restart safety") && html.includes('title="Many errors'));
  assert.ok(!html.includes("Overall"), "no single score");
  assert.ok(!html.includes("data-diag-open"), "the overview has no diagnosis column");
  const hall = { object_type: "automation", object_id: "automation.hall", name: "Hall" };
  assert.ok(el.detailTabs(hall, "automation:automation.hall").some(([id]) => id === "diagnosis"), "the detail page has a diagnosis tab");
  el.diag.loadedFor = "automation.hall";
  await el.loadDiag("automation.hall");
  el.folds = { diag_more: true };
  html = el.diagTab(hall);
  assert.equal(el.diag.sel, "automation.hall");
  assert.ok(html.includes("Reliability") && html.includes("No success criterion defined") && html.includes("never reached") && html.includes("Compare") && html.includes("Test run"));
  el.editCriteria("automation.hall");
  el.diag.draft.push({ targets: [{ entity_id: "light.hall", state: "on" }], within: "5", hold: "0" });
  await el.saveCriteria();
  const set = calls.find(c => c.type === "ha_housekeeper/criteria_set");
  assert.deepEqual(set.criteria, [{ targets: [{ entity_id: "light.hall", state: "on" }], within: 5, hold: 0 }]);
  assert.ok(el.criteriaCard("automation.hall").includes("2 reached, 1 missed"));
  el.editCriteria("automation.hall");
  el.diag.draft = [{ type: "call", service: " notify.phone ", within: "8" }];
  assert.ok(el.criteriaForm().includes('data-crit-service="0"') && !el.criteriaForm().includes("data-crit-hold"));
  calls.length = 0;
  await el.saveCriteria();
  assert.deepEqual(calls.find(c => c.type === "ha_housekeeper/criteria_set").criteria, [{ type: "call", service: "notify.phone", within: 8 }]);
  el.diag.compare.a = "r1"; el.diag.compare.b = "r2";
  await el.runCompare();
  const lines = el.compareLines(el.diag.compare.result);
  assert.ok(lines.includes("finished → error") && lines.includes("factor 4") && lines.includes("older run reached, newer run missed"));
  el.dryState().states[0] = { entity_id: "binary_sensor.door", state: "on" };
  await el.runDry();
  assert.deepEqual(calls.at(-1).states, { "binary_sensor.door": "on" });
  const dry = el.dryResult(el.diag.dry.result);
  assert.ok(dry.includes("lock.unlock") && dry.includes("critical") && dry.includes("uncertain") && dry.includes("fires"));
  el.data = { ...DATA, criteria_alerts: [{ entity_id: "automation.hall", ok: 1, missed: 4 }], findings: [{ key: "g1", rule_id: "automation.goal_missed", object_id: "automation.hall", classification: "problem", confidence: 0.8, ignored: false }] };
  assert.ok(el.todoItems().some(item => item.key === "criteria" && item.count === 1 && item.jump.includes('data-filter="automation.goal_missed"')), "a missed criterion is counted and shown as its finding");
});

test("the health card names the score and the count; the safety line shows backup, last change, undo and follow-ups; a cause folds its follow-ups", () => {
  const { el, shadow } = panel("en");
  el.view = "overview";
  el.backup = { available: true, checks: [{ id: "newest", level: "ok", values: { age_hours: 5 } }] };
  el.journal = [
    { plan_id: "a", status: "verified", finished_at: "2026-10-08T10:00:00+00:00", undoable: true, followup: "watching" },
    { plan_id: "b", status: "verified", finished_at: "2026-10-01T10:00:00+00:00", undoable: false, followup: "regression" },
  ];
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("class=\"statushead\"") && /data-todo-go=|Nothing urgent|All good/.test(html));
  assert.ok(/of \d+ objects with a finding/.test(html));
  assert.ok(html.includes("Last backup: 5 h ago") && html.includes("undo available") && html.includes("1 plan is being watched") && html.includes("1 regression after a change"));
  el.journal = [{ plan_id: "c", status: "verified", finished_at: "2026-10-08T10:00:00+00:00", undoable: false }];
  assert.ok(el.safetyBar().includes("Last plan: ") && el.safetyBar().includes("· final"));
  el.data = { ...DATA, causes: [{ id: "integration_down:x", kind: "integration_down", object_type: "config_entry", object_id: "x", name: "Zigbee", follower_count: 47, consumers: { automation: 12, dashboard: 2 } }] };
  assert.ok(entriesOf(el).includes("47 entities, 12 automations, 2 dashboards affected"));
});

test("removing offers the recorder choice and sends it with the plan only when it is not 'keep'", async () => {
  const calls = [];
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true } };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { plan_id: "p", actions: [], status: "dry_run" }; } };
  el.cleanupKind = "remove_entity"; el.cleanupSel = new Set(["sensor.b"]);
  assert.ok(el.recorderChoice(true).includes("Delete statistics and history"));
  assert.equal(el.recorderChoice(false), "");
  await el.createPlan();
  const created = () => calls.filter(c => c.type === "ha_housekeeper/plan_create");
  assert.equal(JSON.stringify(created()[0].actions), JSON.stringify([{ kind: "remove_entity", object_id: "sensor.b" }]));
  el.cleanupRecorder = "statistics";
  await el.createPlan();
  assert.equal(created()[1].actions[0].recorder, "statistics");
});

test("a removal chooses the recorder data per entity: its own choice, the default, and never for the Energy dashboard", async () => {
  const calls = [];
  const { el } = panel("en");
  const ent = (id, stats) => ({ object_type: "entity", object_id: id, name: id, status: "unavailable", has_statistics: stats });
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [...DATA.objects, ent("sensor.a", true), ent("sensor.b", false), ent("sensor.e", true)], edges: [{ source: "dashboard:energy", target: "entity:sensor.e", relation: "SHOWS", confidence: "certain" }] };
  el._rev = (el._rev || 0) + 1;
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { plan_id: "p", actions: [], status: "dry_run" }; } };
  el.cleanupKind = "remove_entity"; el.cleanupSel = new Set(["sensor.a", "sensor.b", "sensor.e"]);
  assert.ok(el.recorderOwn(el.findObject("entity:sensor.a")).includes("+ History") && !el.recorderOwn(el.findObject("entity:sensor.a")).includes(">Delete history<"), "an entity with statistics: keep, statistics, + history");
  assert.ok(el.recorderOwn(el.findObject("entity:sensor.b")).includes(">Delete history<"), "without statistics only the history can go");
  assert.ok(el.recorderOwn(el.findObject("entity:sensor.e")).includes("Energy dashboard uses it"));
  el.cleanupRecorder = "statistics"; el.cleanupRecorderOwn = { "sensor.a": "keep", "sensor.b": "states" };
  await el.createPlan();
  assert.equal(JSON.stringify(calls.find(c => c.type === "ha_housekeeper/plan_create").actions), JSON.stringify([{ kind: "remove_entity", object_id: "sensor.a" }, { kind: "remove_entity", object_id: "sensor.b", recorder: "states" }, { kind: "remove_entity", object_id: "sensor.e" }]));
  const sum = el.recorderSummary({ actions: [{ kind: "remove_entity", recorder: "states", used_by: [] }, { kind: "remove_entity", used_by: [] }, { kind: "remove_entity", used_by: [{ source: "dashboard:energy" }] }] });
  assert.ok(sum.includes("1 delete statistics and history") && sum.includes("1 keep their data") && sum.includes("1 data locked (Energy)"));
});

test("the History tab holds the logbook, the plans of the journal that named the object, and the life of a device", () => {
  const { el } = panel("en");
  const ent = { object_type: "entity", object_id: "sensor.h", name: "H", status: "active" }, dev = { object_type: "device", object_id: "d9", name: "D", status: "active" };
  el.data = { ...DATA, objects: [...DATA.objects, ent, dev], notes: [{ id: "n1", title: "Stick replaced", at: "2026-10-08T18:05:00+00:00", target: "entity:sensor.h" }] };
  el._rev = (el._rev || 0) + 1;
  assert.ok(el.plansCard(ent).includes("Loading the journal"), "no journal yet");
  el.journal = [{ plan_id: "p1", created_at: "2026-10-01T10:00:00+00:00", status: "verified", summary: { total: 1, ok: 1, review: 0, blocked: 0 }, objects: ["sensor.h"] }, { plan_id: "p2", created_at: "2026-10-02T10:00:00+00:00", status: "verified", objects: ["sensor.other"] }];
  assert.equal(el.historyCount(ent), 2, "one entry and one plan");
  const html = el.historyTab(ent);
  assert.ok(html.includes("Stick replaced") && html.includes('data-plan-open="p1"') && !html.includes('data-plan-open="p2"') && html.includes("data-note-add-for"));
  assert.ok(/<tr data-plan-open="p1" tabindex="0" role="button"/.test(html), "the plans are a table like the Journal; a row opens its plan");
  assert.ok(el.detailTabs(ent, "entity:sensor.h").some(([id, , n]) => id === "history" && n === 2));
  const seen = { ...ent, status_since: "2026-10-01T10:00:00+00:00", last_changed: "2026-10-10T10:00:00+00:00", created_at: "2025-08-05T12:16:00+00:00" };
  const lines = el.noticedLines(seen, "entity:sensor.h");
  assert.equal(JSON.stringify(lines.map(l => l.text)), JSON.stringify(["Last state change", "Observed since", "Created"]), "dated lines, newest first");
  assert.ok(el.noticedCard(seen, "entity:sensor.h").includes("Noticed by Housekeeper") && el.historyTab(seen).includes("Noticed by Housekeeper"));
  assert.ok(el.knownHistoryLink(seen, "entity:sensor.h").includes('data-goto-tab="history"'));
  assert.ok(el.detailTabs({ object_type: "dashboard", object_id: "x", name: "x" }, "dashboard:x").every(([id]) => id !== "history"), "kinds without a logbook have no tab");
});

test("deleting asks in a dialog first; the deletion runs only from its confirmation", async () => {
  const { el } = panel("en");
  let ran = 0;
  assert.equal(el.confirmDialog(), "");
  el.confirmAsk(el.t("confirmRem", { name: "Filter" }), () => { ran += 1; });
  const html = el.confirmDialog();
  assert.ok(html.includes("Really delete?") && html.includes("The reminder “Filter” and its history will be deleted.") && html.includes("data-confirm-yes") && html.includes("data-confirm-no"));
  assert.equal(ran, 0, "nothing runs before the confirmation");
  el.confirmClose();
  assert.equal(el.confirmState, null);
  assert.equal(ran, 0, "cancel deletes nothing");
  assert.ok(el.t("confirmPlanDelete", { date: "x" }).includes("no longer possible") && el.t("confirmPlan") === "Confirm" && el.t("confirmRemDay", { date: "d", name: "n" }).includes("due day stays"));
});

test("the logbook editor names the object it was opened for and offers the picker only when none is set or on request", () => {
  const { el } = panel("en");
  el.data = { ...DATA, notes: [] };
  el.noteOpen(null, "entity:sensor.a");
  let html = el.noteEditor();
  assert.ok(html.includes("data-note-retarget") && !html.includes('data-picker="note"') && el.logbookView().includes("New entry") && !html.includes("audit report"));
  el.noteDraft.changeTarget = true;
  assert.ok(el.noteEditor().includes('data-picker="note"'), "after 'change' the picker shows");
  el.noteOpen(null, "");
  html = el.noteEditor();
  assert.ok(html.includes('data-picker="note"') && !html.includes("data-note-retarget"), "from the global logbook the object is chosen here");
});

test("the protection mode shows in the safety line and the settings, and is set through the server", async () => {
  const calls = [];
  const { el, shadow } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, protection: "read_only" } };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return {}; } };
  assert.ok(el.safetyBar().includes("Protection mode: Watch"));
  assert.ok(el.eventsCard().includes("ha_housekeeper_backup_overdue") && el.protectionCard().includes('value="read_only" data-protection checked'));
  await el.setProtection("full");
  assert.equal(JSON.stringify(calls.find(c => c.type === "ha_housekeeper/protection_set")), JSON.stringify({ type: "ha_housekeeper/protection_set", mode: "full" }));
  assert.equal(el.data.meta.protection, "full");
  assert.ok(el.safetyBar().includes("Protection mode: Everything"));
  const card = el.protectionCard();
  assert.equal((card.match(/data-protection/g) || []).length, 3);
  assert.ok(!card.includes("quarantine") && !card.includes("class=\"factnote\""));
  el.data = { ...DATA, meta: { ...DATA.meta, protection: "read_only", protection_migrated: "quarantine" } };
  assert.ok(el.protectionCard().includes("no longer exists"));
  el.data = { ...DATA, meta: { ...DATA.meta, protection: undefined } };
  assert.ok(el.protectionCard().includes('value="read_only" data-protection checked'), "an unknown mode is shown as the strictest, not as everything");
  void shadow;
});

test("the batteries view shows the forecast with groups and the reminders, which are saved through the server", async () => {
  const calls = [];
  const { el } = panel("en");
  el.view = "batteries";
  el.data = { ...DATA, reminders: [{ id: "r1", name: "Water filter", interval_days: 90, last_done: "2026-07-01", history: ["2026-07-01"], due: "2026-09-29", days_left: -10, state: "due", note: "" }] };
  el.batteryTrend = { available: true, busy: false, unknown: 2, groups: [{ from_days: 14, to_days: 27, entity_ids: ["sensor.a", "sensor.b"] }], rows: [{ entity_id: "sensor.a", name: "Door", level: 40, slope: -1, days_left: 20, state: "falling", points: 12 }] };
  el._btRequested = true; el._sysLightFor = el.data;
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { reminders: [] }; } };
  const forecast = el.batteryNeed();
  assert.ok(forecast.includes("When which battery runs out") && forecast.includes("no type"));
  const reminders = el.remindersCard();
  assert.ok(reminders.includes("Water filter") && reminders.includes("10 days overdue"));
  assert.ok(el.todoItems().some(i => i.key === "reminders"));
  el.remDraft = { id: "", name: "Descale", interval_days: "30", due: "2026-10-31", dueTouched: true, note: "" };
  await el.reminderCall({ action: "save", name: "Descale", interval_days: 30, due: "2026-10-31", note: "" });
  assert.equal(calls[0].type, "ha_housekeeper/reminder_set");
  assert.equal(el.remDraft, null);
  el.remOpen = ["r1"];
  assert.ok(el.reminderHistory({ id: "r1", name: "Water filter", interval_days: 90, last_done: "2026-07-01", history: ["2026-07-01"], due: "2026-09-29", days_left: -10, state: "due", note: "" }).includes("data-rem-hdel=\"r1|2026-07-01\""));
  el.view = "reminders";
  el.remDraft = el.remBlank();
  const editor = el.remindersView();
  assert.ok(editor.includes("data-rem-form") && editor.includes("New reminder") && editor.includes("page-editor") && !editor.includes('role="dialog"'), "the reminder uses a page editor");
  assert.ok(!editor.includes("data-rem-new") && !el.remindersCard().includes("data-rem-save"));
  el.remDraft = { ...el.remDraft, id: "r1" };
  assert.ok(el.remindersView().includes("Edit reminder"));
  el.remDraft = null;
  assert.ok(el.remindersView().includes("data-rem-new") && !el.remindersView().includes("data-rem-form"));
  const row = el.relRowBody({ title: "Hue", domain: "hue", entities: 3, availability: 99, setup: { count: 2, days: 7, last: "2026-10-08T10:00:00+00:00", state: "setup_retry" } });
  assert.ok(row.includes("Setup failures: 2 in 7 days") && row.includes("Currently in state setup_retry"));
  assert.ok(el.relRowBody({ title: "Hue", domain: "hue", entities: 3, availability: 99, setup: { count: 2, days: 7, attempts: 1200, attempts_since: "2026-10-20T10:00:00+00:00" } }).includes("About 1"));
  assert.equal(el.relSetupHint({ availability: 90, setup: { count: 3, days: 7 } }), "relHintOffline");
  assert.equal(el.relSetupHint({ availability: 90, layer: "cloud", setup: { count: 3, days: 7 } }), "relHintCloud");
  assert.equal(el.relSetupHint({ availability: 99.9, setup: { count: 3, days: 7 } }), "relHintEarly");
  assert.equal(el.relSetupHint({ availability: 99, setup: { count: 1, days: 7, state: "setup_error" } }), "relHintError");
  assert.equal(el.relSetupHint({ availability: 99 }), null);
  assert.ok(el.relSetupCell({ count: 2, days: 7, last: "2026-10-08T10:00:00+00:00" }).includes("2 in 7 days"));
});

test("findings get a status: known, snoozed, hidden, new and in work, and the list filters by it", async () => {
  const calls = [];
  const { el } = panel("en");
  const now = new Date().toISOString();
  const base = DATA.findings[0];
  const findings = [
    { ...base, key: "a", object_id: "sensor.a", ignored: true, ignored_by: "user", ignore_info: { kind: "keep", reason: "ok" } },
    { ...base, key: "b", object_id: "sensor.b", ignored: true, ignored_by: "user", ignore_info: { kind: "snooze", until: now } },
    { ...base, key: "c", object_id: "sensor.c", ignored: false, impact: "medium", first_seen_at: now },
    { ...base, key: "d", object_id: "sensor.d", ignored: false, impact: "medium", first_seen_at: "2020-01-01T00:00:00Z" },
  ];
  el.data = { ...DATA, findings };
  el.visit = { at: "2026-01-01T00:00:00+00:00", state: {} };
  el.journal = [{ plan_id: "p1", status: "dry_run", objects: ["sensor.d"], done_objects: [] }, { plan_id: "p2", status: "executed", finished_at: now, objects: ["sensor.z"], done_objects: ["sensor.z"] }];
  const keys = status => { el.findingStatus = status; return findings.filter(f => el.statusMatch(f)).map(f => f.key).join(""); };
  assert.equal(keys(""), "cd");
  assert.equal(keys("known"), "a");
  assert.equal(keys("snoozed"), "b");
  assert.equal(keys("new"), "c");
  assert.equal(keys("inwork"), "d");
  assert.equal(el.doneEvents().map(p => p.plan_id).join(), "p2");
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return {}; } };
  el.findSel = new Set(["c"]);
  el.bulk = { kind: "known", reason: "", days: 30, error: "" };
  await el.commitBulk();
  assert.equal(el.bulk.error, "decideNeedReason");
  el.bulk.reason = "on purpose";
  await el.commitBulk();
  assert.equal(JSON.stringify(calls.filter(c => c.type === "ha_housekeeper/ignore").map(c => [c.kind, c.reason, c.finding_key])), JSON.stringify([["keep", "on purpose", "c"]]));
  assert.equal(el.decidedState(findings[2]), "known");
});

test("the counter assistant scans, previews with a chart and asks for REPAIR", async () => {
  const { el, shadow } = panel("en");
  const found = { available: true, busy: false, checked: 12, items: [{ statistic_id: "sensor.water", name: "Water", unit: "m³", findings: [{ bad_first: 1788220800, bad_last: 1788260800, low: 41.5, high: 41.5, good_before: 91.69, good_after: 91.8 }] }] };
  const sent = [];
  el.data = stepCData().data; el.journal = []; el.view = "repair"; el.repairTask = "repair_counter"; el.cleanupKind = "repair_counter";
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return msg.type.endsWith("counter_scan") ? found : { ...REPAIR_PLAN }; } };
  el.render();
  assert.ok(shadow.innerHTML.includes("A counter must never fall") && shadow.innerHTML.includes("data-counter-scan") && shadow.innerHTML.includes("data-range-pick"));
  assert.equal((shadow.innerHTML.match(/data-counter-scan/g) || []).length, 1, "one button starts the check, also before the first one");
  await el.loadCounterScan(true);
  assert.ok(shadow.innerHTML.includes("sensor.water") && shadow.innerHTML.includes("data-counter-pick"));
  el.counterSel = "sensor.water"; el.counterMode = "interpolate";
  await el.createPlan();
  assert.equal(JSON.stringify(sent[1]), JSON.stringify({ type: "ha_housekeeper/plan_create", actions: [{ kind: "repair_counter", object_id: "sensor.water", mode: "interpolate" }] }));
  el.confirmation = { plan_id: "r1", token: "t", execute: ["sensor.water"], needs_acknowledgement: [] };
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("<polyline") && html.includes("5-minute rows") && !html.includes("data-confirm-word"));
  el.view = "repair"; el.render();
  // A range picked by hand becomes a repair_range request with seconds since 1970.
  el.counterId = "sensor.water"; el.rangeFrom = "2026-10-01T10:00"; el.rangeTo = "2026-10-01T12:00"; el.rangeMode = "fixed"; el.rangeFixed = "91,7";
  el.pickRange(shadow);
  await new Promise(r => setTimeout(r, 0));
  const range = sent.at(-1).actions[0];
  assert.equal(range.kind, "repair_range"); assert.equal(range.mode, "fixed"); assert.equal(range.range.fixed, 91.7);
  assert.equal(range.range.to - range.range.from, 7200);
  // A spike found in a measurement fills the range and shows the readings with two sliders.
  el.view = "repair"; el.render();
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return { error: null, kind: "measurement", unit: "°C", table: "short_term", points: Array.from({ length: 20 }, (_, i) => [1788200000 + i * 300, 20 + (i === 10 ? 65 : 0)]) }; } };
  el.takeRange("sensor.boiler", 1788202900, 1788203300);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(sent.at(-1).type, "ha_housekeeper/range_series");
  assert.ok(shadow.innerHTML.includes('data-range-slide="from"') && shadow.innerHTML.includes("data-range-band"));
  assert.equal(el.rangeFrom, el.localStamp(1788202900)); assert.equal(el.counterId, "sensor.boiler");
  const action = { ...REPAIR_PLAN.actions[0], kind: "repair_range", mode: "hold", counter: { kind: "measurement", unit: "°C", range: { from: 1788220800, to: 1788224400 }, bracket: [1788220000, 20, 1788225000, 21], available: { states: 4, short_term: 0, long_term: 2 },
    counts: { states: 2, short_term: 0, long_term: 1, estimated_long_term: 1, tail_short_term: 0, tail_long_term: 0 }, detail: { states: [[1788221000, "85", "20"]], short_term: { cols: ["mean", "min", "max"], rows: [], tails: [] }, long_term: { cols: ["mean", "min", "max"], rows: [[1788220800, [85, 20, 85], [20, 20, 20]]], tails: [] } }, series: [] } };
  const html2 = el.rangeDetail(action);
  assert.ok(html2.includes("Hourly rows") && html2.includes("no longer there") && html2.includes("estimate") && html2.includes("85 / 20 / 85"));
});

const REPAIR_PLAN = {
  plan_id: "r1", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 1, ok: 0, review: 1, blocked: 0 },
  actions: [{ kind: "repair_counter", object_type: "entity", object_id: "sensor.water", mode: "interpolate", name: "Water", verdict: "review", executable: true, reasons: ["counter_write"], used_by: [],
    counter: { unit: "m³", counts: { states: 3, short_term: 10, long_term: 10, tail_short_term: 40, tail_long_term: 30 }, skipped: {},
      findings: [{ bad_first: 1788220800, bad_last: 1788260800, low: 41.5, high: 41.5, good_before: 91.69, good_after: 91.8, series: [[1, 91, 91], [2, 41, 91], [3, 41, 91], [4, 91, 91]] }] } }],
};

test("refactoring hints are shown for reading, without a plan button", () => {
  const { el } = panel("en");
  el.diag = { quality: null, loading: false, error: "", sel: "automation.hall", criteria: {}, draft: null, message: "", detail: {} };
  el.refactorState().by["automation.hall"] = { enabled: true, editable: true, proposals: [{ fix: "hint_long_delay", count: 1, paths: ["action/0"], longest: 1800 }, { fix: "hint_dead_branch", count: 1, paths: ["action/1/choose/0"], entities: ["x.gone"] }] };
  const card = el.refactorCard("automation.hall");
  assert.ok(card.includes("the longest 30 min (action/0)") && card.includes("x.gone") && card.includes("writes nothing here"));
  assert.ok(!card.includes("data-refactor-plan"));
});

test("selected findings get a label through a plan that opens under Cleanup", async () => {
  const calls = [];
  const { el } = panel("en");
  const base = DATA.findings[0];
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "label", object_id: "review", name: "Review" }], findings: [{ ...base, key: "k1", object_id: DATA.objects.find(o => o.object_type === "entity").object_id }] };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { plan_id: "p1", status: "dry_run", actions: [], summary: { total: 1, ok: 1, review: 0, blocked: 0 } }; } };
  el.findSel = new Set(["k1"]);
  el.bulk = { kind: "label", label: "review", reason: "", days: 30, error: "" };
  assert.ok(el.bulkForm().includes('value="review"'));
  const scrolls = [], render = el.render.bind(el);
  el.render = () => { scrolls.push(Boolean(el._scrollPlan)); render(); };
  await el.commitBulk();
  const sent = calls.find(c => c.type === "ha_housekeeper/plan_create");
  assert.equal(JSON.stringify(sent.actions.map(a => [a.kind, a.target])), JSON.stringify([["add_label", "review"]]));
  assert.equal(el.view, "plan");
  await el.planLabel(sent.actions[0].object_id, "review"); // the same from the detail page
  assert.equal(scrolls.filter(Boolean).length, 2, "both open the page at the new plan (issue #8)");
});

test("a failed action shows a message and keeps the page, a failed load still replaces it", async () => {
  const { el } = panel("en");
  const toasts = [];
  el.toast = (text, error) => toasts.push([text, error]);
  el._hass = { language: "en", callWS: async () => { throw new Error("boom"); } };
  await el.planLabel("sensor.a", "review");
  assert.ok(!el.error);
  assert.deepEqual(toasts, [["That did not work: boom", true]]);
  assert.ok(!el.content().includes("Could not load inventory"));
});

test("a second click while a plan is being made sends no second request", async () => {
  const { el } = panel("en");
  const calls = [];
  let finish;
  el._hass = { language: "en", callWS: msg => { if (!msg.type.endsWith("/plan_create")) return Promise.resolve({}); calls.push(msg); return new Promise(resolve => { finish = () => resolve({ plan_id: "p1", status: "dry_run", actions: [] }); }); } };
  const first = el.planLabel("sensor.a", "review");
  assert.ok(el.planBusy);
  await el.planLabel("sensor.a", "review");
  finish(); await first;
  assert.equal(calls.length, 1);
  assert.ok(!el.planBusy && el.plan.plan_id === "p1");
});

test("the details for a bug report hold versions, browser and the last panel errors", () => {
  const { el } = panel("en");
  el.toast = () => {};
  el.failed(new Error("plan refused"));
  const text = el.issueText();
  assert.ok(text.includes("**Home Assistant:**") && text.includes("**Browser / app:**") && /action: plan refused/.test(text));
  assert.ok(text.includes("**AI access:** off") && el.issueText({ calls_24h: 4, changes_24h: 1 }).includes("4 calls and 1 changes in 24 hours"));
  assert.equal(el.diagnosticsData().recent_errors.length, 1);
});

test("every new plan opens through openNewPlan, so none is left out of view (issue #8)", () => {
  const dir = new URL("../panel-src/", import.meta.url);
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith(".js"))) {
    const src = fs.readFileSync(new URL(name, dir), "utf8");
    for (const m of src.matchAll(/type: "ha_housekeeper\/plan_create"/g)) {
      assert.ok(src.slice(m.index, m.index + 400).split("\n").slice(0, 3).join("\n").includes("openNewPlan("), `${name}: plan_create without openNewPlan`);
    }
  }
});

test("a preview that deletes statistics offers the states switch and is cancelled for good", async () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [] };
  const act = { kind: "purge_statistics", object_id: "sensor.old", name: "sensor.old", verdict: "review", executable: true, reasons: ["irreversible"], used_by: [], states: true };
  el.plan = { plan_id: "p9", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 1, ok: 0, review: 1, blocked: 0 }, actions: [act], simulation: { purge_states_rows: 7 } };
  el.journal = [el.plan]; el.view = "plan";
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return msg.type === "ha_housekeeper/plan_create" ? { ...el.plan, plan_id: "p10", actions: [{ ...act, states: msg.actions[0].states }] } : {}; } };
  el.render();
  assert.ok(shadow.innerHTML.includes("data-purge-states-switch") && shadow.innerHTML.includes("7 stored states"));
  await el.setPurgeStates(false);
  assert.equal(sent.find(m => m.type === "ha_housekeeper/plan_create").actions[0].states, false);
  assert.equal(el.plan.plan_id, "p10");
  assert.ok(sent.some(m => m.type === "ha_housekeeper/plan_delete" && m.plan_id === "p9"));
  await el.discardPlan();
  assert.ok(sent.some(m => m.type === "ha_housekeeper/plan_delete" && m.plan_id === "p10") && !el.journal.length && !el.plan);
});

test("orphaned statistics can be moved to proposed entities in one preview", async () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.new", name: "New", status: "active", unit: "kWh" }, { object_type: "entity", object_id: "sensor.new_grid", name: "NG", status: "active", unit: "kWh" }], edges: [], findings: [], orphaned_statistics: [{ statistic_id: "sensor.old", unit: "kWh", has_sum: true }, { statistic_id: "sensor.grid", unit: "kWh", has_sum: true, in_energy: true }], meta: { ...DATA.meta, recorder_available: true } };
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); if (msg.type === "ha_housekeeper/statistics_last") return { available: true, busy: false, first: { "sensor.old": 0, "sensor.new": 36000, "sensor.grid": 0, "sensor.new_grid": 0 }, last: { "sensor.old": 3600, "sensor.grid": 90000 }, rows: { "sensor.old": 2, "sensor.grid": 25, "sensor.new": 10, "sensor.new_grid": 24 } };
    return msg.type === "ha_housekeeper/entity_pairs" ? { pairs: [{ object_id: "sensor.old", name: "old", unit: "kWh", candidates: [{ object_id: "sensor.new", score: 5, reasons: [] }] }, { object_id: "sensor.grid", name: "grid", unit: "kWh", candidates: [{ object_id: "sensor.new_grid", score: 5, reasons: [] }] }] } : { plan_id: "px", actions: [], summary: {} }; } };
  el.view = "cleanup"; el.cleanupTab = "stats"; el.unrefTab = "statistics"; el.purgeSel = new Set(["sensor.old", "sensor.grid"]);
  assert.ok(el.orphanStatsView().includes("data-xfer-start"));
  el.xferStart(); await new Promise(r => setTimeout(r, 0));
  assert.equal(JSON.stringify(el.xfer.choices), JSON.stringify({ "sensor.old": "sensor.new", "sensor.grid": "sensor.new_grid" }));
  assert.ok(el.sameUnit("kWh/100km", "kWh/100 km") && !el.sameUnit("kWh", "Wh"), "spaces alone make no other unit");
  assert.ok(el.orphanStatsView().includes("data-xfer-create") && el.orphanStatsView().includes("data-xfer-energy"));
  const notes = el.orphanStatsView();
  assert.ok(notes.includes("panel ovvis"), "the list of the target field must not be cut off by the panel");
  assert.ok(notes.includes("Gap of 8 h") && notes.includes("Nothing to copy"), "the join is described before the preview: a gap for one row, nothing to copy for the other");
  Object.assign(el.xfer.spans["sensor.old"], { unit: "Wh", family: "energy" }); Object.assign(el.xfer.spans["sensor.new"], { unit: "kWh", family: "energy" });
  assert.ok(el.orphanStatsView().includes("Will be converted (Wh → kWh)"), "units of one kind are converted");
  el.xfer.spans["sensor.old"].family = "power";
  assert.ok(el.xferProblems(el.xfer.pairs[0]).some(p => p.tone === "red" && p.text.startsWith("Unit does not fit")), "what the preview would refuse is red");
  el.xfer.spans["sensor.old"].family = "energy";
  await el.xferCreate();
  const made = sent.find(m => m.type === "ha_housekeeper/plan_create");
  assert.equal(JSON.stringify(made.actions), JSON.stringify([{ kind: "migrate_meter", object_id: "sensor.old", target: "sensor.new", mode: "statistics" }, { kind: "migrate_meter", object_id: "sensor.grid", target: "sensor.new_grid", mode: "replace_statistics" }]));
  assert.equal(el.xfer, null);
});

test("after a verified move the old orphaned statistics are offered for deletion as a new plan", async () => {
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, orphaned_statistics: [{ statistic_id: "sensor.old", in_energy: false }, { statistic_id: "sensor.grid", in_energy: true }] };
  const done = (object_id, mode) => ({ kind: "migrate_meter", object_id, mode, result: { state: "done", statistics: { verified: true } } });
  el.plan = { plan_id: "m1", status: "verified", actions: [done("sensor.old", "statistics"), done("sensor.grid", "statistics")] };
  assert.equal(JSON.stringify(el.purgeOldIds(el.plan)), JSON.stringify(["sensor.old"]), "a series the Energy dashboard still names is not offered");
  el.plan = { ...el.plan, actions: [done("sensor.old", "statistics"), done("sensor.grid", "replace_statistics")] };
  assert.equal(JSON.stringify(el.purgeOldIds(el.plan)), JSON.stringify(["sensor.old", "sensor.grid"]));
  assert.ok(el.purgeOldCard(el.plan).includes("data-purge-old"));
  el.plan = { ...el.plan, status: "executed" };
  assert.equal(el.purgeOldCard(el.plan), "");
});

test("orphaned statistics can be filtered by whether they already count", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [], edges: [], findings: [], orphaned_statistics: [{ statistic_id: "sensor.counted", settled: true }, { statistic_id: "sensor.young", settled: false }] };
  el.view = "unreferenced"; el.unrefTab = "statistics"; el._orphanLastRequested = true;
  el._colOpen = "orphanstats:filter"; // the filters sit behind a button; open it
  el.render();
  assert.ok(shadow.innerHTML.includes('data-lf-chip="orphanstats|ready"') && shadow.innerHTML.includes("Still waiting"));
  el.lv.orphanstats.f.ready = "waiting"; el.render();
  assert.ok(shadow.innerHTML.includes("sensor.young") && !shadow.innerHTML.includes("sensor.counted"));
  el.lv.orphanstats.f.ready = "counted"; el.render();
  assert.ok(shadow.innerHTML.includes("sensor.counted") && !shadow.innerHTML.includes("sensor.young"));
});

test("the overview of an object offers its actions: decide a finding, replace a missing entity, disable, label", () => {
  const { el } = panel("en");
  el.lv = {}; el.render = () => {};
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "label", object_id: "lbl", name: "Check" }], findings: [
    { rule_id: "automation.missing_entity", object_id: "automation.c", classification: "broken_reference", confidence: 0.98, affected_object: "sensor.gone", key: "k9", ignored: false, evidence: [] },
    { ...DATA.findings[0], key: "k1", ignored: false },
  ] };
  const auto = el.actionsCard(el.findObject("automation:automation.c"), "automation:automation.c");
  assert.ok(auto.includes('data-fix-open="k9"') && !auto.includes("data-act-replace=") && !auto.includes("data-act-label-plan") && auto.includes("edit it there"), "the finding leads to the page Fix; replacing is a way there");
  assert.ok(!auto.includes("data-act-disable"));
  const entity = el.actionsCard(el.findObject("entity:sensor.a"), "entity:sensor.a");
  assert.ok(entity.includes('data-fix-open="k1"') && !entity.includes("data-act-disable="), "disabling is a way on the page Fix, not a button of the row");
  const before = el.data;
  el.data = { ...before, objects: before.objects.map(o => o.object_id === "sensor.a" ? { ...o, reason: "not_provided", not_provided_settled: true } : o), findings: [{ ...DATA.findings[0], rule_id: "entity.not_provided", key: "np", ignored: false }], quarantine: [] };
  assert.ok(!el.cleanupCandidates("disable_entity").length && el.cleanupCandidates("remove_entity").some(r => r.item.object_id === "sensor.a"), "a settled entity not provided is removed, not disabled, in Cleanup too");
  el.data = before;
  const gone = el.actionsCard({ ...el.findObject("entity:sensor.a"), reason: "not_provided", not_provided_settled: true }, "entity:sensor.a");
  assert.ok(gone.includes("data-fix-open=") && !gone.includes("data-act-disable="), "an entity no longer provided is not disabled; removing is a way on the page Fix");
  const twinData = el.data;
  el.data = { ...twinData, findings: [{ ...DATA.findings[0], key: "k1", ignored: false }, { rule_id: "entity.possible_duplicate", object_id: "sensor.a", classification: "possible_duplicate", confidence: 0.7, affected_object: "sensor.b", key: "kd", ignored: false }] };
  const twin = el.findingRows("entity:sensor.a");
  assert.ok(twin.includes("data-notdup=") && !twin.includes("data-act-replace="), "with a working twin, replacing is a way on the page; the row keeps “Not a duplicate”");
  el.data = twinData;
  assert.ok(el.labelForm({ object_type: "script", object_id: "script.x" }).includes("data-act-label-plan") && el.labelForm({ object_type: "device", object_id: "d1" }) === "", "scripts and scenes take a label too, devices not");
  el.startCleanup("replace_references", () => { el.replOld = "sensor.gone"; });
  assert.equal(el.view, "repair");
  assert.equal(el.repairTask, "replace_wizard", "replacing references is the single view of the replace assistant");
  assert.equal(el.rwState().single, true);
  assert.equal(el.replOld, "sensor.gone");
  assert.ok(!el.detailPanel("relations", el.findObject("entity:sensor.a"), "entity:sensor.a").includes("data-decide-open"), "findings moved off the dependencies tab");
  const rel = el.relationsCard("entity:sensor.a");
  assert.ok(rel.includes("<table") || rel.includes("noRelations") || rel.includes("factnote"), "the relations are a table or the empty note");
  assert.ok(!rel.includes("style="), "no inline style");
});

test("the relations of an object are two columns by direction: rows open known objects, a missing target is marked, the sentence names who does what", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "entity", object_id: "sensor.rel", name: "Rel", status: "active" }, { object_type: "automation", object_id: "automation.rel", name: "Rel auto", status: "active" }, { object_type: "device", object_id: "drel", name: "Rel device", status: "active" }],
    edges: [
      { source: "device:drel", target: "entity:sensor.rel", relation: "PROVIDES", confidence: "certain" },
      { source: "config_entry:CE", target: "device:drel", relation: "OWNS", confidence: "certain" },
      { source: "area:A", target: "device:drel", relation: "CONTAINS", confidence: "certain" },
      { source: "floor:F", target: "area:A", relation: "CONTAINS", confidence: "certain" },
      { source: "config_entry:CE", target: "entity:sensor.rel", relation: "PROVIDES", confidence: "certain" },
      { source: "automation:automation.rel", target: "entity:sensor.rel", relation: "TARGETS", confidence: "certain" },
      { source: "entity:sensor.rel", target: "entity:sensor.gone", relation: "TARGETS", confidence: "certain", location: "a" },
      { source: "entity:sensor.rel", target: "entity:sensor.gone", relation: "TARGETS", confidence: "certain", location: "b" }],
    findings: [{ key: "kg", rule_id: "x", classification: "broken_reference", affected_object: "sensor.gone", object_id: "sensor.rel" }] };
  const rel = el.relationsCard("entity:sensor.rel");
  assert.equal((rel.match(/class="depcol"/g) || []).length, 2, "one column for the origin and one for the usage");
  assert.ok(rel.includes('data-graph-open="entity:sensor.rel"'), "the card links to the dependency graph");
  assert.ok(rel.includes('data-object="automation:automation.rel"') && rel.includes('data-object="device:drel"'), "a known object opens");
  assert.ok(!rel.includes('data-object="entity:sensor.gone"') && rel.includes('pill red">Missing'), "a missing target is marked and does not open");
  assert.ok(rel.includes("2 places"), "the same relation at two places is one row");
  assert.ok(rel.indexOf("owns Rel device") < rel.indexOf("provides this object") && rel.includes("deprow ind1"), "the origin is a chain from the integration down to the device");
  assert.equal((rel.match(/provides this object/g) || []).length, 1, "the integration does not provide the entity a second time");
  assert.ok(rel.includes("Where is it?") && rel.includes("F › A") && !rel.includes("contains this object"), "floor and area are a location, not part of the origin chain");
  assert.equal(JSON.stringify(el.locationPath("entity:sensor.rel").path), '["floor:F","area:A"]');
  assert.ok(rel.includes("Where does it come from?") && rel.includes("Where is it used?"), "the two blocks are named by direction");
  assert.ok(rel.includes("provides this object") && rel.includes("controls this object") && rel.includes("is controlled by this object"), "each row says who does what to this object");
});

test("the repair view offers its tasks as tiles; one opens its assistant and the plan is finished there", () => {
  const { el, shadow } = panel("en");
  el.data = stepCData().data; el.journal = []; el.view = "repair"; el.repairTask = null;
  el.render();
  let html = shadow.innerHTML;
  for (const kind of ["repair_counter", "replace_wizard", "exchange_device"]) assert.ok(html.includes(`data-repair-task="${kind}"`), kind);
  assert.ok(!html.includes('data-repair-task="migrate_meter"') && !html.includes('data-repair-task="replace_references"'), "meter and references are kinds of one assistant now");
  assert.ok(!html.includes("data-cleanup-kind") && html.includes("not checked"));
  el.counterScan = { available: true, items: [], checked: 3 }; el.render();
  assert.ok(shadow.innerHTML.includes("none found"));
  el.repairTask = "replace_wizard"; el.cleanupKind = "replace_wizard"; el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes('data-picker="replOld"') && html.includes('aria-pressed="true" data-repair-task="replace_wizard"') && !html.includes("data-repair-back"));
});

test("the overview has no tile card; a missed goal is a to-do row, not a card of its own", () => {
  const { el } = panel("en");
  el.data = { ...DATA, regressions: [], criteria_alerts: [] };
  el.goals = { met: 2, missed: 1, goals: [{ id: "broken_references", state: "missed", value: 43, limit: 0, unit: "count", enabled: true, default: 0 }, { id: "backup_age", state: "met", value: 3, limit: 48, unit: "hours", enabled: true, default: 48 }] };
  el._goalsRequested = true; el._goalsKey = el.data.meta.scanned_at || "";
  el.folds = { todo_care: true };
  const html = el.overview();
  assert.ok(!html.includes("hk-tiles"));
  assert.ok(html.includes("Broken references") && html.includes("Goal missed") && html.includes("allowed: none") && html.includes("Maintenance goals: 1 of 2 met") && html.includes("data-goals-settings"));
  assert.ok(!html.includes('aria-labelledby="hk-goals"') && html.includes("with a finding"));
  el.staleScan = () => null; // an old scan is a state topic and would colour the ring yellow
  assert.ok(el.health().tasks >= 1 && el.health().tone === "ok"); // a missed goal is an open task, but maintenance never colours the status
  el.data = { ...DATA, objects: [], findings: [], regressions: [], criteria_alerts: [] };
  el.goals = { met: 3, missed: 0, goals: [] };
  assert.deepEqual([el.health().percent, el.health().tone], [100, "ok"]);
});

test("detail, maintenance and settings offer their options as tiles that open one thing", () => {
  const { el, shadow } = panel("en");
  const sensor = { object_type: "entity", object_id: "sensor.water", name: "Water", status: "active", has_statistics: true };
  const dev = { object_type: "device", object_id: "dev1", name: "Lamp", status: "active" };
  el.data = { ...DATA, objects: [...DATA.objects, sensor, dev], findings: [] };
  const entity = el.actionsCard(sensor, "entity:sensor.water");
  assert.ok(entity.includes('data-act-repair="sensor.water"') && entity.includes('data-act-meter="sensor.water"') && entity.includes("What would you like to do?"));
  assert.ok(el.actionsCard(dev, "device:dev1").includes('data-act-exchange="dev1"'));
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return { error: null, kind: "counter", unit: "m³", table: "long_term", points: [] }; } };
  el.repairValues("sensor.water");
  assert.equal(el.view, "repair"); assert.equal(el.repairTask, "repair_counter"); assert.equal(el.counterId, "sensor.water");
  assert.equal(sent.at(-1).type, "ha_housekeeper/range_series");
  el.view = "maintenance"; el.render();
  for (const id of ["backup", "updates", "blueprints"]) assert.ok(shadow.innerHTML.includes(`data-view-tab="maintenance|${id}"`), id);
  el.view = "settings"; el.settingsTab = "protection"; el.render();
  for (const id of ["look", "protection", "scan", "info"]) assert.ok(shadow.innerHTML.includes(`data-set-tab="${id}"`), id);
  assert.ok(!shadow.innerHTML.includes('data-set-tab="exceptions"'), "the exceptions have their page under Monitoring only");
  assert.ok(shadow.innerHTML.includes("data-protection") && !shadow.innerHTML.includes("data-notify"));
});

test("the language can be set by hand, saved with the preferences, and falls back to Home Assistant", () => {
  const { el, shadow } = panel("en");
  assert.equal(el.lang, "en");
  el.setPref("language", "de");
  assert.equal(el.lang, "de"); assert.equal(el.t("settings"), TEXT_DE_SETTINGS);
  assert.equal(el.sanitizePrefs({ language: "xx" }).language, "auto");
  el.setPref("language", "auto");
  assert.equal(el.lang, "en");
  el.view = "settings"; el.settingsTab = "look"; el.render();
  assert.ok(shadow.innerHTML.includes('data-pref-select="language"') && shadow.innerHTML.includes('<option value="de"') && shadow.innerHTML.includes('<option value="auto" selected'));
});
test("the sensor field lists matching sensors with statistics while typing and takes the picked one", () => {
  const { el } = panel("en");
  const mk = (id, stats) => ({ object_type: "entity", object_id: id, name: id, status: "active", has_statistics: stats });
  el.data = { ...DATA, objects: [mk("sensor.water_meter", true), mk("sensor.water_temp", true), mk("sensor.water_off", false), mk("light.water", true)] };
  el.counterId = "water"; el._picker = { name: "counter", open: true, index: 0 };
  assert.equal(el.pickerResults("counter").map(o => o.object_id).join(), "sensor.water_meter,sensor.water_temp");
  const html = el.pickerBox("counter", "sensor.x", "data-counter-id");
  assert.ok(html.includes('data-picker-item="entity:sensor.water_meter"') && !html.includes("water_off") && !html.includes("light.water"));
  assert.ok(html.includes('data-picker-clear="counter"'));  // the cross empties the field, and is not there while it is empty
  el.counterId = ""; assert.ok(!el.pickerBox("counter", "sensor.x").includes("data-picker-clear")); el.counterId = "water";
  el.pickerPick("counter", "entity:sensor.water_temp");
  assert.equal(el.counterId, "sensor.water_temp"); assert.equal(el._picker.open, false);
  // the dependency path uses the same search for every kind of object and opens the picked one
  el.data = { ...el.data, objects: [...el.data.objects, { object_type: "device", object_id: "d1", name: "Water pump", status: "active" }] };
  el.graphQuery = "water pump";
  assert.equal(el.pickerResults("graph").map(o => o.object_id).join(), "d1");
  el.noteGraphStep = () => {}; el.pickerPick("graph", "device:d1");
  assert.equal(el.graphSelected.object_id, "d1"); assert.equal(el.graphQuery, "");
});
test("a pattern for similar devices is suggested only for a name with an id, and a pattern rule is named by its patterns", () => {
  const { el } = panel("en");
  const picks = names => el.excSimilarPicks(names, n => ({ name: n }));
  assert.equal(picks(["browser_mod_6c369938_e3db584b"]).map(p => p.id).join(), "browser_mod_*");
  assert.equal(picks(["Hue Lamp"]).length, 0);
  assert.equal(picks(["browser_mod_6c369938_a", "tablet_9ebb98d1_b"]).length, 0);
  assert.equal(el.excRuleName({ kind: "pattern", on: "device", targets: ["browser_mod_*", "Tablet *"] }), "Device name browser_mod_*, Tablet *");
});
test("two loads of the rules share one answer, and an integration entry is offered as its integration, not as an object", async () => {
  const { el } = panel("en");
  let calls = 0;
  el._hass = { callWS: async msg => { if (msg.type === "ha_housekeeper/exceptions") calls++; return { rules: [], areas: [], labels: [], integrations: [{ id: "hue", name: "Hue (hue)" }], domains: [], devices: [], entities: [] }; } };
  await Promise.all([el.loadExceptions(), el.loadExceptions()]);
  assert.equal(calls, 1);
  assert.ok(el.exc);
  el.data = { ...DATA, objects: [{ object_type: "config_entry", object_id: "e1", name: "My Hue", domain: "hue", status: "active" }] };
  await el.openExceptionFor(["config_entry:e1"]);
  assert.equal(el.excForm.scopes.map(s => s.id).join(), "integrations");
});
test("the effect of a rule that is off or only for the vacation says so", async () => {
  const { el } = panel("en");
  el.exc = { vacation: { state: "off" } };
  const hide = { action: "hide", enabled: true, scope: "always", effect: { hide: 2, objects: 1 } };
  assert.equal(el.excEffect({ ...hide, enabled: false }), "Switched off");
  assert.ok(el.excEffect({ ...hide, scope: "vacation" }).startsWith("In the vacation: "));
  el.exc.vacation.state = "on";
  assert.ok(!el.excEffect({ ...hide, scope: "vacation" }).startsWith("In the vacation"));
  assert.ok(el.excEffect(hide).includes("2"));
});
test("the groups of choices in the rule form are named for a screen reader, and each switch names its rule", () => {
  const { el } = panel("en");
  el.exc = { rules: [], areas: [], labels: [], integrations: [], domains: [], devices: [], entities: [], vacation: {} };
  el.excForm = { id: "", kind: "any", on: "device", patternText: "", targets: [], picks: [], action: "hide", scope: "always", search: "", days: 7, enabled: true, note: "", error: "", preview: null };
  const html = el.excFormHtml(el.excForm);
  for (const name of ["Kind", "Action"]) assert.ok(html.includes(`role="group" aria-label="${name}"`), name);
  const cells = el.excRuleCells({ id: "r1", kind: "area", targets: ["kitchen"], action: "hide", scope: "always", enabled: true });
  assert.ok(cells.find(c => c.key === "on").cell().includes("aria-label=\"Rule active: "));
});
test("the vacation tile is warm only for vacation rules without a switch or a switch that reports nothing", () => {
  const { el } = panel("en");
  const tone = (rules, vacation) => { el.exc = { rules, vacation, areas: [], labels: [], integrations: [], domains: [], devices: [], entities: [] }; return el.exceptionsView().includes("pill warn") ? "warn" : "calm"; };
  assert.equal(tone([], {}), "calm");
  assert.equal(tone([{ id: "a", scope: "vacation", kind: "area", targets: ["x"], action: "hide", enabled: true }], {}), "warn");
  assert.equal(tone([], { entity: "input_boolean.v", state: "unavailable" }), "warn");
  assert.equal(tone([], { entity: "input_boolean.v", state: "off" }), "calm");
});
test("the row menu of a rule that hits objects offers its hits, and the hits open their pages", () => {
  const { el } = panel("en");
  const rule = { id: "r1", kind: "area", targets: ["kitchen"], action: "hide", scope: "always", enabled: true, effect: { hide: 2, objects: 1 } };
  const menu = r => el.excRuleCells(r).find(c => c.key === "acts").cell();
  assert.ok(menu(rule).includes('data-exc-hits="r1"') && menu(rule).includes("Show hits"));
  assert.ok(!menu({ ...rule, effect: { hide: 0, objects: 0 } }).includes("data-exc-hits"));
});
const TEXT_DE_SETTINGS = "Einstellungen";
test("batteries in volts are not read as percent and sit in the same list with the guessed type", () => {
  const { el } = panel("en");
  const bat = (id, unit, state) => ({ object_type: "entity", object_id: id, name: id, status: "active", device_class: "battery", unit, state });
  el.data = { ...DATA, objects: [bat("sensor.pct", "%", "15"), bat("sensor.volt", "V", "3.1")] };
  assert.equal(el.batteryRows().map(r => r.item.object_id).join(), "sensor.pct");
  el.batteryTrend = { available: true, busy: false, rows: [], groups: [], unknown: 0, voltage: { unknown: 1, rows: [{ entity_id: "sensor.volt", name: "Coin", type: "coin3", limit: 2.5, level: 2.86, state: "falling", days_left: 24 }] } };
  el.batteryFilter = "all";
  const html = el.batteriesView();
  assert.ok(html.includes("2.86 V") && html.includes("3 V cell") && html.includes("2.50 V") && html.includes("sensor.pct"));
});

test("the class of a battery in volts is changed from the row menu, says it was chosen, and goes back to the guess", async () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.volt", name: "volt", status: "active", device_class: "battery", unit: "V", state: "3.1" }] };
  const row = manual => ({ entity_id: "sensor.volt", name: "Coin", type: manual ? "cell15" : "coin3", limit: manual ? 1.1 : 2.5, level: 2.86, state: "falling", days_left: 24, ...(manual ? { manual: true } : {}) });
  el.batteryTrend = { available: true, busy: false, rows: [], groups: [], unknown: 0, voltage: { unknown: 0, rows: [row(true)] } };
  el.batteryFilter = "all";
  assert.ok(el.batteriesView().includes('data-bv-open="sensor.volt"') && el.batteriesView().includes("chosen by you"));
  el.bvEdit = "sensor.volt";
  const form = el.batteriesView();
  assert.ok(form.includes("data-bv-select") && form.includes("Detect automatically") && form.includes('<option value="cell15" selected>'));
  const calls = [];
  el._hass.callWS = async msg => { calls.push(msg); return msg.type.endsWith("battery_trend") ? { available: true, busy: false, rows: [], groups: [], unknown: 0, voltage: { unknown: 0, rows: [row(false)] } } : { volt_classes: {} }; };
  await el.batterySetClass("sensor.volt", "");
  assert.equal(JSON.stringify(calls[0]), JSON.stringify({ type: "ha_housekeeper/battery_class_set", entity_id: "sensor.volt", volt_class: "" }));
  assert.ok(!el.bvEdit && !el.batteriesView().includes("chosen by you"), "back to the guess");
});

test("the recorder card of an entity counts on request and shows rows per table", async () => {
  const { el } = panel("en");
  el._hass.callWS = async () => ({ available: true, busy: false, keep_days: 10, states: { rows: 51405, first: 1.7e9, last: 1.7e9 + 864000 }, short: { rows: 0, first: null, last: null }, long: { rows: 0, first: null, last: null } });
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true } };
  const item = { object_type: "entity", object_id: "light.a" };
  assert.ok(el.entityRecorderCard(item).includes('data-erec="light.a"'));
  await el.loadEntityRecorder("light.a");
  const html = el.entityRecorderCard(item);
  assert.ok(html.includes("51,405") || html.includes("51.405"));
  assert.ok(html.includes("nothing stored") && html.includes("retention: 10 days"));
  assert.equal(el.entityRecorderCard({ object_type: "device", object_id: "d" }), "");
});

test("the loudest entities offer ticks, mark what can be excluded and share the selection with the costs", () => {
  const { el, shadow } = panel("en");
  const ent = (id, stats) => ({ object_id: id, object_type: "entity", name: id, has_statistics: stats, status: "active" });
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [ent("light.a", false), ent("sensor.s", true)], edges: [] };
  el._edgeIndex = null;
  el.storms = { available: true, busy: false, findings: [], integrations: [], events: [], entities: [
    { entity_id: "light.a", name: "A", rows: 5000, per_day: 5000, rows_24h: 5000, used: 0, has_statistics: false, suggest_exclude: true, no_new_state: 1, attr_bytes: 100 },
    { entity_id: "sensor.s", name: "S", rows: 4000, per_day: 4000, rows_24h: 4000, used: 0, has_statistics: true, suggest_exclude: false, no_new_state: 0, attr_bytes: 100 },
  ], total_rows: 9000, per_day: 9000, entity_count: 2, event_total: 0 };
  el.view = "recorder"; el.viewTab = { recorder: "entities" };
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes('data-exsel="light.a"') && html.includes("Recommended") && html.includes("has statistics"));
  assert.deepEqual(el._exSuggested, ["light.a"]);
});

test("a plan runs as a wizard: review, confirm with a way back, run, result; long plans come in pages", () => {
  const { el, shadow } = panel("en");
  const action = id => ({ kind: "disable_entity", object_id: id, name: id, verdict: "ok", executable: true, reasons: [] });
  const plan = (status, extra = {}) => ({ plan_id: "p", status, created_at: new Date().toISOString(), summary: { total: 25, ok: 25, review: 0, blocked: 0 }, actions: Array.from({ length: 25 }, (_, i) => action(`sensor.s${i}`)), ...extra });
  const stage = (p, confirming = false) => el.planStage(p, confirming);
  assert.deepEqual([stage(plan("dry_run")), stage(plan("dry_run"), true), stage(plan("running")), stage(plan("executed")), stage(plan("verified", { verification: { ok: true, checks: [] } })), stage(plan("aborted"))], [0, 1, 2, 2, 3, 3]);
  el.plan = plan("dry_run"); el.view = "plan"; el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("stepper") && html.includes("data-plan-stage") && html.includes("sensor.s0") && html.includes("sensor.s19") && !html.includes("sensor.s20") && html.includes("data-lpage"), "a long plan comes in pages");
  el.confirmation = { plan_id: "p", token: "t", execute: ["sensor.s0"], needs_acknowledgement: [] }; el.render();
  assert.ok(!shadow.innerHTML.includes("data-plan-back") && !shadow.innerHTML.includes("data-plan-execute"), "no second screen");
  el.confirmation = null; el.render();
  assert.ok(shadow.innerHTML.includes("data-plan-confirm") && !shadow.innerHTML.includes("data-plan-back"));
});

test("the export wizard builds CSV, Markdown and JSON from the chosen fields only and keeps credentials out", () => {
  const { el, shadow, downloads } = panel("en", { localStorage: fakeStorage() });
  const ent = (id, name, extra = {}) => ({ object_type: "entity", object_id: id, name, status: "active", platform: "hue", device_id: "d1", area_id: null, device_class: null, unit: null, ...extra });
  el.data = { ...DATA, meta: { ...DATA.meta }, objects: [
    ent("light.a", "=Lamp *A*", { unit: "lm" }), ent("sensor.b", "Sensor B"), ent("light.c", "C"),
    { object_type: "device", object_id: "d1", name: "Hub", status: "active", area_id: "a1" },
    { object_type: "area", object_id: "a1", name: "Living", status: "active" },
    { object_type: "automation", object_id: "auto1", name: "Evening", status: "active" },
  ], edges: [{ source: "automation:auto1", target: "entity:light.a", relation: "TRIGGERS_ON", confidence: "certain" }] };
  el._rev = (el._rev || 0) + 1;
  el._hass = { language: "en", states: { "light.a": { state: "on", attributes: { brightness: 200, access_token: "SECRET", friendly_name: "A", data: { access_token: "NESTED" } } }, "sensor.b": { state: "5", attributes: {} } } };
  assert.equal(JSON.stringify([...el.xpEntitiesOf("device:d1")].sort()), JSON.stringify(["light.a", "light.c", "sensor.b"]));
  assert.equal(JSON.stringify(el.xpEntitiesOf("automation:auto1")), JSON.stringify(["light.a"]));
  el.xpOpen(["light.a", "sensor.b"]);
  assert.equal(el.view, "inventory");
  assert.ok(shadow.innerHTML.includes("1. Selection") && shadow.innerHTML.includes("2 selected") && shadow.innerHTML.includes('data-xp-pick="light.c"'));
  // CSV: header, escaping of formulas, related names, no state and no attributes without a tick
  let out = el.xpBuild();
  assert.equal(out.ext, "csv");
  assert.ok(out.text.includes('"entity_id","name","domain","status","area","device","integration","device_class","unit","used_by"') && out.text.includes("\"'=Lamp *A*\"") && out.text.includes("Living") && out.text.includes("Evening"));
  assert.ok(!out.text.includes('"on"') && !out.text.includes("SECRET") && !out.text.includes("brightness"));
  // attributes: offered without the sensitive one, written only when ticked
  el.xp.g.attr = true;
  assert.deepEqual(el.xpOfferedAttrs(), ["brightness", "friendly_name"]);
  el.xp.attrs.add("brightness"); el.xp.attrs.add("data"); el.xp.g.state = true; el.xp.fmt = "json";
  const json = JSON.parse(el.xpBuild().text);
  assert.equal(json[0].attributes.brightness, 200); assert.equal(json[0].state, "on"); assert.deepEqual(json[0].used_by, ["Evening"]);
  assert.ok(!JSON.stringify(json).includes("SECRET") && !JSON.stringify(json).includes("NESTED"));
  // Markdown: grouped by area, markdown characters in names escaped
  el.xp.fmt = "md";
  const md = el.xpBuild().text;
  assert.ok(md.includes("## Living") && md.includes("`light.a` =Lamp \\*A\\*") && md.includes("used by: Evening"));
  // placeholders replace names, IDs, areas, devices and users everywhere
  el.xp.ph = true;
  const hidden = el.xpBuild().text;
  assert.ok(!hidden.includes("light.a") && !hidden.includes("Living") && !hidden.includes("Hub") && !hidden.includes("Evening") && hidden.includes("entity_1") && hidden.includes("Automation 1"));
  // templates stay in this browser, and the wizard walks through its four steps
  el.xp.ph = false; el.xp.fmt = "csv";
  el.xpSaveTemplates([{ name: "Docs", g: { zuord: true, rel: false, state: false, attr: false }, attrs: [], fmt: "md", ph: true, sort: false }]);
  el.xpApplyTemplate(el.xpTemplates()[0]);
  assert.equal(el.xp.fmt, "md"); assert.equal(el.xp.ph, true); assert.equal(el.xp.g.rel, false);
  for (const step of [1, 2, 3]) { el.xp.step = step; el.render(); assert.ok(shadow.innerHTML.includes(`aria-current="true"`), `step ${step}`); }
  assert.ok(shadow.innerHTML.includes("data-xp-copy") && shadow.innerHTML.includes("data-xp-download"));
  el.xpDownload();
  assert.equal(downloads.length, 1);
});

test("tables and lists grow with their content: no height limit and no scrolling inside them", () => {
  const css = fs.readFileSync(SOURCE, "utf8");
  assert.ok(!/\.tablewrap[^{}]*\{[^{}]*max-height/.test(css), "no table has a height limit");
  assert.ok(!/\.tablewrap\{[^{}]*overflow:auto/.test(css), "a table scrolls sideways only");
});

test("table sorting uses column headers on desktop and the sort control on mobile", () => {
  const { el } = panel("en");
  el.lvState("unreferenced", "name", "asc");
  el.lvState("cleanup", "name", "asc");
  const sorts = [{ key: "name", label: "sortName", dir: "asc" }];
  assert.ok(el.listBar("unreferenced", { table: true, sorts }).includes('class="sortgroup table-sort"'));
  assert.ok(el.listBar("cleanup", { sorts }).includes('class="sortgroup"'), "row lists keep visible sorting");
  assert.ok(fs.readFileSync(SOURCE, "utf8").includes('@media(min-width:861px){.listbar .sortgroup.table-sort{display:none}}'));
});

test("the logbook has its own tab, entries use page editors, an action can suggest one and the object shows its latest", async () => {
  const { el, shadow } = panel("en");
  const sent = [];
  const entry = { id: "n1", title: "Zigbee stick replaced", at: "2026-10-08T18:05:00+00:00", target: "entity:light.a", note: "new <b>stick</b>", source: "me", ref: "" };
  el.data = { ...DATA, notes: [entry], objects: [...DATA.objects, { object_type: "entity", object_id: "light.a", name: "Lamp A", status: "active" }] };
  el._rev = (el._rev || 0) + 1;
  el._hass.callWS = async msg => { sent.push(msg); return { notes: msg.action === "delete" ? [] : [entry, { ...entry, id: "n2", title: msg.title, source: msg.source || "me", ref: msg.ref || "" }] }; };
  el.compare = { ...COMPARE, current: { objects: 10, findings: 2 }, retention_days: 30 };
  el.view = "changes"; el.render();
  assert.ok(!shadow.innerHTML.includes("Zigbee stick replaced"), "the scan comparison no longer mixes in the entries");
  el.pickViewTab("changes|logbook");
  let html = shadow.innerHTML;
  assert.ok(html.includes("Zigbee stick replaced") && html.includes('data-label="Concerns">Lamp A') && html.includes("new &lt;b&gt;stick&lt;/b&gt;") && !html.includes("<b>stick</b>"), "an entry shows, escaped");
  assert.ok(html.includes("data-note-add") && html.includes('data-note-edit="n1"'));
  assert.ok(/<tr[^>]*data-note-edit="n1"[^>]*role="button"/.test(html) && html.includes('data-lsort="logbook|at'), "the whole row opens the entry in a sortable table");
  el.lvState("logbook", "at", "desc").f.object = "entity:light.a"; el.lvState("logbook", "at", "desc").f.source = "housekeeper"; el.render();
  assert.ok(!shadow.innerHTML.includes('data-note-edit="n1"') && shadow.innerHTML.includes('data-lf-set="logbook||"'), "the source and the object filter the list and show the shared note");
  el.lvState("logbook", "at", "desc").f = { object: "entity:light.a" }; el.render();
  assert.ok(shadow.innerHTML.includes('data-note-edit="n1"') && el._exporters.logbook.rows().length === 1, "the object filter keeps its entry and the export follows");
  el.lvState("logbook", "at", "desc").f = {}; el.render();
  // The editor replaces the global logbook list; chips, validation and actions stay available.
  el.noteOpen(); el.render();
  assert.ok(shadow.innerHTML.includes("page-editor") && shadow.innerHTML.includes("data-note-form") && shadow.innerHTML.includes("data-note-chip") && !shadow.innerHTML.includes("data-note-modal"));
  assert.ok(shadow.innerHTML.indexOf("data-note-cancel") < shadow.innerHTML.indexOf('type="submit"'), "Cancel sits left of Save");
  await el.noteSave();
  assert.ok(el.noteDraft.error.includes("title") && sent.length === 0);
  el.noteDraft.title = "Router update"; el.noteDraft.at = "2026-10-10T20:15";
  await el.noteSave();
  assert.equal(sent[0].type, "ha_housekeeper/note_set"); assert.equal(sent[0].action, "save"); assert.equal(sent[0].title, "Router update"); assert.ok(sent[0].at.endsWith("Z"));
  assert.equal(el.noteDraft, null); assert.equal(el.data.notes.length, 2);
  // Deleting is offered in the editor and asks in the confirmation dialog first.
  el.noteOpen(entry); el.render();
  assert.ok(shadow.innerHTML.includes('data-note-del="n1"') && !shadow.innerHTML.includes("data-note-del-yes"));
  await el.noteDeleteConfirmed("n1");
  assert.equal(sent[1].action, "delete"); assert.equal(el.data.notes.length, 0); assert.equal(el.noteDraft, null);
  // in the tab "History" of the object: the hint while empty, the entries when there are some
  assert.ok(el.noteCard({ object_type: "entity", object_id: "light.a" }).includes("data-note-add-for") && !el.noteCard({ object_type: "entity", object_id: "light.a" }).includes("data-note-edit"));
  el.data = { ...el.data, notes: [entry] };
  const card = el.noteCard({ object_type: "entity", object_id: "light.a" });
  assert.ok(card.includes("Zigbee stick replaced") && card.includes("data-note-edit"));
  el.selected = el.findObject("entity:light.a");
  el.noteOpen(null, "entity:light.a");
  const editingCard = el.noteCard(el.selected);
  assert.ok(editingCard.startsWith('<section class="panel">') && editingCard.includes('class="note-editor inline"') && editingCard.includes("data-note-form") && !editingCard.includes("data-note-add-for") && !editingCard.includes("data-note-modal"), "the object editor stays inside its logbook card");
  assert.ok(!editingCard.includes('data-note-edit="n1"'), "the editor replaces the rows within the card");
  el.noteDraft = null;
  el.selected = null;
  assert.equal(el.noteCard({ object_type: "dashboard", object_id: "d" }), "");
  // a finished replace offers an entry; accepting saves it as suggested by Housekeeper with the plan as reference
  const plan = { plan_id: "p1", status: "verified", actions: [{ kind: "replace_references", object_id: "sensor.old", target: "sensor.new", result: { state: "done" } }] };
  el.plan = plan; el.data = { ...el.data, notes: [] };
  assert.ok(el.logSuggestCard(plan).includes("References replaced: sensor.old → sensor.new"));
  await el.noteSuggestAccept(plan);
  const accepted = sent.at(-1);
  assert.equal(accepted.source, "housekeeper"); assert.equal(accepted.ref, "p1"); assert.equal(accepted.target, "entity:sensor.new");
  assert.equal(el.logSuggestion({ ...plan, status: "dry_run" }), null);
  // the correlation words it as "at about the same time"
  assert.ok(el.corrText({ kind: "note", title: "Zigbee <i>" }).includes("Zigbee &lt;i&gt;"));
});

test("an own scan point is created inside the scan history, keeps its name on failure and is deleted after asking", async () => {
  const { el, shadow } = panel("en");
  const sent = [];
  el._hass.callWS = async msg => { sent.push(msg); return msg.type === "ha_housekeeper/scan" ? el.data : { baselines: [] }; };
  const pin = { id: "pin:2026-10-07T18:02:00+00:00", at: "2026-10-07T18:02:00+00:00", name: "Before the <rebuild>", pinned: true, objects: 5, findings: 3 };
  el.compare = { ...COMPARE, baselines: [{ id: "previous", at: "2026-10-09T23:20:00+00:00", objects: 6, findings: 2 }, pin], current: { objects: 6, findings: 1 }, retention_days: 30 };
  el.view = "changes"; el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("Before the &lt;rebuild&gt;") && html.includes("Own point") && html.includes(`data-baseline="${pin.id}"`) && !html.includes("<rebuild>"), "the point shows by its name, escaped");
  assert.ok(html.indexOf("Previous scan") < html.indexOf("Before the &lt;rebuild&gt;"), "newest first");
  el.pinOpen(); el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes("data-pin-form") && html.includes("data-pin-chip") && !html.includes("data-pin-modal"));
  assert.ok(html.indexOf("data-pin-form") < html.indexOf(`data-baseline="${pin.id}"`), "the editor stays inside the history card above its rows");
  assert.ok(!html.includes("data-pin-add"), "the add button is hidden while editing");
  el.pinDraft.name = "Before the update";
  el.load = async fresh => { sent.push({ type: fresh ? "ha_housekeeper/scan" : "ha_housekeeper/inventory" }); };
  await el.pinSave();
  assert.deepEqual(sent.map(m => m.type), ["ha_housekeeper/scan", "ha_housekeeper/scan_point", "ha_housekeeper/compare"]);
  assert.equal(sent[1].action, "save"); assert.equal(sent[1].name, "Before the update");
  el.compare = { ...COMPARE, baselines: [{ id: "previous", at: "2026-10-09T23:20:00+00:00", objects: 6, findings: 2 }, pin], current: { objects: 6, findings: 1 }, retention_days: 30 };
  el.render();
  assert.ok(shadow.innerHTML.includes(`data-pin-del="${pin.id}"`) && !shadow.innerHTML.includes("data-pin-del-yes"));
  el.compareBaseline = pin.id;
  await el.pinDelete(pin.id);
  assert.equal(sent.at(-2).action, "delete"); assert.equal(sent.at(-2).baseline, pin.id); assert.equal(el.compareBaseline, "previous");
  el.compare = { ...COMPARE, baselines: [pin], current: { objects: 6, findings: 1 }, retention_days: 30 };
  el.pinOpen(); el.pinDraft.name = "Keep this name";
  let finishScan;
  el.load = async () => { await new Promise(resolve => { finishScan = resolve; }); el.error = "Scan failed"; };
  const before = sent.length;
  const saving = el.pinSave();
  assert.equal(el.pinDraft.busy, true);
  assert.ok(shadow.innerHTML.includes('data-pin-form') && shadow.innerHTML.includes('value="Keep this name"') && shadow.innerHTML.includes('aria-busy="true"'), "the editor remains visible and cannot be submitted twice during the scan");
  finishScan();
  await saving;
  assert.equal(el.pinDraft.name, "Keep this name");
  assert.equal(el.pinDraft.busy, false);
  assert.ok(shadow.innerHTML.includes("Scan failed") && shadow.innerHTML.includes("Keep this name"));
  assert.equal(sent.length, before, "a failed scan creates no saved scan point");
});

test("a newer scan comparison wins when an older request finishes last", async () => {
  const { el } = panel("en");
  el.view = "changes"; el.compare = COMPARE;
  const pending = [];
  el._hass.callWS = () => new Promise(resolve => pending.push(resolve));
  const older = el.loadCompare();
  const newer = el.loadCompare();
  const fresh = { ...COMPARE, baseline: "fresh" };
  pending[1](fresh); await newer;
  pending[0]({ ...COMPARE, baseline: "old" }); await older;
  assert.equal(el.compare.baseline, "fresh");
  assert.equal(el.compareLoading, false);
});

test("the entity page sums up what is known in groups with the source of each line; recorder values come on request", () => {
  const { el } = panel("en");
  const light = { object_type: "entity", object_id: "sensor.power", name: "Power", status: "active", state: "412", unit: "W", device_class: "power", state_class: "measurement", has_statistics: true, last_changed: "2026-10-10T10:00:00+00:00", last_reported: "2026-10-10T10:01:00+00:00" };
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [...DATA.objects, light], edges: [{ source: "automation:a1", target: "entity:sensor.power", relation: "TRIGGERED_BY", confidence: "certain" }], notes: [{ id: "n1", title: "Stick replaced", at: "2026-10-08T18:05:00+00:00", target: "entity:sensor.power", note: "", source: "me", ref: "" }] };
  el._rev = (el._rev || 0) + 1;
  el.exposure = { exposed_entities: [{ entity_id: "sensor.power", assistants: ["cloud.alexa"] }], exposed_total: 1 };
  el.ensureExposure = () => {};
  let html = el.knownCard(light, "entity:sensor.power");
  for (const text of ["Known about this entity", "Times", "Last state change", "Used in", "Show history (1)"]) assert.ok(html.includes(text), text);
  for (const text of ["412 W", "Long-term statistics", "Unit: W", "Load recorder values", "Write rate"]) assert.ok(!html.includes(text), `${text} is in the diagnosis or in "In the recorder"`);
  assert.ok(html.includes('class="ksrc">Scan') && html.includes('class="ksrc">Logbook'), "each line names its source");
  const rows = { states: { rows: 10, first: 1760000000, last: 1760100000 }, short: { rows: 0 }, long: { rows: 5, first: 1750000000, last: 1760000000 } };
  assert.ok(!el.entityRecorderRows(rows, "sensor.power").includes("Write rate"), "no rate before the recorder load numbers are there");
  el.storms = { available: true, per_day: 1000, entities: [{ entity_id: "sensor.other", per_day: 500 }, { entity_id: "sensor.power", per_day: 120 }] };
  html = el.entityRecorderRows(rows, "sensor.power");
  assert.ok(html.includes("120 records a day") && html.includes("Rank 2 of the loudest") && html.includes("12 % of all records"));
  el.storms.entities[1].excluded = true;
  assert.ok(el.entityRecorderRows(rows, "sensor.power").includes("Not recorded (recorder filter)"));
});

test("an entity has an Actions tab that holds what changes something; the overview only shows the next step of an open finding", () => {
  const { el } = panel("en");
  const ghost = { object_type: "entity", object_id: "sensor.ghost", name: "Ghost", status: "unavailable", state: "unavailable", reason: "state_unavailable" };
  const finding = { key: "k1", rule_id: "entity.state_unavailable", object_id: "sensor.ghost", classification: "unavailable", confidence: 0.9 };
  el.data = { ...DATA, objects: [...DATA.objects, ghost], findings: [finding] };
  el._rev = (el._rev || 0) + 1;
  const key = "entity:sensor.ghost";
  assert.ok(el.detailTabs(ghost, key).some(([id, , n]) => id === "actions" && n >= 1), "the tab counts what is offered");
  const band = el.nextStepBand(ghost, key);
  // here the recommendation is the note, not replacing: the band says the same as the page "Fix"
  assert.ok(band.includes("Next step") && band.includes("Set an object note") && band.includes('data-fix-open="k1"') && band.includes('data-detail-tab="actions"'));
  const overview = el.detailPanel("overview", ghost, key);
  assert.ok(overview.includes("Next step") && !overview.includes("data-de-rename") && !overview.includes("data-stale-form"), "no forms on the overview");
  const folded = el.detailPanel("actions", ghost, key);
  assert.ok(folded.includes("On the finding") && folded.includes("Name and classify") && !folded.includes("data-de-rename"), "what always exists is folded while a finding has its answer");
  el.folds = { act_name: true };
  const actions = el.detailPanel("actions", ghost, key);
  assert.ok(actions.includes("On the finding") && actions.includes("Name and classify") && actions.includes("data-de-rename"));
  assert.ok(actions.includes('class="actrow"') && (actions.match(/<section class="panel/g) || []).length === 1, "the forms are rows of one card");
  assert.ok(/<div class="fbtns"><button class="btn primary" data-fix-open="k1"/.test(actions) && !actions.includes('data-act-replace="'), "the finding row leads to the page Fix; its steps are ways there");
  assert.ok(actions.includes("data-de-id") && !actions.includes('class="deform" data-de-rename><label'), "the controls sit on the right, the label is the row title");
  // a healthy entity has no next step
  assert.equal(el.nextStepBand({ ...ghost, status: "active" }, "entity:sensor.fine"), "");
});

test("devices, automations and integrations share the layout: the overview reads, the Actions tab changes things and appears only with content", () => {
  const { el } = panel("en");
  const device = { object_type: "device", object_id: "d1", name: "Hub", status: "active", area_id: "" };
  const auto = { object_type: "automation", object_id: "a1", name: "Evening", status: "active" };
  const entry = { object_type: "config_entry", object_id: "c1", name: "Hue", status: "active" };
  el.data = { ...DATA, objects: [...DATA.objects, device, auto, entry, { object_type: "area", object_id: "living", name: "Living", status: "active" }, { object_type: "label", object_id: "l1", name: "Keep", status: "active" }], findings: [] };
  el._rev = (el._rev || 0) + 1;
  const tabs = o => el.detailTabs(o, el.objectKey(o)).map(([id]) => id);
  assert.ok(tabs(device).includes("actions"), "a device offers the exchange and an area");
  assert.ok(tabs(auto).includes("actions"), "an automation can get a label");
  assert.ok(tabs(entry).includes("actions"), "a healthy integration can still get a mark (what to expect of it)");
  assert.ok(el.detailPanel("actions", entry, "config_entry:c1").includes("Note and logbook"));
  assert.ok(el.detailPanel("actions", entry, "config_entry:c1").includes("Here you say what is normal"), "a tab with only the mark says what it is for");
  assert.ok(!el.detailPanel("actions", device, "device:d1").includes("Here you say what is normal"), "not when there is more");
  const overview = el.detailPanel("overview", device, "device:d1");
  assert.ok(!overview.includes("data-de-area") && !overview.includes("data-act-exchange"), "no forms on the overview");
  el.folds = { act_tools: true, act_name: true };
  const actions = el.detailPanel("actions", device, "device:d1");
  assert.ok(actions.includes("data-act-exchange") && actions.includes("data-de-area") && actions.includes("Name and classify"));
  const at = text => actions.indexOf(`>${text}<`);
  assert.ok(!actions.includes(">Recommended<"), "the exchange is no answer to a finding, so nothing is recommended");
  assert.ok(at("Note and logbook") > 0 && at("Note and logbook") < at("More actions") && at("More actions") < at("Name and classify"), "fixed order: notes, more actions, name");
  assert.ok(el.detailPanel("actions", auto, "automation:a1").includes("data-act-label-plan"));
});

test("devices, integrations, automations and scripts sum up what is known in groups with the source of each line", () => {
  const { el } = panel("en");
  const device = { object_type: "device", object_id: "d1", name: "Plug", status: "active", manufacturer: "Shelly", model: "Plug S", sw_version: "1.14.0", area_id: "living", config_entry_ids: ["c1"], created_at: "2026-03-14T10:00:00+00:00" };
  const entry = { object_type: "config_entry", object_id: "c1", name: "Shelly", status: "active", state: "loaded", integration_version: "2026.10.1", device_count: 7, entity_count: 2 };
  const auto = { object_type: "automation", object_id: "automation.evening", name: "Evening", status: "active", state: "on", mode: "single", trigger_count: 2, condition_count: 1, action_count: 3, last_triggered: "2026-10-10T19:02:00+00:00" };
  const e1 = { object_type: "entity", object_id: "sensor.a", name: "A", status: "active", device_id: "d1", config_entry_id: "c1" };
  const e2 = { object_type: "entity", object_id: "sensor.b", name: "B", status: "unavailable", device_id: "d1", config_entry_id: "c1" };
  el.data = { ...DATA, findings: [...DATA.findings, { rule_id: "automation.missing_entity", object_id: "automation.evening", classification: "orphaned", confidence: 0.98, affected_object: "sensor.gone", evidence: [{ location: "triggers[0]" }] }], meta: { ...DATA.meta, recorder_available: true }, objects: [...DATA.objects, device, entry, auto, e1, e2, { object_type: "area", object_id: "living", name: "Living", status: "active" }],
    edges: [{ source: "automation:automation.evening", target: "entity:sensor.a", relation: "TRIGGERS_ON", confidence: "certain" }, { source: "automation:automation.evening", target: "entity:sensor.gone", relation: "TRIGGERS_ON", confidence: "certain" }, { source: "script:script.night", target: "automation:automation.evening", relation: "CALLS", confidence: "certain" }], notes: [] };
  el._rev = (el._rev || 0) + 1;
  const dev = el.knownCard(device, "device:d1");
  for (const text of ["Known about this device", "1 of 2 entities without a value", "Shelly Plug S", "Firmware 1.14.0", "Living", "1 automation"]) assert.ok(dev.includes(text), text);
  el.storms = { available: true, per_day: 1000, entities: [{ entity_id: "sensor.a", entry_id: "c1", per_day: 150 }] };
  el.reliability = { available: true, window_days: 7, entries: [{ entry_id: "c1", availability: 98.7, shared_outages: 3, longest_outage: 2460 }] };
  const ent = el.knownCard(entry, "config_entry:c1");
  for (const text of ["Known about this integration", "Loaded", "Availability (7 days)", "98.7 %", "Version 2026.10.1", "7 devices · 2 entities", "at least 150 records a day", "15 % of all records"]) assert.ok(ent.includes(text), text);
  el.runs = { items: [{ entity_id: "automation.evening", runs: 212, errors: 9, conditions: 61, mean_ms: 1200, max_ms: 8400, per_day: [1, 2], findings: [] }] };
  const aut = el.knownCard(auto, "automation:automation.evening");
  for (const text of ["Known about this automation", "212 runs, 9 with an error", "2 triggers, 1 conditions, 3 actions", "2 objects", "1 of them missing", "sensor.gone", "Called by", "Last triggered"]) assert.ok(aut.includes(text), text);
  assert.ok(aut.includes('class="ksrc">Runs'), "the runs are named as the source");
  // the facts card keeps scenes and other objects
  assert.ok(el.factsCard({ object_type: "scene", object_id: "scene.x", name: "S", status: "active" }, "scene:scene.x").includes(el.t("facts")));
  // an outage names its length and when it becomes more serious
  const down = { rule_id: "config_entry.not_loaded", object_id: "e1", classification: "problem", confidence: 1, first_detected_at: new Date(Date.now() - 6 * 3.6e6).toISOString(), ignored: false };
  el.data = { ...el.data, findings: [down], meta: { ...el.data.meta, min_unavailable_days: 7 } };
  const outage = el.factsCard({ object_type: "config_entry", object_id: "e1", name: "MQTT", status: "active" }, "config_entry:e1");
  assert.ok(outage.includes(el.t("chip_outage")) && outage.includes("6 "), "the length stands in the facts");
});

test("the export started from a detail page returns to that page", () => {
  const { el, shadow } = panel("en");
  const item = { object_type: "entity", object_id: "sensor.a", name: "Sensor A", status: "active" };
  el.data = { ...DATA, objects: [...DATA.objects.filter(o => o.object_id !== "sensor.a"), item] };
  el._rev = (el._rev || 0) + 1;
  el.selected = item; el.detailTab = "technical"; el.view = "overview"; el.render();
  el.xpOpen(["sensor.a"]);
  assert.equal(el.selected, null);
  assert.ok(shadow.innerHTML.includes("data-xp-return") && shadow.innerHTML.includes("Back to Sensor A"));
  el.xpClose();
  assert.equal(el.selected, item); assert.equal(el.detailTab, "technical"); assert.equal(el.xp, null);
  // started from a list, there is no way back to offer
  el.selected = null; el.xpOpen(); assert.ok(!shadow.innerHTML.includes("data-xp-return"));
});

test("a rule that does not report gets a review in 180 days, shows when it is due and asks for a reason on a whole domain", () => {
  const { el } = panel("en");
  const past = new Date(Date.now() - 86400000).toISOString(), soon = new Date(Date.now() + 5 * 86400000).toISOString();
  const rule = (over) => ({ id: "r1", kind: "domain", targets: ["media_player"], action: "hide", scope: "always", enabled: true, note: "", ...over });
  assert.ok(el.excRuleCells(rule({ review_at: past, review_days: 180 })).find(c => c.key === "acts").cell().includes("data-exc-renew"), "renewing sits in the row menu");
  assert.ok(el.excReviewLine(rule({ review_at: soon, review_days: 180 })).includes("remind on"));
  assert.ok(el.excReviewLine(rule({})).includes("no review date"));
  assert.equal(el.excReviewLine(rule({ scope: "vacation" })), "");
  el.exc = { rules: [], areas: [], labels: [], integrations: [], domains: [], devices: [], entities: [], days_max: 365 };
  el.openException("", "always");
  assert.equal(el.excForm.review, 180);
  Object.assign(el.excForm, { kind: "domain", targets: ["media_player"], note: "" });
  el.render = () => {};
  el.commitException();
  assert.ok(el.excForm.error.includes("needs a reason"));
  assert.equal(JSON.stringify(Object.keys(el.excDrafts({ ...el.excForm, note: "x" })[0]).includes("review_days")), "true");
});

test("the exceptions are a page of the group Monitoring and count what asks for a look", () => {
  const { el } = panel("en");
  const { NAV_GROUPS } = loadPanel();
  assert.ok(NAV_GROUPS.find(([name]) => name === "navGroupWatch")[1].includes("exceptions"));
  const past = new Date(Date.now() - 86400000).toISOString();
  el.exc = { rules: [{ id: "r1", kind: "domain", targets: ["light"], action: "hide", scope: "always", enabled: true, note: "x", review_at: past, review_days: 180 }], vacation: {} };
  el.data = { ...DATA, findings: [], objects: [{ object_type: "entity", object_id: "sensor.a", mark: { kind: "spare" }, mark_due: true }] };
  assert.equal(el.exceptionsDue(), 2);
  assert.equal(el.navCountHint("exceptions", 2), "2 to review");
  assert.equal(el.t("exceptions"), "Exception rules");
});

test("the reasons to pick from depend on the kind: intended and false alarm have them, later has none", () => {
  const { el } = panel("en");
  assert.ok(el.reasonChips("keep").includes("On purpose") && el.reasonChips("ignore").includes("Rule does not fit"));
  assert.equal(el.reasonChips("snooze"), "");
});

test("a new object note proposes a review in 365 days and says what its kind does", () => {
  const { el } = panel("en");
  el.openMark("entity:sensor.new");
  assert.equal(el.markForm.days, 365);
  const html = el.markFormHtml({ ...el.markForm, kind: "keep" }, "entity:sensor.new");
  assert.ok(html.includes("Do not delete") && html.includes("still reported") && !html.includes("single finding") && html.includes("protection ends after 365 days"), "the first question of the decision says what it applies to, not a sentence of the form");
  assert.ok(el.markFormHtml({ ...el.markForm, kind: "spare" }, "entity:sensor.new").includes(">blocked<"), "an object note says that cleanup stays away");
});

test("the mark is a row of the Actions tab and a line of what is known, no longer a card under the dependencies", () => {
  const { el } = panel("en");
  const item = { object_type: "entity", object_id: "sensor.m", name: "M", status: "unavailable", state: "unavailable", mark: { kind: "seasonal", reason: "winter", until: "2026-12-12T00:00:00+00:00" } };
  el.data = { ...DATA, objects: [...DATA.objects, item], findings: [] };
  el._rev = (el._rev || 0) + 1;
  const key = "entity:sensor.m";
  const actions = el.detailPanel("actions", item, key);
  assert.ok(actions.includes("Object note: Seasonal") && actions.includes('data-mark-open="entity:sensor.m"') && actions.includes('data-mark-clear="entity:sensor.m"'));
  assert.ok(el.knownCard(item, key).includes("Seasonal") && el.knownCard(item, key).includes("Object note"));
  assert.ok(!el.detailPanel("relations", item, key).includes("data-mark-open"), "the dependencies show only relations");
  el.markForm = { key, kind: "seasonal", reason: "", days: 0, target: "", error: "" };
  assert.ok(el.detailPanel("actions", item, key).includes("data-mark-form"), "the form opens below the row");
  assert.ok(el.markRows({ object_type: "automation", object_id: "automation.x" }).length === 0);
});

test("the status is a state in points: each object once by its worst level, weighed 5, 2, 1 and a half; the colour comes from what is open; the ring explains it", () => {
  const { el, shadow } = panel("en");
  const U = { high: "now", medium: "soon", low: "whenever", info: "whenever" };
  const f = (id, impact, extra = {}) => ({ rule_id: "entity.state_missing", object_id: id, classification: "orphaned", confidence: 0.9, evidence: [], impact, urgency: U[impact], watching: impact === "info", key: id, ...extra });
  const objects = Array.from({ length: 20 }, (_, i) => ({ object_type: "entity", object_id: `x.${i}`, name: `x.${i}`, status: "active" }));
  const cause = (id, parent, impact) => ({ id, parent_id: parent, impact, urgency: U[impact], object_type: "entity", object_id: "x.1" });
  el.data = { ...DATA, objects, causes: [cause("a", null, "high"), cause("b", "a", "high")], findings: [f("x.1", "high", { cause_id: "a" }), f("x.2", "medium"), f("x.2", "low", { rule_id: "entity.unused" }), f("x.3", "low"), f("x.4", "low", { ignored: true }), f("x.5", "info")] };
  const items = [{ tone: "warn", key: "quarantine", area: "care", count: 2 }];
  el.todoItems = () => items;
  let h = el.health();
  assert.equal(h.load, 8.5, "the chain counts once at its cause, an object with two findings once, the watched finding a half, the hidden one not at all");
  assert.equal(h.percent, 57.5);
  assert.equal(h.affected, 4, "the objects with a finding are the rows of the calculation, the watched one included");
  assert.equal(h.tone, "warn", "an object with high impact is yellow while no urgent topic is open");
  assert.equal(el.statusHeadline(), "All good", "maintenance alone is nothing to name in the headline");
  assert.ok(el.statusSubline(h).includes("1 in maintenance"));
  el.data = { ...el.data, causes: [], findings: Array.from({ length: 3 }, (_, i) => f(`x.${i}`, "high")) };
  items.push({ tone: "red", key: "disk", area: "state" }, { tone: "red", key: "backup", area: "state" });
  h = el.health();
  assert.equal([h.percent, h.tone, h.red].join(), "25,red,2");
  el.data = { ...el.data, findings: Array.from({ length: 15 }, (_, i) => f(`x.${i}`, "high")) };
  assert.equal(el.health().percent, 0, "the state never falls below 0");
  el.data = { ...el.data, findings: [f("x.1", "low")] };
  items.splice(1, 2);
  h = el.health();
  assert.equal([h.percent, h.tone].join(), "95,ok", "low findings and maintenance alone leave the ring green");
  el.data = { ...el.data, findings: [] };
  items.splice(0, items.length, { tone: "red", key: "disk", area: "state" });
  h = el.health();
  assert.equal([h.percent, h.tone].join(), "100,red", "an urgent state topic makes the ring red, and takes nothing off");
  // the calculation opens from the ring
  el.view = "overview"; el.render();
  assert.ok(shadow.innerHTML.includes("data-health-why") && !shadow.innerHTML.includes('class="healthwhy"'));
  assert.ok(shadow.innerHTML.includes(el.t("statusRingRed1")), "a full score in a red ring is explained");
  assert.equal(el.ringHint({ tone: "red", red: 2, percent: 60 }) + el.ringHint({ tone: "ok", red: 0, percent: 100 }), "");
  el.healthWhy = true; el.render();
  assert.ok(shadow.innerHTML.includes('class="healthwhy"') && shadow.innerHTML.includes("Total deduction") && shadow.innerHTML.includes("100 of 100") && shadow.innerHTML.includes("Urgent"));
  // the rows say what they count
  assert.equal(el.todoCount({ key: "outages", count: 8 }), "8 outages"); assert.equal(el.todoCount({ key: "quarantine", count: 1 }), "1 object");
});

test("batteries are named by their device: the tile, the rows and the search", () => {
  const { el } = panel("en");
  const device = { object_type: "device", object_id: "d1", name: "Kitchen window sensor", status: "active", area_id: "kitchen" };
  const battery = { object_type: "entity", object_id: "sensor.kitchen_window_battery", name: "Battery", status: "active", device_class: "battery", unit: "%", state: "0", device_id: "d1" };
  el.data = { ...DATA, objects: [...DATA.objects, device, battery, { object_type: "area", object_id: "kitchen", name: "Kitchen", status: "active" }] };
  el._rev = (el._rev || 0) + 1;
  el.batteryVoltRows = () => [];
  const html = el.batteriesView();
  assert.ok(html.includes("Lowest level") && html.includes("Kitchen window sensor · Kitchen") && html.includes('data-object="entity:sensor.kitchen_window_battery"'), "the tile names the device and opens the sensor");
  assert.ok(/<strong class="cut[^"]*"[^>]*>Kitchen window sensor<\/strong>(?:<span class="idline">)?<span class="id cut[^"]*"[^>]*>sensor\.kitchen_window_battery/.test(html), "the row titles the device and shows the entity id below");
  assert.equal(el.batteryName(battery).title, "Kitchen window sensor"); assert.equal(el.batteryName(battery).entity, "Battery");
  assert.equal(el.batteryName({ ...battery, device_id: "" }).title, "Battery");
});

test("a device with a flag, a level and a volt sensor is one row in the battery table", () => {
  const { el } = panel("en");
  const ent = (id, extra) => ({ object_type: "entity", object_id: id, name: id, status: "active", device_class: "battery", device_id: "d1", ...extra });
  const flag = ent("binary_sensor.b_low", { state: "off" }), pct = ent("sensor.b_battery", { unit: "%", state: "41" });
  const volt = ent("sensor.b_volt", { unit: "V", state: "2.56" });
  el.data = { ...DATA, objects: [...DATA.objects, flag, pct, volt] };
  el._rev = (el._rev || 0) + 1;
  el.batteryTrend = { types: { "sensor.b_volt": "CR2032" } };
  el.batteryVoltRows = () => [{ item: volt, level: 2.56, low: true, volt: { state: "low", percent: 5 } }];
  const rows = el.batteryTableRows().filter(r => r.item.device_id === "d1");
  assert.equal(rows.length, 1); assert.equal(rows[0].item.object_id, "sensor.b_battery");
  assert.ok(rows[0].low && rows[0].days === 0 && rows[0].type === "CR2032", "low and the type of the others count for the device");
});

test("the journal names the end of a follow-up and the safety line counts the watched plans", () => {
  const { el, shadow } = panel("en");
  const plan = (id, followup) => ({ plan_id: id, created_at: "2026-10-10T10:00:00+00:00", status: "verified", executed: true, summary: { total: 1, ok: 1, review: 0, blocked: 0 }, followup, followup_until: followup === "watching" ? "2026-10-11T10:00:00+00:00" : null });
  el.journal = [plan("a", "watching"), plan("b", "clean")];
  el.view = "journal"; el.render();
  const html = shadow.innerHTML;
  assert.equal((html.match(/Follow-up running until/g) || []).length, 1, "only the watched plan names its end");
  assert.ok(el.t("safeWatching", { n: 8 }).includes("8 plans are being watched") && el.t("safeWatching1").includes("1 plan is being watched"));
  assert.ok(el.safetyBar().includes("24 hours after the run"), "the safety line explains the watching in a tooltip");
});

test("the sparkline shows the change over the whole period, and a hint while there are too few points", () => {
  const { el } = panel("en");
  const day = n => new Date(Date.UTC(2026, 9, n)).toISOString();
  el.series = { points: [{ at: day(25), findings: 58, objects: 10 }, { at: day(28), findings: 50, objects: 10 }, { at: day(31), findings: 38, objects: 10 }] };
  const html = el.sparkline("findings", "bad");
  assert.ok(html.includes("<svg") && html.includes("−20 in 6 days") && html.includes('spark-end ok'), "fewer findings is good");
  assert.ok(el.sparkline("findings", "bad") !== el.sparkline("objects") && !el.sparkline("objects").includes("spark-end ok"), "without a direction the end point stays neutral");
  el.series = { points: [{ at: day(1), findings: 5 }, { at: day(2), findings: 6 }] };
  assert.ok(el.sparkline("findings", "bad").includes("appears after a few scans") && !el.sparkline("findings", "bad").includes("<svg"));
});

test("the selection can be trimmed: a plan with a day count for each entity, and the plan shows rows and cannot be undone", async () => {
  const { el } = panel("en");
  el.excludeSel.add("sensor.hue");
  el.excludeSel.add("sensor.hue2");
  el.trimDays = 30; el.trimOpen = true;
  const card = el.excludeCard([]);
  assert.ok(card.includes("Trim the old history") && card.includes("2 entities selected") && card.includes("Trim: preview (2)"));
  let sent;
  el._hass.callWS = async msg => {
    sent = msg;
    return { plan_id: "p1", status: "dry_run", actions: [], summary: {} };
  };
  el.render = () => {};
  await el.trimPlan();
  assert.equal(sent.type, "ha_housekeeper/plan_create");
  assert.equal(JSON.stringify(sent.actions.map(a => [a.kind, a.object_id, a.keep_days])), JSON.stringify([["trim_history", "sensor.hue", 30], ["trim_history", "sensor.hue2", 30]]));
  assert.equal(el.view, "plan");
  const action = { kind: "trim_history", object_id: "sensor.hue", name: "Hue", object_type: "entity", verdict: "review", executable: true, reasons: ["irreversible"], keep_days: 30, trim: { rows: 5000 } };
  const plan = { plan_id: "p2", status: "dry_run", actions: [action], summary: {} };
  assert.ok(el.planCard(plan).includes("older than 30 days: 5000 rows"));
  assert.equal(el.undoBadge(action).includes("mdi:backup-restore"), true);
});

test("batteries: the shopping list counts the types, a detected replacement is offered, the goal history and finding read well", () => {
  const { el } = panel("en");
  el.batteryTrend = {
    available: true, busy: false,
    types: { "sensor.a": "2× AAA", "sensor.b": "2× AAA", "sensor.c": "CR2032" },
    rows: [
      { entity_id: "sensor.a", state: "low", days_left: 0 },
      { entity_id: "sensor.b", state: "falling", days_left: 12 },
      { entity_id: "sensor.c", state: "falling", days_left: 29 },
      { entity_id: "sensor.d", state: "falling", days_left: 20 },
      { entity_id: "sensor.e", state: "falling", days_left: 200 },
    ],
    replaced: [{ entity_id: "sensor.a", day: "2026-10-09", from: 9, to: 100 }],
  };
  const cart = el.batteryNeed();
  assert.ok(cart.includes("4×") && cart.includes("AAA") && cart.includes("1×") && cart.includes("CR2032") && cart.includes("no type"));
  assert.ok(!cart.includes("sensor.e"));
  assert.equal((cart.match(/class="needtile/g) || []).length, 3, "one tile per type, all of one kind");
  const offer = el.batterySuggestions();
  assert.ok(offer.includes("probably a new battery") && offer.includes("Level 9 % → 100 %") && offer.includes("data-bt-enter"));
  assert.ok(el.batteryTypeControls("sensor.z").includes("Type missing"));
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const history = el.critHistory({ days: { [today]: [3, 0], [yesterday]: [1, 1] } });
  assert.ok(history.includes("80 %") && history.includes("missed in 30 days") && history.includes('class="m"'));
  assert.ok(el.critHistory({ days: {} }).includes("No runs with a criterion"));
  const line = el.goalLine({ evidence: [{ missed: 5, reached: 2, window_days: 7 }] });
  assert.equal(line, "Goal missed 5 of 7 times in the last 7 days · criterion set by you");
});

test("battery shopping list includes current low levels without a forecast and low voltage batteries", () => {
  const { el } = panel("en");
  const battery = (id, state, unit = "%") => ({ object_type: "entity", object_id: id, name: id, status: "active", device_class: "battery", unit, state });
  el.data = { ...DATA, objects: [battery("sensor.empty", "0"), battery("sensor.future", "40"), battery("sensor.volt", "2.37", "V")] };
  el.batteryTrend = {
    available: true, busy: false, types: { "sensor.empty": "2× AAA", "sensor.volt": "CR2450" },
    rows: [
      { entity_id: "sensor.empty", name: "Empty", state: "stable", days_left: null, level: 25 },
      { entity_id: "sensor.future", name: "Future", state: "falling", days_left: 10, level: 40 },
    ],
    voltage: { rows: [{ entity_id: "sensor.volt", name: "Volt", type: "coin3", limit: 2.75, level: 2.37, state: "low", days_left: 0 }] },
  };
  const rows = el.batteryNeedRows();
  assert.equal(rows.length, 3);
  assert.equal(rows.filter(r => r.state === "low").map(r => r.entity_id).join(), "sensor.empty,sensor.volt");
  const html = el.batteryNeed();
  assert.ok(html.includes("Low now") && html.includes("In 0 to 13 days") && html.includes('data-fold="bt_now"'), "the low ones are a fold of their own");
  assert.ok(html.includes("2×") && html.includes("AAA") && html.includes("CR2450"));
  assert.ok(html.includes("sensor.empty") && html.includes("sensor.volt") && !html.includes("sensor.future"), "the low fold is open first, the window after it closed");
  el.batteryTrend = { available: false, busy: false, rows: [], types: {} };
  assert.ok(el.batteryNeed().includes("Low now") && el.batteryNeed().includes("no forecast without a recorder"));
});

test("housekeeper backups: the list marks protected ones, the rule picks the rest, the plan has no undo; an automation finding offers deleting", async () => {
  const { el } = panel("en");
  el.render = () => {};
  el.bkc = {
    available: true,
    rows: [
      { backup_id: "b1", name: "Housekeeper aaaa1111", date: "2026-10-08T10:00:00+00:00", age_days: 2, size: 1000, with_database: true, plan_id: "p1", protected: "watching", only_return: false, suggested: false },
      { backup_id: "b2", name: "Housekeeper bbbb2222", date: "2026-08-30T10:00:00+00:00", age_days: 41, size: 900, with_database: true, plan_id: "p2", protected: null, only_return: true, suggested: true },
    ],
    total: { count: 2, bytes: 1900 },
    suggested: { count: 1, bytes: 900 },
  };
  el.bkcSel = new Set(["b2"]);
  const html = el.backupCleanupCard();
  assert.ok(html.includes("protected: being watched") && html.includes("41 days old") && html.includes("only way to get back"));
  assert.ok(html.includes('data-bkc-sel="b1"') && /data-bkc-sel="b1"[^>]*disabled/.test(html), "a protected backup cannot be ticked");
  assert.ok(html.includes("Delete backups: preview (1)"));
  assert.ok(html.includes("<table") && html.includes('data-bkc-page="b2"') && !html.includes('data-bkc-page="b1'), "the backups are a table whose head box covers the ones that can be ticked");
  let sent;
  el._hass.callWS = async msg => { sent = msg; return { plan_id: "p9", status: "dry_run", actions: [], summary: {} }; };
  await el.backupDeletePlan();
  assert.equal(JSON.stringify(sent.actions), JSON.stringify([{ kind: "delete_backup", object_id: "b2" }]));
  assert.equal(el.view, "plan");
  const action = { kind: "delete_backup", object_id: "b2", name: "Housekeeper bbbb2222", object_type: "backup", verdict: "review", executable: true, reasons: ["irreversible", "only_return"], backup: { date: "2026-08-30T10:00:00+00:00", size: 900 } };
  assert.ok(el.undoBadge(action).includes("final"));
  assert.equal(el.planWord({ actions: [action] }), el.t("purgeWord"));
  const auto = { kind: "delete_automation", object_id: "automation.old", name: "Old", object_type: "automation", verdict: "review", executable: true, reasons: ["deletes_config"], yaml: "alias: Old\ntrigger: []\n", used_by: [] };
  const card = el.planCard({ plan_id: "p8", status: "dry_run", actions: [auto], summary: {} });
  assert.ok(card.includes("- alias: Old") && card.includes("removed from the file"));
});

function policyPanel(calls) {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "area", object_id: "kitchen", name: "Kitchen" }] };
  el.policies = { rules: [
    { id: "entity_area", enabled: true, count: 1, items: [{ object_type: "entity", object_id: "sensor.a", name: "A", key: "ka", ignored: false }] },
    { id: "entity_id_suffix", enabled: true, count: 2, items: [
      { object_type: "entity", object_id: "light.hall_2", name: "Hall", key: "kb", ignored: false },
      { object_type: "entity", object_id: "light.room_3", name: "Room", key: "kc", ignored: false }] },
  ] };
  el._hass = { language: "en", callWS: async msg => { if (msg.type.endsWith("/plan_create")) calls.push(msg); return { plan_id: "p2", status: "dry_run", actions: [], summary: { total: 1, ok: 1, review: 0, blocked: 0 } }; } };
  return el;
}

test("ticked policy violations get an area through a plan, by suggestion or by choice", async () => {
  const calls = [];
  const el = policyPanel(calls);
  el.polSel = new Set(["ka"]);
  el.bulk = { kind: "area", area: "", error: "" };
  const bar = el.polSelBar();
  assert.ok(bar.includes("Per entry, as suggested") && bar.includes('value="kitchen"'));
  await el.commitBulk();
  assert.equal(JSON.stringify(calls[0].actions), JSON.stringify([{ kind: "set_area", object_id: "sensor.a" }]));
  el.polSel = new Set(["ka"]); el.bulk = { kind: "area", area: "kitchen", error: "" };
  await el.commitBulk();
  assert.equal(calls[1].actions[0].target, "kitchen");
  assert.equal(el.view, "plan");
});

test("a violation row folds open to a rename that checks the name and plans one rename", async () => {
  const calls = [];
  const el = policyPanel(calls);
  el.data = { ...el.data, objects: [...(el.data.objects || []), { object_type: "entity", object_id: "light.hall", name: "Hall light", status: "active" }, { object_type: "entity", object_id: "light.room", name: "Old", status: "unavailable" }] };
  const item = { object_type: "entity", object_id: "light.hall_2", name: "Hall", key: "kb", rule: "entity_id_suffix", ignored: false };
  assert.equal(el.polMainAction(item), "polActRename");
  assert.equal(el.polCheckText(item, "hall").tone, "bad");
  assert.ok(el.polCheckText(item, "hall").text.includes("Hall light") && !el.polCheckText(item, "hall").dead);
  assert.ok(el.polCheckText({ ...item, object_id: "light.room_2" }, "room").dead, "a name held by an unavailable entity points to the clean-up");
  assert.equal(el.polCheckText(item, "Bad Id").tone, "bad");
  assert.equal(el.polCheckText(item, "hall_wall").tone, "ok");
  el.polOpen = ["kb"];
  const html = el.polDetail(item);
  assert.ok(html.includes("data-pol-id") && html.includes("data-pol-rename-go") && html.includes("disabled"), "taken: the plan button stays off");
  const { act } = el.polItemParts(item);
  assert.ok(act.includes("data-object=") && act.includes("data-polex-open") && !act.includes("data-pol-open"), "open object and hide sit in the row menu, the fix is not offered twice");
  el.polDraft(item).value = "hall_wall";
  await el.makeDetailPlan({ kind: "rename_entity", object_id: item.object_id, target: `light.${el.polDraft(item).value}` });
  assert.equal(calls[0].actions[0].target, "light.hall_wall");
});

test("a rename starts empty, offers free names as picks, and an address in the id gets the name first", () => {
  const calls = [];
  const el = policyPanel(calls);
  el.data = { ...el.data, objects: [...(el.data.objects || []), { object_type: "entity", object_id: "device_tracker.pc_192_168_79_138", name: "3D Printer", status: "active" }, { object_type: "entity", object_id: "light.hall", name: "Hall light", status: "active" }] };
  const ip = { object_type: "entity", object_id: "device_tracker.pc_192_168_79_138", name: "3D Printer", key: "entity_id_address|device_tracker.pc_192_168_79_138|", rule: "entity_id_address", ignored: false };
  assert.equal(el.polDraft(ip).value, "");
  assert.equal(JSON.stringify(el.polSuggestions(ip).list), '["3d_printer"]');
  assert.ok(el.polCheckText(ip, "").text.includes("Pick a suggestion"));
  assert.equal(JSON.stringify(el.polSuggSplit("entity_id_address|device_tracker.x_1||3d_printer")), JSON.stringify({ key: "entity_id_address|device_tracker.x_1|", value: "3d_printer" }));
  const dup = { object_type: "entity", object_id: "light.hall_2", name: "Hall", key: "kc", rule: "entity_id_suffix", ignored: false };
  assert.equal(el.polSuggestions(dup).taken, "hall");
  assert.equal(JSON.stringify(el.polSuggestions({ ...dup, name: "Garden" }).list), '["garden"]');
});

test("the overview counts batteries that report volts as low too", () => {
  const { el } = panel("en");
  el.data = { ...DATA };
  const entity = DATA.objects.find(o => o.object_type === "entity");
  el.batteryTrend = { voltage: { rows: [{ entity_id: entity.object_id, level: 2.1, state: "low" }] } };
  assert.ok(el.lowBatteries().some(r => r.volt));
});

test("the Fix page names the ways, keeps the exits, collects what hangs on a cause and says whether it is fixed after a scan", async () => {
  const calls = [];
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { ways: [{ way: "wait", kind: "info", recommended: false }, { way: "open_integration", kind: "link", recommended: true, path: "/config/integrations/integration/hue" }, { way: "mark", kind: "panel", recommended: false }] }; } };
  const f = (key, rule, extra = {}) => ({ key, rule_id: rule, object_id: key.split("|")[1], classification: "problem", topic: "down", confidence: 0.9, confidence_level: "reported", confidence_base: 0.9, confidence_notes: [], ignored: false, impact: "high", first_detected_at: "2026-10-20T00:00:00+00:00", ...extra });
  const own = f("config_entry.not_loaded|e1|", "config_entry.not_loaded", { cause_id: "integration_down:e1" });
  const a = f("entity.state_unavailable|s1|", "entity.state_unavailable", { cause_id: "integration_down:e1" }), b = f("entity.state_unavailable|s2|", "entity.state_unavailable", { cause_id: "integration_down:e1" });
  const cause = { id: "integration_down:e1", kind: "integration_down", object_type: "config_entry", object_id: "e1", name: "Hue", finding_key: own.key, follower_count: 2, total_followers: 2, child_ids: [], consumers: {}, impact: "high", parent_id: null };
  el.data = { ...DATA, objects: [{ object_type: "config_entry", object_id: "e1", name: "Hue" }, { object_type: "entity", object_id: "s1", name: "S1" }], edges: [], causes: [cause], findings: [own, a, b] };
  el.view = "findingsNav"; el.openFix(own.key);
  assert.equal(el.view, "fix"); assert.equal(calls[0].type, "ha_housekeeper/fix_ways");
  await new Promise(resolve => setTimeout(resolve, 0));
  let html = el.fixView();
  assert.ok(["Understand and decide", "Carry out", "Check"].every(x => el.heading().includes(x)) && el.heading().includes('class="fixsteps"'), "three steps, in the head of the page");
  html = el.fixView();
  assert.ok(html.includes('data-ha-path="/config/integrations/integration/hue"') && html.indexOf("Look at the integration") < html.indexOf("Wait"), "the recommended way comes first");
  assert.ok(html.includes('data-fix-sort="keep"') && html.includes('data-fix-sort="snooze"') && html.includes('data-fix-sort="ignore"') && html.includes("Sort it out"), "the three decisions are entries of \"Sort it out\"");
  assert.ok(html.includes('data-fix-pick="entity.state_unavailable|s1|"') && html.includes("Fix together"), "what hangs on the cause can be picked");
  el.findSel.add(a.key);
  assert.ok(el.fixView().includes('data-fix-collect-sort="snooze"'), "the picks are sorted out with the same entries");
  el.findSel.delete(a.key);
  assert.ok(/<strong class="objlink" data-obj-link="entity:[^"]+"[^>]*>[^<]*<\/strong><small>/.test(html), "the name of a pickable finding opens its object");
  assert.ok(!html.includes("Fixed:") && !html.includes("Still open"), "no verdict before a check");
  el.fixGo(3);
  el.fixCheckedFrom = "old"; el.data.meta = { ...el.data.meta, scanned_at: "new" };
  assert.ok(el.fixView().includes("Still open"));
  el.data.findings = [a, b];
  assert.ok(el.fixView().includes("Fixed:"));
  assert.ok(el.rowMenu(own).includes(`data-fix-open="${own.key}"`), "the row menu starts it");
});

test("the certainty tooltip names the level, the adjustments and that it is an estimate", () => {
  const { el } = panel("en");
  assert.equal(el.certaintyText({ confidence_level: "derived", confidence_base: 0.75, confidence: 0.85, confidence_notes: [{ code: "duration", delta: 0.1, days: 12 }] }),
    "Derived, 75 %. Has lasted 12 days +10 % = 85 %. An estimate, not a measurement.");
  assert.equal(el.certaintyText({ confidence_level: "proven", confidence_base: 0.98, confidence: 0.98, confidence_notes: [] }), "Proven, 98 %. An estimate, not a measurement.");
  assert.equal(el.certaintyText({}), "", "a finding from before the levels says nothing");
});

test("the topic tiles carry a sparkline for the total and each topic, the status line of the overview the one for the score", () => {
  const { el } = panel("en");
  const day = (n, share, open, unused) => ({ at: `2026-10-0${n}T08:00:00+00:00`, objects: 10, findings: open, open, share, classes: { unused }, lead: open, lead_classes: { unused }, reasons: { unused }, topics: { unneeded: unused }, lead_topics: { unneeded: unused }, affected: open, lead_object_topics: { unneeded: unused } });
  el.series = { points: [day(1, 90, 4, 2), day(2, 80, 6, 3), day(3, 70, 8, 5)] };
  const html = el.findingsView();
  assert.ok((html.match(/class="spark"/g) || []).length >= 2);
  assert.ok(el.sparkline("class:unused", "bad").includes("+3"));
  assert.ok(el.sparkline("lead:unused", "bad").includes("+3"));
  assert.ok(el.sparkline("reason:unused", "bad").includes("+3"));
  assert.ok(el.sparkline("topic:unneeded", "bad").includes("+3"), "the tiles read the open findings by topic");
  assert.ok(el.sparkline("leadtopic:unneeded", "bad").includes("+3"));
  assert.ok(el.sparkline("objtopic:unneeded", "bad").includes("+3"), "the tiles read the objects with a finding of their own");
  assert.ok(el.sparkline("affected", "bad").includes("+4"));
  assert.ok(el.sparkline("topic:down", "bad").includes("±0"));
  assert.ok(!html.includes(`${el.health().percent} %`), "the score is not a tile of this page any more");
  el.view = "overview"; el.render();
  assert.ok(el.shadowRoot.innerHTML.includes("statustext") && /statustext[\s\S]*?class="spark"/.test(el.shadowRoot.innerHTML), "the score history sits under the headline");
});

test("an entity row shows the id in mono under the name and the extra facts in a line of their own", () => {
  const { el } = panel("en");
  assert.equal(el.rowId("sensor.a<b", "3 · x"), '<span class="id">sensor.a&lt;b</span><small>3 · x</small>');
  assert.ok(el.rowId("sensor.zzz").startsWith('<span class="idline"><span class="id">sensor.zzz</span><button type="button" class="idcp" data-copy-id="sensor.zzz"'), "an object id comes with its copy button, in a line that keeps the button out of the cut part");
  // an id the inventory knows opens the detail page of its object, in names and in id lines alike
  assert.equal(el.idLink("sensor.zzz<"), "sensor.zzz&lt;");
  assert.ok(el.nameCell("A", "sensor.a").includes('data-copy-id="sensor.a"') && !el.nameCell("Hue", "hue · 3 entities").includes("data-copy-id") && el.nameCell("N", "x · y", "div", null, "entity:sensor.a").includes('data-copy-id="sensor.a"'), "ids of objects can be copied, other lines of text cannot");
  assert.ok(el.textWithIdLink("Refers to sensor.a (gone)", "sensor.a").includes('>sensor.a</span> (gone)') && el.textWithIdLink("Refers to x<", "").includes("x&lt;"), "an id inside a sentence is a link, the rest stays text");
  el._hass = { ...el._hass, states: { "sensor.only_state": { state: "1" } } };
  assert.ok(el.rowId("sensor.only_state").includes('data-obj-link="info:sensor.only_state"'), "an entity without a page opens HA's dialog");
  assert.ok(el.rowId("sensor.a").includes('data-obj-link="entity:sensor.a"') && el.nameCell("A", "sensor.a").includes('<strong class="cut objlink" data-obj-link="entity:sensor.a"'));
});

test("the detail page offers a rename and an area for one entity and sends one action each", async () => {
  const calls = [];
  const el = policyPanel(calls);
  const item = { object_type: "entity", object_id: "light.hall_2", name: "Hall", area_id: "", device_id: null };
  el.folds = { detail_edit: true };
  const html = el.detailEditCard(item);
  assert.ok(html.includes('value="hall_2"') && html.includes("Per entry, as suggested") && html.includes('value="kitchen"') && html.includes("data-de-rename-btn disabled"));
  assert.ok(!el.detailIdOk(item, "hall_2") && !el.detailIdOk(item, "Hall") && !el.detailIdOk(item, "") && el.detailIdOk(item, "hall"));
  assert.equal(el.detailEditCard({ object_type: "automation", object_id: "automation.a" }), "");
  await el.makeDetailPlan({ kind: "rename_entity", object_id: item.object_id, target: "light.hall" });
  await el.makeDetailPlan({ kind: "set_area", object_id: item.object_id, target: "kitchen" });
  assert.equal(JSON.stringify(calls.map(c => c.actions[0].kind)), JSON.stringify(["rename_entity", "set_area"]));
});

test("the card recommends the object note for a quiet outage, as the page Fix does", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "device.down", object_id: "d1", classification: "unavailable", first_detected_at: new Date(Date.now() - 10 * 86400000).toISOString(), quiet_outage: true };
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "device", object_id: "d1", name: "Plug" }], findings: [f], causes: [] };
  assert.equal(el.fcRecCard(f, "device:d1").act, "mark");
});

test("the short way counts steps up to its buttons, and an outage nobody waits for says no wait", () => {
  const { el } = panel("en");
  const f = { key: "a", rule_id: "config_entry.not_loaded", object_id: "e1", classification: "problem", urgency: "soon", reach: "none", watching: false, first_detected_at: new Date(Date.now() - 60000).toISOString() };
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "config_entry", object_id: "e1", name: "Hub" }], findings: [f], causes: [] };
  el.fcFixable = () => true;
  assert.match(el.fcRecByFacts(f, "config_entry:e1").body, /does not wait in this case/);
  el.fc = { state: { started_at: "x", short: true, stage: 1, done: [] }, open: 1, stages: { 1: [], 3: [] } };
  el.fcWiz = { step: 1, look: false, on: true };
  const html = el.wizardView();
  assert.ok(html.includes("On to step 2") && !html.includes("stage 3"), "the short way never names a stage it does not count");
});

test("on the cards the tour keeps title, pause and menu, and a finished stage says it once", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [], causes: [] };
  el.fc = { state: { started_at: "x", stage: 1, done: [] }, open: 0, stages: { 1: [], 2: [], 3: [], 4: [], 5: [] } };
  el.view = "firstcleanup"; el.fcWiz = { step: 1, look: false, on: true };
  assert.ok(!el.heading().includes('data-action="scan"') && !el.heading().includes('class="sub"'));
  const html = el.wizardView();
  assert.ok(html.includes("data-fc-exit") && html.includes("has been gone through") && !html.includes("fchead") && !html.includes("Stage done</span><"));
});

test("trimming the old history waits behind a quiet button while entities are only picked to be excluded", () => {
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true } };
  el.excludedIds = () => new Set(["sensor.done"]);
  el.excludeSel = new Set(["sensor.new"]);
  let html = el.excludeCard([]);
  assert.ok(html.includes("data-trim-open") && !html.includes("data-trim-plan"), "picked for exclusion: only the quiet button");
  el.trimOpen = true;
  assert.ok(el.excludeCard([]).includes("data-trim-plan") && !el.excludeCard([]).includes("data-trim-open"));
  el.trimOpen = false; el.excludeSel = new Set(["sensor.done"]);
  assert.ok(el.excludeCard([]).includes("data-trim-plan"), "already excluded: the block stands open");
});

test("what the recorder already excludes stays pickable for trimming but never reaches the block", () => {
  const { el } = panel("en");
  el.costs = { entities: [{ entity_id: "sensor.done", excluded: true, states: 1200 }, { entity_id: "sensor.open", excluded: false, states: 50 }] };
  el.excludeSel.add("sensor.done"); el.excludeSel.add("sensor.open");
  assert.equal(el.excludeSnippet(), "recorder:\n  exclude:\n    entities:\n      - sensor.open\n");
  assert.ok(el.excludeBox("sensor.done").includes("checked") && !el.excludeBox("sensor.done").includes("disabled"));
  assert.equal(el.t("exTitle"), "Exchange device", "the exchange card keeps its own title");
  assert.ok(el.excludeInfo({ entity_id: "sensor.done", excluded: true }).tags.includes("already excluded") && !el.excludeInfo({ entity_id: "sensor.done", excluded: true }).suggest);
  let html = el.excludeCard([]);
  assert.ok(html.includes("1 selected · 1 to trim") && html.includes("Trim the old history"), "one for the block, one to trim");
  el.excludeSel.clear();
  html = el.excludeCard([]);
  assert.ok(html.includes("Excluded but still stored: 1 entities, at least 1,200 rows") && html.includes("data-ex-left"));
  el.excludeSel.add("sensor.done");
  assert.ok(!el.excludeCard([]).includes("data-ex-left") && el.excludeCard([]).includes("1 to trim") && !el.excludeCard([]).includes("Copy YAML"), "only trimming: no block");
});

test("battery sensors that are no replaceable battery leave the list, wait in a proposal group and are saved through the server", async () => {
  const calls = [];
  const { el } = panel("en");
  const bat = (id, extra = {}) => ({ object_type: "entity", object_id: id, name: id, status: "active", device_class: "battery", unit: "%", state: "50", ...extra });
  el.data = { ...DATA, objects: [...DATA.objects, bat("sensor.door_battery"), bat("sensor.bank_battery", { battery_suggest: { kind: "storage", signals: ["power", "energy_storage"] } }), bat("sensor.car_battery", { battery_kind: "vehicle" }), bat("sensor.back_battery", { battery_kind: "keep" })] };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return {}; } };
  el.refreshData = async () => {};
  const ids = el.batteryRows().map(r => r.item.object_id);
  assert.ok(ids.includes("sensor.door_battery") && ids.includes("sensor.back_battery") && !ids.includes("sensor.bank_battery") && !ids.includes("sensor.car_battery"));
  const card = el.batteryKindCard();
  assert.ok(card.includes("Probably a pack or storage") && card.includes("Device also reports power, storage") && card.includes('data-bk-accept="sensor.bank_battery"'));
  assert.ok(card.includes('data-bk-sel="sensor.bank_battery"') && !card.includes("data-bk-take") && card.includes('class="menuitem" data-bk-back="sensor.bank_battery"'), "boxes, no action before a pick; It is a battery sits in the menu");
  el.bkSel = new Set(["sensor.bank_battery"]);
  assert.ok(el.batteryKindCard().includes("data-bk-take"), "the action comes with the first pick");
  await el.batterySetKinds([{ entity_id: "sensor.bank_battery", kind: "storage" }, { entity_id: "sensor.door_battery", kind: "" }]);
  assert.equal(JSON.stringify(calls[0]), JSON.stringify({ type: "ha_housekeeper/battery_kind_set", items: [{ entity_id: "sensor.bank_battery", kind: "storage" }, { entity_id: "sensor.door_battery", kind: "" }] }));
});

test("broken references of one dashboard card form one row with a readable place and the suggestions", () => {
  const { el } = panel("en");
  const place = { view: "Archiv", view_index: 12, section: 2, card: "custom:charger-card", card_path: "views/12/sections/1/cards/0", card_refs: 4, card_missing: 3 };
  const broken = (id, rest, extra = {}) => ({
    rule_id: "dashboard.missing_entity", object_id: "technik", classification: "broken_reference", confidence: 0.98, impact: "none",
    affected_object: id, key: `dashboard.missing_entity|technik|${id}`,
    evidence: [{ location: `views/12/sections/1/cards/0/${rest}`, place }], ...extra,
  });
  const list = [broken("sensor.a", "details/a"), broken("sensor.b", "details/b", { suggestions: ["sensor.b_new"] }), broken("sensor.c", "details/c")];
  el.data = { ...DATA, objects: [{ object_type: "dashboard", object_id: "technik", name: "Technik", status: "active" }], findings: list };
  const rows = el.groupBroken(list);
  assert.equal(rows.length, 1);
  assert.equal(el.groupBroken([list[0]])[0], list[0], "a card with one broken reference stays a plain row");
  // The grouped findings list: the dashboard is the head, the card a head below it, its references the rows.
  el.view = "findingsNav";
  el.folds = { "og:dashboard:technik": true, [`bg:technik|${place.card_path}`]: true };
  const html = el.findingsView();
  assert.ok(html.includes(`data-fold="bg:technik|${place.card_path}"`) && html.includes("Card custom:charger-card (Section 2)") && html.includes("3 broken references"));
  assert.ok(html.includes("looks abandoned: 3 of 4") && html.includes("Maybe: sensor.b_new") && html.includes("details/b"));
  assert.ok(html.includes("Entity sensor.a does not exist") && html.includes("<small>details/a<"), "inside the card a row names what is missing and only the part below the card");
  assert.equal(el.placeText(list[0]), 'Tab “Archiv” · Card custom:charger-card (Section 2)');
  const diag = el.diagnose(el.data.objects[0]);
  assert.equal(diag.rows.filter(r => r.tone === "red").length, 1, "one diagnosis row per card");
  assert.ok(diag.hint.includes("custom:charger-card") && diag.hint.includes("3 of 4"), "the diagnosis names the abandoned card");
  assert.ok(el.suggestHtml(list[1]).includes('data-act-replace="sensor.b" data-repl-new="sensor.b_new"'), "a suggestion opens the replacement filled in");
});

test("origin filter keeps only core or custom config entries", () => {
  const { el } = panel();
  el.data = { ...DATA, objects: [
    ...DATA.objects,
    { object_type: "config_entry", object_id: "E1", name: "Core", domain: "hue", custom: false, status: "active", entity_count: 2 },
    { object_type: "config_entry", object_id: "E2", name: "Cust", domain: "hacs", custom: true, integration_version: "2.0", status: "active", entity_count: 5 },
  ] };
  el.typeFilter = "config_entry";
  el.originFilter = "custom";
  assert.deepEqual(el.filtered().map(o => o.object_id), ["E2"]);
  el.originFilter = "core";
  assert.deepEqual(el.filtered().map(o => o.object_id), ["E1"]);
  el.typeFilter = "entity";
  assert.equal(el.originFilter, "", "the origin goes with any other type than integration");
});

test("helper filter keeps helper entries and entities and counts what uses them", () => {
  const { el } = panel();
  el.data = { ...DATA, edges: [{ source: "automation:a1", target: "entity:input_boolean.guest", relation: "TRIGGERS_ON" }], objects: [
    { object_type: "entity", object_id: "input_boolean.guest", name: "Guest", platform: "input_boolean", config_entry_id: null, status: "active" },
    { object_type: "entity", object_id: "light.kitchen", name: "Kitchen", platform: "hue", config_entry_id: "E1", status: "active" },
    { object_type: "config_entry", object_id: "E3", name: "Sum", domain: "min_max", status: "active", entity_count: 1 },
    { object_type: "config_entry", object_id: "E1", name: "Hue", domain: "hue", status: "active", entity_count: 1 },
  ] };
  el.typeFilter = "helper";
  assert.deepEqual(el.filtered().map(o => o.object_id).sort(), ["E3", "input_boolean.guest"]);
  assert.equal(el.usedByCount(el.data.objects[0]), 1);
  assert.equal(el.usedByCount(el.data.objects[3]), 0);
});

test("the idle helper hint needs no use and a change older than the chosen days", () => {
  const { el } = panel();
  const old = new Date(Date.now() - 200 * 86400000).toISOString(), fresh = new Date(Date.now() - 5 * 86400000).toISOString();
  el.data = { ...DATA, edges: [{ source: "automation:a1", target: "entity:input_boolean.used", relation: "TRIGGERS_ON" }], objects: [
    { object_type: "entity", object_id: "input_boolean.used", name: "Used", platform: "input_boolean", status: "active", last_changed: old },
    { object_type: "entity", object_id: "input_boolean.idle", name: "Idle", platform: "input_boolean", status: "active", last_changed: old },
    { object_type: "entity", object_id: "input_boolean.recent", name: "Recent", platform: "input_boolean", status: "active", last_changed: fresh },
    { object_type: "entity", object_id: "input_boolean.nodate", name: "No date", platform: "input_boolean", status: "active" },
  ] };
  el.typeFilter = "helper";
  el.helperIdle = "180"; el._colOpen = "inventory:filter";
  assert.deepEqual(el.filtered().map(o => o.object_id), ["input_boolean.idle"]);
  assert.ok(el.inventory().includes('data-lf-chip="inventory|idle"') && el.inventory().includes("Housekeeper"), "the chips and the hint show in helper mode");
  el.helperIdle = "";
  assert.equal(el.filtered().length, 4);
});

// ---------------------------------------------------------------- Storage & system, access & data flow

const SYSTEM = {
  supervisor: true,
  cpu: { percent: 9.8, count: 4 }, load: { "1m": 0.16, "5m": 0.26, "15m": 0.3 },
  ram: { total: 8e9, used: 2.5e9, percent: 31.4 }, swap: { total: 2.5e9, used: 3.7e8, percent: 14.6 },
  disk: { total: 47.5e9, used: 36.8e9, free: 8.8e9, percent: 96, source: "supervisor" },
  categories: { children: [{ id: "system", label: "System", bytes: 24.8e9 }, { id: "addons_data", label: "<b>apps</b>", bytes: 8e9 }] },
  breakdown: [{ id: "recorder_db", path: "home-assistant_v2.db", bytes: 5.1e9 }, { id: "custom_cards", path: "www", bytes: 1e8 }],
  custom_integrations: [{ domain: "hacs", bytes: 1e7 }],
  apps: [{ slug: "core_ssh", name: "SSH", state: "started", cpu_percent: 0.4, memory_usage: 3e7, memory_limit: 8e9, size_bytes: 1e6 }],
  apps_memory: 3e7,
  cards: [{ id: "1", type: "module", url: "/hacsfiles/card/card.js?hacstag=1", bytes: 4e5, scope: "folder" }],
  cards_total: 4e5,
  blueprints: [{ domain: "automation", path: "me/a.yaml", name: "Motion light", author: "me", bytes: 2048 }],
  other: [{ name: ".storage", dir: true, bytes: 3e6 }], other_rest: { count: 2, bytes: 100 },
};
const ACCESS = {
  with_access: 1, external: 1, high: 1,
  entries: [
    { entry_id: "E2", domain: "zha", title: "Zigbee", iot_class: "local_polling", disabled: false, access: [{ kind: "radio", detail: "Zigbee" }], flows: [], gps: false, camera: false, external: false, risk: "high", risk_reasons: ["radio"] },
    { entry_id: "E3", domain: "dwd_weather", title: "Weather", iot_class: "cloud_polling", disabled: false, access: [], flows: [], gps: false, camera: false, external: true, risk: "medium" },
    { entry_id: "E4", domain: "hue", title: "Hue", iot_class: "local_push", disabled: false, access: [], flows: [], gps: false, camera: false, external: false, risk: "low" },
  ],
};

const SECRETS = { entries: [
  { entry_id: "c1", domain: "demo_cloud", title: "<i>Demo</i>", disabled: false, fields: [{ source: "data", key: "password", kind: "password", set: true }, { source: "data", key: "token.access_token", kind: "token", set: false }] },
  { entry_id: "c2", domain: "netatmo", title: "Netatmo", disabled: false, reauth: true, fields: [] },
  { entry_id: "c3", domain: "onvif", title: "Alte Kamera", disabled: true, fields: [{ source: "data", key: "password", kind: "password", set: true }] },
] };

const PERSONS = { quiet_days: 30, hidden_views: [], persons: [
  { entity_id: "person.ben", name: "<i>Ben</i>", yaml: false, account_id: "u2", trackers: [{ entity_id: "device_tracker.s21", present: true, phone: "p1", finding: null }], phones: ["p1", "p2"], used: { automation: 2 }, flags: ["old_phone"] },
], phones: [
  { entry_id: "p1", device_id: null, name: "Galaxy S21", account_id: "u2", state: "quiet", days: 48, notify: "notify.mobile_app_s21", notify_used: 3 },
  { entry_id: "p2", device_id: null, name: "Galaxy S26", account_id: "u2", state: "ok", days: null, notify: null, notify_used: 0 },
], accounts: [
  { id: "u1", name: "Roberto", active: true, owner: true, admin: true, local_only: false, mfa: true, logins: true, last_login: "2026-10-16T08:00:00+00:00", inactive: false, token_count: 2 },
  { id: "u2", name: "<b>Partner</b>", active: true, owner: false, admin: true, local_only: false, mfa: false, logins: true, last_login: "2026-10-13T08:00:00+00:00", inactive: false, token_count: 0 },
  { id: "u3", name: "Gast", active: true, owner: false, admin: false, local_only: false, mfa: false, logins: true, last_login: "2026-03-01T08:00:00+00:00", inactive: true, token_count: 0 },
], tokens: [
  { name: "Node-RED", account: "Roberto", account_id: "u1", account_active: true, created: "2025-09-01T00:00:00+00:00", days: 410, old: true },
  { name: "MCP", account: "Roberto", account_id: "u1", account_active: true, created: "2026-10-04T00:00:00+00:00", days: 12, old: false },
] };

function systemPanel(lang = "en") {
  const env = panel(lang);
  const calls = [];
  env.el._hass = { language: lang, callWS: async msg => { calls.push(msg); throw new Error("unexpected"); } };
  env.el._sys = {
    storage: { data: SYSTEM, requested: true, loading: false, error: "", at: null },
    dataflow: { data: ACCESS, requested: true, loading: false, error: "", at: null },
    secrets: { data: SECRETS, requested: true, loading: false, error: "", at: null },
    persons: { data: PERSONS, requested: true, loading: false, error: "", at: null },
  };
  return { ...env, calls };
}

test("the assistant New phone moves notification, entities and tracker in one plan and lists what is left by hand", async () => {
  const { el, shadow } = systemPanel("en"), calls = [];
  const [s21, s26] = PERSONS.phones, data = { ...PERSONS, phones: [{ ...s21, device_id: "d1", device_users: ["automation:automation.x"] }, { ...s26, device_id: "d2", notify: "notify.mobile_app_s26", device_users: [] }] };
  el._sys.persons.data = data;
  const pair = (id, used, to, match) => ({ object_id: id, name: id, status: "active", used, meter: false, match, candidates: [{ object_id: to, name: to, status: "active", score: 5, reasons: [] }] });
  const pairs = { pairs: [pair("device_tracker.s21", 1, "device_tracker.s26", "device_tracker.s26"), pair("sensor.s21_steps", 2, "sensor.s26_steps", null), pair("sensor.s21_wifi", 0, "sensor.s26_wifi", "sensor.s26_wifi")], unmatched_new: [] };
  el._hass.callWS = async msg => { calls.push(JSON.parse(JSON.stringify(msg))); return msg.type.endsWith("/device_pairs") ? pairs : { plan_id: "p1", actions: [], status: "dry_run", summary: {} }; };
  el.data = DATA; el.view = "persons"; el.viewTab = { persons: "people" };
  el.render();
  assert.ok(shadow.innerHTML.includes('data-phone-swap="person.ben"'));
  el.phoneSwapStart("person.ben");
  await new Promise(r => setImmediate(r));
  assert.deepEqual([calls[0].old_device_id, calls[0].new_device_id], ["d1", "d2"], "the silent phone is the old one");
  assert.ok(!shadow.innerHTML.includes(el.t("renderError")) && shadow.innerHTML.includes(el.t("nphDeviceSub")) && shadow.innerHTML.includes("1 of 2 used entities"));
  assert.ok(shadow.innerHTML.includes(el.t("nphStay")), "while something uses it, no way to remove the old phone");
  await el.phoneSwapCreate();
  assert.deepEqual(calls.at(-1).actions, [
    { kind: "replace_references", object_id: "notify.mobile_app_s21", target: "notify.mobile_app_s26", target_kind: "action" },
    { kind: "replace_references", object_id: "device_tracker.s21", target: "device_tracker.s26" },
  ], "a mere likeness is not chosen");
  data.phones[0] = { ...data.phones[0], notify_used: 0, device_users: [] }; pairs.pairs.forEach(x => { x.used = 0; });
  el.view = "persons"; await el.phoneSwapLoad();
  assert.ok(shadow.innerHTML.includes('data-ha-path="/config/integrations/integration/mobile_app"'));
});

test("the checklist Person leaves ticks each step off the scan and offers deleting only when nothing is left", () => {
  const { el, shadow } = systemPanel("en"), phone = { ...PERSONS.phones[0], device_id: "d1", account_id: "u2" };
  const user = { ...PERSONS.accounts[1] };
  el._sys.persons.data = { ...PERSONS, phones: [phone, PERSONS.phones[1]], accounts: [PERSONS.accounts[0], user] };
  const edge = (source, target, relation = "REFERENCES", confidence = "certain") => ({ source, target, relation, confidence });
  const scan = (edges, calls) => { el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.s21_battery", device_id: "d1", name: "Battery", status: "active" }, { object_type: "automation", object_id: "automation.x", name: "Laundry", status: "active" }], edges, action_calls: calls }; };
  scan([edge("automation:automation.x", "entity:person.ben"), edge("automation:automation.x", "device:d1"), edge("entity:person.ben", "entity:sensor.s21_battery"), edge("dashboard:home", "entity:sensor.s21_battery", "SHOWS")], { "notify.mobile_app_s21": ["automation:automation.x"] });
  el.view = "persons"; el.viewTab = { persons: "people" };
  el.render();
  assert.ok(shadow.innerHTML.includes('data-person-leaves="person.ben"'));
  el.personLeavesStart("person.ben");
  assert.deepEqual(JSON.parse(JSON.stringify(el.personLeavesUses().map(u => u.kind).sort())), ["device", "entity", "notify", "person"], "what the person itself uses does not count");
  assert.ok(shadow.innerHTML.includes(el.t("plvOffTodo")) && shadow.innerHTML.includes(el.t("plvDeleteWait")) && shadow.innerHTML.includes("Galaxy S21"));
  assert.ok(!shadow.innerHTML.includes('data-ha-path="/config/person"') && shadow.innerHTML.includes('data-leaves-call="notify.mobile_app_s21"'));
  user.active = false; scan([], {}); el.render();
  assert.ok(shadow.innerHTML.includes(el.t("plvUsesDone")) && shadow.innerHTML.includes(el.t("plvDeleteTodo")) && shadow.innerHTML.includes('data-ha-path="/config/person"'));
  el._sys.persons.data = { ...PERSONS, persons: [], accounts: [PERSONS.accounts[0]], phones: [] };
  el.render();
  assert.ok(shadow.innerHTML.includes(el.t("plvDeleteDone")) && !shadow.innerHTML.includes(el.t("renderError")));
});

test("apps and integrations groups config entries by domain and opens the page of the domain", () => {
  const { el, shadow } = systemPanel("en");
  const entry = (id, domain, extra = {}) => ({ object_type: "config_entry", object_id: id, name: `Hub ${id}`, domain, integration_name: "Demo", status: "active", entity_count: 2, device_count: 1, ...extra });
  el.data = { ...DATA, objects: [entry("A1", "demo", { custom: true, integration_version: "1.0" }), entry("A2", "demo", { status: "problem" }), entry("B1", "solo")] };
  const [demo] = el.compIntegrations().filter(g => g.domain === "demo");
  assert.equal(demo.entries.length, 2);
  assert.equal(demo.entities, 4);
  assert.equal(demo.status, "problem");
  assert.match(el.compRowAttrs(demo), /data-object="integration:demo"/);
  el.view = "components";
  el.render();
  assert.ok(shadow.innerHTML.includes(el.t("components")));
  assert.ok(!shadow.innerHTML.includes(el.t("renderError")));
  assert.ok(shadow.innerHTML.includes('data-sys-refresh="storage"'), "the page has the refresh bar");
  el.viewTab = { components: "custom" };
  el.render();
  assert.ok(shadow.innerHTML.includes('data-comp-open="demo"') && !shadow.innerHTML.includes('class="compentry"'), "an integration with two entries folds out; closed it shows none");
  assert.ok(/<div class="compname"><span class="tile mute"><button[^>]*data-comp-open="demo"[\s\S]*?<\/span><div class="namecell"/.test(shadow.innerHTML), "arrow and name share one row");
  el.compOpen = ["demo"];
  el.render();
  assert.equal((shadow.innerHTML.match(/class="compentry"/g) || []).length, 2, "opened, one row per entry");
  el.compOpen = [];
  el.data = { ...el.data, objects: [...el.data.objects, { object_type: "app", object_id: "core_ssh", name: "SSH", slug: "core_ssh", state: "started", status: "active", version: "1.0", version_latest: "1.7", update_available: true }] };
  el.viewTab = { components: "apps" };
  el.render();
  assert.ok(shadow.innerHTML.includes("0.4 %") && shadow.innerHTML.includes("<th") && shadow.innerHTML.includes(el.t("sysColRam")), "the apps list shows CPU and RAM from the system report");
  assert.ok(shadow.innerHTML.includes("1.7") && shadow.innerHTML.includes(el.t("compSumAppUpdates")), "the newest version and the number of app updates show");
});

test("the HACS tab lists every repository, puts what HACS removed first and opens the repository in HACS", () => {
  const { el, shadow } = systemPanel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, hacs_available: true } };
  el.view = "components"; el.viewTab = { components: "hacs" };
  el.sysState("hacs").data = { available: true, repositories: [
    { id: "1", name: "Mushroom", full_name: "piitaya/lovelace-mushroom", category: "plugin", installed_version: "v5", available_version: "v5", pending_update: false, archived: false, removed: null },
    { id: "2", name: "Old icons", full_name: "me/old-icons", category: "plugin", installed_version: "v1", available_version: "v1", pending_update: false, archived: true, removed: { name: "me/old-icons", reason: "Repository is archived", ignored: false } },
    { id: "3", name: "Demo", full_name: "me/demo", category: "integration", installed_version: "1.0", available_version: "1.1", pending_update: true, archived: false, removed: null },
    { id: "4", name: "Seen", full_name: "me/seen", category: "theme", installed_version: "2", available_version: "2", pending_update: false, archived: false, removed: { name: "me/seen", reason: "x", ignored: true } },
  ] };
  el.sysState("hacs").requested = true;
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Removed from HACS") && html.includes("Repository is archived") && html.includes("(ignored)"), "removed repositories show with the reason");
  assert.ok(html.indexOf("Old icons") < html.indexOf("Demo") && html.indexOf("Demo") < html.indexOf("Mushroom"), "removed first, then updates, then the rest");
  assert.ok(html.includes('data-ha-path="/hacs/repository/2"') && html.includes("Card") && html.includes("Theme"), "a row opens HACS; cards and themes are listed");
  assert.ok(html.includes('data-sys-refresh="hacs"'), "the refresh bar reloads the list");
  const rowOf = name => shadow.innerHTML.split("<tr").find(r => r.includes(name));
  assert.ok(/^[^>]*data-object="repository:3"/.test(rowOf("me/demo")) && /^[^>]*data-object="repository:4"/.test(rowOf("me/seen")), "a row without a page of its integration opens a small page of the repository");
  const before = el.data, st = el.sysState("hacs").data;
  st.repositories[2].domain = "demo";
  el.data = { ...before, objects: [...before.objects, { object_type: "config_entry", object_id: "D1", name: "Demo", domain: "demo", custom: true, status: "active" }] };
  el.render();
  const demo = rowOf("me/demo");
  assert.ok(/^[^>]*data-object="integration:demo"/.test(demo) && !/^[^>]*data-ha-path/.test(demo), "an integration that is set up opens its page");
  assert.ok(demo.includes('data-ha-path="/hacs/repository/3"') && demo.includes("https://github.com/me/demo"), "its menu still leads to HACS and GitHub");
  assert.ok(el.integrationRowAttrs("demo", "Demo").includes('data-object="integration:demo"') && el.integrationRowAttrs("gone", "Gone").includes("data-ha-path="), "other lists open the page too, or Home Assistant when there is none");
  el.data = before; el.render();
  assert.ok(html.includes("Removed from HACS: what to do?") && html.includes('data-ha-path="/config/repairs"'), "the advice and the link to the repairs show above the list");
  el.data = { ...el.data, meta: { ...el.data.meta, hacs_removed: [{ id: "2", name: "me/old-icons", reason: "Repository is archived", ignored: false }] } };
  const row = el.todoItems().find(i => i.key === "hacs_removed");
  assert.ok(row && row.text.includes("me/old-icons") && row.jump.includes('data-jump-tab="hacs"') && row.jump.includes("hacsrepos|state|removed"), "the to-do card has a row that opens the filtered list");
  assert.ok(el.intHacsCard({ id: "2", full_name: "me/old-icons", installed_version: "1", removed: { reason: "Repository is archived", ignored: false } }).includes("took this repository out of its list: Repository is archived"), "the page of the integration says why");
  el.data = { ...DATA, meta: { ...DATA.meta, hacs_available: false } };
  el.render();
  assert.ok(!shadow.innerHTML.includes("every installed repository"), "without HACS there is no tab");
});

test("an archived repository something uses is named above the list, on its page and in the rule, until it is known", async () => {
  const { el, shadow } = systemPanel("en");
  const repo = (id, category, extra) => ({ id, name: id, full_name: `me/${id}`, category, domain: category === "integration" ? id : null, installed_version: "1", available_version: "1", archived: true, known: null, known_key: `policy.hacs_archived|${id}|`, ...extra });
  const repos = [repo("heat", "integration", { used_by: ["automation:automation.a"] }), repo("chart", "plugin", { used_by: ["dashboard:d"] }), repo("clock", "plugin", { used_by: [] }), repo("look", "theme", { used_by: null })];
  el.data = { ...DATA, meta: { ...DATA.meta, hacs_available: true, custom_installed: [{ domain: "heat", name: "Heat", loaded: true, hacs: { id: "heat", archived: true } }] }, edges: [], action_calls: { "heat.boost": ["automation:automation.a"] },
    objects: [{ object_type: "automation", object_id: "automation.a", name: "Night", status: "active" }, { object_type: "dashboard", object_id: "d", name: "Energy", status: "active" }] };
  Object.assign(el.sysState("hacs"), { requested: true, data: { available: true, repositories: repos } });
  el.view = "components"; el.viewTab = { components: "hacs" }; el.render();
  assert.ok(shadow.innerHTML.includes("2 archived repositories are still in use"));
  repos[0].known = { kind: "ignore" }; el.render();
  assert.ok(shadow.innerHTML.includes("1 archived repository is still in use") && shadow.innerHTML.includes('data-arch-value="0"'), "what is known no longer counts and can be taken back");
  for (const [key, text] of [["integration:heat", "the integration can fail"], ["repository:chart", "Automations are not affected"], ["repository:clock", "finds no place"], ["repository:look", "cannot tell"]]) {
    await el.openObject(el.findObject(key)); el.render();
    assert.ok(shadow.innerHTML.includes(text) && !shadow.innerHTML.includes(el.t("renderError")), key);
  }
  const item = { object_type: "repository", object_id: "chart", name: "chart", key: "k", rule: "hacs_archived", category: "plugin", repository: "me/chart", used_by: ["dashboard:d"] };
  assert.ok(el.polItemNote(item).includes("Card · used on 1 dashboard"));
  assert.ok(el.polDetail(item).includes("Energy") && el.polDetail(item).includes('data-arch-know="k" data-arch-value="1"'));
});

test("a card resource without use says why and leads to the list where a plan removes it", () => {
  const { el } = systemPanel("en");
  const item = { object_type: "resource", object_id: "r1", name: "old.js", key: "policy.resource_dead|r1|", rule: "resource_dead", url: "/local/old.js?v=1", dead: "double", stays: "/local/old.js?v=2" };
  assert.ok(el.polItemNote(item).includes("listed twice"));
  assert.ok(el.polDetail(item).includes("/local/old.js?v=2 stays"));
  for (const html of [el.polDetail(item), el.polItemParts(item).act]) assert.ok(html.includes('data-jump="storage" data-jump-tab="misc"') && html.includes('data-jump-lf="syscards|status|double"'));
  assert.ok(!el.polItemParts(item).act.includes("data-object="), "a resource has no page of its own");
});

test("the usage of integrations, repositories and apps says what is known and never more", async () => {
  const { el, shadow } = systemPanel("en");
  const entry = (id, domain) => ({ object_type: "config_entry", object_id: id, name: id, domain, custom: true, status: "active" });
  const entity = (object_id, config_entry_id, platform) => ({ object_type: "entity", object_id, name: object_id, status: "active", config_entry_id, platform });
  const app = id => ({ object_type: "app", object_id: id, slug: id, name: id, status: "active", state: "started" });
  el.data = { ...DATA,
    meta: { ...DATA.meta, hacs_available: true, custom_installed: ["used", "calm", "caller", "idle"].map(domain => ({ domain, name: domain, loaded: domain !== "idle" })) },
    objects: [entry("U", "used"), entry("C", "calm"), entry("S", "caller"), entity("sensor.u", "U", "used"), entity("sensor.c", "C", "calm"), entity("sensor.group", "C", "calm"), app("broker"), app("files"),
      { object_type: "automation", object_id: "automation.a", name: "A", status: "active" }, { object_type: "dashboard", object_id: "d", name: "Dash", status: "active", health: { custom_types: ["clock-card"] } }],
    edges: [["automation:automation.a", "entity:sensor.u", "TARGETS"], ["dashboard:d", "entity:sensor.u", "SHOWS"], ["entity:sensor.group", "entity:sensor.c", "INCLUDES"], ["config_entry:U", "app:broker", "CONNECTED"]].map(([source, target, relation]) => ({ source, target, relation })),
    action_calls: { "caller.send": ["automation:automation.a"] } };
  const of = domain => el.usageOfDomain(domain, el.findObject(`integration:${domain}`)?.entries || []);
  assert.deepEqual(["used", "calm", "caller", "idle"].map(d => `${of(d).key} ${of(d).sources.length}`), ["used 2", "none 0", "used 1", "idle 0"], "a group of the integration itself is no use, a called action is");
  const repo = (id, category, full_name, domain = null) => ({ id, name: id, full_name, category, domain, installed_version: "1", available_version: "1" });
  const repos = [repo("clock", "plugin", "me/Clock-Card"), repo("old", "plugin", "me/old-card"), repo("mod", "plugin", "me/mod"), repo("look", "theme", "me/look"), repo("idle", "integration", "me/idle", "idle")];
  Object.assign(el.sysState("hacs"), { requested: true, data: { available: true, repositories: repos } });
  const storage = el.sysState("storage"), report = storage.data;
  storage.data = null;
  assert.equal(el.usageOfRepo(repos[0]), null, "unknown until the files of the cards are read");
  storage.data = { ...report, cards: [["/local/community/Clock-Card/clock.js?v=1", ["clock-card"]], ["/hacsfiles/old-card/old.js", ["old-card"]], ["/hacsfiles/mod/mod.js", []]].map(([url, elements]) => ({ url, elements })) };
  assert.deepEqual(repos.map(r => el.usageOfRepo(r).key), ["used", "none", "na", "na", "idle"]);
  storage.data.cards[1] = { ...storage.data.cards[1], used_by: ["dashboard:d"] };
  assert.equal(el.usageOfRepo(repos[1]).key, "used", "what the scan found in the script counts, not only its plain elements");
  storage.data.cards[1] = { ...storage.data.cards[1], used_by: [], status: "unknown" };
  assert.equal(el.usageOfRepo(repos[1]).key, "na", "an extension or an open card is no proof of no usage");
  delete storage.data.cards[1].status;
  assert.deepEqual(repos.map(r => el.removalOfCard(r)?.tone), ["red", "mute", undefined, undefined, undefined], "no page about the removal where the usage is not known");
  assert.deepEqual(["broker", "files"].map(id => el.usageOfApp(el.findObject(`app:${id}`)).key), ["link", "nolink"]);
  el.view = "components";
  for (const tab of ["apps", "custom", "hacs"]) { el.viewTab = { components: tab }; el.render(); assert.ok(shadow.innerHTML.includes("Usage") && !shadow.innerHTML.includes(el.t("renderError")), tab); }
  for (const [key, text] of [["integration:idle", "never set up"], ["integration:used", "in 2 places"], ["repository:look", "per device in the browser"], ["app:files", "used directly"], ["repository:clock", "An error message will appear"]]) {
    await el.openObject(el.findObject(key)); if (key === "repository:clock") el.detailTab = "removal"; el.render();
    assert.ok(shadow.innerHTML.includes(text) && !shadow.innerHTML.includes(el.t("renderError")), key);
  }
});

test("the removal page names the places with their reason, what goes and what stays, and promises nothing", async () => {
  const { el, shadow } = systemPanel("en");
  const entry = (id, domain) => ({ object_type: "config_entry", object_id: id, name: id, domain, custom: true, status: "active" });
  const entity = (object_id, extra = {}) => ({ object_type: "entity", object_id, name: object_id, status: "active", config_entry_id: "U", platform: "used", ...extra });
  const device = (object_id, config_entry_ids) => ({ object_type: "device", object_id, name: object_id, status: "active", config_entry_ids });
  el.data = { ...DATA,
    meta: { ...DATA.meta, custom_installed: ["used", "calm", "idle"].map(domain => ({ domain, name: domain, loaded: domain !== "idle" })) },
    objects: [entry("U", "used"), entry("C", "calm"), entity("sensor.a", { has_statistics: true }), entity("sensor.b"), device("own", ["U"]), device("both", ["U", "C"]), { object_type: "app", object_id: "broker", slug: "broker", name: "broker", status: "active" },
      { object_type: "automation", object_id: "automation.a", name: "Night", status: "active" }],
    edges: [["automation:automation.a", "entity:sensor.a", "TRIGGERS_ON"], ["automation:automation.a", "entity:sensor.a", "REFERENCES"], ["automation:automation.a", "entity:sensor.b", "TARGETS"], ["config_entry:U", "app:broker", "CONNECTED"]].map(([source, target, relation]) => ({ source, target, relation })),
    action_calls: { "used.boost": ["automation:automation.a"] } };
  const of = key => el.removalOf(el.findObject(key)), used = of("integration:used");
  assert.deepEqual([...used.hits].map(h => h[1]), ["1 entity as trigger, controls 1 entity, calls an action of the integration"], "a target counts once");
  assert.deepEqual([[...used.gone].map(g => g[0]), [...used.stay].map(g => g[0])], [["2 entities", "1 device", "1 entry", "Folder custom_components/used"], ["1 device", "Long-term statistics of 1 entity"]], "a shared device stays");
  assert.deepEqual(["used", "calm", "idle"].map(d => of(`integration:${d}`).tone), ["red", "mute", "ok"]);
  assert.equal(of("app:broker").hits.length, 1);
  for (const key of ["integration:used", "integration:calm", "integration:idle", "app:broker"]) {
    el.selected = null; await el.openObject(el.findObject(key)); el.render();
    assert.ok(shadow.innerHTML.includes("data-removal"), key);
    el.detailTab = "removal"; el.render();
    assert.ok(shadow.innerHTML.includes(el.t("rmSteps")) && !shadow.innerHTML.includes(el.t("renderError")), key);
  }
  el.goBack();
  assert.deepEqual([el.selected?.object_id, el.detailTab], ["broker", "overview"], "back leads to the page of the object first");
});

test("the page of an integration covers all its entries for core and custom and every tab renders", async () => {
  for (const custom of [true, false]) {
    const { el, shadow } = systemPanel("en");
    const entry = (id, extra = {}) => ({ object_type: "config_entry", object_id: id, name: `Hub ${id}`, domain: "demo", integration_name: "Demo", custom, integration_version: custom ? "1.0" : null, status: "active", entity_count: 1, device_count: 1, ...(custom ? { hacs: { id: "42", full_name: "me/demo", installed_version: "1.0", available_version: "1.1", pending_update: true } } : {}), ...extra });
    el.data = { ...DATA, objects: [entry("A1"), entry("A2"), { object_type: "entity", object_id: "sensor.x", name: "X", status: "active", config_entry_id: "A2" }], edges: [{ source: "automation:a", target: "entity:sensor.x", relation: "uses" }] };
    const page = el.findObject("integration:demo");
    assert.equal(page.entries.length, 2);
    assert.equal(page.custom, custom);
    await el.openObject(page);
    assert.equal(el.details.has("integration:demo"), true);
    for (const tab of el.detailTabs(page, "integration:demo").map(([id]) => id)) {
      el.detailTab = tab;
      el.render();
      assert.ok(!shadow.innerHTML.includes(el.t("renderError")), `${custom} ${tab}`);
    }
    assert.ok(el.detailTabs(page, "integration:demo").some(([id]) => id === "members"));
    el.detailTab = "overview";
    el.render();
    assert.equal(shadow.innerHTML.includes("/hacs/repository/42") && shadow.innerHTML.includes(el.t("intHacsUpdate")), custom, "HACS card only for a custom integration that HACS knows");
  }
});

test("the three new pages sit under Operation and Security and render in both languages", () => {
  const { NAV_GROUPS, TEXT } = loadPanel();
  const group = label => NAV_GROUPS.find(([name]) => name === label)[1];
  for (const [view, label] of [["storage", "navGroupOperation"], ["dataflow", "navGroupSecurity"], ["secrets", "navGroupSecurity"], ["persons", "navGroupSecurity"]]) {
    assert.ok(group(label).includes(view), view);
    for (const lang of ["de", "en"]) assert.ok(TEXT[lang][view] && TEXT[lang][`${view}Subtitle`], `${lang} ${view}`);
  }
  for (const lang of ["de", "en"]) {
    const { el, shadow } = systemPanel(lang);
    for (const view of ["storage", "dataflow"]) {
      el.view = view;
      el.render();
      assert.ok(shadow.innerHTML.includes(el.t(`${view}Subtitle`)), `${lang} ${view} heading`);
      assert.ok(!shadow.innerHTML.includes(el.t("renderError")), `${lang} ${view} renders`);
    }
  }
});

test("storage shows the key figures, a red disk at 96 % and the Supervisor categories escaped", () => {
  const { el, shadow } = systemPanel("de");
  el.view = "storage";
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes('class="sumtile red"'), "a disk this full is red");
  assert.ok(html.includes("Speicher belegt") && html.includes("4 Kerne") && html.includes("frei"));
  assert.ok(html.includes('<span class="sumlabel">Swap</span>') && !html.includes('sumlabel">Speicher frei'), "swap is a tile, free space sits in the disk tile");
  assert.ok(html.includes("&lt;b&gt;apps&lt;/b&gt;") && !html.includes("<b>apps</b>"), "Supervisor labels are escaped");
  el.viewTab = { storage: "misc" };
  el.render();
  assert.ok(shadow.innerHTML.includes('data-fold="sysmisc_0"') && shadow.innerHTML.includes('data-fold="sysmisc_2"') && !shadow.innerHTML.includes("Motion light"), "the three lists are folds, all folded");
  el.folds = { sysmisc_0: true, sysmisc_1: true, sysmisc_2: true }; el.render();
  assert.ok(shadow.innerHTML.includes("card.js") && shadow.innerHTML.includes("Ordner") && shadow.innerHTML.includes("Motion light") && shadow.innerHTML.includes(".storage"), "cards, blueprints and the other entries share one tab");
});

test("the storage tiles draw a line from an hour of samples on, and say it is building before", () => {
  const { el } = panel("en");
  assert.ok(el.sysLine({ points: [], span: 0 }, 2).includes("within the first hour"));
  const points = [0, 1, 2, 3, 4].map(i => [i * 3600, 40, 50 + i, 10, 1, 30]);
  const html = el.sysLine({ points, span: 4 * 3600 }, 3);
  assert.ok(html.includes("<polyline") && html.includes("last 4 h") && html.includes("peak 30"));
  assert.ok(!el.sysLine({ points, span: 4 * 3600 }, 2).includes("peak"), "only the CPU shows a peak");
});

test("without a Supervisor only the folders show and there is nothing to switch", () => {
  const { el, shadow } = systemPanel();
  el._sys.storage.data = { ...SYSTEM, supervisor: false, categories: {}, apps: [] };
  el.view = "storage";
  el.render();
  const html = shadow.innerHTML;
  assert.ok(!html.includes('data-view-tab="storage|category"'), "no category chip without categories");
  assert.ok(html.includes("Recorder database"), "the folders under /config are shown");
  assert.ok(html.includes('data-view="components"'), "a note points to Apps & integrations");
});


test("access and data flow show one list at a time, chosen by the tiles, and the high-risk filter can be removed", () => {
  const { el, shadow } = systemPanel();
  el.view = "dataflow";
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("System access") && html.includes("Cloud data flow"));
  assert.ok(!html.includes('class="sumtiles"'), "the tabs carry the numbers, there is no second row of key figures");
  assert.ok(html.includes("Radio/device (Zigbee)") && html.includes('class="pill red" title="High because: Radio/device (Zigbee)">High'));
  assert.ok(html.includes("Risk: High = access to the system"), "the legend says what the levels mean");
  assert.ok(html.includes('<small class="u-dim u-block">High because: Radio/device (Zigbee)</small>'), "the reason is written under the level");
  assert.ok(!html.includes("cloud, polls"), "the cloud list is not open by default");
  el.pickViewTab("dataflow|cloud");
  html = shadow.innerHTML;
  assert.ok(html.includes("cloud, polls"), "the IoT class is translated");
  el.lvState("accsys", "risk", "asc").f.risk = "high"; el.pickViewTab("dataflow|sys");
  html = shadow.innerHTML;
  assert.ok(html.includes('data-lf-set="accsys||"') && !html.includes("data-acc-clear"), "the filter shows once, as the shared note of the list");
  el.lvState("accsys", "risk", "asc").f.risk = ""; el.render();
  assert.ok(!shadow.innerHTML.includes('data-lf-set="accsys||"'));
  html = shadow.innerHTML;
  assert.ok(!html.includes("Hue</strong>"), "an integration without access or cloud is not listed");
});

test("the list of system access starts with what is new, disabled or custom code, and each row carries the symbol of its access", () => {
  const { el, shadow } = systemPanel("de");
  const vyper = { entry_id: "E5", domain: "moonraker", title: "Vyper", iot_class: "local_push", disabled: true, access: [{ kind: "custom_code", detail: null }], flows: [], gps: false, camera: true, external: false, risk: "high", risk_reasons: ["custom_code", "camera"], change: "new", change_at: "2026-10-30T00:00:00+00:00", known: null };
  el._sys.dataflow.data = { ...ACCESS, entries: [...ACCESS.entries, vyper] };
  el.view = "dataflow";
  el.folds = { acc_new: true };
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Zu prüfen") && html.includes("Neu oder Stufe gestiegen") && html.includes("Deaktiviert, mit Zugriff") && html.includes("Fremdcode mit vollen Rechten") && html.includes("Alle Systemzugriffe"));
  assert.ok(html.includes("Vyper") && html.includes('icon="mdi:cctv"') && html.includes('icon="mdi:radio-tower"'), "the rows carry the symbol of what they reach");
  assert.ok(!html.includes(">Datenfluss<"), "the data flow column belongs to the cloud tab");
});

test("the credential overview shows kind and set or empty, links to Home Assistant and has no value to show", () => {
  const { el, shadow } = systemPanel("de");
  el.view = "secrets";
  (el.viewTab ||= {}).secrets = "entries";
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Passwort") && html.includes("Token") && html.includes("1 von 2"));
  assert.ok(html.includes('data-ha-path="/config/integrations/integration/demo_cloud"') && html.includes("In Home Assistant öffnen"), "the three dots of a row open the integration in Home Assistant");
  assert.ok(html.includes("&lt;i&gt;Demo&lt;/i&gt;") && !html.includes("<i>Demo</i>"), "titles are escaped");
  assert.ok(!/reveal|credential_reveal/i.test(html), "nothing to reveal");
  assert.ok(!html.includes('class="sumtiles'), "the cards are the tabs, there is no second row of key figures");
  assert.ok(html.includes("<summary>Felder (") && !html.includes('class="muted">password'), "the field names are folded away");
  assert.ok(!html.includes('class="filteron'), "no filter note by default");
  el.lvState("seclist", "name", "asc").f.state = "gap"; el.render();
  assert.ok(shadow.innerHTML.includes('class="filteron fnotes"') && shadow.innerHTML.includes('data-lf-set="seclist||"'), "the filter shows once, as the shared note of the list");
});

test("the credential page opens with what to check, and every fold names its entries", () => {
  const { el, shadow } = systemPanel("de");
  el.view = "secrets";
  el.render();
  let html = shadow.innerHTML;
  assert.ok(["findings", "entries"].every(tab => html.includes(`data-view-tab="secrets|${tab}"`)), "the cards are the tabs");
  assert.ok(html.includes("Zu prüfen") && html.includes("Anmeldung nötig") && html.includes("Felder ohne Wert") && html.includes("Deaktiviert, mit gespeichertem Wert"));
  assert.ok(html.includes('data-jump="persons"') && !html.includes("Admin"), "the accounts are on a page of their own");
  el.folds = { sec_reauth: true, sec_disabled: true }; el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes("Netatmo") && html.includes("Alte Kamera"), "the folds list the entries they are about");
});

test("empty fields that are meant so lose the colour, can be taken back and have a filter", () => {
  const { el, shadow } = systemPanel("de");
  el._sys.secrets.data = { ...SECRETS, entries: SECRETS.entries.map(e => (e.entry_id === "c1" ? { ...e, gap_known: { at: "2026-10-31T10:00:00+00:00" } } : { ...e, gap_known: null })) };
  el.view = "secrets";
  (el.viewTab ||= {}).secrets = "entries";
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes('data-sec-known="c1|0"') && html.includes("Wieder hervorheben"), "the way back is there");
  assert.ok(html.includes('class="pill mute">1 von 2'), "the empty field is not highlighted");
  el.lvState("seclist", "name", "asc").f.state = "gapknown"; el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes("&lt;i&gt;Demo") && !html.includes("Netatmo</"), "the filter keeps only the ones meant so");
});

test("a credential row says when it is new and what else it reaches, and the filters know both", () => {
  const { el, shadow } = systemPanel("de");
  el._sys.secrets.data = { ...SECRETS, entries: SECRETS.entries.map(e => (e.entry_id === "c1" ? { ...e, secret_new: "2026-10-30T00:00:00+00:00", reach: { cloud: true, system: false } } : { ...e, reach: null })) };
  el.view = "secrets";
  el.folds = { sec_new: true };
  el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("Neu gespeicherte Zugangsdaten") && html.includes('title="Die Integration sendet auch Daten in die Cloud">Cloud'), "the fold and the cross reference are there");
  (el.viewTab ||= {}).secrets = "entries";
  el.lvState("seclist", "name", "asc").f.state = "reach"; el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes("&lt;i&gt;Demo") && !html.includes("Netatmo</"), "the filter keeps only what reaches the cloud or the system");
});

test("the page of persons opens with what to check: phones, accounts and tokens, each fold with its own", () => {
  const { el, shadow } = systemPanel("de");
  el.view = "persons";
  el.folds = { pers_nomfa_out: true, pers_old_phone: true };
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Altes Handy noch eingetragen") && html.includes("Langzeit-Tokens alt oder wirkungslos"));
  assert.ok(html.includes("von 2 Admins können sich auch von außen anmelden"), "the fold counts the admins that can sign in from outside");
  assert.ok(!html.includes("Konto lange nicht angemeldet"), "a guest without tokens is not worth a fold");
  assert.ok(html.includes("&lt;b&gt;Partner&lt;/b&gt;") && !html.includes("Roberto</strong>") && !html.includes("Gast</strong>"), "only the admin without two-factor, escaped");
  assert.ok(html.includes('data-ha-path="/config/users"'), "a row opens the users in Home Assistant");
});

test("persons come before the accounts without one, and a row unfolds to what belongs together", () => {
  const { el, shadow } = systemPanel("de");
  el.view = "persons";
  (el.viewTab ||= {}).persons = "people";
  el.lvState("persons", "name", "asc").dir = "desc";
  el.folds = { "per:persons:person.ben": true };
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("&lt;i&gt;Ben&lt;/i&gt;") && !html.includes("<i>Ben</i>"), "names are escaped");
  assert.ok(html.indexOf("&lt;i&gt;Ben") < html.indexOf("Konten ohne Person</td>") && html.indexOf("Konten ohne Person</td>") < html.indexOf("Roberto</strong>"), "also when sorted the other way round");
  assert.ok(html.includes("still seit mindestens 48 Tagen") && html.includes("notify.mobile_app_s21 · Aufrufer: 3") && html.includes("2 Automationen"));
});

test("the long-lived tokens are listed by age, and an old link to them leads to the new page", () => {
  const window = { location: { search: "?view=secrets&tab=tokens", pathname: "/ha-housekeeper" }, history: { replaceState() {} } };
  const linked = panel("de", { window }).el;
  linked.applyUrl();
  assert.equal(`${linked.view}|${linked.viewTab.persons}`, "persons|tokens");
  const { el, shadow } = systemPanel("de");
  el.view = "persons";
  (el.viewTab ||= {}).persons = "tokens";
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("1 alt oder wirkungslos") && html.includes("410 Tage") && html.includes("älter als 90 Tage"));
  assert.ok(html.indexOf("Node-RED") < html.indexOf("MCP</strong>"), "oldest first");
});

test("the rights of the apps show under access and data flow, or why they are missing", () => {
  const { el, shadow } = systemPanel("de");
  el._sys.dataflow.data = { ...ACCESS, apps_available: true, apps: [
    { slug: "core_ssh", name: "<b>SSH</b>", state: "started", checked: true, risk: "high", access: [{ kind: "full_access", detail: null, level: "high" }, { kind: "supervisor_api", detail: "manager", level: "high" }] },
    { slug: "x", name: "X", state: "stopped", checked: false, risk: null, access: [] },
  ] };
  el.view = "dataflow";
  el.render();
  let html = shadow.innerHTML;
  el.pickViewTab("dataflow|apps");
  html = shadow.innerHTML;
  assert.ok(html.includes("Voller Hardwarezugriff") && html.includes("Supervisor-API (manager)"));
  assert.ok(html.includes("&lt;b&gt;SSH&lt;/b&gt;") && !html.includes("<b>SSH</b>"), "app names are escaped");
  assert.ok(html.includes('data-ha-path="/hassio/addon/core_ssh/info"'), "a row opens the app in Home Assistant");
  assert.ok(html.includes("nicht prüfbar"), "an app without an answer is not called safe");
  assert.ok(html.includes("1 hoch"), "the apps tab shows how many are high");
  el._sys.dataflow.data = { ...ACCESS, apps_available: false, apps: [] };
  el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes("Apps gibt es nur mit Home Assistant OS oder Supervised.") && html.includes("taskcard t-mute off"));
});

test("the ways in from outside show in their own tab", () => {
  const { el, shadow } = systemPanel("de");
  el._sys.dataflow.data = { ...ACCESS, inbound: [
    { kind: "nabu_casa", name: "Nabu Casa", state: "on", level: "warn" },
    { kind: "vpn", name: "Tailscale", slug: "a0d7b954_tailscale", state: "running", level: "ok" },
  ] };
  el.view = "dataflow";
  el.pickViewTab("dataflow|inbound");
  const html = shadow.innerHTML;
  assert.ok(html.includes("Von außen erreichbar") && html.includes("Fernzugriff auf die Oberfläche über Nabu Casa"));
  assert.ok(html.includes('data-ha-path="/hassio/addon/a0d7b954_tailscale/info"') && html.includes("1 offen"));
  assert.ok(!html.includes("data-polex-open"), "nothing open in how Home Assistant is reached, so no menu");
  const key = "policy.http_external_url|http_external_url|";
  const row = { kind: "http_external_url", name: "http_external_url", set: true, state: "unsafe", level: "warn", found: ["<b>x.example</b>"], key, ignore_info: null };
  const fine = { kind: "http_proxies", name: "http_proxies", set: false, state: "fine", level: "ok" };
  const tunnel = { kind: "tunnel", name: "Cloudflared", slug: "c", state: "running", level: "warn" };
  const out = el.accInboundTable([tunnel, fine, row]);
  assert.ok(out.indexOf("Externe Adresse") < out.indexOf("Cloudflared") && out.includes("&lt;b&gt;x.example&lt;/b&gt; läuft ohne HTTPS") && out.includes("Keine Proxys eingetragen."));
  assert.ok(out.includes('data-ha-path="/config/network"') && out.split("data-polex-open").length === 2);
  const left = el.accInboundTable([{ ...row, state: "left_out", level: "mute", ignore_info: { kind: "ignore", reason: "VPN" } }]);
  assert.ok(left.includes("ausgenommen") && left.includes("VPN") && left.includes(`data-policy-ignore="${key}"`));
});

test("the menu button for Home Assistant's sidebar shows when the sidebar is hidden", () => {
  const Event = class { constructor(type, init) { this.type = type; Object.assign(this, init); } };
  const { el, shadow } = panel("en", { Event });
  el.render();
  assert.ok(!shadow.innerHTML.includes("data-ha-menu"), "a docked sidebar needs no button");
  el.narrow = true;
  el.render();
  assert.ok(shadow.innerHTML.includes("data-ha-menu"), "narrow screen");
  el.narrow = false;
  el._hass = { language: "en", dockedSidebar: "always_hidden" };
  el.render();
  assert.ok(shadow.innerHTML.includes("data-ha-menu"), "sidebar hidden in the profile");
  const events = [];
  el.dispatchEvent = ev => events.push(ev);
  el.toggleHaSidebar();
  assert.equal(events[0].type, "hass-toggle-menu");
  assert.ok(events[0].bubbles && events[0].composed, "the event leaves the shadow root");
});

test("the overview shows the system card and a disk row from 75 %, red from 90 %", () => {
  const { el } = panel("en");
  el.data = DATA; el._sysLightFor = el.data;
  el.sysLight = { disk: { percent: 60, free: 4e9, total: 1e10 }, ram: { percent: 40, used: 1e9, total: 2e9 }, cpu: { percent: 12 } };
  assert.ok(el.systemCard().includes("System") && el.systemCard().includes("60 %") && el.systemCard().includes('data-jump="storage"'));
  assert.ok(!el.todoItems().some(i => i.key === "disk"));
  el.sysLight.disk.percent = 80;
  assert.equal(el.todoItems().find(i => i.key === "disk").tone, "warn");
  el.sysLight.disk.percent = 92;
  assert.equal(el.todoItems().find(i => i.key === "disk").tone, "red");
  el.sysLight = null;
  assert.equal(el.systemCard(), "");
});

test("the detail page of an integration has an access tab and a red line in its overview for a high risk", () => {
  const { el } = systemPanel("de");
  const zha = { object_type: "config_entry", object_id: "E2", name: "Zigbee" }, demo = { object_type: "config_entry", object_id: "c1", name: "Demo" };
  assert.equal(el.accessTone(zha), "red");
  assert.equal(el.accessTone(demo), "warn", "a field without a value");
  assert.ok(el.accessAlert(zha).includes("Hoher Systemzugriff") && el.accessAlert(zha).includes("data-detail-tab-go=\"access\""));
  assert.equal(el.accessAlert({ object_type: "config_entry", object_id: "E4" }), "");
  const card = el.accessDetailCard(demo);
  assert.ok(card.includes("hinterlegt") && card.includes("leer") && card.includes("token.access_token") && !card.includes("s3cr3t"));
  el._sys.dataflow.data = null;
  assert.equal(el.accessTone(zha), "", "no dot before the report is read");
  assert.ok(!el.accessDetailCard(demo).includes("token.access_token"), "the card waits for both reports");
});

test("an app is an object of its own: status, detail tabs with rights and load, and the lists open its page", () => {
  const { el, shadow } = systemPanel("de");
  const app = { object_type: "app", object_id: "core_ssh", slug: "core_ssh", name: "SSH", version: "1.0", version_latest: "1.1", update_available: true, repository: "core", stage: "stable", description: "Terminal <b>x</b>", state: "started", status: "active" };
  el.data = { ...DATA, objects: [...DATA.objects, app, { ...app, object_id: "x", slug: "x", name: "X", state: "stopped", status: "stopped", update_available: false }] };
  el._sys.dataflow.data = { ...ACCESS, apps_available: true, apps: [{ slug: "core_ssh", name: "SSH", state: "started", checked: true, risk: "high", access: [{ kind: "full_access", detail: null, level: "high" }] }] };
  assert.equal(el.tone("stopped"), "mute", "a stopped app is not a problem");
  assert.equal(el.haPath(app), "/hassio/addon/core_ssh/info");
  assert.equal(JSON.stringify(el.detailTabs(app, "app:core_ssh").map(t => t[0])), JSON.stringify(["overview", "actions", "access", "storage", "technical"]));
  const appActions = el.detailPanel("actions", app, "app:core_ssh");
  assert.ok(appActions.includes("Notiz und Logbuch") && appActions.includes("data-mark-open"), "the mark of an app is in the Actions tab");
  assert.ok(!el.detailPanel("overview", app, "app:core_ssh").includes("data-mark-open"), "no longer a card on the overview");
  assert.equal(el.accessTone(app), "", "an integration helper is not used for apps");
  assert.equal(el.appAccessTone(app), "red");
  const overview = el.appOverview(app);
  assert.ok(overview.includes("1.0") && overview.includes("Update auf 1.1") && overview.includes("Terminal &lt;b&gt;x&lt;/b&gt;") && !overview.includes("<b>x</b>"));
  assert.ok(el.appAccessCard(app).includes("Voller Hardwarezugriff"));
  Object.assign(el, { view: "overview", selected: app, viewTrail: [] });
  el.noteJump("overview");
  assert.equal(el.viewTrail.at(-1).selected, app, "a link from a detail page is a step back, even to the view it was opened from");
  Object.assign(el, { selected: null, viewTrail: [] });
  assert.ok(/MB/.test(el.appLoadCard(app)) && /0[.,]4 %/.test(el.appLoadCard(app)), "the load tab shows memory and CPU");
  Object.assign(el.appUsage(app), { folders: [{ name: "<db>", bytes: 3000, area: "data", children: [{ kind: "files", bytes: 3000 }] }] });
  assert.ok(el.appLoadCard(app).includes("&lt;db&gt;") && !el.appLoadCard(app).includes("appfoldersub"), "the folders of the data are listed, closed");
  el.appFoldersOpen = ["core_ssh/data/<db>"];
  assert.ok(el.appLoadCard(app).includes("appfoldersub"), "an open folder shows what is in it");
  assert.ok(el.appRowAttrs({ slug: "core_ssh", name: "SSH" }).includes('data-object="app:core_ssh"'));
  assert.ok(el.appRowAttrs({ slug: "unknown", name: "U" }).includes("data-ha-path"), "an app the scan does not know opens in Home Assistant");
  el.view = "inventory"; el.render();
  assert.ok(shadow.innerHTML.includes('data-inv-filter="app|"'), "the inventory has a tile for the type");
});

test("the inventory shows the types as a ring and a table: five rows, the rest on request, a row filters and a second click lifts it", () => {
  const { el, shadow } = panel("en");
  const types = ["entity", "device", "automation", "config_entry", "app", "script", "scene"];
  const objects = types.flatMap((type, i) => Array.from({ length: 20 - i * 2 }, (_, k) => ({ object_type: type, object_id: `${type}.${k}`, name: `${type}${k}`, status: type === "entity" && k < 2 ? "unavailable" : "active" })));
  el.data = { ...DATA, objects, edges: [], findings: [] };
  el.view = "inventory"; el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes("Others (2 types)") && html.includes("Show all 7 types") && !html.includes('data-inv-filter="scene|"'));
  assert.ok(html.includes('data-inv-filter="entity|unavailable"') && !html.includes('class="sumtile'), "no tiles, the state columns filter");
  el.invAllTypes = true; el.render();
  assert.ok(shadow.innerHTML.includes('data-inv-filter="scene|"') && shadow.innerHTML.includes("Only the largest 5"));
  el.invAllTypes = false; el.typeFilter = "scene"; el.render();
  assert.ok(shadow.innerHTML.includes('data-inv-filter="scene|"'), "a chosen type is never hidden");
});

test("the findings of the load view are a sortable table with the numbers in columns and clickable tiles", () => {
  const { el } = panel("en");
  el.data = { ...DATA }; el._stormsRequested = 1; el._exposureRequested = true;
  el.storms = STORMS;
  const html = el.stormsView();
  assert.ok(html.includes('data-lf-set="stormfind||"') && html.includes('data-lf-set="stormfind|kind|storm"'));
  assert.ok(html.includes("Rows/day") && html.includes("72,000") && html.includes('data-object="entity:sensor.laut"') && html.includes('data-exsel="sensor.laut"') && !html.includes("Nothing selected"));
  assert.ok(!html.includes("stormgroup"));
});

test("with a Supervisor the usage tab switches between categories and folders", () => {
  const { el, shadow } = systemPanel();
  el.view = "storage";
  el.render();
  assert.ok(shadow.innerHTML.includes('data-view-tab="storage|folder"') && !shadow.innerHTML.includes("Recorder database"));
  el.viewTab = { storage: "folder" }; el.render();
  assert.ok(shadow.innerHTML.includes("Recorder database"));
});

test("a cause with more than 20 follow-up findings pages them instead of cutting them off", () => {
  const { el } = panel("en");
  const cause = { id: "integration_down:e1", kind: "integration_down", object_type: "config_entry", object_id: "e1", name: "Cloud", follower_count: 25, consumers: {}, impact: "high", state: "setup_error", error: "timeout" };
  const findings = Array.from({ length: 25 }, (_, i) => ({ rule_id: "entity.state_unavailable", object_id: `sensor.n${i}`, classification: "unavailable", confidence: 0.75, key: `k${i}`, ignored: false, cause_id: cause.id }));
  el.data = { ...DATA, findings, causes: [cause] };
  el.folds = { [`cause_${cause.id}`]: true };
  const first = entriesOf(el);
  assert.ok(first.includes("sensor.n0") && !first.includes("sensor.n24") && first.includes("data-lpage"));
  el.pages[`cause_${cause.id}`] = 2;
  assert.ok(entriesOf(el).includes("sensor.n24"));
});

test("tiles tell their kind: a figure is flat, a filter has a funnel and is marked when on, a link has an arrow; a filter shows its note", () => {
  const { el } = panel("en");
  const html = el.sumTiles([{ label: "Figure", value: "1" }, { label: "Filter", value: "2", filter: "x", active: true }, { label: "Link", value: "3", tab: "findingsNav|all" }]);
  assert.ok(html.includes('<div class="sumtile mute">') && html.includes('class="sumtile filter mute"') && html.includes('aria-pressed="true"') && html.includes('class="sumtile go mute"'));
  assert.ok(el.filterNote(["Errors"], "data-x").includes("Filter on") && el.filterNote([], "data-x") === "");
});

test("the settings list every file Housekeeper keeps with size and purpose, grouped, and shows an unknown file by its name", () => {
  const { el } = panel("en");
  const html = el.storedFiles({ history_days: 30, storage: { journal: { bytes: 2048, changed: 1700000000 }, notes: { bytes: 100, changed: 1700000000 }, observations: { bytes: 5000, changed: 1700000000 }, brandnew: { bytes: 7, changed: 1700000000 } } });
  assert.ok(html.includes("Journal") && html.includes("Logbook") && html.includes("Observations") && html.includes("brandnew"));
  assert.ok(html.includes("Audit trail") && html.includes("Your entries and settings") && html.includes("Other"));
  assert.ok(el.storedFiles({ storage: {} }).includes("No data stored yet"));
  assert.ok(html.includes("<table") && html.includes("Audit trail") && el._exporters.storedfiles.rows()[0].length === 5, "the files are a table with an export");
});

test("the settings list the findings with a status and every mark, each in its own card, and the event list has no inline style", () => {
  const { el } = panel("en");
  const mark = { kind: "seasonal", reason: "", until: "2026-01-01T00:00:00+00:00", at: "2025-10-01T00:00:00+00:00" };
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "device", object_id: "d1", name: "Tree lights", mark, mark_due: true }], findings: [{ key: "h1", rule_id: "r", object_id: "sensor.a", ignored: true, ignored_by: "label" }, { key: "h2", rule_id: "r", object_id: "sensor.b", ignored: true, ignored_by: "user", ignore_info: { kind: "ignore", reason: "", until: null } }, { key: "h3", rule_id: "r", object_id: "sensor.c", ignored: false, resurfaced: true }] };
  const html = el.statusCard();
  assert.ok(html.includes('data-ignore="h2" data-ignore-value="0"') && !html.includes('data-ignore="h1"') && html.indexOf('data-decide-open="h3"') < html.indexOf('data-decide-open="h2"'), "own status only, a run-out one first; label, mark and rule have their own cards");
  assert.ok(el._exporters.decided && html.includes("(2)"));
  const marks = el.marksCard();
  assert.ok(marks.includes('data-mark-clear="device:d1"') && marks.includes("review date reached"), "a mark is listed even when it hides nothing");
  assert.ok(el.eventsCard().includes('class="evtable"') && !el.eventsCard().includes("style="));
});

test("the notes on objects are a table with picking: the picked ones get a new review date, keeping the rest of the note", async () => {
  const { el } = panel("en");
  const mark = { kind: "seasonal", reason: "winter", until: "2026-11-01T00:00:00+00:00", at: "2025-10-01T00:00:00+00:00", window: { mode: "time", from: "21:00", to: "06:00" }, grace: 15 };
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "device", object_id: "d1", name: "Tree lights", mark }] };
  el.markSel = new Set(["device:d1"]); el.markBulk = { kind: "review", days: 90, markKind: "" };
  const html = el.marksCard();
  assert.ok(html.includes('data-mark-sel="device:d1"') && html.includes("Change review date (1)") && html.includes("Set an object note") && !html.includes("21:00 –"), "rows are picked, the form and the picker show");
  const calls = [];
  el._hass.callWS = async msg => { calls.push(msg); return { marked: true }; };
  el.refreshData = async () => {}; el.render = () => {};
  await el.commitMarkBulkEdit();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { type: "ha_housekeeper/mark_set", object_type: "device", object_id: "d1", kind: "seasonal", reason: "winter", days: 90, window: { mode: "time", from: "21:00", to: "06:00" }, grace_minutes: 15 });
  el.showHiddenOf("device:d1");
  assert.ok(el.findingStatus === "known" && el.lv.findings.q === "Tree lights" && el.view === "findingsNav", "the findings the note holds open in the list of findings, under Intended");
});

test("a new review date for notes that lift themselves keeps that, and a note turned into \"do not delete\" stops doing so", async () => {
  const { el } = panel("en");
  const mark = { kind: "seasonal", reason: "winter", until: "2026-11-01T00:00:00+00:00", at: "2025-10-01T00:00:00+00:00", auto_clear: true, grace: 45 };
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "device", object_id: "d1", name: "Tree lights", mark }] };
  el.markSel = new Set(["device:d1"]);
  const calls = [];
  el._hass.callWS = async msg => { calls.push(JSON.parse(JSON.stringify(msg))); return { marked: true }; };
  el.refreshData = async () => {}; el.render = () => {};
  el.markBulk = { kind: "review", days: 90, markKind: "" };
  await el.commitMarkBulkEdit();
  assert.ok(calls[0].auto_clear === true && calls[0].grace_minutes === 45, "lifting itself and its grace period stay");
  el.markBulk = { kind: "kind", days: 90, markKind: "keep" };
  await el.commitMarkBulkEdit();
  assert.ok(calls[1].kind === "keep" && !("auto_clear" in calls[1]), "a note that hides nothing cannot lift itself");
});

test("rule changes are saved one after the other on the rules as they are then, so a quick second click does not undo the first", async () => {
  const { el } = panel("en");
  let stored = [{ id: "a", kind: "device", targets: ["x"], action: "hide", scope: "always", enabled: true }, { id: "b", kind: "device", targets: ["y"], action: "hide", scope: "always", enabled: true }];
  const sent = [];
  el._hass = { language: "en", callWS: async msg => {
    if (msg.type.endsWith("/exceptions_set")) { await new Promise(r => setTimeout(r, 5)); sent.push(JSON.parse(JSON.stringify(msg.rules))); stored = msg.rules; return {}; }
    return { rules: stored };
  } };
  el.exc = { rules: stored }; el.refreshData = async () => {}; el.render = () => {};
  const off = id => all => all.map(r => (r.id === id ? { ...r, enabled: false } : r));
  const results = await Promise.all([el.saveExceptions(off("a"), null), el.saveExceptions(off("b"), null)]);
  assert.deepEqual(results, [true, true]);
  assert.deepEqual(sent[1].map(r => r.enabled), [false, false], "the second save still has the first change");
  assert.ok(el.t("confirmExcRules", { count: 3 }).includes("3") && el.t("confirmExcRule") !== "confirmExcRule", "deleting a rule or several asks first");
});

test("removing several object notes runs once, and a reload that fails afterwards is reported, not thrown", async () => {
  const { el } = panel("en");
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg.object_id); await new Promise(r => setTimeout(r, 2)); return {}; } };
  el.markSel = new Set(["device:d1", "entity:sensor.a"]);
  const shown = [];
  el.refreshData = async () => { throw new Error("offline"); };
  el.failed = err => shown.push(err.message); el.render = () => {};
  await Promise.all([el.removeMarks(["device:d1", "entity:sensor.a"]), el.removeMarks(["device:d1", "entity:sensor.a"])]);
  assert.deepEqual(calls, ["d1", "sensor.a"], "the second click did nothing");
  assert.deepEqual(shown, ["offline"]);
  assert.equal(el.markSel.size, 0);
});

test("the ways of a finding show on the card of the cleanup in the stages that stay on the list", async () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({ ways: [{ id: "w" }] }) };
  el.data = { ...DATA, findings: [{ key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a" }] };
  let renders = 0;
  el.render = () => { renders++; };
  el.view = "findingsNav"; el.fixKey = "k"; el.fixWays = null;
  await el.loadFixWays("k");
  assert.equal(renders, 0, "on the plain list nothing is open");
  el.fcWiz = { step: 1, on: true };
  await el.loadFixWays("k");
  assert.equal(renders, 1, "on the card of stage 1 the ways appear at once");
});

test("saving one finding on the page Fix goes back; opened from a card of the cleanup it decides like the card", async () => {
  const { el } = panel("en");
  const calls = [], logged = [], sent = () => calls.filter(m => m.type === "ha_housekeeper/ignore").at(-1);
  const f = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a", topic: "down", classification: "unavailable", impact: "low", ignored: false };
  el.data = { ...DATA, findings: [f], objects: [{ object_type: "entity", object_id: "sensor.a", name: "A" }], causes: [] };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { ways: [] }; } };
  el.fcRecCard = () => null; el.reloadAfterDecision = async () => {};
  el.fcLogAdd = e => { logged.push(e); return e; }; el.fcNotify = () => {};
  el.view = "findingsNav"; el.openFix("k"); await new Promise(r => setTimeout(r, 0));
  el.openDecide("k", "snooze"); await el.commitDecide();
  assert.equal(el.view, "findingsNav", "back in the list");
  assert.ok(!sent().source && sent().days === 30 && !logged.length);
  f.ignored = false;
  el.fc = { later_days: 90 }; el.fcWiz = { step: 1, look: false, on: true };
  el.openFix("k"); await new Promise(r => setTimeout(r, 0));
  el.openDecide("k", "snooze"); await el.commitDecide();
  assert.ok(el.view === "findingsNav" && el.fcWiz.on, "back at the card");
  assert.ok(sent().source === "cleanup" && sent().days === 90 && logged[0]?.action === "later");
});

test("putting the rest off logs what the server put off, not what the page showed", async () => {
  const { el } = panel("en");
  const logged = [];
  el._hass = { language: "en", callWS: async () => ({ put_off: 2, put_off_keys: ["a", "b"], state: { log: [] } }) };
  el.data = { ...DATA, findings: ["a", "b", "c"].map(k => ({ key: k, rule_id: "entity.stale", object_id: `sensor.${k}`, ignored: false })) };
  el.stageOpen = () => el.data.findings; el.stageCount = () => 3;
  el.fcLogAdd = entry => { logged.push(entry); return entry; }; el.fcNotify = () => {};
  el.refreshData = async () => {}; el.render = () => {};
  await el.fcLaterRun(30);
  assert.equal(logged[0].n, 2);
  assert.deepEqual(logged[0].keys, ["a", "b"]);
});

test("a cleanup that cannot be loaded says so and offers another try instead of loading for ever", async () => {
  const { el } = panel("en");
  let fail = true;
  el._hass = { language: "en", callWS: async () => { if (fail) throw new Error("offline"); return { stages: {}, state: { done: [], log: [] } }; } };
  el.data = { ...DATA, findings: [] }; el.view = "firstcleanup"; el.fcWiz = { step: null, look: false, on: true };
  el.render = () => {};
  await el.loadFirstCleanup(el.data);
  assert.equal(el.fc, null);
  const html = el.wizardView();
  assert.ok(html.includes("offline") && html.includes("data-fc-retry") && !html.includes("Loading"), "the error and the way to try again");
  fail = false;
  el.fcLoadError = ""; el._fcFor = null;
  await el.loadFirstCleanup(el.data);
  assert.ok(el.fc && el.fcLoadError === "");
});

test("no text of the panel is defined twice in one block, where the later one would silently win", () => {
  const dir = new URL("../panel-src/", import.meta.url);
  const twice = [];
  for (const file of fs.readdirSync(dir).sort()) {
    const src = fs.readFileSync(new URL(file, dir), "utf8");
    for (const block of src.matchAll(/Object\.assign\(TEXT\.(de|en),\s*\{/g)) {
      let depth = 1, i = block.index + block[0].length, quote = null, flat = "";
      for (; i < src.length && depth; i++) {
        const c = src[i];
        if (quote) { if (c === "\\") i++; else if (c === quote) { quote = null; flat += '"'; } continue; }
        if (c === '"' || c === "'" || c === "`") { quote = c; flat += '"'; continue; }
        if (c === "{") depth++; else if (c === "}") depth--;
        flat += c;
      }
      const seen = new Map();
      for (const key of flat.matchAll(/(?:^|[,{\s])([A-Za-z_][A-Za-z0-9_]*)\s*:\s*"/g)) seen.set(key[1], (seen.get(key[1]) || 0) + 1);
      for (const [key, n] of seen) if (n > 1) twice.push(`${file} ${block[1]} ${key}`);
    }
  }
  assert.deepEqual(twice, []);
});

test("a second click on an action that is still running does nothing", async () => {
  const { el } = panel("en");
  let calls = 0;
  const run = () => el.onlyOnce("x", async () => { calls++; await new Promise(r => setTimeout(r, 5)); return "done"; });
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results, ["done", undefined]);
  assert.equal(calls, 1);
  assert.equal(await run(), "done", "free again afterwards");
  const noted = [];
  el.takeOften = async keys => { noted.push(keys); await new Promise(r => setTimeout(r, 5)); };
  el.oftenSuggestions = () => []; el.fcLogAdd = e => e; el.fcNotify = () => {}; el.render = () => {};
  await Promise.all([el.fcTake(["a"]), el.fcTake(["a"])]);
  assert.equal(noted.length, 1, "one note for a double click");
});

test("the answer to an older question about the check log does not replace the newer one", async () => {
  const { el } = panel("en");
  const waits = [];
  el._hass = { language: "en", callWS: msg => new Promise(resolve => waits.push(() => resolve({ days: msg.days, entries: [] }))) };
  el.render = () => {}; el.markLoaded = () => {};
  el.clDays = 90; const slow = el.loadCheckLog();
  el.clDays = 7; const quick = el.loadCheckLog();
  waits[1](); await quick;
  waits[0](); await slow;
  assert.equal(el.checkLog.days, 7, "the 90-day answer arrived last and was dropped");
  assert.equal(el.clLoading, false);
});

test("a decision for several findings that fails part way keeps the form and the reason, logs what was decided, and does not send it again", async () => {
  const { el } = panel("en");
  const sent = [], logged = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg.finding_key); if (msg.finding_key === "k2") throw Object.assign(new Error("offline"), { code: "unknown_error" }); return {}; } };
  el.data = { ...DATA, findings: ["k1", "k2"].map(k => ({ key: k, rule_id: "entity.stale", object_id: `sensor.${k}`, ignored: false })) };
  el.decide = { key: "k1", keys: ["k1", "k2"], kind: "keep", reason: "so it is", days: 30, fc: true, error: "" };
  el.fcLogAdd = e => { logged.push(e); return e; }; el.fcNotify = () => {};
  el.render = () => {}; el.reloadAfterDecision = async () => {};
  await el.commitDecide();
  assert.ok(el.decide && el.decide.reason === "so it is" && el.decide.error, "the form stays open with what was typed");
  assert.equal(JSON.stringify(el.decide.keys), '["k2"]', "k1 is decided and not sent again");
  assert.equal(JSON.stringify(logged.map(e => e.keys)), '[["k1"]]');
  assert.equal(JSON.stringify(sent), '["k1","k2"]');
});

test("the note offered in a rule form is the one of the object the rule was opened for, not of what is ticked", async () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({ rules: [], areas: [], integrations: [] }) };
  el.exc = { rules: [], areas: [], integrations: [], days_max: 365 };
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "entity", object_id: "sensor.z", name: "Z", platform: "demo", device_id: "d1" }, { object_type: "device", object_id: "d1", name: "Dev", config_entry_ids: [] }], findings: [{ key: "kz", rule_id: "entity.state_unavailable", object_id: "sensor.z", classification: "unavailable" }, { key: "ks", rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable" }] };
  el.findSel = new Set(["ks"]); // another finding is ticked
  el.render = () => {}; el.excPreview = () => {};
  await el.openExceptionFor(["entity:sensor.z"]);
  assert.deepEqual(JSON.parse(JSON.stringify(el.excForm.objectKeys)), ["entity:sensor.z"]);
  const html = el.excFormHtml(el.excForm);
  assert.ok(html.includes('data-exc-note-open="entity:sensor.z"') && !html.includes('data-fsel-state="mark"'));
});

test("a profile that cannot be read is not taken for an empty one, so nothing is written over it", async () => {
  const { el } = panel("en");
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg.type); if (msg.type === "frontend/get_user_data") throw new Error("timeout"); return {}; } };
  el._freshPrefs = true;
  el.data = { ...DATA, meta: { ...DATA.meta, scanned_at: "2026-11-03T08:00:00+00:00" }, findings: [] };
  el.render = () => {};
  await el.loadUserPrefs();
  assert.ok(!sent.includes("frontend/set_user_data"), "the stored profile is left alone");
  assert.ok(!el._userPrefsEmpty);
  const empty = panel("en").el;
  empty._hass = { language: "en", callWS: async msg => { sent.push(msg.type); return msg.type === "frontend/get_user_data" ? {} : {}; } };
  empty._freshPrefs = true; empty.data = el.data; empty.render = () => {};
  await empty.loadUserPrefs();
  assert.ok(empty._userPrefsEmpty, "an answer without a value is an empty profile");
});

test("a notice is escaped once, also where the text comes from the server or from a person", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [] };
  el.round = { rows: [], picked: new Set(), error: "it's <x-evil>", limited: false };
  const html = el.roundView();
  assert.ok(html.includes("it&#39;s &lt;x-evil&gt;") && !html.includes("&amp;"), "once, not twice");
  assert.ok(!html.includes("<x-evil>"));
  const row = el.esc("a\"b");
  assert.equal(row, "a&quot;b");
});

test("the activity is loaded again when the data changed since it was shown", () => {
  const { el } = panel("en");
  const loads = [];
  el.loadActivity = reset => loads.push(reset);
  el._rev = 3;
  el.ensureActivity();
  assert.equal(loads.length, 1, "first time");
  el.activityState = { items: [], loading: false, rev: 3 };
  el.ensureActivity();
  assert.equal(loads.length, 1, "nothing changed");
  el._rev = 4;
  el.ensureActivity();
  assert.equal(loads.length, 2, "a decision was made elsewhere");
  el.activityState = { items: [], loading: true, rev: 3 };
  el.ensureActivity();
  assert.equal(loads.length, 2, "not while it loads");
});

test("declining several suggestions is one answer and one drawing, and a failed question is not asked again at once", async () => {
  const { el } = panel("en");
  const sent = []; let renders = 0;
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); if (msg.type === "ha_housekeeper/often") throw new Error("offline"); return {}; } };
  el.render = () => { renders++; };
  el.skipOftenMany(["entity:a", "entity:b"]);
  assert.equal(sent.filter(m => m.type.endsWith("/often_skip")).length, 1);
  assert.equal(JSON.stringify(sent[0].keys), '["entity:a","entity:b"]');
  assert.equal(renders, 1);
  sent.length = 0;
  el.ensureOften(); await new Promise(r => setTimeout(r, 0));
  el.ensureOften(); el.ensureOften();
  assert.equal(sent.filter(m => m.type === "ha_housekeeper/often").length, 1, "the second and third look do not ask again");
});

test("a finding is found by its key through one map", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [{ key: "a", rule_id: "r", object_id: "x" }, { key: "b", rule_id: "r", object_id: "y" }] };
  assert.equal(el.findingByKey("b").object_id, "y");
  assert.equal(el.findingByKey("zzz"), undefined);
  el.findSel = new Set(["a", "gone"]);
  assert.equal(JSON.stringify(el.pickedFindings().map(f => f.key)), '["a"]');
});

test("the actions of a row of the round, the activity and the history of the cleanup are in the row menu, not buttons", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [] };
  const row = el.roundRow({ finding_key: "k1", object_type: "entity", object_id: "sensor.a", name: "A", kind: "remove_entity", group: "safe", reasons: [] }, new Set());
  assert.ok(row.includes('class="rowmenu"') && row.includes('data-round-one="k1"') && row.includes('data-round-keep="k1"'));
  assert.ok(!/<button type="button" class="btn[^"]*" data-round-(one|keep)/.test(row), "no button of its own in the row");
  const act = el.activityRow({ id: "x", at: new Date().toISOString(), kind: "decision", action: "keep", key: "k", undo: { type: "ignore", key: "k" } });
  assert.ok(act.includes('class="rowmenu"') && act.includes('data-act-undo="x"') && !act.includes('class="btn quiet" data-act-undo'));
});

test("the steps have names, and a tile that acts at once is not a toggle", () => {
  const { el } = panel("en");
  el.fc = { state: { done: [1] }, stages: {} };
  const steps = el.fcStepper(3);
  assert.ok(/aria-label="Stage 1 · [^"]+"/.test(steps) || /aria-label="[^"]*1[^"]*"/.test(steps), "a step button has a name, not only a digit");
  assert.ok(!el.fcActBox([{ items: [{ attr: 'data-x="1"', label: "Take", icon: "mdi:x", hint: "hint" }] }]).includes("aria-pressed"), "no state for a button that acts at once");
  assert.ok(el.fcActBox([{ items: [{ attr: 'data-x="1"', label: "Keep", icon: "mdi:x", hint: "hint", sel: false }] }]).includes('aria-pressed="false"'), "a button that is chosen or not says so");
});

test("a typed text is quoted the way the language of the panel does", () => {
  assert.equal(panel("en").el.quote("x"), "“x”");
  assert.equal(panel("de").el.quote("x"), "„x“");
});

test("a decision and a note hold for a year unless the object is critical, and then a decision for three months", async () => {
  const { el } = panel("en");
  assert.equal(el.defaultDays("keep"), 365);
  assert.equal(el.keepDays(), 365);
  assert.equal(el.keepDays(true), 90);
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return {}; } };
  el.data = { ...DATA, findings: [{ key: "k1", rule_id: "entity.stale", object_id: "sensor.a", impact_facts: [{ fact: "critical", why: "kind" }] }, { key: "k2", rule_id: "entity.stale", object_id: "sensor.b" }] };
  await el.roundKeepOne("k1"); await el.roundKeepOne("k2");
  const days = sent.filter(m => m.type.endsWith("/ignore")).map(m => m.days);
  assert.equal(JSON.stringify(days), "[90,365]");
});

test("the unreferenced entities can be picked to get one object note", async () => {
  const { el } = panel("en");
  el.unrefSel = new Set(["light.a", "light.b"]); el.unrefBulk = { markKind: "keep", reason: "needed", days: 90 };
  const calls = [];
  el._hass.callWS = async msg => { calls.push(msg); return { marked: true }; };
  el.refreshData = async () => {}; el.render = () => {};
  await el.commitUnrefBulk();
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { type: "ha_housekeeper/mark_set", object_type: "entity", object_id: "light.a", kind: "keep", reason: "needed", days: 90 });
  assert.equal(el.unrefBulk, null);
});

test("the batteries can be picked to get one battery type at once", async () => {
  const { el } = panel("en");
  el.batteryTrend = { available: true, types: {}, custom_types: [] };
  el.batSel = new Set(["sensor.a", "sensor.b"]); el.batBulk = { type: "CR2032" };
  const calls = [];
  el._hass.callWS = async msg => { calls.push(msg); return { types: { [msg.entity_id]: msg.battery_type }, custom_types: [] }; };
  el.render = () => {};
  await el.commitBatteryBulk();
  assert.deepEqual(calls.map(c => c.entity_id), ["sensor.a", "sensor.b"]);
  assert.ok(calls.every(c => c.battery_type === "CR2032") && el.batBulk === null);
});

test("a long history of scans shows only the newest rows until asked, keeps the chosen base visible and has the choice in its head", () => {
  const { el, shadow } = panel("en");
  const days = Array.from({ length: 12 }, (_, i) => ({ id: `2026-09-${String(20 - i).padStart(2, "0")}T08:00:00+00:00`, at: `2026-09-${String(20 - i).padStart(2, "0")}T08:00:00+00:00`, objects: 5, findings: 1 }));
  el.compare = { ...COMPARE, baselines: [{ id: "previous", at: "2026-09-21T08:00:00+00:00", objects: 5, findings: 1 }, ...days], current: { objects: 5, findings: 1 }, retention_days: 30 };
  el.compareBaseline = days[10].id;
  el.view = "changes"; el.render();
  const rows = () => (shadow.innerHTML.match(/data-baseline=/g) || []).length;
  assert.equal(rows(), 5, "the newest four besides the current scan, plus the chosen one");
  assert.ok(shadow.innerHTML.includes("Show all 14") && shadow.innerHTML.includes('id="baseline"'));
  assert.ok(shadow.innerHTML.indexOf('id="baseline"') < shadow.innerHTML.indexOf("data-baseline="), "the choice sits in the head of the history");
  el.historyAll = true; el.render();
  assert.equal(rows(), 13, "all stored scans, listed once the history is opened");
  assert.ok(shadow.innerHTML.includes("Show fewer"));
});

test("the page of an object tells what was decided about it: a decided finding with kind, date and reason, a label, and a mark", () => {
  const { el } = panel("en");
  const item = { object_type: "entity", object_id: "sensor.spare", name: "Spare", status: "unavailable", mark: { kind: "seasonal", reason: "Summer only", until: "2026-11-01T00:00:00+00:00" } };
  const key = "entity:sensor.spare";
  const f = (extra) => ({ rule_id: "entity.state_unavailable", object_id: "sensor.spare", classification: "unavailable", confidence: 0.75, key: "k1", ignored: true, ignored_by: "user", ...extra });
  el.data = { ...DATA, findings: [f({ ignore_info: { kind: "keep", until: "2026-12-01T00:00:00+00:00", reason: "Spare <b>sensor</b>" } })] };
  let html = el.statusBand(item, key);
  assert.ok(html.includes("data-status-band=\"finding\"") && html.includes("Spare &lt;b&gt;sensor&lt;/b&gt;") && !html.includes("<b>sensor</b>"), "kind and reason of the decision, escaped");
  assert.ok(html.includes('data-ignore="k1"') && html.includes('data-ignore-value="0"') && html.includes("data-status-band=\"mark\"") && html.includes("Object note:") && html.includes('data-mark-clear="entity:sensor.spare"'));
  el.data = { ...DATA, findings: [f({ ignored_by: "label", ignore_info: null })] };
  html = el.statusBand({ ...item, mark: null }, key);
  assert.ok(html.includes("Left out by a label") && !html.includes("data-ignore="), "a label cannot be taken back here");
  el.data = { ...DATA, findings: [f({ ignored: false, ignored_by: null })] };
  assert.equal(el.statusBand({ ...item, mark: null }, key), "");
});

test("a sort alone can be saved as a view, and the save button goes away when the list is back at its default or equals the chosen view", () => {
  const { el } = panel("en", { localStorage: fakeStorage({}) });
  el.data = DATA;
  const st = el.lvState("inv", "name", "asc");
  assert.equal(el.viewsControl("inv"), "");
  st.sort = "status";
  assert.ok(el.viewsControl("inv").includes("data-lview-save"), "a changed sort is worth saving");
  st.sort = "name"; st.dir = "desc";
  assert.ok(el.viewsControl("inv").includes("data-lview-save"), "so is the direction");
  st.dir = "asc";
  assert.equal(el.viewsControl("inv"), "", "back at the default: nothing to save");
  st.sort = "status"; el.saveView("inv"); el.commitView("inv", "By status");
  assert.ok(!el.viewsControl("inv").includes("data-lview-save"), "equal to the chosen view: nothing new to save");
  st.dir = "desc"; el._viewOpen = "inv";
  assert.ok(el.viewsControl("inv").includes("data-lview-save"), "a change against the chosen view can be saved");
});

test("the coverage of a scan shows in the overview as one line, lists each source with its reason, and names the source behind a not-checked ending", () => {
  const { el } = panel("en");
  const cov = (extra = []) => [{ source: "registry", state: "checked", reason: null }, { source: "apps", state: "absent", reason: "no_supervisor" }, ...extra];
  el.data = { ...DATA, meta: { ...DATA.meta, scanned_at: "2026-10-12T20:22:00+00:00", coverage: cov([{ source: "dashboards", state: "checked", reason: null }]) } };
  assert.equal(el.scanCoverageLine(), "", "no bar in the overview while all is read");
  assert.ok(el.scanCoverageComplete() && el.safetyItems().some(i => i[0] === "coverage" && i[2] === "Scan complete"), "absent sources do not count; one item in the bar under the menu");
  el.data.meta.coverage = cov([{ source: "dashboards", state: "partial", reason: "unreadable", read: 3, failed: 1 }, { source: "statistics", state: "skipped", reason: "not_ready" }]);
  const line = el.scanCoverageLine();
  assert.ok(line.includes("Check: 1 of 3 sources") && line.includes("Dashboards, Long-term statistics") && line.includes("data-cov-details") && line.includes('class="tile warn"'));
  const card = el.scanCoverageCard();
  assert.ok(card.indexOf("Long-term statistics") < card.indexOf("Registry") && card.indexOf("Registry") < card.indexOf(">Apps<"), "gaps first, absent last");
  assert.ok(card.includes("3 read, 1 not") && card.includes("Not present") && card.includes("No Supervisor"));
  el.data.meta.coverage = undefined;
  assert.equal(el.scanCoverageLine(), ""); assert.equal(el.scanCoverageCard(), "");
  assert.equal(el.endedSourceLabel({ rule_id: "dashboard.missing_entity" }), "Source not read: Dashboards");
  assert.equal(el.endedSourceLabel({ rule_id: "entity.state_unavailable" }), "not checked");
});

test("the info page lists the phases of the last scan, longest first, and the refresh of the storage page asks the server for a fresh walk", async () => {
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, scan_timing: { entities: 0.4, automations: 2.26, analysis: 1.0, strange_phase: 0.1 } } };
  const html = el.scanTimingCard();
  assert.ok(html.indexOf("Automations, scripts and scenes") < html.indexOf("Evaluating the findings") && html.indexOf("Evaluating the findings") < html.indexOf("Reading entities"), "longest first");
  assert.ok(html.includes("2.3 s") && html.includes("3.8 s in total") && html.includes("strange_phase"), "rounded, summed, an unknown phase by its name");
  el.data.meta.scan_timing = undefined;
  assert.equal(el.scanTimingCard(), "");
  const sent = [];
  el._hass.callWS = async msg => { sent.push(msg); return { read_at: "2026-10-12T20:00:00+00:00" }; };
  await el.sysLoad("storage");
  await el.sysLoad("storage", true);
  const usage = sent.filter(m => m.type === "ha_housekeeper/system_usage");
  assert.equal(usage[0].fresh, undefined); assert.equal(usage[0].quick, true); assert.equal(usage.at(-1).fresh, true);
  sent.length = 0;
  el._hass.callWS = async msg => { sent.push(msg); return { read_at: "2026-10-12T20:00:00+00:00", stale: msg.quick === true }; };
  await el.sysLoad("storage");
  assert.deepEqual(sent.map(m => m.quick), [true, undefined], "kept sizes that are due are asked for once more");
  assert.equal(el.sysState("storage").at, "2026-10-12T20:00:00+00:00", "the page shows when the sizes were read");
});

test("the info page explains Housekeeper's own HACS update state and links to its repository", () => {
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, version: "1.5.1", hacs_available: true, hacs_housekeeper: { id: "123", installed_version: "33ccdad", installed_kind: "commit", available_version: "1.6.0", pending_update: false, last_fetched: "2026-10-14T10:30:00+00:00" } } };
  let html = el.housekeeperUpdateCard();
  assert.ok(html.includes("HACS is still tracking a commit") && html.includes("Redownload") && html.includes('data-ha-path="/hacs/repository/123"'));
  assert.ok(html.includes("33ccdad") && html.includes("1.6.0"));

  el.data.meta.hacs_housekeeper = { id: "123", installed_version: "v1.6.0", installed_kind: "release", available_version: "v1.6.0", pending_update: false };
  el.data.meta.version = "1.6.0";
  html = el.housekeeperUpdateCard();
  assert.ok(html.includes("Up to date") && html.includes('class="tile ok"'));

  el.data.meta.version = "1.5.1";
  el.data.meta.hacs_housekeeper = { id: "123", installed_version: "1.5.1", installed_kind: "release", available_version: "v1.6.0", pending_update: false };
  assert.ok(el.housekeeperUpdateCard().includes("Update available"), "the versions reveal an update even when HACS did not set its pending flag");

  el.data.meta.hacs_housekeeper = null;
  assert.ok(el.housekeeperUpdateCard().includes("Not managed by HACS"));
  el.data.meta.hacs_available = false;
  assert.ok(el.housekeeperUpdateCard().includes("HACS not available"));
});

test("the open menu list of a narrow window scrolls instead of outgrowing the sticky bar", () => {
  const { el } = panel("en");
  assert.match(el.styles(), /\.top\.open \.topnav\{display:flex;max-height:[^}]*overflow-y:auto/);
});

test("a top bar that does not fit changes into the menu button instead of being cut off, and goes back once it fits", () => {
  const { el } = panel("en");
  el.navCompact = true;
  assert.ok(el.topbar().includes('class="top compact"'), "the state survives a render");
  el.navCompact = false;
  assert.ok(el.topbar().includes('class="top"'));
  const classes = new Set();
  const rect = right => ({ getBoundingClientRect: () => ({ right }) });
  const bar = (navRight, endRight) => {
    const end = rect(endRight), nav = { ...rect(navRight), scrollWidth: navRight, clientWidth: navRight, querySelector: () => end };
    const top = { classList: { remove: c => classes.delete(c), add: c => classes.add(c) }, querySelector: () => nav };
    return { querySelector: () => top };
  };
  el.fitNav(bar(900, 1400));
  assert.ok(classes.has("compact") && el.navCompact === true, "the last item sticks out: compact");
  el.fitNav(bar(1400, 1400));
  assert.ok(!classes.has("compact") && el.navCompact === false, "it fits again: the full bar");
  el.fitNav({ querySelector: () => null });
});

test("the search finds pages, settings tabs and finding filters, puts the better matching block first, and opens them", () => {
  const { el } = panel("en");
  const known = { rule_id: "entity.state_unavailable", object_id: "sensor.spare", classification: "unavailable", confidence: 0.75, key: "k1", ignored: true, ignored_by: "user", ignore_info: { kind: "keep", reason: "Spare" } };
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "entity", object_id: "sensor.u", name: "U", status: "unavailable" }], meta: { ...DATA.meta, status_counts: { active: 2, unavailable: 4 } }, findings: [...DATA.findings, known] };
  const kinds = query => { el.quickQuery = query; return el.quickEntries().map(e => `${e.kind}:${e.label || e.item?.object_id}`); };
  assert.equal(kinds("k").length, 0, "one letter does not search");
  const known1 = kinds("known");
  assert.equal(known1[0], "filter:Findings: Fine as is", "a filter that matches best comes first");
  assert.ok(kinds("battery").includes("page:Batteries"), "a page by its name");
  assert.ok(kinds("backup").includes("page:Maintenance"), "a page by a keyword");
  assert.ok(kinds("dunkel").includes("page:Appearance") && kinds("dark").includes("page:Appearance"), "keywords in both languages");
  assert.ok(kinds("unavailable").includes("filter:Inventory: Unavailable"), "an object status with its count");
  assert.equal(kinds("bekannt").filter(x => x.startsWith("filter")).length, 1, "German words for a state");
  // opening
  el.quickQuery = "known"; el.quickOpen = true;
  const html = el.quickSearchBox();
  assert.ok(html.includes('class="grp"') && html.includes("Filters") && html.includes("data-quick-entry=\"0\""));
  el.findingFilter = "unused"; el.lvState("findings", "impact", "desc").q = "old";
  el.quickGo(el.quickEntries()[0]);
  assert.equal(el.view, "findingsNav"); assert.equal(el.findingStatus, "known");
  assert.equal(`${el.findingFilter}|${el.lv.findings.q}`, "|", "the filter from the search starts without what was kept before"); assert.equal(el.quickQuery, ""); assert.equal(el.quickOpen, false);
  el.quickQuery = "appearance"; el.quickGo(el.quickEntries().find(e => e.settingsTab === "look"));
  assert.equal(el.view, "settings"); assert.equal(el.settingsTab, "look");
  el.quickQuery = "unavailable"; el.quickGo(el.quickEntries().find(e => e.objectStatus === "unavailable"));
  assert.equal(el.view, "inventory"); assert.equal(el.statusFilter, "unavailable");
  const bar = el.topbar();
  assert.ok(bar.includes('aria-label="Settings"') && bar.includes("nav iconly") && !bar.includes('data-view="overview" ><ha-icon') , "settings is the gear");
  assert.ok(bar.includes('class="brand') && bar.includes("brandtext") && !bar.includes('class="nav  active" data-view="overview"') && !bar.includes('class="nav " data-view="overview"'), "the brand carries the overview");
});

test("the bar shows what the scan counted for the security and runs views, and nothing for one it could not read", () => {
  const { el } = panel("en");
  el.data = { ...el.data, meta: { ...el.data.meta, view_counts: { exposure: 2, secrets: 3, runs: 4 } } };
  const bar = el.topbar();
  const num = view => (bar.match(new RegExp(`data-view="${view}"[^>]*>.*?(?:<em[^>]*>(\\d+)</em>)?</button>`)) || [])[1];
  assert.equal(num("exposure"), "2"); assert.equal(num("secrets"), "3"); assert.equal(num("runs"), "4");
  assert.equal(num("dataflow"), undefined, "a view left out has no number");
  assert.equal(num("inventory"), undefined, "the stock has none");
});

test("\"Later (30 days)\" from the row menu snoozes the finding for 30 days in one click", async () => {
  const { el } = panel("en");
  const f = { key: "k1", rule_id: "automation.stale", object_id: "automation.a", ignored: false };
  const calls = [];
  el.data = { ...DATA, findings: [f] };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return {}; } };
  el.render = () => {}; el.reloadAfterDecision = async () => {};
  await el.quickLater("k1");
  assert.deepEqual(calls.map(c => [c.type, c.kind, c.days]), [["ha_housekeeper/ignore", "snooze", 30]]);
  assert.ok(f.ignored && f.ignore_info.kind === "snooze");
});

test("a finding row ends in an impact chip and a menu with the status; a hidden one offers the way back", () => {
  const { el } = panel("en");
  const f = { key: "k1", rule_id: "automation.stale", object_id: "automation.a", impact: "info" };
  assert.ok(el.impactChip("whenever").includes("Can wait") && el.impactChip("none") === "" && el.impactChip("info") === "");
  const menu = el.rowMenu(f);
  assert.ok(menu.includes('data-quick-later="k1"') && menu.includes('data-fix-open="k1"') && !menu.includes("data-auto-delete"), "deleting is a way of the Fix page, not a menu entry of its own");
  assert.ok(el.rowMenu({ ...f, ignored: true, ignored_by: "user" }).includes('data-ignore-value="0"'), "a finding hidden by its own status can be opened again");
  assert.equal(el.rowDecide(f), "");
  assert.ok(el.rowMenu({ key: "k2", rule_id: "entity.possible_duplicate", object_id: "sensor.a_2", affected_object: "sensor.a" }).includes('data-object="entity:sensor.a"'), "a duplicate row opens its working twin from the menu");
});

test("an integration outage is a reason of its own, with a tile and a filter of the list bar", () => {
  const { el } = panel("en");
  const f = (rule, id, classification) => ({ rule_id: rule, object_id: id, classification, confidence: 0.9, key: `${rule}|${id}`, ignored: false, evidence: [], impact: "medium" });
  el.data = { ...DATA, objects: [], causes: [], findings: [f("config_entry.not_loaded", "e1", "problem"), f("entity.state_missing", "sensor.a", "orphaned")] };
  assert.equal(el.findingReason(el.data.findings[0]), "outage");
  assert.equal(el.findingReason(el.data.findings[1]), "orphaned");
  const html = el.findingsView();
  assert.ok(html.includes("Outage") && html.includes("Objects with findings") && !html.includes("All reasons"), "the reason is set by the tiles only");
  assert.ok(!html.includes('data-lf="findings|fresh"'), "new and in work are chips of the status row, not a filter of the list bar");
  el.findingFilter = "outage";
  assert.equal(el.visibleFindings().map(x => x.object_id).join(), "e1");
  el.findingFilter = "";
  el.visit = { at: "2026-10-10T00:00:00+00:00", state: {} };
  el.data.findings[1].first_seen_at = "2026-10-01T00:00:00+00:00";
  el.data.findings[0].first_seen_at = "2026-10-15T00:00:00+00:00";
  el.findingStatus = "new";
  assert.ok(el.findingsView().includes('data-fstatus="new"'), "the chip appears while there is something new");
  assert.equal(el.visibleFindings().map(x => x.object_id).join(), "e1");
});

test("the finding of an outage is the head of its integration, with a filter too, and a row of its own in the flat list", () => {
  const { el } = panel("en");
  const own = { rule_id: "config_entry.not_loaded", object_id: "e1", classification: "problem", confidence: 0.9, key: "config_entry.not_loaded|e1", ignored: false, evidence: [], impact: "medium", cause_id: "integration_down:e1" };
  const c = { id: "integration_down:e1", kind: "integration_down", object_type: "config_entry", object_id: "e1", name: "Hue", finding_key: own.key, follower_count: 0, total_followers: 0, child_ids: [], consumers: {}, impact: "medium", parent_id: null };
  el.data = { ...DATA, objects: [], causes: [c], findings: [own] };
  assert.equal((el.findingsView().match(/data-fsel="config_entry.not_loaded\|e1"/g) || []).length, 1, "the head of its integration in the grouped list selects its own finding");
  el.findingFilter = "outage";
  assert.equal((el.findingsView().match(/data-fsel="config_entry.not_loaded\|e1"/g) || []).length, 1, "and under a filter too");
  el.showFollowers = true;
  assert.equal((el.findingsView().match(/data-fsel="config_entry.not_loaded\|e1"/g) || []).length, 1, "a row of its own in the flat list");
});

test("object lists share one table: device entities, integration entries, reminders and backups sort, filter and show the state", () => {
  const { el } = panel("en");
  el.data = { ...DATA, reminders: [{ id: "r1", name: "Filter", interval_days: 30, last_done: "", history: [], due: "2026-11-01", days_left: 5, state: "soon", note: "" }] };
  const html = el.objectTable("t-objs", [
    { key: "entity:light.a", type: "entity", name: "A", sub: "light.a", tone: "ok", state: "active", stateLabel: "Active", pill: "<b>ok</b>", value: "on" },
    { key: "entity:light.b", type: "entity", name: "B", sub: "light.b", tone: "red", state: "unavailable", stateLabel: "Unavailable", pill: "<b>bad</b>", value: "" },
  ], { min: 1, extras: [{ key: "value", label: "objColState", get: r => r.value, cell: r => r.value }] });
  assert.ok(html.includes('data-object="entity:light.a"') && html.includes('data-lf="t-objs|state"') && html.includes("<table") && !html.includes("mdi:chevron-right"));
  const rem = el.remindersCard();
  assert.ok(rem.includes('data-lsort="reminders|due') && rem.includes('data-rem-open="r1"') && rem.includes('data-lf="reminders|state"'));
  assert.ok(el.bhBackups([{ date: "2026-10-01T10:00:00+00:00", size: 1000, agents: ["backup.local"], protected: true }]).includes('data-lsort="bhbackups|size'));
  assert.deepEqual([true, false, null, undefined].map(automatic => el.bhKind({ automatic })), ["auto", "manual", "other", "other"], "a backup without the flag is from another tool, not a manual one");
  assert.deepEqual(["hassio.local", "backup.local", "hassio.Backup", "google_drive.me_gmail_com", "cloud.cloud", "foo_bar.x"].map(id => el.bhAgent(id).label), ["Local", "Local", "Network storage: Backup", "Google Drive", "Nabu Casa", "Foo bar"], "targets are named, accounts left out");
  assert.ok(el.bhAgent("hassio.local").local && !el.bhAgent("hassio.Backup").local);
  assert.ok(rem.includes('data-rem-row="r1"') && rem.includes('tabindex="0"'), "the row opens the history");
  assert.ok(rem.includes('data-lf-set="reminders|state|soon"') && rem.includes('data-lf-set="reminders||"'), "the key figures set the state filter");
  assert.ok(rem.includes('data-exp-fmt="reminders|csv"') && !rem.includes("data-export-list") && el._exporters.reminders.rows()[0][0] === "Filter", "the list exports to CSV");
});

test("an object table can carry a row menu, put the problems on top and mark them at the edge", () => {
  const { el } = panel("en");
  const rows = [
    { key: "config_entry:a", type: "config_entry", name: "Alpha", sub: "", tone: "ok", state: "active", stateLabel: "Active", pill: "<b>ok</b>" },
    { key: "config_entry:z", type: "config_entry", name: "Zeta", sub: "", tone: "red", state: "problem", stateLabel: "Problem", pill: "<b>bad</b>" },
  ];
  const html = el.objectTable("t-menu", rows, { min: 1, sort: "status", stripe: true, statusFirst: true, menu: r => [["mdi:open-in-new", "polOpenObject", `data-object="${r.key}"`]] });
  assert.ok(html.indexOf("Zeta") < html.indexOf("Alpha"), "the problem row comes first");
  assert.ok(html.includes('data-rowtone="red"') && (html.match(/class="rowmenu"/g) || []).length === 2, "a stripe on the red row, a menu on each");
  assert.ok(!el.objectTable("t-nomenu", rows, { min: 1 }).includes('class="rowmenu"'), "without the option the table stays as it was");
  assert.equal(el.objectRowMenu({ key: "entity:light.nowhere" }).length, 0, "a row of an object that is not known has no menu");
  const menu = el.rowMenuHtml([["mdi:text-box-outline", "updNotes", 'href="https://example.org/n"'], null, ["mdi:delete-outline", "deletePlan", 'data-plan-delete="p1"']]);
  assert.ok(menu.includes('<a class="menuitem" href="https://example.org/n" target="_blank" rel="noopener noreferrer">') && menu.includes("menusep") && menu.includes('data-plan-delete="p1"'), "a link entry, a line, a button entry");
});

test("the changes page counts what a filter shows, says so, and lists objects as tables", () => {
  const { el, shadow } = panel("en");
  el.view = "changes";
  el.compare = COMPARE;
  el.render();
  assert.ok(shadow.innerHTML.includes("Search and filter apply to all sections."));
  assert.ok(shadow.innerHTML.includes("<table"), "table");
  assert.ok(!shadow.innerHTML.includes('style="margin'), "inline");
  el.lvState("changes", "", "asc").q = "gone";
  el.openFolds = {};
  el.changesCat = "removedObjects";
  el.render();
  assert.ok(shadow.innerHTML.includes("1 of 1") && shadow.innerHTML.includes("of 1"), "the sections show how many of all");
});

test("the inventory is the shared list: origin only for integrations, core and custom under integration, helper columns, selection and compact rows", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [
    ...DATA.objects,
    { object_type: "config_entry", object_id: "E1", name: "Core", domain: "hue", custom: false, status: "active", entity_count: 2 },
    { object_type: "config_entry", object_id: "E2", name: "Cust", domain: "hacs", custom: true, integration_version: "2.0", status: "active", entity_count: 5 },
    { object_type: "entity", object_id: "input_boolean.h", name: "H", platform: "input_boolean", status: "active" },
  ] };
  el.view = "inventory"; el._colOpen = "inventory:filter"; el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes('data-lf-chip="inventory|type"') && !html.includes('data-lf-chip="inventory|origin"'), "no origin filter without the integration type");
  assert.ok(html.includes('data-inv-filter="config_entry||custom"') && html.includes("of which custom") && html.includes("data-inv-sel-page"), "sub rows under integration, selection always there");
  assert.ok(html.includes('data-dense="inventory"') && html.includes('data-lsort="inventory|reason|asc"'));
  el.typeFilter = "config_entry"; el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes('data-lf-chip="inventory|origin"') && html.includes('data-lsort="inventory|version|asc"'));
  el.typeFilter = "helper"; el.render();
  html = shadow.innerHTML;
  assert.ok(html.includes('data-lf-chip="inventory|idle"') && html.includes('data-lsort="inventory|usedByCol|desc"') && !html.includes('data-lf-chip="inventory|origin"'));
});

test("the inventory takes several statuses, labels and helper gaps at once, and the type stays a single choice", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [], edges: [], objects: [
    { object_type: "entity", object_id: "sensor.a", name: "A", platform: "x", status: "broken", labels: ["heat"] },
    { object_type: "entity", object_id: "sensor.b", name: "B", platform: "x", status: "warning", labels: ["power"] },
    { object_type: "entity", object_id: "sensor.c", name: "C", platform: "x", status: "active", labels: ["heat", "power"] },
  ] };
  el.render = () => {};
  el.lv = {}; el.invState();
  el.lfToggle("inventory", "status", "broken", true); el.lfToggle("inventory", "status", "warning", true);
  assert.equal(JSON.stringify(el.filtered().map(o => o.object_id).sort()), '["sensor.a","sensor.b"]');
  el.lfToggle("inventory", "label", "heat", true); el.lfToggle("inventory", "label", "power", true);
  assert.equal(JSON.stringify(el.filtered().map(o => o.object_id).sort()), '["sensor.a","sensor.b"]', "any of the labels, and any of the statuses");
  el.lfToggle("inventory", "status", "broken", true); el.lfToggle("inventory", "status", "warning", true);
  assert.equal(el.filtered().length, 3);
  assert.equal(el.statusFilter, "");
  el.statusFilter = "broken";
  assert.equal(el.statusFilter, "broken", "a jump sets one status, as before");
});

test("the journal of plans takes several states at once and counts the hits", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  el.view = "journal";
  const at = new Date().toISOString();
  const plan = (id, status) => ({ plan_id: id, created_at: at, status, summary: { total: 1, ok: 1, review: 0, blocked: 0 } });
  el.journal = [plan("a", "dry_run"), plan("b", "dry_run"), plan("c", "aborted"), plan("d", "dry_run"), plan("e", "aborted"), plan("f", "partial")];
  el._colOpen = "journal:filter";
  el.render();
  assert.ok(shadow.innerHTML.includes('data-lf-chip="journal|status"') && shadow.innerHTML.includes("data-multi"));
  el.lfToggle("journal", "status", "dry_run", true); el.lfToggle("journal", "status", "aborted", true);
  el.render();
  assert.equal(JSON.stringify(el.lv.journal.f.status), '["dry_run","aborted"]');
  assert.ok(shadow.innerHTML.includes("5 matches"));
  assert.ok(!shadow.innerHTML.includes('data-plan-open="f"'), "the plan in another state is out");
});

test("the mark form offers a time window and the mark line says when it applies", () => {
  const { el } = panel("en");
  const window = { mode: "time", from: "21:00", to: "06:00" };
  assert.ok(el.markLine({ kind: "expected_offline", window, grace: 30 }).includes("21:00–06:00, then 30 min grace"));
  assert.ok(el.markLine({ kind: "expected_offline", window: { mode: "sun" }, grace: 0 }).includes("in the dark"));
  const form = f => el.markFormHtml({ kind: "expected_offline", reason: "", target: "", days: 0, wmode: "", from: "21:00", to: "06:00", grace: 30, ...f }, "config_entry:x");
  assert.ok(!form({}).includes("data-mark-from"), "no window, no clock fields");
  assert.ok(form({ wmode: "time" }).includes("data-mark-from") && form({ wmode: "time" }).includes("data-mark-grace"));
  assert.ok(!form({ wmode: "sun" }).includes("data-mark-from") && form({ wmode: "sun" }).includes("data-mark-grace"));
  assert.ok(!form({ kind: "keep", wmode: "sun" }).includes("data-mark-wmode"), "keep has no window");
});

test("the mark form warns when the sun entity is missing", () => {
  const { el } = panel("en");
  const form = states => { el._hass = { states }; return el.markFormHtml({ kind: "expected_offline", reason: "", target: "", days: 0, wmode: "sun", from: "21:00", to: "06:00", grace: 30 }, "config_entry:x"); };
  assert.ok(form({}).includes("sun.sun"), "no sun.sun: the form says so");
  assert.ok(!form({ "sun.sun": { state: "below_horizon" } }).includes('role="alert"'));
});

test("the delete button of a list row is the bin only, with the name as tooltip, and says why it is disabled", () => {
  const { el } = panel("en");
  const on = el.deleteButton('data-x="1"', "Delete");
  assert.ok(on.includes('data-x="1"') && on.includes('title="Delete"') && on.includes('aria-label="Delete"') && on.includes("mdi:delete-outline") && !on.includes(">Delete<"));
  const off = el.deleteButton('data-x="1"', "Delete", { why: "In use" });
  assert.ok(off.includes("disabled") && off.includes('title="In use"') && !off.includes('data-x="1"'), "no action while disabled");
});

test("an outdated preview is marked and renewed; a reopened one is checked before it is confirmed", async () => {
  const { el } = panel("en");
  const old = { plan_id: "o1", created_at: new Date(Date.now() - 25 * 3600e3).toISOString(), status: "dry_run", executed: false, actions: [{ kind: "disable_entity", object_id: "sensor.a", name: "A", verdict: "ok", executable: true, reasons: [], used_by: [] }], summary: { total: 1, ok: 1 } };
  assert.ok(el.planStale(old) && !el.planStale({ ...old, created_at: new Date().toISOString() }) && !el.planStale({ ...old, status: "verified" }));
  assert.ok(el.planCard(old).includes("data-plan-renew") && !el.planCard(old).includes("data-plan-confirm"));
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg.type.split("/")[1]); return msg.type.endsWith("plan_check") ? { current: false, changed: [{ object_id: "sensor.a" }] } : {}; } };
  el.plan = { ...old, plan_id: "o2", created_at: new Date().toISOString() };
  el.reopenedPlanId = "o2";
  await el.confirmAndRun();
  assert.ok(calls.includes("plan_check") && !calls.includes("plan_confirm"));
  assert.equal(el.planChanges.length, 1);
});

test("a quiet outage (info, low) stays off the overview counts and the line says how long Housekeeper still waits", () => {
  const { el } = panel("en");
  const meta = { ...DATA.meta, outage_info_minutes: 15, outage_low_hours: 1, outage_medium_hours: 24, outage_high_hours: 168 };
  const quiet = { rule_id: "entity.state_unavailable", impact: "low", key: "k1", object_id: "sensor.a", classification: "unavailable", confidence: 0.75, first_detected_at: new Date(Date.now() - 2 * 3600000).toISOString() };
  const loud = { ...quiet, key: "k2", object_id: "sensor.b", impact: "medium" };
  const other = { rule_id: "automation.unused", impact: "low", key: "k3", object_id: "automation.x", classification: "unused", confidence: 0.7 };
  el.data = { ...DATA, meta, findings: [quiet, loud, other], causes: [] };
  assert.equal(el.isQuiet(quiet), true);
  assert.equal(el.isQuiet(loud), false);
  assert.equal(el.isQuiet(other), false, "only the findings of an outage are quiet");
  assert.equal(el.quietCount(), 1);
  const line = el.outageLineOf({ ...quiet, urgency: "whenever", watching: true, watch_until: new Date(Date.now() + 22 * 3600000).toISOString() });
  assert.ok(line.includes("for 2 h") && line.includes("Housekeeper waits until"), line);
});

test("the watch lists an object that is a finding like the findings list does, and the others with a mark button", () => {
  const { el } = panel("en");
  const object = { object_type: "entity", object_id: "light.a", name: "Hall lamp", status: "unavailable" };
  const finding = { rule_id: "entity.state_unavailable", classification: "unavailable", key: "entity.state_unavailable|light.a|", object_id: "light.a", confidence: 0.75, impact: "medium" };
  el.data = { ...DATA, objects: [object, { object_type: "entity", object_id: "light.b", name: "Porch", status: "unknown" }], edges: [], findings: [finding] };
  const html = el.watchRows(["entity:light.a", "entity:light.b"], "warn");
  assert.ok(html.includes("data-quick-later=") && !html.includes("data-fsel=") && html.includes('data-watch-mark="entity:light.b"'));
  assert.equal(html.includes('data-watch-mark="entity:light.a"'), false, "the menu of a finding row reaches the note through “Decide …”, like the selection bar");
  const past = el.watchRows(["entity:light.a"], "mute", true);
  assert.ok(past.includes("Disturbed again now") && !past.includes("data-decide-open"), "a group about the past shows no finding row, only a note");
});

test("an entity that fails regularly gets a hint with a mark prepared for the time it falls out; a dismissed one stays quiet", () => {
  const { el } = panel("en");
  const object = { object_type: "entity", object_id: "sensor.inverter", name: "Inverter", status: "unavailable" };
  const finding = { rule_id: "entity.state_unavailable", classification: "unavailable", key: "entity.state_unavailable|sensor.inverter|", object_id: "sensor.inverter", confidence: 0.75, impact: "low" };
  el.data = { ...DATA, objects: [object], edges: [], findings: [finding] };
  el.reliability = { available: true, window_days: 7, unstable: { entities: { "sensor.inverter": { level: "unstable", episodes: 9, per_day: 1.3, total_seconds: 5400, mean_seconds: 600, pattern_hour: 22 } } } };
  assert.ok(el.oftenChip(finding).includes("between 22:00 and 00:00"), el.oftenChip(finding));
  assert.equal(el.oftenRows(object).length, 1);
  const window = el.oftenWindow({ pattern_hour: 22 });
  assert.equal(`${window.from}-${window.to}`, "22:00-00:00");
  el.openOftenMark("entity:sensor.inverter");
  assert.equal(el.markForm.kind, "expected_offline");
  assert.equal(el.markForm.wmode, "time");
  assert.equal(el.markForm.days, 90);
  assert.equal(el.markForm.from, "22:00");
  el.markForm = null;
  el.skipOften("entity:sensor.inverter");
  assert.equal(el.oftenChip(finding), "");
  assert.equal(el.oftenRows(object).length, 0);
});

test("the suggestions do not fail for an unstable entity that has no device", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.solo", name: "solo", status: "unknown" }], edges: [], findings: [{ rule_id: "entity.state_unknown", classification: "unknown", key: "u|solo", object_id: "sensor.solo", confidence: 0.75, impact: "low", ignored: false }] };
  el.reliability = { available: true, window_days: 7, unstable: { entities: { "sensor.solo": { level: "unstable", episodes: 7, per_day: 1, total_seconds: 9000, mean_seconds: 1200, pattern_hour: 23 } } } };
  assert.equal(el.oftenSuggestions().map(s => s.key).join(), "entity:sensor.solo");
});

test("the suggestions gather the entities of a device that fail together; the mark goes on each of them, the rest stays watched", async () => {
  const { el } = panel("en");
  const ent = id => ({ object_type: "entity", object_id: id, name: id, status: "unknown", device_id: "tv" });
  const f = id => ({ rule_id: "entity.state_unknown", classification: "unknown", key: `u|${id}`, object_id: id, confidence: 0.75, impact: "low", ignored: false });
  const ids = ["sensor.a", "sensor.b", "sensor.c"];
  el.data = { ...DATA, objects: [...ids.map(ent), { ...ent("sensor.d"), status: "active" }, { object_type: "device", object_id: "tv", name: "TV", status: "active" }], edges: [], findings: ids.map(f) };
  const info = { level: "unstable", episodes: 7, per_day: 1, total_seconds: 9000, mean_seconds: 1200, pattern_hour: 23 };
  el.reliability = { available: true, window_days: 7, unstable: { entities: Object.fromEntries(ids.map(id => [id, info])) } };
  const items = el.oftenSuggestions();
  assert.equal(items.map(s => `${s.key}:${s.hides}`).join(), "group:tv:3");
  el.folds = { ...(el.folds || {}), often: true };
  const card = el.oftenCard();
  assert.ok(card.includes('data-often-sel="group:tv"') && card.includes("data-often-page") && !card.includes("data-often-picked"), "a box per row, one for the page, no action before a pick");
  el.oftenSel = new Set(["group:tv"]);
  assert.ok(el.oftenCard().includes("data-often-picked"), "the action comes with the first pick");
  assert.ok(card.includes('class="menuitem" data-often-take="group:tv"') && card.includes('class="menuitem" data-often-skip="group:tv"'), "one row alone through its menu");
  assert.ok(card.includes("TV: 3 entities") && card.includes("the other entity stays watched") && card.includes('data-object="device:tv"'), card);
  assert.ok(el.oftenFindings(1) === "1 finding" && el.oftenFindings(3) === "3 findings", "singular and plural");
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type === "ha_housekeeper/inventory" ? { ...DATA, findings: [], causes: [] } : {}; } };
  el.render = () => {};
  await el.takeOften(["group:tv"]);
  const sets = calls.filter(c => c.type === "ha_housekeeper/mark_set");
  assert.equal(sets.map(c => `${c.object_type}:${c.object_id}`).join(), "entity:sensor.a,entity:sensor.b,entity:sensor.c");
  assert.equal(`${sets[0].kind}:${sets[0].days}:${sets[0].window.from}`, "expected_offline:90:23:00");
});

test("a newer scan found in the background reloads the panel; the same scan or a running one does not", async () => {
  let status = { running: false, scanned_at: DATA.meta.scanned_at };
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => status };
  let loads = 0;
  el.load = async () => { loads += 1; };
  await el.checkNewScan();
  assert.equal(loads, 0, "same scan");
  status = { running: true, scanned_at: "2026-10-07T16:00:00+00:00" };
  await el.checkNewScan();
  assert.equal(loads, 0, "a scan that is still running");
  status = { running: false, scanned_at: "2026-10-07T16:00:00+00:00" };
  await el.checkNewScan();
  assert.equal(loads, 1, "a newer scan");
});

test("a new plan opens on its own page, and closing it returns to the page it came from", () => {
  const { el, shadow } = panel("en");
  el.data = DATA; el.journal = []; el.view = "cleanup";
  const plan = { plan_id: "pn", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 1, ok: 1, review: 0, blocked: 0 },
    actions: [{ kind: "disable_entity", object_id: "sensor.a", name: "A", verdict: "ok", executable: true, reasons: [], used_by: [] }] };
  el.openNewPlan(plan);
  el.render();
  assert.equal(el.view, "plan");
  assert.ok(shadow.innerHTML.includes("data-plan-card") && shadow.innerHTML.includes('data-action="view-back"'));
  assert.ok(shadow.innerHTML.includes("data-plan-close"));
  el.leavePlan();
  assert.equal(el.view, "cleanup");
  assert.equal(el.plan, null);
  assert.ok(!shadow.innerHTML.includes("data-plan-card"));
});

test("an open request for a new login is a pinned row of the to-do card", () => {
  const { el } = panel("de");
  el.ensureSysLight = el.ensureGoals = el.ensurePolicies = () => {};
  el.staleScan = () => null;
  el.causeList = () => [{ kind: "integration_down", object_id: "e1", follower_count: 14, impact: "medium" }];
  const finding = (id) => ({ rule_id: "config_entry.reauth", object_id: id, classification: "problem", ignored: false });
  el.data = { ...DATA, monitor: [], quarantine: [], findings: [finding("e1")], objects: [{ object_type: "config_entry", object_id: "e1", name: "Tibber" }] };
  el.findObject = key => (key === "config_entry:e1" ? { name: "Tibber" } : null);
  const row = el.todoItems().find(i => i.key === "reauth");
  assert.equal(row.text, "Anmeldung nötig: Tibber");
  assert.equal(row.hintText, el.t("secSumReauthSub"), "the follow-ups are not named: the jump does not show them");
  assert.equal(row.filter, "config_entry.reauth");
  el.data = { ...el.data, findings: [finding("e1"), finding("e2")] };
  assert.equal(el.todoItems().find(i => i.key === "reauth").text, "Anmeldung nötig: 2 Integrationen");
});

test("the components page lists what Home Assistant still waits for as information", () => {
  const { el } = panel("de");
  el.sysState("flows").data = { flows: [
    { flow_id: "a", domain: "hue", name: "Hue Bridge", source: "zeroconf", kind: "discovered" },
    { flow_id: "b", domain: "fritz", name: "Fritz!Box", source: "reconfigure", kind: "reconfigure" },
  ] };
  const html = el.openFlowsFold();
  assert.ok(html.includes("Offen in Home Assistant") && html.includes("1 gefundene Geräte") && html.includes("1 Neukonfiguration"));
  el.folds = { open_flows: true };
  assert.ok(el.openFlowsFold().includes("Hue Bridge") && el.openFlowsFold().includes("Gefunden über zeroconf"));
  el.sysState("flows").data = { flows: [] };
  assert.equal(el.openFlowsFold(), "");
});

test("an integration with too few entities for a shared outage says so instead of showing zero", () => {
  const { el } = panel("en");
  el.data = DATA; el.view = "reliability"; el._relRequested = 7;
  el.reliability = { ...RELIABILITY, thresholds: { shared_min_entities: 3 }, entries: [{ ...RELIABILITY.entries[1], entry_id: "s1", title: "Tiny", entities: 2, shared_outages: 0 }] };
  const html = el.reliabilityView();
  assert.ok(html.includes("too small") && html.includes("Shared outages need at least 3 entities."));
});

test("the database tab shows size, growth, retention and purge as tiles and keeps notes for what is unknown", () => {
  const { el } = panel("en");
  el.data = DATA; el._dbRequested = true;
  el.dbHealth = { ...DBH, keep_days: 10, auto_purge: false };
  let html = el.dbCard();
  assert.ok(html.includes("Size") && html.includes("11 GB") && html.includes("WAL 3 GB") && html.includes("Growth per day") && html.includes("+80 MB") && html.includes("0.7 % of the size a day") && html.includes("10 days") && html.includes("Purge automatically") && html.includes("Off"));
  assert.ok(html.includes("Automatic purging is off") && html.includes("2 gaps from restarts (normal)"), "the sentences stay as notes");
  assert.ok(html.includes('data-exp-menu="recdb"'), "the export button is there on the first render");
  el.dbHealth = { ...DBH, computed_at: Date.now() / 1000 - 600, age_seconds: 600 };
  assert.equal((el.dbCard().match(/As of/g) || []).length, 1, "an older result has one time only, in the bar");
  el.dbHealth = { ...DBH, integrity: { state: "damaged", at: "2026-10-01T10:00:00+00:00" } };
  html = el.dbCard();
  assert.ok(html.includes("Integrity") && html.includes("Damaged") && html.includes("data-db-check"), "the check is a tile, its button in the page bar");
  el.dbHealth = { ...DBH, growth: { known: true, per_day: -50 * 1024 ** 2 } };
  assert.ok(el.dbCard().includes("−50 MB"), "a database that shrank shows minus, not +0 B");
  el.dbHealth = { ...DBH, supported: false, dialect: "mysql", db_bytes: null, growth: { known: false } };
  html = el.dbCard();
  assert.ok(!html.includes("Growth per day") && html.includes("Size not measurable (database: MariaDB/MySQL)") && html.includes("Growth is being observed"));
  el.dbHealth = { ...DBH, dialect: "mysql", estimated: true, db_bytes: 11 * 1024 ** 3, wal_bytes: null, findings: [] };
  html = el.dbCard();
  assert.ok(html.includes("11 GB") && html.includes("estimated (MariaDB/MySQL)") && !html.includes("WAL"), "a server database has a size but no WAL file");
  el.dbHealth = { ...el.dbHealth, tables: [{ name: "states", bytes: 8 * 1024 ** 3 }], tables_total: 3 };
  html = el.dbCard();
  assert.ok(html.includes("Largest tables") && html.includes("states") && html.includes("73 %") && html.includes("2 more tables"));
});

test("a series named in a database finding opens its entity on the page and stays plain text in the export", () => {
  const { el } = panel("en");
  el.findObject = key => (key === "entity:sensor.a" ? { object_type: "entity" } : null);
  const f = { kind: "duplicates", level: "problem", groups: 2, capped: false, series: [{ statistic_id: "sensor.a", name: "Energy" }, { statistic_id: "sensor.gone", name: "Gone" }] };
  assert.ok(el.dbFindingRow(f).includes('data-object="entity:sensor.a"') && !el.dbFindingRow(f).includes("entity:sensor.gone"));
  assert.ok(!el.dbFindingText(f).includes("<button"));
});

test("while the full database check runs, the page looks again quietly and only while the Recorder is open", async () => {
  const queue = [];
  const { el } = panel("en", { setTimeout: fn => { queue.push(fn); return 0; } });
  let calls = 0;
  el._hass = { language: "en", callWS: async () => { calls += 1; return { ...DBH, integrity: { running: true } }; } };
  let loading = false;
  el.render = () => { loading ||= el.dbLoading; };
  el.view = "overview";
  await el.loadDbHealth(false, true);
  assert.equal(queue.length, 1);
  loading = false;
  queue.shift()();
  assert.equal(calls, 1, "elsewhere the timer only waits");
  el.view = "recorder";
  await queue.shift()();
  assert.equal(calls, 2); assert.ok(!loading, "no flash of reading");
});

test("a database finding of a kind the panel does not know shows its name and level, and the export lists the figures", () => {
  const { el } = panel("en");
  const row = el.dbFindingRow({ kind: "future_kind", level: "hint" });
  assert.ok(row.includes("future_kind") && row.includes("Hint") && !row.includes("What to do?"));
  el.dbExporter({ ...DBH, findings: [] });
  const facts = el._exporters.recdb.sections.find(sec => sec.name === "facts").rows().map(x => x[0]);
  assert.ok(facts.includes("Size: 11 GB (WAL 3 GB)") && facts.includes("2 gaps from restarts (normal)"));
});

test("every tab of Maintenance and the goals under Rules & goals can be found by search, and the goals tab says why it is empty", () => {
  const { el, shadow } = panel("en");
  const tabs = el.searchPages().filter(page => page.view === "maintenance" && page.viewTab).map(page => page.viewTab);
  assert.equal(tabs.join(","), "backup,updates,blueprints");
  assert.ok(el.searchPages().some(page => page.view === "policies" && page.viewTab === "goals"));
  assert.equal(el.t("mtNotes_1"), "1 note");
  el.goals = { goals: [], met: 0, missed: 0 }; el._goalsRequested = true; el.view = "policies"; el.viewTab = { policies: "goals" }; el.render();
  assert.ok(shadow.innerHTML.includes("There are no maintenance goals yet."));
  el.goals = null; el.goalsError = "boom"; el.render();
  assert.ok(shadow.innerHTML.includes("boom"));
});

test("the journal has tabs for plans and removed devices, shows a load error and points to older purges from tidy up", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [], notes: [] };
  el.journal = []; el._journalRequested = true; el.removed = [{ object_id: "d9", name: "Old hub", kind: "remove_device", group: "device", at: "2026-03-01T00:00:00+00:00", plan_id: "gone" }]; el.purges = [];
  el.view = "journal"; el.render();
  let html = shadow.innerHTML;
  assert.ok(html.includes('data-view-tab="journal|plans"') && html.includes('data-view-tab="journal|devices"') && !html.includes('data-view-tab="journal|purges"') && html.includes("data-journal-refresh"));
  el.viewTab = { journal: "devices" }; el.render();
  assert.ok(shadow.innerHTML.includes("Old hub") && !shadow.innerHTML.includes("Open plan"), "a plan that left the journal gets no button");
  el.journalError = "boom"; el.render();
  assert.ok(shadow.innerHTML.includes("boom") && !shadow.innerHTML.includes("Old hub"), "a failed load is shown, not mistaken for an empty journal");
  el.journalError = ""; el.purges = [{ at: "2026-10-01T10:00:00+00:00", removed: ["sensor.a"], skipped: [], states: false }];
  el.view = "cleanup"; el.viewTab = { cleanup: "stats" };
  assert.ok(el.cleanupView().includes('data-jump-tab="purges"'));
});

test("the Backups tab holds the protection and, folded at the foot, the tidy-up of Housekeeper's own backups", () => {
  const { el } = panel("en");
  el._bkcRequested = true;
  el.bkc = { available: true, rows: [{ backup_id: "b2", name: "Housekeeper bbbb2222", date: "2026-08-30T10:00:00+00:00", age_days: 41, size: 900, with_database: true, plan_id: "p2", protected: null, only_return: false, suggested: true }], total: { count: 1, bytes: 900 }, suggested: { count: 1, bytes: 900 } };
  el.backup = { available: true, overall: "note", checks: [{ id: "own_backups", level: "note", values: { count: 12, size: 3145728000 } }], backups: [] };
  let html = el.backupCard();
  assert.ok(html.includes("data-bkc-open") && html.includes('data-fold="bkc"') && html.includes('aria-expanded="false"') && !html.includes("data-bkc-plan"), "folded: nothing to press by accident");
  assert.ok(html.includes("Look first") && html.includes("To check: Housekeeper backups") && html.includes("Latest backup") && html.includes("Backup runs") === false, "a verdict on top, groups only where there are checks");
  assert.ok(html.indexOf("Look first") < html.indexOf("Housekeeper</div>"), "the verdict comes before the groups");
  el.folds = { bkc: true };
  html = el.backupCard();
  assert.ok(html.includes("data-bkc-plan") && html.includes("Housekeeper bbbb2222"));
});

test("the new backup checks say what failed, which target is stale and how much room is left", () => {
  const { el } = panel("en");
  el.backup = { available: true, overall: "problem", counts: { note: 1, problem: 1 }, backup_count: 3, backups: [], checks: [
    { id: "content", level: "problem", values: { failed: ["Cloudflared", "ssl"] } },
    { id: "remote_age", level: "note", values: { agents: [{ agent: "cloud.cloud", age_hours: 216 }, { agent: "hassio.local", age_hours: 5 }], stale: ["cloud.cloud"], limit_hours: 36 } },
    { id: "space", level: "problem", values: { free: 800 * 1024 ** 2, size: 1024 ** 3, need: 1.5 * 1024 ** 3 } },
  ] };
  const html = el.backupCard();
  assert.ok(html.includes("Parts of the newest backup failed: Cloudflared, ssl") && html.includes("Too old (limit 36 h): Nabu Casa: 9 days") && html.includes("Only 800 MB free, the last backup was 1 GB"));
  assert.ok(html.includes("Storage and content") && html.includes("Content") && html.includes("Room for the next backup"));
});

test("the Backups tab draws the sizes of the last backups and marks the newest, left out below three", () => {
  const { el } = panel("en");
  const row = (n, size, extra = {}) => ({ date: `2026-10-${10 + n}T03:00:00+00:00`, size, ...extra });
  el.backup = { available: true, overall: "ok", checks: [{ id: "size", level: "note", values: {} }], backups: [row(3, 4 * 1024 ** 3), row(2, 2 * 1024 ** 3), row(1, 2 * 1024 ** 3), row(0, 1024 ** 3, { own: true })] };
  const html = el.bhSizes(el.backup);
  assert.ok(html.includes("Size of the last backups") && (html.match(/<i /g) || []).length === 3 && html.includes('class="last warn"') && html.includes("from 2 GB to 4 GB"), "own backups stay out");
  assert.equal(el.bhSizes({ ...el.backup, backups: el.backup.backups.slice(0, 2) }), "");
});

test("the configuration check runs on request only and an invalid result stops the verdict", async () => {
  const { el, shadow } = panel("en");
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg.type); return { valid: false, errors: "Invalid config for [demo] <b>", warnings: null, at: "2026-10-17T10:00:00+00:00", took_ms: 900 }; } };
  el.preflight = { state: { backup: { available: true, level: "ok", age_hours: 5 }, disk: { free: 41e9 }, repairs: [], failed_entries: [], broken: [], updates: [{ entity_id: "update.core", name: "Core", installed: "1", latest: "2", group: "system" }] },
    checks: [{ check: "backup", level: "ok" }], verdict: "ready", counts: { total: 1, system: 1, app: 0, hacs: 0, device: 0, blocked: 0 }, watch: { hours: 24, active: null } };
  el.view = "maintenance"; el.viewTab = { maintenance: "updates" }; el._pfRequested = true; el.render();
  assert.ok(shadow.innerHTML.includes("data-config-check") && shadow.innerHTML.includes("runs only when you press the button") && shadow.innerHTML.includes("Ready"));
  await el.runConfigCheck();
  const html = shadow.innerHTML;
  assert.deepEqual(sent, ["ha_housekeeper/check_config"]);
  assert.ok(html.includes("Stop") && html.includes("To check: Configuration") && html.includes("Invalid config for [demo] &lt;b&gt;") && !html.includes("<b>"));
});

test("the AI access tab shows the two switches and the log with an undo for a change", () => {
  const { el, shadow } = panel("en");
  el.view = "settings"; el.settingsTab = "mcp";
  el.data = { ...el.data, meta: { ...el.data.meta, mcp: { enabled: true, write: false } } };
  el.mcp = { calls_24h: 4, entries: [
    { at: "2026-10-18T10:00:00+00:00", last: "2026-10-18T10:00:00+00:00", n: 1, user: null, fn: "finding_decide", kind: "write", params: { key: "k" }, result: "ok", count: 1, undoable: true },
    { at: "2026-10-18T09:00:00+00:00", last: "2026-10-18T09:30:00+00:00", n: 3, user: "u1", fn: "findings", kind: "read", params: {}, result: "ok", count: 12, undoable: false },
  ] };
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("data-mcp-enabled") && /data-mcp-write[^>]*>/.test(html));
  assert.ok(html.includes('data-mcp-undo="2026-10-18T10:00:00+00:00"') && html.includes("3 calls until"));
  assert.ok(html.includes("data-set-tab=\"mcp\""));
  assert.ok(html.includes("data-mcp-row") && html.includes("×3") && html.includes("mcplog") && html.includes('data-exp-fmt="mcplog|csv"'));
  assert.ok(html.includes("data-mcp-undoall") && html.includes("data-mcp-undoall-hours"));
  el.journal = [{ plan_id: "r", status: "verified", finished_at: "2026-10-08T10:00:00+00:00", undoable: false, followup: "regression" }];
  const keys = el.safetyItems().map(i => i[0]);
  assert.ok(keys[0] === "regress" && keys.includes("ai") && el.safetyBar().includes("AI access: read-only"), "AI access is an item of the safety line; red comes first");
  el.data.meta.mcp = { enabled: true, write: true };
  assert.equal(el.safetyItems().find(i => i[0] === "ai")[1], "warn", "yellow while the AI may change the list");
  assert.ok(html.includes("data-mcp-autooff") && html.includes("after 8 hours") && html.includes("data-mcp-writelimit") && html.includes("data-mcp-readlimit") && html.includes("data-mcp-hide") && html.includes("data-mcp-prompt"));
  const { TEXT } = loadPanel();
  assert.ok(["finding_fix_options", "finding_fix_plan", "nur eine Vorschau"].every(x => TEXT.de.mcpPrompt.includes(x)) && ["finding_fix_options", "finding_fix_plan", "only a preview"].every(x => TEXT.en.mcpPrompt.includes(x)), "the instruction names the services of the Fix switch and says a plan is a preview");
  el.settingsTab = "look"; el.render();
  assert.ok(shadow.innerHTML.includes('data-safe-key="ai"') && shadow.innerHTML.includes("AI access: with changes to the list") && !shadow.innerHTML.includes("aibar"), "no strip of its own any more");
});

test("the exceptions page has four tabs and builds the editor with chips for areas and the shared search for entities", () => {
  const { el } = panel("de");
  el.exc = { rules: [{ id: "r1", kind: "area", targets: ["keller"], action: "delay", days: 7, scope: "always", enabled: true, note: "", effect: { hold: 2, due: 0 } }],
    areas: [{ id: "keller", name: "Keller" }, { id: "lager", name: "Lager" }], labels: [], integrations: [], domains: [], devices: [], entities: [], vacation: { entity: "input_boolean.urlaub", state: "on", grace_hours: 24 } };
  el.openException = () => {};
  el.excForm = { id: "", kind: "area", targets: ["keller"], action: "hide", scope: "always", search: "", days: 7, enabled: true, note: "", error: "", preview: null };
  let html = el.exceptionsView();
  assert.ok(["rules", "vacation", "findings", "objects"].every(id => html.includes(`data-view-tab="exceptions|${id}"`)));
  assert.match(html, /data-exc-target="lager"[^>]*aria-pressed="false"/);
  assert.match(html, /data-exc-target="keller"[^>]*aria-pressed="true"/);
  assert.match(html, /class="policyswitch" data-exc-toggle="r1"/);
  assert.ok(!html.includes("data-picker=\"exc\""));
  el.excForm = { ...el.excForm, kind: "entity", targets: [], scope: "vacation" };
  el.viewTab = { exceptions: "vacation" };
  html = el.exceptionsView();
  assert.match(html, /data-picker="exc"/);
  assert.ok(!html.includes("data-exc-action"), "vacation rules always hide");
  el.excForm = { id: "", kind: "any", targets: [], picks: [{ kind: "area", id: "keller", name: "Keller" }, { kind: "entity", id: "sensor.a", name: "A" }, { kind: "entity", id: "sensor.b", name: "B" }], action: "hide", scope: "always", search: "", days: 7, enabled: true, note: "", error: "", preview: null };
  assert.equal(JSON.stringify(el.excDrafts(el.excForm).map(r => [r.kind, r.targets])), '[["area",["keller"]],["entity",["sensor.a","sensor.b"]]]');
  el.viewTab = { exceptions: "rules" };
  assert.match(el.exceptionsView(), /data-exc-kind="any"[^>]*aria-pressed="true"/);
});

test("the inventory filters by label and the labels block counts what carries each label", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [
    { object_type: "label", object_id: "housekeeper_keep", name: "housekeeper_keep", status: "active" },
    { object_type: "device", object_id: "d1", name: "Proxy", status: "empty", labels: ["housekeeper_keep"] },
    { object_type: "entity", object_id: "sensor.a", name: "A", status: "active", labels: ["housekeeper_keep"] },
    { object_type: "entity", object_id: "sensor.b", name: "B", status: "active", labels: [] },
  ] };
  el.labelFilter = "housekeeper_keep";
  assert.equal(JSON.stringify(Array.from(el.filtered().map(o => o.object_id))), JSON.stringify(["sensor.a", "d1"]));
  const html = el.labelsCard();
  assert.ok(html.includes("housekeeper_keep") && html.includes("on 1 device, 1 entity") && html.includes("How to create a missing label"), "counted in words; the how-to once while a label is missing");
  assert.ok(html.includes("data-jump-lf=\"inventory|label|housekeeper_keep\""));
  assert.ok(html.includes("not created"), "the other two labels are not created yet");
});

test("the grouped findings list indents the rows below a head, offers the device mark in the menu and counts every open finding", () => {
  const { el } = panel("en");
  const device = { object_type: "device", object_id: "d1", name: "Echo", status: "active" };
  const ent = id => ({ object_type: "entity", object_id: id, name: id, status: "unavailable", device_id: id === "sensor.c" ? null : "d1" });
  const f = (id, extra = {}) => ({ rule_id: "entity.state_unavailable", object_id: id, classification: "unavailable", confidence: 0.9, evidence: [], impact: "high", key: `k:${id}`, ...extra });
  el.data = { ...DATA, objects: [device, ent("sensor.a"), ent("sensor.b"), ent("sensor.c")], causes: [{ id: "device_down:d1", kind: "device_down", object_type: "device", object_id: "d1", name: "Echo", impact: "high", follower_count: 2 }],
    findings: [f("sensor.a", { cause_id: "device_down:d1" }), f("sensor.b", { cause_id: "device_down:d1" }), f("sensor.c")] };
  el.lvState("findings", "impact", "desc");
  el.folds = { "og:device:d1": true };
  const html = el.findingsView();
  assert.ok(/og lvl1[^]*finding-fold-gap/.test(html), "a row below a head keeps the room of the arrow");
  assert.ok(html.includes('class="menuitem" data-watch-mark="device:d1"') && !html.includes('class="btn" data-watch-mark'), "the mark on the device is an item of the row menu");
  assert.ok(!el.findingsTable([el.data.findings[2]]).includes("finding-fold-gap"), "without a fold no room is kept");
  el.findingStatus = ""; el.statusCount = () => 1;
  assert.ok(el.statusChips().includes(`All open (${el.findingTotal()})`) && el.findingTotal() === 3, "open counts every finding, the follow-ups too, as the list head does");
});

test("every finding stands below its object: a device gathers all kinds of its entities, one finding is named in the head", () => {
  const { el } = panel("en");
  const ent = (id, status = "unavailable") => ({ object_type: "entity", object_id: id, name: id, status, device_id: "avr" });
  const f = (id, extra = {}) => ({ rule_id: "entity.state_unavailable", object_id: id, classification: "unavailable", confidence: 0.75, ignored: false, impact: "medium", key: `k:${id}`, first_detected_at: "2026-10-01T00:00:00+00:00", ...extra });
  el.data = { ...DATA, causes: [], edges: [], objects: [{ object_type: "device", object_id: "avr", name: "Receiver" }, { object_type: "device", object_id: "car", name: "Audi" }, ent("sensor.a"), ent("sensor.b"), ent("sensor.on", "active"), ent("select.old", "orphaned"), { object_type: "entity", object_id: "lock.car", name: "Lock", device_id: "car", status: "orphaned" }],
    findings: [f("sensor.a"), f("sensor.b", { impact: "high", first_detected_at: "2026-10-10T00:00:00+00:00" }), f("select.old", { rule_id: "entity.not_provided", classification: "orphaned", confidence: 0.98, impact: "medium" }), f("lock.car", { rule_id: "entity.not_provided", classification: "orphaned", confidence: 0.98, impact: "medium" })] };
  el.lvState("findings", "impact", "desc");
  const html = el.findingsView();
  assert.ok(html.includes("2 of 3 entities without a value · Orphaned (1)") && html.includes("75–98 %") && html.includes("latest: "), "summary, span of certainty, the newest beside the oldest");
  assert.ok(html.includes("Audi</strong><small>Lock: "), "a single finding is named in the head");
  assert.ok(html.indexOf("Receiver") < html.indexOf("Audi"), "the worst impact first");
  assert.ok(html.includes('data-group-state="status"') && html.includes('data-group-state="label"'), "the head of a group offers deciding and the label for all its findings");
  assert.ok(html.includes('<td class="tech" data-label="Certainty">'), "the certainty of a head hides in the simple view like the rows");
  el.lv.findings.f.type = "entity"; el.lv.findings.q = "select.old";
  assert.ok(el.findingsView().includes("1 of 3 findings of the group matches the filter"));
});

test("the page of a device offers deciding and an exception rule for the findings of its entities, the logbook only beside other content", () => {
  const { el } = panel("en");
  const ent = id => ({ object_type: "entity", object_id: id, name: id, status: "unavailable", device_id: "avr" });
  const find = id => ({ rule_id: "entity.state_unavailable", object_id: id, classification: "unavailable", confidence: 0.75, ignored: false, impact: "medium", key: `k:${id}`, first_detected_at: "2026-10-01T00:00:00+00:00", evidence: [] });
  el.data = { ...DATA, causes: [], edges: [], objects: [{ object_type: "device", object_id: "avr", name: "Receiver" }, ent("sensor.a"), ent("sensor.b")], findings: [find("sensor.a"), find("sensor.b")] };
  const device = el.actionsTab(el.findObject("device:avr"), "device:avr");
  assert.ok(device.includes('data-group-state="status"') && device.includes('data-exc-for="device:avr"') && device.includes('data-object-note="device:avr"') && device.includes("Hide"), "the findings below the device can be decided from its page");
  assert.deepEqual([...el._findGroups["og:device:avr"]], ["k:sensor.a", "k:sensor.b"]);
  assert.ok(!el.actionsTab(el.findObject("entity:sensor.a"), "entity:sensor.a").includes("data-group-state"), "an entity has its own rows, no group");
  el.data = { ...el.data, objects: [...el.data.objects, { object_type: "automation", object_id: "automation.q", name: "Q", status: "active" }], findings: [] };
  const quiet = el.findObject("automation:automation.q");
  assert.ok(!el.hasActionsTab(quiet, "automation:automation.q") && !el.actionsTab(quiet, "automation:automation.q").includes("data-object-note"), "the logbook alone makes no tab");
});

test("the way to fix an unused automation is deleting it with a preview, not a note it cannot take", () => {
  const { el } = panel("en");
  const f = { rule_id: "automation.stale", object_id: "automation.c", classification: "stale", key: "k", ignored: false, evidence: [] };
  el.data = { ...DATA, objects: [...DATA.objects], findings: [f] };
  const card = el.fixWayCard({ way: "delete_automation", kind: "panel", recommended: false }, f);
  assert.ok(card.includes('&quot;kind&quot;:&quot;delete_automation&quot;,&quot;object_id&quot;:&quot;automation.c&quot;') && card.includes("Delete the automation") && !card.includes("data-fix-object"));
  const off = el.fixWayCard({ way: "disable_automation", kind: "panel", recommended: false }, f);
  assert.ok(off.includes('&quot;kind&quot;:&quot;disable_entity&quot;,&quot;object_id&quot;:&quot;automation.c&quot;') && off.includes("Disable the automation"));
  const menu = el.rowMenu(f);
  assert.ok(!menu.includes("data-find-disable") && !menu.includes("data-auto-delete") && menu.includes("data-fix-open="), "disabling and deleting are ways of the Fix page; the menu has \"Fix\" only");
  assert.ok(!el.rowMenu({ ...f, rule_id: "automation.disabled_long" }).includes("data-find-disable"), "an automation that is off is not switched off again");
});

test("an exception is added from the menu of a finding or the selection bar, with its object picked, never as a form above the findings list", async () => {
  const { el } = panel("en");
  const object = { object_type: "entity", object_id: "light.a", name: "Hall lamp", status: "unavailable" };
  const finding = { rule_id: "entity.state_unavailable", classification: "unavailable", key: "entity.state_unavailable|light.a|", object_id: "light.a", confidence: 0.75, impact: "medium", ignored: false };
  el.data = { ...DATA, objects: [object], edges: [], findings: [finding] };
  el.exc = { rules: [], areas: [], labels: [], integrations: [], domains: [], devices: [], entities: [] };
  const menu = el.rowMenu(finding);
  assert.ok(["actEdit", "actLater30", "fselLabel"].map(k => menu.indexOf(el.t(k))).every((at, i, all) => at > (i ? all[i - 1] : -1)) && !menu.includes(el.t("actMark")), "the actions in the order of the bar; the note is a field of “Decide …”");
  await el.openExceptionFor(["entity:light.a"]);
  assert.equal(el.excForm.picks.map(p => `${p.kind}:${p.id}`).join(), "entity:light.a");
  el.view = "findingsNav";
  assert.ok(!el.findingsView().includes("data-exc-form"), "the list opens no form: rules open on the page Fix or the page of the object");
  assert.ok(el.findingsView().includes('data-exp-fmt="findings|csv"') && !el.findingsView().includes("data-export="), "the export sits in the menu View");
  // a rule on one object points to the object note of that object, whatever is ticked in the list
  el.findSel = new Set();
  assert.ok(el.excFormHtml(el.excForm).includes('data-exc-note-open="entity:light.a"') && el.excFormHtml(el.excForm).includes('class="effect"'), "one object: its object note is offered");
  object.mark = { kind: "keep", reason: "x", at: "2026-10-01T00:00:00+00:00" };
  assert.ok(!el.excFormHtml(el.excForm).includes("data-exc-note-open"), "the object has a note already: no offer");
});

test("the status of the selection is set in one form; an exception from a finding offers its device, area and integration", async () => {
  const { el } = panel("en");
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return {}; } };
  const finding = { rule_id: "entity.state_unavailable", classification: "unavailable", key: "k1", object_id: "light.a", confidence: 0.75, impact: "medium", ignored: false };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "light.a", name: "Hall lamp", device_id: "d1", platform: "hue" }, { object_type: "device", object_id: "d1", name: "Hue bridge", area_id: "hall", config_entry_ids: [] }], edges: [], findings: [finding] };
  el.findSel = new Set(["k1"]);
  el.bulk = { kind: "status", state: "ignore", reason: "", days: 90, markKind: "", error: "" };
  assert.ok(el.bulkForm().includes("data-bulk-kind"));
  await el.commitBulk();
  assert.equal(`${sent[0].kind}|${sent[0].days}`, "ignore|90");
  assert.ok(el.findingRowContent(el.data.findings[0]).subtitle.includes("Your decision"), "the row says why it is hidden");
  el.exc = { rules: [], areas: [{ id: "hall", name: "Hall" }], labels: [], integrations: [{ id: "hue", name: "Philips Hue" }], domains: [], devices: [], entities: [] };
  await el.openExceptionFor(["entity:light.a"]);
  assert.equal(el.excForm.scopes.map(s => `${s.id}:${s.picks.map(p => p.id).join()}`).join(" "), "devices:d1 areas:hall integrations:hue", "one entity: its own rule is the object note, the rule starts at the device");
  assert.ok(el.excForm.noteFor);
});

test("the headline names what is urgent, the to-do card has the same groups, and both add up", () => {
  const { el } = panel("en");
  el.data = { ...DATA, regressions: [], criteria_alerts: [] };
  const items = [{ key: "outages", tone: "red", area: "findings", label: "actOutages", count: 5 }, { key: "critical", tone: "red", area: "findings", label: "actMissingTargets", count: 6 }, { key: "stale", tone: "warn", area: "state", text: "Old scan", scan: true }, { key: "updates", tone: "warn", area: "care", text: "Updates" }];
  el.todoItems = () => items;
  assert.equal(el.statusHeadline(), "Outages (5) and Missing targets (6)");
  assert.ok(el.statusSubline(el.health()).includes("Plus 1 open and 1 in maintenance"));
  const card = el.todoCard();
  assert.ok(card.includes('data-todo="outages"') && card.includes("todogrp red") && card.includes("todogrp open") && card.includes('data-fold="todo_care"'), "every counted item is a row of its group");
  items.push({ key: "disk", tone: "red", area: "state", text: "Disk" });
  assert.equal(el.statusHeadline(), "Outages (5) and 2 more urgent items");
});

test("the findings page shows four topic tiles in a fixed order, each with its count and a bar by impact", () => {
  const { el } = panel("en");
  const f = (key, topic, impact, extra = {}) => ({ key, rule_id: "entity.x", object_id: key, classification: "unavailable", topic, confidence: 0.9, ignored: false, impact, ...extra });
  el.data = { ...DATA, objects: [], edges: [], causes: [], findings: [f("a", "unneeded", "low"), f("b", "down", "high"), f("c", "down", "info", { cause_id: "x" })] };
  el.series = null; el._seriesFor = el.data; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  const html = el.findingsView(), at = name => html.indexOf(`>${name}<`);
  assert.ok(at("Down") > 0 && at("Down") < at("Broken references") && at("Broken references") < at("Failing automations") && at("Failing automations") < at("Unneeded"), "from the cause to the leftovers");
  const down = html.slice(html.indexOf('data-finding-filter="topic:down"'), html.indexOf("</button>", html.indexOf('data-finding-filter="topic:down"')));
  assert.ok(down.includes("<b class=\"sumvalue\">1</b>") && down.includes("1 of them follow-ups") && down.includes('class="ibar"') && down.includes('class="high"'), "one object of its own with two findings, the bar knows the levels");
  assert.ok(html.includes('class="sumtile zero"'), "a topic without open findings is a quiet 0");
  assert.ok(el.findingsView().includes('class="rowmenu listmenu"'), "the switches in one menu");
  assert.ok(/class="sumtile sumtotal red"/.test(el.findingsView()), "the first tile takes the colour of the highest level");
  el.data = { ...el.data, findings: [f("n", "unneeded", "low")] };
  assert.ok(/class="sumtile sumtotal mute"/.test(el.findingsView()) && !el.findingsView().includes('<i class="high"'), "nothing urgent: it is as quiet as the themes");
  el.fc = { offered: true, open: 3, stages: {} };
  assert.equal(el.findingsView().split("data-fc-open").length - 1, 1, "the offer is the way in as long as it stands");
});

test("the findings page: outages are one reason, stale is a fault, a tile starts from a plain list and the head counts within it", () => {
  const { el } = panel("en");
  const f = (key, rule, classification, extra = {}) => ({ key, rule_id: rule, object_id: key, classification, confidence: 0.9, ignored: false, impact: "medium", ...extra });
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "s1", name: "Kitchen sensor", device_id: "d1", status: "unavailable" }, { object_type: "device", object_id: "d1", name: "Hub" }], edges: [], causes: [],
    findings: [f("d1", "device.down", "problem"), f("s1", "entity.state_unavailable", "unavailable"), f("s2", "entity.stale", "stale"), f("a1", "automation.blocked", "problem"), f("s3", "entity.state_unavailable", "unavailable")] };
  el.series = null; el._seriesFor = el.data; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  assert.equal(el.findingReason(el.data.findings[0]), "outage", "a device that is down is an outage, not a problem");
  assert.equal(`${el.reasonTone("stale")}|${el.reasonLabel("problem")}`, "red|Automation impaired");
  el.lvState("findings", "impact", "desc").q = "kitchen";
  el.clearFindingFilters(); el.findingFilter = "unavailable";
  assert.equal(el.lv.findings.q, "", "a tile clears the search before it filters");
  el.lv.findings.q = "kitchen";
  assert.ok(el.findingsView().includes("1 of 2 findings"), "narrowed further, the head names the number of the active tile");
  el.lv.findings.q = "";
  el.journal = [{ plan_id: "p", status: "dry_run", created_at: new Date().toISOString(), objects: ["d1"] }];
  assert.ok(el.inWork(el.data.findings[1]), "a plan for a device puts the findings of its entities in work");
  el.journal = [{ plan_id: "p", status: "dry_run", created_at: new Date(Date.now() - 2 * 864e5).toISOString(), objects: ["d1"] }];
  assert.ok(!el.inWork(el.data.findings[0]), "a preview older than a day does not count");
});

test("new since the last visit: new findings and findings that got worse, a follow-up only with its cause, and nothing without a visit", () => {
  const { el } = panel("en");
  const f = (key, rule, extra = {}) => ({ key, rule_id: rule, object_id: key.split("|")[1], classification: "unavailable", confidence: 0.9, ignored: false, impact: "high", first_seen_at: "2026-09-01T00:00:00+00:00", ...extra });
  const down = f("device.down|d1|", "device.down", { cause_id: "device_down:d1", first_seen_at: "2026-10-20T00:00:00+00:00" });
  const follower = f("entity.state_unavailable|s1|", "entity.state_unavailable", { cause_id: "device_down:d1", first_seen_at: "2026-10-20T00:00:00+00:00" });
  const old = f("entity.state_unavailable|s2|", "entity.state_unavailable", { cause_id: "device_down:d9", first_seen_at: "2026-10-20T00:00:00+00:00" });
  const worse = f("automation.stale|a1|", "automation.stale", { impact: "medium" });
  const same = f("automation.stale|a2|", "automation.stale", { impact: "low" });
  const quiet = f("entity.stale|q|", "entity.stale", { impact: "info", first_seen_at: "2026-10-20T00:00:00+00:00" });
  el.data = { ...DATA, objects: [], edges: [],
    causes: [{ id: "device_down:d1", kind: "device_down", finding_key: down.key, total_followers: 1, follower_count: 1, child_ids: [], consumers: {}, impact: "high" }, { id: "device_down:d9", kind: "device_down", finding_key: "device.down|d9|", total_followers: 1, follower_count: 1, child_ids: [], consumers: {}, impact: "high" }],
    findings: [down, follower, old, worse, same, quiet] };
  assert.equal(el.visitSets().all.size, 0, "without an earlier visit nothing is new");
  assert.equal(el.defaultFindingStatus(), "");
  el.visit = { at: "2026-10-10T00:00:00+00:00", state: { [worse.key]: ["whenever", 0], [same.key]: ["whenever", 0] } };
  el._visitKeys = null;
  const sets = el.visitSets();
  assert.equal([...sets.fresh].sort().join(), `${down.key},${follower.key}`, "new from \"when you get to it\" up; a follow-up of a cause that is not shown does not count");
  assert.equal([...sets.worse].join(), worse.key);
  assert.equal(el.defaultFindingStatus(), "", "the page opens at the open findings; the news is a band above the list");
  assert.ok(el.findingsView().includes("newsband") && el.findingsView().includes("2 new on the list, 1 got worse") && el.findingsView().includes('data-fstatus="new"'));
  el.findingStatus = "new";
  assert.ok(el.findingsView().includes("2 new on the list, 1 got worse"));
  el.visit = { at: "2026-10-30T00:00:00+00:00", state: {} }; el._visitKeys = null;
  assert.ok(el.findingsView().includes("Nothing new since"));
});

test("coming back to the findings does not show as new what the visit before has shown", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [{ key: "k", rule_id: "device.down", object_id: "d", classification: "unavailable", confidence: 0.9, ignored: false, impact: "high", first_seen_at: "2026-10-20T00:00:00+00:00" }] };
  el.visit = { at: "2026-10-10T00:00:00+00:00", state: {} }; el._visitKeys = null;
  assert.equal(el.visitSets().all.size, 1);
  el._visitNext = { at: "2026-10-30T00:00:00+00:00", state: {} }; // recorded when the page was left
  assert.equal(el.defaultFindingStatus(), "");
  assert.equal(el.visitSets().all.size, 0, "the visit that just ended is the base now");
  assert.equal(el._visitNext, null);
});

test("the vacation bar says why nothing is held back and offers no empty list", () => {
  const { el } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, vacation: { entity: "input_boolean.away", active: true, held: 0, rules: 2 } } };
  let bar = el.vacationBar();
  assert.ok(bar.includes("holds nothing back right now") && !bar.includes('data-vac-go="hidden"') && bar.includes('data-vac-go="rules"'));
  el.data.meta.vacation.rules = 0;
  bar = el.vacationBar();
  assert.ok(bar.includes("no rule for it") && bar.includes('data-vac-go="new"'));
  el.data.meta.vacation = { entity: "input_boolean.away", active: true, held: 3, rules: 1 };
  assert.ok(el.vacationBar().includes("3 findings held back") && el.vacationBar().includes('data-vac-go="hidden"'));
});

test("the outages row of the overview jumps to exactly the chains it counts, quiet outages left out", () => {
  const { el } = panel("en");
  const f = (key, rule, classification, extra = {}) => ({ key, rule_id: rule, object_id: key, classification, confidence: 0.9, ignored: false, impact: "high", ...extra });
  const cause = (id, impact) => ({ id: `device_down:${id}`, kind: "device_down", object_type: "device", object_id: id, name: id, impact, follower_count: 1, total_followers: 1, finding_key: `own_${id}`, child_ids: [], consumers: {} });
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "loud", name: "Loud" }, { object_type: "device", object_id: "calm", name: "Calm" }], edges: [], causes: [cause("loud", "high"), cause("calm", "low")],
    findings: [f("own_loud", "device.down", "problem", { cause_id: "device_down:loud" }), f("s1", "entity.state_unavailable", "unavailable", { cause_id: "device_down:loud" }),
      f("own_calm", "device.down", "problem", { cause_id: "device_down:calm", impact: "low" }), f("s2", "entity.state_unavailable", "unavailable", { cause_id: "device_down:calm", impact: "low" }), f("x", "entity.stale", "stale")] };
  el.series = null; el._seriesFor = el.data; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  assert.ok(el.todoCard().includes("data-jump-outages"), "the row carries its own filter, not an empty one");
  el.findingOutages = true;
  assert.equal(el.visibleFindings().map(x => x.key).sort().join(), "own_loud,s1");
  assert.ok(el.findingsView().includes("Outages from the overview (1)"));
  el.findingOutages = "high";
  const view = el.findingsView();
  assert.ok(view.includes("Outages (1)") && view.includes("1 outage with 2 findings") && view.includes("1 follow-up"), "named after its row, counted like the overview, in the singular");
});

test("a label from a row keeps the picks of the list and shows its plan in the page Fix; the round from the page puts the cleanup aside", async () => {
  const { el, shadow } = panel("en");
  const f = id => ({ key: `k|${id}`, rule_id: "entity.state_unavailable", object_id: id, classification: "unavailable", ignored: false, evidence: [] });
  el.data = { ...DATA, findings: ["sensor.a", "sensor.b", "sensor.c"].map(f), objects: [...["sensor.a", "sensor.b", "sensor.c"].map(id => ({ object_type: "entity", object_id: id, name: id })), { object_type: "label", object_id: "lbl", name: "Lbl" }], causes: [] };
  el._hass = { language: "en", callWS: async () => ({}) };
  el.render = () => {};
  const plans = [];
  el.fcPlanStart = async (key, req) => { plans.push([key, req]); };
  el.view = "findingsNav"; el.findSel = new Set(["k|sensor.a", "k|sensor.b"]);
  const row = { dataset: { rowLabel: "k|sensor.c" }, closest: () => null };
  shadow.querySelectorAll = selector => (selector === "[data-row-label]" ? [row] : []);
  el.bind();
  row.onclick({ stopPropagation() {} });
  assert.ok(el.view === "fix" && el.bulk?.kind === "label");
  await el.makeLabelPlan();
  assert.equal(plans[0]?.[0], "many"); assert.equal(plans[0][1].map(r => `${r.kind}:${r.object_id}:${r.target}`).join(), "add_label:sensor.c:lbl");
  el.viewBack();
  assert.equal([...el.findSel].sort().join(), "k|sensor.a,k|sensor.b", "the picks of the list are back");
  el.fcWiz = { step: 3, look: false, on: true };
  el.view = "fix"; el.openRound();
  assert.ok(el.view === "round" && !el.fcWiz.on);
});

test("a jump from the overview into the findings starts from the plain open list, then sets its own filter", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, findings: [{ key: "u1", rule_id: "automation.never_triggered", object_id: "automation.a", classification: "unused", confidence: 0.8, ignored: false }] };
  el.view = "overview"; el.render();
  el.findingStatus = "hidden"; el.findingAfter = true;
  const st = el.lvState("findings", "impact", "desc"); st.q = "kitchen"; st.f.area = "Kitchen";
  assert.ok(shadow.innerHTML.includes('data-jump="findingsNav" data-filter="unused"'), "the overview offers the jump");
  const jump = { dataset: { jump: "findingsNav", filter: "unused" } };
  shadow.querySelectorAll = selector => (selector === "[data-jump]" ? [jump] : []);
  el.bind();
  jump.onclick();
  assert.equal(`${el.view}|${el.findingStatus}|${el.findingAfter}|${el.findingFilter}|${el.lv.findings.q}|${Object.keys(el.lv.findings.f).length}`, "findingsNav||false|unused||0");
});

test("the rows of the overview land where they counted: low batteries, the quarantine tab, the backup tab", () => {
  const { el, shadow } = panel("en");
  const low = { object_type: "entity", object_id: "sensor.low_battery", name: "Low", status: "active", device_class: "battery", state: "5", unit: "%" };
  el.data = { ...DATA, meta: { ...DATA.meta, low_battery_percent: 20 }, objects: [...DATA.objects, low], quarantine: [{ object_id: "sensor.q", object_type: "entity", since: "2020-01-01T00:00:00+00:00" }] };
  const card = el.cleanupCard();
  assert.ok(card.includes('data-jump-battery="low" data-jump-clear="batteries"') && card.includes('data-jump-tab="quarantine" data-jump-clear="cleanup"') && card.includes('data-jump-tab="unused" data-jump-clear="unreferenced"'));
  assert.ok(el.todoItems().find(i => i.key === "quarantine").jump.includes('data-jump-tab="quarantine" data-jump-lf="cleanup|readiness|ready"'), "ready for removal opens the quarantine filtered to the ready ones");
  el.backup = { available: true, overall: "problem", checks: [{ id: "newest", level: "problem" }] };
  assert.ok(el.todoItems().find(i => i.key === "backup").jump.includes('data-jump-tab="backup"'));
  el.lvState("batteries", "name", "asc").q = "old";
  const jump = { dataset: { jump: "batteries", jumpBattery: "low", jumpClear: "batteries" } };
  shadow.querySelectorAll = selector => (selector === "[data-jump]" ? [jump] : []);
  el.bind();
  jump.onclick();
  assert.equal(`${el.view}|${el.batteryFilter}|${el.lv.batteries.q}`, "batteries|low|");
});

test("setbacks and due reminders land on their filtered lists, one setback on its plan", () => {
  const { el } = panel("en");
  el.data = { ...DATA, regressions: [{ plan_id: "p1", at: "2026-10-08T10:00:00+00:00", new_count: 1 }], reminders: [{ id: "r", name: "Filter", state: "due" }] };
  const item = key => el.todoItems().find(i => i.key === key);
  assert.equal(item("followup").jump, 'data-plan-open="p1"');
  el.data.regressions.push({ plan_id: "p2", at: "2026-10-09T10:00:00+00:00", new_count: 2 });
  assert.ok(item("followup").jump.includes('data-jump-lf="journal|follow|regression"'));
  assert.ok(item("reminders").jump.includes('data-jump-lf="reminders|state|due"'));
});

test("the vacation bar shows exactly the findings it holds back, not every finding hidden by a rule", () => {
  const { el, shadow } = panel("en");
  const f = (key, phase) => ({ key, rule_id: "entity.state_unavailable", object_id: key, classification: "unavailable", confidence: 0.9, ignored: true, ignored_by: "rule", ignore_rule: { id: "r", kind: "area", targets: ["x"], action: "hide", phase } });
  el.data = { ...DATA, meta: { ...DATA.meta, vacation: { entity: "input_boolean.away", active: true, held: 1, rules: 1 } }, findings: [f("held", "vacation"), f("always", undefined)] };
  el.lvState("findings", "impact", "desc").q = "old";
  const go = { dataset: { vacGo: "hidden" } };
  shadow.querySelectorAll = selector => (selector === "[data-vac-go]" ? [go] : []);
  el.bindExceptions(shadow);
  go.onclick({ preventDefault() {} });
  assert.equal(`${el.view}|${el.findingStatus}|${el.lv.findings.q}`, "findingsNav|known|");
  assert.equal(el.visibleFindings().map(x => x.key).join(), "held");
  assert.ok(el.findingsView().includes("Held back for the vacation (1)"));
});

test("a bulk action of the exception rules reaches the save, and a save from a row keeps an open form", async () => {
  const { el, shadow } = panel("en");
  const rule = id => ({ id, kind: "area", targets: ["x"], action: "hide", scope: "always", enabled: true, note: "" });
  el.exc = { rules: [rule("a"), rule("b")] };
  el.excSel = new Set(["a"]);
  let saved;
  const real = el.saveExceptions.bind(el);
  el.saveExceptions = fn => { saved = fn(el.excRules()); return Promise.resolve(true); };
  const off = { dataset: { excBulk: "off", excScope: "always" } };
  shadow.querySelectorAll = s => (s === "[data-exc-bulk]" || s === "[data-exc-scope]" ? [off] : []);
  el.bindExceptions(shadow);
  off.onclick();
  assert.equal(saved.map(r => `${r.id}:${r.enabled}`).join(), "a:false,b:true", "the button is not overwritten by a second handler");
  el.saveExceptions = real;
  el._hass = { language: "en", callWS: async () => el.exc };
  el.refreshData = async () => {};
  const form = { id: "", kind: "area", targets: [], picks: [], action: "hide", scope: "always", note: "" };
  el.excForm = form;
  await el.saveExceptions(all => all, null);
  assert.equal(el.excForm, form, "a switch in a row leaves the form as it is");
  await el.saveExceptions(all => all, form);
  assert.equal(el.excForm, null, "saving the form closes it");
});

test("a row of since the last scan opens its own section against the last scan", () => {
  const { el, shadow } = panel("en");
  el.trend = { available: true, baseline_at: "2026-10-19T08:00:00+00:00", new_findings: { total: 2, items: [] }, resolved_findings: { total: 0 }, status_changes: { total: 0 }, new_objects: { total: 0 } };
  assert.ok(el.trendCard().includes('data-jump="changes" data-jump-changes="newFindings"'));
  el.compareBaseline = "2026-10-01T08:00:00+00:00"; el.compare = { available: true };
  el._hass = { language: "en", callWS: async () => ({ available: false }) };
  const jump = { dataset: { jump: "changes", jumpChanges: "newFindings" } };
  shadow.querySelectorAll = selector => (selector === "[data-jump]" ? [jump] : []);
  el.bind();
  jump.onclick();
  assert.equal(`${el.view}|${el.compareBaseline}|${el.changesCat}|${el.folds.chg_newFindings}`, "changes|previous|newFindings|true");
});

test("checked objects count what the inventory shows under its filter, an automation once", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "automation", object_id: "automation.a", name: "A", status: "active" }, { object_type: "entity", object_id: "automation.a", name: "A", status: "active" }, { object_type: "entity", object_id: "light.b", name: "B", status: "active" }, { object_type: "area", object_id: "kitchen", name: "Kitchen", status: "active" }], findings: [], causes: [] };
  assert.equal(el.health().base, 2, "the registry entity of an automation is not rated a second time, an area not at all");
  assert.ok(el.overview().includes('data-jump="inventory" data-status="" data-type="_rated"'));
  el.typeFilter = "_rated";
  assert.equal(el.filtered().length, el.health().base);
});

test("a number in the menu says what it counts", () => {
  const { el } = panel("en");
  assert.equal(el.navCountHint("batteries", 3), "3 low batteries");
  assert.equal(el.navCountHint("secrets", 2), "2 items to look at");
  // The number beside Findings is every open entry; its colour and its tooltip say how many of them are urgent, and nothing open shows no number.
  const finding = () => el.topbar().match(/data-view="findingsNav"[^>]*>.*?<\/button>/s)[0];
  el.findingsTotal = () => 0; assert.ok(!finding().includes("<em"), "nothing open: no number");
  el.findingsTotal = () => 12; el.nowCount = () => 3; el.levelCount = () => 0;
  assert.ok(finding().includes('<em class="red" title="12 open, 3 of them to look at now"'), "urgent: red, the tooltip names both");
  el.nowCount = () => 0; el.levelCount = l => (l === "soon" ? 2 : 0);
  assert.ok(finding().includes('<em class="amber" title="12 open, nothing urgent"'), "open but not urgent: amber");
  el.levelCount = () => 0; assert.ok(finding().includes('<em title="12 open, nothing urgent"'), "only what can wait: neutral");
});

test("a missing target in the overview opens the findings filtered to it and what it explains", () => {
  const { el } = panel("en");
  const cause = { id: "service_missing:notify.phone", kind: "service_missing", object_type: "service", object_id: "notify.phone", name: "notify.phone", virtual: true, impact: "medium", follower_count: 2, total_followers: 2, child_ids: [], consumers: {} };
  const f = (key, cid) => ({ key, rule_id: "automation.missing_service", object_id: key, classification: "broken_reference", confidence: 0.9, ignored: false, impact: "medium", affected_object: "notify.phone", cause_id: cid });
  el.data = { ...DATA, objects: [], edges: [], causes: [cause], findings: [f("automation.a", cause.id), f("automation.b", cause.id), f("automation.c")] };
  el.series = null; el._seriesFor = el.data; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  assert.ok(el.overviewCause(cause).includes(`data-jump-cause="${cause.id}"`));
  el.findingCause = cause.id;
  assert.equal(el.visibleFindings().map(x => x.key).sort().join(), "automation.a,automation.b");
  assert.ok(el.findingsView().includes('data-fclear="cause"'));
});

test("the goals of batteries and statistics land on their lists without filters kept from before", () => {
  const { el } = panel("en");
  assert.ok(el.goalJump("weak_batteries").includes('data-jump-battery="low" data-jump-clear="batteries"'));
  assert.ok(el.goalJump("orphaned_statistics").includes('data-jump-tab="stats" data-jump-clear="orphanstats"'));
  assert.ok(el.goalJump("recurring_devices").includes('data-jump-clear="cleanup"'));
});

test("a type in the inventory table shows every object of it, without a search left over", () => {
  const { el, shadow } = panel("en", { requestAnimationFrame: () => {} });
  el.view = "inventory"; el.render();
  el.invState().q = "zzz"; el.labelFilter = "old";
  const pick = { dataset: { invFilter: "entity|" } };
  shadow.querySelectorAll = selector => (selector === "[data-inv-filter]" ? [pick] : []);
  el.bind();
  pick.onclick();
  assert.equal(`${el.typeFilter}|${el.query}|${el.labelFilter}`, "entity||");
  assert.equal(el.filtered().length, DATA.objects.filter(o => o.object_type === "entity").length);
});

test("a battery tile shows the batteries it counts, without a search left over", () => {
  const { el, shadow } = panel("en", { requestAnimationFrame: () => {} });
  const st = el.lvState("batteries", "left", "asc"); st.q = "kitchen"; st.f = { area: "Kitchen" };
  const tile = { dataset: { batteryFilter: "low" } };
  shadow.querySelectorAll = selector => (selector === "[data-battery-filter]" ? [tile] : []);
  el.bind();
  tile.onclick();
  assert.equal(`${el.batteryFilter}|${el.lv.batteries.q}|${Object.keys(el.lv.batteries.f).length}`, "low||0");
});

test("a topic tile filters the list to its topic, and the note names it", () => {
  const { el } = panel("en");
  const f = (key, topic) => ({ key, rule_id: "entity.x", object_id: `sensor.${key}`, classification: "unavailable", topic, confidence: 0.9, ignored: false });
  el.data = { ...DATA, findings: [f("a", "down"), f("b", "broken_references"), f("c", "unneeded"), f("d", "unneeded")] };
  el.view = "findingsNav";
  assert.ok(el.findingsView().includes('data-finding-filter="topic:down"'));
  el.findingFilter = "topic:unneeded";
  assert.equal(el.visibleFindings().map(x => x.key).sort().join(), "c,d");
  el.findingFilter = "topic:down";
  assert.equal(el.visibleFindings().map(x => x.key).join(), "a");
  assert.ok(el.findingNote().includes("Down"));
});

test("the overview tiles count every finding and the four topics, jump to their list, and name what is due", () => {
  const { el, shadow } = panel("en");
  const f = (key, topic, impact, extra = {}) => ({ key, rule_id: "entity.x", object_id: `sensor.${key}`, classification: "unavailable", topic, confidence: 0.9, ignored: false, impact, ...extra });
  el.data = { ...DATA, findings: [f("a", "down", "high"), f("b", "down", "low"), f("c", "unneeded", "info"), f("d", "unneeded", "info", { resurfaced: true })] };
  el.series = { points: [{ at: "2026-10-18T00:00:00+00:00", lead_object_topics: { down: 1, unneeded: 3 } }, { at: "2026-10-19T00:00:00+00:00", lead_object_topics: { down: 2, unneeded: 2 } }, { at: "2026-10-20T00:00:00+00:00", lead_object_topics: { down: 2, unneeded: 2 } }] };
  el._seriesFor = el.data; el.view = "overview"; el.render();
  const html = shadow.innerHTML, tile = name => html.slice(html.indexOf(`data-filter="topic:${name}"`), html.indexOf("</button>", html.indexOf(`data-filter="topic:${name}"`)));
  assert.ok(html.includes(">Objects with findings</small><strong>4</strong>"), "the objects with findings, four here");
  assert.ok(tile("down").includes("Down") && tile("down").includes("<strong>2</strong>") && tile("down").includes("+1 in 2 days") && tile("down").includes('class="ibar"'));
  assert.ok(tile("unneeded").includes("Unneeded") && tile("unneeded").includes("<strong>2</strong>") && tile("unneeded").includes("−1 in 2 days"));
  assert.ok(html.includes('data-jump-status="due"') && html.includes("1 due"), "a line leads to the findings that are due");
});

test("a sparkline shows at most the last seven days", () => {
  const { el } = panel("en");
  el.series = { points: Array.from({ length: 10 }, (_, i) => ({ at: new Date(Date.UTC(2026, 9, 11 + i)).toISOString(), open: i })) };
  assert.ok(el.sparkline("open", "bad").includes("+7 in 7 days"));
});

test("the topic tiles are fixed: they count the open findings whatever the status, and a click opens the open list", () => {
  const { el, shadow } = panel("en", { requestAnimationFrame: () => {} });
  const f = (key, topic, ignored = false) => ({ key, rule_id: "entity.x", object_id: `sensor.${key}`, classification: "unavailable", topic, confidence: 0.9, ignored, ignored_by: ignored ? "user" : null });
  el.data = { ...DATA, findings: [f("a", "down"), f("b", "unneeded"), f("c", "unneeded", true)] };
  el.view = "findingsNav"; el.findingStatus = "hidden";
  const html = el.findingsView();
  const unneeded = html.slice(html.indexOf('data-finding-filter="topic:unneeded"'), html.indexOf("</button>", html.indexOf('data-finding-filter="topic:unneeded"')));
  assert.ok(unneeded.includes(">1<"), "the hidden one does not count");
  const tile = { dataset: { findingFilter: "topic:unneeded" } };
  shadow.querySelectorAll = selector => (selector === "[data-finding-filter]" ? [tile] : []);
  el.bind();
  tile.onclick();
  assert.equal(`${el.findingStatus}|${el.findingFilter}`, "|topic:unneeded");
});

test("All findings stands left of the topic tiles and names the follow-ups inside the tile", () => {
  const { el } = panel("en");
  const f = (key, topic, extra = {}) => ({ key, rule_id: "entity.x", object_id: `sensor.${key}`, classification: "unavailable", topic, confidence: 0.9, ignored: false, ...extra });
  el.data = { ...DATA, findings: [f("a", "down", { cause_id: "c1" }), f("b", "unneeded")] };
  el.view = "findingsNav";
  const html = el.findingsView(), all = html.slice(html.indexOf('class="sumall"'), html.indexOf('class="sumrow"'));
  assert.ok(all.includes("data-finding-followers") && all.includes('data-finding-filter=""'), "the follow-ups link sits in the tile");
  assert.ok(html.includes('class="findsum topics"') && html.includes('style="--r:1"'), "the four topics in one row");
});

test("a row of the simple list says which step uses what is gone and names the way, the technical one shows the path", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "automation.missing_entity", object_id: "automation.c", classification: "broken_reference", topic: "broken_references", affected_object: "sensor.gone", urgency: "now", reach: "active", evidence: [{ location: "actions/2/target/entity_id" }] };
  el.data = { ...DATA, findings: [f], causes: [] };
  assert.match(el.findingRowContent(f).subtitle, /Action 3 uses .*sensor\.gone.*which no longer exists/);
  assert.match(el.rowAdvice(f), /Replace the target/);
  el.prefs = { ...el.prefs, details: true, findings_tech: true };
  assert.ok(el.findingRowContent(f).subtitle.includes("actions/2/target/entity_id"));
});

test("another status than open puts a note above the list: the tiles count the open findings, one button goes back", () => {
  const { el } = panel("en");
  el.data = { ...DATA }; el.view = "findingsNav";
  assert.ok(!el.findingsView().includes("statusnote"));
  el.findingStatus = "hidden";
  const html = el.findingsView();
  assert.ok(html.includes("statusnote") && html.includes("“False alarm”") && html.includes('data-fstatus="open"'));
});

test("a missing reference reads as what the finding refers to", () => {
  const { el } = panel("en");
  assert.equal(el.findingTitle({ rule_id: "automation.missing_entity", affected_object: "sensor.gone" }), "Refers to entity sensor.gone");
});

test("an object with a single finding of its own is one row, without a head to open", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [{ key: "k1", rule_id: "automation.missing_entity", object_id: "automation.a1", classification: "broken_reference", confidence: 0.95, ignored: false, affected_object: "sensor.gone" }] };
  el.view = "findingsNav";
  const html = el.findingsView();
  assert.ok(!html.includes('data-fold="og:automation:automation.a1"') && html.includes('data-fsel="k1"'));
});

test("the head of an object selects all its findings, the head of an outage only its own", () => {
  const { el } = panel("en");
  const f = (key, rule_id) => ({ key, rule_id, object_id: "automation.a1", classification: "orphaned", confidence: 0.9, ignored: false });
  el.data = { ...DATA, findings: [f("a", "automation.x"), f("b", "automation.y")] };
  el.view = "findingsNav";
  const html = el.findingsView();
  assert.ok(html.includes('data-fsel-group="og:automation:automation.a1"'));
  assert.equal(el._findGroups["og:automation:automation.a1"].sort().join(), "a,b");
});

test("a grouped findings list pages its heads at the top; an open head keeps everything below it on its page", () => {
  const { el } = panel("en");
  const causes = [], findings = [];
  for (let i = 0; i < 25; i++) causes.push({ id: `c${i}`, kind: "device_down", object_type: "device", object_id: `d${i}`, name: `Dev ${i}`, follower_count: 6, total_followers: 6, child_ids: [], consumers: {}, impact: "medium", finding_key: `f${i}` });
  causes.forEach(c => { findings.push({ key: c.finding_key, rule_id: "device.down", object_id: c.object_id, classification: "unavailable", confidence: 0.9, impact: "medium", ignored: false, cause_id: c.id }); for (let k = 0; k < 6; k++) findings.push({ key: `${c.id}-${k}`, rule_id: "entity.state_unavailable", object_id: `sensor.${c.id}_${k}`, classification: "unavailable", confidence: 0.9, impact: "medium", ignored: false, cause_id: c.id }); });
  el.data = { ...DATA, causes, findings };
  el.view = "findingsNav";
  let html = el.findingsView();
  assert.ok(html.includes("tablefoot") && html.includes("Page 1 of 2") && html.includes("1–20 of 25"), "25 heads: twenty on the first page");
  assert.equal((html.match(/finding-cause og lvl0/g) || []).length, 20);
  assert.ok(html.includes('<option value="250"'), "250 is a page size");
  el.folds = Object.fromEntries(causes.map(c => [`og:device:${c.object_id}`, true]));
  html = el.findingsView();
  assert.equal((html.match(/finding-cause og lvl0/g) || []).length, 20, "open heads do not push others to the next page");
  assert.equal((html.match(/<tr class="finding-data/g) || []).length, 20 * 7, "each open head shows its rows on the same page");
});

test("a database finding is a fold with its level and count; the periods and sensors of missing hours are inside, closed at first", () => {
  const { el } = panel("en");
  el.data = DATA; el._dbRequested = true;
  el.dbHealth = { ...DBH, tables: [{ name: "states", bytes: 1024 }], findings: [{ kind: "missing_hours", level: "hint", series_total: 2, own_series: 2, gap_hours: 0, gaps_total: 0, series: [{ statistic_id: "sensor.c", name: "C", own: 9, missing: 9 }] }] };
  let html = el.dbCard();
  assert.ok(html.includes('data-fold="db_missing_hours"') && html.indexOf("Missing hours in statistics") < html.indexOf("Largest tables"), "the finding is a fold above the tables");
  assert.ok(!html.includes("sensor.c"), "closed at first");
  el.folds = { db_missing_hours: true };
  assert.ok(el.dbCard().includes("sensor.c"));
});

test("the overview counts an outage chain once, at its top: a device below an integration that is down is not counted again", () => {
  const { el } = panel("en");
  const cause = (id, kind, extra = {}) => ({ id, kind, object_type: kind === "device_down" ? "device" : "config_entry", object_id: id, name: id, follower_count: 1, total_followers: 1, child_ids: [], consumers: {}, impact: "high", ...extra });
  el.data = { ...DATA, causes: [cause("int", "integration_down"), cause("dev", "device_down", { parent_id: "int" }), cause("solo", "device_down")], findings: [] };
  const row = el.todoItems().find(i => i.key === "outages");
  assert.equal(row.count, 2);
  assert.equal(row.hintText, "1 integration, 1 device");
  el.data = { ...el.data, causes: [cause("int", "integration_down", { impact: "medium" }), cause("solo", "device_down")] };
  const items = el.todoItems(), groups = el.todoGroups(items);
  assert.ok(groups.red.some(i => i.key === "outages" && i.count === 1) && groups.open.some(i => i.key === "outages_open" && i.count === 1), "only \"look now\" is urgent, \"when you get to it\" is open");
});

test("maintenance on the to-do card is a group of its own with a head that folds it", () => {
  const { el } = panel("en");
  el.data = { ...DATA };
  const html = el.todoCard();
  if (el.todoGroups().care.length) assert.ok(html.includes('class="foldhd todogrp care"') && html.includes('data-fold="todo_care"'));
});

test("a top finding of the overview says what it is and since when, without the place in the config", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "automation.missing_entity", object_id: "automation.a1", classification: "broken_reference", confidence: 0.95, impact: "high", ignored: false, affected_object: "sensor.gone", first_detected_at: new Date(Date.now() - 3 * 864e5).toISOString(), evidence: [{ location: "actions[2]" }] };
  el.data = { ...DATA, findings: [f] };
  const row = el.overviewFinding(f);
  assert.ok(row.includes("Refers to entity sensor.gone") && row.includes("found ") && !row.includes("actions[2]") && row.includes("Look now"));
});

test("a hint row with nothing to show is a quiet line without a jump", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [] };
  const html = el.cleanupCard();
  const dup = html.slice(html.lastIndexOf("<", html.indexOf("Possible duplicate")) - 400, html.indexOf("Possible duplicate"));
  assert.ok(dup.includes('class="row zero"') && !dup.slice(dup.lastIndexOf('class="row')).includes("data-jump"));
});

test("the cleanup list offers its selection tools only with the first tick", () => {
  const { el } = panel("en");
  el.data = { ...DATA }; el.view = "cleanup";
  const idle = el.cleanupView();
  assert.ok(!idle.includes("data-sel-clear") && !idle.includes("data-plan-create") && !idle.includes("viewcount"), "without a pick and a filter: no pick bar and no count");
  el.cleanupSel = new Set(["x"]);
  assert.ok(el.cleanupView().includes("data-sel-clear") && el.cleanupView().includes("1 selected"));
});

test("a backup age reads vor 3 Tagen after vor and 3 Tage as a plain span", () => {
  const { el } = panel("de");
  assert.equal(el.t("backupAgo", { age: el.bhAge(72, true) }), "vor 3 Tagen");
  assert.equal(el.bhAge(72), "3 Tage");
});

test("a remote target that the newest backup did not reach is named instead of local only", () => {
  const { el } = panel("en");
  el.backup = { available: true, checks: [{ id: "setup", level: "ok", values: { agents: ["backup.local", "cloud.cloud"] } }] };
  assert.ok(el.bhText({ id: "targets", level: "note", values: { local: ["backup.local"], remote: [] } }).includes("Nabu Casa is set up as well"));
  el.backup.checks[0].values.agents = ["backup.local"];
  assert.ok(el.bhText({ id: "targets", level: "note", values: { local: ["backup.local"], remote: [] } }).startsWith("Local only"));
});

test("the To check tile of the backups says how many problems and hints it adds up", () => {
  const { el } = panel("en");
  const html = el.bhTiles({ checks: [], counts: { problem: 2, note: 1 }, backup_count: 3 });
  assert.ok(html.includes(">3<") && html.includes("2 problems, 1 hint"));
});

test("the sizes of the last backups are columns from zero with date, size and change as tooltip", () => {
  const { el } = panel("en");
  const MB = 1024 ** 2, b = n => ({ date: `2026-10-1${n}T10:00:00+00:00`, size: (800 + n * 10) * MB, own: false, partial: false });
  const html = el.bhSizes({ backups: [b(3), b(2), b(1)], checks: [] });
  assert.ok(html.includes('class="bhaxis"') && html.includes("+10 MB") && /height:\d+%/.test(html));
});

test("a battery entity that is unavailable stays in the battery list, counted, with a tile of its own", () => {
  const { el } = panel("en");
  const b = (id, state, status = "active") => ({ object_type: "entity", object_id: id, name: id, status, device_class: "battery", state, unit: "%" });
  el.data = { ...DATA, meta: { ...DATA.meta, low_battery_percent: 20 }, objects: [b("sensor.a", "50"), b("sensor.gone", "unavailable", "unavailable")] };
  el.batteryVoltRows = () => [];
  assert.equal(el.batteryRows().length, 2);
  const html = el.batteriesView();
  assert.ok(html.includes('data-battery-filter="unavailable"') && html.includes("reports nothing"));
});

test("the policies list shows its note and status columns only while a row has something for them, and switches hidden rows below the list", () => {
  const { el } = panel("en");
  el.data = { ...DATA };
  el.policies = { available: true, enabled: 1, violations: 1, rules: [{ id: "entity_area", enabled: true, count: 1, ignored: 1, items: [
    { object_type: "entity", object_id: "light.a", name: "A", key: "k1", ignored: false, by: null },
    { object_type: "entity", object_id: "light.b", name: "B", key: "k2", ignored: true, by: "user" }] }] };
  const heads = html => (html.match(/<th[^>]*>.*?<\/th>/g) || []).map(x => x.replace(/<[^>]+>/g, "").replace(/[↑↓]/g, "").trim());
  let html = el.policiesView();
  assert.ok(!heads(html).includes("Status") && !heads(html).includes("Note"), "nothing to show, no column");
  assert.ok(html.indexOf("data-policy-hidden") > html.indexOf("<table"), "the switch for hidden rows sits below the list");
  el.policyShowHidden = true;
  assert.ok(heads(el.policiesView()).includes("Status"));
});

test("a policy row that cannot be ticked has a greyed box that says why", () => {
  const { el } = panel("en");
  const box = el.polSelBox({ object_type: "automation", object_id: "automation.a", name: "A", key: "k", ignored: true, by: "label" });
  assert.ok(box.includes("disabled") && box.includes("by a label or an exception rule"));
});

test("a run finding keeps its figure and its hint apart", () => {
  const { el } = panel("en");
  const line = el.runsFindingLines({ findings: [{ kind: "failing", level: "warn", errors: 2, runs: 4, step: "action/1", step_count: 2 }] });
  assert.ok(/<\/span> <span class="fnote">/.test(line));
});

test("the state of an integration in the reliability view is named in words", () => {
  const { el } = panel("en");
  assert.equal(el.entryStateLabel("setup_retry"), "Retrying setup");
  assert.equal(el.entryStateLabel("something_new"), "something_new");
});

test("All of the unstable entities counts every one, and the list says it shows the most noticeable", () => {
  const { el } = panel("en");
  el.data = { ...DATA };
  const item = { entity_id: "sensor.a", name: "A", level: "flapping", episodes: 3, per_day: 1, total_seconds: 60, mean_seconds: 20, pattern_hour: null, used: 0 };
  const html = el.unstableCard({ window_days: 7, unstable: { items: [item], total: 31, excluded: 0 } });
  assert.ok(html.includes(">31<") && html.includes("the 1 most noticeable in the list") && html.includes("The 1 most noticeable of 31"));
});

test("a storage category is named in words with the system's name below, and its share is against the space in use", () => {
  const { el } = panel("en");
  const html = el.sysCategories([{ id: "addons_data", label: "apps_data", bytes: 25 }, { id: "media", label: "media", bytes: 75 }], 100);
  assert.ok(html.includes("App data") && html.includes("apps_data") && html.includes("25 %") && html.includes("75 %"));
});

test("the home functions have tiles per state, a plain description and no second title", () => {
  const { el } = panel("en");
  el.data = { ...DATA, monitor: [{ id: "a", name: "Door", description: "Opens the door", state: "problem", members: [], incident_open: true }, { id: "b", name: "Water", description: "", state: "ok", members: [], incident_open: false }] };
  const html = el.monitorView();
  assert.ok(html.includes('data-lf-set="monitor|state|problem"') && html.includes('<small class="muted u-block">Opens the door</small>'));
  assert.ok(!html.includes(el.t("monitorSubtitle")), "the explanation stands in the page head only");
});

test("a tile that clears the filters of a list is never marked itself", () => {
  const { el } = panel("en");
  el.lvState("x", "name", "asc");
  const html = el.sumTiles([{ label: "All", value: "3", lf: ["x", "", ""] }, { label: "Low", value: "1", lf: ["x", "level", "low"] }]);
  assert.ok(!html.includes('aria-pressed="true"'));
});

test("an integration row of the write load has a greyed box that says only its entities can be excluded", () => {
  const { el } = panel("en");
  el.data = { ...DATA };
  const html = el.stormGroupsList([{ key: "integrations:Hub", type: "integrations", items: [{ kind: "integration_share", title: "Hub", entry_id: "e1", load_share: 40, per_day: 10 }] }]);
  assert.ok(html.includes("disabled") && html.includes("An integration cannot be excluded"));
});

test("the tiles of Maintenance and Clean up keep one status pill each: what is open with its noun, or Nothing to do", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [], quarantine: [] };
  el.preflight = { counts: { total: 2 }, state: { updates: [] }, checks: [] }; el._pfFor = el.data;
  el.blueprints = { missing: 0, broken: 0 };
  const html = el.maintenanceView();
  assert.ok(html.includes(">2 updates<") && html.includes(">Nothing to do<") && html.includes("setpill slot"), "a noun on the number, Nothing to do in the pill, the slot kept");
  assert.ok(!html.includes("navfacts"), "no extra line below the hint");
  const tiles = el.cleanupView();
  assert.ok((tiles.match(/>Nothing to do</g) || []).length >= 3, "an empty job says so in its pill");
});

test("after a decision the list reads the findings again, so a device marked as known is no outage any more", async () => {
  const { el } = panel("en");
  const own = { key: "device.down|d1|", rule_id: "device.down", object_id: "d1", classification: "problem", confidence: 0.9, ignored: false, cause_id: "device_down:d1" };
  el.data = { ...DATA, findings: [own], causes: [{ id: "device_down:d1", kind: "device_down", object_type: "device", object_id: "d1", name: "Hub", finding_key: own.key, child_ids: [], consumers: {} }] };
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg.type); return msg.type === "ha_housekeeper/inventory" ? { ...DATA, findings: [{ ...own, ignored: true, cause_id: undefined }], causes: [] } : {}; } };
  el.render = () => {};
  el.decide = { key: own.key, kind: "keep", days: 0, reason: "known", error: "" };
  await el.commitDecide();
  assert.deepEqual(calls, ["ha_housekeeper/ignore", "ha_housekeeper/inventory"]);
  assert.equal(el.data.causes.length, 0, "the outages come from the server again");
});

test("hiding one finding asks for what, and a rule for the object hands over to the rule form", async () => {
  const { el } = panel("en");
  const finding = { rule_id: "entity.state_unavailable", classification: "unavailable", key: "entity.state_unavailable|light.a|", object_id: "light.a", confidence: 0.75, impact: "medium", ignored: false };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "light.a", name: "Hall lamp", status: "unavailable" }], edges: [], findings: [finding] };
  el.exc = { rules: [], areas: [], labels: [], integrations: [], domains: [], devices: [], entities: [] };
  const menu = el.rowMenu(finding);
  assert.ok(menu.includes("Handle …") && !menu.includes("Decide …") && !menu.includes("data-exc-for="), "one entry to the page, where deciding and the rule are");
  el.openDecide(finding.key);
  assert.ok(el.rowDecide(finding).includes('data-dseg="kind"') && el.rowDecide(finding).includes("What does it apply to?"), "the dialog asks for what");
  await el.openExceptionFor(["entity:light.a"]);
  assert.ok(el.excForm?.here, "all future findings: the rule form");
});

test("the rule of the selection bar counts objects, not findings", () => {
  const { el } = panel("en");
  const f = n => ({ rule_id: "entity.state_unavailable", classification: "unavailable", key: `k${n}`, object_id: "light.a", confidence: 0.75, impact: "medium", ignored: false });
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "light.a", name: "Hall lamp", status: "unavailable" }], edges: [], findings: [f(1), f(2)] };
  el.exc = { rules: [], areas: [], labels: [], integrations: [], domains: [], devices: [], entities: [] };
  el.findSel = new Set(["k1", "k2"]);
  assert.ok(!el.findSelBar([]).includes("data-fsel-exc"), "the rule is a scope of the hide dialog, not an entry");
  el.bulk = { kind: "status", state: "keep", reason: "", days: 30, error: "" };
  const form = el.bulkForm();
  assert.ok(form.includes('data-dseg="kind"') && form.includes("All of this kind") && form.includes("Only these findings"));
});

test("a decided finding has the same row menu as an open one; only its top block offers the way back", () => {
  const { el } = panel("en");
  const device = { object_type: "device", object_id: "d1", name: "Hub", status: "active" };
  el.data = { ...DATA, objects: [device], findings: [] };
  const f = { key: "device.down|d1|", rule_id: "device.down", object_id: "d1", classification: "problem", confidence: 0.9, ignored: false };
  el.findingKey = () => "device:d1";
  const open = el.rowMenu(f), known = el.rowMenu({ ...f, ignored: true, ignored_by: "user", ignore_info: { kind: "keep" } });
  assert.ok(open.includes("Handle …") && open.includes("data-quick-later") && !open.includes("Show again"));
  assert.ok(known.includes("Show again") && known.includes("Change status …") && !known.includes("Decide …"));
  assert.ok(open.includes("data-finding-note") && known.includes("data-finding-note"), "data-finding-note");
  assert.ok(!open.includes("data-watch-mark") && !known.includes("data-watch-mark"), "the note is a field of the decision in both");
});

test("a status on an outage says that its entities then count one by one and offers the mark instead", () => {
  const { el } = panel("en");
  const own = { key: "device.down|d1|", rule_id: "device.down", object_id: "d1", classification: "problem", confidence: 0.9, ignored: false };
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d1", name: "Hub", status: "active" }], findings: [own], causes: [{ id: "c", kind: "device_down", object_type: "device", object_id: "d1", name: "Hub", finding_key: own.key, follower_count: 5, child_ids: [], consumers: {} }] };
  el.findingKey = () => "device:d1";
  el.decide = { key: own.key, kind: "keep", days: 0, reason: "", error: "" };
  const form = el.decideForm(own);
  assert.ok(form.includes("5 entities behind it") && form.includes('data-dseg="object" data-dseg-kind="note"'), "the note is the field objects of the same dialog");
  el.data.objects[0].mark = { kind: "expected_offline" };
  assert.ok(!el.decideForm(own).includes('data-dseg-kind="note"'), "an object with a mark is not offered one again");
});

test("a mark on an object that has run without a gap for a month asks whether it is still needed", () => {
  const { el } = panel("en");
  const old = new Date(Date.now() - 40 * 864e5).toISOString(), fresh = new Date(Date.now() - 2 * 864e5).toISOString();
  const dev = id => ({ object_type: "device", object_id: id, name: id, status: "active", mark: { kind: "expected_offline" } });
  const ent = (id, device, since) => ({ object_type: "entity", object_id: id, name: id, status: "active", status_since: since, device_id: device });
  el.data = { ...DATA, objects: [dev("calm"), dev("busy"), ent("sensor.a", "calm", old), ent("sensor.b", "busy", fresh)], findings: [] };
  assert.equal(el.markQuietDays(el.data.objects[0]), 40);
  assert.equal(el.markQuietDays(el.data.objects[1]), null, "a short run asks nothing");
  assert.ok(el.marksCard().includes("no outage for 40 days – still needed?"));
});

test("a decision whose finding is away rests in the list of statuses, says how long it has been away and can be removed", () => {
  const { el } = panel("en");
  const long = new Date(Date.now() - 41 * 864e5).toISOString(), short = new Date(Date.now() - 3 * 864e5).toISOString();
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "cloud", name: "Cloud", status: "active" }, { object_type: "device", object_id: "hue", name: "Hue", status: "active" }],
    findings: [{ key: "h2", rule_id: "r", object_id: "sensor.b", ignored: true, ignored_by: "user", ignore_info: { kind: "keep", reason: "", until: null } }],
    resting_decisions: [{ key: "device.down|cloud|", kind: "keep", reason: "cancelled", until: null, seen: long }, { key: "device.down|hue|", kind: "keep", reason: "", until: null, seen: short }, { key: "entity.state_unavailable|sensor.gone|", kind: "ignore", reason: "", until: null, seen: long }] };
  const html = el.statusCard();
  assert.ok(html.includes("(4)") && html.includes("Waiting · finding away right now (3)"), "the resting ones count and stand under a head");
  assert.ok(html.indexOf('data-dec-sel="h2"') < html.indexOf("Waiting ·"), "the ones that hide come first");
  assert.ok(html.includes("not seen for 41 days – still needed?") && html.includes(">waits<") && html.includes("object is gone"));
  assert.ok(html.includes('data-ignore="device.down|cloud|" data-ignore-value="0"') && html.includes("Remove decision"), "a resting one is removed from its menu");
});

test("a reminder keeps Done in its row, changes and deletes through its menu, and several are done at once from the selection", async () => {
  const { el } = panel("en");
  const r = (id, name) => ({ id, name, interval_days: 30, last_done: "", history: [], due: "2026-11-01", days_left: 5, state: "soon", note: "" });
  el.data = { ...DATA, reminders: [r("r1", "Filter"), r("r2", "Descale")] };
  const html = el.remindersCard();
  assert.ok(html.includes('data-rem-done="r1"') && html.includes('class="menuitem" data-rem-edit="r1"') && html.includes('class="menuitem" data-rem-del="r1"') && html.includes('data-rem-sel="r2"'));
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg.reminder_id); return { reminders: el.data.reminders }; } };
  el.render = () => {};
  el.remSel = new Set(["r1", "r2"]);
  await el.remDonePicked();
  assert.deepEqual(calls, ["r1", "r2"]);
  assert.equal(el.remSel.size, 0);
});

test("the cleanup round sorts what the backend judged and keeps with the decision and the mark", async () => {
  const { el } = panel("en");
  const calls = [];
  const rows = [
    { finding_key: "k1", object_type: "entity", object_id: "sensor.a", name: "Old A", kind: "remove_entity", group: "safe", verdict: "ok", reasons: [], first_step: false },
    { finding_key: "k2", object_type: "automation", object_id: "automation.b", name: "Auto B", kind: "delete_automation", group: "look", verdict: "review", reasons: ["used_probable"], first_step: false },
    { finding_key: "k3", object_type: "entity", object_id: "sensor.c", name: "Dup C", kind: "merge", group: "look", reasons: [], duplicate_of: "sensor.e" },
  ];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type.endsWith("/cleanup_round") ? { rows } : {}; } };
  el.data = { ...DATA, findings: [{ key: "k1", rule_id: "entity.not_provided", object_id: "sensor.a", classification: "orphaned" }] };
  el.data.findings[0].watching = true;
  assert.equal(el.notProvidedRows().length, 0, "a watched entity is not offered for removal");
  delete el.data.findings[0].watching;
  el.openRound();
  await new Promise(r => setTimeout(r, 0));
  assert.ok(el.round.picked.has("k1") && !el.round.picked.has("k2"), "only the safe ones start picked");
  const html = el.roundView();
  assert.ok(html.includes("Safe to remove") && html.includes("Look first") && html.includes("Create plan (1)"));
  assert.ok(html.includes('data-round-merge="sensor.c"') && html.includes("possible duplicate of sensor.e"));
  el.refreshData = async () => {};
  await el.roundKeepOne("k1");
  const kinds = calls.map(c => c.type.split("/")[1] + (c.kind ? `:${c.kind}` : ""));
  assert.ok(kinds.includes("ignore:keep") && kinds.includes("mark_set:keep"));
});

test("keeping in the cleanup round leaves an existing note alone, sets none on an automation, and an undo asks only objects that can carry one", async () => {
  const { el } = panel("en");
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return {}; } };
  el.defaultDays = () => 90;
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "entity", object_id: "sensor.m", name: "M", mark: { kind: "expected_offline" } }, { object_type: "entity", object_id: "sensor.n", name: "N" }], findings: [
    { key: "k1", rule_id: "entity.not_provided", object_id: "sensor.m", classification: "orphaned" },
    { key: "k2", rule_id: "automation.stale", object_id: "automation.b", classification: "stale" },
    { key: "k3", rule_id: "entity.not_provided", object_id: "sensor.n", classification: "orphaned" },
  ] };
  assert.equal(await el.roundKeepOne("k1"), null, "the note it already has stays");
  assert.equal(await el.roundKeepOne("k2"), null, "an automation carries no note");
  assert.equal(await el.roundKeepOne("k3"), "entity:sensor.n");
  assert.deepEqual(calls.filter(c => c.type.endsWith("/mark_set")).map(c => c.object_id), ["sensor.n"]);
  calls.length = 0;
  await el.fcClearMarks(["automation:automation.b", "entity:sensor.n"]);
  assert.deepEqual(calls.map(c => `${c.type.split("/")[1]}:${c.object_type}`), ["mark_clear:entity"]);
});

test("a cleanup round that was cut off says so", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [] };
  el.round = { rows: [], picked: new Set(), error: "", limited: true, total: 2500 };
  const html = el.roundView();
  assert.ok(html.includes("2,500 objects are unneeded") || html.includes("2.500 objects are unneeded") || html.includes("2500 objects are unneeded"));
});

test("a finding someone started to fix is in work, and an expired start leaves a note", async () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [] }; el.journal = [];
  const f = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a", in_work: { started_at: "2026-10-20T10:00:00+00:00", progress_at: "2026-10-20T10:00:00+00:00" } };
  assert.ok(el.inWork(f) && !el.inWork({ ...f, in_work: undefined }) && !el.inWork({ ...f, ignored: true }));
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { in_work: null, work_expired: { started_at: "2026-10-01T10:00:00+00:00" } }; } };
  el.data.findings = [{ ...f }]; el.fixKey = "k"; el.view = "fix"; el.render = () => {};
  await el.fixWork(false);
  assert.equal(calls[0].active, false);
  assert.ok(!el.data.findings[0].in_work && el.data.findings[0].work_expired);
});

test("the quick look of the Fix page says looks fixed or not yet, and the watch stops when the page is left", async () => {
  const cleared = [];
  const { el } = panel("en", { window: { setInterval: () => 7, clearInterval: id => cleared.push(id) } });
  const answers = [{ result: "open", detail: "unavailable" }, { result: "fixed", detail: "21" }];
  el._hass = { language: "en", callWS: async () => answers.shift() };
  el.data = { ...DATA, findings: [{ key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a" }] };
  el.fixKey = "k"; el.view = "fix"; el.render = () => {};
  const f = el.data.findings[0];
  await el.fixLook();
  assert.ok(el.fixCheck(f).includes("Not fixed yet (unavailable)"));
  await el.fixLook();
  assert.ok(el.fixCheck(f).includes("Looks fixed") && el.fixCheck(f).includes("next regular scan decides"));
  el.startFixWatch();
  assert.equal(el._fixTimer, 7);
  el.view = "overview";
  el.stopFixWatch();
  assert.equal(el._fixTimer, null);
  assert.deepEqual(cleared, [7]);
});

test("the first cleanup is offered, opens each stage as a list filter and puts the rest off after one confirmation", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const calls = [];
  const fc = { state: { started_at: "2026-10-22T08:00:00+00:00", start_count: 60, stage: 1, done: [], finished_at: null }, offered: false, open: 60, later_days: 90, stages: { 1: ["a"], 2: [], 3: ["b"], 4: ["c"], 5: ["d", "e"] } };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type.endsWith("/first_cleanup_later") ? { ...fc, put_off: 2 } : fc; } };
  const f = (key, impact) => ({ key, rule_id: "entity.state_unavailable", object_id: `sensor.${key}`, classification: "unavailable", impact });
  el.data = { ...DATA, findings: ["a", "b", "c", "d", "e"].map(k => f(k, "low")) };
  el.refreshData = async () => {}; el.render = () => {};
  el.fc = { ...fc, offered: true };
  assert.ok(el.firstCleanupOffer().includes("60 findings are open") && el.firstCleanupOffer().includes("data-fc-dismiss"));
  el.fc = fc;
  assert.equal(el.firstCleanupOffer(), "", "begun: no offer");
  el.view = "firstcleanup";
  assert.ok(el.fcWizOn());
  let html = el.wizardView();
  assert.equal(el.fcWiz.step, 1, "a begun cleanup goes on at its stage");
  assert.ok(html.includes("Stage 1 of 5") && html.includes("Look now") && html.includes("1 card left"));
  assert.ok(html.includes('data-fc-pick="keep"') && html.includes('data-fc-pick="snooze"') && html.includes('data-fc-pick="ignore"') && (html.match(/class="fixfoot"/g) || []).length === 1, "a stage shows one card with the answers in a list and one foot");
  el.fcWizSet(3);
  el.fcLook(true);
  assert.equal(el.view, "findingsNav");
  assert.deepEqual(el.visibleFindings().map(x => x.key), ["b"], "the list shows only the stage");
  assert.ok(!el.findingsView().includes("data-fc-open"), "inside the tour the list carries no entry to it");
  await el.fcDecide("a", "keep");
  assert.ok(el.data.findings.find(x => x.key === "a").ignored && el.fcToast?.edit, "one click saves; the note offers to undo and to change it");
  el.fcPrev();
  await new Promise(r => setTimeout(r, 0));
  assert.ok(!el.data.findings.find(x => x.key === "a").ignored && el.fcLogGet().length === 0, "undone: open again, gone from the log");
  el.fcWizSet(5);
  html = el.wizardView();
  assert.ok(html.includes("Put all 2 off"));
  let left = "";
  el.confirmAsk = text => { left = text; };
  el.fcWizNext();
  assert.ok(left.includes("2 are still open"), "next with findings left asks first");
  el.clearFindingFilters();
  assert.equal(el.findingStage, 0);
  el.fc = fc;
  let asked = "";
  el.confirmAsk = (text, run) => { asked = text; return run(); };
  await el.fcLater(30);
  assert.ok(asked.includes("2 findings") && asked.includes("30 days"));
  const later = calls.find(c => c.type.endsWith("/first_cleanup_later"));
  assert.equal(later.days, 30);
});

test("a missing target has Fix all n in its menu, and its page replaces or removes at every place that names it", async () => {
  const { el } = panel("en");
  const calls = [];
  const f = (key, rule, object_id) => ({ key, rule_id: rule, object_id, topic: "broken_references", classification: "broken_reference", affected_object: "sensor.gone", cause_id: "entity_missing:sensor.gone", impact: "medium" });
  const findings = [f("k1", "automation.missing_entity", "automation.a"), f("k2", "script.missing_entity", "script.b"), f("k3", "automation.missing_entity", "automation.c")];
  const cause = { id: "entity_missing:sensor.gone", kind: "entity_missing", object_type: "entity", object_id: "sensor.gone", name: "sensor.gone", virtual: true, follower_count: 3, total_followers: 3, follower_keys: ["k1", "k2", "k3"], parent_id: null, child_ids: [] };
  el.data = { ...DATA, findings, causes: [cause], objects: [] };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type.endsWith("/fix_ways") ? { ways: [{ way: "replace_target", kind: "panel", target: "sensor.gone", suggestion: "sensor.new", enabled: true }, { way: "remove_reference", kind: "panel", target: "sensor.gone", enabled: true }, { way: "open_editor", kind: "panel" }] } : {}; } };
  el.render = () => {};
  assert.ok(el.rowMenu(findings[0]).includes('data-fix-all="entity_missing:sensor.gone"') && el.rowMenu(findings[0]).includes("Fix all 3"));
  el.openFixAll(cause.id);
  assert.equal(el.fixKey, "k1", "an automation stands for the page");
  await new Promise(r => setTimeout(r, 0));
  const html = el.fixView();
  assert.ok(html.includes("3 places refer to it") && html.includes("2 automations, 1 script") && html.includes('data-fix-way="way:remove_reference"') && html.includes("data-fix-replace") && !html.includes("Open in Home Assistant"));
  el.fixPick = "way:remove_reference";
  assert.ok(el.fixView().includes("Remove from 2 automations"), "the way picked has its button in the foot");
  let plan = null;
  el.fcPlanStart = async (key, requests) => { plan = { requests }; };
  const root = { querySelectorAll: sel => sel === "[data-fix-remove-all]" ? [{ dataset: { fixRemoveAll: "sensor.gone" }, set onclick(fn) { this._fn = fn; fn.__el = this; plan = { fn }; } }] : [], querySelector: () => null };
  el.bindFix(root);
  await plan.fn();
  assert.deepEqual(plan.requests.map(r => r.object_id), ["automation.a", "automation.c"]);
  assert.equal(plan.requests[0].fix, "remove_reference");
});

test("the ways of an unused automation stay in view, deleting is the last and soft red, and the round is a link", async () => {
  const { el } = panel("en");
  const f = { key: "k2", rule_id: "automation.stale", object_id: "automation.a", topic: "unneeded", impact: "medium" };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "automation", object_id: "automation.a", name: "Auto A", status: "enabled", last_triggered: new Date(Date.now() - 112 * 864e5).toISOString() }] };
  el._hass = { language: "en", callWS: async () => ({ ways: [{ way: "disable_automation", kind: "panel", recommended: true }, { way: "delete_automation", kind: "panel" }, { way: "cleanup_round", kind: "panel" }] }) };
  el.render = () => {};
  el.openFix("k2");
  await new Promise(r => setTimeout(r, 0));
  const html = el.fixView();
  assert.ok(!html.includes("Other ways"));
  assert.ok(html.indexOf('data-fix-way="way:disable_automation"') < html.indexOf('data-fix-way="way:delete_automation"') && html.includes("disable_entity"), "disabling first, deleting last; the recommended one starts its plan from the foot");
  el.fixPick = "way:delete_automation";
  const del = el.fixView();
  assert.ok(del.includes("btn dangersoft\" data-fc-plan") && del.includes("delete_automation") && del.includes("</ha-icon>Preview: Delete the automation</button>"), "deleting is soft red and starts its plan in the page");
  assert.ok(html.includes("fixfold") && html.includes("data-fix-round") && !html.includes("fixWay_cleanup_round"), "the round is an entry of the menu");
  assert.ok(html.includes("</ha-icon>Preview: Disable the automation</button>") && html.includes("<b>Delete the automation</b>") && !html.includes("<strong>Disable the automation") && html.includes("Sort it out") && html.includes("Not triggered for 112 days") && html.includes("fixhead"));
});

test("an entity that is down is disabled first and removed after its quarantine, a device cannot be removed from the selection", () => {
  const { el } = panel("en");
  const down = { key: "k1", rule_id: "entity.state_unavailable", object_id: "sensor.a", topic: "down", classification: "unavailable" };
  const item = { object_type: "entity", object_id: "sensor.a", status: "unavailable" };
  el.data = { ...(el.data || {}), meta: { ...(el.data?.meta || {}), quarantine_days: 14 }, quarantine: [] };
  assert.deepEqual([el.findingSteps(down, item).remove, el.findingSteps(down, item).disable], [false, true]);
  assert.ok(JSON.stringify(el.findingActionGroups(down)).includes("You can remove it after 14 days") && !JSON.stringify(el.findingActionGroups(down)).includes("data-find-remove"));
  el.data.quarantine = [{ object_type: "entity", object_id: "sensor.a", since: new Date(Date.now() - 15 * 864e5).toISOString() }];
  assert.equal(el.findingSteps(down, item).remove, true);
  assert.equal(el.findingSteps(down, { ...item, reason: "not_provided" }).remove, true);
  assert.equal(el.findingSteps({ key: "k2", rule_id: "device.down", object_id: "d1", topic: "down" }, { object_type: "device" }).remove, false);
});

test("the line under the name of a cleanup card links the area and the integration, and keeps a name that is the object itself out", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "area", object_id: "wash", name: "Laundry" }, { object_type: "config_entry", object_id: "e1", name: "zha", domain: "zha" }, { object_type: "entity", object_id: "sensor.t", name: "Temp", area_id: "wash", config_entry_id: "e1" }, { object_type: "config_entry", object_id: "e2", name: "Hue", domain: "hue" }] };
  const line = el.fcObjectLine(el.findObject("entity:sensor.t"));
  assert.ok(line.includes('data-object="area:wash"') && line.includes(">Laundry<") && line.includes('data-object="config_entry:e1"'));
  assert.ok(!el.fcObjectLine(el.findObject("config_entry:e2")).includes("Hue"));
  // A card names an entity behind its device, and the line under it leaves the device out.
  el.data = { ...el.data, objects: [...el.data.objects, { object_type: "device", object_id: "d1", name: "Plug" }, { object_type: "entity", object_id: "sensor.p", name: "Power", device_id: "d1" }] };
  const card = el.fcCardName(el.findObject("entity:sensor.p"), "Power", "Power");
  assert.ok(card.plain === "Plug · Power" && card.html.includes('data-object="device:d1"'));
  assert.ok(!el.fcObjectLine(el.findObject("entity:sensor.p"), card.named).includes("Plug"));
  assert.equal(el.fcCardName(el.findObject("entity:sensor.p"), "Plug power", "Plug power").plain, "Plug power");
});

test("an action has one name wherever it stands: menus, rows and buttons say the same", () => {
  const groups = [
    ["actDisableAuto", "fixWay_disable_automation"], ["autoDelete", "fixWay_delete_automation"],
    ["actReload", "fixWay_reload"],
    ["actReplaceThis", "actReplaceTwin", "fixWay_replace_entity"],
    ["fcNoteTitle", "actMark", "markSet", "fcTake", "fixWay_mark"], ["excCreate", "actRule"], ["actExchange", "fixWay_exchange"],
    ["fixWay_object_actions", "fixOpenActions"], ["fcKeep", "decideKind_keep"],
  ];
  for (const lang of ["de", "en"]) {
    const { el } = panel(lang);
    for (const keys of groups) assert.equal(new Set(keys.map(k => el.t(k))).size, 1, `${lang}: ${keys.join(", ")}`);
  }
});

test("an action has one icon: the fix page takes it from the same list as the menus", () => {
  const src = fs.readFileSync(SOURCE, "utf8");
  for (const [way, id] of [["reload", "reload"], ["exchange", "exchange"], ["replace_entity", "replace"], ["disable_automation", "disableAuto"], ["delete_automation", "deleteAuto"], ["mark", "mark"]]) {
    assert.ok(src.includes(`${way}: ACTION_LOOK.${id}.icon`), way);
  }
  assert.ok(!src.includes('exit("ignore", "mdi:flag-outline")'), "the false-alarm icon is the one of the status form");
});

test("an action has one name in every language, too", () => {
  const dir = new URL("../custom_components/ha_housekeeper/frontend/i18n/", import.meta.url);
  const groups = [["fcNoteTitle", "actMark", "markSet", "fcTake", "fixWay_mark"], ["fcKeep", "decideKind_keep"], ["actReload", "fixWay_reload"], ["actExchange", "fixWay_exchange"], ["actDisableAuto", "fixWay_disable_automation"]];
  for (const file of fs.readdirSync(dir).filter(n => n.endsWith(".json"))) {
    const d = JSON.parse(fs.readFileSync(new URL(file, dir), "utf8"));
    for (const keys of groups) {
      const have = keys.filter(k => d[k] !== undefined);
      assert.ok(have.length >= 2 && new Set(have.map(k => d[k])).size === 1, `${file}: ${keys.join(", ")}`);
    }
    assert.ok(d.fcRecTake.startsWith(d.fcNoteTitle), `${file}: the recommendation names the note as it is called`);
  }
});

test("the page Fix recommends what the cleanup recommends for a rule, a long silence and the auto-pause, and shows nothing of the single object for several", async () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({ ways: [{ way: "mark", kind: "panel", recommended: true, enabled: true }] }) };
  el.render = () => {};
  const unk = { key: "k1", rule_id: "entity.state_unknown", object_id: "sensor.a", classification: "unknown", topic: "down", impact: "low", ignored: false, value_at_times: true, evidence: [], first_detected_at: new Date(Date.now() - 5 * 864e5).toISOString() };
  const stale = { key: "k2", rule_id: "entity.stale", object_id: "sensor.b", topic: "stale", impact: "low", ignored: false, evidence: [{ idle_hours: 2000, limit_hours: 24 }] };
  const down = { key: "k3", rule_id: "config_entry.not_loaded", object_id: "e1", classification: "unavailable", topic: "down", impact: "medium", ignored: false, evidence: [{ kind: "setup_in_progress" }], first_detected_at: new Date(Date.now() - 47 * 3600000).toISOString() };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", device_id: "d" }, { object_type: "entity", object_id: "sensor.b", name: "B" }, { object_type: "config_entry", object_id: "e1", name: "L" }], causes: [], findings: [unk, stale, down] };
  el.autoPause = { pausable: [{ entry_id: "e1" }], paused: [] };
  el.excTargetOf = () => ({});
  el.openFix("k1"); await new Promise(r => setTimeout(r, 0));
  const seg = (html, attr) => html.split('<label class="fixopt').find(x => x.includes(attr)) || "";
  const foot = html => html.split('<div class="fixfoot">')[1] || "";
  const tile = (html, k) => html.split('<label class="fixopt').find(x => x.includes(`data-fix-sort="${k}"`)) || "";
  assert.ok(tile(el.fixDecide(unk), "unknown").includes("pill ok"), "the rule for unknown is the recommended entry of \"Sort it out\"");
  el.openFix("k2"); await new Promise(r => setTimeout(r, 0));
  assert.ok(!/btn primary"[^>]*data-watch-mark/.test(el.fixDecide(stale)), "a long silence is looked at, not noted");
  el.openFix("k3"); await new Promise(r => setTimeout(r, 0));
  assert.ok(seg(el.fixDecide(down), "data-ap-send").includes("pill ok") && foot(el.fixDecide(down)).includes('data-ap-send="e1"'), "the recommended pause has its label and is the button of the foot");
  el.data.meta = { ...(el.data.meta || {}), protection: "read_only" };
  el.fixPick = 'obj:data-ap-send="e1"';
  assert.ok(/data-ap-send="e1" disabled/.test(foot(el.fixDecide(down))), "no pause in the mode that changes nothing");
});

test("a note on a device people switch off, or 'only on at times' on any device, stays when it reports again", () => {
  const { el } = panel("en");
  el.render = () => {};
  const f = { key: "k1", rule_id: "device.down", object_id: "d1", ignored: false, switch_off: true };
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d1", name: "TV" }, { object_type: "device", object_id: "d2", name: "Lamp" }], findings: [f, { ...f, key: "k2", object_id: "d2", switch_off: false }] };
  el.openMark("device:d1");
  assert.equal(el.markForm.autoClear, false);
  el.openMark("device:d2");
  assert.deepEqual([el.markForm.days, el.markForm.autoClear], [0, false]);
  el.markForm.kind = "spare"; // another kind on a device nobody switches off is lifted as before
  el.markDefaults(el.markForm);
  assert.deepEqual([el.markForm.days, el.markForm.autoClear], [365, true]);
});

test("a finding hidden because the sensor follows its device says so and counts as known", () => {
  const { el } = panel("en");
  const f = { key: "k1", rule_id: "entity.state_unknown", object_id: "sensor.a", ignored: true, ignored_by: "pattern", follows_device: { returns: 3 } };
  assert.equal(el.decidedState(f), "known");
  const why = el.hiddenWhy(f);
  assert.ok(why.includes("Comes and goes") && why.includes("3 times"));
});

test("the settings have a switch for sensors that come and go; saving sends the option", async () => {
  const { el } = panel("en");
  el.render = () => {};
  el.data = { ...DATA, meta: { ...(DATA.meta || {}), hide_comes_and_goes: true } };
  assert.match(el.comesGoesCard(), /data-comes-switch checked/);
  el.data = { ...DATA, meta: { ...(DATA.meta || {}), hide_comes_and_goes: false } };
  el.comesGoesDraft = true;
  assert.ok(el.comesGoesCard().includes("data-comes-save"), "a changed switch can be saved");
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return {}; } };
  await el.saveComesGoes();
  assert.equal(JSON.stringify(sent[0]), JSON.stringify({ type: "ha_housekeeper/set_options", hide_comes_and_goes: true }));
});

test("a row of the cleanup card with nothing to say is not shown, the recommendation always is", () => {
  const { el } = panel("en");
  const html = el.fcInfoHtml([{ id: "duration", label: "Duration", text: "for 1 min", empty: false }, { id: "state", label: "State", text: "No information", empty: true }, { rec: true, label: "Recommendation", head: "Later.", text: "It comes back." }], "entity:x");
  assert.ok(html.includes("for 1 min") && html.includes("Later.") && !html.includes("No information"));
  assert.equal(el.fcInfoHtml([{ id: "state", label: "State", text: "No information", empty: true }], "entity:x"), "");
});

test("the cleanup round and the suggestions of stage 2 use the same tiles, each with its sentence inside", () => {
  const { el } = panel("en");
  el.render = () => {};
  const row = key => ({ finding_key: key, object_type: "entity", object_id: `sensor.${key}`, name: key, kind: "remove_entity", group: "safe", reasons: [] });
  el.data = { ...DATA, findings: [], objects: [] };
  el.round = { rows: [row("a"), row("b")], picked: new Set(["a"]), error: "" };
  const end = el.fcRoundEnd([row("a")], "", "");
  assert.ok(end.includes('class="fixgrid"') && end.includes("data-fc-rplan") && end.includes("Shows every change as a preview") && !/class="fcact[ "]/.test(end));
  const collect = el.fcRoundCollect([row("a"), row("b")], [row("a")], "", "");
  assert.ok(collect.includes("Mark all 2 for removal") && collect.includes('data-fc-pick="single"') && collect.includes('class="fixgrid"') && collect.includes('<label class="fixopt'));
  assert.equal(el.t("fcTake"), "Set an object note");
});

test("the head of an outage and of a failing automation is the object and chips; the last failure stays a row", async () => {
  const { el } = panel("en");
  const down = { key: "k3", rule_id: "device.down", object_id: "d1", topic: "down", impact: "high", confidence: 0.9, confidence_level: "high", first_detected_at: new Date(Date.now() - 3 * 864e5).toISOString() };
  el.data = { ...DATA, findings: [down], causes: [], objects: [{ object_type: "device", object_id: "d1", name: "Washer" }] };
  el._hass = { language: "en", callWS: async () => ({ ways: [] }) };
  el.render = () => {};
  el.openFix("k3");
  await new Promise(r => setTimeout(r, 0));
  let html = el.fixView();
  assert.ok(html.includes("fixhead") && html.includes("fixchip bad") && html.includes("90 % sure") && /data-object="device:d1"[^>]*>Washer<\/button> has been down/.test(html), "the name is the link inside the question");
  assert.ok(!html.includes("fcirow"));
  el.fixFailure = { failure: { step: "3", error: "boom" } };
  html = el.fixUnderstand(down);
  assert.ok(html.includes("fixhead") && html.includes('class="fixline"') && html.includes("boom"), "the last failure is a line of its own in the head");
});

test("the own ways of a finding keep their cards when its object exists, and only the object's plans are grouped", async () => {
  const { el } = panel("en");
  const f = { key: "k1", rule_id: "automation.missing_entity", object_id: "automation.a", topic: "broken_references", classification: "broken_reference", affected_object: "sensor.gone", impact: "medium" };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "automation", object_id: "automation.a", name: "Auto A" }] };
  el._hass = { language: "en", callWS: async () => ({ ways: [{ way: "replace_target", kind: "panel", target: "sensor.gone", suggestion: "sensor.new", enabled: true }, { way: "object_actions", kind: "panel" }] }) };
  el.render = () => {};
  el.openFix("k1");
  await new Promise(r => setTimeout(r, 0));
  const html = el.fixView();
  assert.ok(html.includes('data-fix-way="way:replace_target"') && html.includes("All actions of this object") && !html.includes("Other ways"));
  el.fixPick = "way:replace_target";
  assert.ok(el.fixView().includes("data-fix-replace"), "the way picked has its button in the foot");
});

test("a possible duplicate with a working twin recommends replacing it, and the round loses its badge", async () => {
  const { el } = panel("en");
  const f = { key: "entity:sensor.a", rule_id: "entity.possible_duplicate", object_id: "sensor.a", topic: "unneeded", classification: "orphaned", affected_object: "sensor.b" };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", duplicate_of: "sensor.b" }, { object_type: "entity", object_id: "sensor.b", name: "B" }] };
  el._hass = { language: "en", callWS: async () => ({ ways: [{ way: "cleanup_round", kind: "panel", recommended: true }] }) };
  el.render = () => {};
  el.openFix("entity:sensor.a");
  await new Promise(r => setTimeout(r, 0));
  const html = el.fixView(), rows = html.split('<div class="fixpane"')[0];
  assert.equal((rows.match(/pill ok/g) || []).length, 1);
  assert.equal((html.match(/btn primary/g) || []).filter(x => x).length, 1);
  assert.ok(rows.indexOf('data-fix-way="obj:data-act-replace') < rows.indexOf("data-fix-round") && html.split('<div class="fixfoot">')[1].includes("replace_references"), "replacing it is the recommended row and the button of the foot; the round is in the menu");
});

test("a failed load of the exception rules is no empty list: nothing is saved over the real rules", async () => {
  const { el } = panel("en");
  const calls = [];
  el.data = { ...DATA };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg.type); throw new Error("timeout"); } };
  el.render = () => {}; el.failed = () => {};
  await el.loadExceptions();
  assert.equal(el.exc, undefined);
  assert.ok(el.exceptionsView().includes("data-exc-reload"));
  assert.equal(await el.saveExceptions([], null), false);
  assert.ok(!calls.includes("ha_housekeeper/exceptions_set"));
});

test("the list selection comes back when the page Fix is left by any way, and trimming keeps what is still to be excluded", async () => {
  const { el } = panel("en");
  const f = { key: "a", rule_id: "entity.state_unavailable", object_id: "sensor.x", classification: "unavailable", impact: "low" };
  el.data = { ...DATA, findings: [f], causes: [] };
  el._hass = { language: "en", callWS: async () => ({ ways: [] }) };
  el.findSel = new Set(["a"]);
  el.openFix("a");
  assert.equal(el.findSel.size, 0, "the page decides on its own selection");
  el.view = "findingsNav"; el.render();
  assert.deepEqual([...el.findSel], ["a"], "the list gets its selection back, also without the way back");

  el.excludedIds = () => new Set(["sensor.done"]);
  el.excludeSel = new Set(["sensor.new", "sensor.done"]);
  el._hass.callWS = async () => ({ plan_id: "p1", status: "dry_run", actions: [], summary: {} });
  el.render = () => {};
  await el.trimPlan();
  assert.deepEqual([...el.excludeSel], ["sensor.new"], "the one not excluded yet stays picked, so its YAML can still be copied");
});

test("everyday counts have a singular, and a count without one keeps its plural", () => {
  const { el } = panel("en");
  assert.equal(el.tCount("polCount", 1), "1 violation");
  assert.equal(el.tCount("polCount", 3), "3 violations");
  assert.equal(el.tCount("oftenGroup", 1, { device: "Lamp" }), "Lamp: 1 entity");
  const de = panel("de").el;
  assert.equal(de.tCount("daysValue", 1), "1 Tag");
  assert.equal(de.tCount("mtChecks", 1), "1 Prüfungen", "no singular text: the plural stays");
});

test("the diagnostics keep no entity IDs or registry IDs from an error text", () => {
  const { el } = panel("en");
  el.noteError("action", new Error("sensor.kitchen_temp is gone, entry 0123456789abcdef0123456789abcdef, panel.js:12"));
  const message = el._recentErrors[0].message;
  assert.ok(message.includes("sensor.…") && !message.includes("kitchen_temp") && !message.includes("0123456789abcdef") && message.includes("panel.js:12"));
});

test("a decided list shows only its findings, not the outages that explain nothing there", () => {
  const { el } = panel("en");
  const cause = { id: "outage-z", kind: "integration_down", object_type: "config_entry", object_id: "z", name: "Cloud", follower_count: 1, total_followers: 1, child_ids: [], consumers: {}, impact: "high" };
  const f = (key, ignore_info) => ({ key, rule_id: "entity.unused", object_id: key, classification: "unused", confidence: 0.9, impact: "low", ignored: Boolean(ignore_info), ignored_by: ignore_info ? "user" : null, ignore_info });
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "config_entry", object_id: "z", name: "Cloud" }], causes: [cause], findings: [f("a", { kind: "snooze" }), f("b", { kind: "keep" }), { ...f("c"), cause_id: cause.id }] };
  for (const status of ["snoozed", "known", "hidden"]) {
    el.findingStatus = status;
    assert.ok(!el.findingsView().includes('data-fold="og:config_entry:z"'), status);
  }
  el.findingStatus = "";
  assert.ok(el.findingsView().includes('data-fold="og:config_entry:z"'));
});

test("the first cleanup shows the findings of one object as one card and answers them together", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const calls = [];
  const fc = { state: { started_at: "2026-10-22T08:00:00+00:00", start_count: 3, stage: 3, done: [], finished_at: null }, offered: false, open: 3, later_days: 90, stages: { 1: [], 2: [], 3: ["a", "b", "c"], 4: [], 5: [] } };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return fc; } };
  const f = (key, object_id) => ({ key, rule_id: "entity.unused", object_id, classification: "unused", impact: "medium", ignored: false });
  el.data = { ...DATA, findings: [f("a", "sensor.x"), f("b", "sensor.x"), f("c", "sensor.y")] };
  el.refreshData = async () => {}; el.reloadAfterDecision = async () => {}; el.render = () => {};
  el.fc = fc; el.view = "firstcleanup";
  el.fcWiz = { step: 3, look: false, on: true };
  assert.equal(JSON.stringify(el.fcUnits(3).map(u => u.map(x => x.key))), '[["a","b"],["c"]]', "findings of one object are one card");
  const html = el.wizardView();
  assert.ok(html.includes("What is affected (2 findings)") && html.includes("2 cards left"));
  await el.fcDecide(["a", "b"], "keep");
  assert.equal(calls.filter(c => c.type.endsWith("/ignore")).length, 2);
  assert.ok(el.data.findings.slice(0, 2).every(x => x.ignored) && el.fcLogGet().length === 1 && el.fcLogGet()[0].n === 2);
  await el.fcUndo(el.fcToast.id);
  assert.ok(el.data.findings.every(x => !x.ignored), "one step back lifts both");
});

test("a card of the cleanup recommends one answer from its facts, never keeping, and Fix unfolds its ways in the card", () => {
  const { el } = panel("en");
  const ago = hours => new Date(Date.now() - hours * 3600000).toISOString();
  const f = (key, rule, classification, hours) => ({ key, rule_id: rule, object_id: key, classification, impact: "low", ignored: false, first_detected_at: ago(hours) });
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d", name: "Echo" }], causes: [], findings: [] };
  const short = el.fcRecCard(f("a", "device.down", "unavailable", 9), "device:d"), long = el.fcRecCard(f("b", "device.down", "unavailable", 30), "device:d");
  const broken = el.fcRecCard(f("c", "automation.missing_entity", "broken_reference", 1), "automation:c");
  assert.deepEqual([short.act, long.act, broken.act], ["later", "mark", "fix"], "a device that is only offline has nothing to fix: a long outage recommends the mark");
  assert.ok(long.body.includes("cannot repair"));
  assert.ok(short.body.includes("9 hr") || short.body.includes("9 h"), "the reason names how long it is down");
  const html = el.fcInfoHtml([el.fcRecRow(short)], "device:d");
  assert.ok(html.includes("fcirec") && html.includes("Recommendation") && html.includes(short.head));
  assert.ok(el.fcActBox([{ items: [{ attr: "data-x", label: "A", icon: "mdi:x", hint: "b", rec: true }] }]).includes("Recommended"));
  const card = el.fcOptions({ f: f("b", "device.down", "unavailable", 30), keys: ["b"], key: "device:d", obj: el.findObject("device:d"), many: false, rec: long, chosen: "", kattr: "", opt: k => `data-fc-opt="${k}"` });
  assert.ok(/data-fc-pick="mark"[^>]*checked/.test(card) && card.includes("data-mark-form") && card.includes('data-fc-pick="snooze"'), "the recommended answer is picked with its form beside the list, the others in the list");
  assert.ok(!card.includes("data-fc-object") && !card.includes("data-fc-fix"), "the page of the object is no way of fixing");
});

test("a way of Fix that Housekeeper runs itself is judged in the card: preview, one click, result with undo", async () => {
  const { el } = panel("en");
  const obj = { object_type: "entity", object_id: "sensor.gone", name: "Gone", reason: "not_provided", status: "active" };
  const finding = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.gone", classification: "orphaned", impact: "low", ignored: false };
  el.data = { ...DATA, objects: [obj], causes: [], findings: [finding] };
  const ways = el.fixItems(obj, "entity:sensor.gone").items;
  assert.equal(JSON.stringify(ways.find(w => w.plan)?.plan), JSON.stringify({ kind: "remove_entity", object_id: "sensor.gone" }));
  assert.ok(el.fcWayEntries(finding, "entity:sensor.gone", obj, true).entries.map(e => e.html).join("").includes("data-fc-plan="), "the way offers a preview in the card");
  const plan = { plan_id: "p", status: "dry_run", created_at: new Date().toISOString(), actions: [{ kind: "remove_entity", object_id: "sensor.gone", name: "Gone", executable: true, verdict: "ok", reasons: [] }] };
  el._hass = { language: "en", callWS: async () => plan };
  el.render = () => {};
  await el.fcPlanStart("entity:sensor.gone", ways.find(w => w.plan).plan);
  let html = el.fcPlanBlock();
  assert.ok(html.includes("data-fc-plan-run") && html.includes("Gone") && html.includes("data-fc-plan-drop"));
  // On a card of the stage a plan is only added; the card is answered and the plans of the stage run together.
  el.fcWiz = { step: 1, on: true }; el.view = "findingsNav";
  el.fcCardCtx = { n: 1, keys: ["k"], f: finding, key: "entity:sensor.gone" };
  el.fcLogAdd = e => { const full = { id: "x1", ...e }; el.fcLogGet().push(full); return full; };
  el.fcQueueAdd("entity:sensor.gone", ways.find(w => w.plan).plan, "Remove");
  assert.equal(JSON.stringify([el.fcQueued(1).map(q => q.id), el.fcSkipped(1).has("k")]), '[["x1"],true]', "an added plan answers its card");
  el.plan = null; el.fcPlanKey = ""; el.discardPlan = async () => {};
  await el.fcQueueRunStart(1);
  assert.ok(el.fcPlanBlock().includes("Actions in the plan") && el.fcCards(1) === "", "the plan of the stage stands in the place of the cards");
  el.plan = { ...plan, status: "verified", verification: { ok: true, checks: [] }, actions: [{ ...plan.actions[0], result: { state: "done" } }] };
  html = el.fcPlanBlock();
  assert.ok(html.includes("Done and checked") && html.includes("data-fc-plan-undo"), "a finished plan can be undone from the card");
  await el.fcPlanDrop();
  assert.equal(JSON.stringify([el.fcQueued(1).length, el.fcSkipped(1).has("k")]), "[0,true]", "after the run the card stays out of the stage");
});

test("the texts say Marketplace instead of HACS only when the store is the Marketplace", () => {
  const { el } = panel("de");
  assert.equal(el.t("hkUpdateLatest"), "Bei HACS verfügbar");
  el.data = { ...DATA, meta: { ...DATA.meta, hacs_store: "marketplace" } };
  assert.equal(el.t("hkUpdateLatest"), "Im Marketplace verfügbar");
  assert.equal(el.t("compTabHacs"), "Marketplace");
  el._hass = { language: "en" };
  assert.equal(el.t("hkUpdateHacsInstalled"), "Installed by the Marketplace");
});

test("no other language gets an English article before Marketplace, and a missing text stays proper English", () => {
  const { el, TEXT } = panel("en");
  el.data = { ...DATA, meta: { ...DATA.meta, hacs_store: "marketplace" } };
  const dir = new URL("../custom_components/ha_housekeeper/frontend/i18n/", import.meta.url);
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".json"))) {
    const code = file.slice(0, -5);
    el._hass = { language: code };
    assert.equal(el.lang, code);
    TEXT[code] = {};
    assert.equal(el.t("hkUpdateHacsInstalled"), "Installed by the Marketplace");
    for (const [key, value] of Object.entries(JSON.parse(fs.readFileSync(new URL(file, dir), "utf8"))))
      for (const form of typeof value === "string" ? [value] : Object.values(value)) {
        TEXT[code][key] = form;
        assert.doesNotMatch(el.t(key), /the Marketplace|HACS/i, `${code}: ${key}`);
      }
  }
});

test("the outages beneath the down tile are real outages: a missing target is not one", () => {
  const { el } = panel("en");
  const device = { id: "device_down:d", kind: "device_down", object_type: "device", object_id: "d", name: "Lamp", follower_count: 1, total_followers: 1, child_ids: [], consumers: {}, impact: "high", parent_id: null, virtual: false, finding_key: "own" };
  const missing = { id: "entity_missing:sensor.gone", kind: "entity_missing", object_type: "entity", object_id: "sensor.gone", name: "sensor.gone", follower_count: 3, total_followers: 3, child_ids: [], consumers: {}, impact: "medium", parent_id: null, virtual: true };
  const f = (key, topic, extra = {}) => ({ key, rule_id: "entity.state_unavailable", object_id: key, classification: "unavailable", topic, impact: "medium", ignored: false, ...extra });
  el.data = { ...DATA, objects: [], causes: [device, missing], findings: [f("own", "down", { rule_id: "device.down", object_id: "d", cause_id: device.id }), f("x", "down", { cause_id: device.id })] };
  assert.equal(el.topicFigures("down", el.data.findings).outages, 1);
});

test("a topic tile counts the callers of a missing target one by one, and a cause without a finding of its own as the object to fix", () => {
  const { el } = panel("en");
  const missing = { id: "entity_missing:sensor.gone", kind: "entity_missing", object_type: "entity", object_id: "sensor.gone", name: "sensor.gone", follower_count: 3, total_followers: 3, child_ids: [], consumers: {}, impact: "medium", parent_id: null, virtual: true };
  const hub = { id: "integration_down:e1", kind: "integration_down", object_type: "config_entry", object_id: "e1", name: "Hub", follower_count: 2, total_followers: 2, child_ids: [], consumers: {}, impact: "medium", parent_id: null, virtual: false };
  const f = (key, topic, extra = {}) => ({ key, rule_id: "automation.missing_entity", object_id: key, classification: "broken_reference", topic, impact: "medium", ignored: false, ...extra });
  el.data = { ...DATA, objects: [], causes: [missing, hub], findings: [f("a1", "broken_references", { cause_id: missing.id }), f("a2", "broken_references", { cause_id: missing.id }), f("a3", "broken_references", { cause_id: missing.id }), f("s1", "down", { rule_id: "entity.state_unavailable", cause_id: hub.id }), f("s2", "down", { rule_id: "entity.state_unavailable", cause_id: hub.id })] };
  const refs = el.topicFigures("broken_references", el.data.findings);
  assert.equal(refs.objects, 3, "each caller is a job of its own, so ten callers never read as one");
  assert.equal(refs.follows, 0);
  assert.equal(el.topicFigures("down", el.data.findings).objects, 1, "two entities of an integration without a finding of its own: the integration is the object");
});

test("the head of a list narrowed by a topic tile names the objects of the tile first, then the findings and follow-ups", () => {
  const { el } = panel("en");
  const device = { id: "device_down:d", kind: "device_down", object_type: "device", object_id: "d", name: "Lamp", follower_count: 2, total_followers: 2, child_ids: [], consumers: {}, impact: "high", parent_id: null, virtual: false, finding_key: "own" };
  const f = (key, extra = {}) => ({ key, rule_id: "entity.state_unavailable", object_id: key, classification: "unavailable", topic: "down", impact: "medium", ignored: false, ...extra });
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d", name: "Lamp" }], causes: [device], findings: [f("own", { rule_id: "device.down", object_id: "d", cause_id: device.id }), f("x", { cause_id: device.id }), f("y", { cause_id: device.id })] };
  el.series = null; el._seriesFor = el.data; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  el.findingFilter = "topic:down";
  const html = el.findingsView();
  assert.ok(html.includes("1 object · 3 findings, 2 of them follow-ups of outages"), "the object of the tile, then the findings");
  el.findingFilter = "";
  assert.ok(!el.findingsView().includes("1 object · 3 findings"), "without a tile filter the head is as before");
});

test("the panel counts the tile figures of the shared fixture to the numbers the server stores for the curves", () => {
  const { el } = panel("en");
  const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/tile_counts.json", import.meta.url), "utf8"));
  el.data = { ...DATA, objects: fixture.snapshot.objects, causes: fixture.snapshot.causes, findings: fixture.snapshot.findings };
  const open = el.data.findings.filter(f => !f.ignored);
  assert.equal(el.countObjects(el.objectTree(open, open, true)), fixture.expected.affected, "objects with findings: the tile and the curve");
  for (const [topic, n] of Object.entries(fixture.expected.lead_object_topics)) assert.equal(el.topicFigures(topic, open).objects, n, topic);
});

test("the tour counts cards: a skipped card with two findings is one, in the pill, the empty stage, the foot and the question", () => {
  const { el } = panel("en");
  el.fc = { state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 10, stage: 3, done: [], finished_at: null, log: [] }, offered: false, open: 2, later_days: 90, stages: { 1: [], 2: [], 3: ["e|sensor.a", "p|sensor.b"], 4: [], 5: [] } };
  el._hass = { language: "en", callWS: async () => ({}) };
  const f = (key, id) => ({ key, rule_id: "entity.stale", object_id: id, classification: "stale", impact: "low", ignored: false, evidence: [] });
  el.data = { ...DATA, findings: [f("e|sensor.a", "sensor.a"), f("p|sensor.b", "sensor.b")], objects: [] };
  el.ownerKey = () => "device:meter";
  el.render = () => {};
  el.fcWiz = { step: 3, look: false, on: true };
  el.fcLogAdd({ stage: 3, action: "skip", key: "e|sensor.a", keys: ["e|sensor.a", "p|sensor.b"] });
  assert.equal(el.fcLeftCards(3), 1);
  assert.equal(el.fcStagePill(3), "1 skipped", "the same card is not open and skipped at once");
  assert.ok(el.fcCards(3).includes("1 skipped one stays open"), "one card, in the singular");
  let asked = "";
  el.confirmAsk = text => { asked = text; };
  el.fcWizNext();
  assert.ok(asked.startsWith("1 is still open"), "finishing over the skipped card asks first");
});

test("the tour: a finding that comes to a skipped object later is skipped with it, and a plan run from a card is recorded", () => {
  const { el } = panel("en");
  el.fc = { state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 10, stage: 3, done: [], finished_at: null, log: [] }, offered: false, open: 2, later_days: 90, stages: { 1: [], 2: [], 3: ["e|sensor.a", "p|sensor.b"], 4: [], 5: [] } };
  el._hass = { language: "en", callWS: async () => ({}) };
  const f = (key, id) => ({ key, rule_id: "entity.stale", object_id: id, classification: "stale", impact: "low", ignored: false, evidence: [] });
  el.data = { ...DATA, findings: [f("e|sensor.a", "sensor.a"), f("p|sensor.b", "sensor.b")], objects: [] };
  el.ownerKey = () => "device:meter"; el.render = () => {};
  el.fcWiz = { step: 3, look: false, on: true }; el.fixFc = true;
  el.fcLogAdd({ stage: 3, action: "skip", key: "e|sensor.a", keys: ["e|sensor.a"] });
  assert.ok(el.fcSkipped(3).has("p|sensor.b") && el.fcUnits(3).length === 0 && el.fcSkippedCards(3) === 1, "one skipped card, not two");
  // As the page Fix starts it: the plan is for the object; the finding is taken when it starts.
  el.view = "fix"; el.fixKey = "p|sensor.b";
  el.fcLogRanPlan(el.fcPlanFindings("entity:sensor.b"), [{ kind: "disable_entity", object_id: "sensor.b", result: { state: "done" } }]);
  assert.ok(el.fcLogGet().some(e => e.action === "ran" && e.key === "p|sensor.b" && e.stage === 3), "the plan is an answer of the tour");
});

test("the tour: the plan of stage 4 carries out what it removed, and the round is judged anew", () => {
  const { el } = panel("en");
  el.fc = { state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 10, stage: 4, done: [], finished_at: null, log: [] }, offered: false, open: 2, later_days: 90, stages: { 1: [], 2: [], 3: [], 4: ["u|sensor.a", "u|sensor.b"], 5: [] } };
  let asked = 0;
  el._hass = { language: "en", callWS: async msg => { if (msg.type === "ha_housekeeper/cleanup_round") asked += 1; return { rows: [] }; } };
  el.data = { ...DATA, findings: [] }; el.render = () => {};
  el.fcWiz = { step: 4, look: false, on: true };
  el.round = { rows: [{ finding_key: "u|sensor.a", object_id: "sensor.a", kind: "remove_entity", group: "safe" }, { finding_key: "u|sensor.b", object_id: "sensor.b", kind: "remove_entity", group: "safe" }], picked: new Set(["u|sensor.a", "u|sensor.b"]), error: "", fc: true };
  el.fcLogAdd({ stage: 4, action: "pick", key: "u|sensor.a", keys: ["u|sensor.a", "u|sensor.b"], n: 2 });
  el.fcRoundPlanId = "p1";
  el.fcRoundPlanRan({ plan_id: "p1", actions: [{ kind: "remove_entity", object_id: "sensor.a", result: { state: "done" } }, { kind: "remove_entity", object_id: "sensor.b", result: { state: "failed" } }] });
  const log = el.fcLogGet();
  assert.deepEqual(log.filter(e => e.action === "ran").flatMap(e => e.keys), ["u|sensor.a"], "what was removed is carried out");
  assert.deepEqual(log.filter(e => e.action === "pick").flatMap(e => e.keys), ["u|sensor.b"], "what failed stays marked");
  assert.ok(el.round.fc && el.round.rows === null && asked === 1, "the round is asked anew and still marks nothing on its own");
});

test("the tour: a plan that ran counts as carried out, cannot be taken back, and the skipped cards come back from the short end", () => {
  const { el } = panel("en");
  el.fc = { state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 10, stage: 3, done: [], finished_at: null, log: [] }, offered: false, open: 10, later_days: 90, stages: { 1: [], 2: [], 3: [], 4: [], 5: [] } };
  el._hass = { language: "en", callWS: async () => ({}) };
  el.data = { ...DATA, findings: [] }; el.render = () => {};
  el.fcWiz = { step: 3, look: false, on: true };
  el.fcLogAdd({ stage: 3, action: "skip", key: "k1", keys: ["k1"] });
  const picked = el.fcLogAdd({ stage: 3, action: "pick", key: "k2", keys: ["k2"], plan: [{ kind: "disable_entity", object_id: "sensor.b" }] });
  el.fcQueueDone([picked.id]);
  const ran = el.fcLogGet().find(e => e.key === "k2");
  assert.ok(ran.action === "ran" && !ran.plan && el.fcEntryLabel(ran) === "Carried out" && el.fcSkipped(3).has("k2"), "carried out, and its card stays out");
  assert.ok(el.fcPrevButton(3).includes("disabled") && el.fcPrevButton(3).includes("cannot be taken back"), "undo does not silently take back the skip before it");
  el.fcUnskip([1, 3]);
  assert.ok(!el.fcSkipped(3).has("k1") && el.fcSkipped(3).has("k2"), "the skipped card comes back, the carried out one does not");
});

test("the history of the cleanup is kept on the server, and stage 2 can take its last answer back", async () => {
  const { el } = panel("en");
  const calls = [];
  el.fc = { state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 10, stage: 2, done: [], finished_at: null, log: [] }, offered: false, open: 10, later_days: 90, stages: { 1: [], 2: [], 3: [], 4: [], 5: [] } };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return el.fc; } };
  el.data = { ...DATA, findings: [] }; el.render = () => {}; el.refreshData = async () => {};
  el.fcWiz = { step: 2, look: false, on: true };
  assert.ok(el.fcPrevButton(2).includes("disabled"), "nothing to take back yet");
  const entry = el.fcLogAdd({ stage: 2, action: "nothanks", key: "entity:sensor.x", name: "X" });
  const add = calls.find(c => c.action === "log_add");
  assert.equal(add.entry.id, entry.id, "a decision is told to the server");
  assert.ok(!el.fcPrevButton(2).includes("disabled"), "stage 2 offers Previous now");
  el.fcPrev();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(calls.find(c => c.action === "log_remove")?.entry_id, entry.id, "taking it back removes it there too");
  assert.equal(el.fcLogGet().length, 0);
});

test("the task list of the overview counts the outages without the missing targets, which have a row of their own", () => {
  const { el, shadow } = panel("en");
  const device = { id: "device_down:d", kind: "device_down", object_type: "device", object_id: "d", name: "Lamp", follower_count: 1, total_followers: 1, child_ids: [], consumers: {}, impact: "high", parent_id: null, virtual: false, finding_key: "own" };
  const missing = { id: "entity_missing:sensor.gone", kind: "entity_missing", object_type: "entity", object_id: "sensor.gone", name: "sensor.gone", follower_count: 3, total_followers: 3, child_ids: [], consumers: {}, impact: "medium", parent_id: null, virtual: true };
  el.data = { ...DATA, objects: [], causes: [device, missing], findings: [{ key: "own", rule_id: "device.down", object_id: "d", classification: "unavailable", topic: "down", impact: "high", ignored: false, cause_id: device.id }] };
  assert.equal(el.countedOutages().length, 1, "the missing target is no outage");
  assert.equal(el.countedTargets().length, 1);
  el.view = "overview"; el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Missing targets") && html.includes('data-filter="topic:broken_references"'), "its own row leads to the topic");
});

test("the activity tab groups the entries by day, offers undo only where an entry carries it and asks for older ones", () => {
  const { el, shadow } = panel("en");
  const at = new Date().toISOString();
  el.journal = []; el.removed = []; el.purges = [];
  el.activityState = { items: [
    { id: "a", at, kind: "decision", action: "snooze", key: "f1", name: "Audi", by_name: "Anna", source: "cleanup", undo: { type: "ignore", key: "f1" } },
    { id: "b", at, kind: "auto", action: "lifted", key: "f2", name: "Lamp", backfilled: true, undo: null },
  ], next: at, total: 2, loading: false, filter: "all", query: "", rev: el._rev };
  el.view = "journal"; el.viewTab = { journal: "activity" }; el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("Today") && html.includes("Put on “Later”"));
  assert.equal(html.split("data-act-undo=").length - 1, 1, "only the entry with an undo reference");
  assert.ok(html.includes("data-act-more") && html.includes("Cleanup") && html.includes("Anna"));
});

test("stage 2 can skip a suggestion: it waits behind the others and the stage reads as seen when only skipped ones are left", () => {
  const { el } = panel("en");
  el.fc = { state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 2, stage: 2, done: [], finished_at: null, log: [] }, stages: { 1: [], 2: [], 3: [], 4: [], 5: [] } };
  el._hass = { language: "en", callWS: async () => el.fc };
  el.oftenSuggestions = () => [{ key: "entity:a" }, { key: "entity:b" }];
  el.fcWiz = { step: 2, look: false, on: true };
  assert.deepEqual(el.fcOftenQueue().map(x => x.key), ["entity:a", "entity:b"]);
  assert.ok(!el.fcSeen(2));
  el.fcLogAdd({ stage: 2, key: "entity:a", keys: ["entity:a"], action: "skip" });
  assert.deepEqual(el.fcOftenQueue().map(x => x.key), ["entity:b"]);
  el.fcLogAdd({ stage: 2, key: "entity:b", keys: ["entity:b"], action: "skip" });
  assert.ok(el.fcSeen(2), "only skipped ones left: on to the next stage");
  const html = el.fcOftenStep(2);
  assert.ok(html.includes("2 skipped ones stay open") && html.includes("data-fc-again"));
  assert.ok(!el.fcPrevButton(2).includes("disabled"), "the skip can be taken back");
});

test("the head of the tour counts the whole way and names its skipped cards, the card line only its stage", async () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => el.fc };
  el.render = () => {};
  const f = key => ({ key, rule_id: "entity.state_unavailable", object_id: `sensor.${key}`, classification: "unavailable", topic: "down", impact: "low", ignored: false, first_detected_at: "2026-10-01T00:00:00+00:00" });
  el.data = { ...DATA, objects: [], causes: [], edges: [], findings: [f("c"), f("d")] };
  el.fc = { later_days: 90, state: { started_at: "2026-11-01T00:00:00+00:00", stage: 5, done: [], log: [{ id: "s", stage: 3, action: "skip", key: "c", keys: ["c"] }], start_count: 2 }, stages: { 1: [], 2: [], 3: ["c"], 4: [], 5: ["d"] } };
  el.fcWiz = { step: 5, on: true };
  const head = el.fcCounterHtml().html;
  assert.ok(head.includes("2 cards open") && head.includes("1 of them skipped") && el.fcLaterCard(1).includes("1 card left"));
  await el.fcShowSkipped();
  assert.ok(el.fcWiz.step === 3 && !el.fcSkippedCards(3), "the skipped card comes back in its stage");
});

test("the card of a suggestion says what happens before the two answers, and 'new' leads from one new card to the next", () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => el.fc };
  el.render = () => {};
  const old = "2026-10-01T00:00:00+00:00", late = "2026-12-01T00:00:00+00:00";
  const f = (key, first_detected_at) => ({ key, rule_id: "entity.state_unavailable", object_id: `sensor.${key}`, classification: "unavailable", topic: "down", impact: "high", ignored: false, first_detected_at });
  el.data = { ...DATA, objects: [], causes: [], edges: [], findings: [f("a", old), f("b", late), f("c", late)] };
  el.fc = { later_days: 90, state: { started_at: "2026-11-01T00:00:00+00:00", short: true, stage: 3, done: [], log: [{ id: "s", stage: 3, action: "skip", key: "c", keys: ["c"] }], start_count: 1 }, stages: { 1: [], 2: [], 3: ["a", "b", "c"], 4: [], 5: [] } };
  el.fcWiz = { step: 3, on: true };
  assert.ok(!el.wizardView().includes("fcheadrow"), "also on the short way the card is the only head");
  assert.ok(el.fcCounterHtml().html.includes("data-fc-shownew") && !el.fcCards(3).includes("New since the start"));
  el.fcShowNew();
  assert.ok(el.fcFocus === "b" && el.fcCards(3).includes("New since the start"));
  el.fcShowNew();
  assert.ok(el.fcFocus === "c" && !el.fcSkippedCards(3), "a skipped one comes back");
  el.oftenSuggestions = () => [{ key: "entity:a", hides: 3, often: { days: 30, info: { episodes: 18, mean_seconds: 25200, pattern_hour: 22 } } }];
  el.fcWiz = { step: 2, on: true };
  const html = el.fcOftenStep(1);
  assert.ok(html.includes("This entity often drops out between 22:00 and 00:00.") && html.includes("18 outages in 30 days") && html.includes("7 h per outage on average") && !html.includes("..<") && html.includes("The 3 findings are hidden") && html.indexOf('data-fc-pick="take"') < html.indexOf('data-fc-pick="no"') && html.indexOf('data-fc-pick="no"') < html.indexOf("data-fc-take="));
});

test("an outage with a chain is looked at first, the recommended note says why, and one is one", () => {
  const { el } = panel("en");
  const f = { key: "gw", rule_id: "device.down", object_id: "d", classification: "unavailable", topic: "down", impact: "high", ignored: false, first_detected_at: new Date(Date.now() - 3 * 864e5).toISOString() };
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d", name: "Gateway" }], edges: [], findings: [f], causes: [{ finding_key: "gw", follower_keys: [], total_followers: 3 }] };
  el.fc = { later_days: 90, state: { stage: 1, done: [], log: [], start_count: 1 }, stages: { 1: ["gw"], 2: [], 3: [], 4: [], 5: [] } };
  el.fcWiz = { step: 1, on: true };
  assert.equal(el.fcRecCard(f, "device:d").act, "check");
  el.data = { ...el.data, causes: [] }; el._rev++;
  const html = el.fcCards(1);
  assert.equal(el.fcRecCard(f, "device:d").act, "mark");
  assert.ok(html.includes(el.esc(el.fcRecCard(f, "device:d").body)), "the note carries the reason");
  assert.equal(el.tCount("fcSumMark", 1), "1 object note set");
});

test("the counter counts the cards of stage 4 as the stage shows them", async () => {
  const { el } = panel("en");
  const f = key => ({ key, rule_id: "entity.unused", object_id: `sensor.${key}`, classification: "unused", topic: "unneeded", impact: "low", ignored: false, first_detected_at: "2026-10-01T00:00:00+00:00" });
  el.data = { ...DATA, objects: [], findings: ["a", "b", "c", "d"].map(f) };
  el.fc = { later_days: 90, state: { stage: 3, done: [], log: [], start_count: 4 }, stages: { 1: [], 2: [], 3: [], 4: ["a", "b", "c", "d"], 5: [] } };
  const rows = ["safe", "safe", "look", "blocked"].map((group, i) => ({ finding_key: "abcd"[i], object_id: `sensor.${"abcd"[i]}`, name: "abcd"[i], kind: "remove_entity", group, reasons: [] }));
  el._hass = { language: "en", callWS: async () => ({ rows }) };
  el.render = () => {};
  assert.equal(el.fcOpenCards(4).size, 4);
  await el.fcEnsureShape();
  assert.equal(el.fcOpenCards(4).size, 2, "the two safe ones are one card, the locked one is none");
  el.fcLogAdd({ stage: 4, action: "pick", key: "a", keys: ["a", "b"] });
  assert.equal(el.fcOpenCards(4).size, 1, "marked ones are no card while others are open");
  el.fcLogAdd({ stage: 4, action: "pick", key: "c", keys: ["c"] });
  assert.equal([...el.fcOpenCards(4).keys()].join(), "plan", "with all marked, the plan is the card that is left");
});

test("a phone shows two rows of a list and no heading where nothing uses the object", () => {
  const { el } = panel("en", { matchMedia: () => ({ matches: true }) });
  el.data = { ...DATA, objects: [], edges: [] };
  const rows = n => Array.from({ length: n }, (_, i) => `<i>${i}</i>`);
  assert.ok(el.fcRowList("x", rows(5)).includes("<details") && el.fcRowList("x", rows(5)).indexOf("<details") < el.fcRowList("x", rows(5)).indexOf("<i>2</i>"));
  assert.ok(!el.fcRowList("x", rows(3)).includes("<details"), "one row more is not folded away");
  assert.ok(!el.fcUsersSection("entity:sensor.x", null).includes("fcsec"));
});

test("a card of the cleanup carries four fixed rows of facts, each with a tab of the object behind it, and 'No information' when it knows nothing", () => {
  const { el } = panel("en");
  const now = Date.now();
  const f = { key: "k1", rule_id: "config_entry.not_loaded", object_id: "e1", classification: "unavailable", impact: "medium", impact_facts: [{ fact: "many_dependents", n: 3 }], first_detected_at: new Date(now - 2 * 864e5).toISOString(), ignored: false };
  const cause = { id: "c1", kind: "integration_down", finding_key: "k1", object_type: "config_entry", object_id: "e1", total_followers: 12, consumers: { automation: 2 }, state: "setup_error", error: "Connection refused", log: null, impact: "medium" };
  el.data = { ...DATA, findings: [f], causes: [cause], objects: [{ object_type: "config_entry", object_id: "e1", name: "Hub", status: "problem" }] };
  el.detailTabs = () => [["overview"], ["relations"], ["reliability"]];
  const obj = el.findObject("config_entry:e1");
  const rows = el.fcInfoRows(f, "config_entry:e1", obj);
  assert.equal(JSON.stringify(rows.map(r => r.id)), '["duration","state","links","impact"]', "always the same four rows");
  assert.ok(rows[0].text.includes("2 d") && rows[1].text.includes("Connection refused") && rows[2].text.includes("12 follow-ups") && rows[2].text.includes("2 automations"));
  assert.equal(JSON.stringify(rows.map(r => r.tab)), '["reliability","reliability","relations","overview"]', "each row opens the tab that backs it");
  const bare = el.fcInfoRows({ key: "k2", rule_id: "entity.unused", object_id: "sensor.x", classification: "unused", impact: "none", ignored: false }, "entity:sensor.x", null);
  assert.equal(bare.length, 4);
  assert.ok(bare.every(r => r.text) && bare[1].empty && bare[3].empty && bare.filter(r => r.tab).length === 0, "nothing known: a note and no click");
  assert.ok(el.fcInfoBlock(f, "config_entry:e1", obj).includes('data-fc-info="config_entry:e1|relations"'));
});

test("stage 5 and stage 2 use the same frame: facts in fixed rows, the days of the rest from a list", () => {
  const { el } = panel("en");
  el.fc = { later_days: 90, state: { started_at: "2026-10-23T08:00:00+00:00", stage: 5, done: [], log: [] }, stages: { 1: [], 2: [], 3: [], 4: [], 5: ["a", "b"] } };
  const f = (key, impact) => ({ key, rule_id: "entity.unused", object_id: `sensor.${key}`, classification: "unused", impact, ignored: false });
  el.data = { ...DATA, findings: [f("a", "low"), f("b", "info")] };
  const html = el.fcLaterCard(2);
  assert.ok(html.includes("2 findings can wait") && html.includes("Can wait") && html.includes("on 2 objects") && html.includes('data-fc-pick="d30"') && !html.includes('type="number"'));
  assert.ok(html.includes('data-fc-pick="d365"') && !html.includes('data-fc-restdays="90"') && html.includes("data-fc-later"));
  const item = { key: "entity:sensor.x", hides: 3, often: { days: 30, info: { episodes: 12, mean_seconds: 7200, pattern_hour: 3 } } };
  const block = el.fcOftenInfo(item, { link: "entity:sensor.x", pattern: "Usually fails between 03:00 and 05:00" });
  assert.equal(block.split("fcirow").length - 1 >= 4, true);
  assert.ok(block.includes("12 outages in 30 days") && block.includes("2 h per outage on average") && block.includes("The object note hides 3 findings"));
});

test("the cards of stage 2, 4 and 5 are built like those of stage 1 and 3: a head band, the answers as a list, the button of the foot does the picked one", () => {
  const { el } = panel("en");
  el.render = () => {};
  el._hass = { language: "en", callWS: async () => el.fc };
  const f = (key, impact) => ({ key, rule_id: "entity.unused", object_id: `sensor.${key}`, classification: "unused", topic: "unneeded", impact, ignored: false });
  el.data = { ...DATA, objects: [], causes: [], edges: [], findings: [f("a", "low"), f("b", "info"), f("c", "low")] };
  el.fc = { later_days: 90, state: { started_at: "2026-10-23T08:00:00+00:00", stage: 5, done: [], log: [] }, stages: { 1: [], 2: [], 3: [], 4: ["c"], 5: ["a", "b"] } };
  el.fcWiz = { step: 5, on: true };
  const frame = html => html.includes("<!--tourbar-->") && html.includes('class="fixhead"') && html.includes('class="cardpos"') && html.includes('class="fixgrid"') && html.includes('class="fixfoot"') && !html.includes("fcposline") && !html.includes("fcdetails");
  assert.ok(frame(el.fcLaterCard(2)) && el.fcLaterCard(2).includes("data-fc-later"));
  el.fcPickSet("d30");
  assert.ok(el.fcLaterCard(2).includes('data-fc-restdays="30"') && !el.fcLaterCard(2).includes("data-fc-later"), "a click in the list only picks");
  assert.ok(!el.wizardView().includes('class="panel fcfoot"'), "leaving the stage is an item of the menu");
  el.oftenSuggestions = () => [{ key: "entity:a", hides: 2, often: { days: 30, info: { episodes: 5 } } }, { key: "entity:b", hides: 1, often: { days: 30, info: {} } }];
  el.fcWiz = { step: 2, on: true };
  const sug = el.fcOftenStep(2);
  assert.ok(frame(sug) && sug.includes("data-fc-take=") && sug.includes("data-fc-takeall") && sug.includes("data-fc-skipcard"));
  el.fcPickSet("no");
  assert.ok(el.fcOftenStep(2).includes("data-fc-oskip=") && !el.fcOftenStep(2).includes("data-fc-take="));
  el.fcWiz = { step: 4, on: true };
  el.round = { rows: [{ finding_key: "c", object_type: "entity", object_id: "sensor.c", name: "C", kind: "remove_entity", group: "look", reasons: ["used_certain"] }], picked: new Set(), error: "", single: false };
  const one = el.fcRoundCards();
  assert.ok(frame(one) && one.includes("data-fc-rlater") && one.includes("data-fix-open"));
  el.fcPickSet("keep");
  assert.ok(el.fcRoundCards().includes("data-fc-rkeep"));
});

test("stage 4 of the cleanup is a card per object: the safe ones first as one card, marking is kept in the history, the marked ones go into one plan", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const calls = [];
  el.fc = { state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 4, stage: 4, done: [], finished_at: null, log: [] }, later_days: 90, stages: { 1: [], 2: [], 3: [], 4: ["a", "b", "c"], 5: [] } };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return el.fc; } };
  const f = key => ({ key, rule_id: "entity.unused", object_id: `sensor.${key}`, classification: "unused", topic: "unneeded", impact: "low", ignored: false, first_detected_at: new Date(Date.now() - 3 * 864e5).toISOString() });
  el.data = { ...DATA, findings: [f("a"), f("b"), f("c")], objects: [] };
  el.render = () => {}; el.refreshData = async () => {};
  el.fcWiz = { step: 4, look: false, on: true }; el.view = "round";
  const row = (key, group) => ({ finding_key: key, object_type: "entity", object_id: `sensor.${key}`, name: key.toUpperCase(), kind: "remove_entity", group, reasons: group === "look" ? ["used_certain"] : [] });
  el.round = { rows: [row("a", "safe"), row("b", "safe"), row("c", "look")], picked: new Set(), error: "", single: false };
  let html = el.fcRoundCards();
  assert.ok(html.includes("2 objects without use") && html.includes("data-fc-rpick") && html.includes("Mark all 2") && html.includes('data-fc-pick="single"'), "the safe ones come first as one card");
  await el.fcRoundPick(["a", "b"], "2 findings");
  assert.equal(calls.find(c => c.action === "log_add").entry.action, "pick", "marking is kept in the history on the server");
  assert.ok(el.round.picked.has("a") && el.round.picked.has("b") && el.fcLogGet().length === 1);
  html = el.fcRoundCards();
  assert.ok(html.includes('data-fc-pick="keep"') && html.includes("data-fc-rlater") && html.includes("data-fc-skipcard") && html.includes("C"), "then one card per object");
  assert.ok(!el.fcSeen(4), "an open card is left");
  el.fcLogAdd({ stage: 4, action: "skip", key: "c", keys: ["c"] });
  assert.ok(el.fcSeen(4), "only marked and skipped ones left: on to the next stage");
  html = el.fcRoundCards();
  assert.ok(html.includes("2 marked") && html.includes("data-fc-rplan") && html.includes("Create plan (2)"), "the marked ones end in one plan");
  el.fcPrev();
  await new Promise(r => setTimeout(r, 0));
  assert.ok(!el.fcLogGet().some(e => e.action === "skip"), "undo takes the last answer back");
});

test("opening the cleanup after a finished pass begins the next one and keeps the finished one to be read", async () => {
  const { el } = panel("en");
  const calls = [];
  const last = { started_at: "2026-10-20T08:00:00+00:00", ended_at: "2026-10-24T08:00:00+00:00", closed: true, cards_done: 15, cards_left: 6, findings: 81, log: [{ id: "a", stage: 3, action: "keep", key: "x", name: "Sensor X" }] };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return { ...el.fc, state: { started_at: null, done: [], log: [], last } }; } };
  el.fc = { later_days: 90, state: { started_at: "2026-10-20T08:00:00+00:00", stage: 5, done: [1, 2, 3, 4, 5], finished_at: "2026-10-24T08:00:00+00:00", closed_at: "2026-10-24T08:00:00+00:00", log: [] }, stages: { 1: [], 2: [], 3: [], 4: [], 5: [] } };
  el.data = { ...DATA, findings: [], causes: [] };
  el.fcWiz = { step: null, on: true };
  el.wizardView();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(calls.filter(c => c.action === "archive").length, 1, "the finished pass is put aside once");
  assert.equal(el.fcWiz.step, 0, "the next pass stands at its start");
  assert.ok(el.fcWelcome().includes("Last pass closed on") && el.fcWelcome().includes("15 cards done, 6 left for later") && el.fcWelcome().includes("data-fc-lasthist"));
  el.fcWiz.history = "last";
  assert.ok(el.wizardView().includes("Sensor X") && !el.wizardView().includes("data-fc-undo"), "its history is shown to be read");
});

test("the closing page counts each unit on its own: marking for the plan is no decision, new findings are named, and a marked finding without a plan is warned about", () => {
  const { el } = panel("en");
  el.fc = { later_days: 90, state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 10, stage: 5, done: [1, 2, 3, 4, 5], finished_at: "2026-10-23T09:00:00+00:00", log: [] }, stages: { 1: [], 2: [], 3: ["a", "b", "c", "d", "e", "f", "g", "h"], 4: ["p"], 5: [] } };
  el._hass = { language: "en", callWS: async () => el.fc };
  const f = key => ({ key, rule_id: "entity.unused", object_id: `sensor.${key}`, classification: "unused", impact: "medium", ignored: false });
  el.data = { ...DATA, findings: ["a", "b", "c", "d", "e", "f", "g", "h", "p"].map(f), causes: [] };
  el.fcLogAdd({ stage: 3, action: "keep", key: "x", keys: ["x"], n: 1 });
  el.fcLogAdd({ stage: 3, action: "later", key: "y", keys: ["y", "z"], n: 2 });
  el.fcLogAdd({ stage: 2, action: "mark", key: "entity:m", n: 3 });
  el.fcLogAdd({ stage: 4, action: "pick", key: "p", keys: ["p"], n: 1 });
  el.fcLogAdd({ stage: 3, action: "skip", key: "s", keys: ["s"] });
  const facts = el.fcFacts();
  assert.equal(facts.done, 6, "1 kept + 2 later + 3 marks; the mark for the plan and the skip are no decisions");
  assert.equal(facts.pending, 1, "one finding is marked and still there");
  assert.equal(facts.fresh, 2, "9 open now, 10 at the start, 3 answered: 2 came in");
  const html = el.fcFinish();
  assert.ok(html.includes("1 finding is marked and there is no plan yet") && html.includes('data-fc-goto="4"'));
  assert.ok(html.includes("of the 10 findings handled · 2 new since"), "the rise is explained");
});

test("the closing page names its state in the title and offers the fitting way on", () => {
  const { el } = panel("en");
  el.fc = { later_days: 90, state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 2, stage: 5, done: [], finished_at: null, log: [] }, stages: { 1: [], 2: [], 3: ["a", "b"], 4: [], 5: [] } };
  el._hass = { language: "en", callWS: async () => el.fc };
  const f = key => ({ key, rule_id: "entity.unused", object_id: `sensor.${key}`, classification: "unused", impact: "medium", ignored: false });
  el.data = { ...DATA, findings: [f("a"), f("b")], causes: [] };
  let html = el.fcFinish();
  assert.ok(html.includes("Nothing decided yet") && html.includes("Start with stage 1") && html.includes("2 findings are waiting"), "nothing answered: no 'done'");
  el.fcLogAdd({ stage: 3, action: "keep", key: "x", keys: ["x"], n: 1 });
  html = el.fcFinish();
  assert.ok(html.includes("Almost there") && html.includes("1 fine as is") && html.includes("data-fc-newround") && !html.includes("Start with stage 1"));
  assert.ok(html.includes('class="btn primary" data-fc-goto="3">Go through the open cards') && html.includes("1 card done, 2 cards still open."), "cards still open: not finished, the way leads to them");
  assert.ok(html.includes("data-fc-close") && html.includes("data-fc-newround") && html.includes("A new pass is worth it in about 30 days"), "the pass can be closed with cards open, the next one is offered apart");
  el.fc = { ...el.fc, state: { ...el.fc.state, done: [1, 2, 3, 4, 5], finished_at: "2026-10-24T08:00:00+00:00", closed_at: "2026-10-24T08:00:00+00:00" } };
  html = el.fcFinish();
  assert.ok(html.includes("Pass finished") && html.includes("Left for later") && !html.includes("data-fc-close") && !html.includes('class="fcrows"'), "closed by hand: finished, the open cards are left for later");
  el.fc.state.closed_open = 2;
  assert.ok(el.fcHistoryPanel().includes("Pass closed") && el.fcHistoryPanel().includes("2 cards left for later"), "the close stands in the history");
  assert.ok(el.fcStepper(6).includes("Cards left for later") && !el.fcStepper(6).includes('class="st todo"'), "every stage of a closed pass counts as done");
  const counter = el.fcCounterHtml();
  assert.ok(counter.pct === 100 && counter.html.includes("Pass closed") && counter.html.includes("left for later") && !counter.html.includes("cards open"), "the counter of a closed pass does not count cards as open");
  el.data = { ...DATA, findings: [], causes: [] }; el.fc = { ...el.fc, stages: { 1: [], 2: [], 3: [], 4: [], 5: [] } };
  assert.ok(el.fcFinish().includes("All looked at"), "nothing left open");
});

test("a mark opens under the first finding of its object, and the page of the object only where no row can hold it", async () => {
  const { el } = panel("en");
  const f = (key, rule) => ({ key, rule_id: rule, object_id: "d1", classification: "problem", topic: "down", confidence: 0.9 });
  const a = f("k1", "device.down"), b = f("k2", "device.down");
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d1", name: "Lamp" }], findings: [a, b] };
  el.render = () => {};
  let opened = false;
  el.openObject = async () => { opened = true; };
  const key = el.findingKey(a);
  await el.openMarkHere(key);
  assert.ok(opened, "no row on screen: the page of the object holds the form");
  el.selected = null;
  assert.ok(el.rowDecide(a).includes(`data-mark-form="${key}"`) && el.rowDecide(b) === "", "one form, under the first finding");
});

test("one block decides a finding: the first question leads from the status to the note and back", () => {
  const { el } = panel("en");
  const f = { key: "k1", rule_id: "device.down", object_id: "d1", classification: "problem", topic: "down", confidence: 0.9 };
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d1", name: "Lamp" }], findings: [f] };
  el.render = () => {};
  el.openDecide("k1", "keep");
  let html = el.rowDecide(f);
  assert.ok(html.includes('class="on" data-dseg="finding"') && html.includes('data-dseg="object"') && html.includes("data-decide-form"));
  el.markForm = null; el.decide = null; el.openMark("device:d1");
  html = el.rowDecide(f);
  assert.ok(html.includes('class="on" data-dseg="object"') && html.includes("data-mark-form"));
  el.openDecide("k1", "keep");
  assert.equal(el.markForm, null, "the status form takes the place of the mark form");
});

test("the cards of the cleanup open the answers with their reason and days, for all findings of a card, and log what was done", async () => {
  const { el } = panel("en");
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return {}; } };
  el.reloadAfterDecision = async () => {};
  el.render = () => {};
  el.fc = { later_days: 60, state: { stage: 3, done: [], log: [] }, stages: { 1: [], 2: [], 3: ["a", "b"], 4: [], 5: [] } };
  el.fcWiz = { step: 3, on: true };
  const f = key => ({ key, rule_id: "entity.unused", object_id: `sensor.${key}`, classification: "unused", impact: "low", ignored: false });
  el.data = { ...DATA, findings: [f("a"), f("b")] };
  el.fcOpen(["a", "b"], "keep");
  const open = el.fcCards(3);
  assert.ok(/data-fc-pick="keep"[^>]*checked/.test(open) && open.indexOf('data-fc-pick="ignore"') < open.indexOf("data-decide-form"), "the form of the open answer stands beside the list, its row picked");
  el.fcOpen(["a", "b"], "keep");
  assert.equal(el.decide, null, "a tile that is open closes when clicked again");
  el.fcOpen(["a", "b"], "keep");
  assert.equal(el.decide.reason, "Confirmed as fine as is in the cleanup");
  assert.equal(el.decide.days, 365);
  el.decideKindSet("snooze");
  assert.equal(el.decide.days, 60, "Later takes the days of the cleanup");
  assert.equal(el.decide.reason, "Moved to later in the cleanup", "the standard reason follows the kind");
  el.decide.reason = "my reason"; el.decideKindSet("ignore");
  assert.equal(el.decide.reason, "my reason", "a written reason stays");
  el.decide.kind = "keep"; el.decide.days = 30;
  await el.commitDecide();
  const sent = calls.filter(c => c.type === "ha_housekeeper/ignore");
  assert.equal(JSON.stringify(sent.map(c => [c.finding_key, c.reason, c.days, c.source])), JSON.stringify([["a", "my reason", 30, "cleanup"], ["b", "my reason", 30, "cleanup"]]));
  const log = el.fcLogGet();
  assert.equal(log.length, 1);
  assert.equal(JSON.stringify([log[0].action, log[0].n, log[0].keys]), JSON.stringify(["keep", 2, ["a", "b"]]));
});

test("a cleanup card has one recommended answer in its box and the others in one list, and a card of several findings says so", () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({}) };
  el.render = () => {};
  const f = key => ({ key, rule_id: "device.down", object_id: "d", classification: "unavailable", topic: "down", impact: "low", ignored: false, first_detected_at: new Date(Date.now() - 9 * 3600000).toISOString(), confidence: 0.9 });
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d", name: "Echo" }], causes: [], findings: [f("k1")] };
  el.fc = { later_days: 90, state: { stage: 3, done: [], log: [], start_count: 1 }, stages: { 1: [], 2: [], 3: ["k1"], 4: [], 5: [] } };
  el.fcWiz = { step: 3, on: true };
  const html = el.fcCards(3);
  assert.ok(html.includes("What should happen?") && html.indexOf("What should happen?") < html.indexOf("data-fc-pick=") && /data-fc-pick="snooze"[^>]*checked/.test(html) && html.includes("recommended"), "the recommended answer is picked in the one list");
  assert.ok((html.match(/class="btn primary"/g) || []).length === 1 && html.includes('data-fc-opt="snooze"') && !html.includes("data-fc-fix"), "one filled button, no tile Fix");
  el.data = { ...el.data, findings: [f("k1"), f("k2")] };
  el.fc.stages[3] = ["k1", "k2"];
  assert.ok(el.fcCards(3).includes('data-fc-pop="group"') && el.fcCards(3).includes("2 findings"), "a card of several findings says so in a chip");
});

test("a card of two broken references of one automation recommends its editor", () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({}) };
  el.render = () => {};
  const f = (key, location) => ({ key, rule_id: "automation.missing_entity", object_id: "automation.a", classification: "broken_reference", topic: "broken_references", impact: "medium", affected_object: "sensor.gone", ignored: false, confidence: 0.95, evidence: [{ location }], first_detected_at: new Date().toISOString() });
  el.data = { ...DATA, objects: [{ object_type: "automation", object_id: "automation.a", name: "Hall light", automation_id: "1" }], causes: [], findings: [f("k1", "actions[0]"), f("k2", "actions[1]")] };
  el.fc = { later_days: 90, state: { stage: 3, done: [], log: [], start_count: 1 }, stages: { 1: [], 2: [], 3: ["k1", "k2"], 4: [], 5: [] } };
  el.fcWiz = { step: 3, on: true };
  assert.ok(el.fcCards(3).includes("There you repair the 2 findings yourself."));
});

test("a card of the tour has one head row with the stages, Pause and the menu, the progress as its top edge and a chip that opens its list", () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({}) };
  el.render = () => {};
  const f = key => ({ key, rule_id: "device.down", object_id: "d", classification: "unavailable", topic: "down", impact: "low", ignored: false, first_detected_at: new Date(Date.now() - 9 * 3600000).toISOString(), confidence: 0.9 });
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d", name: "Echo" }], causes: [], findings: [f("k1"), f("k2")] };
  el.fc = { later_days: 90, state: { started_at: "2026-11-01T00:00:00+00:00", stage: 3, done: [], log: [], start_count: 2 }, stages: { 1: [], 2: [], 3: ["k1", "k2"], 4: [], 5: [] } };
  el.fcWiz = { step: 3, on: true, look: false, history: false }; el.view = "findingsNav";
  const html = el.wizardView();
  const top = html.slice(html.indexOf('class="tourtop"'), html.indexOf("fccard2"));
  assert.ok(top.includes("data-fc-exit") && top.includes('data-fc-goto="1"') && top.includes('class="rowmenu fcmenu"') && /data-fc-prev [^>]*disabled/.test(top), "title, stages, Pause and the menu with Undo last in one row");
  assert.ok(html.indexOf("fccard2") < html.indexOf('class="tourbar"') && html.indexOf('class="tourbar"') < html.indexOf('class="fixhead"') && !html.includes("fcheadrow") && !html.includes("data-fc-details"), "the progress is the top edge of the card; no head panel, no Details");
  assert.ok(html.includes('<span class="objline">') && !html.includes('class="fcid"'), "the object line is plain text");
  el.fcPopSet("group");
  assert.ok(el.fcCards(3).includes('data-fc-popover') && el.fcCards(3).includes('aria-expanded="true"'));
  el.fcPopSet("group");
  assert.ok(!el.fcCards(3).includes("data-fc-popover"), "a second click closes it");
  el.fcWiz.step = 3; el.selected = null;
  assert.ok(!el.heading().includes('class="heading'), "the page has no second heading over the head row");
});

test("a card of several findings names each one and what uses the device, and a long outage of something in use recommends looking", () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({}) };
  el.render = () => {};
  const since = new Date(Date.now() - 23 * 86400000).toISOString();
  const f = (key, rule, object_id) => ({ key, rule_id: rule, object_id, classification: "unavailable", topic: "down", impact: "high", ignored: false, first_detected_at: since, confidence: 0.9 });
  const objects = [{ object_type: "device", object_id: "d", name: "Button" }, { object_type: "entity", object_id: "sensor.b", name: "Button battery", device_id: "d" }, { object_type: "automation", object_id: "automation.a", name: "Hall light" }];
  el.data = { ...DATA, objects, causes: [], edges: [{ source: "automation:automation.a", target: "entity:sensor.b", relation: "TRIGGERS_ON" }], findings: [f("e", "entity.state_unavailable", "sensor.b"), f("d", "device.down", "d")] };
  el.fc = { later_days: 90, state: { stage: 3, done: [], log: [], start_count: 2 }, stages: { 1: [], 2: [], 3: ["e", "d"], 4: [], 5: [] } };
  el.fcWiz = { step: 3, on: true };
  const html = el.fcCards(3);
  const pop = id => { el.fcPop = { card: el.fcCardCtx.keys.join(), id }; const out = el.fcCards(3); el.fcPop = null; return out; };
  const group = pop("group"), users = pop("users");
  assert.ok(group.indexOf("The device itself") < group.indexOf("Button battery") && group.indexOf("Button battery") < group.indexOf("What should happen?") && group.includes("Your answer applies to all"), "the findings by name behind their chip, above the answers");
  assert.ok(users.includes("What uses it?") && users.includes("Hall light") && users.includes("uses “Button battery”") && html.includes("Used by: Hall light"));
  assert.ok(/data-fc-pick="check"[^>]*checked/.test(html) && html.includes("1 object uses it") && html.includes("data-fc-looknow"), "looking is recommended and picked");
  el.data = { ...el.data, edges: [] };
  assert.equal(el.fcRecCard(el.data.findings[1], "device:d").act, "mark", "nothing uses it: the object note");
});

test("a card of silent entities says what is the matter and since when, and recommends by what delivers and what is used", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  el._hass = { language: "en", callWS: async () => ({}) };
  el.render = () => {};
  const f = (key, days) => ({ key, rule_id: "entity.state_unavailable", object_id: `sensor.${key}`, classification: "unavailable", topic: "down", impact: "high", ignored: false, first_detected_at: new Date(Date.now() - days * 86400000).toISOString(), confidence: 0.9 });
  const entity = (id, name, status = "unavailable") => ({ object_type: "entity", object_id: `sensor.${id}`, name, device_id: "d", status, state: status === "active" ? "on" : status });
  const device = { object_type: "device", object_id: "d", name: "Washer" };
  el.data = { ...DATA, objects: [device, entity("a", "Start"), entity("b", "Rest time"), entity("c", "Door", "active")], causes: [], edges: [], findings: [f("a", 8), f("b", 27)] };
  el.fc = { later_days: 90, state: { stage: 3, done: [], log: [], start_count: 2 }, stages: { 1: [], 2: [], 3: ["a", "b"], 4: [], 5: [] } };
  el.fcWiz = { step: 3, on: true };
  let html = el.fcCards(3);
  el.fcPop = { card: "a,b", id: "group" };
  const group = el.fcCards(3);
  el.fcPop = null;
  assert.ok(html.includes("2 entities are not reachable, for 8 to 27 days.") && html.includes("1 other entity delivers values") && group.indexOf("Rest time") < group.indexOf("Start"), "the problem first, the longest outage on top");
  assert.ok(html.includes("Check it yourself") && html.includes("nothing uses these entities") && !html.includes("data-fc-looknow") && html.includes("silences all of its outages"));
  assert.equal(el.fcRecMany(el.data.findings, "device:d", device).act, "later");
  el.fcPick = { card: "a,b", id: "normal" };
  html = el.fcCards(3);
  assert.ok(html.includes("For these 2 this is normal") && html.includes('data-fc-normal="0"') && !html.includes('data-fc-pick="keep"') && html.includes("For good"), "its own answer takes the place of Intended");
  const sent = [], all = el.data.findings;
  el._hass.callWS = async msg => { sent.push(msg); return {}; }; el.reloadAfterDecision = async () => {};
  await el.fcDecide(["a", "b"], "keep", 0);
  assert.ok(sent.filter(m => m.type.endsWith("/ignore")).every(m => m.kind === "keep" && m.reason && !("days" in m)) && el.fcToast.text.includes("stays watched"), "for good: kept without a time");
  el.data = { ...el.data, findings: all.map(x => ({ ...x, ignored: false, ignore_info: null, impact_facts: [{ fact: "critical" }] })) }; el.fc.state.log = []; el.fcToast = null; el._rev++;
  assert.ok(el.fcCards(3).includes('data-fc-normal="90"') && !el.fcCards(3).includes('data-fc-normal="0"'), "a critical object only with a time");
  el.data = { ...el.data, findings: all.map(x => ({ ...x, ignored: false, ignore_info: null })) }; el._rev++;
  el.data = { ...el.data, objects: el.data.objects.slice(0, 3) };
  assert.ok(el.fcCards(3).includes("No entity of this device delivers a value, for 8 days."));
  assert.equal(el.fcRecMany(el.data.findings, "device:d", device).act, "mark", "wholly silent and unused: the note");
  el.data = { ...el.data, objects: [...el.data.objects, { object_type: "automation", object_id: "automation.x", name: "Done" }], edges: [{ source: "automation:automation.x", target: "entity:sensor.b", relation: "TRIGGERS_ON" }] };
  assert.equal(el.fcRecMany(el.data.findings, "device:d", device).act, "check");
});

test("an answer on an outage covers its follow-ups, the counter counts cards, and released follow-ups are offered once", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type.endsWith("/first_cleanup_follow") ? { decided_keys: msg.keys } : msg.type.endsWith("/first_cleanup_set") ? el.fc : msg.type.endsWith("/ignore") ? { followers: ["a"] } : {}; } };
  el.render = () => {}; el.reloadAfterDecision = async () => {};
  const f = (key, rule, object_id) => ({ key, rule_id: rule, object_id, classification: "unavailable", topic: "down", impact: "high", ignored: false, first_detected_at: "2026-10-01T00:00:00+00:00" });
  const objects = [{ object_type: "device", object_id: "d", name: "Gateway" }, { object_type: "entity", object_id: "sensor.a", name: "Flow", device_id: "d" }];
  el.data = { ...DATA, objects, causes: [{ finding_key: "d", follower_keys: ["a"], total_followers: 1 }], findings: [f("d", "device.down", "d"), f("a", "entity.state_unavailable", "sensor.a")] };
  el.fc = { later_days: 90, state: { started_at: "2026-11-01T00:00:00+00:00", short: true, stage: 3, done: [], log: [], start_count: 1 }, stages: { 1: [], 2: [], 3: ["d"], 4: [], 5: [] } };
  el.fcWiz = { step: 3, on: true };
  assert.ok(el.statusFields({ key: "d", kind: "snooze", days: 30, reason: "" }, "one").includes("this finding and 1 follow-up"), "the form of the findings page says so too");
  assert.ok(!el.statusFields({ key: "d", kind: "ignore", days: 0, reason: "" }, "one").includes("follow-up"), "a false alarm is about the one finding");
  el.fcPop = { card: "d", id: "follows" };
  const card = el.fcCards(3);
  el.fcPop = null;
  assert.ok(card.includes("1 follow-up hangs on it") && card.includes("Flow") && card.includes(el.esc(el.t("fcFollowsCover"))), "the follow-ups stand behind their chip");
  await el.fcDecide(["d"], "snooze");
  assert.ok(calls.filter(c => c.type.endsWith("/ignore")).length === 1 && !calls.some(c => c.type.endsWith("/first_cleanup_follow")), "the server gives the follow-ups the answer");
  const entry = el.fcLogGet()[0];
  assert.ok(entry.n === 1 && entry.keys.join() === "d,a" && el.data.findings.every(x => x.ignored));
  assert.ok(el.fcCounterHtml().html.includes("All that matters is done") && el.fcCounterHtml().pct === 100);
  Object.assign(el.data.findings[1], { ignored: false, ignore_info: null });
  el._rev++;
  el.data = { ...el.data, causes: [] };
  el.fc.stages[3] = ["a"];
  assert.ok(el.fcReleasedPanel(3).includes("1 follow-up of an outage decided earlier"));
  assert.ok(el.fcCounterHtml().html.includes("1 card open"));
  await el.fcReleasedRun(true, 3);
  assert.ok(el.data.findings[1].ignored && el.fcLogGet()[1].n === 0 && el.fcDecided() === 1 && calls.some(c => c.action === "released"));
});

test("an offline device lists what to look at and a look now, and no way of Fix", async () => {
  const { el } = panel("en");
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type.endsWith("/fix_check") ? { result: "open", detail: "unavailable" } : {}; } };
  el.render = () => {};
  const f = { key: "k1", rule_id: "device.down", object_id: "d", classification: "unavailable", topic: "down", impact: "low", ignored: false, first_detected_at: new Date(Date.now() - 9 * 3600000).toISOString(), confidence: 0.9 };
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d", name: "Echo" }], causes: [], findings: [f] };
  el.fc = { later_days: 90, state: { stage: 3, done: [], log: [], start_count: 1 }, stages: { 1: [], 2: [], 3: ["k1"], 4: [], 5: [] } };
  el.fcWiz = { step: 3, on: true };
  let html = el.fcCards(3);
  assert.ok(!html.includes('data-fc-pick="keep"') && html.includes('data-fc-pick="snooze"'), "a device that is down says 'intended' by the object note, like the Fix page");
  assert.ok(html.indexOf('data-fc-pick="snooze"') < html.indexOf('data-fc-pick="check"') && /data-fc-pick="snooze"[^>]*checked/.test(html) && !html.includes("data-fc-looknow"), "a row after the recommended Later, not picked");
  el.fcPick = { card: "k1", id: "check" };
  html = el.fcCards(3);
  assert.ok(html.includes("data-fc-looknow") && html.includes("Check it yourself") && !html.includes("data-fc-object"));
  assert.ok(html.includes('data-ha-path="/config/devices/device/d"') && !html.includes("/config/integrations"), "the device page is all there is to open");
  el.fixKey = "k1"; el.fixWays = [{ way: "wait", kind: "info", recommended: true }, { way: "open_integration", kind: "link", path: "/config/integrations" }];
  html = el.fcCards(3);
  assert.ok(html.includes('data-ha-path="/config/integrations"') && !html.includes("fixWay_wait") && !html.includes("<strong>Wait"), "the page is a button in the tile, waiting is no row");
  await el.fcLookNow("k1");
  assert.ok(calls.some(c => c.type === "ha_housekeeper/fix_check" && c.finding_key === "k1"));
  html = el.fcCards(3);
  assert.ok(html.includes("Not fixed yet") && /data-fc-pick="check"[^>]*checked/.test(html), "the answer of the look is shown beside its picked row");
});

test("a device that is down and belongs to one integration offers reloading it as a plan, and the card then offers Fix", () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({}) };
  el.render = () => {};
  const f = { key: "k1", rule_id: "device.down", object_id: "d", classification: "unavailable", topic: "down", impact: "low", ignored: false, first_detected_at: new Date(Date.now() - 9 * 3600000).toISOString(), confidence: 0.9 };
  const device = (ids) => ({ object_type: "device", object_id: "d", name: "Echo", config_entry_ids: ids });
  el.data = { ...DATA, objects: [device(["e1"])], causes: [], findings: [f] };
  const plans = el.fixItems(el.data.objects[0], "device:d").items.filter(it => it.plan).map(it => it.plan);
  assert.equal(JSON.stringify(plans), JSON.stringify([{ kind: "reload_integration", object_id: "e1" }]));
  assert.ok(el.fcFixable(f, "device:d"));
  el.data = { ...DATA, objects: [device(["e1", "e2"])], causes: [], findings: [f] };
  assert.ok(!el.fcFixable(f, "device:d"), "two integrations: no single one to reload");
});

test("an integration that keeps failing to set up offers the auto-pause, and the card recommends it by name", () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({}) };
  el.render = () => {};
  const f = { key: "k1", rule_id: "config_entry.not_loaded", object_id: "e1", classification: "unavailable", topic: "down", impact: "medium", ignored: false, evidence: [{ kind: "setup_in_progress" }], first_detected_at: new Date(Date.now() - 47 * 3600000).toISOString(), confidence: 0.9 };
  el.data = { ...DATA, objects: [{ object_type: "config_entry", object_id: "e1", name: "Landkreis" }], causes: [], findings: [f] };
  assert.ok(!el.fcFixable(f, "config_entry:e1"), "no way yet: no tile Fix");
  el.autoPause = { pausable: [{ entry_id: "e1" }], paused: [] };
  assert.ok(el.fcFixable(f, "config_entry:e1"));
  const rec = el.fcRecCard(f, "config_entry:e1");
  assert.equal(rec.act, "fix");
  assert.equal(rec.head, "Auto-pause.");
});

test("the page Fix has the auto-pause and the longer limit as rows, as the cleanup has", async () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({ ways: [] }) };
  el.render = () => {};
  const down = { key: "k1", rule_id: "config_entry.not_loaded", object_id: "e1", classification: "unavailable", topic: "down", impact: "medium", ignored: false, evidence: [{ kind: "setup_in_progress" }], first_detected_at: new Date(Date.now() - 47 * 3600000).toISOString() };
  const stale = { key: "k2", rule_id: "entity.stale", object_id: "sensor.a", topic: "stale", impact: "low", ignored: false, evidence: [{ idle_hours: 100, limit_hours: 24 }] };
  el.data = { ...DATA, objects: [{ object_type: "config_entry", object_id: "e1", name: "Landkreis" }, { object_type: "entity", object_id: "sensor.a", name: "A" }], causes: [], findings: [down, stale] };
  el.autoPause = { pausable: [{ entry_id: "e1" }], paused: [] };
  el.openFix("k1");
  await new Promise(r => setTimeout(r, 0));
  assert.match(el.fixDecide(down), /data-ap-send="e1"/);
  el.openFix("k2");
  await new Promise(r => setTimeout(r, 0));
  assert.ok(el.fixDecide(stale).includes("data-fc-stale="));
});

test("the longer limit on the page Fix stands under Sort it out, shows no steps and leads back to the list", async () => {
  const { el } = panel("en");
  const stale = { key: "k2", rule_id: "entity.stale", object_id: "sensor.a", topic: "stale", impact: "low", ignored: false, evidence: [{ idle_hours: 354, limit_hours: 48, longest_pause_hours: 700 }] };
  el._hass = { language: "en", callWS: async () => ({ ways: [] }) };
  el.render = () => {};
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A" }], causes: [], findings: [stale] };
  el.view = "findingsNav";
  el.openFix("k2");
  await new Promise(r => setTimeout(r, 0));
  el.fixWayPick("stale");
  const html = el.headAndContent(), group = html.slice(html.indexOf('id="fxg-sort"'), html.indexOf('id="fxg-fix"') > html.indexOf('id="fxg-sort"') ? html.indexOf('id="fxg-fix"') : undefined);
  assert.ok(group.includes('data-fix-way="stale"') && html.includes('value="1056"') && html.includes('class="fixsteps idle"'));
  el.fixGo(3);
  assert.ok(el.headAndContent().includes('class="fixsteps"'), "steps once one was begun");
  el.openFix("k2");
  el.refreshData = async () => { el.data = { ...el.data, findings: [] }; };
  const gone = async () => { await el.refreshData(); return el.headAndContent(); };
  const before = el.data, page = await gone();
  assert.ok(page.includes("fixcard") && !page.includes("fixsteps") && !page.includes("Step 3 of 3"), "gone by a scan: no step");
  el.data = before;
  await el.fcStaleSet("sensor.a", 1056);
  assert.equal(el.view, "findingsNav");
});

test("the page Fix has the check list for an outage Housekeeper cannot repair, with the page of the integration only there", async () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({ ways: [{ way: "open_integration", kind: "panel", path: "/config/integrations", enabled: true }] }) };
  el.render = () => {};
  const f = { key: "k1", rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable", topic: "down", impact: "medium", ignored: false, evidence: [], first_detected_at: new Date(Date.now() - 5 * 864e5).toISOString() };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A" }], causes: [], findings: [f] };
  el.openFix("k1");
  await new Promise(r => setTimeout(r, 0));
  assert.ok(el.fixDecide(f).includes('data-fix-way="check"'), "looking yourself is a row of the list");
  el.fixPick = "check";
  const html = el.fixDecide(f);
  assert.ok(html.includes("fcchecklist") && html.includes("data-fc-looknow"), "picked, its questions stand beside the list");
  assert.equal((html.match(/data-ha-path="\/config\/integrations"/g) || []).length, 1);
});

test("a decided finding has the same two groups on the page Fix; another entry changes the decision", async () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({ ways: [] }) };
  el.render = () => {};
  const f = { key: "k1", rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable", topic: "down", impact: "low", ignored: true, ignored_by: "user", ignore_info: { kind: "snooze", reason: "x" }, evidence: [] };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A" }], causes: [], findings: [f] };
  el.openFix("k1"); await new Promise(r => setTimeout(r, 0));
  const html = el.fixDecide(f);
  assert.ok(html.includes("Sort it out") && html.includes("Fix") && html.includes('data-fix-sort="keep"') && !html.includes("data-decide-open"));
  await el.fixSortPick("keep");
  assert.equal(el.decide?.kind, "keep");
});

test("the page Fix opened from a card names its way back like the band of the cleanup and shows no second band", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [], causes: [] };
  el.fc = { state: { started_at: "2026-12-01T00:00:00Z" } };
  el.view = "findingsNav"; el.fcWiz = { step: 1, look: false, on: true };
  el.noteJump("fix"); el.view = "fix";
  assert.ok(el.heading().includes("Back to the cleanup"));
  assert.equal(el.fcBand(), "");
  el.view = "findingsNav";
  assert.ok(!el.heading().includes("Back to the cleanup"), "inside the cleanup back leaves it");
});

test("a start compares each integration with its usual time and links to the ones the scan knows", () => {
  const { el } = panel("en");
  const item = (seconds, extra = {}) => ({ domain: "alexa_devices", title: "rrm", seconds, state: "loaded", entries: 1, ...extra });
  const starts = [item(75), item(20), item(22), item(21)].map((i, n) => ({ at: `2026-10-2${3 - n}T10:00:00Z`, items: [i] }));
  el.sysState("starts").data = { starts };
  assert.match(el.startCompare(starts[0], starts[0].items[0]), /pill warn[^>]*>54 s slower than usual/);
  assert.match(el.startCompare(starts[1], starts[1].items[0]), /muted[^>]*>as usual</, "close to the average");
  assert.match(el.startCompare(starts[3], starts[3].items[0]), /class="muted"/, "no earlier starts to compare with");
  const row = el.startRow(starts[0], starts[0].items[0], 75, new Map([["alexa_devices", { custom: true }]]));
  assert.match(row, /data-object="integration:alexa_devices"/);
  assert.match(row, />custom</);
});

test("the selection bar offers each action only where it fits and says how many it takes", async () => {
  const { el } = panel("en");
  const calls = [];
  const mark = { kind: "expected_offline", at: "t1" };
  const f = (id, extra) => ({ rule_id: "entity.state_unavailable", object_id: id, classification: "unavailable", confidence: 0.9, key: `k|${id}`, ignored: false, evidence: [], ...extra });
  const ent = (id, extra) => ({ object_type: "entity", object_id: id, name: id, status: "unavailable", ...extra });
  el.data = { ...DATA, objects: [ent("sensor.a", { mark }), ent("sensor.b")], findings: [f("sensor.a", { ignored: true, ignored_by: "mark", mark }), f("sensor.b")], causes: [] };
  el.findSel = new Set(["k|sensor.a"]);
  let html = el.findSelBar([]);
  assert.ok(html.includes("data-fsel-markclear") && !html.includes("data-fsel-unhide") && !html.includes('data-fsel-state="status"'), "a mark hides it: only the mark can go");
  el.findSel.add("k|sensor.b");
  html = el.findSelBar([]);
  assert.ok(html.includes("data-fsel-markclear") && html.includes("data-fix-many") && html.includes("<small>1 of 2</small>"), "a mixed pick says how many each menu item takes");
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type === "ha_housekeeper/inventory" ? { ...DATA, findings: [], causes: [] } : {}; } };
  await el.clearSelectedMarks();
  assert.deepEqual(calls.filter(c => c.type === "ha_housekeeper/mark_clear").map(c => c.object_id), ["sensor.a"]);
});

const CHECK_LOG = {
  days: 7, total: 4, retention_days: 90, max_events: 5000, recurring: [],
  summary: { changes: 3, problems: 1, flapping: 0, longest_problem_seconds: 2280 },
  strips: [{ area: "backup", segments: [{ level: "ok", share: 0.9 }, { level: "problem", share: 0.05 }, { level: "none", share: 0.05 }] }],
  entries: [
    { at: "2026-10-25T03:41:00+00:00", kind: "change", area: "backup", check: "last_run", from: "problem", to: "ok", cause: { gap_minutes: 0, limit_minutes: 60 }, lasted_seconds: 2280 },
    { at: "2026-10-25T03:03:00+00:00", kind: "change", area: "backup", check: "last_run", from: "ok", to: "problem", cause: { gap_minutes: 1461, limit_minutes: 60, running: true, odd_key: 4 } },
    { at: "2026-10-24T23:50:00+00:00", kind: "start", down_seconds: 2460, gap: true },
    { at: "2026-10-24T21:30:00+00:00", kind: "change", area: "auto_pause", check: "paused", from: "ok", to: "note", cause: { domain: "tibber" } },
  ],
};

test("the History page shows the strips, the changes with their causes and gaps, and filters them", () => {
  const { el } = panel("en");
  el._hass.callWS = async () => CHECK_LOG;
  el.data = DATA; el.view = "checklog"; el.checkLog = CHECK_LOG; el._clRequested = true;
  const html = el.checkLogView();
  assert.ok(html.includes("cl-none") && html.includes("cl-problem"));
  assert.ok(html.includes("Backup protection") && html.includes("Last automatic run") && html.includes("Backup running: yes") && html.includes("odd key: 4") && html.includes("Integration tibber"));
  assert.ok(html.includes('data-rowtone="red"') && html.includes('data-rowtone="warn"') && html.includes("No data") && html.includes("data-cl-refresh"));
  el.lv.checklog.f = { level: "attention" };
  assert.ok(!el.checkLogView().includes("No data"), "only problems and notes leave out the gap");
  el.lv.checklog.f = { area: "auto_pause" };
  const one = el.checkLogView();
  assert.ok(one.includes("Integration tibber") && !one.includes("Backup running"));
  el.lv.checklog.f = {}; el.lv.checklog.q = "nothing like this";
  assert.ok(el.checkLogView().includes(el.t("noMatches")));
});

test("the History start lines say why, how long, what followed; days are headings; tiles filter by type", () => {
  const { el } = panel("en");
  const log = { ...CHECK_LOG, summary: { ...CHECK_LOG.summary, restarts: 1, updates: 1 }, entries: [
    { at: "2026-10-25T04:00:00+00:00", kind: "start", down_seconds: 130, gap: false, reason: "update", first_check_seconds: 45, after: { problem: 2, note: 1 }, updates: [{ at: "2026-10-25T03:59:00+00:00", kind: "update", what: "core", from: "2026.10.3", to: "2026.10.4" }] },
    { at: "2026-10-24T10:00:00+00:00", kind: "start", down_seconds: 20, gap: false, reason: "restart" },
    { at: "2026-10-24T09:00:00+00:00", kind: "start", down_seconds: 2400, gap: true, reason: "restart" },
  ] };
  el.data = DATA; el.view = "checklog"; el.checkLog = log; el._clRequested = true;
  const html = el.checkLogView();
  assert.ok(html.includes("Home Assistant updated and restarted") && html.includes("Version 2026.10.3 to 2026.10.4") && html.includes("was off for 2 min 10 s") && html.includes("first check after 45 s") && html.includes("afterwards: 2× Problem, 1× Note"));
  assert.ok(html.includes("Shut down cleanly and started again") && html.includes("Unreachable from"));
  assert.equal((html.match(/class="static daygroup"/g) || []).length, 2, "one heading per day");
  assert.ok(html.includes('data-lf-set="checklog|area|updates"') && html.includes('data-lf-set="checklog|area|restarts"'));
});

test("the History page: the row menu marks a change as a false alarm, which dims it, and the export holds the numbers", async () => {
  const { el } = panel("en");
  const calls = [];
  const log = { ...CHECK_LOG, entries: CHECK_LOG.entries.map((e, i) => (e.kind === "change" ? { ...e, id: `${e.at}|${e.area}|${e.check}` } : e)) };
  el._hass.callWS = async msg => { calls.push(msg); return log; };
  el.data = DATA; el.view = "checklog"; el.checkLog = log; el._clRequested = true;
  let html = el.checkLogView();
  assert.ok(html.includes("data-cl-mark=") && html.includes("False alarm: restart") && html.includes('data-cl-check="backup/last_run"') && html.includes('data-jump="maintenance"'));
  assert.ok(!html.includes("data-cl-unmark"));
  await el.clMark("2026-10-25T03:03:00+00:00|backup|last_run", "restart");
  assert.equal(JSON.stringify(calls[0]), JSON.stringify({ type: "ha_housekeeper/check_log_mark", change: "2026-10-25T03:03:00+00:00|backup|last_run", reason: "restart" }));
  el.checkLog = { ...log, entries: log.entries.map(e => (e.check === "last_run" && e.to === "problem" ? { ...e, dismissed: "restart" } : e)) };
  html = el.checkLogView();
  assert.ok(html.includes("False alarm · restart") && html.includes("data-cl-unmark=") && html.includes("cldim"));
  el.clCheck = "auto_pause/paused";
  assert.ok(!el.checkLogView().includes("Backup running") && el.checkLogView().includes("Only: "));
  el.clCheck = "";
  const saved = [];
  el.downloadRows = (name, header, rows) => saved.push([name, header, rows]);
  el.checkLogView();
  el.exportList("checklog", "csv");
  const [name, header, rows] = saved[0];
  assert.equal(name, "history");
  assert.equal(header.length, 9);
  assert.equal(rows.length, 4, "every line of the page: the changes and the gap");
  assert.deepEqual(rows.map(r => r[1]).sort(), ["change", "change", "change", "gap"]);
  assert.ok(rows.some(r => r[6].includes("gap_minutes=1461") && r[8] === "restart"));
  assert.equal(rows.find(r => r[1] === "gap")[7], 2460, "the gap holds its downtime in seconds");
});

test("the History list can be cut to the time since the last restart", () => {
  const { el } = panel("en");
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const log = { ...CHECK_LOG, entries: [
    { at: iso(20 * 60e3), kind: "change", area: "auto_pause", check: "paused", from: "ok", to: "note", cause: { domain: "newer" } },
    { at: iso(30 * 60e3), kind: "start", down_seconds: 20, gap: false, reason: "restart" },
    { at: iso(40 * 60e3), kind: "change", area: "auto_pause", check: "paused", from: "ok", to: "note", cause: { domain: "older" } },
  ] };
  el.data = DATA; el.view = "checklog"; el.checkLog = log; el._clRequested = true;
  el.checkLogView();
  el.lv.checklog.f = { since: "start" };
  const html = el.checkLogView();
  assert.ok(html.includes("Integration newer") && html.includes("Home Assistant started") && !html.includes("Integration older"));
});

test("the History shows a backup run as one line with its span, or as running", () => {
  const { el } = panel("en");
  const log = { ...CHECK_LOG, entries: [
    { at: "2026-10-25T11:30:00+00:00", kind: "backup_run", id: "a|backup|run" },
    { at: "2026-10-25T11:22:00+00:00", kind: "backup_run", id: "b|backup|run", ended: "2026-10-25T11:24:00+00:00", seconds: 120 },
  ] };
  el.data = DATA; el.view = "checklog"; el.checkLog = log; el._clRequested = true;
  const html = el.checkLogView();
  assert.ok(html.includes("2 min") && html.includes("running since") && html.includes(">Backup</button>"));
  assert.equal((html.match(/Backup started/g) || []).length, 0);
});

test("the History page without entries says what it keeps, and a failed read says so", () => {
  const { el } = panel("de");
  el._hass.callWS = async () => ({});
  el.data = DATA; el.view = "checklog"; el._clRequested = true;
  el.checkLog = { ...CHECK_LOG, entries: [], strips: [], total: 0, summary: { changes: 0, problems: 0, flapping: 0, longest_problem_seconds: 0 } };
  assert.ok(el.checkLogView().includes("Noch keine Wechsel.") && el.checkLogView().includes("90 Tage"));
  el.clError = "boom";
  assert.ok(el.checkLogView().includes("konnte nicht gelesen werden"));
});

test("the History page is a standard table: updates and edits link to their pages, a change says it follows a restart, tiles and strips filter", () => {
  const { el } = panel("en");
  const log = {
    days: 7, total: 4, retention_days: 90, max_events: 5000, recurring: [], summary: { changes: 1, problems: 1, flapping: 0, longest_problem_seconds: 0 },
    strips: [{ area: "backup", segments: [{ level: "ok", share: 1 }] }],
    entries: [
      { at: "2026-10-25T07:55:00+00:00", kind: "change", id: "x", area: "database", check: "integrity", from: "ok", to: "problem" },
      { at: "2026-10-25T07:51:00+00:00", kind: "update", what: "core", from: "2026.10.3", to: "2026.10.4" },
      { at: "2026-10-25T07:50:00+00:00", kind: "start", down_seconds: 20 },
      { at: "2026-10-25T07:00:00+00:00", kind: "config", area: "config", key: "automation.nope" },
    ],
  };
  el.data = DATA; el.view = "checklog"; el.checkLog = log; el._clRequested = true;
  const html = el.checkLogView();
  assert.ok(html.includes("<table") && html.includes("shortly after an update") && html.includes('data-jump="maintenance" data-jump-tab="updates"'));
  assert.ok(html.includes('data-lf-set="checklog|level|problem"') && html.includes('data-lf-set="checklog|area|backup"') && html.includes('data-cl-flap=""'));
  assert.ok(html.includes("Restarts") && html.includes("Configuration changed") && html.includes("automation.nope"));
});

test("the simple view lists fewer pages, the full view all, and an open page is never missing from the bar", () => {
  const { el, NAV, NAV_GROUPS } = panel("de");
  assert.equal(el.prefs.view, "full");
  assert.equal(el.navGroups(), NAV_GROUPS);
  el.prefs = { ...el.prefs, view: "simple" };
  const listed = () => el.navGroups().flatMap(([, views]) => views);
  el.view = "overview";
  assert.equal(listed().join(), "overview,findingsNav,maintenance,batteries,reminders,exceptions");
  for (const [view] of NAV) {
    if (view === "settings") continue;
    el.view = view;
    assert.ok(listed().includes(view), `${view} stays in the bar while it is open`);
    assert.equal(el.navGroups()[0][0], "navGroupActions");
  }
  assert.ok(el.settingsTabs().some(([id]) => id === "view"));
  el.view = "settings"; el.settingsTab = "view";
  const card = el.settingsView();
  assert.ok(card.includes('value="full"') && card.includes("data-view-radio") && card.includes("data-pref-switch=\"details\""));
  assert.ok(card.includes("6 Seiten in 2 Gruppen") && card.includes(">Betrieb<") && card.includes(">Bestand<") && card.includes('class="nochip"') && card.includes("data-pref-switch=\"details\"") && !card.includes("factnote"));
});

test("the technical details follow the view, stay changeable, and are marked so one rule hides them", () => {
  const { el } = panel("de");
  assert.equal(el.prefs.details, true);
  el.setPref("view", "simple");
  assert.equal(el.prefs.details, false);
  el.setPref("details", true);
  assert.equal(el.prefs.view, "simple");
  assert.equal(el.prefs.details, true);
  el.setPref("view", "full");
  assert.equal(el.prefs.details, true);
  assert.equal(el.sanitizePrefs({ view: "simple" }).details, false);
  assert.equal(el.sanitizePrefs({ view: "simple", details: true }).details, true);
  const finding = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable", impact: "high", confidence: 0.9, first_detected_at: "2026-10-01T00:00:00+00:00" };
  const row = el.findingTableRow(finding);
  assert.ok(row.includes('class="id tech"') && row.includes('class="tech" data-label') && row.includes('title="entity.state_unavailable"'));
  const below = el.findingTableRow(finding, 1, false, false, { topic: el.findingTopic(finding), level: el.levelOf(finding), conf: 0.9, since: el.ageCell(finding.first_detected_at) });
  assert.equal(below.match(/samecell/g)?.length, 4, "what the head says already is dimmed below it");
  assert.ok(below.includes(`tile ${el.levelTone(el.levelOf(finding), "x")}`), "the symbol has the colour of the level");
  el.prefs = { ...el.prefs, details: false };
  assert.equal(el.showTech(), false);
  assert.ok(el.detailTabs({ object_type: "entity", object_id: "sensor.a" }, "entity:sensor.a").every(([id]) => !["relations", "technical", "diagnosis"].includes(id)));
});

test("the simple view lists what hidden pages would show in the bar, and the search says a page is only in the full bar", () => {
  const { el } = panel("de");
  el.data = DATA;
  el.navFigures = () => ({ counts: { findingsNav: 3, monitor: 2, policies: 1, batteries: 4 }, status: { monitor: { tone: "red", text: "2 gestört", hint: "h1" }, autopause: { tone: "mute", text: "aus", hint: "h2" } } });
  const card = el.hiddenNotesCard();
  assert.ok(card.includes('data-jump="monitor"') && card.includes('data-jump="policies"'));
  assert.ok(!card.includes('data-jump="batteries"') && !card.includes('data-jump="findingsNav"') && !card.includes('data-jump="autopause"'));
  el.prefs = { ...el.prefs, view: "simple" };
  el.quickQuery = "ausfälle";
  const hidden = el.quickEntries().filter(e => e.kind === "page");
  for (const e of hidden) assert.equal(e.hiddenInSimple, !["overview", "findingsNav", "maintenance", "batteries", "reminders", "exceptions", "settings"].includes(e.view));
  el.view = "findingsNav"; el.lvState("findings", "impact", "desc");
  assert.ok(el.findingsTable([]).includes('data-pref="details|true"') === false);
  el.prefs = { ...el.prefs, details: false };
  assert.ok(el.findingsTable([]).includes('data-pref="details|true"'));
});

test("a young installation starts in the simple view and asks once; an old one or a saved profile keeps the full view; widening by hand three times brings a hint", () => {
  const store = {}, storage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const young = () => { const el = panel("de", { localStorage: storage }).el; el.render = () => {}; el._userPrefsEmpty = true; return el; };
  const recent = new Date(Date.now() - 864e5).toISOString(), old = new Date(Date.now() - 30 * 864e5).toISOString();
  let el = young();
  el.data = { meta: { scanned_at: recent }, findings: [{ first_detected_at: recent }] };
  el.firstContact();
  assert.equal(el.prefs.view, "simple");
  assert.equal(el.prefs.details, false);
  assert.ok(el.viewAskCard().includes('data-view-ask="stay"'));
  el.answerViewAsk("stay");
  assert.equal(el.viewAskCard(), "");
  assert.equal(JSON.parse(store["ha_housekeeper.prefs"]).viewAsked, true);
  // a browser that saved something before is not asked
  el = panel("de", { localStorage: storage }).el; el.render = () => {}; el._userPrefsEmpty = true;
  el.data = { meta: { scanned_at: recent }, findings: [] };
  el.firstContact();
  assert.equal(el._freshPrefs, false);
  // an installation with old findings keeps the full view
  for (const k of Object.keys(store)) delete store[k];
  el = young(); el.data = { meta: { scanned_at: old }, findings: [{ first_detected_at: old }] };
  el.firstContact();
  assert.equal(el.prefs.view, "full");
  // the hint after three manual widenings, and "do not ask again"
  el.setPref("view", "simple");
  for (let i = 0; i < 3; i++) { el.setPref("details", false); el.setPref("details", true); }
  assert.ok(el.viewAskCard().includes('data-view-ask="never"'));
  el.answerViewAsk("never");
  assert.equal(el.viewAskCard(), "");
  assert.equal(el.prefs.moreUses, -1);
});

test("the info bar names the view next to the protection mode and keeps the last plan short", () => {
  const { el } = panel("de");
  el.data = { meta: { protection: "full" } };
  el.journal = [{ finished_at: new Date(Date.now() - 5 * 864e5).toISOString(), undoable: false }];
  const items = el.safetyItems();
  assert.equal(items.find(i => i[0] === "view")[2], "Ansicht: Vollständig");
  assert.equal(items.find(i => i[0] === "view")[3], "settings");
  const last = items.find(i => i[0] === "last");
  assert.ok(last[2].endsWith("· endgültig") && !/\d{4}|\d:\d/.test(last[2]), last[2]);
  assert.ok(last[4].includes(":"));
});

test("the protection card lists what each step allows and blocks, and a table that follows the order of the steps", () => {
  const { el } = panel("de");
  el.data = { ...DATA, meta: { ...DATA.meta, protection: "confirmed" } };
  const card = el.protectionCard();
  assert.equal((card.match(/class="okchip"/g) || []).length, 4 + 3 + 5);
  assert.equal((card.match(/class="nochip"/g) || []).length, 2 + 4);
  assert.ok(card.includes("Was bei welcher Stufe geht") && card.includes("Schutzmodus"));
  const rows = card.match(/<tr><td>[^<]*<\/td>(<td class="(yes|no)"[^>]*>[^<]*<\/td>){3}<\/tr>/g) || [];
  assert.equal(rows.length, 5);
  assert.ok(rows[1].match(/class="no"/g).length === 1 && rows[3].match(/class="no"/g).length === 2);
});

test("the effect line says what an action hides, whether cleanup stays away and when it comes back", () => {
  const { el } = panel("en");
  const cells = html => [...html.matchAll(/<dd>(.*?)<\/dd>/g)].map(m => m[1].replace(/<[^>]+>/g, ""));
  assert.deepEqual(cells(el.statusEffect({ days: 90 }, "keep", false)), ["this one finding", "not blocked", "after 90 days for a new look"]);
  assert.equal(cells(el.statusEffect({ days: 0 }, "ignore", true))[2], "not by itself");
  assert.deepEqual(cells(el.markEffectLine({ kind: "seasonal", days: 0, wmode: "time" }, false)).slice(1), ["blocked", "outside the time window"]);
  assert.deepEqual(cells(el.markEffectLine({ kind: "replaced", days: 30 }, false)).slice(1), ["allowed later", "after 30 days"]);
  assert.deepEqual(cells(el.ruleEffect({ action: "delay", days: 7, scope: "always" })).slice(1), ["not blocked", "after 7 days of outage"]);
  assert.ok(cells(el.ruleEffect({ action: "hide", scope: "vacation" }))[0].includes("in vacation mode only"));
  assert.equal(cells(el.ruleEffect({ action: "hide", scope: "always", review: 90 }))[2], "only when you delete the rule · a task to check it after 90 days");
});

test("a note or rule says when a way of a higher rank hides the findings already", () => {
  const { el } = panel("en");
  const hidden = [{ ignored: true, ignored_by: "user" }, { ignored: true, ignored_by: "rule" }, { ignored: false }];
  const note = el.coverHint(hidden, ["user", "label", "rule"]), rule = el.coverHint(hidden, ["user", "label"]);
  assert.ok(note.includes("your decision (1)") && note.includes("a rule (1)") && note.includes("keeps the object from the cleanup"));
  assert.ok(rule.includes("your decision (1)") && !rule.includes("a rule") && el.coverHint([{ ignored: false }], ["user"]) === "");
});

test("the band of an object names the other ways that would hide a hidden finding as well", () => {
  const { el } = panel("en");
  const finding = { rule_id: "entity.state_unavailable", classification: "unavailable", key: "k1", object_id: "sensor.a", ignored: true, ignored_by: "user", ignore_info: { kind: "keep" }, also: [{ by: "rule" }, { by: "mark", kind: "seasonal" }] };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A" }], findings: [finding] };
  const band = el.statusBand({ object_type: "entity", object_id: "sensor.a" }, "entity:sensor.a");
  assert.ok(band.includes("Would also apply: a rule, the object note “Seasonal”") && band.includes("stay hidden anyway"));
});

test("the form of the selection lists what it acts on, and a finding can be taken out of it", () => {
  const { el } = panel("en");
  const f = (key, id) => ({ rule_id: "entity.state_unavailable", classification: "unavailable", key, object_id: id, ignored: false });
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "Alpha" }, { object_type: "entity", object_id: "sensor.b", name: "Beta" }], findings: [f("k1", "sensor.a"), f("k2", "sensor.b")] };
  el.findSel = new Set(["k1", "k2"]);
  el.bulk = { kind: "status", state: "keep", reason: "", days: 90, markKind: "", error: "" };
  const html = el.bulkForm();
  assert.ok(html.includes("2 findings affected") && html.includes("Alpha") && html.includes("Beta") && html.includes('data-bulk-drop="k1"'));
  el.findSel = new Set(["k1"]);
  assert.ok(!el.bulkForm().includes("data-bulk-drop"), "the last one cannot be taken out");
});

test("the area form lists the devices and entities the plan will change", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [{ object_type: "area", object_id: "hall", name: "Hall" }, { object_type: "device", object_id: "d1", name: "Hue bridge" }] };
  el.policies = { rules: [{ id: "r", items: [{ key: "i1", object_id: "d1", object_type: "device" }, { key: "i2", object_id: "light.a", object_type: "entity" }] }] };
  el.polSel = new Set(["i1", "i2"]);
  el.bulk = { kind: "area", area: "", error: "" };
  const html = el.areaForm();
  assert.ok(html.includes("2 devices and entities affected") && html.includes("Hue bridge") && html.includes("light.a") && !html.includes("data-bulk-drop"));
});

test("the note form of the selection lists the objects it will mark", () => {
  const { el } = panel("en");
  const f = (key, id) => ({ rule_id: "entity.state_unavailable", classification: "unavailable", key, object_id: id, ignored: false });
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "Alpha" }, { object_type: "entity", object_id: "sensor.b", name: "Beta" }], findings: [f("k1", "sensor.a"), f("k2", "sensor.b")] };
  el.findSel = new Set(["k1", "k2"]);
  el.bulk = { kind: "mark", state: "keep", reason: "", days: 0, markKind: "", error: "" };
  const html = el.bulkForm();
  assert.ok(html.includes("2 objects affected") && html.includes("Alpha") && html.includes("Beta"));
});

test("the kinds of an object note are tiles that say what each does, and when it applies are chips", () => {
  const { el } = panel("en");
  const html = el.markFormHtml({ kind: "keep", reason: "", target: "", days: 0, wmode: "", from: "21:00", to: "06:00", grace: 30 }, "entity:sensor.a");
  assert.ok(html.includes('data-mark-kind') && html.includes("Hides nothing, only protects from the cleanup") && !html.includes("<select data-mark-kind"));
  const timed = el.markFormHtml({ kind: "seasonal", reason: "", target: "", days: 0, wmode: "time", from: "21:00", to: "06:00", grace: 30 }, "entity:sensor.a");
  assert.ok(timed.includes('type="radio" class="sr-only" name="mark-wmode"') && timed.includes("data-mark-from"));
});

test("an object of the note form can be taken out of the selection with all its findings", () => {
  const { el } = panel("en");
  const f = (key, id) => ({ rule_id: "entity.state_unavailable", classification: "unavailable", key, object_id: id, ignored: false });
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "Alpha" }, { object_type: "entity", object_id: "sensor.b", name: "Beta" }], findings: [f("k1", "sensor.a"), f("k2", "sensor.b")] };
  el.findSel = new Set(["k1", "k2"]);
  el.bulk = { kind: "mark", state: "keep", reason: "", days: 0, markKind: "", error: "" };
  assert.ok(el.bulkForm().includes('data-bulk-dropobj="entity:sensor.a"'));
});

test("an orphaned statistic opens to show where the scan still names it and what it may have become", () => {
  const { el, shadow } = panel("en", { setTimeout: () => 0 });
  el._hass = { language: "en", callWS: async () => ({ available: false, busy: false, last: {} }) };
  const auto = { object_type: "automation", object_id: "a1", name: "Lights", status: "active" };
  const entity = { object_type: "entity", object_id: "sensor.old_power_2", name: "Power 2", status: "active", unit: "W" };
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [auto, entity], findings: [],
    edges: [{ source: "automation:a1", target: "entity:sensor.old_power", relation: "triggers", location: "trigger 1" }],
    orphaned_statistics: [{ statistic_id: "sensor.old_power", unit: "W", has_sum: false, has_mean: true, in_energy: false }] };
  el.view = "unreferenced"; el.unrefTab = "statistics";
  el.render();
  assert.ok(!shadow.innerHTML.includes("Still named in"));
  el.statOpen = ["sensor.old_power"];
  el.render();
  assert.ok(shadow.innerHTML.includes("Still named in") && shadow.innerHTML.includes('data-object="automation:a1"') && shadow.innerHTML.includes('data-object="entity:sensor.old_power_2"'));
});

test("a language is chosen by pattern, plural forms pick by number, and a missing text shows in English", () => {
  const { matchLanguage, pluralText } = loadPanel();
  const list = [{ code: "pt", patterns: ["pt", "pt-br"] }, { code: "zh-Hans", patterns: ["zh-hans", "zh-cn"] }];
  assert.deepEqual(["pt_BR", "pt-PT", "zh-Hans", "zh_CN", "zh-Hant", "fr", undefined].map(c => matchLanguage(list, c)), ["pt", "pt", "zh-Hans", "zh-Hans", "en", "en", "en"]);
  const ru = { one: "файл", few: "файла", many: "файлов", other: "файла (дробное)" };
  assert.deepEqual([1, 3, 5, 21, 1.5].map(count => pluralText(ru, "ru", { count })), ["файл", "файла", "файлов", "файл", "файла (дробное)"]);
  assert.equal(pluralText({ other: "x" }, "en", {}), "x");
  assert.deepEqual(["1 234", "1.021", "2", "5"].map(n => pluralText(ru, "ru", { n })), ["файла", "файл", "файла", "файлов"]); // a formatted number counts by its digits
  const days = { one: "{days} день", few: "{days} дня", many: "{days} дней", other: "{days} дня" };
  assert.deepEqual([1, 3, 30].map(n => pluralText(days, "ru", { days: n })), ["{days} день", "{days} дня", "{days} дней"], "the number a text names picks the form when it is not called count or n");
  assert.equal(pluralText({ one: "{name}: {days} d", other: "{name}: {days} ds" }, "en", { name: "Filter", days: 1 }), "{name}: {days} d", "a placeholder that is no number is skipped");
  const { el } = panel("de");
  el.prefs = { ...el.prefs, language: "xx" };
  assert.equal(el.lang, "de", "a language that is not listed is not used, Home Assistant decides");
});

test("a language file holds no stray key, keeps the placeholders of English and gives every plural text an other form", () => {
  const { TEXT } = loadPanel();
  const registry = JSON.parse(fs.readFileSync(new URL("../custom_components/ha_housekeeper/languages.json", import.meta.url), "utf8"));
  const holders = text => new Set(String(text).match(/\{\w+\}/g) || []);
  for (const { code } of registry.filter(l => l.code !== "de" && l.code !== "en")) {
    const texts = JSON.parse(fs.readFileSync(new URL(`../custom_components/ha_housekeeper/frontend/i18n/${code}.json`, import.meta.url), "utf8"));
    for (const [key, value] of Object.entries(texts)) {
      assert.ok(key in TEXT.en, `${code}: ${key} is not a text of the panel`);
      for (const form of typeof value === "string" ? [value] : Object.values(value)) {
        assert.ok([...holders(form)].every(name => holders(TEXT.en[key]).has(name)), `${code}: ${key} names a placeholder English does not have`);
      }
      if (typeof value === "object") assert.ok(typeof value.other === "string", `${code}: ${key} has no other form`);
      // The texts go into the page as they are: a translation may carry the markup of English, no other.
      const tags = text => new Set((String(text).match(/<\/?[a-zA-Z][\w-]*/g) || []).map(t => t.replace(/<\/?/, "").toLowerCase()));
      const allowed = tags(JSON.stringify(TEXT.en[key]));
      for (const form of typeof value === "string" ? [value] : Object.values(value)) {
        assert.ok([...tags(form)].every(name => allowed.has(name)), `${code}: ${key} holds markup English does not have`);
        assert.ok(!/\son\w+\s*=/i.test(form), `${code}: ${key} holds an event attribute`);
      }
    }
  }
});

test("the actions of an entity: a helper's entity points to its helper; the replace assistant says what happens to the old entity", () => {
  const { el } = panel("en");
  const live = { object_type: "entity", object_id: "sensor.live", name: "Live", status: "active" };
  const owned = { object_type: "entity", object_id: "sensor.sum", name: "Sum", status: "active", platform: "min_max", config_entry_id: "e1" };
  const helper = { object_type: "config_entry", object_id: "e1", name: "Sum helper", domain: "min_max" };
  el.data = { ...DATA, meta: { ...DATA.meta, recorder_available: true }, objects: [live, owned, helper], causes: [], findings: [] };
  const attrs = item => el.fixItems(item, `entity:${item.object_id}`).items.map(w => w.attr).join(" ");
  assert.ok(!attrs(live).includes("data-act-remove-working"), "a working entity is not removed: its integration would create it again");
  el.rwOld = "delete";
  assert.equal(JSON.stringify(el.rwDisableFlag("replace")), '{"delete_old":true}');
  assert.equal(JSON.stringify(el.rwDisableFlag("both")), "{}", "taking over the ID leaves the old entity alone");
  el.rwRec = "states";
  assert.equal(JSON.stringify(el.rwDisableFlag("replace")), '{"delete_old":true,"recorder":"states"}');
  assert.equal(JSON.stringify(el.rwDisableFlag("replace_statistics")), '{"delete_old":true}', "carried statistics leave nothing to delete");
  el.rwRec = "";
  const card = hows => el.rwDisableSwitch(hows);
  assert.ok(card(["replace"]).includes("data-rw-rec"), "references only: the history choice is offered");
  assert.ok(!card(["replace_statistics"]).includes("data-rw-rec"), "statistics are carried over: nothing is left to delete");
  assert.ok(card(["replace", "replace_statistics"]).includes("data-rw-rec"), "mixed pairs: offered for the plain ones");
  el.rwOld = "disable";
  assert.equal(JSON.stringify(el.rwDisableFlag("replace")), '{"disable_old":true}');
  assert.ok(attrs(owned).includes("data-act-remove-helper") && attrs(owned).includes("data-object"), "it points to the helper and offers its deletion");
});

test("the helper list can export and import; a file that is no export is refused before any plan", async () => {
  const { el } = panel("en");
  assert.ok(el.helperIoBar([{ object_type: "config_entry", object_id: "e1" }]).includes('data-helper-export-all="e1"'));
  const toasts = [];
  el.toast = (text, bad) => toasts.push([text, bad]);
  await el.importHelpers({ text: async () => "{\"format\":\"other\"}" });
  assert.deepEqual(toasts, [["This is not a Housekeeper helper file.", true]]);
  const sent = [];
  el.newPlan = async actions => { sent.push(...actions); return true; };
  el.render = () => {};
  await el.importHelpers({ text: async () => JSON.stringify({ format: "housekeeper-helper-export", helpers: [{ domain: "min_max", title: "X", options: {}, entities: [] }] }) });
  assert.equal(sent[0].kind, "import_helper");
  assert.equal(sent[0].helper.domain, "min_max");
});

test("the helper list shows area and labels per helper and filters those without", () => {
  const { el } = panel("en");
  const entry = { object_type: "config_entry", object_id: "e1", name: "Sum", domain: "min_max", status: "active" };
  const ent = { object_type: "entity", object_id: "sensor.sum", name: "Sum", platform: "min_max", config_entry_id: "e1", area_id: "hall", labels: ["l1"], status: "active" };
  const other = { object_type: "config_entry", object_id: "e2", name: "Bare", domain: "template", status: "active" };
  const bare = { object_type: "entity", object_id: "sensor.bare", name: "Bare", platform: "template", config_entry_id: "e2", status: "active" };
  el.data = { ...DATA, objects: [entry, ent, other, bare, { object_type: "area", object_id: "hall", name: "Hall" }], edges: [] };
  assert.equal(el.helperPlaceText(entry, "areas"), "Hall");
  assert.equal(el.helperPlaceText(other, "areas"), "");
  el.typeFilter = "helper";
  el.invSetFilter("gap", "noarea");
  assert.deepEqual(el.filtered().map(i => i.object_id).sort(), ["e2", "sensor.bare"]);
});

test("closing a replacement that ran empties the assistant; a preview that did not run keeps the entries", () => {
  const { el } = panel("en");
  el.data = DATA; el.journal = []; el.view = "cleanup";
  const plan = status => ({ plan_id: "pr", created_at: new Date().toISOString(), status, executed: status !== "dry_run", summary: { total: 1, ok: 1, review: 0, blocked: 0 },
    actions: [{ kind: "replace_references", object_id: "sensor.old", target: "sensor.new", name: "Old", verdict: "ok", executable: true, reasons: [], used_by: [] }] });
  el.replOld = "sensor.old"; el.replNew = "sensor.new"; el.rwOld = "delete";
  el.openNewPlan(plan("dry_run")); el.leavePlan();
  assert.equal(el.replOld, "sensor.old", "a preview left unrun keeps the pair");
  el.openNewPlan(plan("verified")); el.leavePlan();
  assert.equal(el.replOld + el.replNew + el.rwOld, "", "a replacement that ran starts from an empty assistant");
});

test("the bar of a selection: the pill shows only the picks and lets go when none is left; the inventory keeps its actions in one menu", () => {
  const { el } = panel("en");
  assert.equal(el.selTools("x", 0, "data-x-clear"), "", "nothing picked: no pill, no clear chip");
  el.selOnly = { x: true };
  assert.ok(el.selOnlyOn("x", 2) && el.selTools("x", 2, "data-x-clear").includes('aria-pressed="true"'), "the pill is pressed while the filter is on");
  assert.ok(!el.selOnlyOn("x", 0) && el.selOnly.x, "no picks, no narrowing");
  el.selTools("x", 0, "data-x-clear");
  assert.equal(el.selOnly.x, false, "an empty pick switches the filter off for good");
  el.invSel = new Set(["entity:a"]);
  const bar = el.invSelBar([{ object_type: "entity", object_id: "entity:a" }]);
  assert.ok(bar.includes("actmenu") && ["disable", "enable", "hide", "unhide"].every(t => bar.includes(`data-inv-state="${t}"`)) && !bar.includes('class="btn" data-inv-state'), "four actions, one menu");
});

test("a finding row on the object page leads to the page Fix and gathers the rest in one menu; a possible duplicate starts it with “Not a duplicate”", () => {
  const { el } = panel("en");
  const f = (id, rule) => ({ rule_id: rule, object_id: id, affected_object: "sensor.twin", classification: "duplicate", confidence: 0.8, key: `k|${id}`, ignored: false, evidence: [] });
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "a", status: "ok" }, { object_type: "entity", object_id: "sensor.b", name: "b", status: "ok" }], findings: [f("sensor.a", "entity.possible_duplicate"), f("sensor.b", "entity.state_unavailable")], causes: [] };
  const dup = el.findingRows("entity:sensor.a"), plain = el.findingRows("entity:sensor.b");
  assert.ok(dup.includes("actmenu") && dup.indexOf("data-notdup=") < dup.indexOf("data-quick-later=") && dup.includes('btn primary" data-fix-open='), "the duplicate: Edit leads, Not a duplicate first in the menu");
  assert.ok(plain.includes("actmenu") && !plain.includes("data-decide-open=") && plain.includes("data-fix-open=") && plain.includes("data-finding-note="), "any other finding: the same groups, no form on the row");
});

test("the menu of a finding has fixed groups: fix, decide, object, label, logbook; the counts of the selection have a singular", () => {
  const { el } = panel("en");
  const f = { rule_id: "automation.stale", object_id: "automation.a", classification: "stale", confidence: 0.6, key: "k|a", ignored: false, evidence: [] };
  el.data = { ...DATA, objects: [{ object_type: "automation", object_id: "automation.a", name: "a", status: "ok" }], findings: [f] };
  const menu = el.rowMenu(f), at = t => menu.indexOf(t);
  const order = ["data-fix-open=", "data-quick-later=", "data-row-label=", "data-finding-note="].map(at);
  assert.ok(order.every(i => i > 0) && order.every((i, k) => !k || i > order[k - 1]), "fixed order");
  assert.ok(menu.includes('<hr class="menusep">') && !menu.includes("tech") && menu.includes("e.g. disable or delete"), "groups apart, nothing hidden by the simple mode; Fix names what it offers");
  assert.equal(el.t("actRuleSub1").includes("{n}"), false, "a singular needs no number");
});

test("the row menu and the page of an object decide the plans of an entity that is down in one place", () => {
  const { el } = panel("en");
  const f = { ...DATA.findings[0], key: "k1", ignored: false };
  const stateOf = (reason, status) => { el.data = { ...DATA, objects: DATA.objects.map(o => o.object_id === "sensor.a" ? { ...o, reason, status } : o), findings: [f] }; return JSON.stringify(el.findingActionGroups(f)); };
  const gone = stateOf("state_missing", "orphaned");
  assert.ok(gone.includes("data-find-disable=") && gone.includes("data-act-replace="), "down: disable and replace, as on the page");
  assert.ok(!gone.includes("data-watch-mark") && el.markEffect(f) === el.t("markEffectKeep"), "the note is a field of “Decide …” and says what it does for this finding");
  assert.ok(!stateOf("not_provided", "orphaned").includes("data-find-disable=") && stateOf("not_provided", "orphaned").includes("data-find-remove="), "not provided: removed, not disabled");
  assert.ok(!stateOf("state_missing", "disabled").includes("data-find-disable="), "already disabled: not offered again");
});

test("a failed read of the details is asked for again, and removing decisions asks first", async () => {
  const { el } = panel("en");
  el.data = DATA;
  const asked = [];
  let fail = true;
  el._hass.callWS = async msg => {
    if (msg.type === "ha_housekeeper/detail") {
      asked.push(msg.object_id);
      if (fail) throw new Error("busy");
      return { relations: [] };
    }
    return {};
  };
  const obj = el.findObject("entity:sensor.b");
  await el.openObject(obj);
  assert.ok(el.details.get("entity:sensor.b")._failed);
  fail = false;
  await el.openObject(obj);
  assert.deepEqual(asked, ["sensor.b", "sensor.b"], "the second visit reads again");
  assert.ok(!el.details.get("entity:sensor.b")._failed);
  assert.ok(el.t("confirmDecisionsRemove", { count: 3 }).includes("3"));
});

test("the findings list keeps its filters behind one button that counts them, and opens them on a click", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [{ ...DATA.findings[0], key: "k1", ignored: false }] };
  el.lv = {}; el._colOpen = ""; el.findingsView(); el.lv.findings.f.impact = "whenever";
  let html = el.findingsView();
  assert.ok(html.includes('data-col-open="findings:filter"') && html.includes('class="filterbadge">1') && !html.includes('data-lf="findings|type"'));
  el._colOpen = "findings:filter";
  html = el.findingsView();
  assert.ok(html.includes('data-lf-chip="findings|type"') && html.includes('data-lf-chip="findings|impact"') && !html.includes("<select data-lf="));
});

test("a note of a filter names its column, not the text of its empty choice", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [{ ...DATA.findings[0], key: "k1", ignored: false }] };
  el.lv = {}; el._colOpen = ""; el.findingsView(); el.lv.findings.f.impact = ["now"];
  const html = el.findingsView();
  assert.ok(html.includes(`${el.t("sortImpact")}: ${el.t("level_now")}`) && !html.includes(`${el.t("allSeverities")}: ${el.t("level_now")}`));
});

test("the filters of the findings follow the columns, those of the technical columns only there, the object below its own head", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [{ ...DATA.findings[0], key: "k1", ignored: false, confidence_level: "derived" }] };
  el.lv = {}; el._colOpen = "findings:filter"; el.prefs = { ...el.prefs, findings_tech: false };
  let html = el.findingsView();
  assert.ok(!html.includes('data-lf-chip="findings|certainty"') && !html.includes('data-lf-chip="findings|finding"'));
  el.showTech = () => true; el.prefs = { ...el.prefs, findings_tech: true };
  html = el.findingsView();
  const at = name => html.indexOf(`data-lf-chip="findings|${name}"`);
  assert.ok(at("topic") < at("impact") && at("impact") < at("certainty") && at("certainty") < at("finding") && at("finding") < html.indexOf("lfsection") && html.indexOf("lfsection") < at("type"));
});

test("a filter that takes several values keeps a list, matches any of them and shows one note for each", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [{ ...DATA.findings[0], key: "k1", ignored: false }] };
  el.lv = {}; el._colOpen = ""; el.findingsView();
  el.render = () => {};
  el.lfToggle("findings", "impact", "now", true); el.lfToggle("findings", "impact", "soon", true);
  assert.equal(JSON.stringify(el.lv.findings.f.impact), '["now","soon"]');
  const rows = [{ l: "now" }, { l: "soon" }, { l: "watch" }];
  const kept = el.refine("findings", rows, { text: () => "", filters: { impact: (r, v) => r.l === v }, sorts: [{ key: "impact", get: r => r.l }], tie: r => r.l });
  assert.equal(JSON.stringify(kept.map(r => r.l).sort()), '["now","soon"]');
  assert.equal((el.findingNote(el.lv.findings ? [{ name: "impact", all: "All", options: [["now", "Now"], ["soon", "Soon"]] }] : []).match(/data-fclear="lf:impact\|/g) || []).length, 2);
  el.lfToggle("findings", "impact", "now", true);
  assert.equal(JSON.stringify(el.lv.findings.f.impact), '["soon"]');
  el.lfToggle("findings", "impact", "soon", true);
  assert.equal(el.lv.findings.f.impact, undefined);
});

test("the note of a chip list has a chip for each chosen value, and its x takes off just that value", () => {
  const { el } = panel("en");
  el.render = () => {};
  el.lv = {}; el._colOpen = "";
  el.lvState("chiplist", "", "asc");
  const filters = [{ name: "area", all: "Area", multi: true, options: [["a", "Kitchen"], ["b", "Bath"]] }, { name: "kind", all: "Kind", options: [["s", "Sensor"], ["t", "Switch"]] }];
  el.lfToggle("chiplist", "area", "a", true); el.lfToggle("chiplist", "area", "b", true); el.lfToggle("chiplist", "kind", "s", false);
  const html = el.listBar("chiplist", { sorts: [], filters });
  assert.equal((html.match(/data-lf-drop="chiplist\|/g) || []).length, 3);
  assert.ok(html.includes('data-lf-set="chiplist||"'));
  el.lfToggle("chiplist", "area", "a", true);
  assert.equal(JSON.stringify(el.lv.chiplist.f.area), '["b"]');
  assert.equal(el.lv.chiplist.f.kind, "s");
  el.lv.chiplist.f = { kind: "s" };
  assert.ok(!el.listBar("chiplist", { sorts: [], filters: [filters[1]] }).includes("data-lf-drop"), "a list without a multi filter keeps the plain note");
});

test("the rows of an opened statistic come a page at a time, with the columns the statistic has", () => {
  const { el } = panel("en");
  el.loadStatRows = () => {};
  el.statRows = { "sensor.a": { want: "1|25", rows: [{ start: 1700000000, mean: 70, min: 60, max: 80, sum: null, state: null }] } };
  const html = el.statRowsTable("sensor.a", { meta: { unit: "%" } }, 60);
  assert.match(html, /Mean/);
  assert.doesNotMatch(html, /Sum/);
  assert.match(html, /data-lpage="statrows-sensor\.a\|2"/, "60 rows are three pages of 25");
});

test("the recorder card of an entity offers its hourly rows, closed until asked for", () => {
  const { el } = panel("en");
  const part = { rows: 0, first: null, last: null };
  const html = el.entityRecorderRows({ states: part, short: part, long: { rows: 60, first: 1, last: 2 } }, "sensor.power", "W");
  assert.match(html, /data-stat-rows="sensor\.power"/);
  assert.doesNotMatch(html, /statrows/);
  assert.doesNotMatch(el.entityRecorderRows({ states: part, short: part, long: part }, "sensor.power"), /data-stat-rows/);
});

test("a failed reload keeps the page and its data and offers to try again", () => {
  const { el, shadow } = panel("en");
  el.view = "inventory";
  el.render();
  assert.ok(!shadow.innerHTML.includes("data-action=\"load-retry\""), "no error, no bar");
  el.error = "timeout";
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes('data-action="load-retry"') && html.includes("timeout"), "the error stands above the page with a retry");
  assert.ok(html.includes("data-lsort=\"inventory"), "the page is still there");
  el.data = null;
  el.render();
  assert.ok(shadow.innerHTML.includes('data-action="load-retry"') && !shadow.innerHTML.includes("data-lsort=\"inventory"), "without data only the error box shows, with a retry");
});

test("an object note set from a card counts once on the closing page", () => {
  const { el } = panel("en");
  el.fc = { later_days: 90, state: { started_at: "2026-10-23T08:00:00+00:00", start_count: 5, stage: 5, done: [], finished_at: null, log: [] }, stages: { 1: [], 2: [], 3: ["a"], 4: [], 5: [] } };
  el._hass = { language: "en", callWS: async () => el.fc };
  el.data = { ...DATA, findings: [{ key: "a", rule_id: "entity.unused", object_id: "sensor.a", classification: "unused", impact: "medium", ignored: false }], causes: [] };
  el.fcLogAdd({ stage: 3, action: "mark", key: "entity:n", n: 1 });
  el.fcLogAdd({ stage: 2, action: "mark", key: "entity:m", n: 3 });
  const facts = el.fcFacts();
  assert.equal(facts.done, 4, "one note from a card and three of stage 2 are four answers, not five");
});

test("deleting an automation or a helper is confirmed with the red button like a removal", () => {
  const { el, shadow } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  el.view = "plan";
  el.journal = [];
  el._hass = { language: "en", callWS: async () => ({ plan_id: "p3", token: "t", expires_at: "x", execute: ["automation.a"], removals: [], needs_acknowledgement: [], skipped: [] }) };
  for (const kind of ["delete_automation", "remove_helper", "add_label"]) {
    el.plan = { plan_id: "p3", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 1, ok: 1, review: 0, blocked: 0 },
      actions: [{ kind, object_id: "automation.a", name: "A", verdict: "ok", executable: true, reasons: [], used_by: [] }] };
    el.render();
    assert.ok(shadow.innerHTML.includes(`data-risky="${kind !== "add_label"}"`), `${kind}: the red button only where something is deleted`);
  }
});

test("a failed load of the ways or of the quick look says so and offers to try again, instead of claiming nothing can be done", async () => {
  const { el, shadow } = panel("en");
  el._hass = { language: "en", callWS: async () => { throw new Error("offline"); } };
  const f = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a", topic: "down", impact: "medium", ignored: false };
  el.data = { ...DATA, findings: [f], objects: [], causes: [] };
  el.render = () => {};
  el.openFix("k");
  await el.loadFixWays("k");
  el.render = Object.getPrototypeOf(el).render;
  el.render();
  const html = shadow.innerHTML;
  assert.ok(html.includes("The ways could not be loaded.") && html.includes("data-fix-ways-retry"), "the failure is named with a retry");
  assert.ok(!html.includes("no guided ways"), "no claim about the kind of finding");
  await el.fixLook();
  assert.equal(el.fixLive.result, "error", "a failed look is an error, not 'unknown'");
});

test("after a way that is only advice the check of the Fix page stays reachable", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "config_entry.not_loaded", object_id: "e1", topic: "down", impact: "medium", ignored: false };
  el.data = { ...DATA, findings: [f], objects: [], causes: [] };
  el.fixKey = "k";
  el.fixWays = [{ way: "wait", kind: "info", recommended: true }];
  assert.ok(el.fixDecide(f).includes("data-fix-self-done"), "waiting for the integration still leads to the check");
  el.fixWays = [{ way: "reload", kind: "panel", recommended: true }];
  assert.ok(!el.fixDecide(f).includes("data-fix-self-done"), "a way with a button of its own sets the mark when it is used");
});

test("undoing a plan from the card asks first, in red, and runs only after the yes", () => {
  const { el } = panel("en");
  let click;
  const button = {};
  const root = { querySelectorAll: sel => (sel === "[data-fc-plan-undo]" ? [button] : []), querySelector: () => null };
  el.plan = { plan_id: "p", actions: [] };
  el.bindFcPlan(root);
  el.bindFcPlan(root);
  click = button.onclick;
  let undone = 0;
  el.undoPlan = async () => { undone++; };
  el.render = () => {};
  click();
  assert.equal(undone, 0, "the click only asks");
  assert.ok(el.confirmState.danger && el.confirmState.yes === "Yes, undo", "the question is red with the same words as the plan page");
  el.confirmState.run();
  assert.equal(undone, 1, "the yes undoes");
});

test("the card shows what a step changes before its one button, names a step that needs a look, and asks with the count", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  el.fcPlanKey = "automation:automation.a";
  el.plan = { plan_id: "p9", created_at: new Date().toISOString(), status: "dry_run", executed: false, summary: { total: 2, ok: 1, review: 1, blocked: 0 },
    actions: [{ kind: "delete_automation", object_id: "automation.a", name: "Lights", verdict: "ok", executable: true, reasons: [], used_by: [], yaml: "alias: Lights\ntrigger: []" },
      { kind: "remove_entity", object_id: "sensor.x", name: "X", verdict: "review", executable: true, reasons: ["irreversible"], used_by: [] }] };
  const html = el.fcPlanBlock();
  assert.ok(html.includes("fcplandetails") && html.includes("alias: Lights"), "the diff of the automation is one click away");
  assert.ok(html.includes("Not reversible"), "the step that cannot be undone says so on its row");
  assert.ok(html.indexOf("fcplandetails") < html.indexOf("data-fc-plan-run"), "it comes before the button");
  el.cleanupBusy = false;
  el._hass = { language: "en", callWS: async () => ({}) };
  el.render = () => {};
  el.fcPlanRun();
  assert.ok(/Review: 1 · Not reversible: 1\./.test(el.confirmState.text), "the question says how many steps need a look and cannot be undone");
});

test("the reasons of an outage rating are escaped once, so an apostrophe stays one", () => {
  const { el } = panel("en");
  const out = { key: "o", rule_id: "entity.state_unavailable", object_id: "light.a", classification: "unavailable", confidence: 0.75, ignored: false, impact: "high", impact_facts: [{ fact: "critical", why: "area_label" }], first_detected_at: new Date(Date.now() - 6 * 3600000).toISOString() };
  el.data = { ...DATA, objects: [], edges: [], causes: [], findings: [out] };
  const t = el.t.bind(el);
  el.t = (k, p) => (k === "impactFact_critical" ? "critical: the area's label" : t(k, p));
  const html = el.ratingBlock({ object_type: "entity", object_id: "light.a" }, el.findingKey(out));
  assert.ok(html.includes("the area&#39;s label") && !html.includes("&amp;#39;"), "escaped exactly once");
});

test("the card offers undo only for a plan that can be undone", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], quarantine: [] };
  el.fcPlanKey = "config_entry:e1";
  const plan = kind => ({ plan_id: "p", created_at: new Date().toISOString(), status: "executed", executed: true, verification: { ok: true, checks: [] }, summary: { total: 1, ok: 1, review: 0, blocked: 0 },
    actions: [{ kind, object_id: "e1", name: "E", verdict: "ok", executable: true, reasons: [], used_by: [], result: { state: "done" } }] });
  el.plan = plan("reload_integration");
  assert.ok(!el.fcPlanBlock().includes("data-fc-plan-undo"), "a reload cannot be undone");
  el.plan = plan("remove_entity");
  assert.ok(el.fcPlanBlock().includes("data-fc-plan-undo"), "a removal can");
});

test("the head of a group picks only its own findings, and a Fix page does not take over the picks of the page before", () => {
  const { el } = panel("en");
  el.data = { ...DATA, objects: [], edges: [], findings: [], causes: [] };
  el.findSel = new Set(["x", "y"]);
  el._findGroups = { g1: ["a", "b"] };
  el.pickGroup("g1");
  assert.deepEqual([...el.findSel].sort(), ["a", "b"], "the earlier picks do not ride along with 'Decide all 2'");
  el.findSel = new Set(["p"]);
  el.view = "fix";
  el.render = () => {};
  el.openFix("k2");
  assert.equal(el.findSel.size, 0, "going from one Fix page to another starts without picks");
});

test("an action tile carries its own sentence, also when a group before it is empty", () => {
  const { el } = panel("en");
  const html = el.fcActBox([{ label: "fcGroupFinding", items: [] }, { label: "fcGroupObject", items: [{ attr: "data-a", label: "A", icon: "mdi:check", hint: "says A", rec: true }] }]);
  assert.ok(html.includes("<small>says A</small>") && html.includes("fctag") && !html.includes("aria-live"));
});

test("for an entity that is down the card recommends the object note when the outage is old, like the page Fix; a young one waits", () => {
  const { el } = panel("en");
  const f = (key, hours) => ({ key, rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable", first_detected_at: new Date(Date.now() - hours * 3600000).toISOString() });
  el.data = { ...DATA, objects: [...DATA.objects, { object_type: "entity", object_id: "sensor.a", name: "A" }], findings: [f("o", 240), f("y", 2)], causes: [] };
  const old = el.fcRecCard(f("o", 240), "entity:sensor.a");
  assert.equal(old.act, "mark");
  assert.ok(old.body.includes("object note fits") && old.body.includes("replace or remove it"), "the reason names the note and the other ways");
  assert.equal(el.fcRecCard(f("y", 2), "entity:sensor.a").act, "later", "a young outage still waits");
  el.data = { ...el.data, objects: [...DATA.objects, { object_type: "entity", object_id: "sensor.a", name: "A", mark: { kind: "expected_offline" } }] };
  assert.notEqual(el.fcRecCard(f("o", 240), "entity:sensor.a").act, "mark", "an entity that already has a note does not get the same advice again");
});

test("a finding of a template that reads an attribute the entity never showed names both", () => {
  const { el } = panel("en");
  const f = { rule_id: "config_entry.missing_attribute", object_id: "e1", affected_object: "sensor.z", evidence: [{ attributes: ["power_w", "x"] }] };
  assert.equal(el.findingTitle(f), "Reads the attribute “power_w, x” of sensor.z, which the entity has never shown");
});

test("a hint that still waits carries the mark, stays out of the tiles and the Fix page names what the entity showed", () => {
  const { el } = panel("en");
  const f = { rule_id: "config_entry.missing_attribute", object_id: "e1", affected_object: "sensor.z", waiting: true, evidence: [{ attributes: ["power_w"], seen: ["unit_of_measurement"], since: "2026-11-20T10:00:00+00:00", counts_from: "2026-11-27T10:00:00+00:00" }] };
  assert.ok(el.findingWaitingPill(f).includes("Still waiting"), "the mark of the orphaned statistics is the same");
  assert.equal(el.findingWaitingPill({ ...f, waiting: false }), "");
  const html = el.fixAttrSeen(f);
  assert.ok(html.includes("unit_of_measurement") && html.includes("power_w") && html.includes("counts only from"));
});

test("a proposal of the AI waits in the overview until it is confirmed or expires, and its reason is shown as plain text", () => {
  const { el } = panel("en");
  const fresh = new Date().toISOString(), old = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  el.journal = [
    { plan_id: "a", via: "mcp", status: "dry_run", created_at: fresh, via_reason: "<b>Old one is gone</b>" },
    { plan_id: "b", via: "mcp", status: "dry_run", created_at: old },
    { plan_id: "c", status: "dry_run", created_at: fresh },
  ];
  const item = el.aiProposalsTodo();
  assert.equal(item.text, "1 proposal of the AI is waiting for you");
  assert.ok(item.jump.includes('data-jump-journal="ai_open"'));
  assert.ok(el.aiReasonBlock(el.journal[0]).includes("&lt;b&gt;Old one is gone&lt;/b&gt;"), "text of an agent is never markup");
  assert.equal(el.aiReasonBlock(el.journal[2]), "");
  el.journal = [el.journal[1], el.journal[2]];
  assert.equal(el.aiProposalsTodo(), null, "an expired proposal and a plan of the panel are no proposal");
});

test("in the mode Observe the cleanup recommends nothing that needs a plan, and stage 4 names what cannot be removed", () => {
  const { el } = panel("en");
  const broken = { key: "k1", rule_id: "automation.missing_entity", object_id: "automation.a", classification: "broken_reference", topic: "broken_references", impact: "high", ignored: false };
  const other = { key: "k2", rule_id: "entity.state_missing", object_id: "sensor.b", topic: "unneeded", impact: "low", ignored: false };
  el.data = { ...DATA, findings: [broken, other], causes: [], objects: [{ object_type: "automation", object_id: "automation.a", name: "A" }], meta: { ...DATA.meta, protection: "read_only" } };
  el.haPath = () => "/config/automation/edit/a";
  assert.equal(el.fcRecCard(broken, "automation:automation.a").act, "editor");
  assert.equal(el.fcRecRound({ kind: "remove_entity", group: "safe" }).act, "later");
  el.fc = { state: { log: [] }, stages: { 4: ["k1", "k2"] } };
  el.round = { rows: [{ finding_key: "k2", name: "B", kind: "remove_entity", group: "blocked", reasons: ["quarantine_too_short"], quarantine_days_left: 9 }], picked: new Set() };
  assert.ok(el.fcRoundLocked().includes('data-fc-pop="locked"') && !el.fcRoundLocked().includes("Removal possible in 9 days"), "which ones and why is the list behind a chip");
  el.fcPop = { card: "", id: "locked" };
  const html = el.fcRoundLocked();
  assert.ok(html.includes("1 finding cannot be removed now") && html.includes("Removal possible in 9 days") && html.includes("1 more finding of this stage"));
});

test("one click on an answer of a card saves it; its time and reason are changed afterwards without a second history entry, and a note is set by its kind", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return {}; } };
  el.reloadAfterDecision = async () => {}; el.refreshData = async () => {}; el.render = () => {};
  el.fc = { later_days: 90, state: { stage: 3, done: [], log: [] }, stages: { 3: ["a"] } };
  el.fcWiz = { step: 3, on: true };
  el.data = { ...DATA, findings: [{ key: "a", rule_id: "entity.state_unavailable", object_id: "sensor.a", impact: "low", ignored: false }], objects: [{ object_type: "entity", object_id: "sensor.a", name: "A" }] };
  await el.fcDecide(["a"], "ignore");
  const first = calls.find(c => c.type.endsWith("/ignore"));
  assert.ok(first.kind === "ignore" && !("days" in first) && el.fcToast.edit && !el.decide);
  el.fcEditOpen(el.fcToast.id);
  assert.ok(el.fcEditPanel().includes("data-decide-form"));
  el.decide.reason = "wrong rule";
  await el.commitDecide();
  assert.equal(el.fcLogGet().length, 1);
  el.fcMarkCtx = { keys: ["a"], stage: 3, name: "A" };
  el.openMark("entity:sensor.a");
  assert.ok(!el.fcMarkBlock(el.markForm).includes('data-fc-markkind="seasonal"') && el.fcMarkBlock(el.markForm).includes('data-fc-markkind="keep"'), "an entity without a device is only kept");
  el.data = { ...el.data, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", device_id: "d" }, { object_type: "device", object_id: "d", name: "Hub" }] };
  el.markForm = null; el.openMark("entity:sensor.a");
  assert.ok(el.fcMarkBlock(el.markForm).includes('data-fc-markkind="seasonal" data-fc-markdev="device:d"'), "with a device, what is seasonal goes to the device");
  el.markMove("device:d", "seasonal", "entity:sensor.a");
  await el.fcMarkQuick("seasonal");
  const mark = calls.find(c => c.type.endsWith("/mark_set"));
  assert.ok(mark.kind === "seasonal" && mark.object_type === "device" && mark.days === 365 && !mark.auto_clear);
});

test("the welcome of the cleanup counts in findings and offers only what matters; its end puts the rest off and claims no more", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const calls = [];
  el.fc = { later_days: 90, state: { started_at: null, done: [], log: [] }, stages: { 1: ["a"], 2: [], 3: ["b"], 4: ["c"], 5: ["d"] } };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return el.fc; } };
  el.render = () => {}; el.refreshData = async () => {};
  const f = (key, i) => ({ key, rule_id: "entity.state_unavailable", object_id: `sensor.${key}`, impact: "low", urgency: ["now", "soon"][i] || "whenever", ignored: false });
  el.data = { ...DATA, findings: ["a", "b", "c", "d", "e"].map(f), causes: [], objects: [] };
  const welcome = el.fcWelcome();
  assert.ok(welcome.includes("5 findings are open") && welcome.includes("data-fc-begin-short") && welcome.includes("1 follow-up hangs on a cause"));
  assert.ok(welcome.includes("Look now and When you get to it: 2 cards.") && welcome.includes("4 cards."), "the levels of the list, the ways in cards");
  assert.ok([1, 1, 3].every((c, i) => welcome.includes(`lvl-${["now", "soon", "whenever"][i]}"><strong>${c}</strong>`)), "the numbers of the tabs");
  el.fc.state = { started_at: "2026-12-03T10:00:00+00:00", done: [1], stage: 1, short: true, log: [] };
  assert.equal(el.fcResumeStep(), 3, "only the two important stages");
  assert.equal(el.fcAfter(3), 6);
  for (const x of el.data.findings.slice(0, 2)) x.ignored = true;
  const end = el.fcShortEnd();
  assert.ok(end.includes("What matters is looked at") && end.includes("data-fc-restlater") && end.includes("1 follow-up"));
  let asked = "", ran;
  el.confirmAsk = (text, yes) => { asked = text; ran = yes(); };
  el.fcRestLater(); await ran;
  assert.ok(asked.includes("Put 2 findings off for 90 days"), "asked first, as in stage 5");
  const later = calls.find(c => c.type.endsWith("/first_cleanup_later"));
  assert.equal(JSON.stringify(later.stages), "[4,5]");
});

test("a card of the cleanup shows at most four ways, of fixed kinds; every other way is in the menu", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable", impact: "medium", ignored: false };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", has_statistics: true }] };
  el.ensureAutoPause = () => {};
  const html = el.fcOptions({ f, keys: ["k"], key: "entity:sensor.a", obj: el.findObject("entity:sensor.a"), many: false, rec: { act: "mark", head: "Set.", body: "" }, chosen: "", kattr: "", opt: k => `data-fc-opt="${k}"` });
  const [big, folded] = html.split('class="fixfold"');
  const at = text => big.indexOf(text);
  assert.ok(at('data-fc-pick="mark"') < at('data-fc-pick="snooze"') && at('data-fc-pick="snooze"') < at("Replace with another entity"), "the recommended note first, then later, then the ways");
  assert.ok(/data-fc-pick="mark"[^>]*checked/.test(big) && html.includes("data-mark-form"), "the recommended note is picked, its form stands beside the list");
  assert.equal((big.split('id="fxg-fix"')[1].match(/data-fc-pick=/g) || []).length, 4, "at most four ways in view");
  assert.ok(big.includes("Replace with another entity") && big.includes("disable_entity") && big.includes("Switch off") && big.split('id="fxg-sort"')[1].includes('data-fc-pick="keep"') && big.split('id="fxg-sort"')[1].includes('data-fc-pick="ignore"') && !folded.includes('data-fc-pick="keep"'), "the answers of sorting all stay in their group, also with many ways");
  assert.ok(folded.includes("set_entity_state") && folded.includes("Hide from dashboards"), "hiding is marked for the plan like the rest");
  el.data = { ...el.data, objects: [...el.data.objects, { object_type: "device", object_id: "d", name: "Box" }, { object_type: "automation", object_id: "automation.a", name: "Alarm" }], edges: [{ source: "device:d", target: "entity:sensor.a", relation: "PROVIDES" }] };
  const links = () => el.fcInfoRows(f, "entity:sensor.a", el.findObject("entity:sensor.a")).find(r => r.id === "links");
  assert.ok(!links().text.includes("Used by"), "a device that provides an entity does not use it");
});

test("every rule of a finding has everyday words for what is the matter and what may be behind it", () => {
  const { el } = panel("en");
  const source = fs.readFileSync(new URL("../custom_components/ha_housekeeper/finding_topics.py", import.meta.url), "utf8");
  const rules = [...source.matchAll(/"([a-z_]+\.[a-z_]+)": /g)].map(m => m[1]);
  assert.ok(rules.length >= 20);
  for (const rule_id of [...rules, "automation.missing_entity", "script.dead_actions", "script.run_failing"]) {
    const id = el.fcPlainId({ rule_id });
    assert.ok(id && el.t(`plain_${id}_is`) !== `plain_${id}_is` && el.t(`plain_${id}_may`) !== `plain_${id}_may`, rule_id);
  }
});

test("the cleanup keeps what was decided: no later over an earlier answer, no push into the auto-pause when observing, and a short way with an empty first stage resumes at its end", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const calls = [];
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return {}; } };
  el.reloadAfterDecision = async () => {}; el.render = () => {};
  el.fc = { later_days: 90, state: { stage: 3, done: [3], short: true, log: [] }, stages: { 1: [], 3: [], 4: ["k", "m"] } };
  el.fcWiz = { step: 4, on: true };
  const f = (key, ignored) => ({ key, rule_id: "entity.state_missing", object_id: `sensor.${key}`, impact: "low", ignored });
  el.data = { ...DATA, findings: [f("k", true), f("m", false)], objects: [], meta: { ...DATA.meta, protection: "read_only" } };
  el.fc.state.started_at = "2026-12-03T10:00:00+00:00";
  assert.equal(el.fcResumeStep(), 6);
  el.round = { rows: ["k", "m"].map(k => ({ finding_key: k, group: "blocked", name: k })), picked: new Set() };
  assert.ok(el.fcRoundLocked().includes("1 finding cannot be removed now"));
  await el.fcRoundLaterAll(["k", "m"]);
  assert.equal(calls.filter(c => c.type.endsWith("/ignore")).map(c => c.finding_key).join(), "m");
  const row = el.fcWayRow({ ap: true, attr: 'data-ap-send="e"', label: "Pause", icon: "mdi:pause", hint: "apSendHint" }, "config_entry:e", false, { queue: true });
  assert.ok(row.includes(" disabled") && row.includes("Cannot run right now"));
});

test("the recommended answer is always a way with a button: where the integration only waits, the auto-pause stands in the tile", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "config_entry.not_loaded", object_id: "e1", classification: "unavailable", topic: "down", impact: "high", ignored: false };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "config_entry", object_id: "e1", name: "Remote" }] };
  el.autoPause = { pausable: [{ entry_id: "e1" }] };
  el.fixKey = "k"; el.fixWays = [{ way: "wait", kind: "info", recommended: true }]; el.ensureAutoPause = () => {};
  const html = el.fcOptions({ f, keys: ["k"], key: "config_entry:e1", obj: el.findObject("config_entry:e1"), many: false, rec: { act: "fix", way: "pause", head: "Auto-pause.", body: "why" }, chosen: "", kattr: "", opt: k => `data-fc-opt="${k}"` });
  const foot = html.slice(html.indexOf('class="fixfoot"'));
  assert.ok(foot.includes('data-ap-send="e1"') && html.includes("recommended") && html.includes("why"), "the recommended way is picked and its button stands in the foot");
});


test("after an answer on a card the focus goes to the heading of the next one, not to the same button", () => {
  const { el } = panel("en");
  let focused = 0;
  const head = { setAttribute() {}, focus() { focused++; } };
  el.shadowRoot.querySelector = sel => (sel === ".fccard h3" ? head : null);
  el._fcAnim = { id: "1:a" };
  const saved = el.fcFocusSave({ closest: () => ({}), localName: "button" });
  assert.equal(el.fcFocusCard(saved), false, "the same card keeps the focus on the button");
  el._fcAnim = { id: "1:b" };
  assert.ok(el.fcFocusCard(saved) && focused === 1);
});

test("a watched outage stands in the view of its own, not under Open or in the menu; a due or loud one stays open", () => {
  const { el } = panel("en");
  const f = (key, extra) => ({ key, rule_id: "entity.state_unknown", object_id: key, classification: "unknown", confidence: 0.75, ignored: false, impact: "low", urgency: "whenever", ...extra });
  const until = new Date(Date.now() + 3 * 3600000).toISOString();
  el.data = { ...DATA, objects: [], edges: [], causes: [], findings: [f("quiet", { watching: true, watch_until: until }), f("due", { resurfaced: true, watching: true }), f("loud", { urgency: "soon" })] };
  el.series = null; el._seriesFor = el.data; el._corrRequested = true; el._corrKey = el.data.meta.scanned_at || "";
  assert.equal(el.findingTotal(), 2);
  assert.equal(el.visibleFindings().map(x => x.key).sort().join(), "due,loud");
  assert.ok(el.statusChips().includes("Being watched (1)"));
  el.findingStatus = "quiet";
  assert.equal(el.visibleFindings().map(x => x.key).join(), "quiet");
  assert.ok(el.findingsView().includes("Housekeeper waits until"));
  el.data = { ...el.data, quarantine: [], objects: [{ object_type: "entity", object_id: "sensor.gone", name: "Gone", platform: "hue", reason: "not_provided" }],
    findings: [f("gone", { rule_id: "entity.not_provided", object_id: "sensor.gone", classification: "orphaned" })] };
  el.findingStatus = "";
  assert.equal(el.findingTotal(), 0);
  assert.ok(el.findingsView().includes('data-jump-tab="provided"'), "what Open leaves out is said, with the way there");
  el.viewTab = { cleanup: "provided" };
  const page = el.cleanupView();
  assert.ok(page.includes('class="static daygroup"') && page.includes('data-sel="sensor.gone"') && page.includes('class="rowmenu"'));
  el.data = { ...el.data, objects: [{ object_type: "entity", object_id: "sensor.last", name: "Last", device_id: "d", platform: "fritz", status: "unknown" }], findings: [f("u", { object_id: "sensor.last", value_at_times: true, impact: "medium" })] };
  assert.ok(el.rowMenu(el.data.findings[0]).includes('data-fix-open="u"') && el.unknownTile(["u"], false).includes("data-dseg-unknown"), "the decision offers the rule for unknown only, as a tile of the field objects");
  assert.equal(el.fcRecByFacts(el.data.findings[0], el.findingKey(el.data.findings[0])).act, "unknown");
});

test("the notification switch keeps its value although the browser clears ev.target during the call", async () => {
  const { el, shadow } = panel("en");
  const handlers = {}, sent = [], failed = [];
  shadow.querySelectorAll = selector => (selector === "[data-notify]" ? [{ dataset: { notify: "policies" }, addEventListener: (name, fn) => { handlers[name] = fn; } }] : []);
  el.data = { ...DATA, meta: { ...DATA.meta } };
  el.render = () => {}; el.failed = err => failed.push(err);
  const ev = { target: { checked: true } };
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); ev.target = null; } };
  el.bind();
  await handlers.change(ev);
  assert.equal(failed.length, 0);
  assert.equal(sent.at(-1).enabled, true);
  assert.equal(el.data.meta.notify_policies, true);
});

test("entries no longer provided fold by device, and the box of a device picks all its entities", () => {
  const { el, shadow } = panel("en");
  const entity = (id, device_id) => ({ object_type: "entity", object_id: id, name: id, status: "active", reason: "not_provided", platform: "alexa", device_id });
  const objects = [entity("switch.one", "d1"), entity("switch.two", "d1"), entity("switch.lone"), { object_type: "device", object_id: "d1", name: "Echo", status: "active" }];
  el.data = { ...DATA, objects, findings: objects.slice(0, 3).map(o => ({ rule_id: "entity.not_provided", object_id: o.object_id, key: o.object_id, classification: "orphaned", confidence: 0.9, evidence: [] })) };
  el.view = "cleanup"; (el.viewTab ||= {}).cleanup = "provided"; el.render();
  assert.ok(shadow.innerHTML.includes('data-sel-dev="alexa:d1"') && shadow.innerHTML.includes('data-sel="switch.lone"'));
  assert.ok(!shadow.innerHTML.includes('data-sel="switch.one"'), "folded at the start");
  assert.deepEqual([...el._devPicks["alexa:d1"]].sort(), ["switch.one", "switch.two"]);
  assert.deepEqual([...el._cleanupVisible].sort(), ["switch.lone", "switch.one", "switch.two"], "the box in the head picks folded ones too");
  el.cleanupSel.add("switch.one"); el.render();
  assert.ok(/data-sel-dev="alexa:d1"\s+data-partial/.test(shadow.innerHTML));
  el.folds = { "prov:alexa:d1": true }; el.render();
  assert.ok(shadow.innerHTML.includes('data-sel="switch.two"') && shadow.innerHTML.includes("devmember"));
  el.folds = {}; el.lv.provided.q = "two"; el.render();
  assert.ok(shadow.innerHTML.includes('data-sel="switch.two"') && !shadow.innerHTML.includes('data-sel="switch.one"'), "a search opens the device");
  assert.deepEqual([...el._devPicks["alexa:d1"]], ["switch.two"]);
});

test("changing an outage's answer leaves its follow-ups to the server, and a plan that did not run keeps its marks", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const sent = [];
  el._hass = { language: "en", callWS: async msg => { sent.push(msg.finding_key); return { followers: ["f"] }; } };
  el.reloadAfterDecision = async () => {}; el.refreshData = async () => {}; el.render = () => {};
  el.data = { ...DATA, findings: ["o", "f"].map(key => ({ key, rule_id: "device.down", object_id: key, impact: "low", ignored: true })), objects: [] };
  el.decide = { key: "o", keys: ["o", "f"], fc: true, edit: true, kind: "snooze", days: 30, reason: "", error: "" };
  await el.commitDecide();
  assert.deepEqual(sent, ["o"]);
  el.fc = { state: { log: [{ id: "p", stage: 3, action: "pick", keys: ["o"], object: "automation:automation.a", plan: { kind: "x", object_id: "y" } }] }, stages: { 3: ["o"] } };
  assert.deepEqual([...el.fcQueueRan(["p"], [{ kind: "x", object_id: "y", result: { state: "not_run" } }])], []);
  assert.deepEqual([...el.fcQueueRan(["p"], [{ kind: "x", object_id: "y", result: { state: "done" } }])], ["p"]);
});

test("the cleanup lets go of a plan that is no longer its own, and the round leaves out what was decided meanwhile", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  el.render = () => {};
  el._hass = { language: "en", callWS: async () => { throw new Error("gone"); } };
  el.data = { ...DATA, findings: [{ key: "a", ignored: true }, { key: "b", ignored: false }] };
  el.round = { rows: [{ finding_key: "a" }, { finding_key: "b" }], picked: new Set() };
  assert.deepEqual([...el.fcRoundOpen()].map(r => r.finding_key), ["b"]);
  el.fc = { state: { log: [{ id: "p", stage: 3, action: "pick", keys: ["b"], object: "o", plan: {} }] }, stages: { 3: ["b"] } };
  el.fcPlanKey = "o"; el.fcPlanId = "mine"; el.fcQueueRun = ["p"]; el.plan = { plan_id: "other", status: "verified", actions: [] };
  assert.equal(el.fcPlanBlock(), "");
  assert.equal(el.fcPlanKey, "");
  assert.equal(el.fcQueued(3).length, 1);
});


test("stage 2 asks about a device that is off for good once no suggestion waits", () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const since = new Date(Date.now() - 9 * 864e5).toISOString();
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "tv", name: "Bedroom TV" }], causes: [], edges: [],
    findings: [{ key: "device.down|tv|", rule_id: "device.down", object_id: "tv", classification: "problem", topic: "down", confidence: 0.9, ignored: false, impact: "high", urgency: "whenever", reach: "none", long_off: true, first_detected_at: since, impact_facts: [] }] };
  el.oftenSuggestions = () => [];
  el.fc = { later_days: 90, state: { started_at: since, stage: 2, done: [], log: [], start_count: 1 }, stages: { 1: [], 2: ["device.down|tv|"], 3: [], 4: [], 5: [] } };
  el.fcWiz = { step: 2, on: true }; el.view = "firstcleanup";
  assert.equal(el.stageCount(2), 1);
  let html = el.wizardView();
  assert.ok(html.includes("Is that intended?") && html.includes("Bedroom TV") && html.includes('data-fc-pick="snooze"') && html.includes('data-fc-pick="mark"'), "the card asks whether it is meant so");
  el.render = () => {}; el.fcPickSet("gone");
  html = el.wizardView();
  assert.ok(html.includes("Not needed any more") && html.includes("&quot;kind&quot;:&quot;disable_device&quot;"), "the device can be switched off from the card");
  assert.ok(el.fcQueuing(), "and that is marked for the end of the stage, as in stage 1 and 3");
  el.data.findings[0].switch_off = true;
  assert.equal(el.fcRecCard(el.data.findings[0], "device:tv").body, el.t("fcRecSwitchOff"), "a TV is most likely switched off");
  el.data = { ...el.data, objects: [...el.data.objects, { object_type: "automation", object_id: "automation.x", name: "Evening" }], edges: [{ source: "automation:automation.x", target: "device:tv", relation: "TRIGGERS_ON" }] };
  assert.ok(!el.wizardView().includes("&quot;kind&quot;:&quot;disable_device&quot;"), "what is in use is not marked to be switched off");
  el.data.findings = []; el.fc.stages[2] = []; el.fcPlanKey = "device:tv"; el.fcPlanBlock = () => "PLANBLOCK";
  assert.ok(el.wizardView().includes("PLANBLOCK"), "the result of the run stays when the last device is gone");
});

test("the tabs, All open and the group heads count and show a chain by its cause and by the new levels", () => {
  const { el } = panel("en");
  const f = (key, extra) => ({ key, rule_id: "entity.state_unavailable", object_id: key, classification: "unavailable", confidence: 0.9, ignored: false, impact: "high", urgency: "whenever", watching: false, ...extra });
  const own = f("device.down|d|", { rule_id: "device.down", object_id: "d", cause_id: "device_down:d", urgency: "soon" });
  const follow = f("sensor.a", { cause_id: "device_down:d" });
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d", name: "Hub" }], edges: [], findings: [own, follow, f("sensor.b")],
    causes: [{ id: "device_down:d", kind: "device_down", object_type: "device", object_id: "d", name: "Hub", finding_key: own.key, follower_keys: [follow.key], follower_count: 1, total_followers: 1, child_ids: [], consumers: {}, impact: "high", urgency: "soon", watching: false }] };
  assert.equal(el.levelCount("soon") + el.levelCount("whenever"), el.entryTotal(), "the tabs add up to All open");
  el.findingLevel = "soon";
  assert.deepEqual(el.visibleFindings().map(x => x.key).sort(), [follow.key, own.key].sort(), "a follow-up goes with the tab of its cause");
  assert.equal(el.nodeFacts({ key: "cause:device_down:d", cause: el.data.causes[0], findings: [own, follow], kids: [] }).level, "soon", "the head shows the level, not the old impact");
  el.prefs = el.sanitizePrefs({ findings_tech: "true", details: true });
  assert.equal(el.findTech(), true, "the technical view is kept");
});

test("a watched cause shows what its follow-ups need, and a watched finding in work still has a tab", () => {
  const { el } = panel("en");
  const f = (key, extra) => ({ key, rule_id: "entity.state_unavailable", object_id: key, classification: "unavailable", confidence: 0.9, ignored: false, impact: "low", urgency: "whenever", watching: false, ...extra });
  const own = f("device.down|d|", { rule_id: "device.down", object_id: "d", cause_id: "device_down:d", watching: true });
  const dead = f("automation.dead_actions|x|", { rule_id: "automation.dead_actions", object_id: "x", cause_id: "device_down:d", urgency: "now" });
  const cause = { id: "device_down:d", kind: "device_down", object_type: "device", object_id: "d", name: "Hub", finding_key: own.key, follower_keys: [dead.key], follower_count: 1, total_followers: 1, child_ids: [], consumers: {}, impact: "low", urgency: "now", watching: true };
  el.data = { ...DATA, objects: [], edges: [], findings: [own, dead, f("sensor.w", { watching: true, in_work: true })], causes: [cause] };
  assert.equal(el.levelOf(cause), "now", "the cause carries the urgency of what is not watched");
  assert.equal(el.levelCount("now"), 1);
  assert.equal(el.levelCount("now") + el.levelCount("soon") + el.levelCount("whenever"), el.entryTotal(), "every open entry has a tab");
});

test("a row names a voice assistant as its use, and an empty battery with the tip to change it", () => {
  const { el } = panel("en");
  const voice = { key: "v", rule_id: "entity.state_unavailable", object_id: "light.hall", urgency: "soon", reach: "visible", impact_facts: [{ fact: "voice", n: 1 }] };
  assert.equal(el.reachLine(voice), "It is exposed to a voice assistant.");
  const flat = { key: "b", rule_id: "device.down", object_id: "d1", urgency: "whenever", reach: "none", battery_hint: { level: 8, at: null } };
  el.data = { ...DATA, findings: [flat], causes: [] };
  assert.ok(el.reachLine(flat).includes("The battery was last at 8 %") && el.rowAdvice(flat) === "Tip: Change the battery");
  const flagged = { ...flat, battery_hint: { level: null, low: true, at: null } };
  assert.ok(el.reachLine(flagged).includes("last reported “battery low”") && el.rowAdvice(flagged) === "Tip: Change the battery");
});

test("a level tab shows only what is under it, and a watched outage is no empty row under All open", () => {
  const { el, shadow } = panel("en");
  const own = { key: "device.down|d|", rule_id: "device.down", object_id: "d", cause_id: "device_down:d", classification: "unavailable", confidence: 0.9, ignored: false, impact: "low", urgency: "watch", watching: true, evidence: [] };
  el.data = { ...DATA, objects: [{ object_type: "device", object_id: "d", name: "TV in the bedroom" }], edges: [], findings: [own],
    causes: [{ id: "device_down:d", kind: "device_down", object_type: "device", object_id: "d", name: "TV in the bedroom", finding_key: own.key, follower_keys: [], follower_count: 0, total_followers: 0, child_ids: [], consumers: {}, impact: "low", urgency: "watch", watching: true }] };
  el.view = "findingsNav";
  for (const level of ["now", ""]) {
    el.findingLevel = level; el.render();
    assert.ok(!shadow.innerHTML.includes('data-fold="og:device:d"'), level || "all open");
  }
});

test("a watched finding is no follow-up in the cleanup, and a device that must stay is not offered for switching off", () => {
  const { el } = panel("en");
  el.data = { ...DATA, causes: [], edges: [], findings: [{ key: "w", watching: true, ignored: false }],
    objects: [{ object_type: "device", object_id: "d", status: "unavailable" }, { object_type: "entity", object_id: "sensor.a", device_id: "d", status: "unavailable" }] };
  el.fc = { stages: {} };
  assert.deepEqual([el.fcFollowing(), el.fcWatched()], [0, 1]);
  assert.equal(el.fcGoneLocked(el.data.objects[0]), false);
  el.data.objects[1].marked_keep = true;
  assert.equal(el.fcGoneLocked(el.data.objects[0]), true);
});

test("a device under an integration that does not load counts with it, and an answer to the integration covers it", () => {
  const { el } = panel("en");
  const f = (key, rule_id, cause_id) => ({ key, rule_id, cause_id, object_id: key, impact: "high", urgency: "now", watching: false, ignored: false });
  el.data = { ...DATA, findings: [f("int", "config_entry.not_loaded", "i"), f("dev", "device.down", "d"), f("ent", "entity.state_unavailable", "d")],
    causes: [{ id: "i", finding_key: "int", follower_keys: [], child_ids: ["d"] }, { id: "d", finding_key: "dev", follower_keys: ["ent"], parent_id: "i", child_ids: [] }] };
  assert.deepEqual([el.levelCount("now"), el.entryTotal()], [1, 1]);
  assert.deepEqual([...el.fcFollowerKeys(["int"], "snooze")], ["dev", "ent"]);
});

test("a missing action offers the registered ones, the nearest first, and plans the replacement", async () => {
  const { el } = panel("en");
  const f = { key: "k1", rule_id: "automation.missing_service", object_id: "automation.a", topic: "broken_references", classification: "broken_reference", affected_object: "notify.mobile_app_old" };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "automation", object_id: "automation.a", name: "A" }] };
  el._hass = { language: "en", services: { notify: { alexa: {}, mobile_app_new: {} } }, callWS: async () => ({ ways: [{ way: "replace_target", kind: "panel", recommended: true, target: "notify.mobile_app_old", target_kind: "action" }] }) };
  el.render = () => {};
  el.openFix("k1");
  await new Promise(r => setTimeout(r, 0));
  const html = el.fixView();
  assert.ok(html.includes("Replace the action") && html.includes("notify.mobile_app_new (similar)") && html.indexOf("mobile_app_new") < html.indexOf("notify.alexa"));
  let requests = null;
  el.fixPlan = async r => { requests = r; };
  const button = { dataset: { fixIdReplace: "notify.mobile_app_old", fixIdKind: "action" }, closest: sel => (sel === ".fixpick" ? { querySelector: () => ({ value: "notify.mobile_app_new" }) } : null), addEventListener() {} };
  el.bindFix({ querySelectorAll: sel => (sel === "[data-fix-id-replace]" ? [button] : []), querySelector: () => null });
  await button.onclick();
  assert.equal(JSON.stringify(requests), JSON.stringify([{ kind: "replace_references", object_id: "notify.mobile_app_old", target: "notify.mobile_app_new", target_kind: "action" }]));
});

test("the replace assistant replaces a called action, missing ones first", async () => {
  const { el } = panel("en");
  el.data = { ...DATA, action_calls: { "light.turn_on": ["script:script.a"], "notify.mobile_app_old": ["dashboard:home"] }, objects: [{ object_type: "dashboard", object_id: "home", name: "Home" }] };
  const requests = [];
  el._hass = { language: "en", services: { light: { turn_on: {} }, notify: { mobile_app_new: {} } }, callWS: async msg => { requests.push(msg); return {}; } };
  el.render = () => {};
  el.openNewPlan = () => {};
  Object.assign(el.rwState(), { call: true, calls: [{ old: "notify.mobile_app_old", target: "notify.mobile_app_new" }] });
  const html = el.rwCard();
  assert.ok(html.includes("notify.mobile_app_old (missing)") && html.indexOf("mobile_app_old (missing)") < html.indexOf('value="light.turn_on"') && html.includes("Home"));
  await el.rwCallCreate();
  assert.equal(JSON.stringify(requests[0].actions), JSON.stringify([{ kind: "replace_references", object_id: "notify.mobile_app_old", target: "notify.mobile_app_new", target_kind: "action" }]));
  // a second row: it offers no action the first replaces, blocks the preview until complete, and goes into the same plan
  el.rwCalls().push({ old: "", target: "" });
  assert.match(el.rwCard(), /data-rw-call-create disabled/);
  assert.ok(!el.rwCard().split('data-rw-call-old="1"')[1].split("</select>")[0].includes("mobile_app_old"));
  el.rwCalls()[1] = { old: "light.turn_on", target: "light.toggle" };
  el._hass.services.light.toggle = {};
  await el.rwCallCreate();
  assert.deepEqual(Array.from(requests[1].actions, a => a.object_id), ["notify.mobile_app_old", "light.turn_on"]);
});

test("the focus goes back to the row menu after a cancelled decision, and to the step heading on the page Fix", () => {
  const { el, shadow } = panel();
  const focused = [];
  const summary = { focus: () => focused.push("menu") };
  const head = { setAttribute() {}, focus: () => focused.push("head") };
  const opener = { closest: () => ({ querySelector: () => summary }) };
  el.render = () => {};
  el.loadFixWays = () => {};
  shadow.querySelector = selector => selector === '[data-decide-open="k"]' ? opener : selector === ".fccard h3" ? null : selector === ".fixcard h3" ? head : null;
  el.decide = { key: "k" };
  el.closeDecide();
  assert.equal(el.decide, null);
  el.openFix("k");
  assert.deepEqual(focused, ["menu", "head"]);
});

test("the count over the cleanup candidates names no findings", () => {
  const { el } = panel();
  assert.equal(el.t("viewCountOf", { n: "3", total: "20" }), "3 of 20");
});

test("a missing action on a dashboard names its card, counts the callers by kind and says why a person has to act", async () => {
  const { el } = panel("en");
  const f = { key: "dashboard.missing_service|home|notify.old", rule_id: "dashboard.missing_service", object_id: "home", topic: "broken_references", classification: "broken_reference", affected_object: "notify.old", cause_id: "c", evidence: [{ kind: "missing_service", location: "views/0/cards/0/tap_action/perform_action", calls: 2, by_hand: "popup", place: { view: "Hall", card: "button", card_path: "views/0/cards/0" } }] };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "dashboard", object_id: "home", name: "Home" }] };
  el._hass = { language: "en", callWS: async () => ({ ways: [{ way: "open_editor", kind: "panel", recommended: true }] }) };
  el.render = () => {};
  el.openFix(f.key);
  await new Promise(r => setTimeout(r, 0));
  const html = el.fixView();
  assert.ok(html.includes("Hall") && html.includes("2 places in the dashboard") && html.includes("in a popup"));
  const cause = { kind: "service_missing", follower_count: 3, follower_keys: ["automation.missing_service|a|x", "dashboard.missing_service|home|x", "dashboard.missing_service|b|x"] };
  assert.equal(el.causeCounts(cause), "3 places call it: 1 automation, 2 dashboard places");
  assert.equal(el.causeCounts({ kind: "service_missing", follower_count: 1, follower_keys: ["config_entry.missing_service|e|x"] }), "1 place calls it: 1 helper");
  assert.equal(el.sourceSpot("press/0/action"), "press · Action 1 · action");
});

test("replacing an action speaks of a new target, and nothing is preselected without a similar one", () => {
  const { el } = panel();
  const action = { kind: "replace_references", target_kind: "action", executable: true, sources: [{ change_count: 2 }] };
  assert.match(el.confirmSummary({ actions: [action] }, 1), /new target/);
  el._hass = { services: { script: { reload: {}, turn_on: {} } } };
  assert.ok(el.fixActionOptions("script.old_thing").every(o => !o.similar));
});

test("fix all takes a place that can be rewritten, no phone is preselected by common words, and the logbook hangs on no action", () => {
  const { el } = panel();
  const yaml = { key: "y", rule_id: "dashboard.missing_service", evidence: [{ rewritable: false }] }, stored = { key: "s", rule_id: "dashboard.missing_service", evidence: [{ rewritable: true }] };
  el.data = { findings: [yaml, stored] };
  el.causeKeys = () => new Set(["y", "s"]);
  let opened = "";
  el.openFix = key => { opened = key; };
  el.openFixAll("c");
  assert.equal(opened, "s");
  el._hass = { services: { notify: { mobile_app_anna: {}, mobile_app_zoe_phone: {} } } };
  assert.ok(el.fixActionOptions("notify.mobile_app_old_phone").every(o => !o.similar));
  assert.equal(el.fixActionOptions("notify.mobile_app_anna_old")[0].similar, true);
  const plan = { plan_id: "p", status: "verified", actions: [{ kind: "replace_references", object_id: "notify.a", target: "notify.b", target_kind: "action", result: { state: "done" } }] };
  assert.equal(el.logSuggestion(plan).target, "");
});

test("what is dead because of an outage names its cause or the editor, and a missing target with nothing to pick is not recommended", () => {
  const { el } = panel("de");
  const dead = { rule_id: "automation.dead_actions", cause_id: "c1" };
  el.data = { ...DATA, causes: [{ id: "c1", finding_key: "k" }], findings: [{ key: "k", rule_id: "device.down" }] };
  assert.equal(el.fixDeadWay(dead), "fix_cause");
  el.data.findings[0].switch_off = true; // off on purpose: no one to send the person to
  assert.equal(el.fixDeadWay(dead), "open_editor");
  assert.equal(el.fcBrokenBody(dead), "fcRecFixDead");
  el._hass = { language: "de", services: {} };
  const ways = [{ way: "replace_target", recommended: true, target: "rest_command.x", target_kind: "action" }, { way: "open_editor", recommended: false }];
  assert.deepEqual(el.fixWaysFit(ways).map(w => w.recommended), [false, true]);
});

test("the reason of a missing action fits what is recommended: replacing it where there is another, else the editor, or deleting", () => {
  const { el } = panel("en");
  const f = { rule_id: "automation.missing_service", affected_object: "notify.old" };
  el._hass = { language: "en", services: { notify: { new: {} } } };
  for (const extra of [{}, { lone_call: true, delete_held: "file" }, { lone_call: true, delete_held: "used" }]) assert.equal(el.fcBrokenBody({ ...f, ...extra }), "fcRecFixReplace");
  assert.equal(el.fcBrokenBody({ ...f, lone_call: true, delete_advised: true }), "fcRecFixLoneAdvised");
  el._hass = { language: "en", services: {} }; // nothing to switch to: the editor is recommended
  assert.equal(el.fcBrokenBody(f), "fcRecFixNotLone");
  assert.equal(el.fcBrokenBody({ ...f, lone_call: true, delete_held: "file" }), "fcRecFixLoneFile");
});

test("a sensor that reports nothing new gets a longer limit as the answer, and the source is looked at far beyond it", () => {
  const { el } = panel("de");
  const stale = idle => ({ key: "k", object_id: "sensor.x", rule_id: "entity.stale", evidence: [{ idle_hours: idle, limit_hours: 48 }] });
  el.findObject = () => ({ stale_override: null });
  assert.equal(el.fcRecByFacts(stale(72), "entity:sensor.x").act, "limit");
  assert.equal(el.fcRecByFacts(stale(144), "entity:sensor.x").act, "limit"); // default limit: a monthly sensor is not far beyond it yet
  assert.equal(el.fcRecByFacts(stale(840), "entity:sensor.x").act, "look");
  el.findObject = () => ({ stale_override: 48 }); // own limit: three times it
  assert.equal(el.fcRecByFacts(stale(144), "entity:sensor.x").act, "look");
  assert.match(el.fcStaleTile(stale(72), null), /data-fc-stale="sensor\.x"[\s\S]*value="168"/);
  const paused = stale(72);
  paused.evidence[0].longest_pause_hours = 120; // came back after 5 days before: the limit comes from that
  assert.match(el.fcStaleForm(paused), /Bisher Pausen von bis zu 5 [\s\S]*value="192"/);
});

test("the editor way of a broken reference points to the row Check, other findings keep the plain hint", () => {
  const { el } = panel("de");
  const html = '<b><span class="fctxt">x</span></span>';
  assert.match(el.fcMarkLeaves(html, { way: "open_editor" }, { topic: "broken_references" }), /Nachprüfen/);
  assert.doesNotMatch(el.fcMarkLeaves(html, { way: "open_editor" }, { topic: "failing_automations" }), /Nachprüfen/);
});

test("a long group of the filter pop-up has a search that keeps the chosen values", () => {
  const { el } = panel("en");
  const options = Array.from({ length: 20 }, (_, i) => [`v${i}`, `Value ${i}`]);
  const filters = [{ name: "a", multi: true, label: "sortArea", all: "All", options }];
  const st = { f: { a: ["v15"] } };
  let html = el.filterChips("t", filters, st, 1, 7);
  assert.ok(html.includes('data-lf-find="t|a"') && html.includes("+ 7 more") && html.includes("7 matches") && html.includes('data-v="v15"') && !html.includes('data-v="v13"'));
  el.lfFind = { "t|a": "value 1" };
  html = el.filterChips("t", filters, st, 1, 7);
  assert.ok(html.includes('data-v="v13"') && html.includes('data-v="v15"') && !html.includes('data-v="v2"') && !html.includes("more"));
});

test("a chip of the filter pop-up counts the rows it would show, with the search and the other groups applied", () => {
  const { el } = panel("en");
  el.lv.t = { q: "", sort: "n", dir: "asc", f: { kind: ["x"] } };
  const items = [{ n: "a", kind: "x", area: "bath" }, { n: "b", kind: "x", area: "hall" }, { n: "c", kind: "y", area: "bath" }];
  el.refine("t", items, { text: i => i.n, filters: { kind: (i, v) => i.kind === v, area: (i, v) => i.area === v }, sorts: [{ key: "n", get: i => i.n }], tie: i => i.n });
  assert.equal(el.lfCount("t", "area", "bath"), 1, "bath, among the rows of kind x");
  assert.equal(el.lfCount("t", "kind", "y"), 1, "its own group does not narrow it");
  assert.equal(el.lfCount("t", "other", "z"), undefined);
  const html = el.filterChips("t", [{ name: "area", multi: true, label: "sortArea", all: "All", options: [["bath", "Bath"], ["hall", "Hall"]] }], el.lv.t, 1, 2);
  assert.ok(html.includes("<i>1</i>") && html.includes("<strong>2 matches</strong>"));
});

test("the page Fix recommends what the cleanup recommends, says why, and looks again after a repair by hand", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "device.down", object_id: "d1", topic: "down", ignored: false };
  el.data = { ...DATA, findings: [f], objects: [], causes: [] };
  el.fixKey = "k"; el.fixItems = () => ({ items: [] }); el.findObject = () => ({ object_type: "device", object_id: "d1", name: "TV" });
  el.fixWays = [{ way: "reload", kind: "panel", recommended: true }, { way: "mark", kind: "panel" }];
  el.fcRecCard = () => ({ act: "mark", head: "Take it.", body: "Off most of the time." });
  const tile = (html, k) => html.split('<label class="fixopt').find(x => x.includes(`data-fix-sort="${k}"`)) || "";
  let html = el.fixDecide(f);
  assert.ok(tile(html, "note").includes("pill ok") && tile(html, "note").includes("Off most of the time.") && tile(html, "note").includes("Often off: object note"), "the note is the recommended entry, with its reason and a name that fits the outage");
  assert.ok(html.indexOf('id="fxg-sort"') < html.indexOf('id="fxg-fix"') && !html.includes("data-watch-mark"), "its group comes first, and the note is no way of \"Fix\" any more");
  el.fcRecCard = () => ({ act: "later", head: "Later.", body: "It was down a short time." });
  html = el.fixDecide(f);
  assert.ok(tile(html, "snooze").includes("pill ok") && tile(html, "snooze").includes("It was down a short time.") && !html.includes("fixrecline"), "\"later\" is an entry here, no line above the list");
  assert.equal((html.match(/pill ok/g) || []).length, 1, "and no way carries the badge");
  const g = { key: "g", rule_id: "automation.missing_entity", object_id: "a1", topic: "broken_references", ignored: false };
  el.fixWays = [{ way: "open_editor", kind: "link", path: "/config/automation/edit/1", recommended: true }];
  el.fcRecCard = () => ({ act: "fix", head: "Fix.", body: "The target is gone." });
  html = el.fixDecide(g);
  assert.ok(html.includes("data-fix-self-done") && html.includes("Check") && html.includes("Opens Home Assistant in a new tab"), "a broken reference offers the look again and says that it opens a tab");
});

test("the page Fix puts the action of the picked way into the foot, and leaves the ways past four to the menu", async () => {
  const { el } = panel("en");
  const f = { key: "k1", rule_id: "automation.missing_entity", object_id: "automation.a", topic: "broken_references", classification: "broken_reference", affected_object: "sensor.gone", impact: "medium", ignored: false };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "automation", object_id: "automation.a", name: "Auto A" }, { object_type: "entity", object_id: "sensor.new", name: "New" }] };
  el._hass = { language: "en", callWS: async () => ({ ways: [{ way: "remove_reference", kind: "panel", target: "sensor.gone", enabled: true }, { way: "replace_target", kind: "panel", target: "sensor.gone", target_kind: "entity", recommended: true }, { way: "open_editor", kind: "panel" }, { way: "disable_automation", kind: "panel" }, { way: "delete_automation", kind: "panel" }] }) };
  el.render = () => {};
  el.fcRecCard = () => ({ act: "fix", head: "Fix.", body: "A similar one is there." });
  el.openFix("k1"); await new Promise(r => setTimeout(r, 0));
  const foot = html => html.split('<div class="fixfoot">')[1] || "";
  let html = el.fixView();
  const rows = html.split('<details class="fixfold"')[0], menu = html.split('<div class="fixfoldlist">')[1] || "";
  assert.deepEqual([...rows.matchAll(/<input type="radio" name="fix-pick" value="[^"]*" data-fix-way="([^"]+)"/g)].map(m => m[1]), ["way:replace_target", "way:remove_reference", "way:open_editor", "way:disable_automation"], "four ways in view, the recommended one first");
  assert.ok(menu.includes('data-fix-way="way:delete_automation"') && menu.includes("data-fix-self-done") && !menu.includes("way:replace_target"), "the fifth way and the look again are in the menu, the recommended one never");
  assert.ok(html.includes('title="More ways"') && html.includes('role="group" aria-labelledby="fxq"'));
  assert.ok(foot(html).includes('data-fix-id-replace="sensor.gone"') && foot(html).includes("Preview: Replace the target") && html.includes("data-fix-id-new"), "the picked way: its select beside the list, its action as the button of the foot");
  el.fixWayPick("way:delete_automation");
  html = el.fixView();
  assert.ok(foot(html).includes("delete_automation") && foot(html).includes("data-fc-plan") && html.includes('value="way:delete_automation" data-fix-way="way:delete_automation" checked'), "picked from the menu, the way stands in the list and its plan is the button of the foot");
});

test("the page Fix keeps one description on a button, puts its lines in every kind of row, and keeps the look-again row beside a failed load", () => {
  const { el } = panel("en");
  assert.equal((el.fixRow("mdi:x", "Hint", '<button type="button" class="btn" aria-describedby="own">Go</button>', false).match(/aria-describedby/g) || []).length, 1, "a button that has its own description keeps it");
  assert.equal((el.fixRow("mdi:x", "Hint", '<button type="button" class="btn">Go</button>', false).match(/aria-describedby/g) || []).length, 1, "else the sentence describes it");
  assert.ok(/id="(fxh\d+)"[\s\S]*aria-describedby="\1"/.test(el.fixRow("mdi:x", "Hint", '<button type="button" class="btn">Go</button>', false)));
  assert.ok(el.fixLine('<div><span class="fctxt"><strong>T</strong><small>S</small></span></div>', "fixwhy", "Why: a").includes("</small><span class=\"fixwhy\">Why: a</span></span>"), "a row with a title and a small text takes the line under it");
  assert.ok(el.fixWhy(el.fixRow("mdi:x", "Hint", "<button>Go</button>", true), "because").includes('<span class="fixwhy">Why: because</span>'));
  const g = { key: "g", rule_id: "automation.missing_entity", object_id: "a1", topic: "broken_references", ignored: false };
  el.data = { ...DATA, findings: [g], objects: [], causes: [] };
  el.fixKey = "g"; el.fixWays = []; el.fixWaysFailed = true; el.findObject = () => null;
  const html = el.fixDecide(g);
  assert.ok(html.includes("data-fix-ways-retry") && html.includes("data-fix-self-done"), "the retry shows, and the look again stays beside it");
});

test("a device people switch off is suggested for a note without a date; many router devices stand in one row", async () => {
  const sent = [], { el } = panel("en");
  const ids = ["a", "b", "c"];
  const finding = id => ({ rule_id: "entity.state_unknown", classification: "unknown", key: `u|${id}`, object_id: `sensor.${id}`, switch_off: true, ignored: false });
  el.data = { ...DATA, edges: [], findings: ids.map(finding), objects: [{ object_type: "config_entry", object_id: "r", domain: "fritz", name: "Router" },
    ...ids.flatMap(id => [{ object_type: "device", object_id: id, name: id, config_entry_ids: ["r"] }, { object_type: "entity", object_id: `sensor.${id}`, device_id: id }])] };
  assert.equal(el.oftenShown(el.oftenSuggestions()).map(s => s.key).join(), "router:");
  el._hass = { language: "en", callWS: async msg => { sent.push(msg); return {}; } };
  el.refreshData = async () => {}; el.render = () => {};
  await el.takeOften(["router:"]);
  const marks = sent.filter(m => m.type === "ha_housekeeper/mark_set");
  assert.equal(marks.map(m => m.object_id).join(), "a,b,c");
  assert.ok(marks.every(m => m.kind === "expected_offline" && !("days" in m)));
});

test("linked devices are one suggestion and each gets its own note", () => {
  const { el } = panel("en");
  const dev = (id, entry, extra) => ({ key: `device:${id}`, object_type: "device", object_id: id, name: id, config_entry_ids: [entry], linked: [id === "tv" ? "box" : "tv"], ...extra });
  el.data = { ...DATA, objects: [dev("tv", "a"), dev("box", "b"), { key: "config_entry:a", object_type: "config_entry", object_id: "a", domain: "dlna_dmr" }, { key: "config_entry:b", object_type: "config_entry", object_id: "b", domain: "fritz" }], findings: [{ key: "k", rule_id: "device.down", object_type: "device", object_id: "box", switch_off: true }] };
  const [row, ...more] = [...el.oftenSwitchedOff().values()];
  assert.equal(more.length, 0);
  assert.equal(row.key, "device:tv");
  assert.equal([...row.members].sort().join(), "box,tv");
});

test("a leftover beside its twin is told to merge, at the duplicate and at the outage alike", () => {
  const { el } = panel("en");
  const down = { key: "k1", rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable", topic: "down", ignored: false, evidence: [], first_detected_at: "2026-01-01T00:00:00Z" };
  const dup = { key: "k2", rule_id: "entity.possible_duplicate", object_id: "sensor.a", affected_object: "sensor.a_2", topic: "unneeded", ignored: false, evidence: [] };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", duplicate_of: "sensor.a_2" }], causes: [], findings: [down, dup] };
  const rec = el.fcRecCard(down, "entity:sensor.a");
  assert.equal(rec.way, "merge");
  assert.ok(rec.body.includes("sensor.a_2"));
});

test("a typed reason moves with the tabs, and a cut at the limit of a plan is said", async () => {
  const { el } = panel("de");
  el.data = { ...DATA, findings: [{ key: "k", rule_id: "entity.state_unavailable", object_type: "entity", object_id: "sensor.a" }] };
  el.findObject = () => ({ object_type: "entity", object_id: "sensor.a" });
  el.render = () => {};
  el.openObject = async () => {};
  el.openDecide("k", "keep");
  el.decide.reason = "im Winter aus";
  await el.openMarkHere("entity:sensor.a");
  assert.equal(el.markForm.reason, "im Winter aus");
  el.openDecide("k", "keep");
  assert.equal(el.decide.reason, "im Winter aus");

  let said = "";
  el.toast = text => { said = text; };
  assert.equal(el.capIds(Array.from({ length: 260 }, (_, i) => i)).length, 250);
  assert.match(said, /250/);
});

test("'only on at times' on a device says after how long to ask, and sends it", async () => {
  const { el } = panel("de");
  el.render = () => {};
  el.findObject = () => ({ object_type: "device", object_id: "d1" });
  el.openMark("device:d1");
  assert.match(el.markFormHtml(el.markForm, "device:d1"), /data-mark-unseen[\s\S]*value="90" selected/);
  const sent = [];
  el._hass = { language: "de", callWS: async msg => { sent.push(msg); return {}; } };
  el.refreshData = async () => {};
  el.markForm.unseen = 0;
  await el.commitMark();
  assert.equal(sent[0].unseen_days, 0);
});

test("the first question of a decision switches between status, note and rule and keeps the reason", async () => {
  const { el } = panel("en");
  const f = { rule_id: "entity.state_unknown", classification: "unknown", key: "u1", object_id: "sensor.a", confidence: 0.75, impact: "medium", ignored: false };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", device_id: "d1", platform: "hue", status: "unknown" }, { object_type: "device", object_id: "d1", name: "Hub", config_entry_ids: [] }], edges: [], findings: [f] };
  el.exc = { rules: [], areas: [], labels: [], integrations: [{ id: "hue", name: "Hue" }], domains: [], devices: [], entities: [] };
  el.openDecide("u1", "keep"); el.decide.reason = "test bench";
  await el.switchDecision("object", ["u1"]);
  assert.ok(el.decide === null && el.excForm?.field === "object" && el.excForm.only === "unknown" && el.excForm.scopes.map(s => s.id).join() === "objects", "unknown findings: the field objects starts on “unknown is normal here”");
  const head = el.excFormHtml(el.excForm);
  assert.ok(head.includes('class="on" data-dseg="object"') && head.includes("data-dseg-markkind") && el.excForm.note === "test bench", "the note kinds stand next to it, the reason comes along");
  await el.switchDecision("object", ["u1"], "row", "keep");
  assert.ok(el.excForm === null && el.markForm?.kind === "keep" && el.markForm.reason === "test bench", "a kind of note opens the note");
  await el.switchDecision("kind", ["u1"]);
  assert.ok(el.excForm?.field === "kind" && !el.excForm.scopes.some(s => s.id === "objects") && el.excForm.note === "test bench", "all of this kind: the rule starts above the object, with the reason");
});

test("an entity's note offers keep and replace, the kinds of what is off stand at its device, and the form says what it quiets", () => {
  const { el } = panel("en");
  el.render = () => {};
  const f = { rule_id: "entity.state_unknown", classification: "unknown", key: "u1", object_id: "sensor.a", confidence: 0.75, impact: "medium", ignored: false };
  // Another entity of the device delivers: the note opens at the entity itself.
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", device_id: "d1", status: "unknown" }, { object_type: "entity", object_id: "sensor.b", device_id: "d1", status: "active", state: "3" }, { object_type: "device", object_id: "d1", name: "Hub", config_entry_ids: [] }], edges: [], findings: [f] };
  el.openMark("entity:sensor.a");
  let html = el.markFormHtml(el.markForm, "entity:sensor.a");
  assert.ok(el.markForm.kind === "keep" && html.includes("For the entity") && html.includes('value="replaced"') && !html.includes('name="mark-kind" value="seasonal"') && html.includes('On the device “Hub”') && html.includes('data-mark-devkind="device:d1"'));
  el.markForm.reason = "bench";
  el.markMove("device:d1", "seasonal", "entity:sensor.a");
  assert.ok(el.markForm.key === "device:d1" && el.markForm.at === "entity:sensor.a" && el.markForm.kind === "seasonal" && el.markForm.reason === "bench", "the form moves to the device and keeps the reason");
  html = el.rowDecide(f);
  assert.ok(html.includes('data-mark-form="device:d1"') && html.includes("“unknown” and outages of this object"), "it stays under the finding and names what it quiets");
});

test("a note is recommended for an entity without a value only where it hides something: on a silent device it opens there", () => {
  const { el } = panel("en");
  el.render = () => {};
  const f = { rule_id: "entity.state_unknown", classification: "unknown", key: "u1", object_id: "sensor.a", confidence: 0.75, impact: "low", ignored: false, first_detected_at: new Date(Date.now() - 30 * 36e5).toISOString() };
  const a = { object_type: "entity", object_id: "sensor.a", name: "A", device_id: "d1", status: "unknown" }, b = { object_type: "entity", object_id: "sensor.b", device_id: "d1", status: "active", state: "3" };
  const hub = { object_type: "device", object_id: "d1", name: "Hub", config_entry_ids: [] };
  el.data = { ...DATA, objects: [a, b, hub], edges: [], causes: [], findings: [f] };
  assert.notEqual(el.fcRecByFacts(f, "entity:sensor.a").act, "mark", "the device delivers: a note would hide nothing");
  el.data = { ...DATA, objects: [a, { ...b, status: "unknown", state: "unknown" }, hub], edges: [], causes: [], findings: [f] };
  el.openMark("entity:sensor.a");
  assert.ok(el.markForm.key === "device:d1" && el.markForm.at === "entity:sensor.a" && el.markForm.kind === "expected_offline", "the device is silent too: the note opens on it");
});

test("on the page Fix the note and the rule open as fields of the same dialog under the finding", async () => {
  const { el } = panel("en");
  el._hass = { language: "en", callWS: async () => ({ ways: [] }) };
  el.render = () => {};
  const f2 = { key: "k0", rule_id: "entity.state_unknown", object_id: "sensor.a", classification: "unknown", impact: "low", ignored: false };
  const f = { key: "k1", rule_id: "entity.state_unknown", object_id: "sensor.a", classification: "unknown", impact: "low", ignored: false };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", device_id: "d", platform: "hue" }, { object_type: "entity", object_id: "sensor.b", device_id: "d", status: "active", state: "3" }, { object_type: "device", object_id: "d", name: "Hub" }], causes: [], findings: [f2, f] };
  el.exc = { rules: [], areas: [], labels: [], integrations: [{ id: "hue", name: "Hue" }], domains: [], devices: [], entities: [] };
  el.openFix("k1"); await new Promise(r => setTimeout(r, 0));
  await el.switchDecision("object", ["k1"], "row", "note");
  assert.ok(el.markForm?.key === "entity:sensor.a" && el.rowDecide(f).includes("data-mark-form") && el.rowDecide(f).includes('class="on" data-dseg="object"'), "the note stands under this finding, though another one of the object comes first");
  await el.switchDecision("object", ["k1"], "row", "unknown");
  assert.ok(el.fixRuleForm(f).includes("data-exc-form") && el.fixRuleForm(f).includes('data-dseg-unknown'), "the rule for unknown stands on the page too");
});

test("the page Fix picks the recommended entry of \"Sort it out\", shows only its fields and leaves no form behind in the list", async () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a", topic: "down", classification: "unavailable", impact: "low", ignored: false };
  el.data = { ...DATA, findings: [f], objects: [{ object_type: "entity", object_id: "sensor.a", name: "A" }], causes: [] };
  el._hass = { language: "en", callWS: async () => ({ ways: [] }) };
  el.fcRecCard = () => ({ act: "later", head: "Later.", body: "Short." });
  el.view = "findingsNav"; el.openFix("k"); await new Promise(r => setTimeout(r, 0));
  assert.equal(el.decide?.kind, "snooze", "the recommendation is picked");
  let html = el.fixDecide(f);
  assert.ok(html.includes("data-decide-form") && !html.includes("data-decide-kind") && !html.includes("dseg"), "only the fields of the entry, no tiles and no field question");
  await el.fixSortPick("keep");
  assert.ok(el.decide.kind === "keep" && el.fixDecide(f).includes("For all of this kind") === el.decisionFields(["k"]).kind, "another entry keeps the form; \"all of this kind\" sits under \"fine as is\"");
  el.viewBack();
  assert.equal(el.decide, null, "back in the list no form stays open");
});

test("the page Fix for several goes on to the check after a plan removed all of them, and counts one in the singular", () => {
  const { el } = panel("en");
  el.data = { ...DATA, findings: [{ key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a", ignored: false, evidence: [] }], objects: [{ object_type: "entity", object_id: "sensor.a", name: "A" }], causes: [] };
  el.view = "fix"; el.fixMany = true; el.findSel = new Set(["k"]); el.fixStep = 1; el.fixMax = 1;
  assert.ok(el.fixManyView().includes("1 finding affected") && el.fixManyView().includes("of 1 object"));
  el.findSel = new Set(); el.fixStep = 3; el.fixMax = 3;
  const html = el.fixManyView();
  assert.ok(!html.includes("No finding is picked any more") && html.includes("data-fix-check"));
});

test("the page Fix works for a selection: the picks as its head, the shared entries and plans, and back to the list after saving", async () => {
  const { el } = panel("en");
  const calls = [];
  const f = id => ({ rule_id: "entity.state_unavailable", object_id: id, classification: "unavailable", confidence: 0.9, key: `k|${id}`, ignored: false, evidence: [] });
  el.data = { ...DATA, objects: ["sensor.a", "sensor.b"].map(id => ({ object_type: "entity", object_id: id, name: id, status: "unavailable" })), findings: [f("sensor.a"), f("sensor.b")], causes: [] };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); return msg.type === "ha_housekeeper/inventory" ? el.data : {}; } };
  el.view = "findingsNav"; el.findSel = new Set(["k|sensor.a", "k|sensor.b"]);
  await el.openFixMany();
  let html = el.fixView();
  assert.ok(el.view === "fix" && html.includes("sensor.a") && html.includes("sensor.b") && html.includes('data-fix-sort="snooze"') && html.includes("Sort it out"), "the picks are the head, the decisions are entries");
  assert.ok(/data-fix-many-plan="disable_entity" data-ids="\[&quot;sensor.a&quot;,&quot;sensor.b&quot;\]"/.test(html), "disabling both is one plan in the page");
  await el.fixSortPick("snooze");
  assert.ok(el.bulk?.kind === "status" && el.bulk.state === "snooze" && !el.fixView().includes("data-bulk-kind"), "the entry opens only its fields");
  await el.commitBulk();
  assert.equal(calls.filter(c => c.type === "ha_housekeeper/ignore").length, 2);
  assert.ok(el.view === "findingsNav" && el.findSel.size === 0 && !el.bulk, "saved: back to the list, the selection is done");
});

test("the page Fix for a selection of silent sensors sets one limit for all of them in one call", async () => {
  const { el } = panel("en");
  const calls = [];
  const f = (id, idle) => ({ rule_id: "entity.stale", object_id: id, classification: "stale", confidence: 0.6, key: `k|${id}`, ignored: false, evidence: [{ idle_hours: idle, limit_hours: 48 }] });
  el.data = { ...DATA, objects: ["sensor.a", "sensor.b"].map(id => ({ object_type: "entity", object_id: id, name: id, status: "active" })), findings: [f("sensor.a", 74), f("sensor.b", 300)], causes: [] };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); if (msg.type === "ha_housekeeper/set_stale_limit") el.data = { ...el.data, findings: [] }; return {}; } };
  el.refreshData = async () => {};
  el.view = "findingsNav"; el.findSel = new Set(["k|sensor.a", "k|sensor.b"]);
  await el.openFixMany();
  const html = el.fixView();
  assert.ok(html.includes("data-fix-many-stale") && html.includes('value="324"') && html.includes("Set limit (2)"), "one row, the limit of the longest silence plus a day");
  await el.fixManyStaleSet(["sensor.a", "sensor.b"], 324);
  assert.deepEqual(calls.filter(c => c.type === "ha_housekeeper/set_stale_limit").map(c => [c.entity_ids, c.hours]), [[["sensor.a", "sensor.b"], 324]]);
});

test("the cleanup card for several silent sensors of one object offers one limit for all of them", async () => {
  const { el } = panel("en");
  const calls = [];
  const f = (id, idle) => ({ rule_id: "entity.stale", object_id: id, classification: "stale", confidence: 0.6, key: `k|${id}`, ignored: false, evidence: [{ idle_hours: idle, limit_hours: 48 }] });
  el.data = { ...DATA, objects: ["sensor.a", "sensor.b"].map(id => ({ object_type: "entity", object_id: id, name: id, status: "active" })), findings: [f("sensor.a", 27), f("sensor.b", 100)], causes: [] };
  el._hass = { language: "en", callWS: async msg => { calls.push(msg); if (msg.type === "ha_housekeeper/set_stale_limit") el.data = { ...el.data, findings: [] }; return {}; } };
  el.refreshData = async () => {}; el.render = () => {}; el.fcLogAdd = () => {};
  const html = el.fcStaleTile(el.data.findings[0], null, false, ["k|sensor.a", "k|sensor.b"]);
  assert.ok(html.includes("data-fc-stale-keys") && html.includes('value="168"'), "one form for both keys");
  await el.fcStaleSetMany(["k|sensor.a", "k|sensor.b"], 168);
  assert.equal(JSON.stringify(calls.filter(c => c.type === "ha_housekeeper/set_stale_limit").map(c => [c.entity_ids, c.hours])), JSON.stringify([[["sensor.a", "sensor.b"], 168]]));
});

test("the findings list opens no form under a row or above the list; a label opens on the page Fix", async () => {
  const { el } = panel("en");
  const f = { rule_id: "entity.state_unavailable", classification: "unavailable", key: "k1", object_id: "light.a", confidence: 0.75, ignored: false };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "light.a", name: "Hall lamp" }, { object_type: "label", object_id: "l1", name: "L1" }], edges: [], findings: [f], causes: [] };
  el.view = "findingsNav"; el.findSel = new Set(["k1"]);
  el.decide = { key: "k1", kind: "snooze", days: 30, reason: "", error: "" };
  el.bulk = { kind: "status", state: "keep", reason: "", days: 30, markKind: "", error: "" };
  assert.ok(el.rowDecide(f) === "" && !el.findSelBar([f]).includes("data-bulk-form"), "no form under the row, none above the list");
  el.decide = null; el.bulk = null;
  await el.openFixMany({ label: true });
  assert.ok(el.view === "fix" && el.bulk?.kind === "label" && el.fixView().includes("data-bulk-label"), "the label form stands under the ways of the page");
});

test("the cleanup card ends its further ways with the page Fix; a rule from the dialog is reviewed after 180 days", async () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable", impact: "medium", ignored: false };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "entity", object_id: "sensor.a", name: "A" }] };
  el.ensureAutoPause = () => {};
  const args = { f, key: "entity:sensor.a", obj: el.findObject("entity:sensor.a"), many: false, rec: { act: "mark", head: "Set.", body: "" }, chosen: "", kattr: "", opt: k => `data-fc-opt="${k}"` };
  assert.ok(el.fcOptions({ ...args, keys: ["k"] }).split('class="fixfold"')[1].includes('data-fix-open="k"'), "one finding: the page for it, in the menu");
  assert.ok(el.fcOptions({ ...args, keys: ["k", "k2"] }).includes("data-fix-many-keys="), "several: the page for all of them");
  el._hass = { language: "en", callWS: async () => ({ rules: [], areas: [], integrations: [] }) };
  el.exc = { rules: [], areas: [], integrations: [], days_max: 365 };
  el.render = () => {}; el.excPreview = () => {};
  await el.openExceptionFor(["entity:sensor.a"]);
  assert.equal(el.excForm.review, 180);
  // A due finding keeps "Still fine as is" and "Postpone again …" in the short menu (row and object page).
  const due = { ...f, resurfaced: true, due_info: { kind: "keep", reason: "x" } };
  const labels = el.findingActionGroups(due, true).flat().map(a => a.label);
  assert.equal(labels.slice(0, 3).join(), "dueKeepOn,dueLater,actEdit");
  assert.ok(!labels.includes("actLater30"), "no second \"later\" beside \"Postpone again …\"");
  const entries = el.fixSortEntries(due, null, []).map(x => x.k).join();
  assert.equal(entries.split(",")[0], "keepon", "the page offers \"Still fine as is\" first");
  const dev = { object_type: "device", object_id: "d1", name: "D" };
  const ks = el.fixSortEntries({ ...f, rule_id: "device.down", resurfaced: false }, dev, [{ way: "mark" }]).map(x => x.k).join();
  assert.equal(ks, "snooze,note,ignore", "a device that is down: the note says \"fine as is\", as on the card");
});

test("the pages of the tour without a question are built like its cards: one head row, the head band, and the way on in the foot", () => {
  const { el } = panel("en");
  const f = key => ({ key, rule_id: "entity.unused", object_id: `sensor.${key}`, classification: "unused", impact: "low", ignored: false });
  el.data = { ...DATA, findings: [f("a"), f("b")], causes: [], objects: [] };
  el._hass = { language: "en", callWS: async () => el.fc }; el.render = () => {};
  el.fc = { later_days: 90, state: { started_at: null, done: [], log: [] }, stages: { 1: ["a"], 2: [], 3: ["b"], 4: [], 5: [] } };
  el.view = "firstcleanup"; el.fcWiz = { step: 0, look: false, on: true };
  let html = el.wizardView();
  assert.ok(!el.heading().includes('class="heading') && html.includes('class="tourtop"') && html.includes('data-action="view-back"'), "the welcome has the head row of the tour");
  assert.ok(/class="fixfoot">[\s\S]*data-fc-begin-short/.test(html) && html.includes('class="fcrows fcstages"'), "the stages are rows, the way in is the button of the foot");
  el.fc.state = { started_at: "2026-11-01T00:00:00+00:00", stage: 3, done: [1, 2], log: [] };
  el.fcWizSet(3);
  el.fcLogAdd({ stage: 3, action: "skip", key: "b", keys: ["b"] });
  html = el.wizardView();
  const foot = html.slice(html.indexOf('class="fixfoot"'));
  assert.ok(foot.includes("data-fc-again") && foot.includes("data-fc-next") && !html.includes('class="panel fcfoot"') && !html.includes("emptymsg"), "a stage without cards is a card, its foot holds the way on");
});

test("an entity without a value that something uses is looked at first; switching it off says what it empties and that a helper stays", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "entity.state_unavailable", object_id: "sensor.a", classification: "unavailable", impact: "medium", ignored: false, first_detected_at: new Date(Date.now() - 3 * 864e5).toISOString() };
  el.data = { ...DATA, findings: [f], causes: [], objects: [{ object_type: "entity", object_id: "sensor.a", name: "A", platform: "template", config_entry_id: "h1" }, { object_type: "config_entry", object_id: "h1", domain: "template", name: "Helper A" }, { object_type: "dashboard", object_id: "tech", name: "Tech" }], edges: [{ source: "dashboard:tech", target: "entity:sensor.a", relation: "SHOWS" }] };
  el.helperDomain = d => d === "template";
  assert.equal(el.fcRecSelf({ act: "fix", head: "Fix.", body: "" }, f, "entity:sensor.a").act, "check", "used: look at it, not switch it off");
  assert.equal(el.fcWayOffText("entity:sensor.a"), "It is disabled; 1 place then lacks its value. The helper stays; removing it only works with “Delete the helper”.");
  el.data = { ...el.data, edges: [] };
  const check = el.fcCheckBody(f, [], el.findObject("entity:sensor.a"));
  assert.ok(check.includes("such as its template") && !check.includes("power and network") && check.includes("#config_entry=h1"), "a helper has its own questions and a link to itself");
  assert.equal(el.fcRecSelf({ act: "later", noFix: true }, f, "entity:sensor.a").act, "check", "a helper is looked at, used or not");
  el.findingSteps = () => ({ disable: true });
  assert.ok(el.fcFixable(f, "entity:sensor.a") && el.fcOnlyOff(f, "entity:sensor.a") && el.fcRecByFacts(f, "entity:sensor.a").act !== "fix", "switching off is offered, not recommended");
  el.findingSteps = () => ({ now: true });
  assert.ok(!el.fcOnlyOff(f, "entity:sensor.a"), "removing what is no longer provided stays an answer");
});

test("a step that did not make it into the plan stays marked, a clash is not marked, and a failed save holds the stage", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const log = [{ id: "a", stage: 1, action: "pick", key: "k", object: "entity:sensor.x", plan: { kind: "disable_entity", object_id: "sensor.x" } }, { id: "b", stage: 1, action: "pick", key: "k2", object: "entity:sensor.x", plan: { kind: "remove_entity", object_id: "sensor.x" } }];
  el.fc = { state: { log }, stages: {} }; el.render = () => {}; el.data = { ...DATA };
  assert.deepEqual([...el.fcQueueRan(["a", "b"], [{ kind: "disable_entity", object_id: "sensor.x", result: { state: "done" } }])], ["a"]);
  const toasts = []; el.toast = text => toasts.push(text);
  el.fcCardCtx = { n: 1, keys: ["k3"], f: { object_id: "sensor.x" } };
  el.fcQueueAdd("entity:sensor.x", { kind: "set_area", object_id: "sensor.x" }, "Area");
  assert.ok(toasts.length === 1 && el.fcQueued(1).length === 2);
  el._hass = { language: "en", callWS: async () => { throw new Error("offline"); } };
  const went = []; el.fcWiz = { step: 1, on: true }; el.fcWizGo = n => went.push(n);
  el.fcSeen = () => false; el.fcLeftCards = () => 0; el.fcQueued = () => [];
  el.fcWizNext();
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(went, []);
  el._hass.callWS = async msg => { if (!msg.done) throw new Error("offline"); return el.fc; };  // only the next stage is not saved
  el.fcWizNext();
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(went, []);
});

test("keep sets no decision without its note, a large round takes the first 250, and a late quick look is dropped", async () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const sent = [];
  el.data = { ...DATA, findings: [{ key: "k", rule_id: "entity.stale", object_id: "sensor.a", evidence: [{ idle_hours: 169, longest_pause_hours: 240 }] }] };
  el._hass = { language: "en", callWS: async msg => { sent.push(msg.type.split("/")[1]); if (msg.type.endsWith("/mark_set")) throw new Error("not_found"); return {}; } };
  await assert.rejects(el.roundKeepOne("k"));
  assert.deepEqual(sent, ["mark_set"]);
  assert.equal(el.staleSuggestion(el.data.findings).hours, 360);
  let asked;
  el.newPlan = async actions => { asked = actions.length; }; el.toast = () => {};
  el.round = { rows: Array.from({ length: 251 }, (_, i) => ({ finding_key: `f${i}`, kind: "remove_entity", object_id: `sensor.r${i}` })) };
  await el.roundPlan(el.round.rows.map(r => r.finding_key));
  assert.equal(asked, 250);
  const answers = [];
  el._hass = { language: "en", callWS: () => new Promise(resolve => answers.push(resolve)) };
  el.view = "fix"; el.render = () => {};
  el.fixKey = "a"; const first = el.fixLook();
  el.fixKey = "b"; const second = el.fixLook();
  answers[1]({ result: "open" }); answers[0]({ result: "fixed" });
  await Promise.all([first, second]);
  assert.equal(el.fixLive.result, "open");
});

test("a plan for several picks records only the findings it carried out", () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  el.data = { ...DATA, findings: ["a", "b", "c"].map(x => ({ key: x, rule_id: "entity.state_unavailable", object_id: `sensor.${x}` })) };
  el.fc = { state: { log: [] }, stages: {} }; el.render = () => {}; el.fcWiz = { step: 3, on: true }; el.fcWizOn = () => true;
  el.findSel = new Set(["a", "b", "c"]);
  const found = el.fcPlanFindings("many");
  el.data.findings = [];  // gone by the time the plan has run
  el.fcLogRanPlan(found, [{ kind: "disable_entity", object_id: "sensor.b", result: { state: "done" } }, { kind: "disable_entity", object_id: "sensor.c", result: { state: "not_run" } }]);
  assert.deepEqual([...el.fcLogGet()[0].keys], ["b"]);
});

test("after a capped plan of stage 4 the rest stays marked, and several silent sensors get one limit from their longest pause and silence", () => {
  const { el } = panel("en", { clearTimeout: () => {} });
  const keys = ["f0", "f1"];
  el.fc = { state: { log: [{ id: "p", stage: 4, action: "pick", key: "f0", keys, n: 2 }] }, stages: {} }; el.render = () => {};
  el.fcRoundPlanId = "plan"; el.round = { fc: true, rows: keys.map((k, i) => ({ finding_key: k, object_id: `sensor.r${i}` })), picked: new Set(keys) };
  el.loadRound = () => {};
  el.fcRoundPlanRan({ plan_id: "plan", actions: [{ object_id: "sensor.r0", result: { state: "done" } }] });
  assert.deepEqual([...el.fcLogGet()].map(e => `${e.action}:${[...e.keys].join()}`).sort(), ["pick:f1", "ran:f0"]);
  const silent = (idle_hours, longest_pause_hours) => ({ evidence: [{ idle_hours, longest_pause_hours }] });
  assert.equal(el.staleSuggestion([silent(100, 48), silent(50, 240)]).hours, 360, "the longest pause of any of them");
  assert.equal(el.staleSuggestion([silent(400, 48), silent(50)]).hours, 432, "the longest silence counts too");
  assert.equal(el.staleSuggestion([silent(200), silent(50)]).hours, 224, "without a pause: a week, or a day beyond the silence");
});

test("an entity gone from the settings of an integration leads there, says what became of it and is not offered for replacing", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "config_entry.missing_entity", object_id: "e1", classification: "broken_reference", topic: "broken_references", affected_object: "sensor.old", suggestions: ["sensor.new"], evidence: [{ location: "options/co2", integration_settings: true, gone: "renamed", new_id: "sensor.new" }] };
  el.data = { ...DATA, objects: [{ object_type: "config_entry", object_id: "e1", name: "Proxon", domain: "proxon" }], findings: [f] };
  assert.equal(el.findingTitle(f), "Uses sensor.old in its settings");
  assert.equal(el.suggestHtml(f), "Renamed: is now called sensor.new");
  assert.equal(el.brokenEntityFinding(f), false);
  assert.equal(el.rowWay(f), "open_settings");
  const entry = el.fixWayEntry({ way: "open_integration", kind: "link", recommended: true, path: "/config/integrations/integration/proxon" }, f);
  assert.ok(entry.hint === "Pick sensor.new there." && entry.body.includes("Proxon") && entry.action.includes("Open the integration") && entry.effect === "tab");
  const helper = { ...f, evidence: [{ location: "source" }] };
  assert.equal(el.brokenEntityFinding(helper), true, "a helper is still rewritten");
  const item = el.data.objects[0], band = el.nextStepBand(item, "config_entry:e1");
  assert.ok(band.includes("Change it in the integration") && band.includes('data-fix-open="k"') && !band.includes("data-act-replace"), "the next step is no replacement");
  assert.equal(el.placeText({ ...f, evidence: [{ ...f.evidence[0], location: "options/room_co2/3" }] }), "Setting room_co2, entry 4");
  assert.equal(el.settingsSpot("Water heater/power"), "Water heater · Setting power");
  const named = { ...f, evidence: [{ ...f.evidence[0], location: "options/room_co2/3", locations: ["options/room_co2/3"], entry_names: { "options/room_co2/3": "Bedroom" } }] };
  assert.equal(el.placeText(named), "Setting room_co2, entry 4 (Bedroom)");
  assert.ok(el.settingsBody(named, named.evidence[0]).includes("In entry 4 (Bedroom), pick the entity sensor.new instead of sensor.old."));
  const moved = { ...f, evidence: [{ location: "options/co2", integration_settings: true, gone: "deleted", platform: "eltako", moved_to: "sensor.new" }] };
  assert.equal(el.suggestHtml(moved), "Deleted: came from “eltako”, same device, now sensor.new");
  const steps = el.settingsBody(moved, moved.evidence[0]);
  assert.ok(steps.includes("pick the entity sensor.new") && !steps.includes("Similar names"));
  assert.ok(el.suggestHtml({ ...f, evidence: [{ location: "source", moved_to: "sensor.new" }] }).startsWith("Same device, now: <button"));
  el.data = { ...el.data, edges: [{ source: "config_entry:e1", target: "entity:sensor.old", relation: "REFERENCES", confidence: "certain", location: "options/room_co2/3" }] };
  assert.ok(el.usesList("sensor.old").includes("Rewritten automatically: 0. Left unchanged: 1."));
  el.data = { ...el.data, objects: [{ ...item, domain: "template" }] };
  assert.ok(el.usesList("sensor.old").includes("Rewritten automatically: 1. Left unchanged: 0."), "a helper is rewritten");
  const card = sources => el.planCard({ plan_id: "p", status: "dry_run", summary: {}, actions: [{ kind: "replace_references", object_id: "sensor.old", target: "sensor.new", name: "sensor.old", verdict: "blocked", reasons: ["nothing_to_replace"], blocking: ["nothing_to_replace"], sources }] });
  assert.ok(card([{ name: "Proxon", type: "config_entry", writable: false, reason: "integration_settings" }]).includes("only used in places you have to change by hand"));
  assert.ok(card([]).includes("Nothing uses the old entity"));
});

test("a setting of an integration is called as in its form, when the form has one text for it", async () => {
  const { el } = panel("en");
  const step = "component.proxon.options.step";
  const options = { [`${step}.init.data.outdoor`]: "Outdoor sensor", [`${step}.a.data.power`]: "Power", [`${step}.b.data.power`]: "Output", [`${step}.a.sections.room.data.co2`]: "CO2 sensor" };
  const asked = [];
  el._hass = { language: "en", callWS: async msg => { asked.push(msg.category); return { resources: msg.category === "options" ? options : {} }; } };
  el.scheduleRender = () => {};
  const spot = path => el.settingsSpot(path, { domain: "proxon" });
  assert.equal(spot("options/outdoor"), "Setting outdoor", "the key until the texts are here");
  await new Promise(done => setTimeout(done, 0));
  assert.equal(spot("options/outdoor"), "Setting “Outdoor sensor”");
  assert.equal(spot("options/outdoor/1"), "Setting “Outdoor sensor”, entry 2");
  assert.equal(spot("options/power"), "Setting power", "two texts: none is sure");
  assert.equal(spot("options/room/co2"), "Setting “CO2 sensor”");
  assert.equal(spot("options/other/co2"), "Setting other › co2");
  assert.equal(asked.length, 3, "asked once");
  el.prefs = { ...el.prefs, language: "en" };
  let language = "";
  el._hass = { language: "de", callWS: async msg => { language = msg.language; return {}; } };
  el.settingTexts("other");
  assert.equal(language, "de", "the form speaks the language of Home Assistant, not the one of the panel");
});

test("a card nothing brings says why and where, and offers the way that fits; the dashboard lists the sources", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "dashboard.missing_card", object_id: "home", classification: "broken_reference", topic: "broken_references", affected_object: "custom:lost-card", evidence: [{ location: "views/0/cards/0", reason: "unregistered", file: "/local/lost-card.js", count: 1, places: [{ view: "Main", section: 1 }], store: true }] };
  const item = { object_type: "dashboard", object_id: "home", name: "Home", card_sources: [{ card: "fine", state: "resource", source: "/local/fine.js?v=1" }, { card: "lost-card", state: "unregistered", source: "/local/lost-card.js" }] };
  el.data = { ...DATA, objects: [item], findings: [f] };
  assert.equal(el.findingTitle(f), "Card custom:lost-card cannot be shown");
  assert.equal(el.placeText(f), "Resource not added · Tab “Main” · Section 1");
  assert.equal(el.rowWay(f), "add_resource");
  const add = el.fixWayEntry({ way: "add_resource", kind: "link", recommended: true, path: "/config/lovelace/resources" }, f);
  assert.ok(add.body.includes("<code>/local/lost-card.js</code>") && add.action.includes("Open resources") && add.effect === "tab");
  assert.equal(el.fixWayEntry({ way: "open_editor", kind: "panel" }, f).name, "Take the card off the dashboard");
  assert.equal(el.rowWay({ ...f, evidence: [{ ...f.evidence[0], reason: "none" }] }), "install_card");
  const html = el.cardSourcesCard(item);
  assert.ok(html.includes("1 without a source") && html.indexOf("lost-card") < html.indexOf("fine.js"));
  assert.equal(el.cardSourcesCard({ ...item, card_sources: [] }), "");
});

test("a view or an option that is gone says where it is named and what there is instead", () => {
  const { el } = panel("en");
  const view = { key: "v", rule_id: "dashboard.missing_view", object_id: "home", classification: "broken_reference", topic: "broken_references", affected_object: "/tech/cellar", evidence: [{ board: "tech", view: "cellar", similar: "cellar-rooms", views: [{ title: "Cellar rooms", path: "cellar-rooms" }], count: 3, places: [{ view: "Main", card: "button" }, { view: "Light" }] }] };
  const option = { key: "o", rule_id: "automation.option_gone", object_id: "automation.a", classification: "problem", topic: "failing_automations", affected_object: "input_select.mode → party", evidence: [{ options: ["home"], count: 1, places: ["actions/1/choose/0"] }] };
  el.data = { ...DATA, objects: [{ object_type: "dashboard", object_id: "home", name: "Home" }, { object_type: "automation", object_id: "automation.a", name: "A", status: "active" }], findings: [view, option] };
  assert.equal(el.findingTitle(view), "Navigation leads nowhere");
  assert.equal(el.choiceLine(view), "Navigation leads nowhere · /tech/cellar · 3 places");
  assert.equal(el.choiceLine(option), "Automation selects an option that does not exist · input_select.mode → party · Action 2");
  const lines = el.choiceLines(view, (_, label, body) => `${label}: ${body}`).join("|");
  assert.ok(lines.includes("Looked for: <code>/tech/cellar</code>") && lines.includes("Cellar rooms (cellar-rooms)") && lines.includes("/tech/cellar-rooms") && lines.includes("+ 1"));
  assert.equal(el.fixWayEntry({ way: "add_option", kind: "link", path: "/config/helpers" }, option).effect, "tab");
});

test("a missing include and a voice assistant without its agent say what is wrong, and open their finding", () => {
  const { el } = panel("en");
  const chain = [{ file: "configuration.yaml", tag: "!include", target: "lights.yaml", line: 4, key: "light" }];
  const base = { classification: "broken_reference", topic: "broken_references", reach: "visible" };
  const file = { ...base, key: "a", rule_id: "config_file.missing_file", object_id: "lights.yaml", affected_object: "lights.yaml", impact_facts: [{ fact: "no_restart" }], evidence: [{ full_path: "/config/lights.yaml", chains: [chain], similar: null }] };
  const voice = { ...base, key: "b", rule_id: "assistant.missing_engine", object_id: "p1", affected_object: "conversation.gone", impact_facts: [{ fact: "voice_devices", n: 2 }], evidence: [{ location: "conversation", reason: "missing", parts: [], devices: [] }] };
  el.data = { ...DATA, objects: [{ object_type: "config_file", object_id: "lights.yaml", name: "lights.yaml" }, { object_type: "assistant", object_id: "p1", name: "Kitchen" }], findings: [file, voice] };
  assert.equal(el.looseLine(file), "Included file is missing · configuration.yaml, Line 4");
  assert.equal(el.reachLine(file), "Prevents the next normal start");
  assert.equal(el.looseLine(voice), "Voice assistant cannot answer · conversation.gone · Conversation agent: missing");
  assert.equal(el.looseTitle({ rule_id: voice.rule_id, object_id: "x" }), "A part of a voice assistant is missing.", "a resolved finding has no evidence");
  assert.ok(el.looseBody("remove_include", file, el.looseGone(file)).includes("light: !include lights.yaml"));
  assert.deepEqual(el.invObjects(), []);
  assert.equal(el.looseFinding([{ name: "other", reason: "missing_folder" }, { name: "lights.yaml", reason: "missing_file" }]), file);
  el.openObject(el.data.objects[0]);
  assert.ok(el.view === "fix" && el.fixKey === "a" && !el.selected);
});

test("only dead card resources get a box, the menu says why not, and an entry to look at runs only with its own tick", () => {
  const { el } = panel("en");
  el.data = { ...DATA };
  const cards = [
    { id: "1", type: "module", url: "/local/gone.js", bytes: null, status: "missing", reasons: [], used_by: [] },
    { id: "2", type: "module", url: "/local/twice.js?v=1", bytes: 1, status: "used", stays: "/local/twice.js?v=3", reasons: [], used_by: [] },
    { id: "3", type: "module", url: "/local/twice.js?v=3", bytes: 1, status: "used", reasons: ["resource_used"], used_by: [] },
  ];
  el.sysState("storage").data = { cards, cards_editable: true };
  el.resSel = new Set(["1", "3"]);
  const html = el.sysCards(cards);
  assert.ok(html.includes('data-res-sel="1"') && html.includes('data-res-sel="2"') && !html.includes('data-res-sel="3"'));
  assert.ok(html.includes("In use.") && html.includes("duplicate") && html.includes("Create preview (1)"));
  el.sysState("storage").data.cards_editable = false;
  assert.ok(!el.sysCards(cards.map(c => ({ ...c, reasons: ["resource_yaml"] }))).includes("data-res-sel"));
  const step = (object_id, verdict, reasons) => ({ kind: "remove_resource", object_id, object_type: "resource", name: "x.js", url: "/local/x.js", res_status: "unused", verdict, reasons, used_by: [], executable: true });
  const plan = { plan_id: "p", status: "dry_run", actions: [step("1", "ok", []), step("4", "review", ["resource_unused"])] };
  assert.deepEqual(el.runActions(plan).map(a => a.object_id), ["1"]);
  el.ack = new Set(["4"]);
  assert.equal(el.runActions(plan).length, 2);
});

test("a person with a tracker that is gone says what became of it and offers replacing, one from YAML the steps by hand", () => {
  const { el } = panel("en");
  const f = { key: "k", rule_id: "entity.missing_tracker", object_id: "person.anna", classification: "broken_reference", topic: "broken_references", affected_object: "device_tracker.old", suggestions: ["device_tracker.new"], evidence: [{ location: "device_trackers", gone: "renamed", new_id: "device_tracker.new" }] };
  el.data = { ...DATA, objects: [{ object_type: "entity", object_id: "person.anna", name: "Anna" }], findings: [f] };
  assert.equal(el.findingTitle(f), "Uses device_tracker.old as a device tracker");
  assert.equal(el.suggestText(f), "Renamed: is now called device_tracker.new");
  assert.equal(el.brokenEntityFinding(f), true);
  assert.equal(el.rowWay(f), "replace_tracker");
  const way = el.fixWayEntry({ way: "replace_target", kind: "panel", recommended: true, target: f.affected_object, suggestion: "device_tracker.new" }, f);
  assert.ok(way.name === "Replace the tracker" && way.action.includes('data-fix-new="device_tracker.new"'));
  const yaml = { ...f, evidence: [{ ...f.evidence[0], person_yaml: true }] };
  assert.equal(el.brokenEntityFinding(yaml), false);
  const steps = el.fixWayEntry({ way: "person_yaml", kind: "info", recommended: true }, yaml);
  assert.ok(steps.body.includes("enter the tracker device_tracker.new instead of device_tracker.old") && steps.effect === "check");
});

test("a silent MQTT device says when it was last heard and how to go on", () => {
  const { el } = panel();
  const mqtt = { last_message: null, watched_since: "2026-11-01T00:00:00+00:00", longest_pause_days: 3, limit_days: 30, topic: "homeassistant/<x>/config", topics: 2 };
  const f = { key: "k", rule_id: "device.mqtt_silent", object_id: "d1", classification: "stale", topic: "down", impact: "low", ignored: false, first_detected_at: "2026-12-01T00:00:00+00:00", evidence: [{ kind: "mqtt_silent", idle_days: 43, ...mqtt }] };
  const device = { object_type: "device", object_id: "d1", name: "Clock", status: "active", mqtt };
  el.data = { ...DATA, objects: [device], findings: [f] };
  const t = (k, p) => el.t(k, p);
  assert.ok(el.findingRowContent(f).subtitle.includes(el.esc(t("mqttIdle", { days: "43", limit: "30" }))));
  assert.equal(el.rowWay(f), "check_mqtt");
  assert.equal(el.fcRecByFacts(f, "device:d1").body, t("fcRecFixMqtt"));
  const head = el.fixUnderstand(f);
  assert.ok(head.includes("homeassistant/&lt;x&gt;/config") && head.includes(t("mqttPause")));
  assert.ok(el.mqttCard(device).includes(t("mqttLast")) && el.mqttCard({ ...device, mqtt: undefined }) === "");
});

test("an integration with a problem says why, and names the stopped app it seems to hang on", () => {
  const { el } = panel("en");
  const entry = (object_id, more) => ({ object_type: "config_entry", object_id, name: object_id, domain: "evcc_intg", custom: true, status: "problem", state: "setup_retry", error: "no <answer>", ...more });
  const a = entry("a"), b = entry("b", { status: "active", state: "loaded", error: null });
  const app = { object_type: "app", object_id: "x_evcc", slug: "x_evcc", name: "evcc", status: "stopped" };
  el.data = { ...DATA, objects: [a, b, app], findings: [], edges: [] };
  assert.equal(el.problemWhy(a).text, "Connection failed, trying again");
  assert.equal(el.problemWhy(b), null);
  assert.ok(el.whyLine([a, b]).includes("1 of 2 entries: ") && el.whyLine([a]).includes('title="no &lt;answer&gt;"'));
  assert.equal(el.whyCard([b]), "");
  el.data = { ...el.data, edges: [{ source: "config_entry:a", target: "app:x_evcc", relation: "CONNECTED", confidence: "probable" }] };
  assert.ok(el.whyLine([a]).includes("App “evcc” is stopped") && el.whyLine([a]).includes('data-object="app:x_evcc"'));
  assert.ok(el.whyCard([a]).includes("no &lt;answer&gt;") && el.whyCard([a]).includes("View app"));
  assert.equal(el.problemWhy({ ...a, reauth: true }).app, null);
});
