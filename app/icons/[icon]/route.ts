import {
  appleTouchIcon,
  icon192,
  icon32,
  icon512,
  maskable512,
} from "@/lib/app-icon-data";

// Serves the embedded app-icon PNGs (see lib/app-icon-data.ts) at stable
// URLs for the web app manifest, favicon and apple-touch-icon.
const ICONS: Record<string, string> = {
  "icon-32.png": icon32,
  "icon-192.png": icon192,
  "icon-512.png": icon512,
  "maskable-512.png": maskable512,
  "apple-touch-icon.png": appleTouchIcon,
};

export const dynamic = "force-static";

export function generateStaticParams() {
  return Object.keys(ICONS).map((icon) => ({ icon }));
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ icon: string }> },
) {
  const { icon } = await params;
  const data = ICONS[icon];
  if (!data) {
    return new Response("Not found", { status: 404 });
  }
  return new Response(Buffer.from(data, "base64"), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
    },
  });
}
