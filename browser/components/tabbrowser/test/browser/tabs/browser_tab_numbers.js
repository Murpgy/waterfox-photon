/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_tab_numbers_after_moves_inserts_and_closes() {
  await SpecialPowers.pushPrefEnv({
    set: [["userChrome.counter.tab", true]],
  });

  const addedTabs = [];
  const checkNumbers = label => {
    for (let i = 0; i < gBrowser.tabs.length; i++) {
      const tab = gBrowser.tabs[i];
      Assert.equal(tab._tPos, i, `${label}: _tPos for tab ${i}`);
      Assert.equal(
        tab.getAttribute("data-tab-number"),
        String(i + 1),
        `${label}: data-tab-number for tab ${i}`
      );
    }
  };

  try {
    for (let i = 0; i < 4; i++) {
      const tab = BrowserTestUtils.addTab(gBrowser, `about:blank?tabnum=${i}`);
      addedTabs.push(tab);
      await BrowserTestUtils.browserLoaded(tab.linkedBrowser);
    }
    checkNumbers("after insert");

    // Move the last tab all the way to the front: both the source range and
    // the destination index (0) must refresh.
    const lastTab = addedTabs.at(-1);
    gBrowser.moveTabTo(lastTab, { tabIndex: 0 });
    checkNumbers("after moving last tab to front");
    Assert.equal(gBrowser.tabs[0], lastTab, "last tab is now first");

    // Move it back to the end.
    gBrowser.moveTabTo(lastTab, { tabIndex: gBrowser.tabs.length - 1 });
    checkNumbers("after moving first tab to end");

    // Move a middle tab backwards over one tab.
    const moving = gBrowser.tabs[2];
    gBrowser.moveTabTo(moving, { tabIndex: 1 });
    checkNumbers("after moving middle tab backwards");

    // Close a tab in the middle; all following tabs must renumber.
    await BrowserTestUtils.removeTab(gBrowser.tabs[1]);
    checkNumbers("after closing a middle tab");

    // Insert a tab in the middle; following tabs must renumber.
    const inserted = gBrowser.addTrustedTab("about:blank", { tabIndex: 1 });
    addedTabs.push(inserted);
    await BrowserTestUtils.browserLoaded(inserted.linkedBrowser);
    checkNumbers("after inserting at index 1");

    // Moving to the same position should not corrupt numbering.
    gBrowser.moveTabTo(gBrowser.tabs[0], { tabIndex: 0 });
    checkNumbers("after moving a tab to its current index");
  } finally {
    for (const tab of addedTabs) {
      if (tab.isConnected) {
        await BrowserTestUtils.removeTab(tab);
      }
    }
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_tab_numbers_are_kept_without_counter_pref() {
  await SpecialPowers.pushPrefEnv({
    set: [["userChrome.counter.tab", false]],
  });
  const tabA = BrowserTestUtils.addTab(gBrowser, "about:blank?tabnum=off-a");
  const tabB = BrowserTestUtils.addTab(gBrowser, "about:blank?tabnum=off-b");
  try {
    await BrowserTestUtils.browserLoaded(tabA.linkedBrowser);
    await BrowserTestUtils.browserLoaded(tabB.linkedBrowser);
    for (let i = 0; i < gBrowser.tabs.length; i++) {
      Assert.equal(
        gBrowser.tabs[i].getAttribute("data-tab-number"),
        String(i + 1),
        `tab number attribute remains available while pref is off (tab ${i})`
      );
    }
    gBrowser.moveTabTo(tabB, { tabIndex: 0 });
    for (let i = 0; i < gBrowser.tabs.length; i++) {
      Assert.equal(
        gBrowser.tabs[i].getAttribute("data-tab-number"),
        String(i + 1),
        `tab number attribute updates while pref is off (tab ${i})`
      );
    }
  } finally {
    if (tabB.isConnected) {
      await BrowserTestUtils.removeTab(tabB);
    }
    if (tabA.isConnected) {
      await BrowserTestUtils.removeTab(tabA);
    }
    await SpecialPowers.popPrefEnv();
  }
});
