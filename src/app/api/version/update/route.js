import { NextResponse } from "next/server";

// In-app updates are not supported for this build: deployments rebuild the
// image. The route stays as a tombstone so old clients get a clear answer.
export async function POST() {
  return NextResponse.json(
    { success: false, message: "In-app npm update is disabled for this build. Rebuild the image." },
    { status: 403 }
  );
}
