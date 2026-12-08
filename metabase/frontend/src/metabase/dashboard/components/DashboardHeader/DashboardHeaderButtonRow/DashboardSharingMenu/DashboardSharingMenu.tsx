import { type ReactNode, useState } from "react";
import { t } from "ttag";

import { isInstanceAnalyticsCollection } from "metabase/common/collections/utils";
import { getUser, getUserIsAdmin } from "metabase/current-user";
import {
  getIsDashCardsRunning,
  getSelectedTabId,
} from "metabase/dashboard/selectors";
import { isDashboardOrTabEmpty } from "metabase/dashboard/utils";
import { CopyLinkButton } from "metabase/embedding/components/SharingMenu/ActionButtons/CopyLinkButton";
import { CopyPublicLinkMenuItem } from "metabase/embedding/components/SharingMenu/MenuItems/CopyPublicLinkMenuItem";
import { ExportPdfMenuItem } from "metabase/embedding/components/SharingMenu/MenuItems/ExportPdfMenuItem";
import { PublicLinkMenuItem } from "metabase/embedding/components/SharingMenu/MenuItems/PublicLinkMenuItem";
import { SharingMenu } from "metabase/embedding/components/SharingMenu/SharingMenu";
import type { DashboardSharingModalType } from "metabase/embedding/components/SharingMenu/types";
import { useSharingModal } from "metabase/embedding/hooks/use-sharing-modal";
import { trackPublicLinkCopied } from "metabase/embedding/lib/analytics";
import { useSelector } from "metabase/redux";
import { useSetting } from "metabase/settings";
import { Box, Flex, Menu } from "metabase/ui";
import {
  dashboard as getDashboardUrl,
  publicDashboard as getPublicDashboardUrl,
} from "metabase/urls";
import type { Dashboard } from "metabase-types/api";

import { DashboardPublicLinkPopover } from "../../../DashboardInfoSidebar/DashboardPublicLinkPopover/DashboardPublicLinkPopover";

import { DashboardShareModal } from "./DashboardShareModal";

export function DashboardSharingMenu({ dashboard }: { dashboard: Dashboard }) {
  const isAdmin = useSelector(getUserIsAdmin);
  const user = useSelector(getUser);
  const [isShareModalOpen, setShareModalOpen] = useState(false);
  const canManageShare =
    dashboard.can_write &&
    user != null &&
    dashboard.collection?.personal_owner_id === user.id;
  const shareItem = canManageShare ? (
    <Menu.Item onClick={() => setShareModalOpen(true)}>
      {t`Manage access`}
    </Menu.Item>
  ) : null;

  if (dashboard.archived) {
    return null;
  }

  return (
    <>
      {isAdmin ? (
        <AdminDashboardSharingMenu dashboard={dashboard} shareItem={shareItem} />
      ) : (
        <NonAdminDashboardSharingMenu dashboard={dashboard} shareItem={shareItem} />
      )}
      {isShareModalOpen && canManageShare && (
        <DashboardShareModal
          dashboardId={dashboard.id}
          onClose={() => setShareModalOpen(false)}
        />
      )}
    </>
  );
}

// Copies the app link, pointing at the tab the user is looking at when there is one.
function CopyDashboardLinkButton({ dashboard }: { dashboard: Dashboard }) {
  const siteUrl = useSetting("site-url");
  const selectedTabId = useSelector(getSelectedTabId);
  const hasMultipleTabs = (dashboard.tabs?.length ?? 0) > 1;
  const tabId =
    hasMultipleTabs && selectedTabId != null ? selectedTabId : undefined;

  return (
    <CopyLinkButton
      url={`${siteUrl}${getDashboardUrl(dashboard, { tabId })}`}
    />
  );
}

function AdminDashboardSharingMenu({
  dashboard,
  shareItem,
}: {
  dashboard: Dashboard;
  shareItem: ReactNode;
}) {
  const { modalType, setModalType } =
    useSharingModal<DashboardSharingModalType>({
      resource: dashboard,
      resourceType: "dashboard",
    });
  const isDashCardsRunning = useSelector(getIsDashCardsRunning);
  const selectedTabId = useSelector(getSelectedTabId);
  const isEmpty = isDashboardOrTabEmpty(dashboard, selectedTabId);
  const isPublicSharingEnabled = useSetting("enable-public-sharing");
  const isAnalytics =
    dashboard.collection && isInstanceAnalyticsCollection(dashboard.collection);
  const canShare = !isAnalytics;
  // Creating a public link is a write, so hide that action when the dashboard is
  // not writable (e.g. a remote-synced entity on a read-only instance). An
  // existing public link stays visible either way — viewing and copying it are
  // reads.
  const canWrite = canShare && dashboard.can_write;
  const hasPublicLink = Boolean(dashboard.public_uuid);

  return (
    <Flex>
      <SharingMenu
        actions={<CopyDashboardLinkButton dashboard={dashboard} />}
      >
        {shareItem}
        {!isEmpty && (
          <ExportPdfMenuItem
            dashboard={dashboard}
            loading={isDashCardsRunning}
          />
        )}
        {canShare && isPublicSharingEnabled && (hasPublicLink || canWrite) && (
          <PublicLinkMenuItem
            hasPublicLink={hasPublicLink}
            onClick={() => setModalType("dashboard-public-link")}
          />
        )}
      </SharingMenu>
      {modalType === "dashboard-public-link" && (
        <DashboardPublicLinkPopover
          dashboard={dashboard}
          target={<Box h="2rem" />}
          isOpen
          onClose={() => setModalType(null)}
        />
      )}
    </Flex>
  );
}

// Non-admins can't create public links or embeds; they get the app link copy,
// the PDF export, and a public link copy when one already exists.
function NonAdminDashboardSharingMenu({
  dashboard,
  shareItem,
}: {
  dashboard: Dashboard;
  shareItem: ReactNode;
}) {
  const isDashCardsRunning = useSelector(getIsDashCardsRunning);
  const selectedTabId = useSelector(getSelectedTabId);
  const isEmpty = isDashboardOrTabEmpty(dashboard, selectedTabId);
  const publicUuid = dashboard.public_uuid;

  return (
    <SharingMenu actions={<CopyDashboardLinkButton dashboard={dashboard} />}>
      {shareItem}
      {!isEmpty && (
        <ExportPdfMenuItem dashboard={dashboard} loading={isDashCardsRunning} />
      )}
      {publicUuid && (
        <CopyPublicLinkMenuItem
          url={getPublicDashboardUrl(publicUuid)}
          onCopied={() => trackPublicLinkCopied({ artifact: "dashboard" })}
        />
      )}
    </SharingMenu>
  );
}
