// The private deployment defines its reviewer aliases. Credentials are never read here.
const aliases = (process.env.PILOT_REVIEWERS || "").split(",");
if (
  aliases.length !== 2 ||
  new Set(aliases).size !== 2 ||
  !aliases.every((id) => /^[a-z][a-z0-9_-]{1,30}$/.test(id))
) {
  throw Error("Provide two distinct pilot aliases.");
}
module.exports = Object.freeze(aliases);
