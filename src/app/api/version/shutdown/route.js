import { NextResponse } from "next/server";

// Shutdown-for-update is not supported for this build: deployments rebuild
// the container instead of killing the process. The route stays as a
// tombstone so old clients get a clear answer.
export async function POST() {
  return NextResponse.json(
    {
      success: false,
      message: "Shutdown-for-update is disabled for this build. Rebuild the container instead of killing the process.",
    },
    { status: 403 },
  );
}
