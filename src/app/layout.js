import "./globals.css";

export const metadata = {
  title: "Skilizee Edu — Educational Content Engine",
  description: "AI-powered educational content, research, and communication strategy for schools.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="font-sans h-full antialiased" style={{ colorScheme: "light" }}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700&display=swap"
        />
      </head>
      <body className="h-full overflow-hidden flex flex-col bg-[var(--bg)] text-[var(--txt)]">{children}</body>
    </html>
  );
}
