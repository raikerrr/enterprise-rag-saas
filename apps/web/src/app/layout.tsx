import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CortexRAG — Enterprise Multi-Tenant Knowledge Workspace",
  description: "Multi-tenant RAG SaaS powered by MongoDB Atlas Vector Search, MinIO S3, BullMQ, Redis, and Gemini.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#070709] text-zinc-100 antialiased selection:bg-emerald-500/30 selection:text-emerald-200">
        {children}
      </body>
    </html>
  );
}
