import { createFileRoute } from "@tanstack/react-router";

/** Permanent public link for a stored file. Token is random and unguessable. */
export const Route = createFileRoute("/api/public/files/$token")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const token = params.token;
        if (!/^[a-f0-9]{48}$/.test(token)) return new Response("Not found", { status: 404 });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const { data: media } = await supabaseAdmin
          .from("media")
          .select("storage_provider, storage_path, mime_type, filename")
          .eq("metadata->>public_token", token)
          .maybeSingle();
        if (!media?.storage_path) return new Response("Not found", { status: 404 });

        const download = new URL(request.url).searchParams.has("download");
        const name = (media.filename ?? media.storage_path.split("/").pop() ?? "file").replace(
          /["\r\n\\]/g,
          "",
        );
        const baseHeaders: Record<string, string> = {
          "Content-Type": media.mime_type ?? "application/octet-stream",
          "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
          "Cache-Control": "public, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        };

        try {
          if (media.storage_provider === "nextcloud") {
            const { getNextcloudObject } = await import("@/lib/storage/nextcloud.server");
            const upstream = await getNextcloudObject(
              media.storage_path,
              request.headers.get("range"),
            );
            if (!upstream.ok || !upstream.body) {
              await upstream.body?.cancel();
              return new Response("Not found", { status: upstream.status === 416 ? 416 : 404 });
            }

            const headers = { ...baseHeaders };
            for (const header of ["content-length", "content-range", "accept-ranges", "etag"]) {
              const value = upstream.headers.get(header);
              if (value) headers[header] = value;
            }
            return new Response(upstream.body, { status: upstream.status, headers });
          }

          if (media.storage_provider === "local") {
            const { readLocalObject } = await import("@/lib/storage/local.server");
            const bytes = await readLocalObject(media.storage_path);
            return new Response(bytes as unknown as BodyInit, { headers: baseHeaders });
          }
        } catch {
          return new Response("Not found", { status: 404 });
        }

        return new Response("Not found", { status: 404 });
      },
    },
  },
});
