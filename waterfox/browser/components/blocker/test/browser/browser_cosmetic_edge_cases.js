/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const TEST_URL = `https://example.com${FIXTURE_DIRECTORY}file_cosmetic_edge_cases.html`;
const RULES = `##.wf-generic-1
##.wf-generic-2
##.wf-generic-3
##.wf-generic-in-frame
example.com###top-procedural:remove()
example.com###frame-procedural:remove()`;

add_setup(async function () {
  await setupBlocker([["urlclassifier.enabled.mode", 0]]);
});

async function publishPageRules() {
  const records = await blocker._preprocessListRecords([{ text: RULES }]);
  publishNativeRules(
    records.map(record => record.text),
    "[]"
  );
}

add_task(
  async function test_cosmetic_rules_apply_in_subframes_and_mutation_bursts() {
    await publishPageRules();

    await BrowserTestUtils.withNewTab(TEST_URL, async browser => {
      await SpecialPowers.spawn(browser, [], async () => {
        const win = content;
        await ContentTaskUtils.waitForCondition(
          () => !win.document.getElementById("top-procedural"),
          "Procedural rule removes the top-level target"
        );
        await ContentTaskUtils.waitForCondition(
          () =>
            win.document.documentElement.dataset.frameStateError === undefined,
          "Reading the subframe document does not throw"
        );
        await ContentTaskUtils.waitForCondition(
          () =>
            win.document.documentElement.dataset.frameProceduralRemoved ===
            "true",
          "Procedural rule is applied inside the subframe"
        );
        await ContentTaskUtils.waitForCondition(
          () =>
            win.document.documentElement.dataset.frameGenericHidden === "true",
          "Generic class hiding is applied inside the subframe"
        );
        await ContentTaskUtils.waitForCondition(() => {
          const el = win.document.getElementById("mutation-3");
          return el && win.getComputedStyle(el).display === "none";
        }, "Generic class added during the mutation throttle window is hidden");
        for (const id of ["mutation-1", "mutation-2", "mutation-3"]) {
          const el = win.document.getElementById(id);
          Assert.ok(el, `${id} exists`);
          Assert.equal(
            win.getComputedStyle(el).display,
            "none",
            `${id} is hidden by the generic blocker rule`
          );
        }
        Assert.notEqual(
          win.getComputedStyle(win.document.getElementById("keep")).display,
          "none",
          "Unrelated top-level content remains visible"
        );
      });
    });
  }
);
