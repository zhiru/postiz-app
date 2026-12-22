// Only for the isolated PostQueen demo. No external channel, user or API keys.
const { readFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { PrismaPg } = require("@prisma/adapter-pg");
const {
  PrismaClient,
} = require("../../apps/backend/dist/libraries/nestjs-libraries/src/database/prisma/generated/client.js");
const env = process.env;
const target = new URL(env.DATABASE_URL);
if (
  target.hostname !== "db" ||
  !/^https:\/\/[a-z0-9.-]+$/.test(env.FRONTEND_URL) ||
  !["/postqueen_hml", "/postqueen_qa"].includes(target.pathname) ||
  ![
    "MALI_PILOT",
    "MALI_COMPATIBILITY_PORT",
    "MALI_AUTOMATION_SIMULATION",
    "MALI_NEURALTALK_SIMULATION",
  ].every((k) => env[k] === "true") ||
  !env.MALI_PILOT_BATCH?.startsWith("hml-") ||
  !env.MALI_PILOT_PROFILE
)
  throw Error("Isolated pilot required");
const qa = target.pathname === "/postqueen_qa";
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
});
const images = Array.from({ length: 7 }, (_, i) => "Imagem de teste " + (i + 1));
const drafts = [
  {
    type: "post",
    file: "carrossel",
    title: "Carrossel de demonstração",
    date: "2030-01-15T11:45:00Z",
    files: images.map((alt, i) => ({ name: "0" + (i + 1) + ".jpg", alt })),
  },
  {
    type: "reel",
    file: "reel",
    title: "Vídeo de demonstração",
    date: "2030-01-15T21:30:00Z",
    files: [
      {
        name: "reel.mp4",
        alt: "Vídeo de demonstração.",
      },
    ],
  },
];
async function seed() {
  const hashes = JSON.parse(readFileSync(0, "utf8"));
  const users = require("./reviewers.cjs").map((alias, index) => [
    alias,
    "Revisor " + (index + 1),
  ]);
  if (!users.every(([user]) => /^\$2[aby]\$\d\d\$/.test(hashes[user])))
    throw Error("Wrong fixture");
  await db.$transaction(async (tx) => {
    if (
      (await tx.organization.count()) ||
      (await tx.user.count()) ||
      (await tx.post.count())
    )
      throw Error("Requires an empty pilot database");
    const { id: organizationId } = await tx.organization.create({
      data: { name: "Mali · Homologação", profilesBootstrappedAt: new Date() },
    });
    const profileId = env.MALI_PILOT_PROFILE;
    await tx.profile.create({
      data: {
        id: profileId,
        organizationId,
        name: "Marca de teste",
        slug: "marca-de-teste",
        isDefault: true,
      },
    });
    for (const [alias, name] of users) {
      const { id: userId } = await tx.user.create({
        data: {
          email: alias + "@pilot.invalid",
          name,
          password: hashes[alias],
          providerName: "LOCAL",
          timezone: 180,
          timezoneName: "America/Sao_Paulo",
          activated: true,
          isSuperAdmin: false,
          sendSuccessEmails: false,
          sendFailureEmails: false,
          sendInfoEmails: false,
          sendStreakEmails: false,
        },
      });
      await tx.userOrganization.create({
        data: { userId, organizationId, role: "ADMIN" },
      });
      await tx.profileMember.create({
        data: {
          profileId,
          userId,
          role: alias === users[0][0] ? "OWNER" : "MANAGER",
        },
      });
    }
    const batchId = env.MALI_PILOT_BATCH;
    const { id: integrationId } = await tx.integration.create({
      data: {
        organizationId,
        profileId,
        internalId: batchId,
        name: "Marca de teste · Simulação",
        profile: "pilot_example",
        providerIdentifier: "instagram",
        type: "social",
        picture: "/branding/mali-icon.svg",
        token: "pilot-offline",
      },
    });
    for (const draft of drafts) {
      const image = [];
      for (const f of draft.files) {
        const path = env.FRONTEND_URL + "/uploads/pilot/" + f.name;
        const { id } = await tx.media.create({
          data: { name: f.name, path, organizationId, profileId },
        });
        image.push({
          id,
          path,
          alt: f.alt,
          ...(draft.type === "reel"
            ? {
                thumbnail: env.FRONTEND_URL + "/uploads/pilot/capa.jpg",
                durationSeconds: 37,
              }
            : {}),
        });
      }
      await tx.post.create({
        data: {
          organizationId,
          profileId,
          integrationId,
          state: "DRAFT",
          group: randomUUID(),
          batchId,
          publishDate: new Date(draft.date),
          title: draft.title,
          content: readFileSync(
            __dirname + "/fixture/" + draft.file + ".txt",
            "utf8",
          )
            .replace(/\r/g, "")
            .trim(),
          image: JSON.stringify(image),
          settings: JSON.stringify({
            __type: "instagram",
            post_type: draft.type,
          }),
        },
      });
    }
  });
  console.log("Created two reviewers, one simulation profile and two drafts.");
}
async function audit() {
  const [users, posts, channels, reviews] = await Promise.all([
    db.user.count(),
    db.post.findMany({
      select: {
        batchId: true,
        state: true,
        releaseURL: true,
        releaseId: true,
        publishedAt: true,
        profileId: true,
      },
    }),
    db.integration.findMany({ select: { token: true, internalId: true } }),
    db.comments.count(),
  ]);
  const offline =
    users === 2 &&
    posts.length === 2 &&
    posts.every(
      (p) =>
        p.state === "DRAFT" &&
        !p.releaseId &&
        !p.releaseURL &&
        !p.publishedAt &&
        p.profileId === env.MALI_PILOT_PROFILE &&
        p.batchId === env.MALI_PILOT_BATCH,
    ) &&
    channels.length === 1 &&
    channels[0].internalId === env.MALI_PILOT_BATCH &&
    channels[0].token === "pilot-offline";
  console.log({ qa, users, posts: posts.length, reviews, offline });
  if (!offline) throw Error("Pilot isolation check failed");
}
(async () => {
  if (process.argv[2] === "seed") await seed();
  await audit();
})()
  .catch((e) => {
    // Never echo database errors or submitted fixtures to the deployment log.
    console.error("Pilot verification failed", e.code || e.name);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
