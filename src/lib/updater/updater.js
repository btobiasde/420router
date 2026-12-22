// Standalone detached updater process.
//
// In-app npm updates are disabled for this build (private package name /
// version, Docker deployments rebuild the image), so this entry point is kept
// only for the CLI build, which still copies it, and refuses to run instead of
// installing an unrelated public npm package.
console.log("[updater] In-app updates are disabled for this build. Rebuild the image instead.");
process.exit(0);
