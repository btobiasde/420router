import { NextResponse } from "next/server";
import { validateAndSaveKiroImportedToken } from "@/lib/oauth/services/kiroConnections";

/**
 * POST /api/oauth/kiro/import
 * Import and validate Kiro credentials.
 * Supported today:
 * - single/bulk refresh token import
 * - IDC (organization) tokens: clientId/clientSecret/region are accepted so the
 *   token can be refreshed via the regional AWS OIDC endpoint
 */
export async function POST(request) {
  try {
    const body = await request.json();
    const singleRefreshToken = typeof body?.refreshToken === "string"
      ? body.refreshToken.trim()
      : "";
    const bulkRefreshTokens = Array.isArray(body?.refreshTokens)
      ? body.refreshTokens.map((token) => String(token || "").trim()).filter(Boolean)
      : [];
    const refreshTokens = bulkRefreshTokens.length > 0
      ? bulkRefreshTokens
      : (singleRefreshToken ? [singleRefreshToken] : []);

    if (!refreshTokens.length) {
      return NextResponse.json(
        { error: "Refresh token is required" },
        { status: 400 }
      );
    }

    const idcOptions = {
      clientId: body?.clientId,
      clientSecret: body?.clientSecret,
      region: body?.region,
      profileArn: body?.profileArn,
    };

    const importedConnections = [];
    const failed = [];

    for (let index = 0; index < refreshTokens.length; index += 1) {
      const refreshToken = refreshTokens[index];

      try {
        const { connection } = await validateAndSaveKiroImportedToken(refreshToken, idcOptions);
        importedConnections.push(connection);
      } catch (error) {
        failed.push({
          line: bulkRefreshTokens.length > 0 ? index + 1 : 1,
          error: error.message,
        });
      }
    }

    if (!importedConnections.length) {
      return NextResponse.json(
        { error: failed[0]?.error || "Import failed", failed },
        { status: 400 }
      );
    }

    if (bulkRefreshTokens.length > 0) {
      return NextResponse.json({
        success: true,
        imported: importedConnections.length,
        failed: failed.length,
        connections: importedConnections,
        failures: failed,
      });
    }

    return NextResponse.json({
      success: true,
      connection: importedConnections[0],
    });
  } catch (error) {
    console.log("Kiro import token error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
