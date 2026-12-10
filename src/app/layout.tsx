import type { Metadata } from "next";
import "./globals.css";
import "./lib/envSetup";
import { IndicateurMicro } from "./components/IndicateurMicro";

export const metadata: Metadata = {
  title: "Realtime API Agents",
  description: "A demo app from OpenAI.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr">
      <body className={`antialiased`}>
        {children}
        <IndicateurMicro />
      </body>
    </html>
  );
}
