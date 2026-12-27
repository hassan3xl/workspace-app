import { Navbar } from "@/components/navbar/Navbar";
import { Sidebar } from "@/components/sidebar/SideBar";
import React from "react";

interface MainLayoutProps {
  children: React.ReactNode;
}

export default function MainLayout({ children }: MainLayoutProps) {
  return (
    <div className="bg-background text-foreground min-h-dvh pb-[env(safe-area-inset-bottom)]">
      <Navbar />

      <div className="flex pt-12">
        <div className="left-0 top-12 h-[calc(100dvh-3rem)]">
          <Sidebar />
        </div>

        {/* Main content area */}
        <div className="flex-1 min-w-0 sm:ml-2 md:ml-24 transition-all">
          <main className="px-3 sm:px-6 lg:px-8">
            <div className="max-w-7xl py-4 mx-auto w-full min-w-0">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}
