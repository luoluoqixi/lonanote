import { type Href, Stack, useRouter } from "expo-router";
import { useEffect } from "react";
import {
  getNativeStackScrollEdgeHeaderOptions,
  nativeStackStatusBarOptions,
  resolveNativeStackStatusBarStyle,
  useUiTheme,
  withNativeStackGestureOptions,
} from "rn-ui-kit";

import { isDesktop, os } from "@/api/common";
import { TitleBar } from "@/components/window/titlebar";
import { WorkspaceExplorerToolbarHost } from "@/components/workspaces/workspace_explorer/workspace_explorer_toolbar_host";
import { getAppHomeTitle } from "@/config";
import { useAppBackgroundColors, useResolvedeColorScheme } from "@/hooks/settings";
import { subscribeSearchFocus } from "@/stores/search/search_store";

export function MobileAppStack() {
  const router = useRouter();
  useEffect(() => subscribeSearchFocus(() => router.navigate("/search" as Href)), [router]);
  const desktop = isDesktop();
  const colorScheme = useResolvedeColorScheme();
  const appBackgroundColors = useAppBackgroundColors();
  const theme = useUiTheme();

  return (
    <>
      {desktop ? <TitleBar /> : null}
      <WorkspaceExplorerToolbarHost>
        <Stack
          screenOptions={({ route }) => {
            const stackBackgroundColor = appBackgroundColors.screen;
            const headerBackgroundColor = appBackgroundColors.header;
            const headerTitleColor = theme.foreground;
            const nativeHeaderOptions = getNativeStackScrollEdgeHeaderOptions({
              headerBackgroundColor,
              screenBackgroundColor: stackBackgroundColor,
            });
            const baseScreenOptions = {
              ...nativeStackStatusBarOptions(colorScheme),
              statusBarStyle: resolveNativeStackStatusBarStyle(colorScheme),
              contentStyle: {
                backgroundColor: stackBackgroundColor,
              },
              headerBackButtonDisplayMode: nativeHeaderOptions.headerBackButtonDisplayMode,
              headerBackButtonMenuEnabled: nativeHeaderOptions.headerBackButtonMenuEnabled,
              headerBlurEffect: nativeHeaderOptions.headerBlurEffect,
              headerLargeStyle: nativeHeaderOptions.headerLargeStyle,
              headerShadowVisible: nativeHeaderOptions.headerShadowVisible,
              headerStyle: nativeHeaderOptions.headerStyle,
              headerTintColor: theme.accent,
              headerTitleStyle: {
                color: headerTitleColor,
              },
              headerTransparent: nativeHeaderOptions.headerTransparent,
            } as const;

            if (route.name === "index" && os() === "ios") {
              return withNativeStackGestureOptions({
                ...baseScreenOptions,
                headerLargeTitle: true,
                headerLargeTitleEnabled: true,
                headerLargeTitleShadowVisible: false,
                headerShown: true,
                title: getAppHomeTitle(),
              });
            }

            return withNativeStackGestureOptions({
              ...baseScreenOptions,
              headerShown: true,
            });
          }}
        >
          <Stack.Screen name="index" options={{ title: getAppHomeTitle() }} />
          <Stack.Screen name="editor/[editorId]" options={{ headerBackButtonMenuEnabled: false }} />
        </Stack>
      </WorkspaceExplorerToolbarHost>
    </>
  );
}
