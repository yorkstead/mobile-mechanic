import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import {
  loadCustomerThemeFromEnv,
  renderCustomerThemeCss,
  themeInitScript,
} from "@/theme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  weight: ["400", "600", "700"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Yorkstead Systems — Operational Software Starter",
  description:
    "Single-purpose operational software with unified Yorkstead brand tokens and layered customer theming.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  const customerTheme = loadCustomerThemeFromEnv();
  const customCss = renderCustomerThemeCss(customerTheme);

  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        {customCss ? (
          <style
            id="yorkstead-customer-theme"
            dangerouslySetInnerHTML={{ __html: customCss }}
          />
        ) : null}
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        {children}
      </body>
    </html>
  );
}
