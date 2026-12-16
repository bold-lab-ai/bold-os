// Run only against the local BOLD_TEST site with the demo Firebase emulators.
import { always, eventually } from "@antithesishq/bombadil";
import { actions, extract, registerCustomAction } from "@antithesishq/bombadil/browser";
export { noUncaughtExceptions, noUnhandledPromiseRejections } from "@antithesishq/bombadil/browser/defaults";

const screen = extract(({ document: d, window: w }) => {
  const has = (selector: string) => !!d.querySelector(selector);
  const bar = d.querySelector("#testBar")?.textContent || "";
  const flags = w.sessionStorage;
  const draft = d.querySelector("#pbDraftList .is-current [data-open]");
  return {
    demo: ["localhost", "127.0.0.1"].includes(w.location.hostname) && !!bar,
    picker: has(".test-picker"), signedOut: bar.includes("signed out") && !flags.getItem("bombadil-signing-in"),
    internal: bar.includes("Ines Internal") || bar.includes("internal@example.com"),
    add: has("#pbAdd[href]"),
    editor: has("#pbSwitch:not([hidden]):enabled"),
    form: has("#pbReview:not([hidden])"),
    canSave: has("#pbReviewSave:enabled"),
    benchmark: d.querySelector<HTMLSelectElement>("#pbCategory")?.value === "benchmark",
    skipsVerifier: has("#pbBaselineStep[hidden]") && d.querySelector("#pbVerifierStep")?.textContent === "Verifier not required",
    missing: Array.from(d.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("#pbReview [required]"))
      .filter(x => !x.value.trim()).map(x => x.id),
    complete: d.querySelector<HTMLProgressElement>("#pbMeter")?.value === 5 &&
      !!d.querySelector("#pbBrief")?.textContent?.includes("Noise obscures slow decay."),
    saved: has("#pbSavedNote:not([hidden])") && draft?.textContent === "Bombadil kinetics fixture" &&
      draft.getAttribute("data-open") === new URLSearchParams(w.location.search).get("draft"),
    reloading: flags.getItem("bombadil-reload") === "yes",
    confirmed: flags.getItem("bombadil-confirmed") === "yes",
    cancelled: flags.getItem("bombadil-cancelled") === "yes",
    consent: has("dialog[open] [data-yes]"),
    savePrompt: has("#pbReview") && has("dialog[open] [data-key=reminders]"),
    remindersChecked: has("dialog[open] [data-key=reminders]:checked"),
    verifierPrompt: has("#problemBody") && !!d.querySelector("dialog[open]")?.textContent?.includes("Open the verifier in BOLD OS"),
    detail: has("#problemBody:not([hidden]) .detail-head"),
    canStartVerifier: has("#addVerifier:enabled"),
    badge: has("#problemBody .pb-missing"),
    steps: d.querySelectorAll("#problemBody .pb-steps li").length,
    overview: has("#problemBody [data-tab=overview][aria-selected=true]"),
    problemText: d.querySelector("#problemPanel")?.textContent || "",
    revisiting: flags.getItem("bombadil-problem-visited") === "yes",
    extraPanels: Array.from(d.querySelectorAll("#problems:not([hidden]) [role=tabpanel][hidden]"))
      .some(panel => w.getComputedStyle(panel).display !== "none"),
  };
});
export const restoresPrivateDraft = eventually(() =>
  screen.current.reloading && screen.current.saved && screen.current.complete && screen.current.form && !screen.current.missing.length).within(35, "seconds");
export const opensSavedProblem = eventually(() => screen.current.detail && screen.current.confirmed).within(50, "seconds");
export const asksBeforeSync = eventually(() => screen.current.verifierPrompt === true).within(55, "seconds");
export const showsOnlySelectedStage = always(() => !screen.current.extraPanels);
export const skipsVerifierForBenchmark = always(() => !screen.current.benchmark || screen.current.skipsVerifier);
export const returnsAfterCancel = eventually(() => screen.current.cancelled && screen.current.revisiting && screen.current.add).within(60, "seconds");
export const showsVerifierForMethod = always(() =>
  !screen.current.detail || (screen.current.badge && screen.current.steps === 3));
export const savedProblemKeepsDifficulties = always(() =>
  !screen.current.detail || !screen.current.overview || screen.current.problemText.includes("Noise obscures slow decay."));

const click = registerCustomAction("clickProblemControl", async (d, w, selector: string) => {
  if (!["localhost","127.0.0.1"].includes(w.location.hostname) || !d.querySelector("#testBar")) throw Error("Demo site required");
  const button = d.querySelector<HTMLElement>(selector);
  if (!button) return;
  if (button instanceof HTMLAnchorElement && button.origin !== w.location.origin) throw Error("Local links only");
  if (selector === ".test-picker [data-i='1']") {
    if (button.textContent !== "Ines Internal") throw Error("Unexpected test user");
    w.sessionStorage.setItem("bombadil-signing-in","yes");
  }
  if (selector === ".detail-back") w.sessionStorage.setItem("bombadil-problem-visited","yes");
  if (selector === "dialog[open] [data-no]" && d.querySelector("#problemBody")) w.sessionStorage.setItem("bombadil-cancelled","yes");
  if (selector === "dialog[open] [data-yes]") {
    // Never approve an outgoing verifier handoff or a reminder.
    if (!d.querySelector("#pbReview") || !d.querySelector("dialog[open] [data-key=reminders]:not(:checked)") ||
        button.textContent !== "Save problem") throw Error("Unexpected consent dialog");
    w.sessionStorage.setItem("bombadil-confirmed","yes");
  }
  button.click();
});
const reload = registerCustomAction("reloadPrivateDraft", async (d, w) => {
  if (!["localhost","127.0.0.1"].includes(w.location.hostname) || !d.querySelector("#testBar")) throw Error("Demo site required");
  w.sessionStorage.setItem("bombadil-reload","yes");
  w.location.reload();
});
const fill = registerCustomAction("fillProblemField", async (d, w, id: string) => {
  if (!["localhost","127.0.0.1"].includes(w.location.hostname) || !d.querySelector("#testBar")) throw Error("Demo site required");
  const input = d.getElementById(id);
  if (id === "pbCategory" && input instanceof HTMLSelectElement) input.value = input.value === "benchmark" ? "method" : "benchmark";
  else if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
    switch (id) {
      case "pbTitle": input.value = "Bombadil kinetics fixture"; break;
      case "pbWhy": input.value = "Measure rates with fewer observations."; break;
      case "pbDifficulties": input.value = "Noise obscures slow decay."; break;
      case "pbExisting": input.value = "Least squares fits clean traces."; break;
      default: throw Error("Unexpected required problem field: " + id);
    }
  } else throw Error("Missing problem control: " + id);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
});
export const exercise = actions(() => {
  const s = screen.current;
  if (!s.demo) return ["Wait"];
  if (s.picker) return [click(".test-picker [data-i='1']")];
  if (s.signedOut) return [click("#testBar [data-switch]")];
  if (!s.internal) return ["Wait"];
  if (s.savePrompt) return [click(s.remindersChecked ? "dialog[open] [data-key=reminders]" : "dialog[open] [data-yes]")];
  if (s.consent) return [click("dialog[open] [data-no]")];
  if (s.add && s.revisiting) return ['[data-view="list"].view-btn','[data-view="grid"].view-btn',
    '[data-tab=open]','[data-tab=implemented]','[data-tab=checked]','[data-tab=validated]','[data-tab=archived]'].map(selector => click(selector));
  if (s.add) return [click("#pbAdd")];
  if (s.detail) {
    if (!s.cancelled) return s.canStartVerifier ? [click("#addVerifier")] : ["Wait"];
    return [click(".detail-back"), click("[data-tab=releases]"), click("[data-tab=history]"), click("[data-tab=overview]")];
  }
  if (!s.editor || s.confirmed) return ["Wait"];
  // After reloading, never repair a missing field: the saved values must survive on their own.
  if (s.reloading) return s.form && s.canSave && s.saved && s.complete && !s.missing.length ? [click("#pbReviewSave")] : ["Wait"];
  if (!s.form) return [click("#pbSwitch")];
  if (!s.canSave) return ["Wait"];
  if (s.benchmark) return [fill("pbCategory")];
  if (s.missing.length) return s.missing.map(id => fill(id));
  return s.saved && s.complete ? [reload()] : [click("#pbSaveDraft")];
});
