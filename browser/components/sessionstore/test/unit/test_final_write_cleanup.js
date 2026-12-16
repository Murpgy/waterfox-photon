"use strict";

/**
 * Tests that session history serialization is bounded for both recovery and
 * final writes, that recovery writes restore the live state object, and that
 * malformed or unrelated state is left untouched.
 */

const { SessionWriter } = ChromeUtils.importESModule(
  "resource:///modules/sessionstore/SessionWriter.sys.mjs"
);

// Make sure that we have a profile before initializing SessionFile.
do_get_profile();
const {
  SessionFile: { Paths },
} = ChromeUtils.importESModule(
  "resource:///modules/sessionstore/SessionFile.sys.mjs"
);

const MAX_ENTRIES = 9;
const URL = "http://example.com/#";

async function prepareWithLimit(back, fwd) {
  SessionWriter.init("empty", false, Paths, {
    maxSerializeBack: back,
    maxSerializeForward: fwd,
    maxUpgradeBackups: 3,
  });
  await SessionWriter.wipe();
}

add_setup(async function () {
  registerCleanupFunction(() => SessionWriter.wipe());
});

function createTabState(index, count = MAX_ENTRIES) {
  const tabState = { entries: [], index };
  for (let i = 0; i < count; i++) {
    tabState.entries.push({ url: URL + i });
  }
  return tabState;
}

function createSessionState(index) {
  return { windows: [{ tabs: [createTabState(index)] }] };
}

function cappedTabState(tabState, lower, upper) {
  const copy = structuredClone(tabState);
  copy.entries = copy.entries.slice(lower, upper);
  copy.index -= lower;
  return copy;
}

async function writeAndParse(state, path, options = {}) {
  // We clone here because final writes can change the data passed.
  const data = structuredClone(state);
  await SessionWriter.write(data, options);
  return IOUtils.readJSON(path, { decompress: true });
}

add_task(async function test_shistory_cap_none() {
  const state = createSessionState(5);

  // Don't limit the number of shistory entries.
  await prepareWithLimit(-1, -1);
  for (const [path, options] of [
    [Paths.recovery, {}],
    [Paths.clean, { isFinalWrite: true }],
  ]) {
    const diskState = await writeAndParse(state, path, options);
    Assert.deepEqual(state, diskState, "no cap applied");
  }
});

add_task(async function test_shistory_cap_middle_both_writes() {
  const state = createSessionState(5);
  const expected = structuredClone(state);
  expected.windows[0].tabs[0] = cappedTabState(
    expected.windows[0].tabs[0],
    2,
    8
  );

  await prepareWithLimit(2, 3);

  // Recovery writes are capped too, unlike the historical final-only cap.
  const recovery = await writeAndParse(state, Paths.recovery);
  Assert.deepEqual(expected, recovery, "cap applied on recovery write");

  const final = await writeAndParse(state, Paths.clean, { isFinalWrite: true });
  Assert.deepEqual(expected, final, "cap applied on final write");
});

add_task(async function test_shistory_cap_lower_bound() {
  const state = createSessionState(1);
  const expected = structuredClone(state);
  expected.windows[0].tabs[0] = cappedTabState(
    expected.windows[0].tabs[0],
    0,
    6
  );
  await prepareWithLimit(5, 5);

  Assert.deepEqual(
    await writeAndParse(state, Paths.recovery),
    expected,
    "recovery cap applied near start of history"
  );
  Assert.deepEqual(
    await writeAndParse(state, Paths.clean, { isFinalWrite: true }),
    expected,
    "final cap applied near start of history"
  );
});

add_task(async function test_shistory_cap_upper_bound() {
  const state = createSessionState(MAX_ENTRIES);
  const expected = structuredClone(state);
  expected.windows[0].tabs[0] = cappedTabState(
    expected.windows[0].tabs[0],
    3,
    MAX_ENTRIES
  );
  await prepareWithLimit(5, 5);

  Assert.deepEqual(
    await writeAndParse(state, Paths.recovery),
    expected,
    "recovery cap applied near end of history"
  );
  Assert.deepEqual(
    await writeAndParse(state, Paths.clean, { isFinalWrite: true }),
    expected,
    "final cap applied near end of history"
  );
});

add_task(async function test_shistory_zero_back_and_forward() {
  const state = createSessionState(5);
  const expected = structuredClone(state);
  expected.windows[0].tabs[0] = cappedTabState(
    expected.windows[0].tabs[0],
    4,
    5
  );
  await prepareWithLimit(0, 0);

  Assert.deepEqual(
    await writeAndParse(state, Paths.recovery),
    expected,
    "zero limits keep only the current entry"
  );
});

add_task(async function test_shistory_only_forward_and_only_back() {
  // Keep everything from the start through the current entry.
  let state = createSessionState(5);
  let expected = structuredClone(state);
  expected.windows[0].tabs[0] = cappedTabState(
    expected.windows[0].tabs[0],
    0,
    5
  );
  await prepareWithLimit(-1, 0);
  Assert.deepEqual(
    await writeAndParse(state, Paths.recovery),
    expected,
    "unlimited back, zero forward"
  );

  // Keep the current entry and everything after it.
  state = createSessionState(5);
  expected = structuredClone(state);
  expected.windows[0].tabs[0] = cappedTabState(
    expected.windows[0].tabs[0],
    4,
    MAX_ENTRIES
  );
  await prepareWithLimit(0, -1);
  Assert.deepEqual(
    await writeAndParse(state, Paths.recovery),
    expected,
    "zero back, unlimited forward"
  );
});

add_task(async function test_recovery_write_restores_live_state() {
  const state = createSessionState(5);
  const originalEntries = state.windows[0].tabs[0].entries;
  const originalIndex = state.windows[0].tabs[0].index;
  await prepareWithLimit(2, 3);

  await SessionWriter.write(state, {});

  Assert.equal(
    state.windows[0].tabs[0].entries,
    originalEntries,
    "recovery write restores the original entries array reference"
  );
  Assert.equal(
    state.windows[0].tabs[0].index,
    originalIndex,
    "recovery write restores the original index"
  );
  Assert.equal(
    state.windows[0].tabs[0].entries.length,
    MAX_ENTRIES,
    "live state keeps all entries after recovery write"
  );
});

add_task(async function test_final_write_leaves_state_trimmed() {
  const state = createSessionState(5);
  await prepareWithLimit(2, 3);

  await SessionWriter.write(state, { isFinalWrite: true });

  Assert.equal(
    state.windows[0].tabs[0].entries.length,
    6,
    "final write leaves the trimmed entries in place"
  );
  Assert.equal(state.windows[0].tabs[0].index, 3, "final write adjusts index");
});

add_task(async function test_multiple_windows_and_tabs() {
  const state = {
    windows: [
      {
        tabs: [
          createTabState(1),
          createTabState(5),
          createTabState(MAX_ENTRIES),
        ],
      },
      { tabs: [createTabState(3)] },
    ],
  };
  const expected = structuredClone(state);
  expected.windows[0].tabs[0] = cappedTabState(
    expected.windows[0].tabs[0],
    0,
    3
  );
  expected.windows[0].tabs[1] = cappedTabState(
    expected.windows[0].tabs[1],
    2,
    8
  );
  expected.windows[0].tabs[2] = cappedTabState(
    expected.windows[0].tabs[2],
    3,
    MAX_ENTRIES
  );
  expected.windows[1].tabs[0] = cappedTabState(
    expected.windows[1].tabs[0],
    0,
    5
  );
  await prepareWithLimit(2, 3);

  Assert.deepEqual(
    await writeAndParse(state, Paths.recovery),
    expected,
    "each tab in each window is capped independently"
  );
});

add_task(async function test_malformed_and_unrelated_state_is_untouched() {
  const state = {
    windows: [
      {
        tabs: [
          { entries: [{ url: URL + 0 }, { url: URL + 1 }] }, // no index
          { entries: "not-an-array", index: 2 },
          { index: 2 }, // no entries
          { entries: [{ url: URL + 0 }], index: 0 },
          { entries: [], index: 1 },
        ],
      },
      {},
      { tabs: null },
    ],
    closedWindows: [{ tabs: [createTabState(5)] }],
    closedGroups: [{ tabs: [createTabState(5)] }],
    custom: { foo: "bar" },
  };
  await prepareWithLimit(1, 1);

  const diskState = await writeAndParse(state, Paths.recovery);

  Assert.deepEqual(
    diskState.windows[0].tabs[0],
    state.windows[0].tabs[0],
    "tabs without an index are untouched"
  );
  Assert.deepEqual(
    diskState.windows[0].tabs[1],
    state.windows[0].tabs[1],
    "non-array entries are untouched"
  );
  Assert.deepEqual(
    diskState.windows[0].tabs[2],
    state.windows[0].tabs[2],
    "tabs without entries are untouched"
  );
  Assert.deepEqual(
    diskState.windows[0].tabs[3],
    state.windows[0].tabs[3],
    "index zero does not trigger truncation"
  );
  Assert.deepEqual(
    diskState.windows[0].tabs[4],
    state.windows[0].tabs[4],
    "empty entries are untouched"
  );
  Assert.deepEqual(
    diskState.closedWindows,
    state.closedWindows,
    "closed windows are not sliced"
  );
  Assert.deepEqual(
    diskState.closedGroups,
    state.closedGroups,
    "closed groups are not sliced"
  );
  Assert.deepEqual(diskState.custom, state.custom, "other state is preserved");
});
