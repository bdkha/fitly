import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { IconButton } from '@/components/ui';
import { AppStateProvider, useAppState } from '@/state/app-state';
import { AppThemeProvider, useTheme } from '@/theme';

SplashScreen.preventAutoHideAsync();

function RootStack() {
  const { colors, isDark } = useTheme();
  const { ready } = useAppState();
  const router = useRouter();

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerTitleStyle: { fontSize: 17, fontWeight: '600' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen
          name="index"
          options={{
            title: 'Hôm nay',
            headerRight: () => (
              <View style={{ flexDirection: 'row' }}>
                <IconButton
                  icon="calendar-outline"
                  label="Xem lịch tuần"
                  onPress={() => router.push('/week')}
                />
                <IconButton
                  icon="settings-outline"
                  label="Cài đặt"
                  onPress={() => router.push('/settings')}
                />
              </View>
            ),
          }}
        />
        <Stack.Screen name="week" options={{ title: 'Tuần này' }} />
        <Stack.Screen name="exercises" options={{ title: 'Thư viện bài tập' }} />
        <Stack.Screen name="exercise/[id]" options={{ title: 'Bài tập' }} />
        <Stack.Screen
          name="create"
          options={{ title: 'Nhắc nhở mới', presentation: 'modal' }}
        />
        <Stack.Screen name="reminder/[id]" options={{ title: 'Chi tiết' }} />
        <Stack.Screen name="settings" options={{ title: 'Cài đặt' }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppThemeProvider>
        <AppStateProvider>
          <RootStack />
        </AppStateProvider>
      </AppThemeProvider>
    </GestureHandlerRootView>
  );
}
