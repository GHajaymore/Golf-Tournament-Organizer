/**
 * THE APP'S OWN ALERT, SENT IN A PROCESS OF ITS OWN, AND THE ADDRESS IT CARRIED.
 *
 * CI has no push service and the e2e server is given no push key, so no browser test ever sees an alert. A spec that
 * opened an address typed into it would pass whatever the app sends. So `alert-address.ts` runs this: the real sender,
 * against the same database, with only the push service itself standing in (`web-push`), and it prints each notice the
 * service was handed. Nothing leaves this machine.
 *
 * Plain Node, so four things the server supplies are answered here: `server-only` (a marker), the request's cookies and
 * headers (`next/headers`), and the page cache (`next/cache`). The app's TypeScript is read through `tsx`.
 *
 *   node e2e/alert-sender.cjs '{"alert":"suspended","eventId":…,"stageId":…,"playerId":…,"eventName":…,"cookies":{…}}'
 */
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS, run by plain node; it replaces modules before they load */
const Module = require("node:module");

const MARKER = "ALERTS-SENT ";
const job = JSON.parse(process.argv[2]);
const sent = [];

// Never a real key: the stand-in below is what is handed the notice.
process.env.VAPID_PUBLIC_KEY = "zz-public";
process.env.VAPID_PRIVATE_KEY = "zz-private";

const webPush = {
  __esModule: true,
  setVapidDetails: () => {},
  sendNotification: async (subscription, body) => {
    sent.push({ endpoint: subscription.endpoint, ...JSON.parse(body) });
    return {};
  },
};
webPush.default = webPush;

const STAND_INS = {
  "server-only": {},
  "web-push": webPush,
  "next/cache": { __esModule: true, revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn) => fn },
  "next/headers": {
    __esModule: true,
    cookies: async () => ({
      get: (name) => (job.cookies && name in job.cookies ? { name, value: job.cookies[name] } : undefined),
      set: () => {},
      delete: () => {},
    }),
    headers: async () => ({ get: () => null }),
  },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return Object.prototype.hasOwnProperty.call(STAND_INS, request) ? STAND_INS[request] : load.call(this, request, ...rest);
};
require("tsx/cjs");

const sheet = {
  savedAt: new Date().toISOString(),
  startType: "tee",
  groups: [{ name: "Group 1", startHole: 1, time: "8:10 AM", playerIds: [job.playerId] }],
};

/** One for each line of the app that sends an alert. */
const SEND = {
  suspended: () => require("../src/app/actions/play-status.ts").suspendPlay("Lightning in the area"),
  "tee-time": () =>
    require("../src/lib/services/tee-time-notify.ts").notifyTeeTimesPublished({
      eventId: job.eventId,
      stageId: job.stageId,
      previous: null,
      next: sheet,
      firstPublish: true,
      roundLabel: "",
      eventName: job.eventName,
    }),
  "taken-back": () =>
    require("../src/lib/services/tee-time-notify.ts").notifyTeeSheetTakenBack({
      eventId: job.eventId,
      stageId: job.stageId,
      sheet,
      roundLabel: "",
      eventName: job.eventName,
    }),
  "round-moved": () =>
    require("../src/lib/services/round-moved-notify.ts").notifyRoundsMoved(job.eventId, [
      { stageId: job.stageId, before: "2031-05-03", after: "2031-05-10" },
    ]),
  "line-up": () =>
    require("../src/lib/services/cup-notify.ts").notifyLineupPublished(job.eventId, {
      id: "zz-session",
      name: "Day 1",
      kind: "Singles",
      matches: [{ a: ["Ann"], aIds: [job.playerId], b: ["Bea"], bIds: [] }],
    }),
};

async function main() {
  // `load`: every sender read and nothing sent, to see that the app still loads in here at all.
  if (job.alert === "load") {
    for (const file of ["app/actions/play-status", "lib/services/tee-time-notify", "lib/services/round-moved-notify", "lib/services/cup-notify"]) {
      require(`../src/${file}.ts`);
    }
  } else {
    await SEND[job.alert]();
  }
  process.stdout.write(`\n${MARKER}${JSON.stringify(sent)}\n`, () => process.exit(0));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
