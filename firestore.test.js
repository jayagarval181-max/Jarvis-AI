const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_123";
const BOB_UID = "bob_456";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user cannot read or write any JARVIS collection", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("routines").get());
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("preferences").doc("profile").set({
      userId: ALICE_UID,
      preferredLanguage: "ENGLISH",
      speechRate: 1.0,
      responseStyle: "CONCISE",
      darkThemeEnabled: true,
      memoryEnabled: true,
      frequentApps: [],
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Owner can create and partially update preferences, shortcuts, routines, activityLogs, and conversations", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const ts = new Date(Date.now() - 5000);

  // Preferences
  const prefRef = aliceDb.collection("users").doc(ALICE_UID).collection("preferences").doc("profile");
  await assertSucceeds(
    prefRef.set({
      userId: ALICE_UID,
      preferredLanguage: "ENGLISH",
      speechRate: 1.0,
      responseStyle: "CONCISE",
      darkThemeEnabled: true,
      memoryEnabled: true,
      frequentApps: ["com.google.android.youtube"],
      createdAt: ts,
      updatedAt: ts,
    })
  );
  await assertSucceeds(
    prefRef.update({
      preferredLanguage: "HINGLISH",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Shortcuts
  const shortcutRef = aliceDb.collection("users").doc(ALICE_UID).collection("shortcuts").doc("sc_1");
  await assertSucceeds(
    shortcutRef.set({
      userId: ALICE_UID,
      phrase: "open yt",
      targetPackage: "com.google.android.youtube",
      targetLabel: "YouTube",
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Routines
  const routineRef = aliceDb.collection("users").doc(ALICE_UID).collection("routines").doc("rt_1");
  await assertSucceeds(
    routineRef.set({
      userId: ALICE_UID,
      title: "Study Mode",
      enabled: true,
      steps: ["SYSTEM_CONTROL:dnd:on", "OPEN_APP:com.android.settings"],
      scheduleHour: 9,
      scheduleMinute: 30,
      createdAt: ts,
      updatedAt: ts,
    })
  );
  await assertSucceeds(
    routineRef.update({
      enabled: false,
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Activity logs
  const logRef = aliceDb.collection("users").doc(ALICE_UID).collection("activityLogs").doc("log_1");
  await assertSucceeds(
    logRef.set({
      userId: ALICE_UID,
      commandSummary: "Open YouTube",
      interpretedIntent: "OPEN_APP",
      proposedAction: "OPEN_APP",
      requiredPermission: "None",
      confirmationStatus: "NOT_REQUIRED",
      executionResult: "SUCCESS",
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Conversations
  const msgRef = aliceDb.collection("users").doc(ALICE_UID).collection("conversations").doc("msg_1");
  await assertSucceeds(
    msgRef.set({
      userId: ALICE_UID,
      role: "USER",
      text: "Check battery",
      createdAt: ts,
      updatedAt: ts,
    })
  );
  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).collection("conversations").get());
});

test("Cross-user access, shadow fields, @DocumentId id writes, and immutable createdAt mutations fail", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const ts = new Date(Date.now() - 5000);

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("routines").doc("rt_alice").set({
      userId: ALICE_UID,
      title: "Morning",
      enabled: true,
      steps: ["GET_DEVICE_STATUS:battery"],
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Cross-user isolation
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("routines").doc("rt_alice").get());
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("routines").get());
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("routines").doc("rt_alice").delete());

  // Shadow field injection
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("shortcuts").doc("sc_bad").set({
      userId: ALICE_UID,
      phrase: "bad",
      targetPackage: "com.example",
      targetLabel: "Example",
      isAdmin: true,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Writing @DocumentId 'id' field must fail
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("shortcuts").doc("sc_id").set({
      id: "sc_id",
      userId: ALICE_UID,
      phrase: "bad",
      targetPackage: "com.example",
      targetLabel: "Example",
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Immutable createdAt mutation must fail
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("routines").doc("rt_alice").update({
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Future timestamp tampering must fail
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("conversations").doc("msg_future").set({
      userId: ALICE_UID,
      role: "USER",
      text: "Tampered",
      createdAt: new Date(Date.now() + 60_000),
      updatedAt: new Date(Date.now() + 60_000),
    })
  );
});
