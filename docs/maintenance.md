# Maintenance: releases

`.github/workflows/publish.yml` releases from a version tag, without a stored token (npm trusted publishing).

1. Bump `version` in `package.json` and `plugin.json` (`bun run check` fails when they differ), commit and push to `main`.
2. `git tag v<version> && git push origin v<version>`. The workflow runs the checks, waits for approval in the `npm-publish` environment, publishes the tarball it checked, then creates the GitHub release, its notes made from the commits. The release notes are the changelog: there is no other.

Starting the workflow by hand is a rehearsal: it checks and packs, and publishes nothing. If npm took the package but the release failed, run the tag's failed job again: it publishes only what npm lacks.

## First release

npm comes before the public repository. The README tells people to run `pi install npm:xrpler`, and until the name is taken anyone could publish a package under it, one that would be handed `XRPL_SEED`. So `dayjobdoor/xrpler` stays private until step 2 is done.

npm only trusts a workflow for a package that exists, so the first version goes out by hand, from the npm account that will own it:

1. `npm login`, `bun run check`, then `npm publish --access public`.
2. Check that `npm view xrpler maintainers` names that account. If the name is refused or taken, stop: the README and `package.json` need another one.
3. Make the repository public: `gh repo edit dayjobdoor/xrpler --visibility public --accept-visibility-change-consequences`.
4. On GitHub, create the `npm-publish` environment with a required reviewer, and turn on private vulnerability reporting (`SECURITY.md` points there).
5. `npm trust github xrpler --repo dayjobdoor/xrpler --file publish.yml --env npm-publish --allow-publish` (npm 11.15 or newer).
6. Push the tag as above. npm has the version, so the workflow only creates the release.

A published version cannot be replaced, and npm limits unpublishing: fix a bad release with a new version.
