import { ViewTabs } from "@/components/admin/view-tabs";
import { CHAT_TABS } from "@/lib/admin/routes";

/**
 * Chat and translate: two tabs under one sidebar line. Chat asks the model a
 * question; Translate Wikipedia hands it an article. Role gating is inherited
 * from the /admin layout, and each page checks again on the server.
 */
export default function ChatLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div>
      <ViewTabs tabs={CHAT_TABS} label="Chat and translate" />
      {children}
    </div>
  );
}
