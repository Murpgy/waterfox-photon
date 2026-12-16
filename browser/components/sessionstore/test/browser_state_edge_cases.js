"use strict";

const { TabStateCache } = ChromeUtils.importESModule(
  "resource:///modules/sessionstore/TabStateCache.sys.mjs"
);

function makeClosedGroup(id, tabCount) {
  return {
    id,
    tabs: Array.from({ length: tabCount }, (_, i) => ({
      closedId: `${id}-tab-${i}`,
      entries: [{ url: `https://example.com/${id}/${i}` }],
      index: 1,
    })),
  };
}

add_task(async function test_trim_closed_groups_edges() {
  const originalMaxTabsUndo = ss._max_tabs_undo;
  const originalActions = ss._lastClosedActions;
  const originalChanged = ss._closedObjectsChanged;

  try {
    // max_tabs_undo == 0 must drop every closed group, including a single one.
    ss._max_tabs_undo = 0;
    let winData = { closedGroups: [makeClosedGroup("only", 1)] };
    ss._trimClosedGroups(winData);
    Assert.equal(
      winData.closedGroups.length,
      0,
      "max_tabs_undo=0 drops even the newest single group"
    );

    winData = {
      closedGroups: [makeClosedGroup("newest", 2), makeClosedGroup("older", 3)],
    };
    ss._lastClosedActions = [
      { closedId: "newest-tab-0" },
      { closedId: "older-tab-0" },
    ];
    ss._trimClosedGroups(winData);
    Assert.equal(winData.closedGroups.length, 0, "all groups dropped at zero");
    Assert.equal(
      ss._lastClosedActions.length,
      0,
      "closed actions of dropped groups are filtered at zero"
    );

    // Group-count cap: keep the newest max_tabs_undo groups.
    ss._max_tabs_undo = 2;
    winData = {
      closedGroups: [
        makeClosedGroup("g4", 1),
        makeClosedGroup("g3", 1),
        makeClosedGroup("g2", 1),
        makeClosedGroup("g1", 1),
      ],
    };
    ss._lastClosedActions = [
      { closedId: "g4-tab-0" },
      { closedId: "g3-tab-0" },
      { closedId: "g2-tab-0" },
      { closedId: "g1-tab-0" },
    ];
    ss._trimClosedGroups(winData);
    Assert.deepEqual(
      winData.closedGroups.map(group => group.id),
      ["g4", "g3"],
      "only the newest groups are kept"
    );
    Assert.deepEqual(
      ss._lastClosedActions.map(action => action.closedId),
      ["g4-tab-0", "g3-tab-0"],
      "actions belonging to dropped groups are filtered"
    );

    // Tab-count cap: max_tabs_undo * 10 tabs across groups.
    ss._max_tabs_undo = 1;
    winData = {
      closedGroups: [makeClosedGroup("newest", 8), makeClosedGroup("old", 5)],
    };
    ss._trimClosedGroups(winData);
    Assert.deepEqual(
      winData.closedGroups.map(group => group.id),
      ["newest"],
      "old group is dropped when tab budget is exceeded"
    );
    Assert.equal(winData.closedGroups[0].tabs.length, 8, "newest group intact");

    // The newest group is never split, even if it alone exceeds the tab cap.
    winData = {
      closedGroups: [makeClosedGroup("huge", 25), makeClosedGroup("old", 1)],
    };
    ss._trimClosedGroups(winData);
    Assert.deepEqual(
      winData.closedGroups.map(group => group.id),
      ["huge"],
      "old group is dropped but the oversized newest group is kept whole"
    );
    Assert.equal(
      winData.closedGroups[0].tabs.length,
      25,
      "newest group is never split"
    );

    // Empty/missing group lists and malformed groups must not throw.
    for (const data of [
      null,
      undefined,
      {},
      { closedGroups: [] },
      { closedGroups: [{ tabs: [] }] },
    ]) {
      try {
        ss._trimClosedGroups(data);
        Assert.ok(true, "malformed closed group state is tolerated");
      } catch (e) {
        Assert.ok(false, `_trimClosedGroups threw: ${e}`);
      }
    }
  } finally {
    ss._max_tabs_undo = originalMaxTabsUndo;
    ss._lastClosedActions = originalActions;
    ss._closedObjectsChanged = originalChanged;
  }
});

add_task(async function test_history_state_stays_lazy_and_serializable() {
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "https://example.com/"
  );
  try {
    await SpecialPowers.spawn(tab.linkedBrowser, [], () => {
      content.history.replaceState(
        { marker: "edge-case" },
        "",
        "/state-edge-case"
      );
    });
    const key = tab.linkedBrowser.permanentKey;
    await TestUtils.waitForCondition(
      () =>
        TabStateCache.get(key)?.history?.entries?.some(
          entry => entry.structuredCloneVersion
        ),
      "history cache contains a structured clone state"
    );

    const cache = TabStateCache.get(key);
    const entry = cache.history.entries.find(e => e.structuredCloneVersion);
    const desc = Object.getOwnPropertyDescriptor(entry, "structuredCloneState");
    Assert.ok(desc?.get, "structuredCloneState is exposed as a lazy getter");
    Assert.ok(desc.enumerable, "the lazy getter stays enumerable for JSON");

    const firstRead = entry.structuredCloneState;
    Assert.ok(
      typeof firstRead === "string" && firstRead.length > 0,
      "reading the getter materializes a base64 string"
    );
    const serialized = JSON.parse(JSON.stringify(entry));
    Assert.equal(
      serialized.structuredCloneState,
      firstRead,
      "JSON serialization uses the same encoded state"
    );
    Assert.equal(
      serialized.structuredCloneVersion,
      entry.structuredCloneVersion,
      "structuredCloneVersion is serialized"
    );
  } finally {
    BrowserTestUtils.removeTab(tab);
  }
});

add_task(async function test_collected_tab_state_decoupled_from_cache() {
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "https://example.com/"
  );
  try {
    await TabStateFlusher.flush(tab.linkedBrowser);
    const key = tab.linkedBrowser.permanentKey;
    await TestUtils.waitForCondition(
      () => TabStateCache.get(key)?.history?.entries?.length > 0,
      "TabStateCache has history entries"
    );

    const cache = TabStateCache.get(key);
    const collected = TabState.collect(tab);
    Assert.ok(
      Array.isArray(collected.entries),
      "collected entries is an array"
    );
    Assert.notEqual(
      collected.entries,
      cache.history.entries,
      "collected entries are a separate array from live cache entries"
    );

    const originalFirstURL = collected.entries[0].url;
    const originalEntryCount = collected.entries.length;
    const cacheEntriesRef = cache.history.entries;
    // Replace the entire history tail in place in the cache.
    TabStateCache.update(key, {
      historychange: {
        fromIdx: -1,
        entries: [{ url: "https://example.org/partial-update", title: "new" }],
        index: 1,
      },
    });

    Assert.equal(
      cache.history.entries,
      cacheEntriesRef,
      "cache update splices its live entries array in place"
    );
    Assert.equal(
      cache.history.entries[0].url,
      "https://example.org/partial-update",
      "cache reflects the partial update"
    );
    Assert.equal(
      collected.entries[0].url,
      originalFirstURL,
      "already collected state is not mutated by the cache update"
    );
    Assert.equal(
      collected.entries.length,
      originalEntryCount,
      "already collected state keeps its original entry count"
    );
  } finally {
    BrowserTestUtils.removeTab(tab);
  }
});
