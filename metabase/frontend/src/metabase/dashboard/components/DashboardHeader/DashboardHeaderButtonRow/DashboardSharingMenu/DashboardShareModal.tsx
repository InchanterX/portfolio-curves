import { useState } from "react";
import { t } from "ttag";

import {
  useGrantDashboardShareMutation,
  useListDashboardSharesQuery,
  useRevokeDashboardShareMutation,
} from "metabase/api/dashboard";
import { Button, Group, Modal, Stack, Text, TextInput } from "metabase/ui";
import type { DashboardId, UserId } from "metabase-types/api";

export function DashboardShareModal({
  dashboardId,
  onClose,
}: {
  dashboardId: DashboardId;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const { data: recipients, isLoading, isError } =
    useListDashboardSharesQuery(dashboardId);
  const [grant, { isLoading: isGranting }] = useGrantDashboardShareMutation();
  const [revoke, { isLoading: isRevoking }] = useRevokeDashboardShareMutation();
  const isSaving = isGranting || isRevoking;

  async function grantAccess() {
    setMessage("");
    try {
      await grant({ id: dashboardId, email: email.trim() }).unwrap();
      setEmail("");
      setMessage(t`Access updated. Send the recipient the dashboard link.`);
    } catch {
      setMessage(t`Could not grant access. Check the recipient's account email.`);
    }
  }

  async function revokeAccess(userId: UserId) {
    setMessage("");
    try {
      await revoke({ id: dashboardId, userId }).unwrap();
      setMessage(t`Direct access revoked.`);
    } catch {
      setMessage(t`Could not revoke access.`);
    }
  }

  return (
    <Modal opened onClose={onClose} title={t`Manage dashboard access`}>
      <Stack>
        <Text>
          {t`Recipients can view this dashboard and save a copy in their own collection. Question and data permissions still apply.`}
        </Text>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void grantAccess();
          }}
        >
          <Group align="end">
            <TextInput
              label={t`Recipient's account email`}
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.currentTarget.value)}
            />
            <Button type="submit" disabled={isSaving || !email.trim()}>
              {t`Grant access`}
            </Button>
          </Group>
        </form>
        {isLoading && <Text>{t`Loading recipients…`}</Text>}
        {isError && <Text role="alert">{t`Could not load recipients.`}</Text>}
        {recipients?.map((recipient) => (
          <Group key={recipient.id} justify="space-between">
            <Text>{recipient.email}</Text>
            <Button
              variant="subtle"
              disabled={isSaving}
              aria-label={t`Revoke access for ${recipient.email}`}
              onClick={() => void revokeAccess(recipient.id)}
            >
              {t`Revoke`}
            </Button>
          </Group>
        ))}
        {message && <Text role="status">{message}</Text>}
      </Stack>
    </Modal>
  );
}
