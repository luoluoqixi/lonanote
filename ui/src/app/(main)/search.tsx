import { Stack, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

import { WorkspaceSearchPanel } from "@/components/search/workspace_search_panel";
import { useCurrentWorkspaceId } from "@/hooks/workspace";

export default function SearchScreen() {
  const workspaceId = useCurrentWorkspaceId();
  const [active, setActive] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setActive(true);
      return () => setActive(false);
    }, []),
  );
  return (
    <>
      <Stack.Screen options={{ title: "搜索" }} />
      <WorkspaceSearchPanel workspaceId={workspaceId} active={active} />
    </>
  );
}
