import type { Metadata } from "next";
import "./globals.css";
import { BuyerAuthProvider } from "@/contexts/BuyerAuthContext";
import { BuyerAuthModal } from "@/components/BuyerAuthModal";

export const metadata: Metadata = {
  title: "Smart G-ID | Verified Livestock Marketplace",
  description:
    "Browse verified livestock profiles direct from local farmers with certified digital scale weights, direct farmer coordination, and online GCash checkout.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="font-sans bg-white text-gray-900 antialiased">
        <BuyerAuthProvider>
          {children}
          <BuyerAuthModal />
        </BuyerAuthProvider>
      </body>
    </html>
  );
}