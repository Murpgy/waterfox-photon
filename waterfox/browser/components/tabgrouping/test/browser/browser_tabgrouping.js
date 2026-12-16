/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { TabGrouping } = ChromeUtils.importESModule(
  "resource:///modules/TabGrouping.sys.mjs"
);

add_setup(async function () {
  TabGrouping.onWindowOpened(window);
  TabGrouping._suspended = false;
});

async function withTabGroup(callback) {
  const tabA = BrowserTestUtils.addTab(gBrowser, "about:blank");
  const tabB = BrowserTestUtils.addTab(gBrowser, "about:blank");
  const group = gBrowser.addTabGroup([tabA, tabB]);
  try {
    await callback(group, tabA, tabB);
  } finally {
    for (const tab of [...group.tabs]) {
      BrowserTestUtils.removeTab(tab);
    }
  }
}

add_task(async function test_onWindowClosed_cancels_pending_grouping_timers() {
  const { setTimeout: scheduleTimer, clearTimeout: cancelTimer } =
    ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
  const win = { docShell: { outerWindowID: 424242 } };
  const tabInWindow = { documentGlobal: win };
  const otherWin = { docShell: { outerWindowID: 424243 } };
  const otherTab = { documentGlobal: otherWin };
  const originalCancelShortcutActive = TabGrouping._cancelShortcutActive;
  // Use Timer.sys.mjs IDs so TabGrouping's timer cleanup sees real handles.
  const timerA = scheduleTimer(() => {}, 60000);
  const timerB = scheduleTimer(() => {}, 60000);
  TabGrouping._pendingTimers.set(tabInWindow, timerA);
  TabGrouping._pendingTimers.set(otherTab, timerB);
  TabGrouping._cancelShortcutActive = true;
  try {
    TabGrouping.onWindowClosed(win);
    ok(
      !TabGrouping._pendingTimers.has(tabInWindow),
      "Pending grouping timer for the closed window is cancelled"
    );
    ok(
      TabGrouping._pendingTimers.has(otherTab),
      "Pending grouping timer for another window is kept"
    );
  } finally {
    TabGrouping._pendingTimers.delete(otherTab);
    cancelTimer(timerB);
    TabGrouping._cancelShortcutActive = originalCancelShortcutActive;
  }
});

add_task(async function test_new_tab_joins_source_group() {
  await withTabGroup(async (group, tabA) => {
    await BrowserTestUtils.switchTab(gBrowser, tabA);

    const newTab = BrowserTestUtils.addTab(gBrowser, "about:blank");
    await TestUtils.waitForCondition(
      () => newTab.group === group,
      "The new tab joins the source tab's group"
    );
    is(newTab.group, group, "The new tab is in the group");
    is(
      newTab.previousElementSibling,
      tabA,
      "The new tab sits right after the source tab"
    );
  });
});

add_task(async function test_disabled_pref_leaves_tabs_alone() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.tabs.autoGroupNewTabs", false]],
  });
  await withTabGroup(async (group, tabA) => {
    await BrowserTestUtils.switchTab(gBrowser, tabA);

    const newTab = BrowserTestUtils.addTab(gBrowser, "about:blank");
    await TestUtils.waitForTick();
    ok(!newTab.group, "The new tab stays ungrouped while the feature is off");
    BrowserTestUtils.removeTab(newTab);
  });
  await SpecialPowers.popPrefEnv();
});

add_task(function test_window_close_clears_tab_history() {
  const fakeWindow = { docShell: { outerWindowID: 123456 } };
  TabGrouping._activeHistory.set(123456, [{}]);
  TabGrouping._lastActiveTab = { documentGlobal: fakeWindow };

  TabGrouping.onWindowClosed(fakeWindow);

  ok(
    !TabGrouping._activeHistory.has(123456),
    "The closed window is removed from the tab history"
  );
  is(TabGrouping._lastActiveTab, null, "The retained active tab is cleared");
});

add_task(async function test_ungrouped_source_leaves_tabs_alone() {
  const plain = BrowserTestUtils.addTab(gBrowser, "about:blank");
  await BrowserTestUtils.switchTab(gBrowser, plain);

  const newTab = BrowserTestUtils.addTab(gBrowser, "about:blank");
  await TestUtils.waitForTick();
  ok(!newTab.group, "No grouping happens when the source has no group");

  BrowserTestUtils.removeTab(newTab);
  BrowserTestUtils.removeTab(plain);
});
